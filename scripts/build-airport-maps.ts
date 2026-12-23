import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { airportNav } from "../src/shared/data/airport-nav";
import type { AirportMapData } from "../src/shared/lib/airport-map";
import { build, type OsmElement } from "../src/shared/lib/osm-airport";
import { buildScene } from "./airport-scene";
import { fixMap, MAP_FIXES } from "./map-fixes";
import { terminalBuildings } from "./terminal-buildings";

export { build };

const USAGE = `Usage: npm run maps:build -- <raw-dir> [CODE …] [--replace]
An airport that already has a map keeps it, since its routes are tested against that outline; --replace builds it again.`;

function withTerminalsTagged(code: string, elements: OsmElement[]): OsmElement[] {
  const isFromOverture = elements.some((e) => e.tags?.building && e.tags.osm);
  if (!isFromOverture) return elements;
  return [...terminalBuildings(code, elements), ...elements.filter((e) => !e.tags?.building && e.tags?.aeroway !== "terminal")];
}

function main() {
  const args = process.argv.slice(2);
  const replace = args.includes("--replace");
  const [rawDir, ...only] = args.filter((a) => !a.startsWith("--"));
  if (!rawDir) throw new Error(USAGE);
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
      map = fixMap(build(code, { elements: withTerminalsTagged(code, raw.elements) }), raw.elements);
      writeFileSync(mapFile, JSON.stringify(map));
      console.log(`${code}: ${map.terminals.length} terminal shapes, ${map.gates.length} gates, ${map.runways.length} runways`);
    }
    if (MAP_FIXES[code]) console.log(`${code} map fixes: ${MAP_FIXES[code].why}`);
    const scene = buildScene(code, raw.elements, map);
    const json = JSON.stringify(scene);
    writeFileSync(join(scenes, `${code}.json`), json);
    const count = (["aprons", "taxiways", "roads", "rail", "water", "bridges", "blocks", "planes"] as const).map((k) => `${scene[k].length} ${k}`).join(", ");
    const islandCount = scene.water.flatMap(([, ...islands]) => islands).length;
    console.log(`${code} scene: ${count}, ${islandCount} islands (${Math.round(json.length / 1024)} KB)`);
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
