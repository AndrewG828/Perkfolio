import type { Lounge } from "@/shared/data/types";
import type { AirportNav, NavZone } from "@/shared/data/airport-nav";
import { gateOf } from "./lounge-directory";
import { clean, isSmall, isType, nameWords, readName, readPlace, withoutGates, type Here, type Name, type Thing, type Word } from "./place-words";
import { isBeforeSecurity, parseGate, resolveOrigin, zoneForLounge, zonesForGate, type OriginResult, type ParsedGate } from "./wayfinding";

export interface PlaceMatch {
  value: string;
  kind: "gate" | "zone" | "landside" | "lounge";
  title: string;
  detail: string;
  zone?: string;
  score: number;
  isOther?: boolean;
}

const GATE = 24;
const EITHER = 8;
const BARE_NUMBER = 8;
const NUMBER_FIRST = 10;

const KINDS = new Set(["terminal", "concourse", "pier", "hall"]);

interface ZoneName {
  names: Name[];
  words: string[];
  loose: boolean;
}
const isLoose = (text: string, { names, words }: { names: Name[]; words: string[] }) =>
  /\w\/\w/.test(text) || (names.some((x) => x.type === null) && words.some((w) => !KINDS.has(w)));

const bothWays = (text: string) => (text.includes(" (") ? [text, text.replace(/ \(.*\)/, "")] : [text]);

const zoneNames = new WeakMap<NavZone, ZoneName[]>();
function namesOf(z: NavZone): ZoneName[] {
  let names = zoneNames.get(z);
  if (!names) {
    const own = [z.name, ...(z.aliases ?? [])].flatMap(bothWays);
    const others = (z.terminals ?? []).flatMap(bothWays).filter((n) => !own.includes(n));
    names = [
      ...own.map((n) => ({ ...readName(n), loose: false })),
      ...others.map((n) => ({ ...readName(n), loose: isLoose(n, readName(n)) })),
    ];
    zoneNames.set(z, names);
  }
  return names;
}

const tellingWords = (text: string) => nameWords(text).filter((w) => !isSmall(w) && !isType(w));
const loungeName = (l: Lounge) => tellingWords(l.name.replace(/\(gate \w+\)/i, "").replace(new RegExp(` ${l.airportCode}$`), ""));
function loungeWords(l: Lounge): string[] {
  const words = [...loungeName(l), ...tellingWords(l.network === "centurion" ? "amex" : l.network.replace("-international", ""))];
  return words.includes("theclub") ? [...words, "club"] : words;
}

function hallsOf(z: NavZone): string[] {
  const names = namesOf(z).flatMap((n) => (n.loose ? [] : n.names.map((x) => x.des)));
  const letters = names.filter((des) => /^[a-z]$/.test(des));
  return names.filter((des) => /^\d$/.test(des)).flatMap((number) => letters.map((letter) => number + letter));
}

function hereAt(nav: AirportNav, lounges: readonly Lounge[]): Here {
  const all = nav.zones.flatMap(namesOf);
  const written = nav.zones.flatMap((z) => [z.name, ...(z.aliases ?? [])].map(nameWords));
  const letterIds = nav.zones.map((z) => z.id.toLowerCase()).filter((id) => /^[a-z]$/.test(id));
  return {
    names: new Set([...all.flatMap((n) => n.names.map((x) => x.des)), ...letterIds]),
    halls: new Set(nav.zones.flatMap(hallsOf)),
    prefixes: new Set(nav.zones.flatMap((z) => (z.gates ?? []).map((r) => r.prefix.toLowerCase()))),
    hasGate: (number) => nav.zones.some((z) => gatesIn(nav, z, number, true).length > 0),
    words: new Set(all.flatMap((n) => n.words)),
    afterA: new Set(written.flatMap((words) => words.filter((_, i) => words[i - 1] === "a"))),
    lounges: new Set(lounges.flatMap(loungeWords)),
    code: lounges[0]?.airportCode.toLowerCase(),
  };
}

const DESCRIBING = new Set("satellite north south east west main central international domestic national schengen nonschengen great head new building".split(" "));
const VAGUE = [...DESCRIBING, ...KINDS].filter((w) => w !== "satellite");

const isOneOf = (words: Iterable<string>, { word, last }: Word) =>
  [...words].some((w) => w === word || (word.length >= (last ? 3 : 4) && !DESCRIBING.has(word) && w.startsWith(word)));
const isInPlaces = (here: Here, t: Thing) => t.kind !== "word" || isType(t.word) || isOneOf(here.words, t);
const isInLounges = (here: Here, t: Thing) => t.kind === "word" && isOneOf(here.lounges, t);

export function knowsWords(nav: AirportNav, text: string, lounges: readonly Lounge[] = []): boolean {
  const here = hereAt(nav, lounges);
  return readPlace(text, here).things.every((t) => isInPlaces(here, t) || isInLounges(here, t));
}

const says = (t: Thing, word: string) => (t.kind === "word" ? t.word : t.kind === "name" ? t.type : null) === word;
const isKind = (t: Thing) => t.kind === "word" && (KINDS.has(t.word) || (isType(t.word) && t.word !== "satellite"));
const isDescribing = (t: Thing) => t.kind === "word" && DESCRIBING.has(t.word);

const sameType = (n: ZoneName, x: Name, t: Name) =>
  x.type === null || t.type === null || x.type === t.type || (t.type === "satellite" && n.words.includes("satellite"));

function fitOf(n: ZoneName, x: Name, t: Name): number {
  if (n.loose) return 3;
  if (sameType(n, x, t)) return t.type ? 10 : 8;
  return t.type === "satellite" && x.type === "terminal" && /^\d$/.test(t.des) ? 0 : 6;
}

function nameFit(z: NavZone, t: Name): number {
  const fits = namesOf(z).flatMap((n) => n.names.filter((x) => x.des === t.des).map((x) => fitOf(n, x, t)));
  const byLetter = /^[a-z]/.test(t.des) && (z.id.toLowerCase() === t.des || (z.gates ?? []).some((r) => r.prefix.toLowerCase() === t.des));
  return Math.max(byLetter ? 6 : 0, ...fits);
}

function wordFit(z: NavZone, t: Word): number {
  const names = namesOf(z);
  const words = names.flatMap((n) => n.words);
  if (isType(t.word) || KINDS.has(t.word)) return words.includes(t.word) || names.some((n) => n.names.some((x) => x.type === t.word)) ? 2 : 0;
  return words.includes(t.word) ? 6 : isOneOf(words, t) ? 5 : 0;
}

const isWhole = (z: NavZone, typed: readonly Thing[]) =>
  namesOf(z).some((n) => {
    const words = n.words.filter((w) => !KINDS.has(w));
    return (
      !n.loose &&
      n.names.length + words.length > 0 &&
      n.names.every((x) => typed.some((t) => t.kind === "name" && t.des === x.des && sameType(n, x, t))) &&
      words.every((w) => typed.some((t) => t.kind === "word" && t.word === w))
    );
  });

const missing = (z: NavZone, t: Thing) => (says(t, "satellite") && z.checkpoint ? 8 : 4);

function zoneScore(z: NavZone, typed: readonly Thing[]): number | null {
  const isNamed = typed.some((t) => t.kind === "name");
  const whole = isWhole(z, typed);
  let score = whole ? 3 : 0;
  for (const t of typed) {
    if (t.kind === "gate") continue;
    const fit = t.kind === "name" ? nameFit(z, t) : wordFit(z, t);
    if (fit) score += fit;
    else if ((isNamed || whole) && isDescribing(t)) score -= missing(z, t);
    else if (!isKind(t)) return null;
  }
  if (isNamed && namesOf(z).some((n) => n.words.includes("satellite")) && !typed.some((t) => says(t, "satellite"))) score -= 6;
  return isNamed ? Math.max(1, score) : score > 0 ? score : null;
}

function lettersFor(z: NavZone, number: string, typed: readonly Thing[]): string[] {
  const letters = (z.gates ?? []).filter((r) => number.length < 3 || r.to !== undefined).map((r) => r.prefix);
  const named = letters.filter((p) => typed.some((t) => t.kind === "name" && t.des === p.toLowerCase()));
  return [...new Set(named.length ? named : letters)];
}

function gatesIn(nav: AirportNav, z: NavZone, label: string, lettered: boolean, typed: readonly Thing[] = []): ParsedGate[] {
  const [, prefix, number, after] = /^([a-z]{0,2})(\d{1,3})([a-z]?)$/.exec(label) ?? [];
  const here = (letters: string[]) => letters.flatMap((l) => parseGate(`${l}${number}`) ?? []).filter((g) => zonesForGate(nav, g).includes(z));
  if (prefix) return here([prefix]);
  if (lettered) return here(lettersFor(z, number, typed));
  const turned = here([after]);
  return turned.length ? turned : here([""]);
}

const isVague = (t: Thing) => t.kind === "word" && VAGUE.some((w) => w === t.word || (t.last && w.startsWith(t.word)));

interface Fit {
  zone: NavZone;
  score: number;
  gates: ParsedGate[];
  isOther?: boolean;
}

function zonesFor(nav: AirportNav, typed: readonly Thing[]): Fit[] {
  if (!typed.length) return [];
  const labels = typed.flatMap((t) => (t.kind === "gate" ? [t.label] : []));
  const rest = typed.filter((t) => t.kind !== "gate");
  for (const lettered of labels.length ? [false, true] : [false]) {
    const found = nav.zones.flatMap((zone): Fit[] => {
      const score = rest.length ? zoneScore(zone, rest) : 0;
      const gates = labels.map((label) => gatesIn(nav, zone, label, lettered, rest));
      if (score === null || gates.some((g) => !g.length)) return [];
      const inFull = gates[labels.findIndex((label) => /^[a-z]/.test(label))];
      return [{ zone, score: score + (labels.length ? GATE : 0), gates: inFull ?? gates[0] ?? [] }];
    });
    if (!found.length) continue;
    const isSure = found.length > 1 || isWhole(found[0].zone, typed) || !typed.every(isVague);
    return isSure ? found : withTheRest(nav, found[0]);
  }
  return zonesForParts(nav, typed);
}

function withTheRest(nav: AirportNav, found: Fit): Fit[] {
  const others = nav.zones.filter((zone) => zone !== found.zone);
  return [found, ...others.map((zone) => ({ zone, score: found.score - 1, gates: [], isOther: true }))];
}

const zonesWithGate = (nav: AirportNav, label: string): Fit[] =>
  nav.zones.map((zone) => ({ zone, score: EITHER, gates: gatesIn(nav, zone, label, false) })).filter((f) => f.gates.length);

function zonesForParts(nav: AirportNav, typed: readonly Thing[]): Fit[] {
  const isAtGate = typed.some((t) => t.kind === "gate" && zonesWithGate(nav, t.label).length > 0);
  const isOnlyWords = typed.every((t) => t.kind === "word");
  const found = typed.flatMap((t): Fit[] => {
    if (t.kind === "gate") return zonesWithGate(nav, t.label);
    if (isKind(t) || (isDescribing(t) && !isOnlyWords)) return [];
    const fits = nav.zones.map((zone) => ({ zone, score: zoneScore(zone, [t]) ?? 0 })).filter((f) => f.score);
    const best = Math.max(...fits.map((f) => f.score));
    const near = fits.filter((f) => f.score >= best - 3).sort((a, b) => b.score - a.score);
    if (isAtGate && near.every(({ zone }) => !zone.gates?.length)) return [];
    return near.map(({ zone }) => ({ zone, score: EITHER, gates: [] }));
  });
  const isNowhere = typed.some((t) => t.kind === "name" && !nav.zones.some((z) => nameFit(z, t)));
  return isNowhere && found.length === 1 ? withTheRest(nav, found[0]) : found;
}

export const checkpointZone = (nav: AirportNav, zone: NavZone): NavZone | null => {
  if (zone.checkpoint || zone.landsideOf) return zone;
  const near = nav.links.filter((l) => l.a === zone.id || l.b === zone.id).map((l) => nav.zones.find((z) => z.id === (l.a === zone.id ? l.b : l.a)));
  return near.find((z) => z?.checkpoint) ?? null;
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
  if (!rules.length) return z.checkpoint ? "" : "Main hall";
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

function outsidePlaces(nav: AirportNav, zones: readonly Fit[]): PlaceMatch[] {
  const at = zones.flatMap((f) => {
    const cp = checkpointZone(nav, f.zone);
    return cp ? [{ ...landsidePlace(cp, 20 + f.score), isOther: f.isOther }] : [];
  });
  if (at.length) return at;
  const checkpoints = nav.zones.filter((z) => z.checkpoint);
  if (checkpoints.length === 1) return [landsidePlace(checkpoints[0], 20)];
  return [landsidePlace(null, 20), ...(zones.length ? [] : checkpoints.map((z) => landsidePlace(z, 12)))];
}

function loungePlaces(nav: AirportNav, lounges: readonly Lounge[], typed: readonly Thing[], meansLounge: boolean): PlaceMatch[] {
  return lounges.flatMap((l): PlaceMatch[] => {
    const words = loungeWords(l);
    const rest = typed.filter((t) => t.kind !== "word" || !isOneOf(words, t));
    const hits = typed.length - rest.length;
    const zone = hits ? zoneForLounge(nav, l) : null;
    const fit = !zone ? null : rest.every(isKind) ? 0 : zoneScore(zone, rest);
    if (!zone || fit === null) return [];
    const isNamed = loungeName(l).every((w) => typed.some((t) => t.kind === "word" && t.word === w));
    const g = parseGate(gateOf(l) ?? "");
    const outside = l.beforeSecurity ? checkpointZone(nav, zone) : null;
    return [
      {
        value: outside ? `landside:${outside.id}` : g ? `@${zone.id}:${g.label}` : `@${zone.id}`,
        kind: "lounge",
        title: `At ${l.name}`,
        detail: l.location ? `${zone.name} · ${l.location}` : zone.name,
        zone: zone.id,
        score: meansLounge ? fit + 6 * hits + (isNamed ? 3 : 0) : 4 + hits,
      },
    ];
  });
}

function loungesWith(nav: AirportNav, lounges: readonly Lounge[], here: Here, known: readonly Thing[], meansLounge: boolean, places: readonly PlaceMatch[]): PlaceMatch[] {
  const near = loungePlaces(nav, lounges, known, meansLounge);
  if (near.length || !meansLounge || !places.length) return near;
  const top = Math.max(...places.map((p) => p.score));
  const elsewhere = loungePlaces(nav, lounges, known.filter((t) => isInLounges(here, t)), true);
  return elsewhere.map((p) => ({ ...p, score: top }));
}

const bareGates = (nav: AirportNav, typed: readonly Thing[]): PlaceMatch[] =>
  typed
    .flatMap((t) => (t.kind === "name" && t.gate ? [t.gate] : []))
    .flatMap((label) => nav.zones.flatMap((z) => gatesIn(nav, z, label, false).map((g) => gatePlace(nav, z, g, g.prefix ? NUMBER_FIRST : BARE_NUMBER))));

const COMMON_IN_LOUNGES = new Set([..."club business first class air airline airlines airways".split(" "), ...DESCRIBING]);

function knownThings(here: Here, things: readonly Thing[]): Thing[] {
  const isKnown = (t: Thing) => isInPlaces(here, t) || isInLounges(here, t);
  const isCommon = (t: Thing) => t.kind === "word" && isOneOf(COMMON_IN_LOUNGES, t);
  const isBrand = things.some((t) => isInLounges(here, t) && !isCommon(t));
  const isTheClub = things.every(isKnown) && things.some((t) => says(t, "club"));
  return things.filter((t) => isKnown(t) && (isInPlaces(here, t) || isBrand || isTheClub || !isCommon(t)));
}

function placeThings(nav: AirportNav, here: Here, things: readonly Thing[]): Thing[] {
  const typed = things.filter((t) => isInPlaces(here, t));
  const isLost = typed.length < things.length && typed.every(isKind) && !nav.zones.some((z) => isWhole(z, typed));
  return isLost ? [] : typed;
}

function ranked(places: readonly PlaceMatch[]): PlaceMatch[] {
  const seen = new Set<string>();
  return [...places]
    .sort((a, b) => b.score - a.score)
    .filter((p) => {
      const key = `${p.kind === "lounge" ? p.title : ""}${p.value}`;
      return !seen.has(key) && seen.add(key);
    });
}

export function findPlaces(nav: AirportNav, text: string, lounges: readonly Lounge[] = []): PlaceMatch[] {
  if (!clean(text)) return allPlaces(nav);
  const here = hereAt(nav, lounges);
  const inFull = nav.zones.find((z) => withoutGates(z.name) !== z.name && clean(text).includes(clean(z.name)));
  const query = readPlace(inFull ? clean(text).replace(clean(inFull.name), withoutGates(inFull.name)) : text, here);
  const known = knownThings(here, query.things);
  const typed = placeThings(nav, here, query.things);
  const zones = zonesFor(nav, typed).map((f) => (f.zone === inFull ? { ...f, score: f.score + 3 } : f));
  if (query.landside) return ranked(outsidePlaces(nav, zones));

  const places = zones.flatMap((f) => (f.gates.length ? f.gates.map((g) => gatePlace(nav, f.zone, g, f.score)) : [{ ...zonePlace(f.zone, f.score), isOther: f.isOther }]));
  if (places.some((p) => p.kind === "gate")) return ranked(places);
  return ranked([...places, ...bareGates(nav, typed), ...loungesWith(nav, lounges, here, known, query.lounge, places)]);
}

export function clearWinner(places: readonly PlaceMatch[]): PlaceMatch | null {
  if (!places.length) return null;
  const [best] = places;
  const next = places.find((p) => p.value !== best.value);
  return !next || best.score >= next.score + 3 ? best : null;
}

export function placeValue(nav: AirportNav, text: string, lounges: readonly Lounge[] = []): string {
  if (!clean(text)) return "";
  const places = findPlaces(nav, text, lounges);
  const winner = clearWinner(places);
  if (winner) return winner.value;
  const words = text.trim();
  const isTerminal = /^\d$/.test(words) && places.some((p) => p.kind === "zone");
  return isTerminal ? `terminal ${words}` : words;
}

export function resolvePlace(nav: AirportNav, from: string, lounges: readonly Lounge[] = []): OriginResult {
  const direct = resolveOrigin(nav, from.replace(/^\s*gate\s+(?=[a-z]{0,2}\s?-?\d)/i, ""));
  if (direct.ok || direct.reason !== "unknown") return direct;
  const places = findPlaces(nav, from, lounges);
  if (!places.length) return direct;
  const winner = clearWinner(places);
  const best = winner && resolveOrigin(nav, winner.value);
  if (best?.ok) return best;
  const ids = [...new Set(places.filter((p) => p.score >= places[0].score - 2).map((p) => p.zone))];
  const options = nav.zones.filter((z) => ids.includes(z.id));
  return { ok: false, reason: options.length ? "ambiguous" : "unknown", options: options.length ? options : nav.zones, gate: direct.gate };
}
