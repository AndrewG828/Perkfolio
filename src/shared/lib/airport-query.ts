import type { Airport } from "@/shared/data/types";
import { METRO_AIRPORTS } from "./airports";
import type * as AirportPlaces from "./airport-places";
import type { PlaceMatch } from "./place-search";
import { clean, isFiller, isTypeWord, respell, wordSet } from "./place-words";

export interface AirportQuery {
  airport: Airport;
  rest: string;
  mustBelong?: string;
}

const COMMON_IN_AIRPORT_NAMES = wordSet("international airport regional metropolitan county city north south east west northern southern central united states");
const SHARED_BY_MANY_PLACES = wordSet("san las los la del fort port saint new ny salt lake john paul george charles jackson wayne smith marshall douglas stevens kentucky");
const PARTS_OF_A_TERMINAL = wordSet("departures arrivals hall check checkin security");

const NICKNAMES: Record<string, string> = { LAX: "la", SFO: "sf", PHL: "philly", SEA: "seatac", MEX: "cdmx", BOM: "bombay" };
const READ_AS: [typed: string, ours: string][] = [
  ["st", "saint"],
  ["ft", "fort"],
  ["intl", "international"],
  ["la guardia", "laguardia"],
  ["la gaurdia", "laguardia"],
  ["o hare", "ohare"],
  ["sea tac", "seatac"],
  ["tbit", "lax tbit"],
  ["tom bradley", "lax tom bradley"],
];

const STATES: Record<string, string> = {
  "alaska, ak": "ANC",
  "arizona, az": "PHX",
  "california, ca": "LAX SAN SFO SJC SMF",
  "colorado, co": "DEN",
  "connecticut, ct": "BDL",
  "florida, fl": "MCO MIA",
  "georgia, ga": "ATL",
  "hawaii, hi": "HNL",
  "illinois, il": "ORD",
  "kentucky, ky, ohio, oh": "CVG",
  "maryland, md": "BWI",
  "massachusetts, ma": "BOS",
  "michigan, mi": "DTW",
  "minnesota, mn": "MSP",
  "nevada, nv": "LAS",
  "new jersey, nj": "EWR",
  "new york, ny": "JFK LGA",
  "north carolina, nc": "CLT",
  "ontario": "YYZ",
  "oregon, or": "PDX",
  "pennsylvania, pa": "PHL",
  "texas, tx": "AUS DFW IAH",
  "utah, ut": "SLC",
  "virginia, va": "DCA IAD",
  "washington, wa": "SEA",
};
const OTHER_COUNTRY_NAMES: Record<string, string> = {
  "United States": "usa, us",
  "United Kingdom": "uk, england",
  "United Arab Emirates": "uae",
  Netherlands: "holland",
  "Hong Kong SAR": "sar, china",
};

const FOLLOWS_AIRLINE_NAME = wordSet("lounge airlines airways air");
const regionsOf = (a: Airport): string[] => [
  ...Object.entries(STATES).flatMap(([names, codes]) => (codes.includes(a.code) ? names.split(", ") : [])),
  a.country,
  ...(OTHER_COUNTRY_NAMES[a.country]?.split(", ") ?? []),
];

const wordsOf = (text: string): string[] =>
  READ_AS.reduce((s, [typed, ours]) => s.replaceAll(` ${typed} `, ` ${ours} `), ` ${clean(text)} `)
    .split(" ")
    .filter(Boolean);

interface AirportNames {
  codeAndNickname: Set<string>;
  cityWords: string[];
  nameWords: Set<string>;
  areas: { words: string[]; rank: number }[];
  regions: string[][];
}
const AREAS = { ...METRO_AIRPORTS, ny: METRO_AIRPORTS.nyc };
const cache = new WeakMap<Airport, AirportNames>();
function namesOf(a: Airport): AirportNames {
  let n = cache.get(a);
  if (!n) {
    n = {
      codeAndNickname: new Set([a.code.toLowerCase(), NICKNAMES[a.code]].filter(Boolean)),
      cityWords: wordsOf(a.city),
      nameWords: new Set(wordsOf(`${a.city} ${a.name}`)),
      areas: Object.entries(AREAS).flatMap(([area, codes]) => (codes.includes(a.code) ? { words: area.split(" "), rank: codes.indexOf(a.code) } : [])),
      regions: regionsOf(a).map((r) => clean(r).split(" ")),
    };
    cache.set(a, n);
  }
  return n;
}

interface Hit {
  airport: Airport;
  used: number[];
  score: number;
  rankInArea: number;
  isNamedInFull: boolean;
  mustBelong?: string;
}

function longestRunNaming({ codeAndNickname, nameWords }: AirportNames, tokens: readonly string[]): number[] {
  const startsNameWord = (t: string) => t.length >= 4 && [...nameWords].some((w) => w.startsWith(t));
  const isAirportOrInternational = (i: number, from: number) => {
    const next = tokens[i + 1] ?? "";
    const isInternationalTerminal = isTypeWord(next) || PARTS_OF_A_TERMINAL.has(next);
    return tokens[i] === "airport" || (tokens[i] === "international" && i > from && !isInternationalTerminal);
  };
  let best: number[] = [];
  for (let from = 0; from < tokens.length; from++) {
    const run: number[] = [];
    let [wholeWords, hasTellingWord] = [0, false];
    for (let i = from; i < tokens.length; i++) {
      const t = tokens[i];
      const isInName = t !== "international" && (nameWords.has(t) || startsNameWord(t));
      if (!codeAndNickname.has(t) && !isInName && !isAirportOrInternational(i, from)) break;
      run.push(i);
      if (COMMON_IN_AIRPORT_NAMES.has(t)) continue;
      if (nameWords.has(t)) wholeWords++;
      if (codeAndNickname.has(t) || t.length >= 4) hasTellingWord = true;
    }
    const saysWhichAirport = hasTellingWord || wholeWords >= 2;
    if (saysWhichAirport && run.length > best.length) best = run;
  }
  return best;
}

const CODE_BEATS_ANY_WORDS = 10;

function hitFor(tokens: readonly string[], airport: Airport, cities: ReadonlySet<string>): Hit | null {
  const names = namesOf(airport);
  const used = new Set(longestRunNaming(names, tokens));
  let rankInArea = 0;
  for (const area of names.areas) {
    const at = tokens.findIndex((_, i) => area.words.every((w, j) => tokens[i + j] === w));
    const isOnlyAnotherCity = !used.size && cities.has(area.words.join(" "));
    if (at < 0 || isOnlyAnotherCity) continue;
    area.words.forEach((_, j) => used.add(at + j));
    rankInArea = area.rank;
  }
  if (!used.size) return null;
  for (const region of names.regions) {
    const next = Math.max(...used) + 1;
    const isNext = region.every((w, j) => tokens[next + j] === w);
    const isAirline = FOLLOWS_AIRLINE_NAME.has(tokens[next + region.length]);
    if (isNext && !isAirline) region.forEach((_, j) => used.add(next + j));
  }

  const typed = [...used].map((i) => tokens[i]);
  const telling = typed.filter((t) => !COMMON_IN_AIRPORT_NAMES.has(t));
  const hasCode = typed.some((t) => names.codeAndNickname.has(t) && !SHARED_BY_MANY_PLACES.has(t));
  const isWholeWord = names.nameWords.has(telling[0]) || names.areas.some(({ words }) => words[0] === telling[0]);
  const mayBeAnotherCity = telling.length === 1 && !hasCode && (SHARED_BY_MANY_PLACES.has(telling[0]) || !isWholeWord);
  const [first, last] = [Math.min(...used), Math.max(...used)];
  const wordBeside = tokens.slice(last + 1).find((t) => !isFiller(t)) ?? tokens.slice(0, first).findLast((t) => !isFiller(t));
  return {
    airport,
    used: [...used],
    rankInArea,
    score: telling.length + (hasCode ? CODE_BEATS_ANY_WORDS : 0),
    isNamedInFull: hasCode || names.cityWords.every((w) => COMMON_IN_AIRPORT_NAMES.has(w) || typed.includes(w)),
    mustBelong: mayBeAnotherCity ? wordBeside : undefined,
  };
}

const MIN_RESPELLED_LENGTH = 5;

function respelled(tokens: readonly string[], airports: readonly Airport[]): string[] {
  const names = airports.map(namesOf);
  const known = new Set(names.flatMap((n) => [...n.nameWords]).filter((w) => !COMMON_IN_AIRPORT_NAMES.has(w)));
  return tokens.flatMap((t) => {
    const cityWithoutSpaces = names.find((n) => n.cityWords.length > 1 && n.cityWords.join("") === t);
    if (cityWithoutSpaces) return cityWithoutSpaces.cityWords;
    const isLeftAlone = t.length < MIN_RESPELLED_LENGTH || COMMON_IN_AIRPORT_NAMES.has(t) || isFiller(t) || isTypeWord(t);
    return isLeftAlone ? t : (respell(t, known, MIN_RESPELLED_LENGTH) ?? t);
  });
}

function hitsFor(tokens: readonly string[], airports: readonly Airport[]): Hit[] {
  const cities = new Set(airports.map((a) => namesOf(a).cityWords.join(" ")));
  const hits = airports.flatMap((a) => hitFor(tokens, a, cities) ?? []);
  const topScore = Math.max(...hits.map((h) => h.score));
  const isDestination = (h: Hit) => Number(/^(?:to|for)$/.test(tokens[Math.min(...h.used) - 1] ?? ""));
  const best = hits.filter((h) => h.score === topScore).sort((a, b) => Math.min(...a.used) - Math.min(...b.used) || a.rankInArea - b.rankInArea);
  const taken = new Set(best.flatMap((h) => h.used));
  const othersNamedInFull = hits.filter((h) => h.score < topScore && h.isNamedInFull && !h.used.some((i) => taken.has(i)));
  return [...best, ...othersNamedInFull].sort((a, b) => isDestination(a) - isDestination(b));
}

export function splitAirportQuery(text: string, airports: readonly Airport[]): AirportQuery[] {
  let tokens = wordsOf(text);
  let hits = hitsFor(tokens, airports);
  const isCertain = (h: Hit) => !h.mustBelong;
  if (!hits.some(isCertain)) {
    const betterTokens = respelled(tokens, airports);
    const betterHits = hitsFor(betterTokens, airports);
    if (betterHits.some(isCertain)) [tokens, hits] = [betterTokens, betterHits];
  }
  const used = new Set(hits.flatMap((h) => h.used));
  const rest = tokens.filter((_, i) => !used.has(i));
  return hits.map(({ airport, mustBelong }) => ({ airport, rest: rest.every(isFiller) ? "" : rest.join(" "), ...(mustBelong && { mustBelong }) }));
}

const NO_MATCH = Infinity;

export function airportsMatching(text: string, airports: readonly Airport[]): Airport[] {
  const typed = [...new Set([clean(text), wordsOf(text).join(" ")])].filter(Boolean);
  const rank = (a: Airport, q: string): number => {
    const { codeAndNickname, cityWords, regions } = namesOf(a);
    const names = clean(`${a.city} ${a.name}`);
    const startsWordIn = (words: string[]) => ` ${words.join(" ")}`.includes(` ${q}`);
    if (codeAndNickname.has(q)) return 0;
    if (startsWordIn([a.code.toLowerCase(), ...cityWords])) return 1;
    if (startsWordIn([...codeAndNickname, names, ...regions.flat()])) return 2;
    const isInsideAWord = q.length > 2 && names.replaceAll("airport", "").includes(q);
    return isInsideAWord ? 3 : NO_MATCH;
  };
  return airports
    .map((a) => ({ a, at: Math.min(NO_MATCH, ...typed.map((q) => rank(a, q))) }))
    .filter(({ at }) => at !== NO_MATCH)
    .sort((x, y) => x.at - y.at)
    .map(({ a }) => a);
}

export interface AirportResult {
  airport: Airport;
  place: PlaceMatch | null;
  from: string;
}

export function searchResults(text: string, airports: readonly Airport[], terminals: typeof AirportPlaces | null): AirportResult[] {
  const split = splitAirportQuery(text, airports)
    .filter(({ airport, mustBelong }) => !mustBelong || !terminals || terminals.belongsAt(airport.code, mustBelong))
    .map((s) => ({ ...s, places: ((s.rest && terminals?.placesAt(s.airport.code, s.rest)) || []).filter((p) => !p.isOther) }))
    .sort((a, b) => (b.places[0]?.score ?? 0) - (a.places[0]?.score ?? 0));
  const placesPerAirport = split.length > 1 ? 3 : 5;
  const placeRows = split.flatMap(({ airport, places }) =>
    places.filter((p, i) => i < placesPerAirport || p.score === places[0].score).map((place) => ({ airport, place, from: place.value })),
  );
  const matching = airportsMatching(text, airports);
  const named = split.filter(({ airport }) => !matching.includes(airport));
  const airportRows = [...matching.map((airport) => ({ airport, rest: "" })), ...named].map(({ airport, rest }) => ({
    airport,
    place: null,
    from: placeRows.length ? "" : rest,
  }));
  return [...placeRows, ...airportRows.slice(0, placeRows.length ? 3 : 8)];
}
