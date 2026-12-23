import test from "node:test";
import assert from "node:assert/strict";
import { airportGeo } from "../src/shared/data/airport-geo";
import { airports } from "../src/shared/data/lounges";
import { loungeCountByAirport } from "../src/shared/lib/lounge-directory";
import { airportFor, howFar } from "../src/shared/lib/nearest-airport";

const ours = airports.filter((a) => loungeCountByAirport[a.code]);
const place = (lat: number, lon: number, accuracyMeters = 20) => {
  const found = airportFor({ lat, lon, accuracyMeters }, ours);
  return "at" in found ? found.at.code : found.near.map((n) => n.airport.code);
};

test("every airport with lounges is found from its own terminals", () => {
  for (const a of ours) {
    const { lat, lon } = airportGeo[a.code];
    assert.equal(place(lat, lon), a.code);
    assert.equal(place(lat, lon, 1_000), a.code, `${a.code} with a rough fix`);
  }
});

test("a gate far from the middle of a big airport still counts as being there", () => {
  assert.equal(place(40.642, -73.7795), "JFK");
  assert.equal(place(32.9075, -97.0366), "DFW");
  assert.equal(place(39.8614, -104.6731), "DEN");
});

test("in a city with several airports, the closest are offered in order", () => {
  assert.deepEqual(place(40.758, -73.9855), ["LGA", "EWR", "JFK"]);
});

test("far from every airport, only the closest is offered", () => {
  assert.deepEqual(place(43.615, -116.2023), ["SLC"]);
});

test("a spot too rough to choose by offers airports instead of opening one", () => {
  const { lat, lon } = airportGeo.JFK;
  assert.deepEqual(place(lat, lon, 25_000), ["JFK", "LGA", "EWR"]);
});

test("no airports to choose from offers nothing", () => {
  assert.deepEqual(airportFor({ lat: 0, lon: 0, accuracyMeters: 10 }, []), { near: [] });
});

test("distances read in the airport's own units", () => {
  assert.equal(howFar(0.2, true), "1 mi");
  assert.equal(howFar(1609, true), "1,000 mi");
  assert.equal(howFar(12.4, false), "12 km");
});
