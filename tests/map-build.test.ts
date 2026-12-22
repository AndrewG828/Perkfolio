import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fixMap, MAP_FIXES } from "../scripts/map-fixes";
import { airportGeo } from "../src/shared/data/airport-geo";
import { airportNav } from "../src/shared/data/airport-nav";
import type { AirportMapData } from "../src/shared/lib/airport-map";
import type { AirportScene } from "../src/shared/lib/airport-scene";
import { gateRef } from "../src/shared/lib/gate-refs";
import { build, labelGates, type OsmElement } from "../src/shared/lib/osm-airport";

const dir = join(__dirname, "..", "public");
const codes = (folder: string) => readdirSync(join(dir, folder)).filter((f) => f.endsWith(".json")).map((f) => f.replace(".json", "")).sort();
const mapOf = (code: string): AirportMapData => JSON.parse(readFileSync(join(dir, "airport-maps", `${code}.json`), "utf8"));

/** A box of w × h meters around a point x, y meters east and south of the airport's own, as OpenStreetMap has it. */
const box = (code: string, x: number, y: number, w: number, h: number) => {
  const g = airportGeo[code];
  const at = (px: number, py: number) => ({ lat: g.lat - py / 111_320, lon: g.lon + px / (111_320 * Math.cos((g.lat * Math.PI) / 180)) });
  return [at(x - w / 2, y - h / 2), at(x + w / 2, y - h / 2), at(x + w / 2, y + h / 2), at(x - w / 2, y + h / 2), at(x - w / 2, y - h / 2)];
};
const way = (id: number, tags: Record<string, string>, geometry: { lat: number; lon: number }[]): OsmElement => ({ type: "way", id, tags, geometry });
const gate = (code: string, id: number, ref: string, x: number, y: number): OsmElement => ({ type: "node", id, tags: { aeroway: "gate", ref }, ...box(code, x, y, 0, 0)[0] });

test("every airport with a map has its surroundings, and the other way round", () => {
  const maps = codes("airport-maps");
  assert.deepEqual(codes("airport-scenes"), maps);
  assert.deepEqual(maps, Object.keys(airportNav).sort(), "and directions");
  for (const code of maps) {
    const scene: AirportScene = JSON.parse(readFileSync(join(dir, "airport-scenes", `${code}.json`), "utf8"));
    assert.equal(scene.code, code);
    assert.match(scene.attribution, /OpenStreetMap/);
    assert.match(mapOf(code).attribution, /OpenStreetMap/);
    for (const p of scene.planes) assert.ok(p.length === 4 && p.every(Number.isFinite) && p[3] > 8 && p[3] < 90, `${code}: a plane ${p[3]} m long`);
  }
});

test("gate labels on every map are ones people can type", () => {
  for (const code of codes("airport-maps")) for (const g of mapOf(code).gates) assert.equal(gateRef(g.ref), g.ref, `${code}: "${g.ref}"`);
});

test("Heathrow's stand numbers become its signs' gates, and Houston's cargo stands aren't gates", () => {
  const spot = { x: 0, y: 0 };
  assert.deepEqual(labelGates("LHR", [{ ...spot, ref: "223", t: "Terminal 2" }, { ...spot, ref: "236", t: "Terminal 2" }, { ...spot, ref: "410", t: "Terminal 4" }, { ...spot, ref: "A10", t: "Terminal 5" }], []).map((g) => g.ref), ["A23", "B36", "10", "A10"]);
  assert.deepEqual(labelGates("IAH", [{ ...spot, ref: "CA1", t: null }, { ...spot, ref: "C14", t: null }], []).map((g) => g.ref), ["C14"]);
});

test("a map from raw data: names in our letters, courtyards kept, gates in their terminals, far-off buildings framed out", () => {
  const code = "NRT";
  const raw: OsmElement[] = [
    { type: "relation", id: 1, tags: { aeroway: "terminal", name: "第２旅客ターミナル" }, members: [{ type: "way", role: "outer", geometry: box(code, 0, 0, 300, 200) }, { type: "way", role: "inner", geometry: box(code, 0, 0, 60, 50) }, { type: "way", role: "inner", geometry: box(code, 100, 0, 8, 8) }] },
    way(2, { aeroway: "terminal", name: "Old Terminal" }, box(code, 4000, 0, 100, 100)),
    way(3, { aeroway: "runway" }, box(code, 0, 900, 3000, 0).slice(0, 2)),
    gate(code, 4, "Gate 61", 140, 90),
    gate(code, 5, "62", 60, 120),
    gate(code, 6, "Lounge", 0, 0),
  ];
  const map = build(code, { elements: raw });
  assert.equal(map.terminals[0].name, "Terminal 2");
  assert.equal(map.terminals[0].holes?.length, 1, "the courtyard, not the light well");
  assert.deepEqual(map.gates.map((g) => [g.ref, g.t]), [["61", "Terminal 2"], ["62", "Terminal 2"]]);
  assert.equal(map.runways.length, 1);
  assert.ok(map.area, "the old terminal is nowhere near the gates");
});

test("map fixes: buildings named, added, drawn and left out", () => {
  const terminal = (name: string | null, x: number): AirportMapData["terminals"][number] => ({ name, rings: [[[x, 0], [x + 100, 0], [x + 100, 80], [x, 80]]] });
  const base = (code: string, terminals: AirportMapData["terminals"], gates: AirportMapData["gates"] = []): AirportMapData => ({ code, origin: [0, 0], terminals, runways: [], gates, attribution: "test" });
  const mex = fixMap(base("MEX", [terminal("Terminal 1", 0), terminal("Terminal ADO", 300)], [{ ref: "5", x: 1, y: 1, t: "Terminal 1" }, { ref: "9", x: 301, y: 1, t: "Terminal ADO" }]), []);
  assert.deepEqual(mex.terminals.map((t) => t.name), ["Terminal 1"]);
  assert.deepEqual(mex.gates.map((g) => g.ref), ["5"], "with its gates");
  const id = Object.keys(MAP_FIXES.DEL.add!)[0];
  const raw: OsmElement[] = [way(1, { osm: id, building: "yes" }, box("DEL", 0, 0, 120, 90))];
  const del = fixMap(base("DEL", [terminal("Terminal 3", 900)]), raw);
  assert.deepEqual(del.terminals.map((t) => t.name), ["Terminal 3", "Terminal 2"]);
  assert.equal(fixMap(del, raw).terminals.length, 2, "once, however often it's applied");
  assert.throws(() => fixMap(base("DEL", []), []), /no building/, "a building that's gone from the data stops the build");
  const cdg = fixMap(base("CDG", [terminal("Terminal 2E", 0)]), []);
  assert.ok(cdg.terminals.some((t) => t.name === "Terminal 2F"));
  // Every fix still does something in the maps that ship.
  for (const [code, fix] of Object.entries(MAP_FIXES)) {
    const names = mapOf(code).terminals.map((t) => t.name);
    for (const name of [...Object.values(fix.add ?? {}), ...Object.keys(fix.draw ?? {})]) assert.ok(names.includes(name), `${code}: ${name} isn't on the map`);
    for (const name of fix.drop ?? []) assert.ok(!names.includes(name), `${code}: ${name} is still on the map`);
  }
});
