/**
 * Builds the airport maps from OpenStreetMap data, projected to meters:
 *   public/airport-maps/<CODE>.json    what routes are found on: terminal outlines, gates (with each one's terminal), runways
 *   public/airport-scenes/<CODE>.json  what's around them in 3D: aprons, taxiways, jet bridges, planes, roads, buildings
 *
 *   npm run maps:fetch -- <raw-dir> [CODE …]             # download the raw data first (scripts/overture.ts)
 *   npm run maps:build -- <raw-dir> [CODE …] [--replace] # then build
 *
 * An airport that already has a map keeps it, since its routes are tested against that outline (and only its scene is
 * rebuilt); --replace rebuilds the map too. The raw data can also be Overpass JSON saved as <raw-dir>/<CODE>.json.
 *
 * Map data © OpenStreetMap contributors, ODbL. The app credits it under each map.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { airportNav } from "../src/shared/data/airport-nav";
import type { AirportMapData } from "../src/shared/lib/airport-map";
import { build, type OsmElement } from "../src/shared/lib/osm-airport";
import { buildScene } from "./airport-scene";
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
    if (existsSync(mapFile) && !replace) map = JSON.parse(readFileSync(mapFile, "utf8")) as AirportMapData;
    else {
      const tagged = raw.elements.some((e) => e.tags?.aeroway === "terminal" && e.type !== "node");
      const terminals = tagged ? [] : terminalBuildings(code, raw.elements);
      map = build(code, { elements: [...terminals.map((e, i) => ({ ...e, id: -1 - i })), ...raw.elements.filter((e) => !e.tags?.building || tagged)] });
      writeFileSync(mapFile, JSON.stringify(map));
      console.log(`${code}: ${map.terminals.length} terminal shapes, ${map.gates.length} gates, ${map.runways.length} runways`);
    }
    const scene = buildScene(code, raw.elements, map);
    const json = JSON.stringify(scene);
    writeFileSync(join(scenes, `${code}.json`), json);
    const count = (["aprons", "taxiways", "roads", "rail", "water", "bridges", "blocks", "planes"] as const).map((k) => `${scene[k].length} ${k}`).join(", ");
    console.log(`${code} scene: ${count} (${Math.round(json.length / 1024)} KB)`);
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
