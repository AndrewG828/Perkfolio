import type { Airport } from "@/shared/data/types";
import { METRO_AIRPORTS } from "./airports";
import type * as AirportPlaces from "./airport-places";
import type { PlaceMatch } from "./place-search";
import { clean, isFiller, isTypeWord, respell, wordSet } from "./place-words";

type Leg = "here" | "came from" | "going to";

export interface AirportQuery {
  airport: Airport;
  leg: Leg;
  rest: string;
  mustBelong?: string;
}

const COMMON_IN_AIRPORT_NAMES = wordSet("international airport regional metropolitan county city north south east west northern southern central united states");
const SHARED_BY_MANY_PLACES = wordSet(
  "san las los la del fort port saint new ny salt lake john paul george charles jackson wayne smith marshall douglas stevens kentucky " +
    "bradley bush daniel diego francisco harry jose ronald worth capital harbor intercontinental liberty national",
);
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

interface Mention {
  airport: Airport;
  words: number[];
  allWords: number[];
  score: number;
  rankInArea: number;
  isNamed: boolean;
  mustBelong?: string;
}

interface Hit extends Mention {
  leg: Leg;
}

const isCertain = (m: Mention) => !m.mustBelong;

function runsNaming({ codeAndNickname, nameWords }: AirportNames, tokens: readonly string[]): number[][] {
  const startsNameWord = (t: string) => t.length >= 4 && [...nameWords].some((w) => w.startsWith(t));
  const isAirportOrInternational = (i: number, from: number) => {
    const next = tokens[i + 1] ?? "";
    const isInternationalTerminal = isTypeWord(next) || PARTS_OF_A_TERMINAL.has(next);
    return tokens[i] === "airport" || (tokens[i] === "international" && i > from && !isInternationalTerminal);
  };
  const runs: number[][] = [];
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
    if (!saysWhichAirport) continue;
    runs.push(run);
    from += run.length;
  }
  return runs;
}

const LEGS: readonly Leg[] = ["here", "came from", "going to"];
const ARRIVING_FROM = /\b(?:(?:arriv\w+|land\w+|came|coming|flew|connecti\w+) (?:.* )?|in )from$/;
const AT = /\b(?:at|in|now|here|landed|arrived)$/;
const STILL_TO_COME = /\b(?:arriv(?:es|ing)|land(?:s|ing)|connecti(?:ng|on)|layover|stopover|stop(?:ping)?) (?:at|in)$/;

const leadsAway = (words: readonly string[], i: number) => /^(?:to|for|then)$/.test(words[i]) && !/^(?:close|next|near)/.test(words[i - 1] ?? "");

function legsOf(mentions: readonly Mention[], tokens: readonly string[]): Leg[] {
  const before = mentions.map((m) => tokens.slice(0, m.words[0]).join(" "));
  const isAtAnAirport = mentions.some((m, i) => m.isNamed && isCertain(m) && AT.test(before[i]) && !STILL_TO_COME.test(before[i]));
  return mentions.map((m, i) => {
    if (leadsAway(tokens, m.words[0] - 1)) return "going to";
    return ARRIVING_FROM.test(before[i]) || (isAtAnAirport && /\bfrom$/.test(before[i])) ? "came from" : "here";
  });
}

function firstTellingWord(words: readonly string[], airportWords: ReadonlySet<string>): string | undefined {
  const end = words.findIndex((w, i) => /^(?:to|for|from)$/.test(w) || (i > 0 && airportWords.has(w)));
  return words.slice(0, end < 0 ? undefined : end).find((w) => !isFiller(w));
}

const CODE_BEATS_ANY_WORDS = 10;

interface AllNames {
  cities: ReadonlySet<string>;
  airportWords: ReadonlySet<string>;
}

function allNamesOf(airports: readonly Airport[]): AllNames {
  const names = airports.map(namesOf);
  const words = names.flatMap((n) => [...n.codeAndNickname, ...n.nameWords]);
  return {
    cities: new Set(names.map((n) => n.cityWords.join(" "))),
    airportWords: new Set(words.filter((w) => !COMMON_IN_AIRPORT_NAMES.has(w) && !SHARED_BY_MANY_PLACES.has(w))),
  };
}

function mentionsOf(airport: Airport, tokens: readonly string[], { cities, airportWords }: AllNames): Mention[] {
  const names = namesOf(airport);
  const runs = runsNaming(names, tokens);
  const isNaming = new Set(runs.flat());
  const rankAt = new Map<number, number>();
  for (const { words, rank } of names.areas) {
    const isOnlyAnotherCity = !runs.length && cities.has(words.join(" "));
    if (isOnlyAnotherCity) continue;
    for (const start of tokens.keys()) {
      if (!words.every((w, j) => tokens[start + j] === w)) continue;
      for (const j of words.keys()) {
        isNaming.add(start + j);
        rankAt.set(start + j, rank);
      }
    }
  }

  const starts = [...isNaming].filter((i) => !isNaming.has(i - 1)).sort((a, b) => a - b);
  return starts.map((first) => {
    const words = [first];
    while (isNaming.has(first + words.length)) words.push(first + words.length);
    const rankInArea = words.reduce<number | undefined>((rank, i) => rankAt.get(i) ?? rank, undefined);
    for (const region of names.regions) {
      const next = first + words.length;
      const isNext = region.every((w, j) => tokens[next + j] === w);
      const isAirline = FOLLOWS_AIRLINE_NAME.has(tokens[next + region.length]);
      if (isNext && !isAirline) region.forEach((_, j) => words.push(next + j));
    }

    const typed = words.map((i) => tokens[i]);
    const telling = typed.filter((t) => !COMMON_IN_AIRPORT_NAMES.has(t));
    const hasCode = typed.some((t) => names.codeAndNickname.has(t) && !SHARED_BY_MANY_PLACES.has(t));
    const hasOwnWord = typed.some((t) => names.nameWords.has(t) && airportWords.has(t));
    const hasWholeCity = names.cityWords.every((w) => COMMON_IN_AIRPORT_NAMES.has(w) || typed.includes(w));
    const isWholeWord = names.nameWords.has(telling[0]) || names.areas.some((area) => area.words[0] === telling[0]);
    const mayBeAnotherCity = telling.length === 1 && !hasCode && (SHARED_BY_MANY_PLACES.has(telling[0]) || !isWholeWord);
    const wordAfter = firstTellingWord(tokens.slice(first + words.length), airportWords);
    const wordBeside = wordAfter ?? firstTellingWord(tokens.slice(0, first).reverse(), airportWords);
    return {
      airport,
      words,
      allWords: words,
      rankInArea: rankInArea ?? 0,
      score: telling.length + (hasCode ? CODE_BEATS_ANY_WORDS : 0),
      isNamed: hasCode || hasOwnWord || hasWholeCity || rankInArea !== undefined || (isWholeWord && !wordBeside),
      mustBelong: mayBeAnotherCity ? wordBeside : undefined,
    };
  });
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

function notPartOfAnother<T extends Mention>(mentions: readonly T[]): T[] {
  const isPartOf = (m: T, other: T) => other.airport !== m.airport && other.score > m.score && other.allWords.some((i) => m.allWords.includes(i));
  return mentions.filter((m) => !mentions.some((other) => isPartOf(m, other)));
}

function strongestPerLeg(mentions: readonly Mention[], tokens: readonly string[]): Hit[] {
  const legs = legsOf(mentions, tokens);
  const hits = new Map<string, Hit>();
  mentions.forEach((mention, i) => {
    const key = `${mention.airport.code} ${legs[i]}`;
    const other = hits.get(key);
    const strongest = other && other.score >= mention.score ? other : mention;
    hits.set(key, { ...strongest, leg: legs[i], allWords: [...(other?.allWords ?? []), ...mention.words] });
  });
  return [...hits.values()];
}

function likeliest(hits: readonly Hit[]): Hit[] {
  const topScore = Math.max(...hits.map((h) => h.score));
  const best = hits.filter((h) => h.score === topScore).sort((a, b) => a.words[0] - b.words[0] || a.rankInArea - b.rankInArea);
  return [...best, ...hits.filter((h) => h.score < topScore && h.isNamed)];
}

function hitsFor(tokens: readonly string[], airports: readonly Airport[]): Hit[] {
  const names = allNamesOf(airports);
  const mentions = airports.flatMap((a) => {
    const all = mentionsOf(a, tokens, names);
    return all.some(isCertain) ? all.filter(isCertain) : all;
  });
  const hits = notPartOfAnother(strongestPerLeg(notPartOfAnother(mentions), tokens));
  const inOrder = LEGS.flatMap((leg) => likeliest(hits.filter((h) => h.leg === leg)));
  return inOrder.filter((h, i) => inOrder.findIndex((other) => other.airport === h.airport) === i);
}

export function splitAirportQuery(text: string, airports: readonly Airport[]): AirportQuery[] {
  let tokens = wordsOf(text);
  let hits = hitsFor(tokens, airports);
  if (!hits.some(isCertain)) {
    const betterTokens = respelled(tokens, airports);
    const betterHits = hitsFor(betterTokens, airports);
    if (betterHits.some(isCertain)) [tokens, hits] = [betterTokens, betterHits];
  }
  const isAtAnother = hits.some((h) => h.leg === "here" && isCertain(h));
  return hits.map((hit) => {
    const used = new Set([...hit.words, ...hits.filter((h) => h !== hit && isCertain(h)).flatMap((h) => h.allWords)]);
    const wordThatLeadsThere = hit.words[0] - 1;
    const firstOfItsOwn = isAtAnother && hit.leg === "going to" ? wordThatLeadsThere : 0;
    const rest = tokens.filter((_, i) => i >= firstOfItsOwn && !used.has(i));
    const { airport, leg, mustBelong } = hit;
    return { airport, leg, rest: rest.every(isFiller) ? "" : rest.join(" "), ...(mustBelong && { mustBelong }) };
  });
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

function saysWhereYouAre(words: readonly string[]): boolean {
  let isDestination = false;
  for (const [i, word] of words.entries()) {
    const isArticle = word === "a" && i < words.length - 1;
    if (leadsAway(words, i)) isDestination = true;
    else if (isFiller(word) || isArticle) isDestination &&= word === "the";
    else if (!isDestination || isTypeWord(word) || /\d/.test(word)) return true;
  }
  return false;
}

export function searchResults(text: string, airports: readonly Airport[], terminals: typeof AirportPlaces | null): AirportResult[] {
  const split = splitAirportQuery(text, airports)
    .filter(({ airport, mustBelong }) => !mustBelong || !terminals || terminals.belongsAt(airport.code, mustBelong))
    .map((s) => ({ ...s, places: ((s.rest && terminals?.placesAt(s.airport.code, s.rest)) || []).filter((p) => !p.isOther) }))
    .sort((a, b) => LEGS.indexOf(a.leg) - LEGS.indexOf(b.leg) || (b.places[0]?.score ?? 0) - (a.places[0]?.score ?? 0));
  const placesPerAirport = split.length > 1 ? 3 : 5;
  const placeRows = split.flatMap(({ airport, places }) =>
    places.filter((p, i) => i < placesPerAirport || p.score === places[0].score).map((place) => ({ airport, place, from: place.value })),
  );
  const matching = airportsMatching(text, airports);
  const named = split.filter(({ airport }) => !matching.includes(airport));
  const wordsToAskAbout = (query: AirportQuery) => (placeRows.length || (terminals && !saysWhereYouAre(query.rest.split(" "))) ? "" : query.rest);
  const airportRows = [
    ...matching.map((airport) => ({ airport, place: null, from: "" })),
    ...named.map((query) => ({ airport: query.airport, place: null, from: wordsToAskAbout(query) })),
  ];
  return [...placeRows, ...airportRows.slice(0, placeRows.length ? 3 : 8)];
}
