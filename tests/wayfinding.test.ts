import { test } from "node:test";
import assert from "node:assert/strict";
import { airportNav, type AirportNav } from "../src/shared/data/airport-nav";
import { bigAirports, loungesAt } from "../src/shared/lib/lounge-access";
import { checkpointWord, isConnected, originAt, parseGate, rankByDistance, resolveOrigin, routeTo, sharePublicHall, zoneForLounge, zonesForGate, type Origin } from "../src/shared/lib/wayfinding";

const lounge = (code: string, id: string) => loungesAt(code).find((l) => l.id === id)!;

test("every big airport has wayfinding data, and every lounge there is placed in a zone", () => {
  for (const a of bigAirports) {
    const nav = airportNav[a.code];
    assert.ok(nav, `${a.code} has no wayfinding data`);
    for (const l of loungesAt(a.code)) assert.ok(zoneForLounge(nav, l), `${l.id} isn't in any ${a.code} zone`);
    const ids = new Set(nav.zones.map((z) => z.id));
    for (const link of nav.links) assert.ok(ids.has(link.a) && ids.has(link.b), `${a.code} link ${link.a}-${link.b}`);
  }
});

test("gates parse and map to zones", () => {
  assert.deepEqual(parseGate(" b18 "), { prefix: "B", number: 18, label: "B18" });
  assert.equal(parseGate("lounge"), null);
  assert.deepEqual(zonesForGate(airportNav.LAX, parseGate("64")!).map((z) => z.id), ["6"]);
  assert.deepEqual(zonesForGate(airportNav.PHL, parseGate("A14")!).map((z) => z.id), ["AW"]);
  const jfk = resolveOrigin(airportNav.JFK, "5");
  assert.ok(!jfk.ok && jfk.reason === "ambiguous");
  assert.ok(resolveOrigin(airportNav.JFK, "@8:5").ok);
});

test("ATL: one Plane Train ride with stops merged", () => {
  const r = routeTo(airportNav.ATL, { kind: "gate", zone: "A", gate: parseGate("A10")! }, lounge("ATL", "centurion-atl-e"))!;
  assert.equal(r.reclearsSecurity, false);
  assert.ok(r.steps.some((s) => s.text === "Take the Plane Train 4 stops to Concourse E"));
  assert.deepEqual(r.zones, ["A", "B", "C", "D", "E"]);
});

test("same-concourse walk is short and uses gate distance", () => {
  const r = routeTo(airportNav.ATL, { kind: "gate", zone: "E", gate: parseGate("E14")! }, lounge("ATL", "centurion-atl-e"))!;
  assert.equal(r.steps.length, 1);
  assert.ok(r.minutes <= 3);
});

test("gate numbers say how far a walk is only within one run of them, and never more than 15 minutes", () => {
  const lastWalk = (code: string, from: string, id: string) => {
    const at = resolveOrigin(airportNav[code], from);
    assert.ok(at.ok, `${code} ${from}`);
    return routeTo(airportNav[code], at.origin, lounge(code, id))!.steps.at(-1)!.minutes;
  };
  assert.equal(lastWalk("HKG", "12", "plaza-premium-hkg-gate1"), 4);
  assert.equal(lastWalk("HKG", "525", "plaza-premium-hkg-gate1"), lastWalk("HKG", "@East", "plaza-premium-hkg-gate1"), "gates 511–530 are right beside 1–12");
  for (const [code, nav] of Object.entries(airportNav)) {
    for (const zone of nav.zones) {
      const ends = (zone.gates ?? []).flatMap((r) => [r.from ?? 1, r.to ?? 99].map((n) => parseGate(`${r.prefix}${n}`)!));
      for (const l of loungesAt(code).filter((x) => zoneForLounge(nav, x)?.id === zone.id)) {
        for (const gate of ends) {
          const { minutes } = routeTo(nav, { kind: "gate", zone: zone.id, gate }, l)!;
          assert.ok(minutes >= 1 && minutes <= 15, `${code} ${gate.label} → ${l.id}: ${minutes} min`);
        }
      }
    }
  }
});

test("without a map, a lounge on another pier of a big terminal isn't called as near as one on yours", () => {
  const minutesFrom = (code: string, from: string, id: string) => {
    const at = resolveOrigin(airportNav[code], from);
    assert.ok(at.ok, `${code} ${from}`);
    return routeTo(airportNav[code], at.origin, lounge(code, id))!.minutes;
  };
  assert.ok(minutesFrom("PHX", "A20", "admirals-club-phx-a") < minutesFrom("PHX", "D5", "admirals-club-phx-a"));
  assert.equal(minutesFrom("PHX", "D5", "admirals-club-phx-a"), airportNav.PHX.zones.find((z) => z.id === "4")!.minutesBetweenPiers);
  for (const [code, nav] of Object.entries(airportNav)) {
    for (const z of nav.zones) {
      if (z.minutesBetweenPiers === undefined) continue;
      assert.ok(Number.isInteger(z.minutesBetweenPiers) && z.minutesBetweenPiers > 3, `${code} ${z.id}`);
      assert.ok((z.gates?.length ?? 0) > 1, `${code} ${z.id} has one run of gates, so its walks go by their numbers`);
    }
  }
});

test("estimates are in whole minutes", () => {
  for (const [code, nav] of Object.entries(airportNav)) {
    for (const link of [...nav.links, nav.landside]) assert.ok(Number.isInteger(link.minutes) && link.minutes >= 0, `${code}: ${link.minutes} min`);
  }
});

test("a route says what it waits in line for: security, or only immigration where security is at the gate", () => {
  const cases: [string, Origin, string, "security" | "immigration" | null][] = [
    ["SIN", { kind: "landside", zone: "3A" }, "pp-sin-sats-premier-t3", "immigration"],
    ["SIN", { kind: "landside", zone: "4" }, "plaza-premium-sin-t1", "security"],
    ["SIN", { kind: "gate", zone: "4" }, "plaza-premium-sin-t1", null],
    ["MIA", { kind: "landside", zone: "D" }, "centurion-mia-d", "security"],
    ["JFK", { kind: "gate", zone: "8" }, "centurion-jfk-t4", "security"],
    ["ATL", { kind: "gate", zone: "B" }, "centurion-atl-e", null],
  ];
  for (const [code, origin, id, clears] of cases) {
    const r = routeTo(airportNav[code], origin, lounge(code, id))!;
    assert.equal(r.clears, clears, `${code} → ${id}`);
    const line = r.steps.find((s) => s.kind === "security");
    assert.equal(line !== undefined, clears !== null);
    if (line) assert.equal(/security/i.test(`${line.text} ${line.caution}`), clears === "security", `"${line.text}" "${line.caution}"`);
  }
  for (const [code, nav] of Object.entries(airportNav)) for (const z of nav.zones) assert.ok(!z.checkpoint || /security|immigration/i.test(z.checkpoint), `${code}: ${z.checkpoint}`);
});

test("a lounge before security: no line to wait in from the check-in hall, and out of security to it from the gates", () => {
  const nav = airportNav.MTY;
  const to = (origin: Origin) => routeTo(nav, origin, lounge("MTY", "centurion-mty-b"))!;
  const kinds = (origin: Origin) => to(origin).steps.map((s) => s.kind);
  const [hall, elsewhere, gate, other]: Origin[] = [{ kind: "landside", zone: "B" }, { kind: "landside", zone: "A" }, { kind: "gate", zone: "B", gate: parseGate("B12")! }, { kind: "gate", zone: "A", gate: parseGate("4")! }];
  assert.deepEqual([hall, elsewhere, gate, other].map(kinds), [["arrive"], ["landside", "arrive"], ["exit"], ["exit", "landside", "arrive"]]);
  assert.ok([hall, elsewhere, gate, other].every((o) => to(o).clears === null && to(o).zones.at(-1) === "B"));
  assert.ok([hall, elsewhere, gate, other].every((o) => to(o).reclearsSecurity), "security is still to come after it, wherever you start");
  assert.match(to(gate).steps[0].text, /^Leave the secure area in Terminal B and walk to The Centurion Lounge/);
  assert.match(to(gate).steps[0].caution!, /Sources disagree.*ask before you leave the secure area/);
  assert.match(to(hall).steps[0].caution!, /Sources disagree.*ask before you go through/);
  assert.equal(routeTo(nav, { kind: "landside", zone: "A" }, lounge("MTY", "centurion-mty-a"))!.clears, "security");
});

test("a lounge that only takes some gates' flights is off limits from the others, and the rest aren't", () => {
  const offLimits = (code: string, zone: string, id: string) => routeTo(airportNav[code], { kind: "gate", zone }, lounge(code, id))!.offLimits;
  assert.equal(offLimits("SIN", "4", "pp-sin-sats-premier-t1"), "lounges");
  assert.equal(offLimits("SIN", "1C", "plaza-premium-sin-t4"), "lounges");
  assert.equal(offLimits("SIN", "2F", "pp-sin-sats-premier-t1"), null);
  assert.equal(offLimits("SIN", "4", "plaza-premium-sin-t1"), null, "this one takes anyone");
  assert.equal(offLimits("BOS", "E", "pp-bos-the-lounge-c"), "lounges");
  assert.equal(offLimits("BOS", "C", "pp-bos-the-lounge-c"), null);
  assert.ok(!rankByDistance(airportNav.SIN, { kind: "gate", zone: "4" }, loungesAt("SIN")).some((x) => x.lounge.id === "pp-sin-sats-premier-t1"));
  assert.equal(routeTo(airportNav.SIN, { kind: "landside" }, lounge("SIN", "pp-sin-sats-premier-t1"))!.offLimits, null, "not knowing where you fly from rules nothing out");
});

test("between checkpoints in one terminal's public hall it's a walk, not the way between terminals", () => {
  const nav = airportNav.FRA;
  const kinds = (origin: Origin) => routeTo(nav, origin, lounge("FRA", "pp-fra-luxxlounge-t1"))!.steps.map((s) => s.kind);
  assert.deepEqual(kinds({ kind: "landside", zone: "A" }), ["arrive"], "from Hall A, though the lounge is by Hall B");
  assert.deepEqual(kinds({ kind: "gate", zone: "C" }), ["exit"]);
  assert.deepEqual(kinds({ kind: "landside", zone: "H" }), ["landside", "arrive"], "from Terminal 3");
  assert.match(routeTo(nav, { kind: "gate", zone: "A" }, lounge("FRA", "pp-fra-luxxlounge-t1"))!.steps[0].caution!, /before security and passport control: allow time to go through both again/);
  assert.ok(sharePublicHall(airportNav.EWR, "B1", "B3") && !isConnected(airportNav.EWR, "B1", "B3"), "Newark's Terminal B: one hall, but security for each set of gates");
  assert.ok(sharePublicHall(airportNav.MIA, "D", "J"), "Miami's concourses share one hall");
  for (const [code, a, b] of [["JFK", "4", "8"], ["EWR", "A", "B1"], ["FRA", "A", "H"], ["SIN", "1C", "2E"]]) assert.ok(!sharePublicHall(airportNav[code], a, b), `${code} ${a} ${b}`);
});

test("a public building joined to a terminal (Singapore's Jewel) is before security, with that terminal's checkpoint", () => {
  const nav = airportNav.SIN;
  const jewel: Origin = { kind: "landside", zone: "J" };
  const texts = (origin: Origin, id: string) => routeTo(nav, origin, lounge("SIN", id))!.steps.map((s) => s.text.replace(/ \(.*/, ""));
  assert.deepEqual(texts(jewel, "pp-sin-changi-lounge-jewel"), ["Walk to Changi Lounge in Jewel"]);
  assert.deepEqual(texts(jewel, "plaza-premium-sin-t1").slice(0, 2), ["Walk over to Terminal 1 immigration", "Clear Terminal 1 immigration"]);
  assert.deepEqual(texts({ kind: "gate", zone: "1C" }, "pp-sin-changi-lounge-jewel"), ["Leave the secure area in Terminal 1, C gates and walk to Changi Lounge in Jewel"]);
  const wayOver = (zone: string) => {
    const { kind, by, text } = routeTo(nav, { kind: "landside", zone }, lounge("SIN", "pp-sin-changi-lounge-jewel"))!.steps[0];
    return [kind, by, text];
  };
  assert.deepEqual(wayOver("3A"), ["landside", "walk", "Go to Jewel: walk over the link bridge from the departure hall"]);
  assert.deepEqual(wayOver("4"), ["landside", "bus", "Go to Jewel: free shuttle bus between Terminal 4 and the other terminals, before immigration"]);
  assert.equal(routeTo(nav, jewel, lounge("SIN", "plaza-premium-sin-t4"))!.offLimits, "lounges", "Terminal 4's lounge is for its own passengers");
  const typed = resolveOrigin(nav, "@J");
  assert.ok(typed.ok && typed.origin.kind === "landside" && typed.origin.zone === "J");
  assert.deepEqual(originAt(nav, { zone: "J", gate: null, at: [1, 2] }), { kind: "landside", zone: "J", at: [1, 2] });
  assert.equal(originAt(nav, { zone: "1D", gate: null, at: [1, 2] }).kind, "gate");
  for (const [code, { zones, links }] of Object.entries(airportNav))
    for (const z of zones.filter((z) => z.landsideOf)) {
      assert.ok(zones.find((o) => o.id === z.landsideOf)?.checkpoint, `${code} ${z.name}`);
      assert.ok(!z.checkpoint && !z.gates && !links.some((l) => l.a === z.id || l.b === z.id), `${code} ${z.name}`);
    }
});

test("Hong Kong: from Terminal 2, through its own security and over by train, or to the lounge before security there", () => {
  const nav = airportNav.HKG;
  const steps = (origin: Origin, id: string) => routeTo(nav, origin, lounge("HKG", id))!.steps.map((s) => s.text.replace(/ \(.*/, ""));
  const hall: Origin = { kind: "landside", zone: "T2" };
  assert.deepEqual(steps(hall, "plaza-premium-hkg-gate1"), ["Clear Terminal 2 security", "Take the Automated People Mover to East Hall", "Walk to Plaza Premium Lounge"]);
  assert.deepEqual(steps(hall, "plaza-premium-hkg-t2-landside"), ["Walk to Plaza Premium Lounge – Rhythms Landside"]);
  assert.deepEqual(steps({ kind: "gate", zone: "East", gate: parseGate("5")! }, "plaza-premium-hkg-t2-landside"), [
    "Leave the secure area in East Hall",
    "Go to Terminal 2: walk past the Airport Express platforms between the terminals",
    "Walk to Plaza Premium Lounge – Rhythms Landside",
  ], "the train doesn't bring anyone back to Terminal 2");
});

test("a hall where people only check in is before security, and the train to the gates comes after it", () => {
  for (const [code, zone, id, train] of [
    ["DEN", "J", "centurion-den-c", /^Take the .*Concourse C/],
    ["HKG", "T2", "plaza-premium-hkg-gate1", /^Take the Automated People Mover/],
    ["MCO", "W", "united-club-mco-3", /^Take the Gate Link train to Airside 3/],
    ["MCO", "E", "delta-sky-club-mco-4", /^Take the Gate Link train to Airside 4/],
    ["CVG", "M", "escape-cvg-b", /^Take the underground train 2 stops to Concourse B/],
  ] as const) {
    const nav = airportNav[code];
    const typed = resolveOrigin(nav, `@${zone}`);
    assert.ok(typed.ok && typed.origin.kind === "landside" && typed.origin.zone === zone, code);
    assert.deepEqual(originAt(nav, { zone, gate: null, at: [1, 2] }), { kind: "landside", zone, at: [1, 2] });
    const steps = routeTo(nav, typed.origin, lounge(code, id))!.steps;
    assert.equal(steps[0].kind, "security", code);
    assert.ok(steps.some((s) => train.test(s.text)), steps.map((s) => s.text).join(" | "));
  }
  for (const [code, { zones }] of Object.entries(airportNav)) for (const z of zones.filter((z) => z.checkInOnly)) assert.ok(z.checkpoint && !z.gates?.length && !z.landsideOf, `${code} ${z.name}`);
});

test("after security no way leads through a check-in hall, and before it one that names the gates starts in their hall", () => {
  for (const [code, nav] of Object.entries(airportNav))
    for (const from of nav.zones.filter((z) => z.gates?.length))
      for (const l of loungesAt(code)) {
        const r = routeTo(nav, { kind: "gate", zone: from.id }, l)!;
        const between = r.zones.slice(1, -1).filter((id) => nav.zones.some((z) => z.id === id && z.checkInOnly));
        assert.ok(!between.length || r.changesTerminal || l.beforeSecurity, `${code} ${from.name} → ${l.id}: through ${between}`);
      }
  const airside = routeTo(airportNav.MCO, { kind: "gate", zone: "1", gate: parseGate("5")! }, lounge("MCO", "united-club-mco-3"))!;
  assert.deepEqual([airside.zones, airside.reclearsSecurity], [["1", "3"], false]);
  assert.match(airside.steps.find((s) => s.kind === "train")!.caution!, /^Change trains in the main terminal without leaving security/);
  const beforeGates = routeTo(airportNav.MCO, { kind: "landside", zone: "3" }, lounge("MCO", "pp-mco-the-club-1"))!;
  assert.deepEqual([beforeGates.zones, beforeGates.steps[0].text], [["W", "1"], "Clear security for gates 1–59"]);
  assert.equal(routeTo(airportNav.MCO, { kind: "landside", zone: "W" }, lounge("MCO", "delta-sky-club-mco-4"))!.offLimits, "security");
});

test("Frankfurt's Concourse B and Stockholm's Pier F are split at passport control, and Frankfurt's Z gates are past it", () => {
  const side = (code: string, from: string, id: string) => {
    const at = resolveOrigin(airportNav[code], from);
    assert.ok(at.ok, `${code} ${from}`);
    const r = routeTo(airportNav[code], at.origin, lounge(code, id))!;
    return [r.otherSide?.flights ?? null, r.steps.some((s) => /passport control/i.test(s.caution ?? ""))];
  };
  const [past, yours] = [["non-schengen", true], [null, false]];
  assert.deepEqual(["B5", "A13"].map((g) => side("FRA", g, "maple-leaf-fra-b")), [past, past]);
  assert.deepEqual(side("FRA", "B43", "maple-leaf-fra-b"), yours);
  assert.equal(side("FRA", "Z20", "maple-leaf-fra-b")[0], null, "both for flights that leave the Schengen area");
  assert.deepEqual(["F30", "E5"].map((g) => side("ARN", g, "pp-arn-aspire-t5-f")), [past, past]);
  assert.deepEqual(side("ARN", "F60", "pp-arn-aspire-t5-f"), yours);
  assert.deepEqual(side("ARN", "F60", "pp-arn-aspire-t5-e"), ["schengen", true]);
  assert.deepEqual(side("ARN", "F30", "amex-arn-t5"), yours);
  assert.equal(side("FRA", "J5", "pp-fra-luxxlounge-t1")[0], null, "a lounge before security is on nobody's side");
});

test("Amsterdam: a lounge past passport control from you says whose flights it's for, and comes after the others", () => {
  const nav = airportNav.AMS;
  const from = (text: string) => {
    const at = resolveOrigin(nav, text);
    assert.ok(at.ok, text);
    return rankByDistance(nav, at.origin, loungesAt("AMS")).map(({ lounge: l, route }) => [l.id, route.otherSide]);
  };
  const [schengen, nonSchengen, centurion] = ["pp-ams-aspire-26", "pp-ams-aspire-41", "centurion-ams"];
  const fromSchengen = [[schengen, null], [nonSchengen, { flights: "non-schengen", only: true }], [centurion, { flights: "non-schengen", only: false }]];
  for (const gate of ["B17", "C5", "D60", "@L1", "landside:L1"]) assert.deepEqual(from(gate), fromSchengen, gate);
  for (const gate of ["D7", "E18", "@L3"]) {
    const list = from(gate);
    assert.deepEqual(list.at(-1), [schengen, { flights: "schengen", only: true }], gate);
    assert.ok(list.slice(0, -1).every(([, otherSide]) => otherSide === null), gate);
  }
  assert.ok(rankByDistance(nav, { kind: "landside" }, loungesAt("AMS")).every((r) => r.route.otherSide === null));
  assert.ok(rankByDistance(airportNav.JFK, { kind: "gate", zone: "8" }, loungesAt("JFK")).every((r) => r.route.otherSide === null));
});

test("Singapore's D gates go to Terminal 3 by way of Terminal 1, the quicker of the two", () => {
  const r = routeTo(airportNav.SIN, { kind: "gate", zone: "1D", gate: parseGate("D40")! }, lounge("SIN", "pp-sin-sats-premier-t3"))!;
  assert.deepEqual(r.zones, ["1D", "1C", "3B", "3A"], "by way of Terminal 2, the walks to and from the Skytrain are longer");
});

test("JFK terminals that aren't connected airside go through AirTrain and security", () => {
  const r = routeTo(airportNav.JFK, { kind: "gate", zone: "8" }, lounge("JFK", "centurion-jfk-t4"))!;
  assert.equal(r.reclearsSecurity, true);
  assert.ok(r.steps.some((s) => s.kind === "security"));
  assert.ok(r.steps.some((s) => s.kind === "landside" && /Terminal 4/.test(s.text)));
});

test("routes avoid cautioned links when there's a clean alternative, and ranking puts airside first", () => {
  const r = routeTo(airportNav.ORD, { kind: "gate", zone: "B" }, lounge("ORD", "admirals-club-ord-g"))!;
  assert.ok(r.steps.every((s) => !s.caution));
  const ranked = rankByDistance(airportNav.JFK, { kind: "gate", zone: "4B" }, loungesAt("JFK"));
  assert.equal(ranked[0].route.reclearsSecurity, false);
});

test("Heathrow: no lounges behind another terminal's security once we know your terminal, and shared gate numbers ask which", async () => {
  const { terminalsSeparate } = await import("../src/shared/lib/wayfinding");
  const lhr = airportNav.LHR;
  const ranked = rankByDistance(lhr, { kind: "gate", zone: "5" }, loungesAt("LHR"));
  assert.ok(ranked.length > 0);
  assert.ok(ranked.every((r) => !r.route.reclearsSecurity && zoneForLounge(lhr, r.lounge)?.id === "5"));
  // JFK still offers other terminals, through security again.
  assert.ok(rankByDistance(airportNav.JFK, { kind: "gate", zone: "8" }, loungesAt("JFK")).some((r) => r.route.reclearsSecurity));
  const a10 = resolveOrigin(lhr, "A10");
  assert.ok(!a10.ok && a10.reason === "ambiguous" && a10.gate?.label === "A10");
  assert.deepEqual(a10.options.map((z) => z.id), ["2", "5"]);
  assert.ok(resolveOrigin(lhr, "@5:A10").ok);
  const c60 = resolveOrigin(lhr, "C60");
  assert.ok(c60.ok, "only Terminal 5 has C gates");
  const back = rankByDistance(lhr, c60.origin, loungesAt("LHR"));
  assert.ok(back.length > 0 && back.every((r) => !r.route.reclearsSecurity));
  for (const r of back) assert.equal(zoneForLounge(lhr, r.lounge)?.id, "5", "Terminal 5's links only say how to walk back to its main building, where all its lounges are");
  assert.deepEqual(back[0].route.zones, ["5C", "5B", "5"]);
  assert.equal(back[0].route.steps.filter((s) => s.caution).length, 1, "the warning about the train is said once");
  assert.ok(terminalsSeparate(airportNav.JFK) && terminalsSeparate(lhr));
  assert.ok(!terminalsSeparate(airportNav.ATL) && !terminalsSeparate(airportNav.DFW));
});

test("where no terminal's gate numbers are known, a gate asks which terminal it's in", () => {
  const nav: AirportNav = {
    zones: ["1", "2"].map((id) => ({ id, name: `Terminal ${id}`, terminals: [`Terminal ${id}`], checkpoint: `Terminal ${id} security` })),
    links: [],
    landside: { how: "Shuttle bus", minutes: 10 },
  };
  const a10 = resolveOrigin(nav, "A10");
  assert.ok(!a10.ok && a10.reason === "terminal" && a10.gate?.label === "A10" && a10.options.length === 2);
  assert.ok(resolveOrigin(nav, "@2:A10").ok);
});

test("JFK: Terminals 5 and 6 are joined after security, and nothing else is reachable from them without leaving it", () => {
  const nav = airportNav.JFK;
  for (const [text, zone] of [["515", "5"], ["602", "6"], ["18", "8"]] as const) {
    const at = resolveOrigin(nav, text);
    assert.ok(at.ok && at.origin.kind === "gate" && at.origin.zone === zone, text);
  }
  assert.ok(isConnected(nav, "5", "6"));
  assert.ok(!isConnected(nav, "5", "4") && !isConnected(nav, "6", "8"));
  const ranked = rankByDistance(nav, { kind: "zone", zone: "5" }, loungesAt("JFK"));
  assert.ok(ranked.length > 0 && ranked.every((r) => r.route.reclearsSecurity));
});

test("before a gate is given, no lounge is 'nearest' where each is timed from its own checkpoint", async () => {
  const { nearestNeedsOrigin, terminalsSeparate } = await import("../src/shared/lib/wayfinding");
  for (const [code, nav] of Object.entries(airportNav)) {
    const checkpoints = nav.zones.filter((z) => z.checkpoint).length;
    assert.equal(nearestNeedsOrigin(nav), checkpoints > 1, code);
    // Every airport whose terminals aren't connected has several checkpoints, so it's covered too.
    if (terminalsSeparate(nav)) assert.ok(nearestNeedsOrigin(nav), code);
  }
  // DFW: from before security, the first lounges tie (each from its own terminal's checkpoint).
  const dfw = rankByDistance(airportNav.DFW, { kind: "landside" }, loungesAt("DFW"));
  assert.ok(dfw.length > 1 && dfw[0].route.minutes === dfw[1].route.minutes, "tied, so the first isn't nearest");
  // One checkpoint: the order from security means something.
  assert.ok(!nearestNeedsOrigin(airportNav.DEN));
});

test("the last step keeps names and codes capitalized", async () => {
  const { inSentence } = await import("../src/shared/lib/wayfinding");
  assert.equal(inSentence("Near gate B18"), "near gate B18");
  assert.equal(inSentence("Across from gate B22"), "across from gate B22");
  assert.equal(inSentence("Entrance on Level 4 near the bridge"), "entrance on Level 4 near the bridge");
  assert.equal(inSentence("Concourse level, near gate 41"), "concourse level, near gate 41");
  for (const kept of ["A/B connector", "D/E connector, just past security", "S1 concourse", "Concourse F", "Concourse D atrium, 2nd level", "Lounge F, one level up", "North Concourse, near gate C1"]) {
    assert.equal(inSentence(kept), kept);
  }
});

test("what the checkpoints are called: security, or both where some only check passports", () => {
  assert.equal(checkpointWord(airportNav.JFK), "security checkpoint");
  assert.equal(checkpointWord(airportNav.SIN), "checkpoint", "Terminals 1 to 3 have immigration there, and security at the gates");
});
