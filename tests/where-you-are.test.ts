import test from "node:test";
import assert from "node:assert/strict";
import { MOST_PLACES } from "../src/frontend/features/lounges/place-picker";
import { placeToShare, type Spot } from "../src/frontend/features/lounges/use-location";
import { airportNav } from "../src/shared/data/airport-nav";
import { findPlaces } from "../src/shared/lib/place-search";
import { parseGate } from "../src/shared/lib/wayfinding";

const spotFrom = (source: Spot["source"], gate = "", beforeSecurity = false): Spot => ({ zone: "4B", gate: parseGate(gate), at: [0, 0], beforeSecurity, source });

test("the phone's location never goes in the address, unlike a gate or a terminal tapped on the map", () => {
  assert.equal(placeToShare(spotFrom("phone")), "");
  assert.equal(placeToShare(spotFrom("phone", "B22")), "");
  assert.equal(placeToShare(spotFrom("map", "B22")), "@4B:B22");
  assert.equal(placeToShare(spotFrom("map")), "@4B");
  assert.equal(placeToShare(spotFrom("map", "", true)), "landside:4B");
});

test("the suggestions have room for every hall of Paris's Terminal 2", () => {
  const halls = airportNav.CDG.zones.filter((z) => z.name.startsWith("Terminal 2")).map((z) => z.id);
  const offered = findPlaces(airportNav.CDG, "Terminal 2", []).slice(0, MOST_PLACES);
  assert.deepEqual(offered.map((p) => p.zone).sort(), halls.sort());
});
