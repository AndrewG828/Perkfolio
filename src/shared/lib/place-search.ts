import type { Lounge, LoungeNetwork } from "@/shared/data/types";
import type { AirportNav, NavZone } from "@/shared/data/airport-nav";
import { airportByCode, gateOf } from "./lounge-directory";
import {
  clean,
  isFiller,
  isTypeWord,
  nameWords,
  readName,
  readPlace,
  withoutGateRange,
  wordSet,
  type AirportVocabulary,
  type Name,
  type Thing,
  type Word,
} from "./place-words";
import { isBeforeSecurity, isConnected, parseGate, resolveOrigin, zoneForLounge, zonesForGate, type OriginResult, type ParsedGate } from "./wayfinding";

export interface PlaceMatch {
  value: string;
  kind: "gate" | "zone" | "landside" | "lounge";
  title: string;
  detail: string;
  zone?: string;
  score: number;
  isOther?: boolean;
}

const CLEAR_LEAD = 3;
const TOO_CLOSE_TO_CALL = 1;
const FIT = {
  nameWithItsType: 10,
  nameWithoutType: 8,
  nameWithAnotherType: 6,
  nameMaybeOfAnotherPlace: 3,
  letterOfItsGates: 6,
  word: 6,
  startOfWord: 5,
  typeWord: 2,
};
const WHOLE_NAME_BONUS = CLEAR_LEAD;
const MISSING_WORD_PENALTY = 4;
const NOT_A_SATELLITE_PENALTY = 8;
const UNSAID_SATELLITE_PENALTY = 6;
const GATE = 24;
const FITS_ONE_PART = 8;
const TERMINAL_BY_NUMBER_ALONE = FIT.nameWithoutType + WHOLE_NAME_BONUS;
const GATE_BY_NUMBER_ALONE = TERMINAL_BY_NUMBER_ALONE - CLEAR_LEAD;
const GATE_BY_NUMBER_THEN_LETTER = TERMINAL_BY_NUMBER_ALONE - TOO_CLOSE_TO_CALL;
const BEFORE_SECURITY = 20;
const BEFORE_ANY_CHECKPOINT = 12;
const LOUNGE_WHEN_NOT_SAID = 4;

const GENERIC_WORDS = new Set(["terminal", "concourse", "pier", "hall"]);

interface ZoneName {
  names: Name[];
  words: string[];
  mayNameAnotherPlace: boolean;
}

function mayNameAnotherPlace(text: string): boolean {
  const { names, words } = readName(text);
  const listsSeveralLetters = /\w\/\w/.test(text);
  const isLetteredBuilding = names.some((n) => n.type === null) && words.some((w) => !GENERIC_WORDS.has(w));
  return listsSeveralLetters || isLetteredBuilding;
}

const withAndWithoutParentheses = (text: string) => (text.includes(" (") ? [text, text.replace(/ \(.*\)/, "")] : [text]);

const zoneNames = new WeakMap<NavZone, ZoneName[]>();
function namesOf(z: NavZone): ZoneName[] {
  let names = zoneNames.get(z);
  if (!names) {
    const own = [z.name, ...(z.aliases ?? [])].flatMap(withAndWithoutParentheses);
    const inLoungeData = (z.terminals ?? []).flatMap(withAndWithoutParentheses).filter((n) => !own.includes(n));
    names = [
      ...own.map((n) => ({ ...readName(n), mayNameAnotherPlace: false })),
      ...inLoungeData.map((n) => ({ ...readName(n), mayNameAnotherPlace: mayNameAnotherPlace(n) })),
    ];
    zoneNames.set(z, names);
  }
  return names;
}

const tellingWords = (text: string) => nameWords(text).filter((w) => !isFiller(w) && !isTypeWord(w));

function loungeNameWords(l: Lounge, part: "whole" | "without subtitle" = "whole"): string[] {
  const airportCodeAtEnd = new RegExp(` ${l.airportCode}$`);
  const name = part === "whole" ? l.name : l.name.split(" – ")[0];
  return tellingWords(name.replace(/\(gate \w+\)/i, "").replace(airportCodeAtEnd, ""));
}

const OPERATORS: Partial<Record<LoungeNetwork, string>> = { centurion: "amex", "amex-international": "amex", "admirals-club": "american admirals" };

function loungeWords(l: Lounge): string[] {
  const network = OPERATORS[l.network] ?? l.network;
  const words = [...loungeNameWords(l), ...tellingWords(network)];
  return words.includes("theclub") ? [...words, "club"] : words;
}

function terminalHallPairs(z: NavZone): string[] {
  const designators = namesOf(z).flatMap((n) => (n.mayNameAnotherPlace ? [] : n.names.map((x) => x.designator)));
  const halls = designators.filter((d) => /^[a-z]$/.test(d));
  const terminals = designators.filter((d) => /^\d$/.test(d));
  return terminals.flatMap((terminal) => halls.map((hall) => terminal + hall));
}

const cities = new Set([...airportByCode.values()].flatMap((a) => nameWords(a.city)));

function vocabularyAt(nav: AirportNav, lounges: readonly Lounge[]): AirportVocabulary {
  const names = nav.zones.flatMap(namesOf);
  const ownNames = nav.zones.flatMap((z) => [z.name, ...(z.aliases ?? [])].map(nameWords));
  const oneLetterIds = nav.zones.map((z) => z.id.toLowerCase()).filter((id) => /^[a-z]$/.test(id));
  const airport = airportByCode.get(lounges[0]?.airportCode);
  const airportsOwnName = airport ? nameWords(`${airport.city} ${airport.name}`).filter((w) => !DESCRIBING.has(w)) : [];
  return {
    designators: new Set([...names.flatMap((n) => n.names.map((x) => x.designator)), ...oneLetterIds]),
    terminalHallPairs: new Set(nav.zones.flatMap(terminalHallPairs)),
    gatePrefixes: new Set(nav.zones.flatMap((z) => (z.gates ?? []).map((r) => r.prefix.toLowerCase()))),
    hasGateNumber: (number) => nav.zones.some((z) => gatesIn(nav, z, number, true).length > 0),
    placeWords: new Set(names.flatMap((n) => n.words).filter((w) => !airportsOwnName.includes(w))),
    wordsAfterA: new Set(ownNames.flatMap((words) => words.filter((_, i) => words[i - 1] === "a"))),
    loungeWords: new Set(lounges.flatMap(loungeWords)),
    airportCode: lounges[0]?.airportCode.toLowerCase(),
    cities,
  };
}

const DESCRIBING = wordSet("satellite north south east west main central international domestic national schengen nonschengen great head new building");
const TOO_VAGUE_ALONE = [...DESCRIBING, ...GENERIC_WORDS].filter((w) => w !== "satellite");
const SAID_OF_MANY_LOUNGES = wordSet("club business first class airline airlines airways");

function isOrStartsOneOf(words: Iterable<string>, { word, mayBeUnfinished }: Word): boolean {
  const mayStartOne = word.length >= (mayBeUnfinished ? 3 : 4) && !DESCRIBING.has(word);
  return [...words].some((w) => w === word || (mayStartOne && w.startsWith(word)));
}
const isInPlaceNames = (here: AirportVocabulary, t: Thing) => t.kind !== "word" || isTypeWord(t.word) || isOrStartsOneOf(here.placeWords, t);
const isInLoungeNames = (here: AirportVocabulary, t: Thing) => t.kind === "word" && isOrStartsOneOf(here.loungeWords, t);

export function knowsWords(nav: AirportNav, text: string, lounges: readonly Lounge[] = []): boolean {
  const here = vocabularyAt(nav, lounges);
  return readPlace(text, here).things.every((t) => isInPlaceNames(here, t) || isInLoungeNames(here, t));
}

const says = (t: Thing, word: string) => (t.kind === "word" ? t.word : t.kind === "name" ? t.type : null) === word;
const isGeneric = (t: Thing) => t.kind === "word" && (GENERIC_WORDS.has(t.word) || (isTypeWord(t.word) && t.word !== "satellite"));
const isSaidOfManyLounges = (t: Thing) => t.kind === "word" && isOrStartsOneOf(SAID_OF_MANY_LOUNGES, t);
const isDescribing = (t: Thing) => t.kind === "word" && DESCRIBING.has(t.word);
const isTooVagueAlone = (t: Thing) => t.kind === "word" && TOO_VAGUE_ALONE.some((w) => w === t.word || (t.mayBeUnfinished && w.startsWith(t.word)));

const isSameType = (zoneName: ZoneName, ours: Name, typed: Name) =>
  ours.type === null || typed.type === null || ours.type === typed.type || (typed.type === "satellite" && zoneName.words.includes("satellite"));

function fitOf(zoneName: ZoneName, ours: Name, typed: Name): number {
  const isNumberOfSatellite = ours.type === "satellite" && /^\d$/.test(ours.designator);
  if (isNumberOfSatellite && typed.type !== "satellite") return 0;
  if (zoneName.mayNameAnotherPlace) return FIT.nameMaybeOfAnotherPlace;
  if (isSameType(zoneName, ours, typed)) return typed.type ? FIT.nameWithItsType : FIT.nameWithoutType;
  const isSatelliteNotTerminal = typed.type === "satellite" && ours.type === "terminal" && /^\d$/.test(typed.designator);
  return isSatelliteNotTerminal ? 0 : FIT.nameWithAnotherType;
}

function nameFit(z: NavZone, typed: Name): number {
  const fits = namesOf(z).flatMap((zoneName) =>
    zoneName.names.filter((ours) => ours.designator === typed.designator).map((ours) => fitOf(zoneName, ours, typed)),
  );
  const letters = [z.id, ...(z.gates ?? []).map((r) => r.prefix)].map((letter) => letter.toLowerCase());
  const isItsLetter = /^[a-z]/.test(typed.designator) && letters.includes(typed.designator);
  return Math.max(isItsLetter ? FIT.letterOfItsGates : 0, ...fits);
}

function wordFit(z: NavZone, typed: Word): number {
  const names = namesOf(z);
  const words = names.flatMap((n) => n.words);
  if (isTypeWord(typed.word) || GENERIC_WORDS.has(typed.word)) {
    const isItsType = words.includes(typed.word) || names.some((n) => n.names.some((x) => x.type === typed.word));
    return isItsType ? FIT.typeWord : 0;
  }
  if (words.includes(typed.word)) return FIT.word;
  return isOrStartsOneOf(words, typed) ? FIT.startOfWord : 0;
}

const isNamedInFull = (z: NavZone, typed: readonly Thing[]) =>
  namesOf(z).some((n) => {
    const words = n.words.filter((w) => !GENERIC_WORDS.has(w));
    return (
      !n.mayNameAnotherPlace &&
      n.names.length + words.length > 0 &&
      n.names.every((x) => typed.some((t) => t.kind === "name" && t.designator === x.designator && isSameType(n, x, t))) &&
      words.every((w) => typed.some((t) => t.kind === "word" && t.word === w))
    );
  });

function zoneScore(z: NavZone, typed: readonly Thing[]): number | null {
  const hasName = typed.some((t) => t.kind === "name");
  const isInFull = isNamedInFull(z, typed);
  let score = isInFull ? WHOLE_NAME_BONUS : 0;
  for (const t of typed) {
    if (t.kind === "gate") continue;
    const fit = t.kind === "name" ? nameFit(z, t) : wordFit(z, t);
    const isNoSatellite = says(t, "satellite") && z.checkpoint;
    if (fit) score += fit;
    else if ((hasName || isInFull) && isDescribing(t)) score -= isNoSatellite ? NOT_A_SATELLITE_PENALTY : MISSING_WORD_PENALTY;
    else if (!isGeneric(t)) return null;
  }
  const isUnsaidSatellite = namesOf(z).some((n) => n.words.includes("satellite")) && !typed.some((t) => says(t, "satellite"));
  if (hasName && isUnsaidSatellite) score -= UNSAID_SATELLITE_PENALTY;
  return hasName ? Math.max(1, score) : score > 0 ? score : null;
}

function lettersLeftOut(z: NavZone, number: string, typed: readonly Thing[]): string[] {
  const mayBeFlightNumber = number.length > 2;
  const letters = (z.gates ?? []).filter((r) => !mayBeFlightNumber || r.to !== undefined).map((r) => r.prefix);
  const named = letters.filter((letter) => typed.some((t) => t.kind === "name" && t.designator === letter.toLowerCase()));
  return [...new Set(named.length ? named : letters)];
}

function gatesIn(nav: AirportNav, z: NavZone, label: string, isLetterLeftOut: boolean, typed: readonly Thing[] = []): ParsedGate[] {
  const [, prefix, number, letterAfter] = /^([a-z]{0,2})(\d{1,3})([a-z]?)$/.exec(label) ?? [];
  const lettered = (letters: string[]) => letters.flatMap((l) => parseGate(`${l}${number}`) ?? []).filter((g) => zonesForGate(nav, g).includes(z));
  if (prefix) return lettered([prefix]);
  if (isLetterLeftOut) return lettered(lettersLeftOut(z, number, typed));
  const turnedRound = lettered([letterAfter]);
  return turnedRound.length ? turnedRound : lettered([""]);
}

interface ZoneFit {
  zone: NavZone;
  score: number;
  gates: ParsedGate[];
  isOther?: boolean;
}

function zonesFittingAll(nav: AirportNav, labels: readonly string[], rest: readonly Thing[], isLetterLeftOut: boolean, gateScore: number): ZoneFit[] {
  const letteredLabel = labels.findIndex((label) => /^[a-z]/.test(label));
  return nav.zones.flatMap((zone): ZoneFit[] => {
    const score = rest.length ? zoneScore(zone, rest) : 0;
    const gates = labels.map((label) => gatesIn(nav, zone, label, isLetterLeftOut, rest));
    if (score === null || gates.some((g) => !g.length)) return [];
    return [{ zone, score: score + (labels.length ? gateScore : 0), gates: gates[letteredLabel] ?? gates[0] ?? [] }];
  });
}

function zonesFor(nav: AirportNav, typed: readonly Thing[]): ZoneFit[] {
  if (!typed.length) return [];
  const labels = typed.flatMap((t) => (t.kind === "gate" ? [t.label] : []));
  const rest = typed.filter((t) => t.kind !== "gate");
  const isNumberAlone = typed.every((t) => t.kind === "word" || (t.kind === "gate" && t.isGuess));
  const gateScore = isNumberAlone ? GATE_BY_NUMBER_ALONE : GATE;
  const asTyped = zonesFittingAll(nav, labels, rest, false, gateScore);
  const found = asTyped.length || !labels.length ? asTyped : zonesFittingAll(nav, labels, rest, true, gateScore);
  const isAnotherNamedInFull = typed.every((t) => t.kind === "word") && nav.zones.some((zone) => isNamedInFull(zone, typed) && !found.some((f) => f.zone === zone));
  if (!found.length || isAnotherNamedInFull) return zonesForEachPart(nav, typed);
  const isSure = found.length > 1 || isNamedInFull(found[0].zone, typed) || !typed.every(isTooVagueAlone);
  return isSure ? found : withOthersJustBelow(nav, found[0]);
}

function withOthersJustBelow(nav: AirportNav, found: ZoneFit): ZoneFit[] {
  const others = nav.zones.filter((zone) => zone !== found.zone);
  return [found, ...others.map((zone) => ({ zone, score: found.score - TOO_CLOSE_TO_CALL, gates: [], isOther: true }))];
}

const zonesWithGate = (nav: AirportNav, label: string): ZoneFit[] =>
  nav.zones.map((zone) => ({ zone, score: FITS_ONE_PART, gates: gatesIn(nav, zone, label, false) })).filter((f) => f.gates.length);

function zonesForEachPart(nav: AirportNav, typed: readonly Thing[]): ZoneFit[] {
  const isAtGate = typed.some((t) => t.kind === "gate" && zonesWithGate(nav, t.label).length > 0);
  const isOnlyWords = typed.every((t) => t.kind === "word");
  const isAnyNamedInFull = nav.zones.some((z) => isNamedInFull(z, typed));
  const scoreOfPart = (z: NavZone, t: Thing) => FITS_ONE_PART - (t.kind === "word" && isAnyNamedInFull && !isNamedInFull(z, typed) ? CLEAR_LEAD : 0);
  const found = typed.flatMap((t): ZoneFit[] => {
    if (t.kind === "gate") return zonesWithGate(nav, t.label);
    if (isGeneric(t) || (isDescribing(t) && !isOnlyWords)) return [];
    const fits = nav.zones.map((zone) => ({ zone, score: zoneScore(zone, [t]) ?? 0 })).filter((f) => f.score);
    const best = Math.max(...fits.map((f) => f.score));
    const near = fits.filter((f) => f.score >= best - CLEAR_LEAD).sort((a, b) => b.score - a.score);
    const isWhatGateIsNear = isAtGate && near.every(({ zone }) => !zone.gates?.length);
    return isWhatGateIsNear ? [] : near.map(({ zone }) => ({ zone, score: scoreOfPart(zone, t), gates: [] }));
  });
  const namesUnknownPlace = typed.some((t) => t.kind === "name" && !nav.zones.some((z) => nameFit(z, t)));
  return namesUnknownPlace && found.length === 1 ? withOthersJustBelow(nav, found[0]) : found;
}

export const checkpointZone = (nav: AirportNav, zone: NavZone): NavZone | null => {
  if (zone.checkpoint || zone.landsideOf) return zone;
  const linked = nav.links.filter((l) => l.a === zone.id || l.b === zone.id).map((l) => nav.zones.find((z) => z.id === (l.a === zone.id ? l.b : l.a)));
  return linked.find((z) => z?.checkpoint) ?? null;
};

const zonePlace = (z: NavZone, score = 1): PlaceMatch =>
  isBeforeSecurity(z)
    ? { ...landsidePlace(z, score), title: z.name, detail: "Before security" }
    : { value: `@${z.id}`, kind: "zone", title: z.name, detail: gateRange(z), zone: z.id, score };

const gatePlace = (nav: AirportNav, z: NavZone, g: ParsedGate, score: number): PlaceMatch => ({
  value: zonesForGate(nav, g).length === 1 ? g.label : `@${z.id}:${g.label}`,
  kind: "gate",
  title: `Gate ${g.label}`,
  detail: z.name,
  zone: z.id,
  score,
});

export function gateRange(z: NavZone): string {
  const rules = z.gates ?? [];
  if (!rules.length) return "";
  const parts = rules.map((r) => {
    if (r.from === undefined || r.to === undefined) return r.prefix;
    return r.from === r.to ? `${r.prefix}${r.from}` : `${r.prefix}${r.from}–${r.prefix}${r.to}`;
  });
  return `Gates ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]}`;
}

const landsidePlace = (z: NavZone | null, score: number): PlaceMatch => ({
  value: z ? `landside:${z.id}` : "landside",
  kind: "landside",
  title: "Before security",
  detail: z ? z.name : "You haven't gone through security yet",
  zone: z?.id,
  score,
});

export const allPlaces = (nav: AirportNav): PlaceMatch[] => [...nav.zones.map((z) => zonePlace(z)), landsidePlace(null, 1)];

function placesBeforeSecurity(nav: AirportNav, zones: readonly ZoneFit[]): PlaceMatch[] {
  const atTypedZones = zones.flatMap((f) => {
    const zone = checkpointZone(nav, f.zone);
    return zone ? [{ ...landsidePlace(zone, BEFORE_SECURITY + f.score), isOther: f.isOther }] : [];
  });
  if (atTypedZones.length) return atTypedZones;
  const checkpoints = nav.zones.filter((z) => z.checkpoint);
  if (checkpoints.length === 1) return [landsidePlace(checkpoints[0], BEFORE_SECURITY)];
  return [landsidePlace(null, BEFORE_SECURITY), ...(zones.length ? [] : checkpoints.map((z) => landsidePlace(z, BEFORE_ANY_CHECKPOINT)))];
}

const pastItsSecurity = (nav: AirportNav, fit: ZoneFit): ZoneFit[] =>
  fit.zone.checkInOnly
    ? nav.zones.filter((zone) => !isBeforeSecurity(zone) && isConnected(nav, fit.zone.id, zone.id)).map((zone) => ({ ...fit, zone }))
    : [fit];

function loungePlaces(nav: AirportNav, lounges: readonly Lounge[], typed: readonly Thing[], meansLounge: boolean): PlaceMatch[] {
  const found = lounges.flatMap((l): { place: PlaceMatch; fitsEveryWord: boolean }[] => {
    const words = loungeWords(l);
    const itsWords = typed.filter((t) => t.kind === "word" && isOrStartsOneOf(words, t));
    const isItsBrandSaid = itsWords.some((t) => !isSaidOfManyLounges(t));
    const otherWords = typed.filter((t) => !itsWords.includes(t));
    const rest = otherWords.filter((t) => !isItsBrandSaid || !isSaidOfManyLounges(t));
    const wordsThatFit = itsWords.length;
    const zone = wordsThatFit ? zoneForLounge(nav, l) : null;
    if (!zone) return [];
    const fit = rest.every(isGeneric) ? 0 : zoneScore(zone, rest);
    if (fit === null) return [];
    const isLoungeInFull = loungeNameWords(l, "without subtitle").every((w) => typed.some((t) => t.kind === "word" && t.word === w));
    const gate = parseGate(gateOf(l) ?? "");
    const outside = l.beforeSecurity ? checkpointZone(nav, zone) : null;
    const place: PlaceMatch = {
      value: outside ? `landside:${outside.id}` : gate ? `@${zone.id}:${gate.label}` : `@${zone.id}`,
      kind: "lounge",
      title: `At ${l.name}`,
      detail: l.location ? `${zone.name} · ${l.location}` : zone.name,
      zone: zone.id,
      score: meansLounge ? fit + FIT.word * wordsThatFit + (isLoungeInFull ? WHOLE_NAME_BONUS : 0) : LOUNGE_WHEN_NOT_SAID + wordsThatFit,
    };
    return [{ place, fitsEveryWord: rest.length === otherWords.length }];
  });
  const exact = found.filter((f) => f.fitsEveryWord);
  return (exact.length ? exact : found).map((f) => f.place);
}

function loungesBeside(
  places: readonly PlaceMatch[],
  nav: AirportNav,
  lounges: readonly Lounge[],
  here: AirportVocabulary,
  known: readonly Thing[],
  meansLounge: boolean,
): PlaceMatch[] {
  const whereTheySaid = loungePlaces(nav, lounges, known, meansLounge);
  if (whereTheySaid.length || !meansLounge || !places.length) return whereTheySaid;
  const elsewhere = loungePlaces(nav, lounges, known.filter((t) => isInLoungeNames(here, t)), true);
  const bestPlaceScore = Math.max(...places.map((p) => p.score));
  return elsewhere.map((p) => ({ ...p, score: bestPlaceScore }));
}

function gatesNumbersCouldBe(nav: AirportNav, typed: readonly Thing[]): PlaceMatch[] {
  const labels = typed.flatMap((t) => (t.kind === "name" && t.orGate ? [t.orGate] : []));
  const scoreOf = (g: ParsedGate) => (g.prefix ? GATE_BY_NUMBER_THEN_LETTER : GATE_BY_NUMBER_ALONE);
  return labels.flatMap((label) => nav.zones.flatMap((z) => gatesIn(nav, z, label, false).map((g) => gatePlace(nav, z, g, scoreOf(g)))));
}

const COMMON_IN_LOUNGES = new Set([...SAID_OF_MANY_LOUNGES, ...DESCRIBING, "air", "fly", "atlantic", "express"]);
const ENOUGH_TO_NAME_A_LOUNGE = ["club", "atlantic", "express"];

function knownThings(here: AirportVocabulary, things: readonly Thing[]): Thing[] {
  const isKnown = (t: Thing) => isInPlaceNames(here, t) || isInLoungeNames(here, t);
  const isCommon = (t: Thing) => t.kind === "word" && isOrStartsOneOf(COMMON_IN_LOUNGES, t);
  const saysWhoseLounge = things.some((t) => isInLoungeNames(here, t) && !isCommon(t));
  const namesALounge = things.every(isKnown) && things.some((t) => ENOUGH_TO_NAME_A_LOUNGE.some((word) => says(t, word)));
  return things.filter((t) => isKnown(t) && (isInPlaceNames(here, t) || saysWhoseLounge || namesALounge || !isCommon(t)));
}

function placeThings(here: AirportVocabulary, things: readonly Thing[]): Thing[] {
  const typed = things.filter((t) => isInPlaceNames(here, t));
  const isOnlyTypeLeft = typed.length < things.length && typed.every(isGeneric);
  return isOnlyTypeLeft ? [] : typed;
}

function bestFirstWithoutRepeats(places: readonly PlaceMatch[]): PlaceMatch[] {
  const byPlace = new Map<string, PlaceMatch>();
  for (const p of [...places].sort((a, b) => b.score - a.score)) {
    const key = `${p.kind === "lounge" ? p.title : ""}${p.value}`;
    if (!byPlace.has(key)) byPlace.set(key, p);
  }
  return [...byPlace.values()];
}

export function findPlaces(nav: AirportNav, text: string, lounges: readonly Lounge[] = []): PlaceMatch[] {
  if (!clean(text)) return allPlaces(nav);
  const here = vocabularyAt(nav, lounges);
  const typedAsWritten = nav.zones.find((z) => withoutGateRange(z.name) !== z.name && clean(text).includes(clean(z.name)));
  const query = readPlace(typedAsWritten ? clean(text).replace(clean(typedAsWritten.name), withoutGateRange(typedAsWritten.name)) : text, here);
  const known = knownThings(here, query.things);
  const typed = placeThings(here, query.things);
  const zones = zonesFor(nav, typed).map((f) => (f.zone === typedAsWritten ? { ...f, score: f.score + CLEAR_LEAD } : f));
  if (query.side === "before") return bestFirstWithoutRepeats(placesBeforeSecurity(nav, zones));

  const places = (query.side === "past" ? zones.flatMap((f) => pastItsSecurity(nav, f)) : zones).flatMap((f) =>
    f.gates.length ? f.gates.map((g) => gatePlace(nav, f.zone, g, f.score)) : [{ ...zonePlace(f.zone, f.score), isOther: f.isOther }],
  );
  if (places.some((p) => p.kind === "gate")) return bestFirstWithoutRepeats(places);
  return bestFirstWithoutRepeats([...places, ...gatesNumbersCouldBe(nav, typed), ...loungesBeside(places, nav, lounges, here, known, query.meansLounge)]);
}

export function clearWinner(places: readonly PlaceMatch[]): PlaceMatch | null {
  if (!places.length) return null;
  const [best] = places;
  const nextPlace = places.find((p) => p.value !== best.value);
  return !nextPlace || best.score >= nextPlace.score + CLEAR_LEAD ? best : null;
}

export function placeValue(nav: AirportNav, text: string, lounges: readonly Lounge[] = []): string {
  if (!clean(text)) return "";
  const places = findPlaces(nav, text, lounges);
  const winner = clearWinner(places);
  if (winner) return winner.value;
  const words = text.trim();
  const terminalNumber = /^t?\s?(\d)$/i.exec(words)?.[1];
  const mayBeTerminal = terminalNumber && places.some((p) => p.kind === "zone");
  return mayBeTerminal ? `terminal ${terminalNumber}` : words;
}

export function resolvePlace(nav: AirportNav, from: string, lounges: readonly Lounge[] = []): OriginResult {
  const withoutGateWord = from.replace(/^\s*gate\s+(?=[a-z]{0,2}\s?-?\d)/i, "");
  const direct = resolveOrigin(nav, withoutGateWord);
  if (direct.ok || direct.reason !== "unknown") return direct;
  const places = findPlaces(nav, from, lounges);
  if (!places.length) return direct;
  const winner = clearWinner(places);
  const found = winner && resolveOrigin(nav, winner.value);
  if (found?.ok) return found;
  const tooClose = places.filter((p) => p.score > places[0].score - CLEAR_LEAD).map((p) => p.zone);
  const options = nav.zones.filter((z) => tooClose.includes(z.id));
  return { ok: false, reason: options.length ? "ambiguous" : "unknown", options: options.length ? options : nav.zones, gate: direct.gate };
}
