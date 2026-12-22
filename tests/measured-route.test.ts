import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { airportNav } from "../src/shared/data/airport-nav";
import { gatePoint, gatesOnWay, isInZone, originGeometry, placeAt, routeGeometry, zoneMarkers, type AirportMapData, type Pt } from "../src/shared/lib/airport-map";
import { isClosed } from "../src/shared/lib/lounge-access";
import { loungesAt } from "../src/shared/lib/lounge-directory";
import { formatWalk, measureRoute, passing, rankMeasured, turnFor, type MeasuredRoute } from "../src/shared/lib/measured-route";
import { landsideMode, parseGate, resolveOrigin, routeTo, type Origin } from "../src/shared/lib/wayfinding";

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
const ranked = (code: string, from: string): MeasuredRoute[] =>
  rankMeasured(
    loungesAt(code)
      .filter((l) => !isClosed(l, "2026-12-22"))
      .flatMap((l) => measureRoute(mapOf(code), airportNav[code], at(code, from), l) ?? []),
  );
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

test("closest first: by the walk the map measures, with lounges behind another checkpoint after the ones you can walk to", () => {
  const found: [string, string, string][] = [
    ["ATL", "B18", "Concourse B"],
    ["DEN", "B32", "Concourse B"],
    ["SEA", "N10", "North Satellite"],
    ["DFW", "D20", "Terminal D"],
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
      assert.ok(m.steps.every((s) => s.minutes >= 1), what);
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
  for (const code of ["AMS", "BOS", "DTW", "HKG"]) {
    const [data, nav] = [mapOf(code), airportNav[code]];
    for (const z of nav.zones) {
      if (!z.gates?.length) continue;
      const own = gatesOnWay(data, nav, [z.id]);
      for (const g of own) assert.ok(z.gates.some((r) => r.prefix === parseGate(g.label)?.prefix), `${code}: ${g.label} isn't one of ${z.name}'s gates`);
    }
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

test("where you can only use your own terminal's lounges, the others are shown but never ranked", () => {
  const all = loungesAt("LHR").flatMap((l) => measureRoute(mapOf("LHR"), airportNav.LHR, at("LHR", "@5"), l) ?? []);
  const off = all.filter((m) => m.route.offLimits);
  assert.ok(off.length > 0);
  for (const m of off) assert.equal(m.steps.length, 0, "no steps for a way you can't go");
  assert.ok(rankMeasured(all).every((m) => !m.route.offLimits));
});
