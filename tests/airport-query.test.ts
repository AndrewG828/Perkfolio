import test from "node:test";
import assert from "node:assert/strict";
import { airportNav } from "../src/shared/data/airport-nav";
import { airports } from "../src/shared/data/lounges";
import { airportsMatching, searchResults, splitAirportQuery, type AirportResult } from "../src/shared/lib/airport-query";
import * as terminals from "../src/shared/lib/airport-places";
import { loungeCountByAirport } from "../src/shared/lib/lounge-directory";

const { placesAt } = terminals;
const ours = airports.filter((a) => loungeCountByAirport[a.code]);

const split = (text: string) => splitAirportQuery(text, airports).map((s) => `${s.airport.code}|${s.rest}`);

function asRow({ airport, place, from }: AirportResult): string {
  if (place) return `${airport.code} ${from}`;
  const wordsItsPageAsksAbout = from;
  return wordsItsPageAsksAbout ? `${airport.code} ?${wordsItsPageAsksAbout}` : airport.code;
}
const listed = (text: string) => searchResults(text, ours, terminals).map(asRow);

const NAMED_BY_A_WORD_OF_ITS_OWN: Record<string, string> = {
  ATL: "hartsfield", BOS: "logan", DCA: "reagan", IAD: "dulles", LAS: "vegas", LGA: "laguardia", ORD: "o'hare", SAN: "san diego", LHR: "heathrow", AMS: "schiphol",
  ARN: "arlanda", DEL: "delhi", PKX: "daxing", PVG: "pudong", SHA: "hongqiao", HND: "haneda", NRT: "narita", SIN: "changi",
};

type FirstRow = string;
type FirstRows = string[];
function check(cases: Record<string, FirstRow | FirstRows>) {
  for (const [text, want] of Object.entries(cases)) {
    const rows = listed(text);
    const first = typeof want === "string" ? [want] : want;
    const listsNothing = !first.length;
    assert.deepEqual(listsNothing ? rows : rows.slice(0, first.length), first, `"${text}" lists ${rows.join(", ") || "nothing"}`);
  }
}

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
  assert.deepEqual(split("la guardia"), ["LGA|"], "not LA, with \"guardia\" left over");
});

test("a number alone is a terminal at any of a city's airports before it's a gate at another", () => {
  check({
    "nyc 8": ["JFK @8"],
    "nyc 8 terminal": ["JFK @8"],
    "delta nyc 4": ["JFK @4"],
    "ny 4b": ["JFK @4B"],
    "ny 4": ["JFK @4"],
    "bay area 2": ["SFO @2"],
    "washington 2": ["DCA @NH"],
    "nyc 31": ["JFK 31", "EWR A31", "LGA 31"],
    "nyc gate 8": ["JFK @1:8", "JFK @8:8", "EWR A8"],
  });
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
  assert.equal(airportsMatching("la", airports)[0].code, "LAX", "before Las Vegas and LaGuardia, which only start with it");
  assert.deepEqual(airportsMatching("wash", airports).map((a) => a.code), ["DCA", "IAD", "BWI", "SEA"], "the city, then an airport's name and a state");
  assert.deepEqual(airportsMatching("port", airports).map((a) => a.code), ["PDX"], "not every airport");
  assert.deepEqual(airportsMatching("ng", airports), [], "two letters inside a word say nothing");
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

test("an airport's code settles it, and a terminal's name is its own airport's", () => {
  check({
    "LAX Tom Bradley International Terminal": "LAX @B",
    "Tom Bradley International Terminal LAX": "LAX @B",
    "Tom Bradley International Terminal": "LAX @B",
    "LAX Tom Bradley International Terminal gate 148": "LAX 148",
    TBIT: "LAX @B",
    "Bradley International": ["BDL"],
    "hartford bradley": ["BDL"],
  });
  assert.deepEqual(split("LAX Tom Bradley International Terminal").map((s) => s.slice(0, 3)), ["LAX"], "not Hartford's Bradley International");
});

test("\"international\" before a terminal is the terminal's, and otherwise the airport's", () => {
  check({
    "Atlanta international terminal": "ATL @F",
    "LAX international terminal": "LAX @B",
    "Los Angeles international terminal": "LAX @B",
    "Boston international terminal": "BOS @E",
    "boston international departures": "BOS @E",
    "international boston": "BOS @E",
    "Delhi international terminal": "DEL @3I",
    "Mexico City international terminal": "MEX @1N",
    "Mumbai international terminal": "BOM @2I",
    "Tokyo international terminal": "HND @3",
    "SFO international terminal G": "SFO @G",
    "Miami international airport": ["MIA"],
    "Denver International": ["DEN"],
    "Chicago O'Hare International Airport T1": ["ORD @B", "ORD @C", "ORD"],
  });
});

test("a word many cities share doesn't offer an airport, unless a place there goes with it", () => {
  for (const elsewhere of ["San Antonio", "san juan", "fort lauderdale", "fort myers", "saint louis", "saint louis terminal 1", "saint thomas", "playa del carmen", "port of spain", "las palmas", "New Orleans", "jackson hole"])
    assert.deepEqual(listed(elsewhere), [], elsewhere);
  check({ "san t2": ["SAN @2E", "SAN @2W", "SAN"], "san diego": ["SAN"], "las t3": "LAS @E", "las southwest": ["LAS ?southwest"], "salt lake": ["SLC"], "fort worth": ["DFW"], san: "SAN" });
});

test("while the terminals load, there's no telling yet whether that word is a place there", () => {
  assert.deepEqual(searchResults("san antonio", ours, null).map(asRow), ["SAN ?antonio"]);
});

test("the start of an airport's name needs a place there next to it, and an area's short name doesn't", () => {
  check({ "denv b32": ["DEN B32", "DEN"], "wash hands": [], "nyc starbucks": ["JFK ?starbucks", "EWR ?starbucks", "LGA ?starbucks"] });
});

test("two airports are both listed, the one you're flying to last; else one typed by its code first, then the one more words name, then as typed", () => {
  check({ "salt lake city to lax": ["SLC", "LAX"], "denver to salt lake city": ["DEN", "SLC"], "lax jfk": ["LAX", "JFK"], "jfk to lax": ["JFK", "LAX"] });
  check({ "flight to london from jfk at 9:15": ["JFK", "LHR"], "flight to miami from boston at 7:30": ["BOS", "MIA"], "fly to tokyo from lax at 11": ["LAX", "HND", "NRT"] });
  check({ "flight to miami from atl concourse d at 6": ["ATL @D"], "dfw boarding in 20 min": ["DFW"], "flight leaves from jfk t8 at 9": ["JFK @8"] });
});

test("the airport you're flying to never replaces the one you're at, even when only its code is typed", () => {
  check({
    "heathrow terminal 5, flight to jfk at 7": "LHR @5",
    "ohare terminal 3, flight to paris at 7": ["ORD @HK", "ORD @G", "ORD @L", "ORD", "CDG"],
    "flight to denver at 5 from ohare concourse b": ["ORD @B", "ORD", "DEN"],
    "delta to atlanta from jfk t4": "JFK @4",
    "seattle main terminal to jfk": ["SEA ?main terminal to", "JFK"],
    "lax bradley to tokyo": ["LAX @B", "LAX", "HND", "NRT"],
    "waiting for denver flight at ohare": ["ORD", "DEN"],
    "jfk t4 then lhr t5": "JFK @4",
    "las to jfk": ["LAS", "JFK"],
    "heading to jfk t4": "JFK @4",
    "saint louis to minneapolis": ["MSP ?saint louis to"],
  });
  for (const here of ours) {
    const place = `${here.city} ${airportNav[here.code].zones[0].name}`;
    for (const there of ours.filter((a) => ["JFK", "LHR", "DEN", "SIN"].includes(a.code) && a.city !== here.city))
      for (const flight of [`flight to ${there.code} at 7`, `my flight to ${there.city} is at 9:15`]) assert.equal(listed(`${place}, ${flight}`)[0], listed(place)[0], `${place}, ${flight}`);
  }
});

test("neither does the one you came from", () => {
  check({
    "arrived from lax at ohare terminal 3": "ORD @HK",
    "just landed from lax, jfk t4": "JFK @4",
    "connecting from jfk at heathrow t5": "LHR @5",
    "connecting to lax from jfk t4": "JFK @4",
    "close to lax terminal 4, coming from san": "LAX @4",
    "my flight from lax just landed, now at jfk t4": "JFK @4",
    "flight from o'hare landed at bradley": ["BDL", "ORD"],
    "flew from denver, stuck in atlanta b18": "ATL B18",
    "leaving from jfk t4, arriving at lax at 5": "JFK @4",
  });
});

test("where you're going isn't passed on as where you are, unless it's a place at that airport", () => {
  check({
    "ohare flight to nashville at 7": ["ORD"],
    "my flight to costa rica is at 9:15, jfk": ["JFK"],
    "ohare to nashville": ["ORD"],
    "jfk to the centurion lounge": ["JFK @4A:A2", "JFK"],
    "jfk close to starbucks": ["JFK ?close to starbucks"],
    "jfk starbucks, flight to nashville": ["JFK ?starbucks flight to nashville"],
    "fort lauderdale to jfk": ["JFK ?fort lauderdale to"],
    "in dallas trying to get to miami": ["DFW", "MIA"],
    "flying jfk to lax tomorrow": ["JFK", "LAX"],
    "changing planes at frankfurt": ["FRA"],
  });
});

test("two airports of one city are told apart, however often its name is typed", () => {
  check({
    "tokyo haneda to tokyo narita": ["HND", "NRT"],
    "tokyo narita to tokyo haneda": ["NRT", "HND"],
    "jfk to new york laguardia": ["JFK", "LGA"],
    "lga to jfk new york": ["LGA", "JFK"],
    "newark to nyc jfk": ["EWR", "JFK"],
    "washington dulles to washington reagan": ["IAD", "DCA"],
    "dca to baltimore washington": ["DCA", "BWI"],
    "shanghai pudong t2, flight to shanghai hongqiao": ["PVG @2D", "PVG @2I", "PVG", "SHA"],
    "jfk terminal 4 new york": ["JFK @4"],
    "ewr terminal b new york": ["EWR @B1", "EWR @B2", "EWR @B3", "EWR"],
  });
});

test("from any airport to any other, the one you're at comes first", () => {
  const nameOf = (code: string) => NAMED_BY_A_WORD_OF_ITS_OWN[code] ?? code.toLowerCase();
  for (const here of ours) for (const other of ours) {
    if (here === other) continue;
    const [at, away] = [nameOf(here.code), nameOf(other.code)];
    const saidLikeThis = [`${at} to ${away}`, `my flight from ${away} just landed, now at ${at}`, `in ${at} on my way to ${away}`];
    for (const said of saidLikeThis) assert.deepEqual(listed(said), [here.code, other.code], said);
  }
});

test("an airport's short name is that airport next to ordinary words, and not in front of another name", () => {
  check({
    "any lounges at bradley": ["BDL"],
    "lounges open late at bradley": ["BDL"],
    "in bradley waiting for my flight": ["BDL"],
    "bush lounges open now": ["IAH"],
    "national airport lounges": ["DCA"],
    "las lounges open now": ["LAS"],
    "san lounges open now": ["SAN"],
    "stuck at las overnight": ["LAS"],
    "las airport food": ["LAS ?food"],
    "san then phx": ["SAN", "PHX"],
    "las 2 hour layover then lax": ["LAS", "LAX"],
  });
  for (const elsewhere of ["john wayne airport terminal a", "las palmas lounges open now", "san salvador airport food", "ciudad juarez"]) assert.deepEqual(listed(elsewhere), [], elsewhere);
});

test("a name that's also a place at the airport you're at is that place, unless you're going there", () => {
  check({
    "la at bradley": ["LAX @B", "LAX"],
    "bradley lax": ["LAX @B", "LAX"],
    "bradley to lax": ["BDL", "LAX"],
    "lax t4, flight to bradley": "LAX @4",
    "hartford to bradley": ["BDL"],
    "national at reagan": ["DCA"],
    "capital one lounge dulles": ["IAD @Main", "IAD"],
  });
});

test("where you just got to is where you are, and where you flew from isn't", () => {
  check({
    "just got to atlanta b18 from denver": ["ATL B18", "ATL", "DEN"],
    "just got to seattle from bradley": ["SEA", "BDL"],
    "just got to heathrow t3 from jfk": ["LHR @3", "LHR", "JFK"],
    "made it to jfk from boston": ["JFK", "BOS"],
    "flew into jfk t4 from lax": "JFK @4",
    "just landed from denver into atlanta concourse b": ["ATL @B", "ATL", "DEN"],
    "landed in boston from lax terminal 7": ["BOS", "LAX"],
  });
});

test("a city and one of its airports are that airport, whichever comes first", () => {
  check({
    "in new york at laguardia": ["LGA"],
    "laguardia in new york": ["LGA"],
    "new york terminal b laguardia": ["LGA @B", "LGA"],
    "leaving new york from laguardia": ["LGA"],
    "landed in tokyo at narita": ["NRT"],
    "leaving tokyo from narita terminal 1": ["NRT @1", "NRT"],
    "shanghai terminal 2 hongqiao": ["SHA @2", "SHA"],
    "washington gate b12 reagan": ["DCA B12", "DCA"],
    "in dc at national": ["DCA"],
    "phoenix to sky harbor": ["PHX"],
  });
});

test("the city in a flight's name is where it goes", () => {
  check({
    "my denver flight leaves from ohare b12": ["ORD B12", "ORD", "DEN"],
    "chicago flight at laguardia terminal b": ["LGA @B", "LGA", "ORD"],
    "waiting for my lax flight at jfk": ["JFK", "LAX"],
    "missed my lax flight, at denver": ["DEN", "LAX"],
    "next stop miami currently in atlanta": ["ATL", "MIA"],
  });
});

test("a terminal, a gate or an hour typed after where you're going is that airport's", () => {
  check({
    "miami to jfk t8": ["MIA", "JFK @8", "JFK"],
    "phoenix to dallas terminal d": ["PHX", "DFW @D", "DFW"],
    "atlanta to cdg 2e": ["ATL", "CDG @2EK", "CDG @2EL", "CDG @2EM", "CDG"],
    "jfk to lga b": ["JFK", "LGA @B", "LGA"],
    "denver to sfo g98": ["DEN", "SFO G98", "SFO"],
    "boston to jfk t4 gate b22": ["BOS", "JFK B22", "JFK"],
    "seattle to denver at 6": ["SEA", "DEN"],
    "jfk t4, flight to lhr t5 at 9": ["JFK @4", "JFK @4A", "JFK @4B", "LHR @5"],
    "flying to lhr t4 at jfk": "JFK @4",
    "cancun to minneapolis, terminal 4": ["CUN @4", "CUN"],
    "jfk to london terminal 8 gate 12": "JFK 12",
    "denver to lax, at b44": "DEN B44",
  });
});

test("an airline with a city's name isn't that city when another airport is named", () => {
  check({
    "singapore airlines lounge at heathrow": ["LHR ?singapore airlines lounge at"],
    "singapore airlines flight to jfk": ["JFK ?singapore airlines flight to"],
    "hong kong airlines lounge": ["HKG ?airlines lounge"],
  });
});

test("a lounge named after its airport is found with the airport's name typed too", () => {
  check({ "changi lounge sin": "SIN landside:J", "ezeiza lounge eze": "EZE @I:23", "cun the lounge cancún": "CUN @2" });
});

test("every airport the words name is offered, by its nicknames and with its name misspelled too", () => {
  check({
    "New York Newark": "EWR",
    "new york newark c74": ["EWR C74", "EWR"],
    nyc: ["JFK", "EWR", "LGA"],
    "nyc t4": "JFK @4",
    "new york terminal b": "LGA @B",
    "la guardia": ["LGA"],
    "la guardia terminal b": ["LGA @B", "LGA"],
    seatac: ["SEA"],
    "sea-tac n gates": ["SEA @N", "SEA"],
    "O'Hare T5": ["ORD @M", "ORD"],
    philly: ["PHL"],
    cdmx: ["MEX"],
    "bombay t2": ["BOM @2D", "BOM @2I", "BOM"],
    dc: ["DCA", "IAD", "BWI"],
    "denver intl": ["DEN"],
    "st paul": ["MSP"],
    "ft worth": ["DFW"],
    "o hare": ["ORD"],
    "sea tac": ["SEA"],
    "newyork t4": "JFK @4",
    "pheonix t4": ["PHX @4", "PHX"],
    "san fransisco g9": ["SFO G9", "SFO"],
    "losangeles": ["LAX"],
    "dia b44": ["DEN B44", "DEN"],
    "mccarran d gates": ["LAS @D", "LAS"],
    "igi t3": ["DEL @3D", "DEL @3I", "DEL"],
    "san fran g9": ["SFO G9", "SFO"],
    "benito juarez terminal 2": ["MEX @2", "MEX"],
    "la gaurdia": ["LGA"],
    ny: ["JFK", "LGA", "EWR"],
    "ny t4": "JFK @4",
  });
});

test("a half-typed \"airport\" lists what the finished one will, without asking every airport about every other", () => {
  for (const a of ours)
    for (const name of [a.code, a.city, NAMED_BY_A_WORD_OF_ITS_OWN[a.code] ?? a.code])
      for (const unfinished of ["airp", "airpo", "airpor"]) assert.deepEqual(listed(`${name} ${unfinished}`), listed(`${name} airport`), `${name} ${unfinished}`);
  let asked = 0;
  const counting = { ...terminals, belongsAt: (code: string, word: string) => (asked++, terminals.belongsAt(code, word)) };
  for (const text of ["internat airp", "terminal 4 airp", "9 delta 9 9: dc 9 airport 9 london and paris in san 9 melbourne 9 airp"]) searchResults(text, ours, counting);
  assert.ok(asked < ours.length, `asks ${asked} times`);
});

test("a city's state or country goes with it, and isn't asked about", () => {
  check({
    "Austin, TX": ["AUS"],
    "denver colorado": ["DEN"],
    "Portland, OR": ["PDX"],
    "charlotte north carolina terminal b": ["CLT @B", "CLT"],
    "seattle washington": ["SEA"],
    "New York, NY": ["JFK", "LGA"],
    "toronto canada": ["YYZ"],
    "Paris, France": ["CDG"],
    "paris france 2F": ["CDG @2F", "CDG"],
    "melbourne australia": ["MEL"],
    "monterrey mexico": ["MTY"],
    "dubai united arab emirates": ["DXB"],
    "Hong Kong SAR": ["HKG"],
    "hong kong china east hall": ["HKG @East", "HKG"],
    "London UK T5": "LHR @5",
    texas: ["AUS", "DFW", "IAH"],
    "Anchorage, Alaska": ["ANC"],
  });
  for (const elsewhere of ["buffalo ny", "san antonio texas", "fort myers florida"]) assert.deepEqual(listed(elsewhere), [], elsewhere);
});

test("an airline with a state's or a country's name isn't where the city is", () => {
  assert.match(searchResults("anchorage alaska lounge", ours, terminals)[0].place?.title ?? "", /Alaska Lounge/);
  check({ "tokyo japan airlines": ["HND ?japan airlines", "NRT ?japan airlines"] });
});

test("every airport goes with its country, and every U.S. one with a state", () => {
  const states =
    "Alabama Alaska Arizona Arkansas California Colorado Connecticut Delaware Florida Georgia Hawaii Idaho Illinois Indiana Iowa Kansas Kentucky Louisiana Maine Maryland Massachusetts Michigan Minnesota Mississippi Missouri Montana Nebraska Nevada New-Hampshire New-Jersey New-Mexico New-York North-Carolina North-Dakota Ohio Oklahoma Oregon Pennsylvania Rhode-Island South-Carolina South-Dakota Tennessee Texas Utah Vermont Virginia Washington West-Virginia Wisconsin Wyoming"
      .split(" ")
      .map((s) => s.replace("-", " "));
  const goesWith = (code: string, city: string, region: string) => {
    const withNothingLeftOver = `${code}|`;
    return split(`${city}, ${region}`).includes(withNothingLeftOver);
  };
  for (const { code, city, country } of ours) {
    assert.ok(goesWith(code, city, country), `"${city}, ${country}" gives ${split(`${city}, ${country}`).join(", ")}`);
    if (country === "United States") assert.ok(states.some((s) => goesWith(code, city, s)), `${code} needs its state in STATES`);
  }
});

test("the box lists the places typed before the airport, all that fit equally well, and leaves the rest to its page", () => {
  check({
    "I am at JFK terminal 4": "JFK @4",
    "JFK, not through security yet, T4": ["JFK landside:4", "JFK"],
    "B22 at JFK, by security": ["JFK B22", "JFK"],
    "paris 2E": ["CDG @2EK", "CDG @2EL", "CDG @2EM", "CDG"],
    "paris terminal 2": ["CDG @2A", "CDG @2C", "CDG @2B", "CDG @2D", "CDG @2F", "CDG @2EK", "CDG @2EL", "CDG @2EM", "CDG @2G", "CDG"],
    "heathrow t5a": ["LHR @5", "LHR"],
    "ewr c1": ["EWR @C1", "EWR"],
    "sydney 1": ["SYD @1B", "SYD @1C", "SYD 1", "SYD"],
    "layover in Denver": ["DEN"],
    "connecting at JFK T4": "JFK @4",
    "JFK foo": ["JFK ?foo"],
    "denver xyz": ["DEN ?xyz"],
    "terminal 4": [],
    "": [],
  });
  const [top] = searchResults("jfk capital one lounge", ours, terminals);
  assert.match(top.place?.title ?? "", /Capital One/);
});

test("the box lists only what fits, not the other places the airport's page offers when it isn't sure", () => {
  check({ "seattle north": ["SEA @N", "SEA"], "JFK main terminal": ["JFK @4", "JFK"] });
});

test("of places that fit less well, one airport gets five in all and each of several three", () => {
  check({
    "jfk 4": ["JFK @4", "JFK @4A", "JFK @4B", "JFK @1:4", "JFK @8:4", "JFK"],
    "new york 4": ["JFK @4", "JFK @4A", "JFK @4B", "JFK", "LGA"],
  });
});

test("every airport is found by its code, its city and its own name, with a terminal too", () => {
  for (const a of ours) {
    for (const text of [a.code, a.code.toLowerCase(), a.city, `${a.city} airport`, `I'm at ${a.code}`]) {
      const rows = searchResults(text, ours, terminals);
      assert.ok(rows.some((r) => r.airport.code === a.code && !r.place), `"${text}" lists ${rows.map((r) => r.airport.code).join(", ") || "nothing"}`);
    }
    const [zone] = airportNav[a.code].zones;
    const [top] = searchResults(`${a.code} ${zone.name}`, ours, terminals);
    assert.equal(`${top?.airport.code} ${top?.place?.zone}`, `${a.code} ${zone.id}`, `"${a.code} ${zone.name}"`);
  }
});
