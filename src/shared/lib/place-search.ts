import type { Lounge } from "@/shared/data/types";
import type { AirportNav, NavZone } from "@/shared/data/airport-nav";
import { gateOf } from "./lounge-directory";
import { clean, isSmall, isType, nameWords, readName, readPlace, withoutGates, type Here, type Name, type Thing, type Word } from "./place-words";
import { isBeforeSecurity, parseGate, resolveOrigin, zoneForLounge, zonesForGate, type OriginResult, type ParsedGate } from "./wayfinding";

/**
 * "Where are you?" in the traveler's own words: "Terminal 4", "T4", "gate B22", "concourse c near gate 12", "TBIT",
 * "before security at terminal 1", "at the Centurion Lounge". place-words.ts reads the words, and this finds the places
 * at an airport that fit them. Each match says what it is and holds the value the page keeps in `?from=`, so a shared
 * link means the same place.
 */

export interface PlaceMatch {
  /** For `?from=`: "B22", "@4", "@4B:B22", "landside" or "landside:4". */
  value: string;
  kind: "gate" | "zone" | "landside" | "lounge";
  title: string;
  /** What tells it apart: the terminal a gate is in, the checkpoint you'd clear. */
  detail: string;
  zone?: string;
  /** Only ranks the matches of one search. One that's 3 ahead is clearly the place (`clearWinner`). */
  score: number;
  /** It doesn't fit what was typed, and is only there to choose instead: the one place that fits may not be the one they mean. */
  isOther?: boolean;
}

/** What a gate that was typed counts, on top of how well its place fits. */
const GATE = 24;
/** What places count that each fit only a part of what was typed: the same, so the page asks which part is right. */
const EITHER = 8;
/** What gate 5 counts for a bare "5": clearly less than Terminal 5 (11), where there is one. */
const BARE_NUMBER = 8;
/** What gate B5 counts for "5B", where there's a Terminal 5 too: about as much, so the page asks. */
const NUMBER_FIRST = 10;

/** What kind of place a name is, which people leave out: "north" for the North Terminal. */
const KINDS = new Set(["terminal", "concourse", "pier", "hall"]);

interface ZoneName {
  names: Name[];
  words: string[];
  /**
   * The letters in it needn't be this place's: one in a lounge's "Concourse H/J" is the zone next door, and a building
   * called "Preembarque C" isn't Terminal C.
   */
  loose: boolean;
}
const isLoose = (text: string, { names, words }: { names: Name[]; words: string[] }) =>
  /\w\/\w/.test(text) || (names.some((x) => x.type === null) && words.some((w) => !KINDS.has(w)));

/** With what's in parentheses and without, as that only explains: "Main terminal (Schengen)" is "Main terminal" to people. */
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
/** The words of a lounge's name, without the gate or the airport's code that some have in it ("The Club ATL"). */
const loungeName = (l: Lounge) => tellingWords(l.name.replace(/\(gate \w+\)/i, "").replace(new RegExp(` ${l.airportCode}$`), ""));
/** All the words it goes by: its network's too, "amex" for the Centurion Lounge, and "club" for The Club. */
function loungeWords(l: Lounge): string[] {
  const words = [...loungeName(l), ...tellingWords(l.network === "centurion" ? "amex" : l.network.replace("-international", ""))];
  return words.includes("theclub") ? [...words, "club"] : words;
}

/** The numbers of the terminals a zone is in with the letters of its halls: "1b" for "Terminal 1", "Pier B". */
function hallsOf(z: NavZone): string[] {
  const names = namesOf(z).flatMap((n) => (n.loose ? [] : n.names.map((x) => x.des)));
  const letters = names.filter((des) => /^[a-z]$/.test(des));
  return names.filter((des) => /^\d$/.test(des)).flatMap((number) => letters.map((letter) => number + letter));
}

/** What the places at an airport are called, for reading what was typed. */
function hereAt(nav: AirportNav, lounges: readonly Lounge[]): Here {
  const all = nav.zones.flatMap(namesOf);
  const written = nav.zones.flatMap((z) => [z.name, ...(z.aliases ?? [])].map(nameWords));
  // "E" is Hartford's East concourse, whose gates only have numbers.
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

/** Words that also just describe ("T4, the main hall"): next to a name, a place without one ranks lower, but still counts. */
const DESCRIBING = new Set("satellite north south east west main central international domestic national schengen nonschengen great head new building".split(" "));
/** Words that say too little alone, even where only one place has them in its name: "main hall", "terminal". */
const VAGUE = [...DESCRIBING, ...KINDS].filter((w) => w !== "satellite");

/** Whether a typed word is one of these, or the start of one: "brad" while it's being typed, "jepp terminal". "South" isn't Southwest. */
const isOneOf = (words: Iterable<string>, { word, last }: Word) =>
  [...words].some((w) => w === word || (word.length >= (last ? 3 : 4) && !DESCRIBING.has(word) && w.startsWith(word)));
/** Whether what was typed is in a place's name at the airport, or in a lounge's. */
const isInPlaces = (here: Here, t: Thing) => t.kind !== "word" || isType(t.word) || isOneOf(here.words, t);
const isInLounges = (here: Here, t: Thing) => t.kind === "word" && isOneOf(here.lounges, t);

/** Whether every word means something at an airport: "t2 gate 22", "centurion", but not "antonio". */
export function knowsWords(nav: AirportNav, text: string, lounges: readonly Lounge[] = []): boolean {
  const here = hereAt(nav, lounges);
  return readPlace(text, here).things.every((t) => isInPlaces(here, t) || isInLounges(here, t));
}

/** Whether a word was typed, on its own or as what a name is ("satellite 5B"). */
const says = (t: Thing, word: string) => (t.kind === "word" ? t.word : t.kind === "name" ? t.type : null) === word;
/** Only a kind of place: "terminal". A satellite is one place. */
const isKind = (t: Thing) => t.kind === "word" && (KINDS.has(t.word) || (isType(t.word) && t.word !== "satellite"));
const isDescribing = (t: Thing) => t.kind === "word" && DESCRIBING.has(t.word);

/** Whether a typed name (`t`) is the kind of place that `x` in the name `n` is: "satellite E" is "Concourse E satellite". */
const sameType = (n: ZoneName, x: Name, t: Name) =>
  x.type === null || t.type === null || x.type === t.type || (t.type === "satellite" && n.words.includes("satellite"));

/** How well a name in our data (`x` in `n`) goes by a typed one that's written the same. */
function fitOf(n: ZoneName, x: Name, t: Name): number {
  if (n.loose) return 3;
  if (sameType(n, x, t)) return t.type ? 10 : 8;
  // Terminals and concourses get mixed up ("terminal B" for Denver's Concourse B), but "satellite 3" isn't Terminal 3.
  return t.type === "satellite" && x.type === "terminal" && /^\d$/.test(t.des) ? 0 : 6;
}

/** How well a zone goes by a typed name (0: it doesn't). */
function nameFit(z: NavZone, t: Name): number {
  const fits = namesOf(z).flatMap((n) => n.names.filter((x) => x.des === t.des).map((x) => fitOf(n, x, t)));
  // Gates' letters are names too.
  const byLetter = /^[a-z]/.test(t.des) && (z.id.toLowerCase() === t.des || (z.gates ?? []).some((r) => r.prefix.toLowerCase() === t.des));
  return Math.max(byLetter ? 6 : 0, ...fits);
}

/** How well a zone goes by a typed word (0: it doesn't). */
function wordFit(z: NavZone, t: Word): number {
  const names = namesOf(z);
  const words = names.flatMap((n) => n.words);
  if (isType(t.word) || KINDS.has(t.word)) return words.includes(t.word) || names.some((n) => n.names.some((x) => x.type === t.word)) ? 2 : 0;
  return words.includes(t.word) ? 6 : isOneOf(words, t) ? 5 : 0;
}

/** Whether all of one of its names was typed ("T4", "TBIT", "food court"), so this is exactly the place they mean. */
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

/** What a zone loses for a describing word it hasn't in its name. A satellite is reached from inside, so it's no place with a checkpoint. */
const missing = (z: NavZone, t: Thing) => (says(t, "satellite") && z.checkpoint ? 8 : 4);

/** How well a zone fits the names and words typed, or null when one of them is somewhere else. */
function zoneScore(z: NavZone, typed: readonly Thing[]): number | null {
  const isNamed = typed.some((t) => t.kind === "name");
  const whole = isWhole(z, typed);
  let score = whole ? 3 : 0;
  for (const t of typed) {
    if (t.kind === "gate") continue;
    const fit = t.kind === "name" ? nameFit(z, t) : wordFit(z, t);
    if (fit) score += fit;
    // "Qantas international" doesn't name the Qantas domestic terminal, so there it isn't.
    else if ((isNamed || whole) && isDescribing(t)) score -= missing(z, t);
    else if (!isKind(t)) return null;
  }
  // "Terminal 1 north" may be the north end of Haneda's Terminal 1 as well as its North Satellite.
  if (isNamed && namesOf(z).some((n) => n.words.includes("satellite")) && !typed.some((t) => says(t, "satellite"))) score -= 6;
  return isNamed ? Math.max(1, score) : score > 0 ? score : null;
}

/**
 * The letters a zone's gates could have when only a number was typed, as people in Concourse B often do. Those they named
 * come first ("T4 B, gate 12"). 123 is only B123 where our data says how far the numbers go: it's more often a flight's.
 */
function lettersFor(z: NavZone, number: string, typed: readonly Thing[]): string[] {
  const letters = (z.gates ?? []).filter((r) => number.length < 3 || r.to !== undefined).map((r) => r.prefix);
  const named = letters.filter((p) => typed.some((t) => t.kind === "name" && t.des === p.toLowerCase()));
  return [...new Set(named.length ? named : letters)];
}

/** The gates in a zone that a typed one could be: gate 22, B22 for "22B", and B22 for "22" as well when `lettered`. */
function gatesIn(nav: AirportNav, z: NavZone, label: string, lettered: boolean, typed: readonly Thing[] = []): ParsedGate[] {
  const [, prefix, number, after] = /^([a-z]{0,2})(\d{1,3})([a-z]?)$/.exec(label) ?? [];
  const here = (letters: string[]) => letters.flatMap((l) => parseGate(`${l}${number}`) ?? []).filter((g) => zonesForGate(nav, g).includes(z));
  if (prefix) return here([prefix]);
  if (lettered) return here(lettersFor(z, number, typed));
  // Where gates have no letter in front, the one after it is on the sign as well ("Gate 25B").
  const turned = here([after]);
  return turned.length ? turned : here([""]);
}

/** A word that says too little alone, or the start of one that's still being typed ("dom"). */
const isVague = (t: Thing) => t.kind === "word" && VAGUE.some((w) => w === t.word || (t.last && w.startsWith(t.word)));

interface Fit {
  zone: NavZone;
  score: number;
  /** The gates in it that were typed. */
  gates: ParsedGate[];
  /** As in PlaceMatch. */
  isOther?: boolean;
}

/** The zones that fit everything typed, or else those that fit a part of it. */
function zonesFor(nav: AirportNav, typed: readonly Thing[]): Fit[] {
  if (!typed.length) return [];
  const labels = typed.flatMap((t) => (t.kind === "gate" ? [t.label] : []));
  const rest = typed.filter((t) => t.kind !== "gate");
  for (const lettered of labels.length ? [false, true] : [false]) {
    const found = nav.zones.flatMap((zone): Fit[] => {
      const score = rest.length ? zoneScore(zone, rest) : 0;
      const gates = labels.map((label) => gatesIn(nav, zone, label, lettered, rest));
      if (score === null || gates.some((g) => !g.length)) return [];
      // "Gate 4, B22" is B22: the 4 may be the terminal's.
      const inFull = gates[labels.findIndex((label) => /^[a-z]/.test(label))];
      return [{ zone, score: score + (labels.length ? GATE : 0), gates: inFull ?? gates[0] ?? [] }];
    });
    if (!found.length) continue;
    const isSure = found.length > 1 || isWhole(found[0].zone, typed) || !typed.every(isVague);
    return isSure ? found : withTheRest(nav, found[0]);
  }
  return zonesForParts(nav, typed);
}

/** The one place found, and all the others just below it, so the page asks. */
function withTheRest(nav: AirportNav, found: Fit): Fit[] {
  const others = nav.zones.filter((zone) => zone !== found.zone);
  return [found, ...others.map((zone) => ({ zone, score: found.score - 1, gates: [], isOther: true }))];
}

/** The zones with a gate that was typed. */
const zonesWithGate = (nav: AirportNav, label: string): Fit[] =>
  nav.zones.map((zone) => ({ zone, score: EITHER, gates: gatesIn(nav, zone, label, false) })).filter((f) => f.gates.length);

/** For what no one place has ("concourse B gate C32"): the places of each part, as any of them could be the slip. */
function zonesForParts(nav: AirportNav, typed: readonly Thing[]): Fit[] {
  const isAtGate = typed.some((t) => t.kind === "gate" && zonesWithGate(nav, t.label).length > 0);
  const isOnlyWords = typed.every((t) => t.kind === "word");
  const found = typed.flatMap((t): Fit[] => {
    if (t.kind === "gate") return zonesWithGate(nav, t.label);
    if (isKind(t) || (isDescribing(t) && !isOnlyWords)) return [];
    const fits = nav.zones.map((zone) => ({ zone, score: zoneScore(zone, [t]) ?? 0 })).filter((f) => f.score);
    const best = Math.max(...fits.map((f) => f.score));
    const near = fits.filter((f) => f.score >= best - 3).sort((a, b) => b.score - a.score);
    // "C12 near the Mall": a place without gates of its own is only what the gate is near.
    if (isAtGate && near.every(({ zone }) => !zone.gates?.length)) return [];
    return near.map(({ zone }) => ({ zone, score: EITHER, gates: [] }));
  });
  // "Terminal 7 gate 12", where there's no Terminal 7: ask, rather than go by the gate alone.
  const isNowhere = typed.some((t) => t.kind === "name" && !nav.zones.some((z) => nameFit(z, t)));
  return isNowhere && found.length === 1 ? withTheRest(nav, found[0]) : found;
}

/**
 * Where you are when you're before security at a zone: the one with its checkpoint, or null (Concourse A of JFK's
 * Terminal 4 has none). In a public building (Singapore's Jewel) you always are.
 */
export const checkpointZone = (nav: AirportNav, zone: NavZone): NavZone | null => {
  if (zone.checkpoint || zone.outside) return zone;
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

/** The gates in a zone, as signs give them: "Gates B1–B49", "Gates A and B", or nothing when they aren't known. */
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

/** Every place to start from, for when nothing is typed yet. */
export const allPlaces = (nav: AirportNav): PlaceMatch[] => [...nav.zones.map((z) => zonePlace(z)), landsidePlace(null, 1)];

/** Before security at the zones that were typed, or anywhere, followed by each checkpoint. */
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

/** "At the Centurion Lounge": next to a lounge that was typed, in the terminal typed with it if there was one. */
function loungePlaces(nav: AirportNav, lounges: readonly Lounge[], typed: readonly Thing[], meansLounge: boolean): PlaceMatch[] {
  return lounges.flatMap((l): PlaceMatch[] => {
    const words = loungeWords(l);
    const rest = typed.filter((t) => t.kind !== "word" || !isOneOf(words, t));
    const hits = typed.length - rest.length;
    const zone = hits ? zoneForLounge(nav, l) : null;
    // "Delta terminal" is by its lounge, whether or not there are terminals here.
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
        // "Delta terminal 4" is the airline's terminal before it's the lounge.
        score: meansLounge ? fit + 6 * hits + (isNamed ? 3 : 0) : 4 + hits,
      },
    ];
  });
}

/**
 * The lounges typed, for a list that has `places` in it. When none is where they said ("Centurion Lounge terminal 1", and
 * it's in Terminal 4), either could be the slip, so the lounge counts as much as the place.
 */
function loungesWith(nav: AirportNav, lounges: readonly Lounge[], here: Here, known: readonly Thing[], meansLounge: boolean, places: readonly PlaceMatch[]): PlaceMatch[] {
  const near = loungePlaces(nav, lounges, known, meansLounge);
  if (near.length || !meansLounge || !places.length) return near;
  const top = Math.max(...places.map((p) => p.score));
  const elsewhere = loungePlaces(nav, lounges, known.filter((t) => isInLounges(here, t)), true);
  return elsewhere.map((p) => ({ ...p, score: top }));
}

/** Gate 5 for a bare "5", which is Terminal 5 first, or B5 for "5B". */
const bareGates = (nav: AirportNav, typed: readonly Thing[]): PlaceMatch[] =>
  typed
    .flatMap((t) => (t.kind === "name" && t.gate ? [t.gate] : []))
    .flatMap((label) => nav.zones.flatMap((z) => gatesIn(nav, z, label, false).map((g) => gatePlace(nav, z, g, g.prefix ? NUMBER_FIRST : BARE_NUMBER))));

/** Words many lounges have in their names, which don't say whose it is ("Mera Business Lounge (International)"). */
const COMMON_IN_LOUNGES = new Set([..."club business first class air airline airlines airways".split(" "), ...DESCRIBING]);

/** What was typed, without the words nothing here is called ("near Starbucks"). */
function knownThings(here: Here, things: readonly Thing[]): Thing[] {
  const isKnown = (t: Thing) => isInPlaces(here, t) || isInLounges(here, t);
  const isCommon = (t: Thing) => t.kind === "word" && isOneOf(COMMON_IN_LOUNGES, t);
  const isBrand = things.some((t) => isInLounges(here, t) && !isCommon(t));
  // "United Club" isn't the Delta Sky Club of an airport that has no other, but "club" alone is The Club.
  const isTheClub = things.every(isKnown) && things.some((t) => says(t, "club"));
  return things.filter((t) => isKnown(t) && (isInPlaces(here, t) || isBrand || isTheClub || !isCommon(t)));
}

/** What's left to find a place by. Only "terminal", of "United terminal", is nothing, unless it's a place's whole name ("Satellite"). */
function placeThings(nav: AirportNav, here: Here, things: readonly Thing[]): Thing[] {
  const typed = things.filter((t) => isInPlaces(here, t));
  const isLost = typed.length < things.length && typed.every(isKind) && !nav.zones.some((z) => isWhole(z, typed));
  return isLost ? [] : typed;
}

/** Best first, each place once. */
function ranked(places: readonly PlaceMatch[]): PlaceMatch[] {
  const seen = new Set<string>();
  return [...places]
    .sort((a, b) => b.score - a.score)
    .filter((p) => {
      const key = `${p.kind === "lounge" ? p.title : ""}${p.value}`;
      return !seen.has(key) && seen.add(key);
    });
}

/** Places that match what the traveler typed, best first. */
export function findPlaces(nav: AirportNav, text: string, lounges: readonly Lounge[] = []): PlaceMatch[] {
  if (!clean(text)) return allPlaces(nav);
  const here = hereAt(nav, lounges);
  // Typed as we write it ("Terminal 1, gates 10–38"), the numbers are in the name: they aren't gates to start from.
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

/** The one place that clearly fits what was typed best, or null when it could be more than one (or none). */
export function clearWinner(places: readonly PlaceMatch[]): PlaceMatch | null {
  if (!places.length) return null;
  const [best] = places;
  // Two lounges by the same gate are one place to start from.
  const next = places.find((p) => p.value !== best.value);
  return !next || best.score >= next.score + 3 ? best : null;
}

/**
 * What `?from=` gets for what was typed when the visitor leaves the box: the value of the place it clearly means, else
 * words the page can ask about. "" for nothing. A bare number that could be a terminal comes back as "terminal 5",
 * because a number alone in the address is a gate (old links like ?from=5 keep meaning gate 5).
 */
export function placeValue(nav: AirportNav, text: string, lounges: readonly Lounge[] = []): string {
  if (!clean(text)) return "";
  const places = findPlaces(nav, text, lounges);
  const winner = clearWinner(places);
  if (winner) return winner.value;
  const words = text.trim();
  const isTerminal = /^\d$/.test(words) && places.some((p) => p.kind === "zone");
  return isTerminal ? `terminal ${words}` : words;
}

/**
 * Where the traveler is, from what's in `?from=` or what they typed: the values places hold resolve as they are, and
 * plain words go through the search when one place clearly fits best.
 */
export function resolvePlace(nav: AirportNav, from: string, lounges: readonly Lounge[] = []): OriginResult {
  // "gate b35" is B35.
  const direct = resolveOrigin(nav, from.replace(/^\s*gate\s+(?=[a-z]{0,2}\s?-?\d)/i, ""));
  // A gate in two terminals stays that gate: "5" in an address never becomes Terminal 5.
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
