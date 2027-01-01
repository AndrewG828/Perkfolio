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
  restForPlaces: string;
  wordsAfterName: string;
  mustBelong?: string;
}

const COMMON_IN_AIRPORT_NAMES = wordSet("international airport regional metropolitan county city north south east west northern southern central united states");
const isCommonInNames = (word: string) => COMMON_IN_AIRPORT_NAMES.has(word) || (word.length >= 4 && ["international", "airport"].some((common) => common.startsWith(word)));
const SHARED_BY_MANY_PLACES = wordSet("san las los la del fort port saint new ny salt lake john paul george charles jackson wayne smith marshall douglas stevens kentucky");
const SAYS_NO_PLACE = wordSet(
  "terminal terminals concourse concourses gate gates way stop trying change changing planes fly flew out into home about land today tomorrow tonight morning afternoon evening night overnight long short quick early late soon " +
    "again back any some all best good great nice free open can could should would do does did make made catch missed",
);
const PARTS_OF_A_TERMINAL = wordSet("departures arrivals hall check checkin security");

const NICKNAMES: Record<string, string> = { LAX: "la", SFO: "sf", DEN: "dia", LAS: "mccarran", PHL: "philly", SEA: "seatac", MEX: "cdmx benito", DEL: "igi", BOM: "bombay" };
const READ_AS: [typed: string, ours: string][] = [
  ["st", "saint"],
  ["ft", "fort"],
  ["intl", "international"],
  ["la guardia", "laguardia"],
  ["la gaurdia", "laguardia"],
  ["o hare", "ohare"],
  ["sea tac", "seatac"],
  ["san fran", "san francisco"],
  ["benito juarez", "benito"],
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
      codeAndNickname: new Set([a.code, NICKNAMES[a.code] ?? ""].join(" ").toLowerCase().trim().split(" ")),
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
  score: number;
  rankInArea: number;
  isNamed: boolean;
  isOwnName: boolean;
  mustBelong?: string;
}

interface MentionOnLeg extends Mention {
  leg: Leg;
}

interface Hit extends MentionOnLeg {
  allWords: number[];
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
      const isCardBrand = t === "capital" && tokens[i + 1] === "one";
      const isInName = t !== "international" && !isCardBrand && (nameWords.has(t) || startsNameWord(t));
      if (!codeAndNickname.has(t) && !isInName && !isAirportOrInternational(i, from)) break;
      run.push(i);
      if (isCommonInNames(t)) continue;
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

interface AllNames {
  cities: ReadonlySet<string>;
  airportsWithWord: ReadonlyMap<string, number>;
}

function allNamesOf(airports: readonly Airport[]): AllNames {
  const names = airports.map(namesOf);
  const airportsWithWord = new Map<string, number>();
  for (const { codeAndNickname, nameWords } of names)
    for (const word of new Set([...codeAndNickname, ...nameWords])) {
      const saysWhichAirport = word.length > 1 && !COMMON_IN_AIRPORT_NAMES.has(word) && !SHARED_BY_MANY_PLACES.has(word);
      if (saysWhichAirport) airportsWithWord.set(word, (airportsWithWord.get(word) ?? 0) + 1);
    }
  return { cities: new Set(names.map((n) => n.cityWords.join(" "))), airportsWithWord };
}

function firstTellingWord(words: readonly string[], { airportsWithWord }: AllNames): string | undefined {
  const end = words.findIndex((w) => /^(?:to|for|from|then|via)$/.test(w) || airportsWithWord.has(w));
  return words.slice(0, end < 0 ? undefined : end).find((w) => !isFiller(w) && !SAYS_NO_PLACE.has(w));
}

const CODE_BEATS_ANY_WORDS = 10;

function mentionsOf(airport: Airport, tokens: readonly string[], all: AllNames): Mention[] {
  const names = namesOf(airport);
  const runs = runsNaming(names, tokens);
  const isNaming = new Set(runs.flat());
  const rankAt = new Map<number, number>();
  for (const { words, rank } of names.areas) {
    const isOnlyAnotherCity = !runs.length && all.cities.has(words.join(" "));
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
    const telling = typed.filter((t) => !isCommonInNames(t));
    const isCode = telling.length === 1 && names.codeAndNickname.has(telling[0]);
    const hasCode = typed.some((t) => names.codeAndNickname.has(t) && !SHARED_BY_MANY_PLACES.has(t));
    const ownedBy = typed.filter((t) => names.nameWords.has(t)).map((t) => all.airportsWithWord.get(t) ?? Infinity);
    const hasWholeCity = names.cityWords.every((w) => COMMON_IN_AIRPORT_NAMES.has(w) || typed.includes(w));
    const isWholeWord = names.nameWords.has(telling[0]) || names.codeAndNickname.has(telling[0]) || names.areas.some((area) => area.words[0] === telling[0]);

    const next = tokens[first + words.length] ?? "";
    const isCodeThenPlace = isCode && (isTypeWord(next) || /\d|^[a-z]$/.test(next));
    const mayBeAnotherCity = telling.length === 1 && !hasCode && !isCodeThenPlace && (SHARED_BY_MANY_PLACES.has(telling[0]) || !isWholeWord);
    const wordAfter = typed.includes("airport") ? undefined : firstTellingWord(tokens.slice(first + words.length), all);
    const wordBefore = isCode ? undefined : firstTellingWord(tokens.slice(0, first).reverse(), all);
    const wordBeside = wordAfter ?? wordBefore;
    const mustBelong = mayBeAnotherCity ? wordBeside : undefined;
    const isOwnName = hasCode || (isCode && !mustBelong) || ownedBy.includes(1);
    return {
      airport,
      words,
      score: telling.length + (hasCode ? CODE_BEATS_ANY_WORDS : 0),
      rankInArea: rankInArea ?? 0,
      isNamed: isOwnName || telling.length > 1 || hasWholeCity || rankInArea !== undefined || (isWholeWord && !wordBeside),
      isOwnName,
      mustBelong,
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
    const isLeftAlone = t.length < MIN_RESPELLED_LENGTH || isCommonInNames(t) || isFiller(t) || isTypeWord(t);
    return isLeftAlone ? t : (respell(t, known, MIN_RESPELLED_LENGTH) ?? t);
  });
}

const LEGS: readonly Leg[] = ["here", "came from", "going to"];
const ARRIVED = /\b(?:(?:got|made it|flew|came|arrived|landed)(?: (?:in|over|back))*(?: from airport)? to|(?:got|flew|came) into)$/;
const AT = /\b(?:at|in|now|here|landed|arrived)$/;
const STILL_TO_COME = /\b(?:arriv(?:es|ing)|land(?:s|ing)|connecti(?:ng|on)|layover|stopover|stop(?:ping)?) (?:at|in)$/;
const ARRIVING_FROM = /\b(?:(?:arriv\w+|land\w+|came|coming|flew|connecti\w+) (?:.* )?|in )from$/;

const leadsAway = (words: readonly string[], i: number) => {
  const before = words[i - 1] ?? "";
  if (words[i] === "into") return /^(?:fly|flying|going|heading|connecting)$/.test(before);
  return /^(?:to|for|then)$/.test(words[i] ?? "") ? !/^(?:close|next|near)/.test(before) : words[i] === "stop" && before === "next";
};

function legsOf(mentions: readonly Mention[], tokens: readonly string[]): Leg[] {
  const isInName = new Set(mentions.flatMap((m) => m.words));
  const withoutNames = tokens.map((t, i) => (!isInName.has(i) ? t : isInName.has(i - 1) ? "" : "airport"));
  const before = mentions.map((m) => withoutNames.slice(0, m.words[0]).filter(Boolean).join(" "));
  const hasArrived = before.map((words) => ARRIVED.test(words) || (AT.test(words) && !STILL_TO_COME.test(words)));
  const isAtAnAirport = mentions.some((m, i) => m.isNamed && isCertain(m) && hasArrived[i]);
  return mentions.map((m, i) => {
    if (hasArrived[i]) return "here";
    const wordsBefore = before[i].replace(/(?: (?:the|my|our))+$/, "").split(" ");
    const [next, afterNext] = tokens.slice(m.words[m.words.length - 1] + 1);
    const isNameOfFlight = /^(?:flights?|plane|connection)$/.test(next ?? "") && !/^(?:to|for)$/.test(afterNext ?? "") && !/\bfrom$/.test(before[i]);
    if (isNameOfFlight || leadsAway(wordsBefore, wordsBefore.length - 1)) return "going to";
    return ARRIVING_FROM.test(before[i]) || (isAtAnAirport && /\bfrom$/.test(before[i])) ? "came from" : "here";
  });
}

function onlyAirportsMeant(mentions: readonly MentionOnLeg[], tokens: readonly string[], terminals: typeof AirportPlaces | null): MentionOnLeg[] {
  const tellingWords = (m: Mention) => m.words.filter((i) => !isCommonInNames(tokens[i]));
  const share = (a: Mention, b: Mention) => tellingWords(a).some((i) => b.words.includes(i));
  const isPartOf = (m: Mention, other: Mention) => share(m, other) && tellingWords(m).every((i) => other.words.includes(i) || SHARED_BY_MANY_PLACES.has(tokens[i]));
  const isPartOfLongerName = (m: Mention) => mentions.some((other) => other.airport !== m.airport && other.score > m.score && isPartOf(m, other));
  const whole = mentions.filter((m) => !isPartOfLongerName(m));
  const isNamedItself = (airport: Airport) => whole.some((m) => m.airport === airport && m.isOwnName && isCertain(m));
  const isCityOfNamedAirport = (m: Mention) => !m.isOwnName && whole.some((other) => other.airport !== m.airport && share(other, m) && isNamedItself(other.airport));
  const airportsYouMayBeAt = new Set(whole.filter((m) => m.leg === "here" && m.isNamed && isCertain(m)).map((m) => m.airport));
  const isPlaceAtNamedAirport = (m: Mention) => {
    const { cityWords, codeAndNickname } = namesOf(m.airport);
    const telling = [...new Set(tellingWords(m).map((i) => tokens[i]))];
    const isItsOwnName = m.score >= CODE_BEATS_ANY_WORDS || telling.some((t) => cityWords.includes(t) || codeAndNickname.has(t));
    return !isItsOwnName && [...airportsYouMayBeAt].some((a) => a !== m.airport && (!terminals || telling.every((t) => terminals.belongsAt(a.code, t))));
  };
  const isAirline = (m: Mention) => /^(?:airlines?|airways)$/.test(tokens[m.words[m.words.length - 1] + 1] ?? "") && whole.some((other) => other.airport !== m.airport && isCertain(other));
  return whole.filter((m) => !isCityOfNamedAirport(m) && !isPlaceAtNamedAirport(m) && !isAirline(m));
}

function strongestPerLeg(mentions: readonly MentionOnLeg[]): Hit[] {
  const hits = new Map<string, Hit>();
  for (const mention of mentions) {
    const key = `${mention.airport.code} ${mention.leg}`;
    const other = hits.get(key);
    const isStronger = !other || mention.score > other.score || (mention.score === other.score && mention.isOwnName && !other.isOwnName);
    const strongest = isStronger ? mention : other;
    const allWords = mentions.filter((m) => m.airport === mention.airport).flatMap((m) => m.words);
    hits.set(key, { ...strongest, allWords });
  }
  return [...hits.values()];
}

function likeliest(hits: readonly Hit[]): Hit[] {
  const topScore = Math.max(...hits.map((h) => h.score));
  const best = hits.filter((h) => h.score === topScore).sort((a, b) => a.words[0] - b.words[0] || a.rankInArea - b.rankInArea);
  return [...best, ...hits.filter((h) => h.score < topScore && h.isNamed)];
}

function hitsFor(tokens: readonly string[], airports: readonly Airport[], terminals: typeof AirportPlaces | null): Hit[] {
  const names = allNamesOf(airports);
  const mentions = airports.flatMap((a) => {
    const all = mentionsOf(a, tokens, names);
    return all.some(isCertain) ? all.filter(isCertain) : all;
  });
  const legs = legsOf(mentions, tokens);
  const hits = strongestPerLeg(onlyAirportsMeant(mentions.map((m, i) => ({ ...m, leg: legs[i] })), tokens, terminals));
  const inOrder = LEGS.flatMap((leg) => likeliest(hits.filter((h) => h.leg === leg)));
  return inOrder.filter((h, i) => inOrder.findIndex((other) => other.airport === h.airport) === i);
}

function placeAndHourAfter(hit: Hit, tokens: readonly string[], terminals: typeof AirportPlaces | null): { place: number[]; hour: number[] } {
  const end = hit.words[hit.words.length - 1] + 1;
  const isGateLabel = (i: number) => /^(?:\d{1,3}[a-z]?|[a-z]{1,2}\d{1,3}[a-z]?)$/.test(tokens[i] ?? "");
  const isHour = (i: number) => tokens[i] === "at" && /^(?:\d|1[0-2])$/.test(tokens[i + 1] ?? "");
  const isNamedTerminal = isTypeWord(tokens[end] ?? "") && !/^gates?$/.test(tokens[end]) && /^\w{1,2}$/.test(tokens[end + 1] ?? "");
  const isShortTerminal = /^(?:t?\d{1,2}[a-z]?|t?[a-g])$/.test(tokens[end] ?? "");
  const afterTerminal = end + (isNamedTerminal ? 2 : isShortTerminal ? 1 : 0);
  const gateWord = /^gates?$/.test(tokens[afterTerminal] ?? "") ? 1 : 0;
  const afterPlace = afterTerminal > end && isGateLabel(afterTerminal + gateWord) ? afterTerminal + gateWord + 1 : afterTerminal;
  const isOfNextAirport = /^(?:at|in)$/.test(tokens[afterPlace] ?? "") && afterPlace + 1 < tokens.length && !isHour(afterPlace);
  const last = isOfNextAirport ? end : afterPlace;
  const hasThatTerminal = !terminals || terminals.placesAt(hit.airport.code, tokens.slice(end, afterTerminal).join(" ")).length > 0;
  return { place: hasThatTerminal ? tokens.slice(end, last).map((_, i) => end + i) : [], hour: isHour(last) ? [last, last + 1] : [] };
}

export function splitAirportQuery(text: string, airports: readonly Airport[], terminals: typeof AirportPlaces | null = null): AirportQuery[] {
  let tokens = wordsOf(text);
  let hits = hitsFor(tokens, airports, terminals);
  if (!hits.some(isCertain)) {
    const betterTokens = respelled(tokens, airports);
    const betterHits = hitsFor(betterTokens, airports, terminals);
    if (betterHits.some(isCertain)) [tokens, hits] = [betterTokens, betterHits];
  }
  const isAtAnAirport = hits.some((h) => h.leg === "here" && isCertain(h));
  const elsewhere = isAtAnAirport ? hits.filter((h) => h.leg !== "here") : [];
  const hoursOfFlights = elsewhere.flatMap((h) => placeAndHourAfter(h, tokens, terminals).hour);
  return hits.map((hit) => {
    const others = hits.filter((h) => h !== hit && isCertain(h));
    const placesElsewhere = others.filter((h) => elsewhere.includes(h)).flatMap((h) => placeAndHourAfter(h, tokens, terminals).place);
    const isLeftOut = new Set([...hoursOfFlights, ...placesElsewhere, ...others.flatMap((h) => h.allWords)]);
    const nextAirport = Math.min(...others.map((h) => h.words[0]).filter((i) => i > hit.words[0]), tokens.length);
    const isItsOwn = (i: number) => !elsewhere.includes(hit) || (hit.leg === "going to" && i >= hit.words[0] - 1 && i < nextAirport);
    const wordsWhere = (isWanted: (i: number) => boolean) => {
      const rest = tokens.filter((_, i) => isItsOwn(i) && !isLeftOut.has(i) && isWanted(i));
      return rest.every(isFiller) ? "" : rest.join(" ");
    };
    const { airport, leg, mustBelong } = hit;
    const otherNames = hit.allWords.filter((i) => !hit.words.includes(i));
    const isPlaceNamedAfterAirport = otherNames.every((i) => terminals?.belongsAt(airport.code, tokens[i]));
    return {
      airport,
      leg,
      rest: wordsWhere((i) => !hit.allWords.includes(i)),
      restForPlaces: wordsWhere((i) => !(isPlaceNamedAfterAirport ? hit.words : hit.allWords).includes(i)),
      wordsAfterName: wordsWhere((i) => i > hit.words[0] && i < nextAirport && !hit.allWords.includes(i)),
      ...(mustBelong && { mustBelong }),
    };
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
    const isArticle = word === "a" && i < words.length - 1 && !isTypeWord(words[i - 1] ?? "");
    if (leadsAway(words, i)) isDestination = true;
    else if (isFiller(word) || SAYS_NO_PLACE.has(word) || isArticle) isDestination &&= word === "the";
    else if (!isDestination || isTypeWord(word) || /\d/.test(word)) return true;
  }
  return false;
}

export function searchResults(text: string, airports: readonly Airport[], terminals: typeof AirportPlaces | null): AirportResult[] {
  const placesFor = (code: string, words: string) => ((words && terminals?.placesAt(code, words)) || []).filter((p) => !p.isOther);
  const split = splitAirportQuery(text, airports, terminals)
    .filter(({ airport, mustBelong }) => !mustBelong || !terminals || terminals.belongsAt(airport.code, mustBelong))
    .map((s) => {
      const found = placesFor(s.airport.code, s.restForPlaces);
      const places = found.length || s.rest === s.restForPlaces ? found : placesFor(s.airport.code, s.rest);
      return { ...s, places, isNamedBeforePlace: places.length > 0 && placesFor(s.airport.code, s.wordsAfterName).length > 0 };
    })
    .sort(
      (a, b) =>
        LEGS.indexOf(a.leg) - LEGS.indexOf(b.leg) ||
        Number(b.isNamedBeforePlace) - Number(a.isNamedBeforePlace) ||
        (b.places[0]?.score ?? 0) - (a.places[0]?.score ?? 0),
    );
  const placesPerAirport = split.length > 1 ? 3 : 5;
  const placeRows = split.flatMap(({ airport, places }) =>
    places.filter((p, i) => i < placesPerAirport || p.score === places[0].score).map((place) => ({ airport, place, from: place.value })),
  );

  const [current] = split;
  const hasOnlyPlacesElsewhere = placeRows.length > 0 && !current.places.length;
  const askAbout = (query: AirportQuery) => (!terminals || saysWhereYouAre(query.rest.split(" ")) ? query.rest : "");
  const isPlaceOfTheOther = hasOnlyPlacesElsewhere && split.some((s) => s.isNamedBeforePlace);
  const currentRow = hasOnlyPlacesElsewhere ? [{ airport: current.airport, place: null, from: isPlaceOfTheOther ? "" : askAbout(current) }] : [];
  const matching = airportsMatching(text, airports);
  const named = split.filter(({ airport }) => !matching.includes(airport));
  const airportRows = [
    ...matching.map((airport) => ({ airport, place: null, from: "" })),
    ...named.map((query) => ({ airport: query.airport, place: null, from: placeRows.length ? "" : askAbout(query) })),
  ].filter((row) => !currentRow.some(({ airport }) => airport === row.airport));
  return [...currentRow, ...placeRows, ...airportRows.slice(0, placeRows.length ? 3 : 8)];
}
