import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { airportNav } from "../src/shared/data/airport-nav";
import { loungeSpots } from "../src/shared/data/lounge-spots";
import { lounges } from "../src/shared/data/lounges";
import { gateOf, loungesAt } from "../src/shared/lib/lounge-access";
import { gateNodes, gatePoint, isInZone, loungePoint, originGeometry, routeGeometry, spotKnown, trainStations, zoneAnchor, zoneAt, type AirportMapData, type Pt } from "../src/shared/lib/airport-map";
import { parseGate, routeTo, zoneForLounge } from "../src/shared/lib/wayfinding";
import { labelGates, projector } from "../src/shared/lib/osm-airport";
import { build } from "../scripts/build-airport-maps";
import { withLounges } from "./lounge-data";

// A tiny made-up ATL: concourses as columns 300 m apart, gates 1..20 down each one.
const concourses = ["T", "A", "B", "C", "D", "E", "F"];
const data: AirportMapData = {
  code: "ATL",
  origin: [33.64, -84.43],
  terminals: concourses.map((c, i) => ({ name: `Concourse ${c}`, rings: [[[i * 300 - 20, -400], [i * 300 + 20, -400], [i * 300 + 20, 400], [i * 300 - 20, 400]]] })),
  runways: [],
  gates: concourses.flatMap((c, i) => Array.from({ length: 20 }, (_, n) => ({ ref: `${c}${n + 1}`, x: i * 300, y: -380 + n * 40, t: `Concourse ${c}` }))),
  attribution: "test",
};
const nav = airportNav.ATL;
const zone = (id: string) => nav.zones.find((z) => z.id === id)!;

/** True if a point is inside concourse `c`'s 40 m wide building in the made-up ATL. */
const inConcourse = (c: string, [x, y]: [number, number]) => {
  const cx = concourses.indexOf(c) * 300;
  return x >= cx - 20 && x <= cx + 20 && y >= -400 && y <= 400;
};

test("zone anchors sit in the middle of their gates, inside the building", () => {
  const a = zoneAnchor(data, nav, zone("E"))!;
  assert.ok(inConcourse("E", a), `${a}`);
  assert.ok(Math.abs(a[0] - 1500) <= 3 && Math.abs(a[1]) < 40, `${a}`);
});

test("gate and lounge positions come from the gate refs", () => {
  assert.deepEqual(gatePoint(data, nav, zone("B"), "B18"), [600, -380 + 17 * 40]);
  const centurion = loungesAt("ATL").find((l) => l.id === "centurion-atl-e")!;
  const p = loungePoint(data, nav, centurion)!; // near gate E11
  assert.ok(inConcourse("E", p) && Math.hypot(p[0] - 1500, p[1] - (-380 + 10 * 40)) < 5, `${p}`);
});

test("route geometry: walk to the train, ride A→E as one dashed segment, walk to the lounge", () => {
  const lounge = loungesAt("ATL").find((l) => l.id === "centurion-atl-e")!;
  const origin = { kind: "gate" as const, zone: "A", gate: parseGate("A2")! };
  const route = routeTo(nav, origin, lounge)!;
  const geo = routeGeometry(data, nav, origin, route, lounge);
  assert.ok(geo.start && Math.hypot(geo.start[0] - 300, geo.start[1] - (-380 + 1 * 40)) < 5, `${geo.start}`);
  assert.deepEqual(geo.segments.map((s) => s.mode), ["walk", "train", "walk"]);
  assert.equal(geo.segments[1].pts.length, 5); // A, B, C, D, E
  // The walks stay inside their concourses, down the middle rather than along the gates' facade.
  assert.ok(geo.segments[0].pts.every((p) => inConcourse("A", p)));
  assert.ok(geo.segments[2].pts.every((p) => inConcourse("E", p)));
  assert.ok(geo.segments[0].pts.every(([x]) => Math.abs(x - 300) <= 5));
});

test("build() projects OSM data and tags gates with their terminal", () => {
  const raw: Parameters<typeof build>[1] = {
    elements: [
      { type: "way", id: 1, tags: { aeroway: "terminal", name: "Concourse A" }, geometry: [{ lat: 33.64, lon: -84.431 }, { lat: 33.64, lon: -84.429 }, { lat: 33.641, lon: -84.429 }, { lat: 33.641, lon: -84.431 }, { lat: 33.64, lon: -84.431 }] },
      { type: "node", id: 2, lat: 33.6405, lon: -84.43, tags: { aeroway: "gate", ref: "a 12" } },
    ],
  };
  const out = build("ATL", raw);
  assert.equal(out.gates[0].ref, "A12");
  assert.equal(out.gates[0].t, "Concourse A");
  assert.equal(out.terminals.length, 1);
});

test("route geometry: a walk between concourses crosses where they meet, not through the hubs", () => {
  // Made-up CLT: concourse D along y=0 (D1..D10), concourse E heading north from D's far end (E1 nearest D10).
  const clt: AirportMapData = {
    code: "CLT",
    origin: [35.21, -80.94],
    terminals: [],
    runways: [],
    gates: [
      ...Array.from({ length: 10 }, (_, n) => ({ ref: `D${n + 1}`, x: n * 100, y: 0, t: "Concourse D" })),
      ...Array.from({ length: 10 }, (_, n) => ({ ref: `E${n + 1}`, x: 1000, y: 100 + n * 100, t: "Concourse E" })),
    ],
    attribution: "test",
  };
  const cltNav = airportNav.CLT;
  const lounge = loungesAt("CLT").find((l) => l.id === "admirals-club-clt-d")!;
  const origin = { kind: "gate" as const, zone: "E", gate: parseGate("E10")! };
  const route = routeTo(cltNav, origin, lounge)!;
  const geo = routeGeometry(clt, cltNav, origin, route, lounge);
  assert.deepEqual(geo.segments.map((s) => s.mode), ["walk"]);
  const pts = geo.segments[0].pts.map((p) => p.join(","));
  assert.ok(pts.includes("1000,100"), "leaves E at E1");
  assert.ok(pts.includes("900,0"), "enters D at D10");
});

test("gate refs: several letters cover their gate, and a gate missing from the map is placed by its neighbours", () => {
  // Made-up JFK: Terminal 1's "3AB" and "9", Terminal 8's 8, 10 and 12 (OSM has no gate 9 in Terminal 8).
  const jfk: AirportMapData = {
    code: "JFK",
    origin: [40.64, -73.78],
    terminals: [],
    runways: [],
    gates: [
      { ref: "3AB", x: 0, y: 0, t: "Terminal 1" },
      { ref: "9", x: 500, y: 0, t: "Terminal 1" },
      { ref: "8", x: 0, y: 300, t: "Terminal 8" },
      { ref: "10", x: 40, y: 300, t: "Terminal 8" },
      { ref: "12", x: 80, y: 300, t: "Terminal 8" },
    ],
    attribution: "test",
  };
  const z = (id: string) => airportNav.JFK.zones.find((x) => x.id === id)!;
  assert.deepEqual(gatePoint(jfk, airportNav.JFK, z("1"), "3"), [0, 0]);
  // Terminal 8's gate 9 is between its 8 and 10, not Terminal 1's gate 9.
  assert.deepEqual(gatePoint(jfk, airportNav.JFK, z("8"), "9"), [20, 300]);
  // Nothing numbered near gate 40: not on the map.
  assert.equal(gatePoint(jfk, airportNav.JFK, z("8"), "40"), null);
});

test("a gate is found however its number is written, but never under another letter or in another terminal", () => {
  /** Made-up terminals in a row, each with these gates. */
  const airport = (code: string, terminals: Record<string, string[]>): AirportMapData => ({
    code,
    origin: [0, 0],
    terminals: [],
    runways: [],
    gates: Object.entries(terminals).flatMap(([t, refs], i) => refs.map((ref, n) => ({ ref, x: i * 1000 + n * 40, y: 0, t }))),
    attribution: "test",
  });
  // San Jose's signs say A15 and B17, its map 15 and 17. Reagan's lounge is "above gate 15", its map's gate is B15.
  const sjc = airport("SJC", { "Terminal A": ["15", "16"], "Terminal B": ["17", "18"] });
  const dca = airport("DCA", { "Terminal 2, Concourse B": ["B15", "B16"], "Terminal 2, Concourse C": ["C15", "C23"] });
  // Terminal 2 at O'Hare has E and F gates; JFK's Terminals 1 and 8 both have a gate 9, and only one of them is mapped.
  const ord = airport("ORD", { "Terminal 2": ["E7", "F7", "F8"] });
  const jfk = airport("JFK", { "Terminal 1": ["9"], "Terminal 8": ["8", "10"] });
  const cases: [AirportMapData, string, string, string[]][] = [
    [sjc, "A", "A15", ["15"]],
    [sjc, "A", "15", ["15"]],
    [sjc, "B", "B17", ["17"]],
    [dca, "B", "15", ["B15"]],
    [dca, "C", "15", ["C15"]],
    [dca, "B", "C15", []],
    [ord, "EF", "F7", ["F7"]],
    [ord, "EF", "7", []], // which one?
    [ord, "EF", "8", ["F8"]],
    [ord, "EF", "E8", []],
    [jfk, "8", "9", []],
    [jfk, "1", "9", ["9"]],
  ];
  for (const [map, zone, label, refs] of cases) assert.deepEqual(gateNodes(map, airportNav[map.code], zone, label).map((g) => g.ref), refs, `${map.code} zone ${zone}, gate ${label}`);
});

test("a gate the map lacks goes by the closest number within five of it, else in the middle of its terminal", () => {
  // The made-up Atlanta's Concourse B has gates 1 to 20.
  const from = (label: string) => originGeometry(data, nav, { kind: "gate", zone: "B", gate: parseGate(label)! })!;
  const [last, middle] = [gatePoint(data, nav, zone("B"), "B20")!, zoneAnchor(data, nav, zone("B"))!];
  assert.equal(from("B20").startAt, "gate");
  for (const label of ["B22", "B25"]) {
    const { start, startAt } = from(label);
    assert.ok(startAt === "near-gate" && Math.hypot(start![0] - last[0], start![1] - last[1]) < 45, `${label}: ${startAt} at ${start}`);
  }
  const { start, startAt } = from("B26");
  assert.ok(startAt === "zone" && Math.hypot(start![0] - middle[0], start![1] - middle[1]) < 5, `B26: ${startAt} at ${start}`);
});

test("a gate numbered between two piers goes by the closest of their gates, not in the middle of the terminal", () => {
  // Made-up Charlotte: Concourse A is two piers with the apron between them, gates A9 to A13 along one and A21 to A25
  // along the other. Halfway between A13 and A21 is out by the planes.
  const clt: AirportMapData = {
    code: "CLT",
    origin: [35.21, -80.94],
    terminals: [{ name: "Concourse A", rings: [[[0, 0], [440, 0], [440, -400], [400, -400], [400, -40], [40, -40], [40, -400], [0, -400], [0, 0]]] }],
    runways: [],
    gates: [
      ...[9, 10, 11, 12, 13].map((n, i) => ({ ref: `A${n}`, x: 45, y: -220 - i * 40, t: "Concourse A" })),
      ...[21, 22, 23, 24, 25].map((n, i) => ({ ref: `A${n}`, x: 395, y: -380 + i * 40, t: "Concourse A" })),
    ],
    attribution: "test",
  };
  const a = airportNav.CLT.zones.find((z) => z.id === "A")!;
  for (const [label, closest] of [["A15", "A13"], ["A16", "A13"], ["A18", "A21"], ["A19", "A21"]]) {
    const { start, startAt } = originGeometry(clt, airportNav.CLT, { kind: "gate", zone: "A", gate: parseGate(label)! })!;
    const [x, y] = gatePoint(clt, airportNav.CLT, a, closest)!;
    assert.ok(startAt === "near-gate" && Math.hypot(start![0] - x, start![1] - y) < 45, `${label}: ${startAt} at ${start}, not by ${closest}`);
  }
});

test("a lounge with no gate goes by the spot on the map its location names", () => {
  const maps = new Map<string, AirportMapData>();
  /** A map with nothing placed on it yet. */
  const mapOf = (code: string) => {
    if (!maps.has(code)) maps.set(code, JSON.parse(readFileSync(join(__dirname, "..", "public", "airport-maps", `${code}.json`), "utf8")));
    return maps.get(code)!;
  };
  const loungeAt = (code: string, id: string) => loungesAt(code).find((l) => l.id === id)!;
  /** How far a spot is from a zone (m). */
  const toZone = (code: string, [x, y]: Pt, zone: string) => {
    for (let r = 0; r < 200; r += 4) for (let a = 0; a < 2 * Math.PI; a += 0.2) if (isInZone(mapOf(code), airportNav[code], [x + r * Math.cos(a), y + r * Math.sin(a)], zone)) return r;
    return Infinity;
  };
  // What each says, and the two parts of the terminal that meet there.
  const meets: [string, string, string, string, string][] = [
    ["CLT", "centurion-clt", "Mezzanine level between Concourses D and E, after security", "D", "E"],
    ["LAX", "delta-sky-club-lax-t3", "In the Sky Way corridor connecting Terminals 2 and 3", "2", "3"],
    ["AMS", "centurion-ams", "Between Piers E and F", "E", "F"],
    ["PHL", "chase-sapphire-phl-de", "D/E connector, just past security", "D", "E"],
    ["PHL", "pp-phl-minute-suites", "A/B connector", "AE", "B"],
    ["MIA", "pp-mia-turkish-hj", "3rd floor of the H–J connector, after security", "H", "J"],
    ["MSP", "escape-msp-t1", "Mezzanine level, above the entrance to Concourse E", "Mall", "E"],
    ["MSP", "delta-sky-club-msp-f", "At the start of Concourse F", "Mall", "F"],
    ["DCA", "capital-one-landing-dca-t2", "In National Hall, just before Concourse D", "NH", "D"],
    ["AMS", "pp-ams-aspire-41", "Level 3 of Lounge 2 (Panorama Deck), by Pier E", "L2", "E"],
  ];
  withLounges(Object.fromEntries(meets.map(([, id, location]) => [id, { location }])), () => {
    for (const [code, id, location, a, b] of meets) {
      const [map, nav, l] = [mapOf(code), airportNav[code], loungeAt(code, id)];
      const pin = loungePoint(map, nav, l)!;
      const away = [a, b].map((z) => toZone(code, pin, z));
      assert.ok(spotKnown(map, nav, l) && Math.max(...away) <= 30, `${code}, "${location}": ${away.join(" and ")} m from ${a} and ${b}`);
    }
  });

  maps.clear();
  const others: Record<string, { location: string }> = {
    // Charlotte's Concourses B and C don't touch: halfway between them, inside the atrium they both leave from.
    "pp-clt-minute-suites": { location: "Main Atrium between Concourses B and C, next to the food court" },
    "united-club-fly-den-b": { location: "Center of concourse" },
    "united-club-den-b-east": { location: "East side" },
    "centurion-jfk-t4": { location: "After security" },
  };
  withLounges(others, () => {
    const known = (code: string, id: string) => spotKnown(mapOf(code), airportNav[code], loungeAt(code, id));
    const atrium = loungePoint(mapOf("CLT"), airportNav.CLT, loungeAt("CLT", "pp-clt-minute-suites"))!;
    const [toB, toC] = ["B", "C"].map((z) => toZone("CLT", atrium, z));
    assert.ok(known("CLT", "pp-clt-minute-suites") && Math.abs(toB - toC) <= 20 && isInZone(mapOf("CLT"), airportNav.CLT, atrium, "Atrium"), `${toB} m from B, ${toC} m from C`);
    const [center, middle] = [loungePoint(mapOf("DEN"), airportNav.DEN, loungeAt("DEN", "united-club-fly-den-b"))!, zoneAnchor(mapOf("DEN"), airportNav.DEN, airportNav.DEN.zones.find((z) => z.id === "B")!)!];
    assert.ok(known("DEN", "united-club-fly-den-b") && Math.hypot(center[0] - middle[0], center[1] - middle[1]) < 40, `${center}, the concourse's middle at ${middle}`);
    assert.ok(!known("DEN", "united-club-den-b-east") && !known("JFK", "centurion-jfk-t4"), "a side or a checkpoint isn't a spot");
  });

  maps.clear();
  // Two lounges in one connector: the one midway has the spot where the concourses meet, so the other is on H's side.
  const connector: Record<string, { location: string }> = {
    "delta-sky-club-mia-h": { location: "Airside in the H–J connector, left of the Concourse H security checkpoint" },
    "pp-mia-turkish-hj": { location: "3rd floor of the H–J connector, after security (take the elevator midway between concourses H and J)" },
  };
  withLounges(connector, () => {
    const [byH, midway] = Object.keys(connector).map((id) => toZone("MIA", loungePoint(mapOf("MIA"), airportNav.MIA, loungeAt("MIA", id))!, "J"));
    assert.ok(midway < byH, `the lounge midway is ${midway} m from J, the one by H's checkpoint ${byH} m`);
  });
});

test("a lounge with coordinates of its own stands there, inside its terminal", () => {
  const maps = new Map<string, AirportMapData>();
  for (const [id, [lat, lon]] of Object.entries(loungeSpots)) {
    const l = lounges.find((x) => x.id === id);
    assert.ok(l, `${id} isn't a lounge`);
    const [code, nav] = [l.airportCode, airportNav[l.airportCode]];
    if (!maps.has(code)) maps.set(code, JSON.parse(readFileSync(join("public/airport-maps", `${code}.json`), "utf8")));
    const map = maps.get(code)!;
    const [spot, pin] = [projector(code)({ lat, lon }), loungePoint(map, nav, l)!];
    const off = Math.round(Math.hypot(pin[0] - spot[0], pin[1] - spot[1]));
    assert.ok(off <= 40, `${id} is ${off} m from its spot`);
    assert.ok(isInZone(map, nav, pin, zoneForLounge(nav, l)!.id), `${id} is in ${zoneAt(map, nav, pin)}`);
    assert.ok(spotKnown(map, nav, l), `${id} has a spot`);
  }
});

test("a public building keeps to its own walls, and the way from it goes to where security is", () => {
  for (const [code, id, terminal, lounge] of [
    ["SIN", "J", "1D", "plaza-premium-sin-t1"],
    ["HND", "3G", "3", "centurion-hnd-t3"],
  ]) {
    const map: AirportMapData = JSON.parse(readFileSync(join("public/airport-maps", `${code}.json`), "utf8"));
    const nav = airportNav[code];
    const zone = nav.zones.find((z) => z.id === id)!;
    const building = map.terminals.find((t) => t.name === zone.name)!;
    const [xs, ys] = [0, 1].map((i) => building.rings[0].map((p) => p[i]));
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    for (let x = x0 - 150; x <= x1 + 150; x += 10)
      for (let y = y0 - 150; y <= y1 + 150; y += 10) if (isInZone(map, nav, [x, y], id)) assert.ok(x > x0 - 5 && x < x1 + 5 && y > y0 - 5 && y < y1 + 5, `${code}: ${zone.name} has ${x},${y}`);
    // Walked in the public part up to the checkpoint, where a way from before security starts.
    const l = lounges.find((x) => x.id === lounge)!;
    const from = (zone: string) => routeGeometry(map, nav, { kind: "landside", zone }, routeTo(nav, { kind: "landside", zone }, l)!, l);
    const [geo, own] = [from(id), from(terminal)];
    const trip = geo.segments.filter((s) => s.mode === "landside");
    assert.equal(trip.length, 1, code);
    assert.deepEqual(trip[0].pts.at(-1), own.start, `${code}: security is where it is from Terminal ${terminal}`);
    assert.ok(isInZone(map, nav, geo.start!, id), code);
  }
});

test("a gate two places share is in the same stretch of the concourse for both", () => {
  // Delhi's Pier C (both sides of Terminal 3 count its gates), and Toronto's gates with two names.
  for (const [code, a, b] of [["DEL", "3D:31", "3I:31"], ["YYZ", "1D:D53", "1F:F53"], ["YYZ", "1E:E79", "1F:F79"], ["BOS", "C:C6", "E:E2"]]) {
    const map: AirportMapData = JSON.parse(readFileSync(join("public/airport-maps", `${code}.json`), "utf8"));
    const [one, two] = [a, b].map((at) => {
      const [zone, label] = at.split(":");
      const geo = originGeometry(map, airportNav[code], { kind: "gate", zone, gate: parseGate(label)! })!;
      assert.equal(geo.startAt, "gate", `${code} ${label}`);
      assert.ok(isInZone(map, airportNav[code], geo.start!, zone), `${code} ${label}`);
      return geo.start!;
    });
    assert.ok(Math.hypot(one[0] - two[0], one[1] - two[1]) < 30, `${code}: ${a} at ${one}, ${b} at ${two}`);
  }
});

test("a building named for two concourses is split between them (IAD's Concourse A & B)", () => {
  // One 1 km building: B gates on its west half, A gates on its east half.
  const iad: AirportMapData = {
    code: "IAD",
    origin: [38.95, -77.45],
    terminals: [{ name: "Concourse A & B", rings: [[[0, 0], [1000, 0], [1000, 40], [0, 40], [0, 0]]] }],
    runways: [],
    gates: [
      ...Array.from({ length: 10 }, (_, n) => ({ ref: `B${40 + n}`, x: 50 + n * 40, y: 45, t: "Concourse A & B" })),
      ...Array.from({ length: 10 }, (_, n) => ({ ref: `A${14 + n}`, x: 950 - n * 40, y: 45, t: "Concourse A & B" })),
    ],
    attribution: "test",
  };
  const iadNav = airportNav.IAD;
  const z = (id: string) => iadNav.zones.find((x) => x.id === id)!;
  const [a, b] = [zoneAnchor(iad, iadNav, z("A"))!, zoneAnchor(iad, iadNav, z("B"))!];
  assert.ok(b[0] < 500 && a[0] > 500, `A ${a}, B ${b}`);
  assert.equal(zoneAt(iad, iadNav, b), "B");
  // Each concourse's middle is inside the building, not on its wall.
  for (const p of [a, b]) assert.ok(p[1] > 8 && p[1] < 32, `${p}`);
});

test("a stray gate at the end of a pier is on the pier, not in the main hall the building is named for", () => {
  // Made-up Stockholm: one long building called Terminal 5, like the Marketplace in it. The D gates are along its west
  // end, the last one without its letter, and the E gates along the east.
  const name = "Terminal 5 (International)";
  const arn: AirportMapData = {
    code: "ARN",
    origin: [59.65, 17.93],
    terminals: [{ name, rings: [[[0, 0], [900, 0], [900, 40], [0, 40], [0, 0]]] }],
    runways: [],
    gates: [
      { ref: "24", x: 10, y: 45, t: name },
      ...[18, 16, 14, 12].map((n, i) => ({ ref: `D${n}`, x: 60 + i * 50, y: 45, t: name })),
      ...[1, 3, 5, 7].map((n, i) => ({ ref: `E${n}`, x: 650 + i * 50, y: 45, t: name })),
    ],
    attribution: "test",
  };
  for (const x of [12, 40, 210]) assert.equal(zoneAt(arn, airportNav.ARN, [x, 20]), "D", `${x} m from the end of Pier D`);
  assert.equal(zoneAt(arn, airportNav.ARN, zoneAnchor(arn, airportNav.ARN, airportNav.ARN.zones.find((z) => z.id === "5")!)!), "5", "the Marketplace is still on the map");
});

test("missing gates go by the neighbours on their own side when odd and even gates face each other", () => {
  // Made-up JFK Terminal 8: odd gates along the south side, even ones along the north; no gate 9.
  const jfk: AirportMapData = {
    code: "JFK",
    origin: [40.64, -73.78],
    terminals: [],
    runways: [],
    gates: [
      ...[1, 3, 5, 7].map((n, i) => ({ ref: `${n}`, x: i * 40, y: 0, t: "Terminal 8" })),
      ...[2, 4, 6, 8, 10].map((n, i) => ({ ref: `${n}`, x: i * 40, y: 40, t: "Terminal 8" })),
    ],
    attribution: "test",
  };
  const p = gatePoint(jfk, airportNav.JFK, airportNav.JFK.zones.find((x) => x.id === "8")!, "9")!;
  assert.ok(p[1] < 20, `gate 9 at ${p} should be on the odd (south) side`);
});

test("Heathrow's gates go by their signs, not their stand numbers, each in its own terminal", () => {
  const terminals: AirportMapData["terminals"] = [
    { name: "Heathrow Terminal 5", rings: [[[0, 0], [400, 0], [400, 100], [0, 100], [0, 0]]] },
    { name: "Terminal 4", rings: [[[0, 1000], [400, 1000], [400, 1100], [0, 1100], [0, 1000]]] },
    { name: "Terminal 2A", rings: [[[0, 2000], [400, 2000], [400, 2100], [0, 2100], [0, 2000]]] },
  ];
  const lhr: AirportMapData = {
    code: "LHR",
    origin: [51.47, -0.45],
    terminals,
    runways: [],
    gates: labelGates(
      "LHR",
      [
        { ref: "A7", x: 100, y: 105, t: null },
        { ref: "A18", x: 300, y: 105, t: null },
        { ref: "409", x: 60, y: 1105, t: null },
        { ref: "410", x: 100, y: 1105, t: null },
        { ref: "223", x: 100, y: 2105, t: null },
        { ref: "236L", x: 300, y: 2105, t: null },
      ],
      terminals,
    ),
    attribution: "test",
  };
  assert.deepEqual(lhr.gates.map((g) => g.ref), ["A7", "A18", "9", "10", "A23", "B36"]);
  const z = (id: string) => airportNav.LHR.zones.find((x) => x.id === id)!;
  assert.deepEqual(gatePoint(lhr, airportNav.LHR, z("5"), "A7"), [100, 105]);
  assert.deepEqual(gatePoint(lhr, airportNav.LHR, z("4"), "10"), [100, 1105]);
  // On the grid: the terminal's middle inside it, and You at gate A7 inside the building by the gate (OSM has the gate
  // just outside its south wall), not out at the terminal's middle.
  const mid = zoneAnchor(lhr, airportNav.LHR, z("5"))!;
  assert.ok(mid[1] > 0 && mid[1] < 100, `${mid}`);
  const lounge = loungesAt("LHR").find((l) => zoneForLounge(airportNav.LHR, l)?.id === "5")!;
  const origin = { kind: "gate" as const, zone: "5", gate: parseGate("A7")! };
  const geo = routeGeometry(lhr, airportNav.LHR, origin, routeTo(airportNav.LHR, origin, lounge)!, lounge);
  assert.equal(geo.startAt, "gate");
  assert.ok(geo.start && geo.start[1] > 0 && geo.start[1] < 100 && Math.hypot(geo.start[0] - 100, geo.start[1] - 105) < 25, `You at ${geo.start}`);
});

test("with building outlines, a walk the buildings can't carry isn't drawn across the apron", () => {
  // Made-up IAD: Concourse A in two buildings 500 m apart (nothing joins them), the main terminal far away.
  const box = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  const iad: AirportMapData = {
    code: "IAD",
    origin: [38.95, -77.45],
    runways: [],
    terminals: [
      { name: "Concourse A", rings: [box(0, 0, 300, 40)] },
      { name: "Concourse A", rings: [box(800, 0, 1100, 40)] },
      { name: "Washington-Dulles International Airport, Main Terminal", rings: [box(0, -600, 400, -500)] },
    ],
    gates: [
      ...[1, 2, 3, 4, 5].map((n) => ({ ref: `A${n}`, x: n * 50, y: 45, t: "Concourse A" })),
      ...[10, 12, 14, 16, 18].map((n, i) => ({ ref: `A${n}`, x: 820 + i * 60, y: 45, t: "Concourse A" })),
    ],
    attribution: "test",
  };
  const nav = airportNav.IAD;
  const lounge = loungesAt("IAD").find((l) => zoneForLounge(nav, l)?.id === "A" && Number(/\d+/.exec(gateOf(l) ?? "")?.[0]) >= 10)!;
  const origin = { kind: "gate" as const, zone: "A", gate: parseGate("A2")! };
  const geo = routeGeometry(iad, nav, origin, routeTo(nav, origin, lounge)!, lounge);
  // You and the lounge are shown; nothing is drawn between the two buildings.
  assert.ok(geo.start && geo.start[0] < 300 && geo.end && geo.end[0] > 800, `${geo.start} → ${geo.end}`);
  for (const sg of geo.segments) for (const [x] of sg.pts) assert.ok(x < 310 || x > 790, `${sg.mode} drawn across the apron at x=${x}`);
});

test("trains stop at stations: DFW's terminals have two, and a train stops at the one nearer the lounge", () => {
  const data: AirportMapData = JSON.parse(readFileSync(join(__dirname, "..", "public", "airport-maps", "DFW.json"), "utf8"));
  const nav = airportNav.DFW;
  for (const zone of nav.zones) {
    const st = trainStations(data, nav, zone);
    assert.equal(st.length, 2, `Terminal ${zone.id}`);
    assert.ok(Math.hypot(st[0][0] - st[1][0], st[0][1] - st[1][1]) > 300, `Terminal ${zone.id} stations ${st}`);
    for (const p of st) assert.equal(zoneAt(data, nav, p), zone.id, `Terminal ${zone.id} station at ${p}`);
  }
  for (const lounge of loungesAt("DFW")) {
    const zone = zoneForLounge(nav, lounge);
    const end = loungePoint(data, nav, lounge);
    if (!zone || !end) continue;
    const stations = trainStations(data, nav, zone);
    for (const from of nav.zones.filter((z) => z.id !== zone.id)) {
      const origin = { kind: "gate" as const, zone: from.id };
      const geo = routeGeometry(data, nav, origin, routeTo(nav, origin, lounge)!, lounge);
      const train = geo.segments.find((sg) => sg.mode === "train")!;
      const stop = train.pts[train.pts.length - 1];
      assert.ok(stations.some((q) => q[0] === stop[0] && q[1] === stop[1]), `@${from.id} → ${lounge.id}: stops at ${stop}`);
      // The nearer station to the lounge (as the crow flies, give or take the buildings' bends).
      const [near] = [...stations].sort((a, b) => Math.hypot(a[0] - end[0], a[1] - end[1]) - Math.hypot(b[0] - end[0], b[1] - end[1]));
      const extra = Math.hypot(stop[0] - end[0], stop[1] - end[1]) - Math.hypot(near[0] - end[0], near[1] - end[1]);
      assert.ok(extra < 150, `@${from.id} → ${lounge.id}: stops ${Math.round(extra)} m further from the lounge than its other station`);
    }
  }
});

test("leaving the secure area from a concourse walks to the terminal with the exits first (JFK Terminal 4)", () => {
  // Made-up JFK: Terminal 4's main hall between Concourse A (west) and B (east); Terminal 8 a kilometer away.
  const jfk: AirportMapData = {
    code: "JFK",
    origin: [40.64, -73.78],
    terminals: [
      { name: "Terminal 4", rings: [[[0, 0], [200, 0], [200, 120], [0, 120], [0, 0]]] },
      { name: "Terminal 4, Concourse A", rings: [[[-500, 30], [0, 30], [0, 90], [-500, 90], [-500, 30]]] },
      { name: "Terminal 4, Concourse B", rings: [[[200, 30], [700, 30], [700, 90], [200, 90], [200, 30]]] },
      { name: "Terminal 8", rings: [[[-1000, -900], [-600, -900], [-600, -800], [-1000, -800], [-1000, -900]]] },
    ],
    runways: [],
    gates: [
      ...Array.from({ length: 10 }, (_, n) => ({ ref: `A${n + 1}`, x: -50 - n * 45, y: 95, t: "Terminal 4, Concourse A" })),
      ...Array.from({ length: 10 }, (_, n) => ({ ref: `B${n + 20}`, x: 250 + n * 45, y: 95, t: "Terminal 4, Concourse B" })),
      ...Array.from({ length: 8 }, (_, n) => ({ ref: `${2 * n + 1}`, x: -980 + n * 50, y: -795, t: "Terminal 8" })),
    ],
    attribution: "test",
  };
  const nav = airportNav.JFK;
  const lounge = loungesAt("JFK").find((l) => zoneForLounge(nav, l)?.id === "8")!;
  const origin = { kind: "gate" as const, zone: "4B", gate: parseGate("B29")! };
  const geo = routeGeometry(jfk, nav, origin, routeTo(nav, origin, lounge)!, lounge);
  const out = geo.segments.find((s) => s.mode === "landside")!;
  assert.equal(zoneAt(jfk, nav, out.pts[0]), "4", `the trip outside security starts at ${out.pts[0]}`);
  assert.equal(geo.segments[0].mode, "walk");
});

