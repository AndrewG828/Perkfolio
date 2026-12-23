import type { Lounge } from "@/shared/data/types";
import type { AirportNav, NavZone } from "@/shared/data/airport-nav";
import { gateOf } from "./lounge-directory";
import { clean, isSmall, isType, nameWords, readName, readPlace, withoutGates, type Here, type Name, type Thing, type Word } from "./place-words";
import { parseGate, resolveOrigin, zoneForLounge, zonesForGate, type OriginResult, type ParsedGate } from "./wayfinding";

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
}

/** What a gate that was typed counts, on top of how well its place fits. */
const GATE = 24;
/** What places count that each fit only a part of what was typed: the same, so the page asks which part is right. */
const EITHER = 8;
/** What gate 5 counts for a bare "5": clearly less than Terminal 5 (11), where there is one. */
const BARE_NUMBER = 8;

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

/** What the places at an airport are called, for reading what was typed. */
function hereAt(nav: AirportNav, lounges: readonly Lounge[]): Here {
  const all = nav.zones.flatMap(namesOf);
  const written = nav.zones.flatMap((z) => [z.name, ...(z.aliases ?? [])].map(nameWords));
  // "E" is Hartford's East concourse, whose gates only have numbers.
  const letterIds = nav.zones.map((z) => z.id.toLowerCase()).filter((id) => /^[a-z]$/.test(id));
  const halls = all.flatMap((n) => {
    const [numbers, letters] = [/^\d$/, /^[a-z]$/].map((kind) => n.names.map((x) => x.des).filter((des) => kind.test(des)));
    return n.loose ? [] : numbers.flatMap((number) => letters.map((letter) => number + letter));
  });
  return {
    names: new Set([...all.flatMap((n) => n.names.map((x) => x.des)), ...letterIds]),
    halls: new Set(halls),
    prefixes: new Set(nav.zones.flatMap((z) => (z.gates ?? []).map((r) => r.prefix.toLowerCase()))),
    words: new Set(all.flatMap((n) => n.words)),
    afterA: new Set(written.flatMap((words) => words.filter((_, i) => words[i - 1] === "a"))),
    lounges: new Set(lounges.flatMap(loungeWords)),
  };
}

/** Whether a typed word is one of these, or the start of one: "brad" while it's being typed, "jepp terminal". */
const isOneOf = (words: Iterable<string>, { word, last }: Word) => [...words].some((w) => w === word || (word.length >= (last ? 2 : 4) && w.startsWith(word)));
/** Whether what was typed is in a place's name at the airport, or in a lounge's. */
const isInPlaces = (here: Here, t: Thing) => t.kind !== "word" || isType(t.word) || isOneOf(here.words, t);
const isInLounges = (here: Here, t: Thing) => t.kind === "word" && isOneOf(here.lounges, t);

/** Whether every word means something at an airport: "t2 gate 22", "centurion", but not "antonio". */
export function knowsWords(nav: AirportNav, text: string, lounges: readonly Lounge[] = []): boolean {
  const here = hereAt(nav, lounges);
  return readPlace(text, here).things.every((t) => isInPlaces(here, t) || isInLounges(here, t));
}

/** Words that also just describe ("the north end", "main hall"): a place without one ranks lower, but still counts. */
const DESCRIBING = new Set("satellite north south east west main central international domestic national hall great head new building".split(" "));
const isTypeWord = (t: Thing) => t.kind === "word" && isType(t.word);
const isDescribing = (t: Thing) => t.kind === "word" && DESCRIBING.has(t.word);

/** Whether a typed name (`t`) is the kind of place that `x` in the name `n` is: "satellite E" is "Concourse E satellite". */
const sameType = (n: ZoneName, x: Name, t: Name) =>
  x.type === null || t.type === null || x.type === t.type || (t.type === "satellite" && n.words.includes("satellite"));

/** How well a zone goes by a typed name (0: it doesn't). */
function nameFit(z: NavZone, t: Name): number {
  // Terminals and concourses get mixed up ("terminal B" for Denver's Concourse B), and gates' letters are names too.
  const fits = namesOf(z).flatMap((n) => n.names.filter((x) => x.des === t.des).map((x) => (n.loose ? 3 : !sameType(n, x, t) ? 6 : t.type ? 10 : 8)));
  const byLetter = z.id.toLowerCase() === t.des || (z.gates ?? []).some((r) => r.prefix.toLowerCase() === t.des);
  return Math.max(byLetter ? 6 : 0, ...fits);
}

/** How well a zone goes by a typed word (0: it doesn't). */
function wordFit(z: NavZone, t: Word): number {
  const names = namesOf(z);
  const words = names.flatMap((n) => n.words);
  if (isType(t.word)) return words.includes(t.word) || names.some((n) => n.names.some((x) => x.type === t.word)) ? 3 : 0;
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

/** How well a zone fits the names and words typed, or null when one of them is somewhere else. */
function zoneScore(z: NavZone, typed: readonly Thing[]): number | null {
  let score = 0;
  for (const t of typed) {
    if (t.kind === "gate") continue;
    const fit = t.kind === "name" ? nameFit(z, t) : wordFit(z, t);
    if (!fit && !isTypeWord(t) && !isDescribing(t)) return null;
    score += fit || (isDescribing(t) ? -4 : 0);
  }
  if (isWhole(z, typed)) score += 3;
  return typed.some((t) => t.kind === "name") ? Math.max(1, score) : score > 0 ? score : null;
}

/**
 * The gates in a zone that a typed one could be: "22" is gate 22, or B22 where the gates have letters (`lettered`),
 * because people in Concourse B often leave the letter out.
 */
function gatesIn(nav: AirportNav, z: NavZone, label: string, lettered: boolean): ParsedGate[] {
  const [, prefix, number] = /^([a-z]{0,2})(\d{1,3})[a-z]?$/.exec(label) ?? [];
  const prefixes = lettered && !prefix ? new Set((z.gates ?? []).map((r) => r.prefix)) : [prefix];
  return [...prefixes].flatMap((p) => parseGate(`${p}${number}`) ?? []).filter((g) => zonesForGate(nav, g).includes(z));
}

/** Words that may be true of other places too, even where only one has them in its name: "domestic", "terminal". */
const VAGUE = new Set(["domestic", "international", "terminal", "concourse", "pier"]);
const isVague = (t: Thing) => t.kind === "word" && VAGUE.has(t.word);
/** "Satellite 3" where Terminal 3 isn't called a satellite, so it's only a guess. (A letter or "5B" is only one place's.) */
const isNoSatellite = (z: NavZone, t: Thing) => t.kind === "name" && t.type === "satellite" && /^\d$/.test(t.des) && !wordFit(z, { kind: "word", word: "satellite" });

interface Fit {
  zone: NavZone;
  score: number;
  /** The gates in it that were typed. */
  gates: ParsedGate[];
}

/** The zones that fit everything typed, or else those that fit a part of it. */
function zonesFor(nav: AirportNav, typed: readonly Thing[]): Fit[] {
  if (!typed.length) return [];
  const labels = typed.flatMap((t) => (t.kind === "gate" ? [t.label] : []));
  const rest = typed.filter((t) => t.kind !== "gate");
  for (const lettered of labels.length ? [false, true] : [false]) {
    const found = nav.zones.flatMap((zone): Fit[] => {
      const score = rest.length ? zoneScore(zone, rest) : 0;
      const gates = labels.map((label) => gatesIn(nav, zone, label, lettered));
      if (score === null || gates.some((g) => !g.length)) return [];
      return [{ zone, score: score + (labels.length ? GATE : 0), gates: gates[0] ?? [] }];
    });
    if (!found.length) continue;
    const [{ zone }] = found;
    const isSure = found.length > 1 || isWhole(zone, typed) || !typed.every((t) => isVague(t) || isNoSatellite(zone, t));
    return isSure ? found : withTheRest(nav, found[0]);
  }
  return zonesForParts(nav, typed);
}

/** The one place found, and all the others just below it, so the page asks. */
const withTheRest = (nav: AirportNav, found: Fit): Fit[] => [found, ...nav.zones.filter((zone) => zone !== found.zone).map((zone) => ({ zone, score: found.score - 1, gates: [] }))];

/** The zones with a gate that was typed. */
const zonesWithGate = (nav: AirportNav, label: string): Fit[] => nav.zones.map((zone) => ({ zone, score: EITHER, gates: gatesIn(nav, zone, label, false) })).filter((f) => f.gates.length);

/** For what no one place has ("concourse B gate C32"): the places of each part, as any of them could be the slip. */
function zonesForParts(nav: AirportNav, typed: readonly Thing[]): Fit[] {
  const isAtGate = typed.some((t) => t.kind === "gate" && zonesWithGate(nav, t.label).length > 0);
  const found = typed.flatMap((t): Fit[] => {
    if (t.kind === "gate") return zonesWithGate(nav, t.label);
    if (isTypeWord(t) || isDescribing(t)) return [];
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

/** The checkpoint you'd go through from outside in a zone, or null (Concourse A of JFK's Terminal 4 has none). */
const checkpointZone = (nav: AirportNav, zone: NavZone): NavZone | null => {
  if (zone.checkpoint) return zone;
  const near = nav.links.filter((l) => l.a === zone.id || l.b === zone.id).map((l) => nav.zones.find((z) => z.id === (l.a === zone.id ? l.b : l.a)));
  return near.find((z) => z?.checkpoint) ?? null;
};

export const zonePlace = (z: NavZone, score = 1): PlaceMatch => ({ value: `@${z.id}`, kind: "zone", title: z.name, detail: gateRange(z), zone: z.id, score });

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
    return cp ? [landsidePlace(cp, 20 + f.score)] : [];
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
    const fit = !zone ? null : rest.every(isTypeWord) ? 0 : zoneScore(zone, rest);
    if (!zone || fit === null) return [];
    const isNamed = loungeName(l).every((w) => typed.some((t) => t.kind === "word" && t.word === w));
    const g = parseGate(gateOf(l) ?? "");
    return [
      {
        value: g ? `@${zone.id}:${g.label}` : `@${zone.id}`,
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

/** Gate 5 for a bare "5", which is Terminal 5 first. */
const bareGates = (nav: AirportNav, typed: readonly Thing[]): PlaceMatch[] =>
  typed
    .flatMap((t) => (t.kind === "name" && t.gate ? [t.gate] : []))
    .flatMap((label) => nav.zones.flatMap((z) => gatesIn(nav, z, label, false).map((g) => gatePlace(nav, z, g, BARE_NUMBER))));

/**
 * What was typed, without the words nothing here is called ("near Starbucks"). If only "terminal" is left ("United
 * terminal"), that's nothing, unless it's a place's whole name ("Satellite").
 */
function knownThings(nav: AirportNav, here: Here, things: readonly Thing[]): Thing[] {
  const known = things.filter((t) => isInPlaces(here, t) || isInLounges(here, t));
  const isLost = known.length < things.length && known.every(isTypeWord) && !nav.zones.some((z) => isWhole(z, known));
  return isLost ? [] : known;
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
  const known = knownThings(nav, here, query.things);
  const typed = known.filter((t) => isInPlaces(here, t));
  const zones = zonesFor(nav, typed).map((f) => (f.zone === inFull ? { ...f, score: f.score + 3 } : f));
  if (query.landside) return ranked(outsidePlaces(nav, zones));

  const places = zones.flatMap((f) => (f.gates.length ? f.gates.map((g) => gatePlace(nav, f.zone, g, f.score)) : [zonePlace(f.zone, f.score)]));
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
  const isTerminal = /^\d[a-z]?$/i.test(words) && places.some((p) => p.kind === "zone");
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
