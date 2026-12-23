import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { airportNav, type GateRule } from "../src/shared/data/airport-nav";
import { gateNodes, gatePoint, gatesOnWay, isInZone, originGeometry, placeAt, routeGeometry, zoneMarkers, type AirportMapData } from "../src/shared/lib/airport-map";
import { isClosed } from "../src/shared/lib/lounge-access";
import { gateOf, loungesAt } from "../src/shared/lib/lounge-directory";
import { distance, type Pt } from "../src/shared/lib/map-geometry";
import { distanceAndTime, formatWalk, measureRoute, passing, pausesOf, rankMeasured, stretchOf, turnFor, type MeasuredRoute } from "../src/shared/lib/measured-route";
import { landsideMode, originAt, parseGate, resolveOrigin, routeTo, type Origin, type ParsedGate } from "../src/shared/lib/wayfinding";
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
const refersTo = (r: GateRule, g: ParsedGate) => r.prefix === g.prefix && g.number >= (r.from ?? 0) && g.number <= (r.to ?? 999);
const ranked = (code: string, from: string, data = mapOf(code)): MeasuredRoute[] => {
  const origin = at(code, from);
  return rankMeasured(
    loungesAt(code)
      .filter((l) => !isClosed(l, "2026-12-22"))
      .flatMap((l) => measureRoute(data, airportNav[code], origin, l) ?? []),
  );
};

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
    assert.ok(rest.every((m) => m.exactMinutes >= first.exactMinutes || m.route.reclearsSecurity), `${code} ${gate}`);
    const back = rest.findIndex((m) => m.route.reclearsSecurity);
    if (back >= 0) assert.ok(rest.slice(back).every((m) => m.route.reclearsSecurity), `${code}: walks come first`);
  }
});

const wayTo = (code: string, from: string, lounge: string): MeasuredRoute => {
  const m = measureRoute(mapOf(code), airportNav[code], at(code, from), loungesAt(code).find((l) => l.id === lounge)!);
  assert.ok(m, `${code} ${from} → ${lounge}`);
  return m;
};

test("between concourses, the quickest way by the walk the map measures", () => {
  const found: [string, string, string, string, number][] = [
    ["IAH", "D3", "united-club-iah-c1", "D C", 4],
    ["MSP", "G1", "pp-msp-portal", "G Mall C", 7],
    ["SIN", "B1", "pp-sin-sats-premier-t2", "3B 3A 2F 2E", 15],
  ];
  for (const [code, gate, lounge, zones, atMost] of found) {
    const m = wayTo(code, gate, lounge);
    assert.equal(m.route.zones.join(" "), zones, `${code} ${gate} → ${lounge}`);
    assert.ok(m.minutes <= atMost, `${code} ${gate} → ${lounge}: ${m.minutes} min`);
  }
  assert.equal(ranked("IAH", "D3")[0].lounge.id, "united-club-iah-c1");
});

test("a bus only for connecting passengers isn't the way from outside security", () => {
  for (const [code, { zones, links }] of Object.entries(airportNav)) {
    const forConnections = links.filter((l) => l.connectingOnly);
    if (!forConnections.length) continue;
    assert.ok(forConnections.every((l) => l.mode === "bus" && l.caution), code);
    const outside: Origin[] = [{ kind: "landside" }, ...zones.map((z): Origin => ({ kind: "landside", zone: z.id }))];
    for (const origin of outside) for (const l of loungesAt(code)) assert.ok(!routeTo(airportNav[code], origin, l)?.links.some((link) => link.connectingOnly), `${code} ${origin.zone} → ${l.id}`);
  }
  assert.ok(wayTo("BOS", "E1", "delta-sky-club-bos-a18").route.links.some((l) => l.connectingOnly));
});

test("before security, lounges come in order of time, as each needs security once", () => {
  for (const [code, from] of [["BOS", "landside:B"], ["ORD", "landside:L"], ["MIA", "landside:E"], ["HKG", "landside:East"], ["SIN", "landside:3A"], ["PHX", "landside:4"]]) {
    const minutes = ranked(code, from)
      .filter((m) => !m.route.otherSide)
      .map((m) => m.minutes + m.route.minutesBack);
    assert.deepEqual(minutes, [...minutes].sort((a, b) => a - b), `${code} ${from}`);
  }
});

test("one before security in another terminal counts the way back to your own checkpoint, and says you still go through it", () => {
  const first: [string, string, string, string][] = [
    ["FRA", "landside:J", "pp-fra-skyteam-t3", "pp-fra-luxxlounge-t1"],
    ["MTY", "landside:C", "pp-mty-oma-c", "centurion-mty-b"],
    ["HKG", "landside:East", "plaza-premium-hkg-gate1", "plaza-premium-hkg-t2-landside"],
    ["SIN", "landside:3A", "pp-sin-sats-premier-t3", "pp-sin-changi-lounge-jewel"],
  ];
  for (const [code, from, yours, over] of first) {
    const list = ranked(code, from);
    const [here, there] = [yours, over].map((id) => list.findIndex((m) => m.lounge.id === id));
    assert.equal(here, 0, `${code} ${from} → ${yours}`);
    assert.ok(there > 0 && list[there].minutes < list[here].minutes, `${code} ${from} → ${over}`);
  }
  const [over] = wayTo("MTY", "landside:C", "centurion-mty-b").steps.filter((s) => s.kind === "landside");
  assert.equal(over.caution, "If you fly from Terminal C, you still go through security there afterwards.");
  assert.equal(wayTo("MTY", "landside:B", "centurion-mty-b").route.minutesBack, 0);
});

test("before security, going over to the lounge's own checkpoint first is the way when that's quicker", () => {
  const found: [string, string, string, boolean][] = [
    ["SFO", "landside:G", "pp-sfo-golden-gate-a", true],
    ["LAX", "landside:1", "united-club-lax-t7", true],
    ["SIN", "landside:J", "pp-sin-sats-premier-t3", true],
    ["LAX", "landside:2", "delta-sky-club-lax-t3", false],
    ["ATL", "landside:F", "admirals-club-atl-t", false],
    ["ARN", "landside:2", "amex-arn-t5", false],
    ["SIN", "landside:4", "plaza-premium-sin-t1", false],
  ];
  for (const [code, from, id, goesOver] of found) {
    const { route } = wayTo(code, from, id);
    assert.equal(route.changesTerminal, goesOver, `${code} ${from} → ${id}`);
    assert.equal(route.steps[0].kind, goesOver ? "landside" : "security", `${code} ${from} → ${id}`);
  }
});

test("over to a terminal that isn't joined to yours, the step says you go through security again for your flight", () => {
  const [over] = wayTo("BOS", "landside:B", "delta-sky-club-bos-a").steps.filter((s) => s.kind === "landside");
  assert.equal(over.caution, "If you fly from Terminal B, you go through security again there afterwards.");
  assert.ok(wayTo("SFO", "landside:G", "pp-sfo-golden-gate-a").steps.every((s) => !s.caution?.startsWith("If you fly from")), "joined after security");
});

test("a bus leaves from the gate its airport names, and gets you there at the other end's", () => {
  const found: [string, string, string, string | null, string | null][] = [
    ["EWR", "A5", "united-club-ewr-c1", "A28", "C71"],
    ["EWR", "C120", "united-club-ewr-a27", "C71", "A28"],
    ["BOS", "A17", "delta-sky-club-bos-e", null, "E13"],
    ["ORD", "C10", "pp-ord-wingtips-t5", "C18B", "M13"],
    ["ORD", "M20", "admirals-club-ord-hk", "M13", "K20"],
    ["ORD", "G5", "delta-sky-club-ord-t5", "G17", "M13"],
    ["ARN", "57", "amex-arn-t5", "61C", "F5"],
    ["LAX", "41", "alaska-lounge-lax-t6", "47A", "64C"],
    ["SIN", "@4", "plaza-premium-sin-t1", null, "C21"],
  ];
  for (const [code, from, id, leaves, arrives] of found) {
    const way = wayTo(code, from, id);
    const bus = way.geo.segments.find((s) => s.mode === "bus")!;
    const [boarding, ride] = [way.steps.findIndex((s) => s.kind === "bus") - 1, way.steps.find((s) => s.kind === "bus")!];
    const zones = way.route.links.find((l) => l.mode === "bus")!;
    const gateAt = (label: string) =>
      [label, label.replace(/[A-Z]$/, "")]
        .flatMap((name) => [zones.a, zones.b].map((id) => gatePoint(mapOf(code), airportNav[code], airportNav[code].zones.find((z) => z.id === id)!, name)))
        .find(Boolean)!;
    if (leaves) {
      assert.match(way.steps[boarding].text, new RegExp(`(walk to the bus at|the bus leaves from) gate ${leaves}$`, "i"), `${code} ${from}`);
      assert.ok(distance(bus.pts[0], gateAt(leaves)) < 60, `${code} ${from}: from ${leaves}`);
    } else assert.match(way.steps[boarding].text, /walk to the bus$/i, `${code} ${from}`);
    if (arrives) assert.ok(distance(bus.pts[bus.pts.length - 1], gateAt(arrives)) < 60, `${code} ${from}: to ${arrives}`);
    assert.ok(ride.minutes > 0);
  }
  assert.equal(wayTo("EWR", "A28", "united-club-ewr-c1").steps[0].kind, "bus", "no walk when you're at its gate");
});

test("a ride starts across a gap in the building only when that's nearer on foot", () => {
  const minutes = ["A19", "A22", "A23", "A25"].map((gate) => wayTo("PHX", gate, "united-club-phx-t3").minutes);
  assert.ok(Math.max(...minutes) - Math.min(...minutes) <= 3, `Phoenix's A gates: ${minutes}`);
});

test("a lounge you'd leave security for says what you go through again", () => {
  assert.equal(wayTo("HND", "@1", "pp-hnd-power-central-t1").route.leaves, "security");
  assert.equal(wayTo("SIN", "@1C", "pp-sin-changi-lounge-jewel").route.leaves, "immigration");
  assert.equal(wayTo("HND", "landside:1", "pp-hnd-power-central-t1").route.leaves, null);
});

test("a measured route's steps add up, cover the line in order, and end at the lounge", () => {
  for (const [code, from] of [["ATL", "B18"], ["JFK", "B32"], ["LHR", "@5"], ["DEN", "landside"], ["SIN", "@1C"], ["AMS", "D7"]]) {
    for (const m of ranked(code, from)) {
      const what = `${code} ${from} → ${m.lounge.id}`;
      assert.equal(m.minutes, m.steps.reduce((s, x) => s + x.minutes, 0), what);
      assert.equal(m.minutes, Math.max(1, Math.round(m.exactMinutes)), what);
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
  const numbersOutOfOrder: [string, string, string][] = [
    ["Hong Kong's gate 2 to the West Hall", "1 525 524 523 522 521 520 11 10 12 23 24 34 33 35 36", "Past gates 1 to 36"],
    ["Los Angeles's gate 70 to Terminal 6", "71 61 60 63 62 65 64 67", "Past gates 71 to 67"],
    ["Houston's gate B63 to the train", "B62 B66 B61 B67 B68 B60", "Past gates B62 to B60"],
    ["Newark's gate A29 to the exit", "A27 A9 A10 A26 A11 A25 A12 A24 A23 A14 A22", "Past gates A27 to A22"],
  ];
  for (const [walk, gates, note] of numbersOutOfOrder) assert.equal(passing(gates.split(" ")), note, `${walk}: the first and the last passed, not the lowest and the highest`);
  const fromS5 = new Set(["S5"]);
  assert.equal(passing(["S3", "S4", "S6", "S7", "S8"], fromS5), "Past gates S6 to S8", "from gate S5 nobody walks past S3 to S8");
  assert.equal(passing(["S4", "S6", "S3", "S7"], fromS5), "Past gates S6 and S7", "as many on either side: the way ends past S7");
  assert.equal(passing(["S4", "S6"], fromS5), "Past gates S4 and S6", "two gates are named one by one");
  assert.equal(passing(["A2", "A3", "B1"], fromS5), "Past gates A2 to B1");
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

const firstStep = (code: string, from: string, id: string) => measureRoute(mapOf(code), airportNav[code], at(code, from), loungesAt(code).find((l) => l.id === id)!)!.steps[0];

test("the turn is the one you take facing away from your gate's wall, on narrow piers and beside halls too", () => {
  const turns: [string, string, string, string][] = [
    ["IAD", "@Z:Z9", "united-club-iad-c", "Turn left out of gate Z9"],
    ["PHL", "@F:F6", "chase-sapphire-phl-de", "Turn left out of gate F6"],
    ["JFK", "@4B:B48", "centurion-jfk-t4", "Turn left out of gate B48"],
    ["IAH", "@B:B45", "centurion-iah-d", "Turn left out of gate B45"],
    ["IAH", "@B:B40", "centurion-iah-d", "Turn right out of gate B40"],
    ["DEN", "@A:A29", "united-club-den-a", "Turn right out of gate A29"],
    ["SJC", "@A:7", "pp-sjc-the-club-a", "Turn right out of gate 7"],
    ["MCO", "@C:251", "plaza-premium-mco-c", "Turn left out of gate 251"],
    ["JFK", "@8:39", "pp-jfk-minute-suites-t8", "Turn left out of gate 39"],
    ["DCA", "@D:D36", "admirals-club-dca-e", "Go straight out of gate D36"],
  ];
  for (const [code, from, id, says] of turns) assert.ok(firstStep(code, from, id).text.startsWith(`${says} and `), `${code} ${from}: ${firstStep(code, from, id).text}`);
});

test("at the end of a long arm, where the line starts well inside it, no turn is named", () => {
  assert.match(firstStep("HND", "19", "pp-hnd-power-north-t1").text, /^Walk to Power Lounge North/);
  assert.match(firstStep("SYD", "@1B:36", "plaza-premium-syd-t1").text, /^Walk to Plaza Premium Lounge/);
});

test("on a narrow pier, You stands by your own gate and not past the next ones", () => {
  for (const [code, zone, label] of [["IAH", "B", "B53"], ["HNL", "G", "G9"], ["SAN", "2E", "20"], ["FRA", "C", "C11"], ["MSP", "A", "A12"], ["YYZ", "1D", "D12"]]) {
    const [data, nav] = [mapOf(code), airportNav[code]];
    const here = originGeometry(data, nav, at(code, `@${zone}:${label}`))!.start!;
    const away = Math.min(...gateNodes(data, nav, zone, label).map((g) => distance([g.x, g.y], here)));
    assert.ok(away < 40, `${code} ${label}: ${Math.round(away)} m away`);
  }
});

test("a lounge before security costs no wait there from before security", () => {
  for (const [code, from, id, minutes] of [["CUN", "landside:3", "pp-cun-the-lounge-t3", 1], ["HND", "landside:2", "pp-hnd-power-central-t2", 2]] as const) {
    const lounge = loungesAt(code).find((l) => l.id === id);
    assert.ok(lounge, id);
    const m = measureRoute(mapOf(code), airportNav[code], at(code, from), lounge)!;
    assert.equal(m.minutes, minutes, `${code} ${from}`);
    assert.ok(m.steps.every((s) => s.kind !== "security"), `${code} ${from}`);
  }
});

test("gates are only named on the way once you're among them", () => {
  let checked = 0;
  for (const code of ["SIN", "FRA", "MTY"]) {
    for (const z of airportNav[code].zones) {
      for (const l of loungesAt(code)) {
        const m = measureRoute(mapOf(code), airportNav[code], at(code, `landside:${z.id}`), l);
        if (!m || m.route.offLimits) continue;
        const security = m.steps.findIndex((s) => s.kind === "security");
        const before = security < 0 ? m.steps : m.steps.slice(0, security);
        for (const s of before) assert.ok(!/^Past gate/.test(s.note ?? ""), `${code} ${z.id} → ${l.id}: ${s.note}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 50, `${checked}`);
});

test("the minutes between a big terminal's piers are about what the map measures", () => {
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  for (const [code, nav] of Object.entries(airportNav)) {
    for (const z of nav.zones.filter((x) => x.minutesBetweenPiers)) {
      const runOf = (label: string) => z.gates!.findIndex((r) => refersTo(r, parseGate(label)!));
      const here = loungesAt(code).filter((l) => gateOf(l) && z.gates!.some((r) => refersTo(r, parseGate(gateOf(l)!)!)));
      const walks = gatesOnWay(mapOf(code), nav, [z.id]).flatMap((g) =>
        here.filter((l) => runOf(gateOf(l)!) !== runOf(g.label)).flatMap((l) => {
          const m = measureRoute(mapOf(code), nav, at(code, `@${z.id}:${g.label}`), l);
          return m && m.route.zones.length === 1 ? [m.exactMinutes] : [];
        }),
      );
      assert.ok(walks.length, `${code} ${z.id}: no lounge on another pier`);
      assert.ok(Math.abs(median(walks) - z.minutesBetweenPiers!) <= 1.5, `${code} ${z.id}: ${median(walks).toFixed(1)} min measured, ${z.minutesBetweenPiers} given`);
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
  assert.equal(landsideMode(airportNav.SIN.landside.how), "train", "Skytrain");
  for (const [code, { landside, zones }] of Object.entries(airportNav)) {
    for (const { how } of [landside, ...(landside.exceptFor ?? [])]) assert.ok(["walk", "bus", "train"].includes(landsideMode(how)), code);
    for (const { zone } of landside.exceptFor ?? []) assert.ok(zones.some((z) => z.id === zone), `${code} has no ${zone}`);
  }
});

test("the map shows where you are even with no lounge to go to, and says nothing before you've said", () => {
  const [data, nav] = [mapOf("JFK"), airportNav.JFK];
  const here = originGeometry(data, nav, at("JFK", "B32"));
  assert.ok(here?.start && !here.end && !here.segments.length);
  const gate = gatePoint(data, nav, nav.zones.find((z) => z.id === "4B")!, "B32")!;
  assert.ok(distance(here.start, gate) < 45);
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
  const spot: Pt = [gate[0] + 25, gate[1]];
  const lounge = loungesAt("DEN")[0];
  const origin: Origin = { kind: "gate", zone: zone.id, at: spot };
  const geo = routeGeometry(data, nav, origin, routeTo(nav, origin, lounge)!, lounge);
  assert.equal(geo.startAt, "spot");
  assert.ok(geo.start && distance(geo.start, spot) < 60, "within a few steps of the tap");
});

test("a spot two gate areas share could be in either, and the way starts there whichever it is", () => {
  const byGate = (code: string, zone: string, gate: string) => gatePoint(mapOf(code), airportNav[code], airportNav[code].zones.find((z) => z.id === zone)!, gate)!;
  const middleOf = (code: string, building: string): Pt => {
    const ring = mapOf(code).terminals.find((t) => t.name === building)!.rings[0];
    const middle = (i: 0 | 1) => (Math.min(...ring.map((p) => p[i])) + Math.max(...ring.map((p) => p[i]))) / 2;
    return [middle(0), middle(1)];
  };
  const spots: [string, Pt, string[], boolean][] = [
    ["YYZ", byGate("YYZ", "1F", "F57"), ["1D", "1F"], false],
    ["AMS", byGate("AMS", "D", "D48"), ["D", "DS"], false],
    ["FRA", byGate("FRA", "A", "A15"), ["A", "Z"], false],
    ["DEN", byGate("DEN", "B", "B32"), ["B"], false],
    ["BOM", middleOf("BOM", "Terminal 2"), ["2D", "2I"], false],
    ["CDG", middleOf("CDG", "Terminal 1"), ["1", "1S"], true],
    ["MCO", middleOf("MCO", "Terminal A"), ["E", "W"], true],
    ["DEN", middleOf("DEN", "Jeppesen Terminal"), ["J"], true],
  ];
  for (const [code, p, zones, beforeSecurity] of spots) {
    const place = placeAt(mapOf(code), airportNav[code], p)!;
    const areas = [place, ...place.orIn];
    assert.deepEqual(areas.map((a) => a.zone).sort(), zones, code);
    assert.equal(place.beforeSecurity, beforeSecurity, code);
    for (const area of areas) {
      const origin = originAt({ ...place, ...area });
      const start = originGeometry(mapOf(code), airportNav[code], origin);
      assert.deepEqual([origin.kind, origin.zone, start?.startAt], [beforeSecurity ? "landside" : "gate", area.zone, "spot"], code);
      assert.ok(distance(start!.start!, p) < 25, `${code} ${area.zone}: ${distance(start!.start!, p)} m off`);
    }
  }
});

test("where two areas share a floor plan, each has its own gate at a stand, and only its own", () => {
  const found: [string, string, string[]][] = [
    ["YYZ", "A15", ["3A A15", "3BC -"]],
    ["YYZ", "D53", ["1D D53", "1F F53"]],
    ["YYZ", "E72", ["1E E72", "1F -"]],
    ["FRA", "B13", ["B B13", "BN -"]],
    ["FRA", "B20", ["B B19", "BN B20"]],
    ["FRA", "A50", ["A A50", "Z Z50"]],
    ["AMS", "H1", ["H H1", "M M1"]],
    ["AMS", "D44", ["D D44", "DS D74"]],
    ["DEL", "27", ["3D 27", "3I 27"]],
  ];
  for (const [code, gate, areas] of found) {
    const { x, y } = mapOf(code).gates.find((g) => g.ref.split("/").includes(gate))!;
    const place = placeAt(mapOf(code), airportNav[code], [x, y])!;
    assert.deepEqual([place, ...place.orIn].map((a) => `${a.zone} ${a.gate?.label ?? "-"}`).sort(), areas, `${code} ${gate}`);
  }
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
  withLounges(Object.fromEntries(hall.map((id) => [id, says])), (freshMap) => {
    const list = ranked("JFK", "B53", freshMap("JFK"));
    const found = list.filter((m) => hall.includes(m.lounge.id));
    assert.deepEqual(found.map((m) => m.lounge.id), loungesAt("JFK").map((l) => l.id).filter((id) => hall.includes(id)), "in the data's order: none is nearer");
    assert.equal(new Set(found.map((m) => m.exactMinutes)).size, 1);
    for (const { lounge, approx, meters, steps } of found) {
      const last = steps[steps.length - 1];
      assert.ok(approx && meters === null && last.meters === undefined && last.note === undefined, `${lounge.id}: the last walk isn't measured`);
      assert.ok(steps.slice(0, -1).every((s) => s.meters !== undefined), `${lounge.id}: the walk to Terminal 4's hall is`);
    }
    const byGate = list.find((m) => m.lounge.id === "delta-sky-club-jfk-t4-b")!;
    assert.ok(!byGate.approx && byGate.meters !== null);
  });
  const terminal = "Terminal 2";
  withLounges({ "centurion-dca-t2": { terminal, location: "After security" }, "admirals-club-dca-t2": { terminal, location: "Near gate C60" } }, (freshMap) => {
    const list = ranked("DCA", "D39", freshMap("DCA"));
    const [inHall, inC] = ["centurion-dca-t2", "admirals-club-dca-t2"].map((id) => list.find((m) => m.lounge.id === id)!);
    assert.ok(inHall.approx && inC.approx && inC.exactMinutes > inHall.exactMinutes + 1, `the hall is ${inHall.exactMinutes} min away, Concourse C ${inC.exactMinutes}`);
  });
});

test("a lounge that only says its side of the concourse, or two terminals, is estimated around there", () => {
  const denver = { "united-club-den-b-west": { location: "West side" }, "united-club-fly-den-b": { location: "Center of concourse" }, "united-club-den-b-east": { location: "East side" } };
  withLounges(denver, (freshMap) => {
    const data = freshMap("DEN");
    const order = (from: string) => ranked("DEN", from, data).flatMap((m) => (m.lounge.id in denver ? [m.lounge.location] : []));
    assert.deepEqual(order("B15"), ["West side", "Center of concourse", "East side"]);
    assert.deepEqual(order("B75"), ["East side", "Center of concourse", "West side"]);
  });
  withLounges({ "delta-sky-club-phl-de": { terminal: "Terminals D/E", location: undefined }, "chase-sapphire-phl-de": { location: "D/E connector" } }, (freshMap) => {
    const data = freshMap("PHL");
    for (const from of ["D12", "E15"]) {
      const list = ranked("PHL", from, data);
      const [either, between] = ["delta-sky-club-phl-de", "chase-sapphire-phl-de"].map((id) => list.find((m) => m.lounge.id === id)!);
      const more = either.exactMinutes - between.exactMinutes;
      assert.ok(either.approx && !between.approx && more > 0 && more < 3, `from ${from}: ${either.exactMinutes} and ${between.exactMinutes} min`);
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
  const list = ranked("MIA", "landside:F");
  for (const m of list) {
    const outside = m.steps.filter((s) => s.kind === "landside");
    assert.ok(outside.length === 1 && outside[0].span && outside[0].meters! > 50, `${m.lounge.id}: ${outside.map((s) => s.text)}`);
    assert.ok(!m.steps.some((s) => s.kind === "exit"), `${m.lounge.id}: there's no secure area to leave`);
  }
  const zone = (m: MeasuredRoute) => m.route.zones[m.route.zones.length - 1];
  assert.deepEqual([...new Set(list.map(zone))], ["E", "H", "D", "J"]);
  assert.ok(list[list.length - 1].exactMinutes - list[0].exactMinutes > 5, "the far end of Concourse D is further");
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
  const lounge = loungesAt("SMF").find((l) => l.id === "escape-smf-a")!;
  const m = measureRoute(mapOf("SMF"), airportNav.SMF, at("SMF", "landside:B"), lounge)!;
  assert.ok(!m.approx && m.meters === null);
  assert.ok(m.steps[m.steps.length - 1].meters! > 0, "the walk inside is still measured");
});

test("two rides in a row that the map draws as one line are one step", () => {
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
    return { modes: geo.segments.map((s) => s.mode), detour: line.slice(1).reduce((sum, p, i) => sum + distance(line[i], p), 0) / distance(geo.start!, geo.end!) };
  };
  assert.ok(walk("HKG", "36", "centurion-hkg-t1").detour < 1.15);
  assert.ok(walk("AMS", "D74", "pp-ams-aspire-41").detour < 1.4, "it used to go past the lounge and back");
  assert.deepEqual(walk("HNL", "E9", "alaska-plumeria-lounge-hnl").modes, ["walk"], "the shorter way would leave the building");
  const longWalks: [string, string, string, number][] = [
    ["DCA", "C30", "delta-sky-club-dca-b", 420],
    ["AMS", "E22", "centurion-ams", 580],
    ["BOS", "E1", "chase-sapphire-bos", 660],
    ["MIA", "E10", "centurion-mia-d", 1010],
    ["SIN", "A21", "plaza-premium-sin-t1", 1145],
  ];
  for (const [code, from, id, mostMeters] of longWalks) {
    const { meters } = measureRoute(mapOf(code), airportNav[code], at(code, from), loungesAt(code).find((l) => l.id === id)!)!;
    assert.ok(meters! < mostMeters, `${code} ${from} → ${id}: ${Math.round(meters!)} m, with a detour`);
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
    assert.ok(steps[0].meters! > 0.95 * meters!, `${code}: ${Math.round(steps[0].meters!)} of ${Math.round(meters!)} m`);
  }
});

test("a zone the way only runs past isn't a stop on it, but what to know about it stays", () => {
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
  assert.equal(distanceAndTime({ meters: 76.2, minutes: 1 }, true), "250 ft · 1 min");
  assert.equal(distanceAndTime({ meters: 76.2, minutes: 1 }, false), "80 m · 1 min");
  assert.equal(distanceAndTime({ meters: 12, minutes: 0 }, true), "50 ft · under 1 min");
  assert.equal(distanceAndTime({ meters: 3, minutes: 0 }, true), "under 1 min", "a few steps aren't a distance");
  assert.equal(distanceAndTime({ minutes: 15 }, true), "15 min", "a security line has none");
});

test("every step has its place on the map: its own stretch, or the spot between its neighbors'", () => {
  const steps: { span?: [number, number] }[] = [{ span: [0, 0.4] }, {}, { span: [0.4, 0.7] }, { span: [0.72, 1] }, {}];
  assert.deepEqual(stretchOf(steps, 0), [0, 0.4]);
  assert.deepEqual(stretchOf(steps, 1), [0.4, 0.4], "a security line between two walks");
  assert.deepEqual(stretchOf(steps, 4), [1, 1], "after the last one");
  assert.deepEqual(stretchOf([{}, { span: [0, 1] }], 0), [0, 0], "before the first one");
  assert.equal(stretchOf([{}, {}], 1), null, "no way drawn");
  assert.deepEqual(pausesOf(steps).map((p) => p.step), steps.flatMap((s, i) => (s.span ? [] : [i])), "the preview stops at each of them");
  assert.deepEqual(pausesOf([{}, { span: [0, 0.6] }, {}, {}, { span: [0.6, 1] }]), [{ step: 0, at: 0 }, { step: 2, at: 0.6 }, { step: 3, at: 0.6 }]);
  assert.deepEqual(pausesOf([{}, {}]), []);
});
