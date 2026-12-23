import type { Airport } from "@/shared/data/types";
import { METRO_AIRPORTS } from "./airports";
import type * as AirportPlaces from "./airport-places";
import type { PlaceMatch } from "./place-search";
import { clean, isSmall, isType, respell } from "./place-words";

/**
 * One box for the airport and where you are in it: "JFK T4", "terminal 4 jfk", "denver gate b32", "New York T4".
 * This finds the airport in what was typed and hands back the rest, for place-search.ts to read. It needs only the list
 * of airports, so pages with the search box don't load every terminal: airport-places.ts brings those when it's used.
 */

export interface AirportQuery {
  airport: Airport;
  /** What's left once the airport is taken out: "t4", "gate b32", or nothing. */
  rest: string;
  /**
   * The word next to the airport's name, when that name is only a word many places share ("san", "fort") or the start of
   * one. When it means nothing at the airport, they typed another city: "san t2" is San Diego, "san antonio" isn't.
   */
  beside?: string;
}

const list = (words: string) => new Set(words.split(" "));
/** Words in airports' names that don't say which airport it is. */
const COMMON = list("international airport regional metropolitan county city north south east west northern southern central united states");
/** Words in the names of many places, so one of them alone doesn't say which airport it is either. */
const SHARED = list("san las los la del fort port saint new ny salt lake john paul george charles jackson wayne smith marshall douglas stevens kentucky");
/** Before one of these, "international" is the terminal's: "Boston international departures". */
const PLACE_WORDS = list("departures arrivals hall check checkin security");

/** What people call an airport besides its names in our list. */
const NICKNAMES: Record<string, string> = { LAX: "la", SFO: "sf", PHL: "philly", SEA: "seatac", MEX: "cdmx", BOM: "bombay" };
/** Names people write another way than we do, and a terminal whose name says which airport it's at. */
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

/** What people write after a city: its state or province, by the airports in it. */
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
/** Its country, as people write it besides the name in our list. */
const COUNTRIES: Record<string, string> = {
  "United States": "usa, us",
  "United Kingdom": "uk, england",
  "United Arab Emirates": "uae",
  Netherlands: "holland",
  // What's left of its name once the city is read.
  "Hong Kong SAR": "sar, china",
};

/** A state or country before one of these is an airline: "Anchorage Alaska Lounge", "Tokyo Japan Airlines". */
const AFTER_AIRLINE = list("lounge airlines airways air");
/** What may follow an airport's name: its state, then its country. */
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
  /** Its code and its nickname. */
  codes: Set<string>;
  city: string[];
  /** The words of its city and its own name. */
  words: Set<string>;
  /** What it's searched by together with the airports nearby ("nyc", "bay area"), and its place among them. */
  areas: { words: string[]; place: number }[];
  /** What may follow its name: its state, then its country. */
  regions: string[][];
}
/** The areas people search for several airports at once, with a short form of their own. */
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

/** Which of the words name an airport. */
interface Hit {
  airport: Airport;
  used: number[];
  score: number;
  /** The busiest of a metro area's airports is 0. */
  place: number;
  /** Its code or its whole city was typed, so it counts next to an airport that more words name. */
  isSure: boolean;
  beside?: string;
}

/** The longest run of words that name this airport: its code, or words of its city's or its own name. */
function runFor(tokens: readonly string[], { codes, words }: Names): number[] {
  const isStart = (t: string) => t.length >= 4 && [...words].some((w) => w.startsWith(t));
  // "Boston international" is the airport, but "Boston international terminal" and "international Boston" a terminal there.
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
    // "York" or "Kennedy" says which; "new" alone doesn't, but "new york" and "salt lake" do.
    if ((tells || whole >= 2) && run.length > best.length) best = run;
  }
  return best;
}

/** The words that name this airport, or null when none do. `cities`: every city listed. */
function hitFor(tokens: readonly string[], airport: Airport, cities: ReadonlySet<string>): Hit | null {
  const names = namesOf(airport);
  const used = new Set(runFor(tokens, names));
  let place = 0;
  for (const area of names.areas) {
    const at = tokens.findIndex((_, i) => area.words.every((w, j) => tokens[i + j] === w));
    // "NYC" gives Newark too, but "New York" is a city of its own: there it only counts next to "Newark".
    if (at < 0 || (!used.size && cities.has(area.words.join(" ")))) continue;
    area.words.forEach((_, j) => used.add(at + j));
    place = area.place;
  }
  if (!used.size) return null;
  // "Austin, TX", "Paris, France".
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
    // A code settles it: "LAX Tom Bradley International" isn't Hartford's Bradley International.
    score: telling.length + (hasCode ? 10 : 0),
    isSure: hasCode || names.city.every((w) => COMMON.has(w) || typed.includes(w)),
    beside: isLoose ? (tokens.slice(last + 1).find((t) => !isSmall(t)) ?? tokens.slice(0, first).findLast((t) => !isSmall(t))) : undefined,
  };
}

/** The words as they were meant, for a search that finds nothing as typed: "newyork" is New York, "pheonix" Phoenix. */
function corrected(tokens: readonly string[], airports: readonly Airport[]): string[] {
  const names = airports.map(namesOf);
  const known = new Set(names.flatMap((n) => [...n.words]).filter((w) => w.length >= 5 && !COMMON.has(w)));
  return tokens.flatMap((t) => {
    const city = names.find((n) => n.city.length > 1 && n.city.join("") === t)?.city;
    if (city) return city;
    return t.length < 5 || COMMON.has(t) || isSmall(t) || isType(t) ? t : (respell(t, known, 5) ?? t);
  });
}

/** The airports the words name: those more of them name than any other, and any other named in full beside those. */
function hitsFor(tokens: readonly string[], airports: readonly Airport[]): Hit[] {
  const cities = new Set(airports.map((a) => namesOf(a).city.join(" ")));
  const hits = airports.flatMap((a) => hitFor(tokens, a, cities) ?? []);
  const most = Math.max(...hits.map((h) => h.score));
  const best = hits.filter((h) => h.score === most).sort((a, b) => Math.min(...a.used) - Math.min(...b.used) || a.place - b.place);
  const taken = new Set(best.flatMap((h) => h.used));
  // "Denver to Salt Lake City" names two, though more words name the second.
  return [...best, ...hits.filter((h) => h.score < most && h.isSure && !h.used.some((i) => taken.has(i)))];
}

/** The airports what was typed could name, best first, each with the words left over. */
export function splitAirportQuery(text: string, airports: readonly Airport[]): AirportQuery[] {
  let tokens = wordsOf(text);
  let hits = hitsFor(tokens, airports);
  // As typed, "san fransisco" could only be San Diego's code, so then a better spelling counts.
  if (!hits.some((h) => !h.beside)) {
    const respelled = corrected(tokens, airports);
    const better = hitsFor(respelled, airports);
    if (better.some((h) => !h.beside)) [tokens, hits] = [respelled, better];
  }
  const used = new Set(hits.flatMap((h) => h.used));
  const rest = tokens.filter((_, i) => !used.has(i));
  return hits.map(({ airport, beside }) => ({ airport, rest: rest.every(isSmall) ? "" : rest.join(" "), ...(beside && { beside }) }));
}

/** Airports whose code, name, city, state or country has what was typed in it: the exact code first, then the starts of names. */
export function airportsMatching(text: string, airports: readonly Airport[]): Airport[] {
  const typed = [...new Set([clean(text), wordsOf(text).join(" ")])].filter(Boolean);
  const rank = (a: Airport, q: string): number => {
    const { codes, city, regions } = namesOf(a);
    const names = clean(`${a.city} ${a.name}`);
    if (codes.has(q)) return 0;
    if (` ${a.code.toLowerCase()} ${city.join(" ")}`.includes(` ${q}`)) return 1;
    if (` ${[...codes, names, ...regions.flat()].join(" ")}`.includes(` ${q}`)) return 2;
    // "Port" is in every "airport", and two letters are in many names, which says nothing.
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
  /** The place at it that was typed, or null for the airport itself. */
  place: PlaceMatch | null;
  /** For `?from=`: the place, or the words nothing there is called, so the airport's page can ask. */
  from: string;
}

/** What the search box lists: the places typed, best first, then the airports. `terminals`: airport-places.ts, once loaded. */
export function searchResults(text: string, airports: readonly Airport[], terminals: typeof AirportPlaces | null): AirportResult[] {
  const split = splitAirportQuery(text, airports)
    .filter(({ airport, beside }) => !beside || !terminals || terminals.isPlaceWord(airport.code, beside))
    // Here the airport itself is what to choose when none of the places that fit is the one they mean.
    .map((s) => ({ ...s, places: ((s.rest && terminals?.placesAt(s.airport.code, s.rest)) || []).filter((p) => !p.isOther) }))
    // "New York terminal B" is at LaGuardia before it's at JFK.
    .sort((a, b) => (b.places[0]?.score ?? 0) - (a.places[0]?.score ?? 0));
  // A few for each, but every one that fits as well as the first: Paris has nine halls in Terminal 2.
  const few = split.length > 1 ? 3 : 5;
  const places = split.flatMap(({ airport, places }) =>
    places.filter((p, i) => i < few || p.score === places[0].score).map((place) => ({ airport, place, from: place.value })),
  );
  const whole = airportsMatching(text, airports);
  const named = split.filter(({ airport }) => !whole.includes(airport));
  const rows = [...whole.map((airport) => ({ airport, rest: "" })), ...named].map(({ airport, rest }) => ({ airport, place: null, from: places.length ? "" : rest }));
  return [...places, ...rows.slice(0, places.length ? 3 : 8)];
}
