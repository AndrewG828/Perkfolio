import { test } from "node:test";
import assert from "node:assert/strict";
import { getCard } from "../src/shared/data/cards";
import { airports, lounges } from "../src/shared/data/lounges";
import { airportGeo } from "../src/shared/data/airport-geo";
import { airportNav } from "../src/shared/data/airport-nav";
import { accessFor, accessibleCountByAirport, bigAirports, gateOf, terminalsAt } from "../src/shared/lib/lounge-access";
import { zoneForLounge } from "../src/shared/lib/wayfinding";
import type { Card } from "../src/shared/data/types";

const card = (id: string) => getCard(id) as Card;

test("every airport with lounges has map coordinates", () => {
  const missing = airports.filter((a) => lounges.some((l) => l.airportCode === a.code) && !airportGeo[a.code]);
  assert.deepEqual(missing.map((a) => a.code), []);
});

test("ATL concourses come out in physical order (T, A–F), not alphabetical", () => {
  assert.deepEqual(
    terminalsAt("ATL").map((g) => g.terminal),
    ["Concourse T", "Concourse A", "Concourse B", "Concourse C", "Concourse D", "Concourse E", "Concourse F"],
  );
});

test("gates are parsed from locations and lounges sort by gate", () => {
  const e = terminalsAt("ATL").find((g) => g.terminal === "Concourse E")!;
  assert.deepEqual(e.lounges.map(gateOf).slice(0, 2), ["E11", "E15"]);
  assert.equal(gateOf({ ...e.lounges[0], location: "Mezzanine level near gate 64" }), "64");
  assert.equal(gateOf({ ...e.lounges[0], location: "After security" }), null);
  assert.equal(gateOf({ ...e.lounges[0], location: "One level up on the way to gates 13–22" }), null, "on the way to some gates isn't by the first of them");
  assert.equal(gateOf({ ...e.lounges[0], location: "Near gates D11-D18" }), null);
  assert.equal(gateOf({ ...e.lounges[0], location: "On the way to gates 13–22, near gate 9" }), "9");
  assert.equal(gateOf({ ...e.lounges[0], location: "Between gates A2 and A3" }), "A2", "but between two gates is");
});

test("access follows the card's lounge networks", () => {
  const centurion = lounges.find((l) => l.id === "centurion-atl-e")!;
  assert.ok(accessFor(centurion, [card("amex-platinum")]).length > 0);
  assert.equal(accessFor(centurion, [card("capital-one-venture-x")]).length, 0);
  assert.deepEqual(accessibleCountByAirport([]), {});
});

test("big airports all have at least five lounges", () => {
  assert.ok(bigAirports.length >= 10);
  for (const a of bigAirports) assert.ok(lounges.filter((l) => l.airportCode === a.code).length >= 5, a.code);
});

test("the big airports are the U.S. ones first, each by how many lounges they have", () => {
  const abroadFrom = bigAirports.findIndex((a) => a.country !== "United States");
  const [home, abroad] = [bigAirports.slice(0, abroadFrom), bigAirports.slice(abroadFrom)];
  assert.ok(abroad.every((a) => a.country !== "United States"));
  for (const list of [home, abroad]) {
    const counts = list.map((a) => lounges.filter((l) => l.airportCode === a.code).length);
    assert.deepEqual(counts, [...counts].sort((a, b) => b - a));
  }
});

test("closed lounges aren't counted, ranked or offered as the nearest, and say until when", async () => {
  const { isClosed, closedLabel, openToCards } = await import("../src/shared/lib/lounge-access");
  const plat = [card("amex-platinum")];
  const phl = lounges.find((l) => l.id === "centurion-phl-a")!;
  const aspire = lounges.find((l) => l.id === "pp-lhr-club-aspire-t3")!;
  // A closure is always explained in the lounge's notes.
  for (const l of lounges.filter((x) => x.closed)) assert.match(l.notes ?? "", /closed/i, l.id);
  assert.deepEqual(lounges.filter((l) => l.closed).map((l) => l.id).sort(), ["centurion-bom-t2", "centurion-phl-a", "delta-sky-club-lax-t2", "plaza-premium-yyz-t1-intl", "pp-lhr-club-aspire-t3"]);
  assert.ok(isClosed(phl) && isClosed(phl, "2026-11-24"));
  assert.ok(!isClosed(phl, "2026-10-15"), "not before it closes");
  assert.ok(!isClosed(phl, "2028-01-01"), "the expected reopening ends it");
  assert.equal(closedLabel(phl), "Closed until end of 2027 (expected)");
  assert.equal(closedLabel(aspire), "Closed until Apr 16, 2027 (reported)");
  assert.ok(accessFor(phl, plat).length > 0, "the card still opens it once it reopens");
  assert.ok(!openToCards(phl, plat, "2026-11-24"));
  const before = accessibleCountByAirport(plat, "2026-10-01").PHL;
  assert.equal(accessibleCountByAirport(plat, "2026-11-24").PHL, before - 1);
});

test("a lounge's own rules can turn a card away (Arlanda admits only the consumer Platinum)", async () => {
  const { refusedAt } = await import("../src/shared/lib/lounge-access");
  const arn = lounges.find((l) => l.id === "amex-arn-t5")!;
  assert.equal(accessFor(arn, [card("amex-business-platinum")]).length, 0);
  const open = (id: string) => accessibleCountByAirport([card(id)]).ARN;
  assert.equal(open("amex-business-platinum"), open("amex-platinum") - 1, "every other lounge there, but not this one");
  assert.ok(accessFor(arn, [card("amex-platinum")]).length > 0);
  const refused = refusedAt(arn, [card("amex-business-platinum"), card("amex-platinum")]);
  assert.deepEqual(refused.map((r) => r.card.id), ["amex-business-platinum"]);
  assert.match(refused[0].reason, /admits only Consumer Platinum cards/);
  // Card access to Plaza Premium First isn't confirmed by any card's terms.
  const first = lounges.find((l) => l.id === "plaza-premium-first-dfw-d")!;
  assert.equal(accessFor(first, [card("amex-platinum")]).length, 0);
});

test("a lounge that only takes some flights says so, and is on their side of passport control", () => {
  const says = { schengen: "Only for flights within the Schengen area", "non-schengen": "Only for flights leaving the Schengen area" };
  const some = lounges.filter((l) => l.flights);
  assert.deepEqual(some.map((l) => l.id), ["pp-ams-aspire-26", "pp-ams-aspire-41"]);
  for (const l of some) {
    assert.ok(l.notes?.startsWith(says[l.flights!]), `${l.id}: "${l.notes}"`);
    assert.equal(zoneForLounge(airportNav[l.airportCode], l)?.flights, l.flights, l.id);
  }
});

test("a lounge for certain gates' flights, or before security, says so in its own words", () => {
  for (const l of lounges) {
    const nav = airportNav[l.airportCode];
    if (l.flightsFromZones) {
      for (const id of l.flightsFromZones) assert.ok(nav.zones.some((z) => z.id === id), `${l.id}: there's no ${id} at ${l.airportCode}`);
      assert.match(l.notes ?? "", /\bonly for\b/i, l.id);
      const zone = zoneForLounge(nav, l)!;
      assert.ok(l.flightsFromZones.includes(zone.landsideOf ?? zone.id), `${l.id} doesn't take flights from where it is`);
    }
    assert.equal(/\bbefore (?:security|immigration)\b/i.test(l.location ?? ""), l.beforeSecurity === true, `${l.id}: "${l.location}"`);
    assert.equal(/Sources disagree/.test(l.notes ?? ""), l.beforeSecurity === "likely", l.id);
  }
});

test("only pre-built maps are fetched, and the list matches the folder", async () => {
  const { readdirSync } = await import("node:fs");
  const { PREBUILT_AIRPORT_MAPS } = await import("../src/shared/data/airport-map-files");
  const files = readdirSync("public/airport-maps").filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
  assert.deepEqual([...PREBUILT_AIRPORT_MAPS].sort(), files.sort());
});
