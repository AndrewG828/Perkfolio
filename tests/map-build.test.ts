import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildScene, WATER_REACH_METERS } from "../scripts/airport-scene";
import { fixMap, MAP_FIXES } from "../scripts/map-fixes";
import { toElement } from "../scripts/overture";
import { terminalBuildings } from "../scripts/terminal-buildings";
import { groundAt, MAX_DIST } from "../src/frontend/features/lounges/map3d/camera";
import { airportGeo } from "../src/shared/data/airport-geo";
import { airportNav } from "../src/shared/data/airport-nav";
import type { AirportMapData } from "../src/shared/lib/airport-map";
import { unflat, type AirportScene } from "../src/shared/lib/airport-scene";
import { gateRef } from "../src/shared/lib/gate-refs";
import { areaOf, isInRing, type Pt } from "../src/shared/lib/map-geometry";
import { build, labelGates, projector, type OsmElement } from "../src/shared/lib/osm-airport";

const dir = join(__dirname, "..", "public");
const codes = (folder: string) => readdirSync(join(dir, folder)).filter((f) => f.endsWith(".json")).map((f) => f.replace(".json", "")).sort();
const mapOf = (code: string): AirportMapData => JSON.parse(readFileSync(join(dir, "airport-maps", `${code}.json`), "utf8"));
const sceneOf = (code: string): AirportScene => JSON.parse(readFileSync(join(dir, "airport-scenes", `${code}.json`), "utf8"));

const box = (code: string, east: number, south: number, width: number, height: number) => {
  const g = airportGeo[code];
  const at = (x: number, y: number) => ({ lat: g.lat - y / 111_320, lon: g.lon + x / (111_320 * Math.cos((g.lat * Math.PI) / 180)) });
  const [x0, y0, x1, y1] = [east - width / 2, south - height / 2, east + width / 2, south + height / 2];
  return [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)];
};
const way = (id: number, tags: Record<string, string>, geometry: { lat: number; lon: number }[]): OsmElement => ({ type: "way", id, tags, geometry });
const gate = (code: string, id: number, ref: string, east: number, south: number): OsmElement => {
  const [spot] = box(code, east, south, 0, 0);
  return { type: "node", id, tags: { aeroway: "gate", ref }, ...spot };
};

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

test("a map from raw data: names in our letters, courtyards kept, gates in their terminals, and an area that takes in a far-off terminal", () => {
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
  assert.deepEqual(map.area, [60, -50, 4050, 119], "from the gates to the far side of the old terminal");
});

test("which buildings are the terminals: ones with gates, ones named like a terminal, and the halls joined to them", () => {
  const code = "NRT";
  type Place = [east: number, south: number, width: number, height: number];
  const buildings: [what: string, tags: Record<string, string>, place: Place, gates: Pt[], isTerminal: boolean][] = [
    ["a building with two gates", { building: "yes" }, [0, 0, 200, 40], [[-60, 25], [60, 25]], true],
    ["an unnamed hall joined to it", { building: "yes" }, [130, 0, 60, 60], [], true],
    ["the baggage claim behind that hall", { building: "yes", name: "Baggage Claim" }, [190, 0, 60, 60], [], true],
    ["a hall across the road", { building: "yes" }, [190, -100, 60, 60], [], false],
    ["a garage joined to the terminal, with gates beside it", { building: "parking" }, [0, -60, 200, 80], [[-60, -105], [60, -105]], false],
    ["a hotel joined to the terminal", { building: "yes", name: "Terminal Hotel" }, [-140, 0, 80, 40], [], false],
    ["a concourse with its gates under canopies", { building: "yes", name: "Concourse B" }, [400, -60, 100, 40], [], true],
    ["one of those canopies", { building: "roof" }, [380, -30, 10, 10], [[380, -30]], false],
    ["the other one", { building: "roof" }, [420, -30, 10, 10], [[420, -30]], false],
    ["a shelter with one gate", { building: "yes" }, [600, 100, 10, 10], [[600, 100]], false],
    ["a terminal without a gate on the map", { building: "yes", name: "Terminal C" }, [700, 0, 100, 60], [], true],
    ["a cargo terminal", { building: "yes", name: "Cargo Terminal" }, [700, 200, 100, 60], [], false],
    ["a terminal across the airfield", { building: "yes", name: "Terminal 9" }, [2000, 0, 100, 60], [], false],
    ["a concourse", { building: "yes", name: "Concourse E" }, [0, 300, 100, 40], [[-20, 325], [20, 325]], true],
    ["the next concourse", { building: "yes", name: "Concourse F" }, [100, 300, 100, 40], [[80, 325], [120, 325]], true],
    ["one outline over both of those", { building: "yes", name: "Central Terminal" }, [50, 300, 200, 40], [], false],
  ];
  const terminals = terminalBuildings(code, [
    ...buildings.map(([, tags, place], i) => way(i, tags, box(code, ...place))),
    ...buildings.flatMap(([, , , gates]) => gates).map(([east, south], i) => gate(code, i, String(i + 1), east, south)),
  ]);
  buildings.forEach(([what, , , , isTerminal], i) => assert.equal(terminals.some((t) => t.id === i), isTerminal, what));
  assert.ok(terminals.every((t) => t.tags?.aeroway === "terminal"), "tagged as OpenStreetMap tags them");
});

test("a gate in two outlines is in the more specific one", () => {
  const code = "NRT";
  const raw = [
    way(1, { building: "yes", name: "Terminal 1" }, box(code, 0, 0, 300, 200)),
    way(2, { building: "yes", name: "Concourse A" }, box(code, 0, 60, 200, 40)),
    gate(code, 1, "A1", -50, 60),
    gate(code, 2, "A2", 50, 60),
    gate(code, 3, "10", 0, -60),
  ];
  const map = build(code, { elements: [...terminalBuildings(code, raw), ...raw.filter((e) => e.tags?.aeroway === "gate")] });
  assert.deepEqual(map.gates.map((g) => [g.ref, g.t]), [["A1", "Concourse A"], ["A2", "Concourse A"], ["10", "Terminal 1"]]);
});

test("Overture's rows become OpenStreetMap elements, and a building keeps the id that map fixes know it by", () => {
  const ring = [[8, 50], [9, 50], [9, 51], [8, 50]];
  const hole = [[8.5, 50.1], [8.6, 50.1], [8.6, 50.2], [8.5, 50.1]];
  const line = ring.map(([lon, lat]) => ({ lat, lon }));
  const sources = [{ dataset: "OpenStreetMap", record_id: "w284907731@12" }];
  const garage = { class: "parking", height: 21.04, num_floors: 6, sources, geometry: { type: "Polygon", coordinates: [ring] } };
  const bay = { class: "bay", geometry: { type: "Polygon", coordinates: [ring, hole] } };
  const train = { subtype: "rail", class: "monorail", rail_flags: [{ values: ["is_tunnel"] }], geometry: { type: "LineString", coordinates: ring } };
  const b32 = { source_tags: { aeroway: "gate", ref: "B32" }, geometry: { type: "Point", coordinates: [8, 50] } };
  const garageTags = { building: "parking", height: "21", "building:levels": "6", osm: "w284907731" };
  assert.deepEqual(toElement("buildings", garage, 1), { type: "way", id: 1, tags: garageTags, geometry: line });
  assert.deepEqual(toElement("water", bay, 2)?.members?.map((m) => m.role), ["outer", "inner"]);
  assert.deepEqual(toElement("ways", train, 3), { type: "way", id: 3, tags: { railway: "monorail", tunnel: "yes" }, geometry: line });
  assert.deepEqual(toElement("airport", b32, 4), { type: "node", id: 4, lat: 50, lon: 8, tags: { aeroway: "gate", ref: "B32" } });
});

type Line = ReturnType<typeof box>;

function inWaterOf(scene: AirportScene): (p: Pt) => boolean {
  const areas = scene.water.map((rings) => rings.map((r) => unflat(r)));
  return (p) => areas.some(([outline, ...islands]) => isInRing(p, outline) && !islands.some((i) => isInRing(p, i)));
}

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
    ["a pond out of the picture", "pond", at(WATER_REACH_METERS + 100, 0, 60, 60), 0],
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
  const islands = { airport: at(-200, 0, 700, 700), edge: at(WATER_REACH_METERS - 100, 0, 600, 300), islet: at(-300, 0, 60, 60), rock: at(400, 700, 15, 15) };
  const scene = sceneOfRaw(sea([at(0, 0, 3 * WATER_REACH_METERS, 3 * WATER_REACH_METERS), lagoon], Object.values(islands)));
  assert.deepEqual(scene.water.map((rings) => rings.length - 1), [2, 1], "two islands in the sea, one in the lagoon, and no rock");
  const wet = inWaterOf(scene);
  const spots: [string, Pt, boolean][] = [
    ["the terminal", [0, 0], false],
    ["the sea beside its island", [400, 0], true],
    ["the scene's corner", [10 - WATER_REACH_METERS, WATER_REACH_METERS - 10], true],
    ["the island at the edge", [WATER_REACH_METERS - 200, 0], false],
    ["where the edge cuts it off", [WATER_REACH_METERS - 5, 0], false],
    ["the lagoon", [-240, 0], true],
    ["its islet", [-300, 0], false],
    ["the rock, too small to draw", [400, 695], true],
  ];
  for (const [what, spot, expected] of spots) assert.equal(wet(spot), expected, what);
  for (const ring of scene.water.flat().map((r) => unflat(r))) {
    assert.notDeepEqual(ring[0], ring[ring.length - 1], "a ring doesn't repeat its first point");
    assert.ok(ring.flat().every((n) => Math.abs(n) <= WATER_REACH_METERS), "nothing goes past the scene's edge");
  }
});

test("a sea that only goes around the island, out of the picture, isn't in it", () => {
  const [around, land] = [3 * WATER_REACH_METERS, 2.2 * WATER_REACH_METERS];
  assert.deepEqual(sceneOfRaw(sea([at(0, 0, around, around)], [at(0, 0, land, land)])).water, []);
});

test("a creek narrower than the drawing's precision is water all along, not a chain of puddles", () => {
  const middle = (x: number) => 300 + 30 * Math.sin(x / 130) + 5 * Math.sin(x / 23);
  const point = (x: number, y: number) => at(x, y, 0, 0)[0];
  const besideMiddle = (x: number, meters: number) => {
    const slope = Math.atan(middle(x + 1) - middle(x));
    return point(x - Math.sin(slope) * meters, middle(x) + Math.cos(slope) * meters);
  };
  const xs = Array.from({ length: 81 }, (_, i) => i * 10 - 400);
  const [bank, otherBank] = [xs.map((x) => besideMiddle(x, -2.5)), [...xs].reverse().map((x) => besideMiddle(x, 2.5))];
  const lake = [point(450, 100), point(750, 100), point(750, 600), point(450, 600)];
  const creeks: [string, Line][] = [
    ["on its own", [...bank, ...otherBank, bank[0]]],
    ["with a lake that makes the water wide on average", [...bank, ...lake, ...otherBank, bank[0]]],
  ];
  for (const [what, line] of creeks) {
    const wet = inWaterOf(sceneOfRaw(river(line)));
    const dry = xs.slice(1, -1).filter((x) => !wet(projector("NRT")(besideMiddle(x, 0))));
    assert.deepEqual(dry, [], `${what}: simplified any further, its banks would cross`);
  }
});

test("gates across a narrow hall from each other both get planes, but none that would stand across a road", () => {
  const hall: Pt[] = [[-300, -10], [300, -10], [300, 10], [-300, 10]];
  const gates = Array.from({ length: 16 }, (_, i) => ({ ref: `B${i + 1}`, x: Math.floor(i / 2) * 70 - 245, y: i % 2 ? 10 : -10, t: null }));
  const planesOnEachSide = (...raw: OsmElement[]) => {
    const map: AirportMapData = { code: "NRT", origin: [0, 0], terminals: [{ name: "Concourse B", rings: [hall] }], runways: [], gates, attribution: "test" };
    const southOfHall = buildScene("NRT", raw, map).planes.map(([, y]) => y > 0);
    return { north: southOfHall.filter((s) => !s).length, south: southOfHall.filter(Boolean).length };
  };
  const roadInTheSouth = way(1, { highway: "primary" }, at(0, 50, 600, 0).slice(0, 2));
  const apronInTheSouth = way(2, { aeroway: "apron" }, at(0, 60, 700, 100));
  const { north, south } = planesOnEachSide();
  assert.ok(north >= 5 && south >= 5, `${north} and ${south} planes at 8 gates each`);
  assert.deepEqual(planesOnEachSide(roadInTheSouth), { north, south: 0 });
  assert.deepEqual(planesOnEachSide(roadInTheSouth, apronInTheSouth), { north, south }, "a road over the apron is an airside one");
});

test("nothing stands in the water at any airport: no gate, parked plane, runway or terminal", () => {
  const noseMiddleAndTail = ([x, y, heading, length]: AirportScene["planes"][number]) => {
    const h = (heading * Math.PI) / 180;
    return [0, 0.5, 1].map((k): Pt => [x - Math.sin(h) * length * k, y + Math.cos(h) * length * k]);
  };
  for (const code of codes("airport-maps")) {
    const [map, scene] = [mapOf(code), sceneOf(code)];
    const wet = inWaterOf(scene);
    const standing: Record<string, Pt[]> = {
      gates: map.gates.map((g) => [g.x, g.y]),
      "points on parked planes": scene.planes.flatMap(noseMiddleAndTail),
      "runway points": map.runways.flat(),
      "terminal corners": map.terminals.flatMap((t) => t.rings.flat()),
    };
    for (const [what, spots] of Object.entries(standing)) assert.equal(spots.filter(wet).length, 0, `${code}: ${what} in the water (of ${spots.length})`);
  }
});

test("the real water is still there, and goes on past the edge of the picture", () => {
  for (const [code, least, most] of [["LGA", 7500, 8200], ["SFO", 13_700, 14_900], ["HKG", 21_000, 22_900]] as const) {
    const areas = sceneOf(code).water.map((rings) => rings.map((r) => areaOf(unflat(r)) / 10_000));
    const hectares = Math.max(...areas.map(([outline, ...islands]) => outline - islands.reduce((sum, a) => sum + a, 0)));
    assert.ok(hectares > least && hectares < most, `${code}: ${Math.round(hectares)} ha of water around its islands, not ${least}–${most}`);
  }
  for (const code of ["BOS", "HND", "HNL", "JFK", "LGA", "SAN", "SFO", "SYD"])
    assert.equal(Math.max(...sceneOf(code).water.flat(2).map(Math.abs)), WATER_REACH_METERS, `${code}: its water ends before the edge of the picture`);
  const frame = { width: 984, height: 666, pad: { top: 0, right: 0, bottom: 0, left: 0 } };
  const [, north] = groundAt({ x: 0, y: 0, dist: MAX_DIST, heading: 0, tilt: 50 }, frame, frame.width / 2, 0)!;
  assert.ok(Math.abs(north) < WATER_REACH_METERS, `zoomed out all the way, the map shows ${Math.round(-north)} m: more than there's water for`);
});

const terminal = (name: string | null, x: number): AirportMapData["terminals"][number] => ({ name, rings: [[[x, 0], [x + 100, 0], [x + 100, 80], [x, 80]]] });
const base = (code: string, terminals: AirportMapData["terminals"], gates: AirportMapData["gates"] = []): AirportMapData => ({ code, origin: [0, 0], terminals, runways: [], gates, attribution: "test" });

test("map fixes: buildings named, added, drawn and left out", () => {
  const mex = fixMap(base("MEX", [terminal("Terminal 1", 0), terminal("Terminal ADO", 300)], [{ ref: "5", x: 1, y: 1, t: "Terminal 1" }, { ref: "9", x: 301, y: 1, t: "Terminal ADO" }]), []);
  assert.deepEqual(mex.terminals.map((t) => t.name), ["Terminal 1"]);
  assert.deepEqual(mex.gates.map((g) => g.ref), ["5"], "with its gates");
  const id = Object.keys(MAP_FIXES.DEL.nameTerminals!)[0];
  const raw: OsmElement[] = [way(1, { osm: id, building: "yes" }, box("DEL", 0, 0, 120, 90))];
  const del = fixMap(base("DEL", [terminal("Terminal 3", 900)]), raw);
  assert.deepEqual(del.terminals.map((t) => t.name), ["Terminal 3", "Terminal 2"]);
  assert.equal(fixMap(del, raw).terminals.length, 2, "once, however often it's applied");
  const terminal2 = del.terminals[1];
  assert.deepEqual(fixMap(base("DEL", [{ ...terminal2, name: null }]), raw).terminals, [terminal2], "one that's on the map without a name gets it");
  assert.throws(() => fixMap(base("DEL", []), []), /no building/, "a building that's gone from the data stops the build");
  const cdg = fixMap(base("CDG", [terminal("Terminal 2E", 0)]), []);
  assert.ok(cdg.terminals.some((t) => t.name === "Terminal 2F"));
  const [ref, x, y] = MAP_FIXES.IAD.strayGates![0];
  const iad = fixMap(base("IAD", [terminal("Concourse E", 1000)], [{ ref, x, y, t: null }, { ref, x: 1067, y: 1179, t: "Concourse E" }]), []);
  assert.deepEqual(iad.gates.map((g) => g.x), [1067], "the label on the ramp goes, the gate stays");
});

test("map fixes: buildings that aren't the terminal's come out of its outline, which then stays once", () => {
  const { cutOutBuildings = [], nameTerminals = {} } = MAP_FIXES.JFK;
  const raw = [...cutOutBuildings, ...Object.keys(nameTerminals)].map((osm, i) => way(i, { osm, building: "yes" }, box("JFK", 300 * i + 50, 40, 100, 80)));
  const terminal5 = terminal("Terminal 5", 900);
  const withTheOthers = { ...terminal5, rings: [...terminal5.rings, ...cutOutBuildings.flatMap((_, i) => terminal(null, 300 * i).rings)] };
  const jfk = fixMap(base("JFK", [terminal5, withTheOthers]), raw);
  assert.deepEqual(jfk.terminals.map((t) => [t.name, t.rings.length]), [["Terminal 5", 1], ["Terminal 6", 1]]);
});

test("the maps that ship have the terminals that map fixes name and draw, and not the terminals and gates they drop", () => {
  for (const [code, fix] of Object.entries(MAP_FIXES)) {
    const names = mapOf(code).terminals.map((t) => t.name);
    for (const name of [...Object.values(fix.nameTerminals ?? {}), ...Object.keys(fix.drawTerminals ?? {})]) assert.ok(names.includes(name), `${code}: ${name} isn't on the map`);
    for (const name of fix.dropTerminals ?? []) assert.ok(!names.includes(name), `${code}: ${name} is still on the map`);
    for (const [ref, x, y] of fix.strayGates ?? []) assert.ok(!mapOf(code).gates.some((g) => g.ref === ref && Math.hypot(g.x - x, g.y - y) < 5), `${code}: the stray ${ref} is still on the map`);
  }
});

test("in Beijing and Shanghai, gates carry the numbers on the signs, in the terminal they belong to", () => {
  const terminalOfGate = (code: string, ref: string) => mapOf(code).gates.filter((g) => g.ref.split("/").includes(ref)).map((g) => g.t);
  for (const [code, ref, terminal] of [
    ["PEK", "5", "Terminal 2"],
    ["PEK", "33", "Terminal 2"],
    ["PEK", "A5", "West Satellite"],
    ["PEK", "C28", "Terminal 3C"],
    ["PEK", "D05", "Terminal 3D"],
    ["PEK", "E19", "Terminal 3E"],
    ["PKX", "B36", "Main Terminal"],
    ["PKX", "E36", "Main Terminal"],
    ["PVG", "15", "Terminal 1"],
    ["PVG", "C73", "Terminal 2"],
    ["PVG", "D73", "Terminal 2"],
    ["PVG", "H159", "Satellite S2"],
    ["PVG", "G137", "Satellite S1"],
    ["SHA", "26", "Terminal 2"],
  ])
    assert.deepEqual(terminalOfGate(code, ref), [terminal], `${code} ${ref}`);
});
