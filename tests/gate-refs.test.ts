import { test } from "node:test";
import assert from "node:assert/strict";
import { lounges } from "../src/shared/data/lounges";
import { gateName, gateRef, gatesNamed, gateText, refCovers } from "../src/shared/lib/gate-refs";
import { gateOf } from "../src/shared/lib/lounge-directory";

const labels = (ref: string) => gatesNamed(ref).map((g) => g.label);

test("gate labels are kept one way, however OpenStreetMap writes them", () => {
  const same: [string, string][] = [
    ["B22", "B22"],
    ["b 22", "B22"],
    ["Ｂ２２", "B22"],
    ["Gate B22", "B22"],
    ["Gates 40", "40"],
    ["A-13", "A13"],
    ["34-A", "34A"],
    ["B22A", "B22A"],
    ["C15 / C16", "C15/C16"],
    ["C15;C16", "C15/C16"],
    ["10 - 11", "10-11"],
    ["10–11", "10-11"],
    ["A1A-D", "A1A-D"],
    ["D32/F32", "D32/F32"],
    ["C15/C15A/C15B", "C15"],
    ["A41A/A41B", "A41A/B"],
  ];
  for (const [raw, kept] of same) {
    assert.equal(gateRef(raw), kept, raw);
    assert.equal(gateRef(kept), kept, `${kept} stays as it is`);
  }
});

test("labels from maps built before runs were kept are put right", () => {
  assert.equal(gateRef("A1AD"), "A1A-D");
  assert.equal(gateRef("G11G12"), "G11-G12");
});

test("what isn't a gate's number isn't a gate", () => {
  for (const raw of ["Lounge B11", "TC", "D", "", "Gate", "Remote stand", "C15/Lounge", "1234"]) assert.equal(gateRef(raw), null, JSON.stringify(raw));
});

test("a label stands for every gate it names", () => {
  assert.deepEqual(labels("C15/C16"), ["C15", "C16"]);
  assert.deepEqual(labels("10-11"), ["10", "11"], "not gate 1011");
  assert.deepEqual(labels("G11-G13"), ["G11", "G12", "G13"]);
  assert.deepEqual(labels("G11-H13"), ["G11"], "two letters aren't one run");
  assert.deepEqual(labels("A1A-D"), ["A1"], "doors A to D of gate A1");
  assert.deepEqual(labels("A41A/B"), ["A41"]);
  assert.deepEqual(labels("D32/F32"), ["D32", "F32"], "a door for domestic and for U.S. flights");
  assert.deepEqual(labels("C15/16"), ["C15", "C16"], "the letter carries over");
  assert.ok(labels("1-900").length <= 31, "a typo doesn't make hundreds of gates");
  assert.equal(gateName("C15/C16"), "C15");
  assert.equal(gateName("B22A"), "B22");
  for (const [ref, label] of [["C15/C16", "C16"], ["E38A", "E38"], ["10-11", "11"], ["D32/F32", "F32"]]) assert.ok(refCovers(ref, label), `${ref} covers ${label}`);
  for (const [ref, label] of [["10-11", "1"], ["10-11", "12"], ["E38", "E3"], ["8-9", "89"]]) assert.ok(!refCovers(ref, label), `${ref} doesn't cover ${label}`);
  assert.equal(gateText("A1A-D"), "A1A–D");
});

test("a lounge's gate is read without the hyphen or the last letter some signs have", () => {
  const by = (location: string) => gateOf({ ...lounges[0], location });
  assert.equal(by("Near gate B-18"), "B18");
  assert.equal(by("Across from gate 71A"), "71");
});
