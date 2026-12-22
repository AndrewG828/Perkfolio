import assert from "node:assert/strict";
import { test } from "node:test";
import { airportNav } from "../src/shared/data/airport-nav";
import { loungesAt } from "../src/shared/lib/lounge-directory";
import { allPlaces, findPlaces, resolvePlace } from "../src/shared/lib/place-search";
import { rankByDistance, resolveOrigin, routeTo } from "../src/shared/lib/wayfinding";

/** The label of the place some words resolve to on their own, or why they don't. */
const where = (code: string, text: string) => {
  const r = resolvePlace(airportNav[code], text, loungesAt(code));
  return r.ok ? r.label : r.reason;
};
const first = (code: string, text: string) => findPlaces(airportNav[code], text, loungesAt(code))[0]?.value;

test("a terminal, however it's written, is found", () => {
  for (const text of ["Terminal 4", "terminal 4", "T4", "t 4", "term 4", "Terminal four", "I'm in terminal 4", "currently at T4!"]) assert.equal(where("JFK", text), "Terminal 4 (main hall)", text);
  for (const text of ["TBIT", "Tom Bradley", "bradley", "tom brad", "international terminal"]) assert.equal(where("LAX", text), "Tom Bradley International Terminal", text);
  for (const text of ["Concourse B", "concourse b", "b", "B gates", "conc b", "terminal B"]) assert.equal(where("DEN", text), "Concourse B", text);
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

test("before security, at a terminal if they say which", () => {
  assert.equal(where("JFK", "terminal 4 security"), "Before security · Terminal 4 (main hall)");
  assert.equal(where("JFK", "check-in at terminal 1"), "Before security · Terminal 1");
  assert.equal(where("DEN", "security"), "Before security · Jeppesen Terminal", "one checkpoint: that's the one");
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
  // At Heathrow you can only clear security where you fly from.
  const t5 = resolveOrigin(airportNav.LHR, "landside:5");
  assert.ok(t5.ok);
  assert.ok(rankByDistance(airportNav.LHR, t5.origin, loungesAt("LHR")).every((r) => r.lounge.terminal.startsWith("Terminal 5")));
});

test("gates and terminals written together, in either order, are read together", () => {
  assert.equal(where("NRT", "T2 81"), "Gate 81 · Terminal 2 Satellite", "a terminal's number, then a gate's");
  assert.equal(where("NRT", "terminal 2, 81"), "Gate 81 · Terminal 2 Satellite");
  assert.ok(!findPlaces(airportNav.JFK, "JFK T4").some((p) => /Gate T/.test(p.title)), "T4 is a terminal at JFK, not a gate");
  assert.equal(first("LHR", "T5 A10"), "@5:A10");
});

test("a gate that isn't in the terminal they named asks which they meant, instead of guessing", () => {
  const offered = (code: string, text: string) => findPlaces(airportNav[code], text, loungesAt(code)).map((p) => p.value);
  assert.deepEqual(offered("DEN", "concourse b gate c32"), ["@B", "C32"]);
  assert.deepEqual(offered("ATL", "concourse a gate t4"), ["@A", "T4"]);
  assert.ok(offered("NRT", "T2 12").includes("12") && offered("NRT", "T2 12").includes("@2"), "Narita's gate 12 is in Terminal 1");
  for (const [code, text] of [["DEN", "concourse b gate c32"], ["NRT", "T2 12"]]) assert.equal(where(code, text), "ambiguous", `${code} ${text}`);
  assert.equal(where("DEN", "concourse b gate b32"), "Gate B32 · Concourse B", "one that is in it doesn't ask");
});
