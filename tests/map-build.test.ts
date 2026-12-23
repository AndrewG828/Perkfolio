import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildScene, WATER_REACH } from "../scripts/airport-scene";
import { fixMap, MAP_FIXES } from "../scripts/map-fixes";
import { groundAt, MAX_DIST } from "../src/frontend/features/lounges/map3d/camera";
import { inRing, unflat } from "../src/frontend/features/lounges/map3d/geometry";
import { airportGeo } from "../src/shared/data/airport-geo";
import { airportNav } from "../src/shared/data/airport-nav";
import type { AirportMapData } from "../src/shared/lib/airport-map";
import type { AirportScene } from "../src/shared/lib/airport-scene";
import { gateRef } from "../src/shared/lib/gate-refs";
import { build, labelGates, projector, type OsmElement } from "../src/shared/lib/osm-airport";

const dir = join(__dirname, "..", "public");
const codes = (folder: string) => readdirSync(join(dir, folder)).filter((f) => f.endsWith(".json")).map((f) => f.replace(".json", "")).sort();
const mapOf = (code: string): AirportMapData => JSON.parse(readFileSync(join(dir, "airport-maps", `${code}.json`), "utf8"));
const sceneOf = (code: string): AirportScene => JSON.parse(readFileSync(join(dir, "airport-scenes", `${code}.json`), "utf8"));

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
    const scene = sceneOf(code);
    assert.equal(scene.code, code);
    assert.match(scene.attribution, /OpenStreetMap/);
    assert.match(mapOf(code).attribution, /OpenStreetMap/);
    for (const p of scene.planes) assert.ok(p.length === 4 && p.every(Number.isFinite) && p[3] > 8 && p[3] < 90, `${code}: a plane ${p[3]} m long`);
  }
});

test("every map counts its meters from the airport's coordinates, as \"Use my location\" does", () => {
  for (const code of codes("airport-maps")) {
    const { lat, lon } = airportGeo[code];
    assert.deepEqual(mapOf(code).origin, [lat, lon], `${code}: the coordinates changed, so its map has to be built again (maps:build --replace)`);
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

// --- Water ----------------------------------------------------------------------------------------------------------

type Spot = [number, number];
type Line = ReturnType<typeof box>;
const ringArea = (r: readonly Spot[]) => Math.abs(r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0)) / 2;

/** Tells whether a spot is in a scene's water: inside an area's outline, and not on one of the islands in it. */
function waterTest(scene: AirportScene): (p: Spot) => boolean {
  const areas = scene.water.map((rings) => rings.map((r) => unflat(r)));
  return (p) => areas.some(([outline, ...islands]) => inRing(p, outline) && !islands.some((i) => inRing(p, i)));
}

/** What the builder makes of some raw data around one 100 m terminal: its airfield reaches 950 m each way. */
function sceneOfRaw(raw: OsmElement): AirportScene {
  const terminals: AirportMapData["terminals"] = [{ name: "Terminal 1", rings: [[[-50, -50], [50, -50], [50, 50], [-50, 50]]] }];
  return buildScene("NRT", [raw], { code: "NRT", origin: [0, 0], terminals, runways: [], gates: [], attribution: "test" });
}
const at = (x: number, y: number, w: number, h: number) => box("NRT", x, y, w, h);
const water = (kind: string, line: Line) => way(1, { natural: "water", water: kind }, line);
const river = (line: Line) => water("river", line);
const sea = (outlines: Line[], islands: Line[]): OsmElement => ({
  type: "relation",
  id: 1,
  tags: { natural: "water", water: "ocean" },
  members: [...outlines.map((geometry) => ({ type: "way", role: "outer", geometry })), ...islands.map((geometry) => ({ type: "way", role: "inner", geometry }))],
});

test("a river is drawn from its banks, never from its center line, and a puddle not at all", () => {
  const banks = at(0, 300, 600, 60);
  assert.equal(sceneOfRaw(river(banks)).water.length, 1);
  assert.deepEqual(sceneOfRaw(river(banks.slice(0, 4))).water, [], "a line that doesn't come back has no inside");
  for (const size of [0.3, 3, 30]) assert.deepEqual(sceneOfRaw(river(at(0, 300, size, size))).water, [], `${size} m across is too small to draw`);
});

test("which water is drawn: ponds as far as they show, canals only where they're wide, no pools or shipping lanes", () => {
  const cases: [string, string, Line, number][] = [
    ["a pond by the terminal", "pond", at(300, 0, 60, 60), 1],
    ["a pond past the airfield", "pond", at(3000, 0, 60, 60), 1],
    ["a pond out of the picture", "pond", at(WATER_REACH + 100, 0, 60, 60), 0],
    ["a canal as wide as a river", "canal", at(0, 500, 800, 60), 1],
    ["a ditch", "canal", at(0, 500, 800, 8), 0],
    ["a river as narrow as a ditch", "river", at(0, 500, 800, 8), 1],
    ["a shipping lane", "fairway", at(0, 500, 800, 300), 0],
    ["a pool", "swimming_pool", at(0, 500, 60, 60), 0],
  ];
  for (const [what, kind, outline, areas] of cases) assert.equal(sceneOfRaw(water(kind, outline)).water.length, areas, what);
});

test("islands stay land: at the scene's edge, in a lagoon on another island, and each in its own water", () => {
  const lagoon = at(-300, 0, 160, 160);
  const islands = { airport: at(-200, 0, 700, 700), edge: at(WATER_REACH - 100, 0, 600, 300), islet: at(-300, 0, 60, 60), rock: at(400, 700, 15, 15) };
  const scene = sceneOfRaw(sea([at(0, 0, 3 * WATER_REACH, 3 * WATER_REACH), lagoon], Object.values(islands)));
  assert.deepEqual(scene.water.map((rings) => rings.length - 1), [2, 1], "two islands in the sea, one in the lagoon, and no rock");
  const wet = waterTest(scene);
  const spots: [string, Spot, boolean][] = [
    ["the terminal", [0, 0], false],
    ["the sea beside its island", [400, 0], true],
    ["the scene's corner", [10 - WATER_REACH, WATER_REACH - 10], true],
    ["the island at the edge", [WATER_REACH - 200, 0], false],
    ["where the edge cuts it off", [WATER_REACH - 5, 0], false],
    ["the lagoon", [-240, 0], true],
    ["its islet", [-300, 0], false],
    ["the rock, too small to draw", [400, 695], true],
  ];
  for (const [what, spot, expected] of spots) assert.equal(wet(spot), expected, what);
  for (const ring of scene.water.flat().map((r) => unflat(r))) {
    assert.notDeepEqual(ring[0], ring[ring.length - 1], "a ring doesn't repeat its first point");
    assert.ok(ring.flat().every((n) => Math.abs(n) <= WATER_REACH), "nothing goes past the scene's edge");
  }
});

test("a sea that only goes around the island, out of the picture, isn't in it", () => {
  const [around, land] = [3 * WATER_REACH, 2.2 * WATER_REACH];
  assert.deepEqual(sceneOfRaw(sea([at(0, 0, around, around)], [at(0, 0, land, land)])).water, []);
});

test("a creek narrower than the drawing's precision is water all along, not a chain of puddles", () => {
  /** The creek winds, with a ripple; its banks are 2.5 m to either side, square to the way it runs. */
  const middle = (x: number) => 300 + 30 * Math.sin(x / 130) + 5 * Math.sin(x / 23);
  const point = (x: number, y: number) => at(x, y, 0, 0)[0];
  const spot = (x: number, side: number) => {
    const slope = Math.atan(middle(x + 1) - middle(x));
    return point(x - Math.sin(slope) * side, middle(x) + Math.cos(slope) * side);
  };
  const xs = Array.from({ length: 81 }, (_, i) => i * 10 - 400);
  const [bank, other] = [xs.map((x) => spot(x, -2.5)), [...xs].reverse().map((x) => spot(x, 2.5))];
  // With a lake at its end most of the water is wide, so its average width says nothing about the creek.
  const lake = [point(450, 100), point(750, 100), point(750, 600), point(450, 600)];
  for (const [what, line] of [["on its own", [...bank, ...other, bank[0]]], ["flowing into a lake", [...bank, ...lake, ...other, bank[0]]]] as const) {
    const wet = waterTest(sceneOfRaw(river([...line])));
    const dry = xs.slice(1, -1).filter((x) => !wet(projector("NRT")(spot(x, 0))));
    assert.deepEqual(dry, [], `${what}: simplified any further, its banks would cross`);
  }
});

test("nothing stands in the water at any airport: no gate, parked plane, runway or terminal", () => {
  /** A parked plane's nose, middle and tail. */
  const plane = ([x, y, heading, length]: AirportScene["planes"][number]) => {
    const h = (heading * Math.PI) / 180;
    return [0, 0.5, 1].map((k): Spot => [x - Math.sin(h) * length * k, y + Math.cos(h) * length * k]);
  };
  for (const code of codes("airport-maps")) {
    const [map, scene] = [mapOf(code), sceneOf(code)];
    const wet = waterTest(scene);
    const standing: Record<string, Spot[]> = {
      gates: map.gates.map((g) => [g.x, g.y]),
      "points on parked planes": scene.planes.flatMap(plane),
      "runway points": map.runways.flat(),
      "terminal corners": map.terminals.flatMap((t) => t.rings.flat()),
    };
    for (const [what, spots] of Object.entries(standing)) assert.equal(spots.filter(wet).length, 0, `${code}: ${what} in the water (of ${spots.length})`);
  }
});

test("the real water is still there, and goes on past the edge of the picture", () => {
  // In hectares, without the islands: LaGuardia's and San Francisco's bays, and the sea around Hong Kong's airport (whose
  // island would add 2,100).
  for (const [code, least, most] of [["LGA", 7500, 8200], ["SFO", 13_700, 14_900], ["HKG", 21_000, 22_900]] as const) {
    const areas = sceneOf(code).water.map((rings) => rings.map((r) => ringArea(unflat(r)) / 10_000));
    const hectares = Math.max(...areas.map(([outline, ...islands]) => outline - islands.reduce((sum, a) => sum + a, 0)));
    assert.ok(hectares > least && hectares < most, `${code}: ${Math.round(hectares)} ha of water, not ${least}–${most}`);
  }
  // Cut off at the airfield, the sea ended in a straight line in the first view of these.
  for (const code of ["BOS", "HND", "HNL", "JFK", "LGA", "SAN", "SFO", "SYD"])
    assert.equal(Math.max(...sceneOf(code).water.flat(2).map(Math.abs)), WATER_REACH, `${code}: its water is cut off`);
  // The top of the picture when the map is zoomed out all the way, tilted as it opens.
  const frame = { width: 984, height: 666, pad: { top: 0, right: 0, bottom: 0, left: 0 } };
  const [, north] = groundAt({ x: 0, y: 0, dist: MAX_DIST, heading: 0, tilt: 50 }, frame, frame.width / 2, 0)!;
  assert.ok(Math.abs(north) < WATER_REACH, `the map shows ${Math.round(-north)} m`);
});

// --- Fixes ----------------------------------------------------------------------------------------------------------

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
  const [ref, x, y] = MAP_FIXES.IAD.strays![0];
  const iad = fixMap(base("IAD", [terminal("Concourse E", 1000)], [{ ref, x, y, t: null }, { ref, x: 1067, y: 1179, t: "Concourse E" }]), []);
  assert.deepEqual(iad.gates.map((g) => g.x), [1067], "the label on the ramp goes, the gate stays");
  // Every fix still does something in the maps that ship.
  for (const [code, fix] of Object.entries(MAP_FIXES)) {
    const names = mapOf(code).terminals.map((t) => t.name);
    for (const name of [...Object.values(fix.add ?? {}), ...Object.keys(fix.draw ?? {})]) assert.ok(names.includes(name), `${code}: ${name} isn't on the map`);
    for (const name of fix.drop ?? []) assert.ok(!names.includes(name), `${code}: ${name} is still on the map`);
    for (const [ref, x, y] of fix.strays ?? []) assert.ok(!mapOf(code).gates.some((g) => g.ref === ref && Math.hypot(g.x - x, g.y - y) < 5), `${code}: the stray ${ref} is still on the map`);
  }
});
