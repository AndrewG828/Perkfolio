import assert from "node:assert/strict";
import { test } from "node:test";
import { airportNav, type NavZone } from "../src/shared/data/airport-nav";
import { loungesAt } from "../src/shared/lib/lounge-directory";
import { allPlaces, checkpointZone, clearWinner, findPlaces, gateRange, placeValue, resolvePlace, type PlaceMatch } from "../src/shared/lib/place-search";
import { rankByDistance, resolveOrigin, routeTo } from "../src/shared/lib/wayfinding";

const where = (code: string, text: string) => {
  const r = resolvePlace(airportNav[code], text, loungesAt(code));
  return r.ok ? r.label : r.reason;
};
const first = (code: string, text: string) => findPlaces(airportNav[code], text, loungesAt(code))[0]?.value;

type GoesTo = string;
type AsksStartingWith = string[];

function check(code: string, cases: Record<string, GoesTo | AsksStartingWith>) {
  const nav = airportNav[code];
  const lounges = loungesAt(code);
  for (const [text, want] of Object.entries(cases)) {
    const places = findPlaces(nav, text, lounges);
    const said = `${code} "${text}" gives ${places.slice(0, 5).map((p) => `${p.value} (${p.score})`).join(", ") || "nothing"}`;
    const winner = clearWinner(places)?.value ?? null;
    const onLeavingTheBox = resolvePlace(nav, placeValue(nav, text, lounges), lounges);
    if (typeof want === "string") {
      assert.equal(winner, want, said);
      assert.ok(onLeavingTheBox.ok, `${said}, and leaving the box asks`);
    } else {
      const findsNothing = !want.length;
      assert.equal(winner, null, said);
      assert.deepEqual(places.slice(0, want.length).map((p) => p.value), want, said);
      if (findsNothing) assert.deepEqual(places, [], said);
      else assert.ok(!onLeavingTheBox.ok, `${said}, but leaving the box settles`);
    }
  }
}

function checkLounge(code: string, lounge: RegExp, terminal: RegExp, texts: string[]) {
  for (const text of texts) {
    const best = clearWinner(findPlaces(airportNav[code], text, loungesAt(code)));
    assert.equal(best?.kind, "lounge", `${code} "${text}" gives ${best?.title ?? "no one place"}`);
    assert.match(best!.title, lounge, `${code} "${text}"`);
    assert.match(best!.detail, terminal, `${code} "${text}"`);
  }
}

test("a terminal, however it's written, is found", () => {
  for (const text of ["Terminal 4", "terminal 4", "T4", "t 4", "term 4", "Terminal four", "I'm in terminal 4", "currently at T4!"]) assert.equal(where("JFK", text), "Terminal 4 (main hall)", text);
  for (const text of ["TBIT", "Tom Bradley", "bradley", "tom brad", "international terminal"]) assert.equal(where("LAX", text), "Tom Bradley International Terminal", text);
  for (const text of ["Concourse B", "concourse b", "b", "B gates", "conc b", "terminal B"]) assert.equal(where("DEN", text), "Concourse B", text);
  for (const text of ["T04", "terminal 04", "Ｔ４", "terminal no. 4", "T#4"]) assert.equal(where("JFK", text), "Terminal 4 (main hall)", text);
  assert.equal(where("LHR", "T5"), "Terminal 5");
  assert.equal(where("SFO", "terminal 1"), "Harvey Milk Terminal 1");
  assert.equal(where("PHL", "a west"), "Terminal A-West");
  assert.equal(where("CLT", "food court"), "Atrium");
});

test("gates are found with or without their terminal, spaces and small words", () => {
  for (const text of ["B32", "b 32", "gate b32", "Gate B-32", "near gate b32", "T4 gate B32", "terminal 4 b32", "I'm sitting by gate B 32 in terminal 4", "outside gate b32"])
    assert.equal(where("JFK", text), "Gate B32 · Terminal 4, Concourse B", text);
  assert.equal(where("DEN", "concourse b gate 32"), "Gate B32 · Concourse B", "the letter comes from the concourse");
  assert.equal(where("LGA", "gate 72"), "Gate 72 · Terminal C");
  assert.equal(where("LGA", "42"), "Gate 42 · Terminal B");
  assert.equal(where("ATL", "T4"), "Gate T4 · Concourse T", "Atlanta's Concourse T has a gate T4");
  assert.equal(where("LHR", "terminal 5 gate a10"), "Gate A10 · Terminal 5");
});

test("a number that's both a terminal and a gate offers the terminal first, and gate 5 in two terminals asks", () => {
  assert.equal(first("LAX", "5"), "@5");
  assert.ok(findPlaces(airportNav.LAX, "5").some((p) => p.value === "5" && p.title === "Gate 5"));
  assert.deepEqual(
    findPlaces(airportNav.JFK, "gate 5").map((p) => p.value),
    ["@1:5", "@8:5"],
  );
  assert.equal(where("JFK", "gate 5"), "ambiguous");
  assert.equal(where("LHR", "gate b35"), "ambiguous", "Terminals 2 and 5 both have B gates");
  assert.equal(where("LHR", "gate c60"), "Gate C60 · Terminal 5, C gates");
  assert.equal(where("LHR", "t2 b35"), "Gate B35 · Terminal 2, B gates");
  assert.equal(where("LHR", "t5b"), "Terminal 5, B gates");
});

test("\"before security\" alone gives every checkpoint, for the page to ask which", () => {
  for (const [code, nav] of Object.entries(airportNav)) {
    const checkpoints = nav.zones.filter((z) => z.checkpoint).map((z) => `landside:${z.id}`);
    assert.deepEqual(findPlaces(nav, "before security", loungesAt(code)).map((p) => p.value), checkpoints.length > 1 ? ["landside", ...checkpoints] : checkpoints, code);
  }
});

test("before security, at a terminal if they say which", () => {
  assert.equal(where("JFK", "terminal 4 security"), "Before security · Terminal 4 (main hall)");
  assert.equal(where("JFK", "check-in at terminal 1"), "Before security · Terminal 1");
  assert.equal(where("DEN", "security"), "Jeppesen Terminal · before security", "one checkpoint: that's the one");
  assert.equal(first("JFK", "outside"), "landside");
  assert.equal(where("JFK", "terminal 4 after security"), "Terminal 4 (main hall)", "after security isn't before it");
});

test("near a lounge, in words", () => {
  const p = findPlaces(airportNav.DEN, "centurion", loungesAt("DEN"))[0];
  assert.equal(p.kind, "lounge");
  assert.match(p.title, /Centurion/);
  assert.equal(where("DEN", "xyzzy"), "unknown");
});

test("every place offered resolves to an origin, and every zone and gate range finds itself", () => {
  for (const [code, nav] of Object.entries(airportNav)) {
    for (const p of allPlaces(nav)) assert.ok(resolveOrigin(nav, p.value).ok, `${code} ${p.value}`);
    for (const z of nav.zones) {
      const top = findPlaces(nav, z.name);
      assert.ok(
        top.slice(0, 2).some((p) => p.zone === z.id),
        `${code}: typing "${z.name}" gives ${top.map((p) => p.title).join(", ")}`,
      );
      for (const r of z.gates ?? []) {
        const label = `${r.prefix}${r.from ?? 5}`;
        const found = findPlaces(nav, `gate ${label}`);
        assert.ok(
          found.some((p) => p.kind === "gate" && p.zone === z.id),
          `${code}: gate ${label} isn't found in ${z.name}`,
        );
        for (const p of found) assert.ok(resolveOrigin(nav, p.value).ok, `${code} ${p.value}`);
      }
    }
  }
});

test("from outside security at a terminal, its own checkpoint counts first", () => {
  const nav = airportNav.JFK;
  const at = resolveOrigin(nav, "landside:4");
  assert.ok(at.ok && at.origin.kind === "landside");
  const ranked = rankByDistance(nav, at.origin, loungesAt("JFK"));
  assert.match(ranked[0].lounge.terminal, /Terminal 4/, "a Terminal 4 lounge is nearest from Terminal 4's check-in");
  assert.equal(ranked[0].route.changesTerminal, false);
  const t8 = loungesAt("JFK").find((l) => l.terminal === "Terminal 8")!;
  const over = routeTo(nav, at.origin, t8)!;
  assert.equal(over.changesTerminal, true);
  assert.match(over.steps[0].text, /^Go to Terminal 8: AirTrain/);
  const t5 = resolveOrigin(airportNav.LHR, "landside:5");
  assert.ok(t5.ok);
  const fromT5 = rankByDistance(airportNav.LHR, t5.origin, loungesAt("LHR"));
  assert.ok(fromT5.every((r) => r.lounge.terminal.startsWith("Terminal 5")), "at Heathrow you can only clear security where you fly from");
});

test("gates and terminals written together, in either order, are read together", () => {
  assert.equal(where("NRT", "T2 81"), "Gate 81 · Terminal 2 Satellite", "a terminal's number, then a gate's");
  assert.equal(where("NRT", "terminal 2, 81"), "Gate 81 · Terminal 2 Satellite");
  assert.ok(!findPlaces(airportNav.JFK, "JFK T4").some((p) => /Gate T/.test(p.title)), "T4 is a terminal at JFK, not a gate");
  assert.equal(first("LHR", "T5 A10"), "@5:A10");
});

test("T4 is a gate in Atlanta's Concourse T, and a terminal where no gate starts with T", () => {
  check("ATL", { T4: "T4", "concourse T, T4": "T4", "T4 near security": "T4" });
  check("JFK", { T4: "@4", "gate T4": "@4" });
});

test("a gate that isn't in the terminal they named asks which they meant, instead of guessing", () => {
  const offered = (code: string, text: string) => findPlaces(airportNav[code], text, loungesAt(code)).map((p) => p.value);
  assert.deepEqual(offered("DEN", "concourse b gate c32"), ["@B", "C32"]);
  assert.deepEqual(offered("ATL", "concourse a gate t4"), ["@A", "T4"]);
  assert.ok(offered("NRT", "T2 12").includes("12") && offered("NRT", "T2 12").includes("@2"), "Narita's gate 12 is in Terminal 1");
  for (const [code, text] of [["DEN", "concourse b gate c32"], ["NRT", "T2 12"]]) assert.equal(where(code, text), "ambiguous", `${code} ${text}`);
  assert.equal(where("DEN", "concourse b gate b32"), "Gate B32 · Concourse B", "one that is in it doesn't ask");
});

test("terminals and halls by their short names (TD, 2E, T5A, 5A), and by the full names we give them", () => {
  check("DFW", { TD: "@D", td: "@D", "T D": "@D" });
  check("PHL", { TE: "@E" });
  check("EWR", { TC: ["@C1", "@C2", "@C3"], TA: "@A" });
  check("LGA", { TB: "@B" });
  check("BOS", { TC: "@C" });
  check("IAH", { TE: "@E" });
  check("CDG", { "Terminal 1, gates 10–38": "@1", "at Terminal 1, gates 10–38 near security": "landside:1", "terminal 1 gate 38": "38" });
  check("CDG", { "2E": ["@2EK", "@2EL", "@2EM"], "2e gate k36": "K36", "Terminal 2": ["@2A"], T2: ["@2A"], "T2 F": "@2F", "terminal 2 F": "@2F", "2 F": "@2F", "aérogare 2F": "@2F", "à 2F": "@2F" });
  check("LHR", { T5A: "@5", "terminal 5a": "@5", "5A": "@5", T2A: "@2", T5B: "@5B", "5c": "@5C" });
});

test("where each floor of a terminal is a place of its own, the floor says which", () => {
  check("BOM", { "T2 level 3": "@2D", "T2 3rd floor": "@2D", "terminal 2, 4th floor": "@2I" });
});

test("the word I isn't a place, except where one is called I", () => {
  check("JFK", { "I am at terminal 4": "@4", "I just landed at terminal 4": "@4", "i am in t4": "@4", "Terminal 4, I think": "@4", "the terminal I want is 4": "@4" });
  check("JFK", { "where am I? 4B": "@4B", "the gate I need is B22": "B22" });
  check("ORD", { "I m at gate B12": "B12" });
  check("LHR", { "I am in terminal 5 at gate A10": "@5:A10" });
  check("MCO", { "I am at Airside 4": "@4" });
  check("EZE", { I: "@I", "concourse i": "@I", "I gates": "@I", "I am at C": "@C" });
});

test("a gate, a lounge or a concourse's train station is past security, whatever it's near", () => {
  check("JFK", { "B22 by security": "B22", "T4 B22 by security": "B22", "gate B22 near the security checkpoint": "B22", "before security, gate B22": "landside:4" });
  check("PHX", { "just before gate B22": "B22" });
  check("SFO", { "just before gate B4": "B4" });
  check("DEN", { "about to go through gate B32": "B32" });
  checkLounge("DEN", /Centurion/, /^Concourse C/, ["outside the Centurion Lounge", "at the entrance of the centurion lounge"]);
  check("ATL", { "concourse B train station": "@B" });
  check("IAD", { "outside gate C7": "C7", "concourse D security": "landside:Main" });
});

test("Atlanta's Plane Train has all its stations past security, and the train to the city has its own before it", () => {
  check("ATL", { "plane train station": [], "train station": "landside" });
});

test("not through security yet, in the ways people say it", () => {
  const notYet = ["T4 not through security yet", "haven't cleared security at terminal 4", "about to go through security T4", "haven't been through security, terminal 4", "before going through security at T4", "before going airside for my flight, T4", "not past security terminal 4", "can't get through security T4", "didn't make it past security, terminal 4", "haven’t cleared security, T4", "going through the checkpoint at T4", "not done with security T4", "haven't done security T4", "almost through security T4", "no security yet, T4", "haven't finished security, T4", "haven't gotten out of security at T4"];
  const before = ["terminal 4 check-in", "T4 curb", "terminal 4 arrivals", "baggage claim terminal 4", "just got dropped off at T4 departures, need to check in", "T4 outside security", "T4 parking garage", "terminal 4 bag drop", "terminal 4 TSA line", "passport control T4", "dropping my bags off T4", "in front of terminal 4", "T4, past the shops by security", "getting dropped off at T4", "parked at T4", "in a cab to T4", "getting picked up at T4", "picking up my bags at T4", "waiting for our suitcases T4", "just got out of the car, T4 security", "finished breakfast, T4 security", "did my bag drop, T4 security", "to the left of security at T4", "on the sidewalk at T4"];
  const past = ["inside security at T4", "T4 past security", "through security at terminal 4", "just cleared TSA at T4", "T4 after passport control", "T4 after going through security", "other side of security, T4", "T4 airside", "T4 airside, by security", "in front of the food court, T4", "just got out of security at T4", "finished with security, T4", "already did security at T4", "T4 security done", "just left security T4", "completed security at T4", "done with the T4 security line"];
  check("JFK", Object.fromEntries([...[...notYet, ...before].map((t) => [t, "landside:4"]), ...past.map((t) => [t, "@4"])]));
  check("DEN", { "not through security": "landside:J", "haven't cleared security": "landside:J", "just before gate B32, past the food court": "B32", "Jeppesen Terminal": "landside:J", "on the moving sidewalk in concourse B": "@B", "moving walkway by gate B22": "B22" });
  check("MEX", { "ya pasé seguridad terminal 2": "@2", "no he pasado seguridad terminal 2": "landside:2", "pase de abordar, seguridad terminal 2": "landside:2" });
  check("CDG", { "j'ai passé la sécurité terminal 2F": "@2F", "pas encore passé la sécurité terminal 2F": "landside:2F" });
});

test("past customs you're outside again, except past the U.S. customs before a flight there", () => {
  check("JFK", { "just cleared customs at T4": "landside:4", "T4 after going through customs": "landside:4", "cleared customs, now at gate B22": "B22" });
  check("JFK", { "done with customs, T4": "landside:4", "out of customs T4": "landside:4" });
  check("YYZ", { "cleared US customs, terminal 1": "@1F", "on the other side of US customs, terminal 1": "@1F", "out of US customs, terminal 1": "@1F" });
});

test("a number alone is the terminal, also when the visitor leaves the box; as a gate it's still offered", () => {
  for (const n of ["2", "3", "4", "5", "6", "7", "8"]) check("LAX", { [n]: `@${n}` });
  check("LAX", { "termnal 4": "@4", "united 7": "@7", "delta 3": "@3", "gate 5": "5" });
  check("HND", { "2": ["@2", "@2I"], "terminal 2 international": "@2I", "68": "68", "3": "@3", "termnal 3": "@3" });
  check("SYD", { "1": ["@1B", "@1C"], "2": "@2", "termnal 2": "@2" });
  check("MCO", { "2": "@2", "4": "@4" });
  check("BOM", { "2": ["@2D", "@2I"] });
  check("CDG", { "1": ["@1", "@1S"] });
  check("MEX", { "2": "@2", "1": ["@1D", "@1N"] });
  check("EWR", { C1: "@C1", C2: "@C2", c3: "@C3", B1: "@B1", B2: "@B2", B3: "@B3", "Concourse C1": "@C1", C74: "C74" });
});

test("what the page gets when nothing is clear keeps meaning what was typed", () => {
  const value = (code: string, text: string) => placeValue(airportNav[code], text, loungesAt(code));
  assert.equal(value("SYD", "1"), "terminal 1", "a number alone in the address is a gate");
  assert.equal(value("BOM", " 2 "), "terminal 2");
  assert.equal(value("JFK", "5"), "@5");
  assert.equal(value("JFK", "gate 5"), "gate 5", "two terminals have one");
  assert.equal(value("LAX", "5"), "@5");
  assert.equal(value("LAX", "  tbit "), "@B");
  assert.equal(value("JFK", "food court"), "food court");
  assert.equal(value("ORD", "2b"), "2b", "Terminal 2 or gate B2");
  for (const nothing of ["", "   ", "?!"]) assert.equal(value("JFK", nothing), "");
});

test("links shared before keep their meaning", () => {
  assert.equal(where("LAX", "5"), "Gate 5 · Terminal 1");
  assert.equal(where("JFK", "5"), "ambiguous", "two terminals have a gate 5, and it isn't Terminal 5");
  assert.equal(where("JFK", "@4"), "Terminal 4 (main hall)");
  assert.equal(where("JFK", "@4B:B22"), "Gate B22 · Terminal 4, Concourse B");
  assert.equal(where("JFK", "landside:4"), "Before security · Terminal 4 (main hall)");
});

test("A is the letter, except before a word like gate or bar", () => {
  for (const [code, nav] of Object.entries(airportNav)) {
    if (!nav.zones.some((z) => z.gates?.some((r) => r.prefix === "A"))) continue;
    for (const text of ["in A", "at A", "near A", "by A", "I'm in A", "A gates", "A gate", "A lounges", "A Starbucks", "A level 3", "A", "A north end", "at A level 3", "at A west", "in A near the food court", "at A concourse", "Boarding Area A Starbucks"]) assert.match(first(code, text) ?? "", /^@/, `${code} "${text}"`);
    for (const text of ["I'm at a gate", "at a bar", "a bar", "by a lounge"]) assert.deepEqual(findPlaces(nav, text, loungesAt(code)), [], `${code} "${text}"`);
  }
  check("SFO", { "Boarding Area A": "@A", "Boarding Area G": "@G" });
  check("JFK", { "at a gate in terminal 4": "@4", "T4 A": "@4A", "T4 B": "@4B", "T4 near a bar": "@4" });
  check("YYZ", { "terminal 3 a": "@3A" });
  check("PHL", { "at a gate in Terminal B": "@B" });
  check("DEN", { "concorse a": "@A", "a 34": "A34", "in A next to B": ["@A", "@B"], "in A/B": ["@A", "@B"], "gate b22, in a concourse": "B22" });
  check("CDG", { "terminal 2, a bar": ["@2A", "@2C"] });
  check("ATL", { "A concourse, near the center": "@A", "at a concourse near B22": "B22", "at a security checkpoint": "landside" });
  check("JFK", { "a Starbucks in terminal 4": "@4", "at A gate 12": "A12", "a gate near T4": "@4" });
  check("SLC", { "A west": "@A", "a east": "@A" });
  check("DTW", { "A north": "@A", "A center": "@A" });
});

test("a gate right after terminal or concourse is that gate", () => {
  check("DFW", { "Terminal D22": "D22", "terminal d 22": "D22" });
  check("SFO", { "International Terminal G9": "G9" });
  check("DTW", { "McNamara Terminal A38": "A38" });
  check("PDX", { "Main Terminal C4": "C4" });
  check("LAX", { "Tom Bradley Terminal 148": "148" });
  check("JFK", { "T5 516": "516", "Concourse B32": "B32", "T4B22": "B22", "T4 concourse b": "@4B", "terminal 4 gate 32": ["A32", "B32"] });
  check("HND", { "T3 110": "110" });
  check("SAN", { "T1 112": "112" });
  check("SEA", { "south satellite 5": "S5" });
  check("BDL", { "East concourse 7": "7" });
});

test("a gate's letter may be the one they gave its concourse, and a letter after a gate is only the end of its number", () => {
  check("PHX", { "T4 B gate 12": "B12", "T3 F gate 5": "F5" });
  check("ORD", { "concourse k gate 12": "K12", "T3 H gate 8": "H8" });
  check("SFO", { "boarding area F gate 14": "F14" });
  check("HNL", { "concourse e gate 1": "E1" });
  check("ATL", { "gate b 12 a": "B12", "B12, C concourse": ["B12", "@C"], "B12, C 14": ["B12", "C14"] });
  check("CLT", { "e38 a": "E38" });
});

test("B42 is gate 42 in LaGuardia's Terminal B, where gates only have numbers", () => {
  check("LGA", { B42: "42", C72: "72" });
});

test("a letter after a number is a hall's, the gate's own (22B for B22), or nobody's", () => {
  check("DEN", { "22b": "B22", "gate 22B": "B22", "concourse a gate 22b": "A22" });
  check("ATL", { "12d": "D12" });
  check("SJC", { "gate 22b": "B22" });
  check("JFK", { "T4 22b": "B22", "4b": "@4B", "T8 12b": "12", "gate 4 b22": "B22", "B22 or 24": "B22" });
  check("CDG", { "2E": ["@2EK", "@2EL", "@2EM"], "2 E": ["@2EK", "@2EL", "@2EM"] });
  check("LAX", { "gate 5b": "5", "gate 25b": "25" });
  check("SYD", { "2a": "@2" });
  check("ORD", { "2b": ["@EF", "B2"] });
});

test("20K may be gate 20 or K20 where gates are numbered both ways", () => {
  check("CDG", { "gate 20k": ["20", "K20"] });
});

test("5b is Terminal 5 before it's gate 5, also where Terminal 5 has no B", () => {
  check("LAX", { "5b": "@5" });
});

test("terminals joined by a slash or an \"or\" are two places, and their numbers no gates", () => {
  check("CDG", { "2A/2C": ["@2A", "@2C"] });
  check("JFK", { "terminal 4 or 5": ["@4", "@4A", "@4B", "@5"] });
});

test("a time next to a place is only a time, also while it's being typed", () => {
  const times = [
    "flight at 6.30", "my flight is at 7 pm", "flight leaves at 6:30", "leaves at 6.30 p.m.", "departs at 18.30", "departs 10.45", "my 6.30pm flight", "boarding 6:30", "boarding at 7", "boarding in 20", "gate closes at 6",
    "doors close at 6.15", "flight at 8 o'clock", "I fly at 7", "we leave at 9", "flight to london at 9", "flight to los angeles at 9", "until 10.45", "before 6:30", "before 6pm", "before 9ish", "departs 6:3", "1h 20m layover", "1h20m", "2h layover", "90m connection",
    "my flight's at 9", "flight to the us at 9", "flight to turks and caicos at 9", "flight to Cancún at 9", "flight is now at 9", "flight at around 9", "connecting to boston at 6", "flight tomorrow at 9", "flight with 2 kids at 9",
    "9:30ish flight", "a 9ish flight", "flight to dc 9ish", "2-ish hour layover",
  ];
  const places: [string, string, string][] = [["JFK", "t4", "@4"], ["ATL", "concourse b", "@B"], ["ATL", "b18", "B18"], ["LHR", "t5", "@5"], ["DFW", "terminal d", "@D"], ["CDG", "2g", "@2G"]];
  for (const [code, place, value] of places) for (const time of times) check(code, { [`${place}, ${time}`]: value, [`${time} ${place}`]: value });
  for (const time of ["arrived at 6:", "my 9:", "before 12:"]) for (const [code, place, value] of places) check(code, { [`${place}, ${time}`]: value });
  for (const time of ["6.30", "6:30", "10.45", "6.30pm"]) for (let n = 1; n <= time.length; n++) check("ATL", { [`concourse b flight at ${time.slice(0, n)}`]: "@B" });
  for (const [code, place, value] of places) {
    for (const leaving of ["flight from", "my flight leaves from", "flying out of", "departing", "flight to rome from", "flight to salt lake city from", "flight to boston"])
      check(code, { [`${leaving} ${place} at 9`]: value, [`${leaving} ${place}, at 7`]: value, [`${leaving} ${place} at 9:15`]: value, [`${leaving} ${place} @ 9`]: value });
    for (const flying of ["my flight at 9:15", "my flight at 9", "our connecting flight at 9", "next flight at 9:15", "boarding in 20 min", "we board at 9", "we fly at 9:15", "it leaves at 9:15", "my connection", "gate closes at 9", "my next connecting flight", "my plane", "they board"]) check(code, { [`${place} before ${flying}`]: value });
  }
  check("ATL", { "departs b12": "B12", "leaving from b 12": "B12", "gate b12 closes at 6": "B12", "gate b6: united club": "B6", "concourse b at 7": "B7" });
  check("AUS", { "boarding at gate 7": "7" });
});

test("only the hour of a flight is left out, not what's said around it", () => {
  checkLounge("DFW", /Centurion/, /^Terminal D/, ["centurion lounge, boarding in 20 min", "centurion lounge, my flight leaves in 45 minutes"]);
  check("DFW", { "my flight boards in 30 min": [], "flight to london terminal d at 7": "@D" });
  check("JFK", { "t8 flight in 45": "@8", "t8 flight to london in 2": "@8", "t8 flight at 9a": "@8", "t8 boarding 9:15p": "@8", "boarding @ 7 t8": "@8", "t8 before security, my flight is at 9": "landside:8" });
  check("LHR", { "flight ba 117 at 9 from t5": "@5", "t5 ba117 at 9": "@5" });
  check("ATL", { "flight at 9 boarding at 8 b18": "B18", "flight tomorrow morning at 9 b18": "B18", "flight from the b gates at 9": "@B", "flight from concourse t at 9": "@T" });
  check("DEN", { "flight to aspen at 9 a concourse": "@A", "i'm at a concourse and we fly at 9": "@A" });
  check("LAX", { "tom bradley, gate closes at 9": "@B", "delayed until 9:15 tom bradley": "@B" });
});

test("flying to the US isn't a lounge called Lounge Us, and at an airport with gates for US flights it's those", () => {
  check("HND", { "flight to the us": [], "terminal 3, flight to the us at 9": "@3" });
  checkLounge("HND", /Lounge Us/, /^Terminal 2/, ["lounge us"]);
  check("YYZ", { "terminal 1, flight to the us": "@1F" });
});

test("\"arrives\" isn't the arrivals hall, \"a 24h lounge\" isn't Concourse A, and \"fly\" after \"club\" is the club's name", () => {
  check("JFK", { "my flight arrives at t4": "@4", "t8, is there a 24h lounge": "@8" });
  checkLounge("DEN", /United Club Fly/, /^Concourse B/, ["united club fly in concourse b", "where is the united club fly in denver"]);
});

test("\"a layover\" isn't Concourse A, and a flight that's \"now at 9\" leaves at 9", () => {
  check("ATL", { "i have a layover": [], "on a delayed flight": [], "a layover, concourse b": "@B", "a": "@A", "concourse a layover": "@A" });
  check("JFK", { "t4, flight now at 9": "@4", "t4, boarding is now at 9": "@4", "t8, my flight's now at 7": "@8" });
});

test("changing terminals or planes leaves the page to ask where", () => {
  check("JFK", { "change terminals": [], "trying to get to t8": "@8", "flew in, at t4": "@4" });
});

test("an hour after the name of a terminal or its gates isn't one of its gates", () => {
  check("ATL", { "b gates, 9ish flight": "@B", "b gates 9ish": "@B", "concourse t 9ish": "@T", "arriving at concourse b at 9": "@B" });
  check("LAX", { "international terminal, 7ish flight": "@B", "arriving at 5": "@5" });
  check("SEA", { "north satellite 10ish": "@N" });
  check("ATL", { "gate c15ish": "C15", "gate a 9ish": "A9", "gate b, 9ish": "@B", "A 5:": "A5", "b gates 11:": "B11" });
  check("AMS", { "departures 2:": "@L2" });
  check("JFK", { "t8 departures 7ish": "@8" });
});

test("a single number after \"in\" is a terminal's, not minutes to a flight, unless a flight comes before it", () => {
  check("LAX", { "today in 4": "@4", "tonight in 4": "@4", "t4, flight tonight in 45": "@4" });
  check("LHR", { "connecting in 5": "@5", "t3 connecting to rome in 45": "@3" });
});

test("a number after a flight that's someone's gate stays one", () => {
  const atGate12 = [
    "flight delayed, sitting at 12", "anything close at 12?", "lounge close to me at 12", "my departure gate is at 12", "boarding at gate 12", "flying delta, at 12", "my flight was cancelled and i'm at 12",
    "my flight leaves from gate 12 at 9", "boarding at 9 at gate 12", "leaving from 12 at 9", "boarding now at 12", "my flight's delayed and i'm already at 12", "flight leaves soon and already at 12", "today my gate's at 12", "flight delayed, still at 12",
  ];
  for (const said of atGate12) check("LGA", { [said]: "12" });
  check("LGA", { "my flight landed at 22": "22", "flight boards at 45": "45", "flight 12 at 9 gate 45": "45", "gate 45 ish": "45", "around gate 45-ish": "45", "gate 45 am i close to a lounge": "45" });
});

test("a colon after a gate or a terminal isn't the start of a time", () => {
  check("LGA", { "gate 45:": "45", "gate 45: closest lounge": "45", "45: closest lounge": "45" });
  check("LHR", { "terminal 3:": "@3", "terminal 3: gate 12": "@3:12" });
  check("JFK", { "t8 gate 12: admirals club": "12", "t8 gate 7:": "@8:7", "T 8: flight at 9": "@8", "term 8:": "@8" });
  check("ATL", { "gate b 18: closest lounge": "B18", "b 18:": "B18", "gate b 12: at 6": "B12", "gate b 12 ish": "B12" });
  check("ATL", { "concourse b 6:": "@B", "concourse b 9 ish": "@B", "A: lounge": "@A", "a, flight at 9:15": "@A", "a flight at 9": [] });
  check("AMS", { "lounge 2:": "@L2" });
  check("LGA", { "gate no. 12: lounge": "12", "#45: lounge": "45", "12: lounge": "12" });
  check("MCO", { "airside 4: closest lounge": "@4", "airside 4:": "@4" });
});

test("past security in a hall where people only check in, you're at one of its gates' areas, and the page asks which", () => {
  check("CVG", { "just cleared security in the main terminal": ["@A", "@B"], "main terminal": "landside:M" });
  check("DEN", { "through security main terminal": ["@A", "@B", "@C"] });
  check("SIN", { "cleared immigration at jewel": "landside:J" });
  check("MCO", { "main terminal past security": ["@1", "@3", "@2", "@4"] });
  assert.ok(findPlaces(airportNav.MCO, "terminal a past security", loungesAt("MCO")).every((p) => p.kind === "zone"));
});

test("a plane is parked at a concourse, a car at a terminal", () => {
  check("ATL", { "just parked at concourse b": "@B", "plane parked at pier b": "@B", "parked at the b gates": "@B", "car parked, going to concourse b": "landside" });
  check("SEA", { "parked at north satellite": "@N", "train station north satellite": "@N" });
  check("JFK", { "just parked at t4": "landside:4" });
});

test("the number of a flight, a wait, a checkpoint or the people with them isn't a gate", () => {
  check("JFK", { "DL 456 gate b22": "B22", "delta 456, B22": "B22", "delta 512, B22": "B22", "delta 456 terminal 4": "@4" });
  check("ORD", { "UA 123 B12": "B12", "UA123 b12": "B12" });
  check("SFO", { "united 85 gate G94": "G94", "UA 85 terminal 3": "@3" });
  check("LHR", { "BA 178 T5": "@5", "speedbird 178 terminal 5": "@5" });
  check("MCO", { "gates 1-59": ["1", "59"], "gate 5 or 100": ["5", "100"] });
  check("JFK", { "2 people at terminal 4": "@4", "me and 2 kids at T4": "@4", "3 bags, T4": "@4", "1h layover at T4": "@4", "T4 in 1.5 hours": "@4", "17.45 T4": "@4", "2h30 at T4": "@4", "3h at T4": "@4", "T4 at 5 pm": "@4", "3 of us at T4": "@4", "T4 with 2 colleagues": "@4" });
  check("JFK", { "t8 flight at 7": "@8", "t8 flight leaves at 9": "@8", "t8 we take off at 7": "@8", "t4 until 6": "@4", "family of 4 at t8": "@8", "party of 2 t8": "@8", "plus 1 at t4": "@4", "t8 1 adult 1 child": "@8", "t8 4 guests": "@8" });
  check("YYZ", { "two of us in terminal 1": ["@1D", "@1E", "@1F"], "find us a lounge in terminal 1": ["@1D", "@1E", "@1F"], "terminal 1 us flights": "@1F", "a couple of us, terminal 1": ["@1D", "@1E", "@1F"], "both of us are at terminal 1": ["@1D", "@1E", "@1F"] });
  check("JFK", { "5 gates from B22": "B22", "door 3, T4": "@4", "T4 row B": "@4" });
  check("LAX", { "international terminal 3h": "@B", "terminal 4 3h": "@4" });
  check("DEN", { "at B, 3h layover": "@B", "gate b, 3h": "@B", "B 3": "B3" });
  check("ORD", { "terminal 3 H": "@HK", "3H": "@HK" });
  check("LAX", { "T1.5": "@1" });
  check("LAX", { "international terminal, 2 people": "@B", "international terminal 3 guests": "@B", "terminal 2, 2 people": "@2" });
  check("NRT", { "satellite 4 gates": "@1" });
  check("ATL", { "b gates w/ 2 kids": "@B", "b gates w/ 2": "@B", "b gates, 4 ppl": "@B", "b 2 adults": "@B", "t 2 people": "@T", "the b gates, 2 people": "@B", "we are 4 at concourse b": "@B", "we're 4, concourse b": "@B", "concourse b, connection at 9": "@B" });
  check("LAX", { "2 hours before my flight at T4": "@4", "T4 before boarding": "@4", "T4 before security": "landside:4" });
  check("AUS", { "checkpoint 2": "landside:BJ" });
  check("SEA", { "checkpoint 3": "landside", "security 4": "landside" });
  check("JFK", { "security 4": "landside:4", "T4 checkpoint 2": "landside:4" });
  check("LAX", { "platform 2": [] });
  check("JFK", { "boarding at 5 o'clock, T4": "@4", "flight at 8 oclock terminal 4": "@4" });
  check("AMS", { "KLM Crown Lounge 52": [], "lounge 2": "@L2" });
});

test("B6 is JetBlue's code only before a flight's number, and a gate before a short one", () => {
  check("JFK", { "B6 512, T5": "@5" });
  check("DEN", { "B6, 5 gates away": "B6" });
});

test("\"gate 16 Minute Suites\" is gate 16 next to the Minute Suites, not a 16-minute wait", () => {
  check("ATL", { "gate 16 Minute Suites": ["T16", "A16", "B16", "C16", "D16", "E16", "F16"] });
});

test("a name two places share asks, and a lounge's \"Concourse H/J\" doesn't stand in for the place next door", () => {
  check("MIA", { "Terminal J": "@J", "concourse h": "@H" });
  const mainTerminalAndAirsides = ["landside:W", "@1", "@3", "landside:E", "@2", "@4"];
  check("MCO", { "Terminal A": mainTerminalAndAirsides, "Terminal B": mainTerminalAndAirsides, "Terminal A gate 102": "102", "terminal a gate 40": "40", "Terminal B, Airside 4": "@4" });
  check("MCO", { "main terminal": ["landside:W", "landside:E"], "terminal a before security": ["landside:W", "landside:E"], "checking in at terminal b": ["landside:W", "landside:E"] });
  check("MCO", { "Main Terminal, gates 1–59": "landside:W", "Main Terminal, gates 70–129": "landside:E", "west checkpoint": "landside:W", "gate 5 before security": "landside:W", "airside 4, not through security yet": "landside:E" });
  check("YYZ", { T1: ["@1D", "@1E", "@1F"], "T1 departures": ["@1D", "@1E", "@1F"], "Terminal 3": ["@3A", "@3BC"], "Terminal 1 international": "@1E" });
  check("PHL", { "concourse B": "@B", "concourse C": "@C", "concourse E": "@E" });
  check("BOS", { "concourse C": "@C" });
  check("CLT", { "terminal E": "@E" });
  check("AMS", { "Schengen D gates": "@DS", "non-Schengen D gates": "@D", "D pier": ["@DS", "@D"], "main terminal": ["@L1", "@L2", "@L3"], "Main terminal (Schengen)": "@L1" });
  check("ORD", { "terminal 3 concourse K": "@HK" });
  check("SFO", { "International Terminal": ["@G", "@A"] });
});

test("the initial in Maynard H. Jackson International Terminal isn't a concourse", () => {
  check("ATL", { "concourse H": [], "maynard jackson": "@F" });
});

test("a satellite is the place called one, never the building it belongs to or a terminal with its number", () => {
  check("NRT", { "satellite 2": "@2S", "T2 satellite": "@2S", "terminal 2": "@2", "satellite 5": "@1", "terminal 1 satellite 4": "@1", "terminal 4": [], "5": [] });
  check("BOS", { "satellite A": "@AS", "Terminal A": "@A" });
  check("MIA", { "E satellite": "@ES", "Concourse E": "@E" });
  check("LHR", { "satellite 5B": "@5B", "terminal 5 satellite": ["@5B", "@5C", "@5"], "terminal 2 satellite": ["@2B", "@2"] });
  check("CDG", { "satellite 3": [], "satellite 4": [] });
  check("SEA", { "satellite 5": ["S5", "N5"] });
});

test("north in Haneda's Terminal 1 may be the terminal's own north end or its North Satellite", () => {
  check("HND", { "Terminal 1 North Wing": ["@1N", "@1"], "Terminal 1 North Satellite": "@1N" });
});

test("a building several places are in asks which, unless one is its main hall", () => {
  check("DTW", { "McNamara Terminal": ["@A", "@B", "@C"], mcnamara: ["@A", "@B", "@C"], "McNamara Terminal, Concourse C": "@C" });
  check("HNL", { "Terminal 2": ["@C", "@E", "@G"], "Terminal 1": ["@A", "@B"] });
});

test("a building's name doesn't lead to one of its concourses only because that one's lounges are listed under it", () => {
  for (const [code, nav] of Object.entries(airportNav)) {
    const names = (z: NavZone) => [z.name, ...(z.aliases ?? [])];
    for (const z of nav.zones.filter((z) => z.gates))
      for (const building of (z.terminals ?? []).filter((t) => !names(z).includes(t))) {
        const isShared = nav.zones.some((o) => o !== z && names(o).some((n) => n.startsWith(`${building},`)));
        if (isShared) assert.notEqual(clearWinner(findPlaces(nav, building, loungesAt(code)))?.zone, z.id, `${code} "${building}"`);
      }
  }
});

test("a public building is before security: Singapore's Jewel, the Haneda Airport Garden", () => {
  check("SIN", { jewel: "landside:J", "at Jewel Changi Airport": "landside:J", "Terminal 1": ["@1C", "@1D"], "Terminal 2": ["@2E", "@2F"] });
  check("HND", { "Haneda Airport Garden": "landside:3G", "airport garden": "landside:3G", "Terminal 3": "@3" });
  const jewel = allPlaces(airportNav.SIN).find((p) => p.title === "Jewel");
  assert.deepEqual([jewel?.value, jewel?.detail], ["landside:J", "Before security"]);
});

test("at a lounge that's before security, so are you", () => {
  check("SIN", { "changi lounge": "landside:J" });
  check("HND", { nodoka: "landside:3G" });
  check("JFK", { "vip one lounge": "landside:1" });
});

test("a check-in hall is before security, and past security elsewhere can say which checkpoint it came through", () => {
  check("DEN", { "Jeppesen Terminal": "landside:J", "concourse b": "@B" });
  check("HKG", { "Terminal 2": "landside:T2", "east hall": "@East" });
  const via = (code: string, id: string) => checkpointZone(airportNav[code], airportNav[code].zones.find((z) => z.id === id)!)?.id ?? null;
  assert.deepEqual([via("DEN", "J"), via("DEN", "A"), via("DEN", "B"), via("JFK", "8")], ["J", "J", null, "8"]);
  assert.deepEqual(["1", "3", "2", "4", "C"].map((id) => via("MCO", id)), ["W", "W", "E", "E", "C"]);
});

test("Frankfurt's and Stockholm's split piers: a gate says which side, the pier's name alone asks", () => {
  check("FRA", { "gate b5": "B5", b43: "B43", "concourse b": ["@B", "@BN"], z20: "Z20", "concourse z": "@Z", "concourse a": "@A" });
  check("ARN", { "gate f30": "F30", f60: "F60", "pier f": ["@F", "@FN"], "terminal 5 f gates": ["@F", "@FN"] });
});

test("a terminal with a domestic and an international side asks which, and so do gates that changed sides", () => {
  check("DEL", { "Terminal 3": ["@3D", "@3I"], "terminal 3 domestic": "@3D", "T3 international departures": "@3I", "gate 45": "45", 20: ["@1:20", "@3I:20"], 30: ["@1:30", "@3D:30", "@3I:30"] });
});

test("a word that only describes says too little alone, unless it's a place's whole name", () => {
  check("JFK", { "main terminal": ["@4"], "great hall": [], "T4 main hall": "@4" });
  check("PDX", { "main hall": ["@C", "@B", "@D", "@E"], "south hall": "@C", "north hall": [] });
  check("DEN", { "great hall": "landside:J", "main terminal": "landside:J", hall: ["landside:J"] });
  check("CVG", { "main terminal": "landside:M", "before security": "landside:M", "concourse b before security": "landside:M", "terminal a": "@A" });
  check("CDG", { schengen: ["@1S"], "non-schengen": ["@1"] });
  check("SEA", { north: ["@N"], "north satellite": "@N", "south security": ["landside:B", "landside:A"] });
  const withoutKindOrParentheses = (name: string) => name.toLowerCase().replace(/ \(.*\)| ?\b(?:terminal|concourse|hall|gates|departures)\b/g, "");
  const words = ["north", "south", "east", "west", "main hall", "main terminal", "central", "international", "domestic", "schengen", "non-schengen"];
  for (const [code, nav] of Object.entries(airportNav))
    for (const word of words) {
      const id = clearWinner(findPlaces(nav, word, loungesAt(code)))?.zone;
      const zone = nav.zones.length > 1 && nav.zones.find((z) => z.id === id);
      if (zone) assert.ok([zone.name, ...(zone.aliases ?? [])].some((name) => withoutKindOrParentheses(name) === withoutKindOrParentheses(word)), `${code} "${word}" goes to ${zone.name}`);
    }
});

test("a word like international is the place's own, or only describes a place that's named", () => {
  check("MEL", { "qantas international": "@2", "virgin international": "@2", "jetstar international": ["@4", "@2"], qantas: "@1", "qantas domestic": "@1" });
  check("SYD", { "jetstar international": ["@1B", "@1C", "@2"], "1B": "@1B", "1c": "@1C" });
  check("CDG", { "2F schengen": "@2F" });
  check("HKG", { "south hall": [], "north end of West Hall": "@West" });
  check("SEA", { "gate B5, north end": "B5" });
});

test("a seat's letter isn't a concourse", () => {
  check("JFK", { "T4, seat 22 B": "@4" });
  check("DEN", { "gate B32 seat 12 A": "B32", "seat 12, A gates": "@A", "seat 22 B 32": "B32" });
});

test("one word of a building's name doesn't rival a terminal that's named in full", () => {
  check("LAX", { "american t4": "@4", "american tbit": "@B", "t4 eagle": ["@4", "@5E"], "american eagle terminal 5": ["@5E", "@5"] });
});

test("a letter in what the map calls a building isn't the terminal of that letter", () => {
  const { EZE } = airportNav;
  const nav = { ...EZE, zones: EZE.zones.map((z) => (z.id === "I" ? { ...z, terminals: ["Terminal B", "Preembarque C"] } : z)) };
  for (const text of ["Terminal C", "concourse C", "C"]) assert.equal(clearWinner(findPlaces(nav, text))?.value, "@C", text);
  assert.equal(clearWinner(findPlaces(nav, "preembarque C"))?.value, "@I");
});

test("a lounge's name isn't a number or a gate, and a number's name is a number only after a word like terminal", () => {
  checkLounge("JFK", /Capital One/, /^Terminal 4/, ["Capital One Lounge", "terminal 4 capital one lounge"]);
  checkLounge("JFK", /Centurion/, /^Terminal 4/, ["amex lounge", "american express lounge", "centurion lounge"]);
  checkLounge("DCA", /Capital One/, /^National Hall/, ["Capital One"]);
  checkLounge("DEN", /Capital One/, /^Concourse A/, ["capital one lounge concourse a", "capital one"]);
  checkLounge("DFW", /Capital One/, /^Terminal D/, ["Capital One lounge terminal D"]);
  checkLounge("LHR", /No1/, /^Terminal 3/, ["No1 Lounge terminal 3", "T3 No. 1 lounge"]);
  checkLounge("LHR", /No1/, /^Terminal 2/, ["No1 Lounge terminal 2"]);
  checkLounge("AMS", /Aspire Lounge 26$/, /^Lounge 1/, ["Aspire Lounge 26"]);
  checkLounge("AMS", /Aspire Lounge 41$/, /^Lounge 2/, ["Aspire Lounge 41"]);
  assert.ok(findPlaces(airportNav.LAX, "delta one", loungesAt("LAX")).every((p) => /Delta/.test(p.title)), "not gate 1 or Terminal 1");
  check("JFK", { "terminal one": "@1", four: "@4" });
});

test("an airline's name leads to its lounges, also next to another airline's", () => {
  checkLounge("JFK", /Admirals/, /^Terminal 8/, ["american airlines lounge", "american airlines", "admirals club"]);
  checkLounge("SFO", /Admirals/, /^Harvey Milk Terminal 1/, ["american airlines lounge", "american club"]);
  checkLounge("MIA", /Delta/, /^Concourse H/, ["delta airlines lounge", "delta air lines"]);
  checkLounge("JFK", /Turkish/, /^Terminal 1/, ["turkish airlines lounge", "turkish"]);
  checkLounge("SFO", /China Airlines/, /^International Terminal A/, ["china airlines"]);
  checkLounge("SFO", /Air Canada/, /^Terminal 2/, ["air canada"]);
  check("SFO", { "air china": [], "united airlines": ["@3:F11", "@G:G6", "@3:E4", "@2"] });
  check("JFK", { "delta airlines lounge": ["@4A:A8", "@4B:B31"], "british airways lounge": [], "american airlines terminal 8": "@8" });
  check("LAX", { "american eagle": "@5E", "american airlines": ["@4:41", "@B:151", "@5E:52"], "american airlines club": ["@4:41", "@B:151", "@5E:52"], "american t4": "@4", "american eagle terminal 5": ["@5E"] });
});

test("the airport's own name in front of a place says nothing about which place", () => {
  check("HND", { "Haneda Terminal 3": "@3", "Haneda Terminal 3 gate 112": "112", "Haneda Airport Garden": "landside:3G" });
  check("SIN", { "Changi T3 gate A10": "A10", "Changi Terminal 4": "@4", "Jewel Changi": "landside:J" });
  check("ATL", { "Hartsfield-Jackson gate B18": "B18", "Hartsfield-Jackson Atlanta International Airport gate B18": "B18", "Maynard Jackson terminal": "@F" });
  check("YYZ", { "Toronto Pearson International Airport Terminal 1": ["@1D", "@1E", "@1F"] });
  check("EZE", { "Ministro Pistarini International Airport Terminal C": "@C" });
  check("SFO", { atlanta: [], "virgin atlantc": "@A" });
});

test("a lounge's name leads to the one called just that; when two are, the page asks", () => {
  checkLounge("DXB", /^At Ahlan Lounge$/, /^Terminal 1, Concourse D/, ["Ahlan Lounge"]);
  checkLounge("DXB", /Ahlan Business/, /^Terminal 1, Concourse D/, ["ahlan business", "Ahlan Business Lounge"]);
  checkLounge("ATL", /The Club ATL/, /^Concourse F/, ["the club", "The Club ATL"]);
  checkLounge("DFW", /The Club DFW/, /^Terminal D/, ["the club", "The Club DFW"]);
  check("LHR", { "No1 Lounge": ["@3", "@2:A18"] });
  check("PHX", { "Escape Lounge": ["@3", "@4:B22"] });
  checkLounge("SIN", /Blossom/, /^Terminal 4/, ["blossom", "sats plaza premium terminal 4"]);
});

test("two lounges by the same gate are one place to start from", () => {
  const lounges = loungesAt("LAS").filter((l) => l.network === "centurion");
  assert.ok(lounges.length > 1);
  check("LAS", { "amex lounge": "@D:D1" });
});

test("a lounge that isn't at the airport isn't another one there", () => {
  const brands: [string, RegExp][] = [
    ["United Club", /united/i],
    ["Admirals Club", /admirals/i],
    ["Delta Sky Club", /delta/i],
    ["Qantas Club", /qantas/i],
    ["Air Canada lounge", /canada/i],
    ["British Airways lounge", /british/i],
    ["American Airlines lounge", /admirals|american/i],
    ["Lufthansa Business Lounge", /lufthansa/i],
    ["The Club", /the club/i],
    ["China Southern lounge", /china southern/i],
    ["China Eastern lounge", /china eastern/i],
    ["Norse Atlantic", /norse/i],
    ["South African Airways lounge", /south african/i],
    ["United Express", /united/i],
    ["Fly Dubai lounge", /fly ?dubai/i],
    ["Virgin Australia", /virgin australia/i],
  ];
  for (const [code, nav] of Object.entries(airportNav))
    for (const [text, brand] of brands) {
      if (loungesAt(code).some((l) => brand.test(`${l.name} ${l.network}`))) continue;
      const lounge = findPlaces(nav, text, loungesAt(code)).find((p) => p.kind === "lounge");
      assert.equal(lounge, undefined, `${code} "${text}" offers ${lounge?.title}`);
    }
});

test("\"club\" alone is The Club, and words many lounges share go with a brand that's there", () => {
  checkLounge("BWI", /The Club/, /^Concourse D/, ["the club", "club bwi", "club lounge"]);
  checkLounge("CUN", /Mera/, /^Terminal 3/, ["mera business lounge terminal 3"]);
  checkLounge("LGA", /Delta/, /^Terminal C/, ["delta terminal", "skyclub"]);
});

test("a lounge's name with a terminal is that terminal, unless the lounge fits every word", () => {
  check("LAX", { "air canada maple leaf terminal 6": "@6" });
  check("JFK", { "air india maharaja terminal 4": "@4", "virgin atlantic": "@4A:A4" });
  check("MEL", { "virgin australia": "@3", "virgn australia": "@3" });
  check("SYD", { "virgin australia": "@2" });
  checkLounge("YYZ", /Express/, /^Terminal 1/, ["maple leaf express", "express lounge"]);
  checkLounge("DEN", /Fly/, /^Concourse B/, ["united fly", "fly club"]);
});

test("words nobody needs don't sink a place that's clear", () => {
  check("LAX", { "TBIT level 4": "@B", "TBIT duty free": "@B", "TBIT near starbucks!!": "@B", "T4, boarding at 5:30": "@4", "TERMINAL 4.": "@4", "with 2 kids at T4": "@4", "T4, 20 min walk from the gate": "@4" });
  check("JFK", { "b22 near starbucks": "B22", "my gate is B22": "B22", "in front of gate b32": "B32", "gate B-22": "B22", "delta gate b20": "B20", "concourse b by gate 30": "B30", "Term. 8": "@8", "terminal eight": "@8" });
  check("SEA", { "my gate is n 14": "N14" });
  check("LGA", { "my gate is 72": "72", "gate number 72": "72" });
  check("DEN", { "concourse b, food court by starbucks, 20 min walk": "@B", "gate B32 from the main terminal": "B32" });
  check("MSP", { "C12 near the mall": "C12", "the mall": "@Mall" });
  check("CLT", { "between A15 and the food court": "A15", "food court": "@Atrium" });
  check("ATL", { "international departures": "@F", domestic: "@T", "concourse B's food court": "@B" });
});

test("what can't be placed asks, or says so, instead of guessing", () => {
  check("MEL", { domestic: ["@1", "@3", "@4"] });
  check("JFK", { "terminal 7": [], "terminal 7 gate 12": ["12"], "T4 or T8": ["@4", "@4A", "@4B", "@8"], "centurion lounge terminal 1": ["@1"], "connecting from b30 to a5": ["B30", "A5"] });
  check("JFK", { gate: [], lounge: [], "food court": [], "starbucks terminal": [] });
  check("LAX", { "TBIT or terminal 4": ["@B", "@4"] });
  check("ATL", { "between concourses B and C": ["@B", "@C"], "gate 12": ["T12", "A12", "B12", "C12", "D12", "E12", "F12"] });
});

test("misspelled words are read as they were meant", () => {
  check("JFK", { "terminl 4": "@4", "temrinal 8": "@8", "termial 4 secuirty": "landside:4", "gaet b22": "B22", "concorse b gate 30": "B30" });
  check("LAX", { "tom bradely": "@B" });
  check("SEA", { "noth satellite": "@N", "suth satellite": "@S" });
  check("AMS", { "nn-schengen D gates": "@D" });
  check("LAX", { "gaet 5": "5" });
  check("JFK", { terminal4b22: "B22", "T4 foodcourt": "@4", concourseb: "@4B" });
  check("DEN", { gateb22: "B22" });
  check("DFW", { TD22: "D22", terminald22: "D22" });
});

test("a common word one letter from \"gate\" or a lounge's name isn't taken for it", () => {
  check("LAX", { "arriving late at 5": "@5" });
  check("IAH", { "big crowd at the lounge": [] });
});

test("a long, repetitive text is read as fast as any other", () => {
  for (const [start, again] of [["flight ", "to "], ["leaving ", "to "], ["flight ", "to a at "], ["parked ", "at the "], ["gate ", "1: "], ["", "before 1"]]) {
    const text = start + again.repeat(60);
    const startedAt = performance.now();
    findPlaces(airportNav.JFK, text, []);
    const ms = performance.now() - startedAt;
    assert.ok(ms < 500, `${text.slice(0, 30)}…: ${Math.round(ms)} ms`);
  }
});

test("a word that's only begun doesn't lead anywhere it wouldn't when finished", () => {
  for (const [code, nav] of Object.entries(airportNav)) {
    const placeOf = (text: string) => clearWinner(findPlaces(nav, text, loungesAt(code)))?.value;
    for (const word of ["international", "domestic", "checkpoint", "satellite", "business lounge", "united club"])
      for (let i = 2; i < word.length; i++) {
        const begun = word.slice(0, i);
        const mayNameConcourse = / .$/.test(begun);
        const place = mayNameConcourse ? undefined : placeOf(begun);
        if (place) assert.equal(place, placeOf(word), `${code} "${begun}"`);
      }
  }
  check("MEX", { intern: ["@1N", "@1D", "@2"], dom: ["@1D", "@1N", "@2"] });
  check("JFK", { "T4 befor": "@4", "T4 before": "landside:4" });
});

test("a word cut short is read as it was meant", () => {
  check("DEN", { "jepp terminal": "landside:J" });
  check("JFK", { "ter 4": "@4" });
  assert.ok(findPlaces(airportNav.JFK, "ter 4").every((p) => p.kind === "zone"), "gate 4 isn't offered");
});

test("in other languages, with or without the accents", () => {
  check("EZE", { "salidas internacionales": "@I", "Terminal C, salidas nacionales": "@C", "puerta 12": "12", "antes de seguridad": "landside" });
  check("CDG", { "porte K36": "K36", "aérogare 3": "@3", "terminal trois": "@3" });
  check("MEX", { "Terminal dos": "@2" });
});

test("a terminal's gates read as signs give them", () => {
  assert.equal(gateRange(airportNav.MEL.zones.find((z) => z.id === "2")!), "Gates 2–12, 14–16, 18 and 20");
  assert.equal(gateRange(airportNav.EWR.zones.find((z) => z.id === "C1")!), "Gates C70–C99");
});

function misplaced(code: string, text: string, right: (p: PlaceMatch) => boolean): string | null {
  const places = findPlaces(airportNav[code], text, loungesAt(code));
  const winner = clearWinner(places);
  if (winner ? right(winner) : places.some(right)) return null;
  return `${code} "${text}" ${winner ? "goes to" : "asks between"} ${places.slice(0, 4).map((p) => `${p.title} (${p.value})`).join(", ") || "nothing"}`;
}

test("at every airport, a terminal or concourse is found by all its names, in full, short or in a sentence", () => {
  const wrong: (string | null)[] = [];
  const namesOf = (z: NavZone) => [z.name, ...(z.aliases ?? []), ...(z.terminals ?? [])];
  for (const [code, nav] of Object.entries(airportNav))
    for (const z of nav.zones)
      for (const name of new Set(namesOf(z))) {
        const sameName = nav.zones.filter((o) => namesOf(o).includes(name)).map((o) => o.id);
        const [, type, short] = /^(Terminal|Concourse) (\w)$/.exec(name) ?? [];
        const texts = [name, name.toUpperCase(), `I am at ${name}`, `I just landed at ${name}, near a bar`, `UA 123, ${name}`, `2 people at ${name}`, `${name} for 2 more hours`];
        if (type) texts.push(short, `${short} ${type}`, `${type.replace("i", "")} ${short}`);
        if (type === "Terminal") texts.push(`T${short}`, `t ${short}`, `i'm in t${short}!`);
        wrong.push(...texts.map((text) => misplaced(code, text, (p) => sameName.includes(p.zone ?? ""))));
      }
  assert.deepEqual(wrong.filter(Boolean), []);
});

test("at every airport, \"B concourse\" is read as \"concourse B\"", () => {
  for (const [code, nav] of Object.entries(airportNav))
    for (const name of nav.zones.flatMap((z) => [z.name, ...(z.aliases ?? []), ...(z.terminals ?? [])]))
      for (const [typeFirst, type, short] of name.matchAll(/\b(Terminal|Concourse|Pier|Satellite) (\w)\b/g))
        assert.deepEqual(findPlaces(nav, `${short} ${type}`, loungesAt(code)), findPlaces(nav, typeFirst, loungesAt(code)), `${code} "${short} ${type}"`);
});

test("at every airport, a name with a letter left out finds the same place or asks, never another one", () => {
  const wrong: string[] = [];
  const wordsLongEnoughToStayRecognizable = /[a-z]{5,}/gi;
  for (const [code, nav] of Object.entries(airportNav)) {
    const placeOf = (text: string) => clearWinner(findPlaces(nav, text, loungesAt(code)))?.zone;
    for (const name of new Set(nav.zones.flatMap((z) => [z.name, ...(z.aliases ?? [])]))) {
      const place = placeOf(name);
      if (!place) continue;
      for (const { 0: word, index } of name.matchAll(wordsLongEnoughToStayRecognizable))
        for (let i = index + 1; i < index + word.length; i++) {
          const text = name.slice(0, i) + name.slice(i + 1);
          if (![place, undefined].includes(placeOf(text))) wrong.push(`${code} "${text}" goes to ${placeOf(text)}, not ${place}`);
        }
    }
  }
  assert.deepEqual(wrong, []);
});

test("at every airport, gates are found in the words people use, by security or not", () => {
  const wrong: (string | null)[] = [];
  for (const [code, nav] of Object.entries(airportNav))
    for (const z of nav.zones)
      for (const { prefix, from = 5, to = 25 } of z.gates ?? [])
        for (const n of new Set([from, Math.round((from + to) / 2), to])) {
          const gate = `${prefix}${n}`;
          const isIt = (p: PlaceMatch) => p.kind === "gate" && p.zone === z.id && p.title === `Gate ${gate}`;
          const texts = [`gate ${gate}`, `Gate ${prefix}-${n}.`, `gate ${gate} by security`, `just before gate ${gate}`, `my gate is ${gate}`, `I am at gate ${gate}, waiting to board`];
          texts.push(`UA 123 gate ${gate}`, `delta 456 gate ${gate}`, `2 people at gate ${gate}`, `1h layover, gate ${gate}`);
          const isAlsoATerminal = prefix === "T" && nav.zones.some((o) => [o.name, ...(o.aliases ?? [])].includes(`Terminal ${n}`));
          if (prefix && !isAlsoATerminal) texts.push(gate, `${gate} by security`);
          if (prefix) texts.push(`terminal ${gate}`, `concourse ${gate}`, `gate ${prefix.toLowerCase()} ${n}`, `gate ${n}${prefix}`);
          wrong.push(...texts.map((text) => misplaced(code, text, isIt)));
          if (!findPlaces(nav, gate, loungesAt(code)).some(isIt)) wrong.push(`${code} "${gate}" doesn't offer the gate in ${z.name}`);
        }
  assert.deepEqual(wrong.filter(Boolean), []);
});

test("at every airport, what the box shows for where you are leads back there", () => {
  for (const [code, nav] of Object.entries(airportNav)) {
    const checkpoints = nav.zones.filter((z) => z.checkpoint).map((z) => `landside:${z.id}`);
    const gates = nav.zones.flatMap((z) => (z.gates ?? []).flatMap(({ prefix, from = 5, to = 25 }) => [from, to].map((n) => `@${z.id}:${prefix}${n}`)));
    for (const value of [...nav.zones.map((z) => `@${z.id}`), ...checkpoints, ...gates]) {
      const label = where(code, value);
      assert.equal(where(code, placeValue(nav, label, loungesAt(code))), label, `${code} ${value}`);
    }
  }
});

test("at every airport, before security is before security", () => {
  const wrong: (string | null)[] = [];
  for (const [code, nav] of Object.entries(airportNav))
    for (const { name } of nav.zones)
      for (const text of [`before security at ${name}`, `${name} not through security yet`, `haven't cleared security at ${name}`, `check-in ${name}`])
        wrong.push(misplaced(code, text, (p) => p.kind === "landside"));
  assert.deepEqual(wrong.filter(Boolean), []);
});

test("in Beijing and Shanghai, gates and terminals are found the way signs and boarding passes give them", () => {
  check("PEK", { "gate 5": "5", "gate 33": "33", A05: "A5", C28: "C28", E19: "E19", "Terminal 3": ["@3C", "@3D", "@3E"], "west satellite": "@2W" });
  check("PKX", { "gate B36": "B36", E36: "E36", "gate C46": "C46", "international departures": "@I" });
  check("PVG", { "gate 15": "15", C73: "C73", D73: "D73", H101: "H101", G137: "G137", H190: "H190", G170: "G170" });
  check("SHA", { "gate 26": "26", "gate T10": "T10", "gate T2": "T2", T2: "@2", T1: ["@1I", "@1D"], "T1 by security": ["landside:1I", "landside:1D"] });
});
