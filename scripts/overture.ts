/**
 * Downloads what the airport maps are drawn from: terminals, gates, aprons, taxiways, jet bridges, nearby buildings,
 * roads, trains and water. The source is Overture Maps, which republishes OpenStreetMap every month (with some buildings
 * and roads from other open data) as GeoParquet in a public Amazon S3 bucket, no key needed; only the blocks of each
 * file that overlap an airport are read. The result is written as Overpass-style JSON, so
 * `npm run maps:build -- <raw-dir>` reads it like a download from Overpass.
 *
 *   npm run maps:fetch -- <raw-dir>              # every airport in the lounge finder
 *   npm run maps:fetch -- <raw-dir> BOS EWR      # only these
 *
 * Map data © OpenStreetMap contributors (ODbL), Overture Maps Foundation. The other buildings near our airports are from
 * Microsoft ML Buildings and Google Open Buildings (ODbL), Esri Community Maps and doi:10.5281/zenodo.8174931 (both
 * CC BY 4.0), some heights from USGS lidar (public domain), and the other roads from TomTom (ODbL). The About page
 * credits each of them, so a source that's new in the list this prints has to be added there.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects, type FileMetaData } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { airportGeo } from "../src/shared/data/airport-geo";
import type { OsmElement } from "../src/shared/lib/osm-airport";
import { loungeCountByAirport } from "../src/shared/lib/lounge-directory";

const BUCKET = "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/";

type Position = [number, number];
export interface OvertureRow {
  geometry: { type: string; coordinates: unknown };
  names?: { primary?: string | null } | null;
  subtype?: string | null;
  class?: string | null;
  subclass?: string | null;
  source_tags?: Record<string, string> | null;
  height?: number | null;
  num_floors?: number | null;
  is_underground?: boolean | null;
  sources?: { record_id?: string | null; dataset?: string | null }[] | null;
  rail_flags?: { values?: string[] | null }[] | null;
  road_flags?: { values?: string[] | null }[] | null;
}

/** A dataset, the columns the maps use, how far from the airport's reference point to look (km), and which rows to keep. */
interface Layer {
  name: "airport" | "buildings" | "ways" | "water";
  path: string;
  columns: string[];
  km: number;
  keep?: (r: OvertureRow) => boolean;
}

const LAYERS: Layer[] = [
  {
    name: "airport",
    path: "theme=base/type=infrastructure",
    columns: ["geometry", "names", "subtype", "class", "source_tags"],
    km: 3.6,
    keep: (r) => Boolean(r.source_tags?.aeroway),
  },
  {
    name: "buildings",
    path: "theme=buildings/type=building",
    columns: ["geometry", "names", "subtype", "class", "height", "num_floors", "is_underground", "sources"],
    km: 3.2,
    keep: (r) => !r.is_underground,
  },
  {
    name: "ways",
    path: "theme=transportation/type=segment",
    columns: ["geometry", "names", "subtype", "class", "subclass", "rail_flags", "road_flags", "sources"],
    km: 2.6,
  },
  { name: "water", path: "theme=base/type=water", columns: ["geometry", "names", "subtype", "class"], km: 3.2 },
];

const flags = (f: OvertureRow["rail_flags"]) => new Set((f ?? []).flatMap((x) => x.values ?? []));

/** OpenStreetMap-style tags for a row, from the columns each Overture dataset keeps. */
function tagsOf(layer: Layer["name"], r: OvertureRow): Record<string, string> {
  const t: Record<string, string> = {};
  const name = r.names?.primary;
  if (name) t.name = name;
  if (layer === "airport") return { ...r.source_tags, ...t };
  if (layer === "buildings") {
    t.building = r.class ?? "yes";
    if (r.height) t.height = String(Math.round(r.height * 10) / 10);
    if (r.num_floors) t["building:levels"] = String(r.num_floors);
    const osm = r.sources?.find((s) => s.dataset === "OpenStreetMap")?.record_id;
    t.osm = osm ? osm.split("@")[0] : "other";
    return t;
  }
  if (layer === "water") return { ...t, natural: "water", water: r.class ?? r.subtype ?? "water" };
  const f = flags(r.subtype === "rail" ? r.rail_flags : r.road_flags);
  if (f.has("is_tunnel")) t.tunnel = "yes";
  if (f.has("is_bridge")) t.bridge = "yes";
  if (f.has("is_indoor")) t.indoor = "yes";
  if (r.subtype === "rail") return { ...t, railway: r.class ?? "rail" };
  if (r.subclass) t.service = r.subclass;
  return { ...t, highway: r.class ?? "road" };
}

const latLon = ([lon, lat]: Position) => ({ lat, lon });

/** A row as Overpass would send it: nodes with a position, ways with a line, relations with outer and inner rings. */
export function toElement(layer: Layer["name"], r: OvertureRow, id: number): OsmElement | null {
  const g = r.geometry;
  const tags = tagsOf(layer, r);
  if (g.type === "Point") return { type: "node", id, ...latLon(g.coordinates as Position), tags };
  if (g.type === "LineString") return { type: "way", id, tags, geometry: (g.coordinates as Position[]).map(latLon) };
  const polygons = g.type === "Polygon" ? [g.coordinates as Position[][]] : g.type === "MultiPolygon" ? (g.coordinates as Position[][][]) : null;
  if (!polygons) return null;
  if (polygons.length === 1 && polygons[0].length === 1) return { type: "way", id, tags, geometry: polygons[0][0].map(latLon) };
  const members = polygons.flatMap((rings) => rings.map((ring, i) => ({ type: "way", role: i ? "inner" : "outer", geometry: ring.map(latLon) })));
  return { type: "relation", id, tags, members };
}

type Box = [number, number, number, number];
function boxAround(code: string, km: number): Box {
  const { lat, lon } = airportGeo[code];
  const dLat = km / 111.2;
  const dLon = dLat / Math.cos((lat * Math.PI) / 180);
  return [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
}
const overlaps = (a: Box, b: Box) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

async function retry<T>(what: string, fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt === 4) throw new Error(`${what}: ${(err as Error).message}`);
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

/** Runs `fn` over the items, `width` at a time. */
async function pool<T>(items: T[], width: number, fn: (item: T) => Promise<void>) {
  const todo = items.slice();
  await Promise.all(
    Array.from({ length: width }, async () => {
      for (let next = todo.shift(); next !== undefined; next = todo.shift()) await fn(next);
    }),
  );
}

async function list(prefix: string, delimiter = ""): Promise<string> {
  const url = `${BUCKET}?list-type=2&prefix=${encodeURIComponent(prefix)}${delimiter ? `&delimiter=${encodeURIComponent(delimiter)}` : ""}`;
  return retry(`listing ${prefix}`, async () => {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  });
}

async function latestRelease(): Promise<string> {
  const releases = [...(await list("release/", "/")).matchAll(/<Prefix>release\/(\d{4}-\d{2}-\d{2}\.\d+)\/<\/Prefix>/g)].map((m) => m[1]).sort();
  if (!releases.length) throw new Error("No Overture release found");
  return releases[releases.length - 1];
}

/** Bounding box of a block of rows, from the statistics in the file's footer. */
function blockBox(md: FileMetaData, group: number): Box | null {
  const stat = (name: string, side: "min_value" | "max_value") => {
    const c = md.row_groups[group].columns.find((c) => c.meta_data?.path_in_schema.join(".") === `bbox.${name}`);
    const v = c?.meta_data?.statistics?.[side];
    return typeof v === "number" ? v : null;
  };
  const b = [stat("xmin", "min_value"), stat("ymin", "min_value"), stat("xmax", "max_value"), stat("ymax", "max_value")];
  return b.some((v) => v === null) ? null : (b as Box);
}

async function readLayer(release: string, layer: Layer, codes: string[], add: (code: string, r: OvertureRow) => void) {
  const boxes = codes.map((code) => ({ code, box: boxAround(code, layer.km) }));
  const xml = await list(`release/${release}/${layer.path}/`);
  const files = [...xml.matchAll(/<Key>([^<]+\.parquet)<\/Key>[\s\S]*?<Size>(\d+)<\/Size>/g)].map((m) => ({ url: BUCKET + m[1], byteLength: Number(m[2]) }));
  let blocks = 0;
  await pool(files, 12, async (f) => {
    const file = await asyncBufferFromUrl(f);
    const metadata = await retry(f.url, () => parquetMetadataAsync(file, { initialFetchSize: 1 << 21 }));
    let rowStart = 0;
    for (let g = 0; g < metadata.row_groups.length; g++) {
      const rowEnd = rowStart + Number(metadata.row_groups[g].num_rows);
      const b = blockBox(metadata, g);
      const near = boxes.filter((x) => !b || overlaps(b, x.box));
      if (near.length) {
        blocks++;
        const rows = (await retry(f.url, () => parquetReadObjects({ file, metadata, compressors, columns: [...layer.columns, "bbox"], rowStart, rowEnd }))) as (OvertureRow & {
          bbox: { xmin: number; ymin: number; xmax: number; ymax: number };
        })[];
        for (const r of rows) {
          const rb: Box = [r.bbox.xmin, r.bbox.ymin, r.bbox.xmax, r.bbox.ymax];
          for (const { code, box } of near) if (overlaps(rb, box) && (!layer.keep || layer.keep(r))) add(code, r);
        }
      }
      rowStart = rowEnd;
    }
  });
  console.log(`${layer.name}: ${files.length} files, ${blocks} blocks read`);
}

async function main() {
  const [dir, ...only] = process.argv.slice(2);
  if (!dir) throw new Error("Usage: npm run maps:fetch -- <raw-dir> [CODE …]");
  const codes = (only.length ? only : Object.keys(loungeCountByAirport)).filter((c) => airportGeo[c]);
  mkdirSync(dir, { recursive: true });
  const release = await latestRelease();
  console.log(`Overture ${release}, ${codes.length} airports`);
  const out = new Map<string, OsmElement[]>(codes.map((c) => [c, []]));
  const sources = new Set<string>();
  for (const layer of LAYERS)
    await readLayer(release, layer, codes, (code, r) => {
      for (const s of r.sources ?? []) if (s.dataset) sources.add(s.dataset);
      const els = out.get(code)!;
      const e = toElement(layer.name, r, els.length + 1);
      if (e) els.push(e);
    });
  for (const [code, elements] of out) {
    writeFileSync(join(dir, `${code}.json`), JSON.stringify({ source: `Overture ${release}`, elements }));
    console.log(`${code}: ${elements.length} features`);
  }
  console.log(`Sources of the buildings and roads, for the About page to credit: ${[...sources].sort().join(", ")}`);
}

if (process.argv[1]?.endsWith("overture.ts"))
  main().catch((err) => {
    console.error((err as Error).message);
    process.exit(1);
  });
