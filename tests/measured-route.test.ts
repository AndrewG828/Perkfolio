import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { airportNav } from "../src/shared/data/airport-nav";
import { gatePoint, gatesOnWay, isInZone, originGeometry, placeAt, routeGeometry, zoneMarkers, type AirportMapData, type Pt } from "../src/shared/lib/airport-map";
import { isClosed } from "../src/shared/lib/lounge-access";
import { loungesAt } from "../src/shared/lib/lounge-directory";
import { formatWalk, measureRoute, passing, pausesOf, rankMeasured, stepTime, stretchOf, turnFor, type MeasuredRoute } from "../src/shared/lib/measured-route";
import { landsideMode, parseGate, resolveOrigin, routeTo, type Origin } from "../src/shared/lib/wayfinding";
import { withLounges } from "./lounge-data";

const maps = new Map<string, AirportMapData>();
const mapOf = (code: string) => {
  if (!maps.has(code)) maps.set(code, JSON.parse(readFileSync(join(__dirname, "..", "public", "airport-maps", `${code}.json`), "utf8")));
  return maps.get(code)!;
};
const at = (code: string, from: string): Origin => {
  const r = resolveOrigin(airportNav[code], from);
  assert.ok(r.ok, `${code} ${from}`);
  return r.origin;
};
const ranked = (code: string, from: string, data = mapOf(code)): MeasuredRoute[] => {
  const origin = at(code, from);
  return rankMeasured(
    loungesAt(code)
      .filter((l) => !isClosed(l, "2026-12-22"))
      .flatMap((l) => measureRoute(data, airportNav[code], origin, l) ?? []),
  );
};
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

test("closest first: by the walk the map measures, with lounges behind another checkpoint after the ones you can walk to", () => {
  const found: [string, string, string][] = [
    ["ATL", "B18", "Concourse B"],
    ["DEN", "B32", "Concourse B"],
    ["SEA", "N10", "North Satellite"],
    ["DFW", "D20", "Terminal D"],
    ["HKG", "@East", "East Hall"],
    ["ARN", "F60", "Pier F, past passport control"],
  ];
  for (const [code, gate, where] of found) {
    const [first, ...rest] = ranked(code, gate);
    assert.equal(first.route.zones.length, 1, `${code} ${gate}: the closest is in ${where}`);
    assert.ok(rest.every((m) => m.exact >= first.exact || m.route.reclearsSecurity), `${code} ${gate}`);
    const back = rest.findIndex((m) => m.route.reclearsSecurity);
    if (back >= 0) assert.ok(rest.slice(back).every((m) => m.route.reclearsSecurity), `${code}: walks come first`);
  }
});

test("a measured route's steps add up, cover the line in order, and end at the lounge", () => {
  for (const [code, from] of [["ATL", "B18"], ["JFK", "B32"], ["LHR", "@5"], ["DEN", "landside"], ["SIN", "@1C"], ["AMS", "D7"]]) {
    for (const m of ranked(code, from)) {
      const what = `${code} ${from} → ${m.lounge.id}`;
      assert.equal(m.minutes, m.steps.reduce((s, x) => s + x.minutes, 0), what);
      // The total is the measured time, rounded; a step under half a minute is 0 rather than adding a minute to it.
      assert.equal(m.minutes, Math.max(1, Math.round(m.exact)), what);
      assert.ok(m.steps.every((s) => Number.isInteger(s.minutes) && s.minutes >= 0), what);
      if (m.meters === null) continue;
      assert.ok(Math.abs(m.meters - m.steps.reduce((s, x) => s + (x.meters ?? 0), 0)) < 1, `${what}: meters`);
      const spans = m.steps.flatMap((s) => (s.span ? [s.span] : []));
      spans.forEach(([a, b], i) => {
        assert.ok(a <= b + 1e-9 && a >= (i ? spans[i - 1][1] - 1e-6 : 0), `${what}: step ${i} covers ${a}–${b}`);
      });
      if (spans.length) assert.ok(spans[spans.length - 1][1] > 0.999, `${what}: the last step ends at the lounge`);
    }
  }
});

test("steps name the turn out of your gate and gates on the way, as the concourse you're in names them", () => {
  assert.equal(turnFor([0, -1], [1, 0]), "right", "facing north, east is to the right");
  assert.equal(turnFor([0, -1], [-1, 0]), "left");
  assert.equal(turnFor([0, -1], [0.2, -1]), "straight");
  assert.equal(turnFor([0, -1], [0, 1]), null, "back the way you came isn't a turn");
  assert.equal(passing([]), undefined);
  assert.equal(passing(["B20"]), "Past gate B20");
  assert.equal(passing(["B20", "B22"]), "Past gates B20 and B22");
  assert.equal(passing(["B20", "B23", "B22", "B25"]), "Past gates B20 to B25");
  assert.equal(passing(["B25", "B22", "B23", "B20", "B21"]), "Past gates B25 to B20", "counting down when you walk that way");
  assert.equal(passing(["A2", "A3", "B1"]), "Past gates A2 to B1");
  // Where the numbers don't run along the walk, the first and the last you pass, not the lowest and the highest.
  const walks: [string, string, string][] = [
    ["Hong Kong's gate 2 to the West Hall", "1 525 524 523 522 521 520 11 10 12 23 24 34 33 35 36", "Past gates 1 to 36"],
    ["Los Angeles's gate 70 to Terminal 6", "71 61 60 63 62 65 64 67", "Past gates 71 to 67"],
    ["Houston's gate B63 to the train", "B62 B66 B61 B67 B68 B60", "Past gates B62 to B60"],
    ["Newark's gate A29 to the exit", "A27 A9 A10 A26 A11 A25 A12 A24 A23 A14 A22", "Past gates A27 to A22"],
  ];
  for (const [walk, gates, note] of walks) assert.equal(passing(gates.split(" ")), note, walk);
  for (const code of ["AMS", "BOS", "DTW", "HKG"]) {
    const [data, nav] = [mapOf(code), airportNav[code]];
    for (const z of nav.zones) {
      if (!z.gates?.length) continue;
      const own = gatesOnWay(data, nav, [z.id]);
      for (const g of own) assert.ok(z.gates.some((r) => r.prefix === parseGate(g.label)?.prefix), `${code}: ${g.label} isn't one of ${z.name}'s gates`);
    }
  }
});

test("the first step says which way to turn", () => {
  for (const [code, gate, id, says] of [["ATL", "T14", "delta-sky-club-atl-t", /^Turn left out of gate T14 and walk to Delta Sky Club/], ["ORD", "B12", "united-club-ord-b18", /^Turn (left|right) out of gate B12 and walk to United Club/]] as const) {
    const lounge = loungesAt(code).find((l) => l.id === id);
    assert.ok(lounge, id);
    assert.match(measureRoute(mapOf(code), airportNav[code], at(code, gate), lounge)!.steps[0].text, says);
  }
});

test("distances read as people there say them", () => {
  assert.equal(formatWalk(4, false), "10 m");
  assert.equal(formatWalk(236, false), "240 m");
  assert.equal(formatWalk(996, false), "1.0 km", "not 1000 m");
  assert.equal(formatWalk(1540, false), "1.5 km");
  assert.equal(formatWalk(60, true), "200 ft");
  assert.equal(formatWalk(300, true), "0.2 mi");
  assert.equal(formatWalk(1609, true), "1.0 mi");
});

test("a trip outside security is by what the airport names first", () => {
  assert.equal(landsideMode("free AirTrain"), "train");
  assert.equal(landsideMode("Free shuttle bus, or a 10-minute walk"), "bus");
  assert.equal(landsideMode("Walk through the main hall"), "walk");
  assert.equal(landsideMode("Skyline train or walk"), "train");
  for (const [code, nav] of Object.entries(airportNav)) assert.ok(["walk", "bus", "train"].includes(landsideMode(nav.landside.how)), code);
});

test("the map shows where you are even with no lounge to go to, and says nothing before you've said", () => {
  const [data, nav] = [mapOf("JFK"), airportNav.JFK];
  const here = originGeometry(data, nav, at("JFK", "B32"));
  assert.ok(here?.start && !here.end && !here.segments.length);
  // Inside, by the gate (the map has it out at the plane's nose).
  const gate = gatePoint(data, nav, nav.zones.find((z) => z.id === "4B")!, "B32")!;
  assert.ok(dist(here.start, gate) < 45);
  assert.ok(isInZone(data, nav, here.start, "4B"));
  assert.equal(originGeometry(data, nav, { kind: "landside" }), null);
});

test("a tap or the phone's location is that spot: its zone, its gate when one is there, and where the line starts", () => {
  const [data, nav] = [mapOf("DEN"), airportNav.DEN];
  const zone = nav.zones.find((z) => z.gates?.some((r) => r.prefix === "B"))!;
  const gate = gatePoint(data, nav, zone, "B32")!;
  const place = placeAt(data, nav, [gate[0] + 6, gate[1] + 4]);
  assert.equal(place?.zone, zone.id);
  assert.ok(place?.gate, "right by a gate");
  assert.equal(placeAt(data, nav, [gate[0] + 9000, gate[1]]), null, "not at the airport");
  // Halfway between two gates' doors, the route starts there, not at a gate or in the concourse's middle.
  const spot: Pt = [gate[0] + 25, gate[1]];
  const lounge = loungesAt("DEN")[0];
  const origin: Origin = { kind: "gate", zone: zone.id, at: spot };
  const geo = routeGeometry(data, nav, origin, routeTo(nav, origin, lounge)!, lounge);
  assert.equal(geo.startAt, "spot");
  assert.ok(geo.start && dist(geo.start, spot) < 60, "within a few steps of the tap");
});

test("only typed a terminal: the line starts in the middle of it, on its own floor", () => {
  for (const code of Object.keys(airportNav)) {
    const [data, nav] = [mapOf(code), airportNav[code]];
    const lounge = loungesAt(code)[0];
    for (const z of nav.zones) {
      const origin: Origin = { kind: "gate", zone: z.id };
      const geo = originGeometry(data, nav, origin);
      if (!geo?.start) continue;
      assert.equal(geo.startAt, "zone", `${code} ${z.id}`);
      assert.ok(isInZone(data, nav, geo.start, z.id), `${code}: the middle of ${z.name} is somewhere else`);
      if (lounge) assert.ok(routeTo(nav, origin, lounge), `${code} ${z.id} → ${lounge.id}`);
    }
    assert.ok(zoneMarkers(data, nav).length > 0, code);
  }
});

test("lounges that don't say where in the terminal they are come out equally far, with no made-up distance", () => {
  const hall = ["centurion-jfk-t4", "capital-one-jfk-t4", "chase-sapphire-jfk-t4"];
  const says = { location: "After security" };
  withLounges(Object.fromEntries(hall.map((id) => [id, says])), () => {
    const list = ranked("JFK", "B53", structuredClone(mapOf("JFK")));
    const found = list.filter((m) => hall.includes(m.lounge.id));
    assert.deepEqual(found.map((m) => m.lounge.id), loungesAt("JFK").map((l) => l.id).filter((id) => hall.includes(id)), "in the data's order: none is nearer");
    assert.equal(new Set(found.map((m) => m.exact)).size, 1);
    for (const { lounge, approx, meters, steps } of found) {
      const last = steps[steps.length - 1];
      assert.ok(approx && meters === null && last.meters === undefined && last.note === undefined, `${lounge.id}: the last walk isn't measured`);
      assert.ok(steps.slice(0, -1).every((s) => s.meters !== undefined), `${lounge.id}: the walk to Terminal 4's hall is`);
    }
    const byGate = list.find((m) => m.lounge.id === "delta-sky-club-jfk-t4-b")!; // near gate B31
    assert.ok(!byGate.approx && byGate.meters !== null);
  });
  // But not ones in another part of the terminal: from Reagan's D gates, Concourse C is past the middle of Terminal 2's hall.
  const terminal = "Terminal 2";
  withLounges({ "centurion-dca-t2": { terminal, location: "After security" }, "admirals-club-dca-t2": { terminal, location: "Near gate C60" } }, () => {
    const list = ranked("DCA", "D39", structuredClone(mapOf("DCA")));
    const [inHall, inC] = ["centurion-dca-t2", "admirals-club-dca-t2"].map((id) => list.find((m) => m.lounge.id === id)!);
    assert.ok(inHall.approx && inC.approx && inC.exact > inHall.exact + 1, `the hall is ${inHall.exact} min away, Concourse C ${inC.exact}`);
  });
});

test("a lounge that only says its side of the concourse, or two terminals, is estimated around there", () => {
  // Denver's Concourse B: nearer from that side of it, further from the other.
  const denver = { "united-club-den-b-west": { location: "West side" }, "united-club-fly-den-b": { location: "Center of concourse" }, "united-club-den-b-east": { location: "East side" } };
  withLounges(denver, () => {
    const data = structuredClone(mapOf("DEN"));
    const order = (from: string) => ranked("DEN", from, data).flatMap((m) => (m.lounge.id in denver ? [m.lounge.location] : []));
    assert.deepEqual(order("B15"), ["West side", "Center of concourse", "East side"]);
    assert.deepEqual(order("B75"), ["East side", "Center of concourse", "West side"]);
  });
  // Philadelphia's D and E: from the far end of either one, a little further than the lounge right between the two.
  withLounges({ "delta-sky-club-phl-de": { terminal: "Terminals D/E", location: undefined }, "chase-sapphire-phl-de": { location: "D/E connector" } }, () => {
    const data = structuredClone(mapOf("PHL"));
    for (const from of ["D12", "E15"]) {
      const list = ranked("PHL", from, data);
      const [either, between] = ["delta-sky-club-phl-de", "chase-sapphire-phl-de"].map((id) => list.find((m) => m.lounge.id === id)!);
      const more = either.exact - between.exact;
      assert.ok(either.approx && !between.approx && more > 0 && more < 3, `from ${from}: ${either.exact} and ${between.exact} min`);
    }
  });
});

test("Amsterdam: lounges for flights on your side of passport control come first, however close the others are", () => {
  const [schengen, nonSchengen, centurion] = ["pp-ams-aspire-26", "pp-ams-aspire-41", "centurion-ams"];
  const orders: [string, string[]][] = [
    ["D60", [schengen, nonSchengen, centurion]],
    ["B17", [schengen, nonSchengen, centurion]],
    ["E18", [nonSchengen, centurion, schengen]],
    ["landside:L1", [schengen, nonSchengen, centurion]],
  ];
  for (const [from, ids] of orders) assert.deepEqual(ranked("AMS", from).map((m) => m.lounge.id), ids, from);
});

test("before security, the way to each checkpoint is measured like any other", () => {
  // Miami's concourses are joined by a walk through the public halls. From Concourse F's, E and H are next door.
  const list = ranked("MIA", "landside:F");
  for (const m of list) {
    const outside = m.steps.filter((s) => s.kind === "landside");
    assert.ok(outside.length === 1 && outside[0].span && outside[0].meters! > 50, `${m.lounge.id}: ${outside.map((s) => s.text)}`);
    assert.ok(!m.steps.some((s) => s.kind === "exit"), `${m.lounge.id}: there's no secure area to leave`);
  }
  const zone = (m: MeasuredRoute) => m.route.zones[m.route.zones.length - 1];
  assert.deepEqual([...new Set(list.map(zone))], ["E", "H", "D", "J"]);
  assert.ok(list[list.length - 1].exact - list[0].exact > 5, "the far end of Concourse D is further");
});

test("the way to a lounge before security is one short walk, from the check-in hall or out from a gate", () => {
  const lounge = loungesAt("MTY").find((l) => l.beforeSecurity)!;
  for (const [from, kind] of [["landside:B", "arrive"], ["B12", "exit"]]) {
    const m = measureRoute(mapOf("MTY"), airportNav.MTY, at("MTY", from), lounge)!;
    assert.deepEqual(m.steps.map((s) => s.kind), [kind], from);
    assert.ok(m.meters! > 0 && m.meters! < 120 && m.minutes <= 2 && m.steps[0].span, `${from}: ${m.meters} m`);
  }
});

test("there's no total distance when part of the walk is outside, off the map", () => {
  // Sacramento's terminals are a walk through the parking garage apart.
  const lounge = loungesAt("SMF").find((l) => l.id === "escape-smf-a")!;
  const m = measureRoute(mapOf("SMF"), airportNav.SMF, at("SMF", "landside:B"), lounge)!;
  assert.ok(!m.approx && m.meters === null);
  assert.ok(m.steps[m.steps.length - 1].meters! > 0, "the walk inside is still measured");
});

test("two rides in a row that the map draws as one line are one step", () => {
  // Washington Dulles, as if the train to Concourse A were another one: both leave from the main terminal's station.
  const nav = structuredClone(airportNav.IAD);
  nav.links.find((l) => l.a === "Main" && l.b === "A")!.via = "east train";
  const lounge = loungesAt("IAD").find((l) => l.id === "chase-sapphire-iad-etihad")!;
  const m = measureRoute(structuredClone(mapOf("IAD")), nav, at("IAD", "C5"), lounge)!;
  const rides = m.steps.filter((s) => s.kind === "train");
  assert.deepEqual(rides.map((s) => s.text), ["Take the AeroTrain to Main Terminal, then take the east train to Concourse A"]);
  assert.ok(rides[0].span && rides[0].minutes === 9);
});

test("a walk through a hall two zones share goes straight across it, but never by some other way", () => {
  const walk = (code: string, from: string, id: string) => {
    const { geo } = measureRoute(mapOf(code), airportNav[code], at(code, from), loungesAt(code).find((l) => l.id === id)!)!;
    const line = geo.segments.flatMap((s) => s.pts);
    return { modes: geo.segments.map((s) => s.mode), detour: line.slice(1).reduce((sum, p, i) => sum + dist(line[i], p), 0) / dist(geo.start!, geo.end!) };
  };
  // Gate 36 is across the hall from the lounge by gate 60: by the door between their two zones it was 1.3 times as far.
  assert.ok(walk("HKG", "36", "centurion-hkg-t1").detour < 1.15);
  assert.ok(walk("AMS", "D74", "pp-ams-aspire-41").detour < 1.4, "it used to go past the lounge and back");
  // Honolulu: the shorter way would leave the building for a passage outside, over two gaps.
  assert.deepEqual(walk("HNL", "E9", "alaska-plumeria-lounge-hnl").modes, ["walk"]);
  // So does the part of a long walk that comes by the door: around the corner of Reagan's hall, not up it and back;
  // where two buildings touch, too (Miami); and to Terminal 3's station, not past it and back (Singapore).
  const far: [string, string, string, number][] = [
    ["DCA", "C30", "delta-sky-club-dca-b", 420],
    ["AMS", "E22", "centurion-ams", 580],
    ["BOS", "E1", "chase-sapphire-bos", 660],
    ["MIA", "E10", "centurion-mia-d", 1010],
    ["SIN", "A21", "plaza-premium-sin-t1", 1145],
  ];
  for (const [code, from, id, most] of far) {
    const { meters } = measureRoute(mapOf(code), airportNav[code], at(code, from), loungesAt(code).find((l) => l.id === id)!)!;
    assert.ok(meters! < most, `${code} ${from} → ${id}: ${Math.round(meters!)} m`);
  }
});

test("a lounge right where its concourse begins: the walk to the concourse is the whole way", () => {
  const ways: [string, string, string, RegExp][] = [
    ["MSP", "C3", "delta-sky-club-msp-f", /walk to Concourse F/],
    ["DCA", "E53", "capital-one-landing-dca-t2", /walk to National Hall/],
    ["CLT", "E5", "centurion-clt", /walk to Concourse D/],
  ];
  for (const [code, from, id, there] of ways) {
    const { steps, meters } = measureRoute(mapOf(code), airportNav[code], at(code, from), loungesAt(code).find((l) => l.id === id)!)!;
    assert.match(steps[0].text, there);
    assert.equal(steps.length, 2);
    // It used to be half of the way, with the other half for "Walk to Delta Sky Club".
    assert.ok(steps[0].meters! > 0.95 * meters!, `${code}: ${Math.round(steps[0].meters!)} of ${Math.round(meters!)} m`);
  }
});

test("a zone the way only runs past isn't a stop on it, but what to know about it stays", () => {
  // Amsterdam's D gates are off Lounge 2, which the walk to Lounge 1 goes by without entering.
  const { route, steps } = measureRoute(mapOf("AMS"), airportNav.AMS, at("AMS", "D31"), loungesAt("AMS").find((l) => l.id === "pp-ams-aspire-26")!)!;
  assert.deepEqual(route.zones, ["D", "L2", "L1"]);
  assert.match(steps[0].text, /walk to Lounge 1/);
  assert.match(steps[0].caution!, /^Passport control/);
  assert.equal(steps.length, 2);
});

test("where you can only use your own terminal's lounges, the others are shown but never ranked", () => {
  const all = loungesAt("LHR").flatMap((l) => measureRoute(mapOf("LHR"), airportNav.LHR, at("LHR", "@5"), l) ?? []);
  const off = all.filter((m) => m.route.offLimits);
  assert.ok(off.length > 0);
  for (const m of off) assert.equal(m.steps.length, 0, "no steps for a way you can't go");
  assert.ok(rankMeasured(all).every((m) => !m.route.offLimits));
});

test("a step's own line: how far when it's worth saying, and no step takes no time", () => {
  assert.equal(stepTime({ meters: 76.2, minutes: 1 }, true), "250 ft · 1 min");
  assert.equal(stepTime({ meters: 76.2, minutes: 1 }, false), "80 m · 1 min");
  assert.equal(stepTime({ meters: 12, minutes: 0 }, true), "50 ft · under 1 min");
  assert.equal(stepTime({ meters: 3, minutes: 0 }, true), "under 1 min", "a few steps aren't a distance");
  assert.equal(stepTime({ minutes: 15 }, true), "15 min", "a security line has none");
});

test("every step has its place on the map: its own stretch, or the spot between its neighbors'", () => {
  const steps = [{ span: [0, 0.4] as [number, number] }, {}, { span: [0.4, 0.7] as [number, number] }, { span: [0.72, 1] as [number, number] }, {}];
  assert.deepEqual(stretchOf(steps, 0), [0, 0.4]);
  assert.deepEqual(stretchOf(steps, 1), [0.4, 0.4], "a security line between two walks");
  assert.deepEqual(stretchOf(steps, 4), [1, 1], "after the last one");
  assert.deepEqual(stretchOf([{}, { span: [0, 1] }], 0), [0, 0], "before the first one");
  assert.equal(stretchOf([{}, {}], 1), null, "no way drawn");
  assert.deepEqual(pausesOf(steps).map((p) => p.step), steps.flatMap((s, i) => (s.span ? [] : [i])), "the preview stops at each of them");
  assert.deepEqual(pausesOf([{}, { span: [0, 0.6] }, {}, {}, { span: [0.6, 1] }]), [{ step: 0, at: 0 }, { step: 2, at: 0.6 }, { step: 3, at: 0.6 }]);
  assert.deepEqual(pausesOf([{}, {}]), []);
});
