/**
 * Builds the airport maps from the raw map data, projected to meters:
 *   public/airport-maps/<CODE>.json    what routes are found on: terminal outlines, gates (with each one's terminal), runways
 *   public/airport-scenes/<CODE>.json  what's around them in 3D: aprons, taxiways, jet bridges, planes, roads, buildings
 *
 *   npm run maps:fetch -- <raw-dir> [CODE …]             # download the raw data first (scripts/overture.ts)
 *   npm run maps:build -- <raw-dir> [CODE …] [--replace] # then build
 *
 * An airport that already has a map keeps it, since its routes are tested against that outline (and only its scene is
 * rebuilt); --replace rebuilds the map too. Either way the map gets its fixes (map-fixes.ts). The raw data can also be
 * Overpass JSON saved as <raw-dir>/<CODE>.json, but an area whose outline it splits over several lines isn't drawn then.
 *
 * Map data © OpenStreetMap contributors (ODbL), Overture Maps Foundation. The app credits it on each map, and the About
 * page names the other sources in it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { airportNav } from "../src/shared/data/airport-nav";
import type { AirportMapData } from "../src/shared/lib/airport-map";
import { build, type OsmElement } from "../src/shared/lib/osm-airport";
import { buildScene } from "./airport-scene";
import { fixMap } from "./map-fixes";
import { terminalBuildings } from "./terminal-buildings";

export { build };

function main() {
  const args = process.argv.slice(2);
  const replace = args.includes("--replace");
  const [rawDir, ...only] = args.filter((a) => !a.startsWith("--"));
  if (!rawDir) throw new Error("Usage: npm run maps:build -- <raw-dir> [CODE …] [--replace]");
  const maps = join(process.cwd(), "public", "airport-maps");
  const scenes = join(process.cwd(), "public", "airport-scenes");
  mkdirSync(maps, { recursive: true });
  mkdirSync(scenes, { recursive: true });
  for (const code of only.length ? only : Object.keys(airportNav)) {
    const file = join(rawDir, `${code}.json`);
    if (!existsSync(file)) {
      console.warn(`${code}: no raw data, skipped`);
      continue;
    }
    const raw = JSON.parse(readFileSync(file, "utf8")) as { elements: OsmElement[] };
    const mapFile = join(maps, `${code}.json`);
    let map: AirportMapData;
    if (existsSync(mapFile) && !replace) {
      const saved = readFileSync(mapFile, "utf8");
      map = fixMap(JSON.parse(saved) as AirportMapData, raw.elements);
      if (JSON.stringify(map) !== saved.trim()) {
        writeFileSync(mapFile, JSON.stringify(map));
        console.log(`${code}: map fixed (${map.terminals.length} terminal shapes, ${map.gates.length} gates)`);
      }
    } else {
      // Overture's buildings carry their OpenStreetMap id (Overpass data has terminals already tagged as such).
      const overture = raw.elements.some((e) => e.tags?.building && e.tags.osm);
      const elements = overture
        ? [...terminalBuildings(code, raw.elements).map((e, i) => ({ ...e, id: -1 - i })), ...raw.elements.filter((e) => !e.tags?.building && e.tags?.aeroway !== "terminal")]
        : raw.elements;
      map = fixMap(build(code, { elements }), raw.elements);
      writeFileSync(mapFile, JSON.stringify(map));
      console.log(`${code}: ${map.terminals.length} terminal shapes, ${map.gates.length} gates, ${map.runways.length} runways`);
    }
    const scene = buildScene(code, raw.elements, map);
    const json = JSON.stringify(scene);
    writeFileSync(join(scenes, `${code}.json`), json);
    const count = (["aprons", "taxiways", "roads", "rail", "water", "bridges", "blocks", "planes"] as const).map((k) => `${scene[k].length} ${k}`).join(", ");
    const islands = scene.water.reduce((n, rings) => n + rings.length - 1, 0);
    console.log(`${code} scene: ${count}, ${islands} islands (${Math.round(json.length / 1024)} KB)`);
  }
}

if (process.argv[1]?.endsWith("build-airport-maps.ts")) {
  try {
    main();
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}
