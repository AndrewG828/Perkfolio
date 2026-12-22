import test from "node:test";
import assert from "node:assert/strict";
import { airports } from "../src/shared/data/lounges";
import { airportsMatching, splitAirportQuery } from "../src/shared/lib/airport-query";
import { placesAt } from "../src/shared/lib/airport-places";

const split = (text: string) => splitAirportQuery(text, airports).map((s) => `${s.airport.code}|${s.rest}`);

test("the airport is found by its code, its city or its name, wherever it's typed", () => {
  assert.deepEqual(split("JFK T4"), ["JFK|t4"]);
  assert.deepEqual(split("terminal 4 jfk"), ["JFK|terminal 4"]);
  assert.deepEqual(split("gate b32 at Denver"), ["DEN|gate b32 at"]);
  assert.deepEqual(split("denv b32"), ["DEN|b32"]);
  assert.deepEqual(split("o'hare c16"), ["ORD|c16"]);
  assert.deepEqual(split("heathrow 5"), ["LHR|5"]);
  assert.deepEqual(split("JFK"), ["JFK|"]);
  assert.deepEqual(split("ATL Atlanta"), ["ATL|"]);
  assert.deepEqual(split("San José B"), ["SJC|b"]);
});

test("a city's name isn't taken for another airport's code", () => {
  assert.deepEqual(split("san francisco g"), ["SFO|g"]);
  assert.deepEqual(split("san g2"), ["SAN|g2"]);
  assert.deepEqual(split("las vegas t3"), ["LAS|t3"]);
  assert.deepEqual(split("salt lake b"), ["SLC|b"]);
});

test("a city with several airports gives each of them; words that name none give nothing", () => {
  assert.deepEqual(split("new york t4").sort(), ["JFK|t4", "LGA|t4"]);
  assert.deepEqual(split("new t4"), []);
  assert.deepEqual(split("international terminal"), []);
  assert.deepEqual(split("T4"), []);
  assert.deepEqual(split("  "), []);
});

test("plain airport searches work as before: by part of a name, with the exact code first", () => {
  assert.equal(airportsMatching("den", airports)[0].code, "DEN");
  assert.deepEqual(airportsMatching("new y", airports).map((a) => a.code).sort(), ["JFK", "LGA"]);
  assert.equal(airportsMatching("san jose", airports)[0].code, "SJC");
  assert.deepEqual(airportsMatching("", airports), []);
});

test("what's left is read as a place at that airport", () => {
  const first = (text: string) => {
    const [s] = splitAirportQuery(text, airports);
    return placesAt(s.airport.code, s.rest)[0]?.value;
  };
  assert.equal(first("denver gate b32"), "B32");
  assert.equal(first("atl concourse e"), "@E");
  assert.equal(first("heathrow t5"), "@5");
  assert.equal(first("SFO international terminal G"), "@G");
  assert.deepEqual(placesAt("JFK", "t4").slice(0, 3).map((p) => p.value), ["@4", "@4A", "@4B"]);
  assert.deepEqual(placesAt("JFK", ""), []);
  assert.deepEqual(placesAt("XXX", "t4"), []);
});
