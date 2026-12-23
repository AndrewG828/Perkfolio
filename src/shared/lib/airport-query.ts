import type { Airport } from "@/shared/data/types";
import { METRO_AIRPORTS } from "./airports";
import type * as AirportPlaces from "./airport-places";
import type { PlaceMatch } from "./place-search";
import { clean, isSmall, isType, respell } from "./place-words";

export interface AirportQuery {
  airport: Airport;
  rest: string;
  beside?: string;
}

const list = (words: string) => new Set(words.split(" "));
const COMMON = list("international airport regional metropolitan county city north south east west northern southern central united states");
const SHARED = list("san las los la del fort port saint new ny salt lake john paul george charles jackson wayne smith marshall douglas stevens kentucky");
const PLACE_WORDS = list("departures arrivals hall check checkin security");

const NICKNAMES: Record<string, string> = { LAX: "la", SFO: "sf", PHL: "philly", SEA: "seatac", MEX: "cdmx", BOM: "bombay" };
const WRITTEN: [string, string][] = [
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
const COUNTRIES: Record<string, string> = {
  "United States": "usa, us",
  "United Kingdom": "uk, england",
  "United Arab Emirates": "uae",
  Netherlands: "holland",
  "Hong Kong SAR": "sar, china",
};

const AFTER_AIRLINE = list("lounge airlines airways air");
const regionsOf = (a: Airport): string[] => [
  ...Object.entries(STATES).flatMap(([names, codes]) => (codes.includes(a.code) ? names.split(", ") : [])),
  a.country,
  ...(COUNTRIES[a.country]?.split(", ") ?? []),
];

const wordsOf = (text: string): string[] =>
  WRITTEN.reduce((s, [theirs, ours]) => s.replaceAll(` ${theirs} `, ` ${ours} `), ` ${clean(text)} `)
    .split(" ")
    .filter(Boolean);

interface Names {
  codes: Set<string>;
  city: string[];
  words: Set<string>;
  areas: { words: string[]; place: number }[];
  regions: string[][];
}
const AREAS = { ...METRO_AIRPORTS, ny: METRO_AIRPORTS.nyc };
const cache = new WeakMap<Airport, Names>();
function namesOf(a: Airport): Names {
  let n = cache.get(a);
  if (!n) {
    n = {
      codes: new Set([a.code.toLowerCase(), NICKNAMES[a.code]].filter(Boolean)),
      city: wordsOf(a.city),
      words: new Set(wordsOf(`${a.city} ${a.name}`)),
      areas: Object.entries(AREAS).flatMap(([area, codes]) => (codes.includes(a.code) ? { words: area.split(" "), place: codes.indexOf(a.code) } : [])),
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
  place: number;
  isSure: boolean;
  beside?: string;
}

function runFor(tokens: readonly string[], { codes, words }: Names): number[] {
  const isStart = (t: string) => t.length >= 4 && [...words].some((w) => w.startsWith(t));
  const isFiller = (i: number, from: number) =>
    tokens[i] === "airport" || (tokens[i] === "international" && i > from && !isType(tokens[i + 1] ?? "") && !PLACE_WORDS.has(tokens[i + 1]));
  let best: number[] = [];
  for (let from = 0; from < tokens.length; from++) {
    const run: number[] = [];
    let [whole, tells] = [0, false];
    for (let i = from; i < tokens.length; i++) {
      const t = tokens[i];
      const isName = t !== "international" && (words.has(t) || isStart(t));
      if (!codes.has(t) && !isName && !isFiller(i, from)) break;
      run.push(i);
      if (COMMON.has(t)) continue;
      if (words.has(t)) whole++;
      if (codes.has(t) || t.length >= 4) tells = true;
    }
    if ((tells || whole >= 2) && run.length > best.length) best = run;
  }
  return best;
}

function hitFor(tokens: readonly string[], airport: Airport, cities: ReadonlySet<string>): Hit | null {
  const names = namesOf(airport);
  const used = new Set(runFor(tokens, names));
  let place = 0;
  for (const area of names.areas) {
    const at = tokens.findIndex((_, i) => area.words.every((w, j) => tokens[i + j] === w));
    if (at < 0 || (!used.size && cities.has(area.words.join(" ")))) continue;
    area.words.forEach((_, j) => used.add(at + j));
    place = area.place;
  }
  if (!used.size) return null;
  for (const region of names.regions) {
    const next = Math.max(...used) + 1;
    const isThere = region.every((w, j) => tokens[next + j] === w) && !AFTER_AIRLINE.has(tokens[next + region.length]);
    if (isThere) region.forEach((_, j) => used.add(next + j));
  }

  const typed = [...used].map((i) => tokens[i]);
  const telling = typed.filter((t) => !COMMON.has(t));
  const hasCode = typed.some((t) => names.codes.has(t) && !SHARED.has(t));
  const isLoose = telling.length === 1 && !hasCode && (SHARED.has(telling[0]) || !(names.words.has(telling[0]) || names.areas.some(({ words }) => words[0] === telling[0])));
  const [first, last] = [Math.min(...used), Math.max(...used)];
  return {
    airport,
    used: [...used],
    place,
    score: telling.length + (hasCode ? 10 : 0),
    isSure: hasCode || names.city.every((w) => COMMON.has(w) || typed.includes(w)),
    beside: isLoose ? (tokens.slice(last + 1).find((t) => !isSmall(t)) ?? tokens.slice(0, first).findLast((t) => !isSmall(t))) : undefined,
  };
}

function corrected(tokens: readonly string[], airports: readonly Airport[]): string[] {
  const names = airports.map(namesOf);
  const known = new Set(names.flatMap((n) => [...n.words]).filter((w) => w.length >= 5 && !COMMON.has(w)));
  return tokens.flatMap((t) => {
    const city = names.find((n) => n.city.length > 1 && n.city.join("") === t)?.city;
    if (city) return city;
    return t.length < 5 || COMMON.has(t) || isSmall(t) || isType(t) ? t : (respell(t, known, 5) ?? t);
  });
}

function hitsFor(tokens: readonly string[], airports: readonly Airport[]): Hit[] {
  const cities = new Set(airports.map((a) => namesOf(a).city.join(" ")));
  const hits = airports.flatMap((a) => hitFor(tokens, a, cities) ?? []);
  const most = Math.max(...hits.map((h) => h.score));
  const best = hits.filter((h) => h.score === most).sort((a, b) => Math.min(...a.used) - Math.min(...b.used) || a.place - b.place);
  const taken = new Set(best.flatMap((h) => h.used));
  return [...best, ...hits.filter((h) => h.score < most && h.isSure && !h.used.some((i) => taken.has(i)))];
}

export function splitAirportQuery(text: string, airports: readonly Airport[]): AirportQuery[] {
  let tokens = wordsOf(text);
  let hits = hitsFor(tokens, airports);
  if (!hits.some((h) => !h.beside)) {
    const respelled = corrected(tokens, airports);
    const better = hitsFor(respelled, airports);
    if (better.some((h) => !h.beside)) [tokens, hits] = [respelled, better];
  }
  const used = new Set(hits.flatMap((h) => h.used));
  const rest = tokens.filter((_, i) => !used.has(i));
  return hits.map(({ airport, beside }) => ({ airport, rest: rest.every(isSmall) ? "" : rest.join(" "), ...(beside && { beside }) }));
}

export function airportsMatching(text: string, airports: readonly Airport[]): Airport[] {
  const typed = [...new Set([clean(text), wordsOf(text).join(" ")])].filter(Boolean);
  const rank = (a: Airport, q: string): number => {
    const { codes, city, regions } = namesOf(a);
    const names = clean(`${a.city} ${a.name}`);
    if (codes.has(q)) return 0;
    if (` ${a.code.toLowerCase()} ${city.join(" ")}`.includes(` ${q}`)) return 1;
    if (` ${[...codes, names, ...regions.flat()].join(" ")}`.includes(` ${q}`)) return 2;
    return q.length > 2 && names.replaceAll("airport", "").includes(q) ? 3 : 4;
  };
  return airports
    .map((a) => ({ a, at: Math.min(4, ...typed.map((q) => rank(a, q))) }))
    .filter(({ at }) => at < 4)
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
    .filter(({ airport, beside }) => !beside || !terminals || terminals.isPlaceWord(airport.code, beside))
    .map((s) => ({ ...s, places: ((s.rest && terminals?.placesAt(s.airport.code, s.rest)) || []).filter((p) => !p.isOther) }))
    .sort((a, b) => (b.places[0]?.score ?? 0) - (a.places[0]?.score ?? 0));
  const few = split.length > 1 ? 3 : 5;
  const places = split.flatMap(({ airport, places }) =>
    places.filter((p, i) => i < few || p.score === places[0].score).map((place) => ({ airport, place, from: place.value })),
  );
  const whole = airportsMatching(text, airports);
  const named = split.filter(({ airport }) => !whole.includes(airport));
  const rows = [...whole.map((airport) => ({ airport, rest: "" })), ...named].map(({ airport, rest }) => ({ airport, place: null, from: places.length ? "" : rest }));
  return [...places, ...rows.slice(0, places.length ? 3 : 8)];
}
