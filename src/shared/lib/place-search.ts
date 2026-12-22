import type { Lounge } from "@/shared/data/types";
import type { AirportNav, NavZone } from "@/shared/data/airport-nav";
import { parseGate, resolveOrigin, zoneForLounge, zonesForGate, type OriginResult, type ParsedGate } from "./wayfinding";
import { gateOf } from "./lounge-directory";

/**
 * "Where are you?" in the traveler's own words: "Terminal 4", "T4", "gate B22", "concourse c near gate 12", "TBIT",
 * "before security at terminal 1", "at the Centurion Lounge". Each match says what it is and holds the value the page
 * keeps in `?from=`, so a shared link means the same place.
 */

export interface PlaceMatch {
  /** For `?from=`: "B22", "@4", "@4B:B22", "landside" or "landside:4". */
  value: string;
  kind: "gate" | "zone" | "landside" | "lounge";
  title: string;
  /** What tells it apart: the terminal a gate is in, the checkpoint you'd clear. */
  detail: string;
  zone?: string;
  score: number;
}

type TypeWord = "terminal" | "concourse" | "pier" | "satellite" | "gate";
interface Pair {
  type: TypeWord | null;
  des: string;
}
interface Query {
  /** "Terminal 4", "concourse B", or a bare "B" / "4" (no type). */
  pairs: Pair[];
  gate: { label: string; explicit: boolean } | null;
  /** Type words with nothing after them ("terminal", "satellite"). */
  types: TypeWord[];
  words: string[];
  landside: boolean;
}

const NUMBER_WORDS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9" };
const TYPE_WORDS: Record<string, TypeWord> = {
  terminal: "terminal",
  terminals: "terminal",
  term: "terminal",
  tml: "terminal",
  trml: "terminal",
  concourse: "concourse",
  concourses: "concourse",
  conc: "concourse",
  con: "concourse",
  pier: "pier",
  piers: "pier",
  satellite: "satellite",
  sat: "satellite",
  gate: "gate",
  gates: "gate",
  gt: "gate",
};
const FILLER = new Set(
  "i im ive am at in the my is on near nearby by beside next to close around here currently now right just of off standing sitting waiting from located inside area side and or with for go going get closest nearest lounge lounges by airport where what m past after through airside post cleared already".split(" "),
);
/** Words that put you before security, unless they follow "after", "past" or "through". */
const LANDSIDE =
  /\b(before|pre|not (?:yet )?(?:through|past)|haven ?t cleared|outside|landside|check ?in|checkin|check in desks?|curb|curbside|kerb|drop ?off|dropoff|pick ?up|ticketing|ticket counters?|ticket hall|lobby|entrance|front doors?|bag(?:gage)? claim|bag(?:gage)? drop|arrivals|parking|garage|taxi|uber|lyft|rideshare|train station|subway|airtrain|public side)\b/;
const SECURITY = /\b(security|tsa|checkpoint|check ?point|pre ?check|clear lane|screening)\b/g;
const AIRSIDE = /\b(after|past|through|cleared|post|airside|beyond)\b/;

const clean = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f’']/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Splits text into the pieces a place is named by. */
export function readPlace(text: string): Query {
  let s = clean(text);
  const airside = AIRSIDE.test(s);
  const hasSecurity = s.search(SECURITY) >= 0;
  // "outside gate B22" is a place by the gate; "outside" alone, or "outside security", is before security.
  const outsideGate = /\boutside (?:of )?(?:gate|the gate|[a-z]{0,2} ?\d)/.test(s);
  const landside = !airside && ((LANDSIDE.test(s) && !outsideGate) || hasSecurity);
  s = s
    .replace(SECURITY, " ")
    .replace(new RegExp(LANDSIDE.source, "g"), (w) => (landside || w === "outside" ? " " : w))
    .replace(/\s+/g, " ")
    .trim();
  const tokens = s
    .split(" ")
    .filter(Boolean)
    .map((t) => NUMBER_WORDS[t] ?? t);
  const q: Query = { pairs: [], gate: null, types: [], words: [], landside };
  /** The gate so far is only the "T2" of a terminal, so a number after it is the gate ("T2 81"). */
  let half = false;
  const isDes = (t: string | undefined) => t !== undefined && /^(?:[a-z]|\d{1,3}[a-z]?|[a-z]\d{1,3}[a-z]?)$/.test(t);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const next = tokens[i + 1];
    const only = tokens.length === 1;
    // A type word, whole or half typed ("term", "conco").
    const type = TYPE_WORDS[t] ?? (t.length >= 3 && i === tokens.length - 1 ? (["terminal", "concourse", "satellite", "gate"] as const).find((w) => w.startsWith(t)) : undefined);
    if (type === "gate") {
      // "gate b22", "gate b 22", "gate 22".
      if (/^[a-z]{1,2}$/.test(next ?? "") && /^\d{1,3}[a-z]?$/.test(tokens[i + 2] ?? "") && !TYPE_WORDS[next!]) {
        q.gate = { label: next! + tokens[i + 2], explicit: true };
        i += 2;
      } else if (/^[a-z]{0,2}\d{1,3}[a-z]?$/.test(next ?? "")) {
        q.gate = { label: next!, explicit: true };
        i++;
      } else if (/^[a-z]$/.test(next ?? "")) {
        q.pairs.push({ type: null, des: next! });
        i++;
      } else if (q.pairs.length === 0 && !next) q.types.push("gate");
      continue;
    }
    if (type) {
      if (isDes(next) && next !== undefined) {
        // "terminal a west" keeps its last word as a word; "terminal 2e" is a name of its own.
        q.pairs.push({ type, des: next });
        i++;
      } else if (q.pairs.some((p) => p.type === null)) q.pairs.find((p) => p.type === null)!.type = type;
      else q.types.push(type);
      continue;
    }
    // "T4" or "t 4": Terminal 4, or gate T4 where there's a Concourse T (Atlanta).
    const t4 = /^t(\d{1,2}[a-z]?)$/.exec(t === "t" && /^\d{1,2}[a-z]?$/.test(next ?? "") ? t + next : t);
    if (t4) {
      q.pairs.push({ type: "terminal", des: t4[1] });
      if (!q.gate) {
        q.gate = { label: `t${t4[1]}`, explicit: false };
        half = true;
      }
      if (t === "t") i++;
      continue;
    }
    if (/^[a-z]{1,2}\d{1,3}[a-z]?$/.test(t)) {
      q.gate = { label: t, explicit: true };
      continue;
    }
    if (/^[a-z]$/.test(t) && /^\d{1,3}[a-z]?$/.test(next ?? "") && !(t === "a" && i > 0 && !TYPE_WORDS[tokens[i - 1]] && FILLER.has(tokens[i - 1]))) {
      q.gate = { label: t + next, explicit: true };
      i++;
      continue;
    }
    if (/^\d{1,3}[a-z]?$/.test(t)) {
      if (t.length <= 2 || /[a-z]$/.test(t)) q.pairs.push({ type: null, des: t });
      if (!q.gate || half) q.gate = { label: t, explicit: false };
      half = false;
      continue;
    }
    if (/^[a-z]$/.test(t)) {
      // "a" is usually just a word, but "a gates" and a lone "a" are Concourse A.
      if (t !== "a" || only || TYPE_WORDS[next ?? ""]) q.pairs.push({ type: null, des: t });
      continue;
    }
    if (!FILLER.has(t)) q.words.push(t);
  }
  return q;
}

interface ZoneName {
  pairs: Pair[];
  words: string[];
  /** The whole name is one pair ("Terminal 4"), so asking for that pair means exactly this. */
  exact: boolean;
}

const zoneNames = new WeakMap<NavZone, ZoneName[]>();
function namesOf(z: NavZone): ZoneName[] {
  let names = zoneNames.get(z);
  if (!names) {
    names = [z.name, ...(z.terminals ?? []), ...(z.aliases ?? [])].map((n) => {
      const q = readPlace(n);
      return { pairs: q.pairs, words: [...q.words, ...q.types], exact: q.pairs.length === 1 && !q.words.length };
    });
    zoneNames.set(z, names);
  }
  return names;
}

/** How well a zone fits what was typed (0: it doesn't). */
function zoneScore(z: NavZone, q: Query): number {
  const names = namesOf(z);
  const prefixes = new Set((z.gates ?? []).map((r) => r.prefix.toLowerCase()).filter(Boolean));
  let score = 0;
  for (const p of q.pairs) {
    const same = names.filter((n) => n.pairs.some((x) => x.des === p.des && (p.type === null || x.type === p.type || x.type === null)));
    if (same.length) score += (p.type ? 10 : 8) + (same.some((n) => n.exact) ? 3 : 0) + (z.id.toLowerCase() === p.des ? 1 : 0);
    // Terminals and concourses get mixed up ("terminal B" for Denver's Concourse B).
    else if (z.id.toLowerCase() === p.des || prefixes.has(p.des) || names.some((n) => n.pairs.some((x) => x.des === p.des))) score += 6;
    else return 0;
  }
  for (const t of q.types) {
    if (names.some((n) => n.pairs.some((p) => p.type === t) || n.words.includes(t))) score += 2;
    else return 0;
  }
  let missed = 0;
  for (const w of q.words) {
    const hit = names.some((n) => n.words.includes(w)) ? 6 : w.length >= 2 && names.some((n) => n.words.some((x) => x.startsWith(w))) ? 5 : 0;
    if (hit) score += hit;
    else missed++;
  }
  return score > 0 ? Math.max(0, score - 4 * missed) : 0;
}

const gateTitle = (g: ParsedGate) => `Gate ${g.label}`;

/** The checkpoint you'd go through from outside in a zone, or null (Concourse A of JFK's Terminal 4 has none). */
const checkpointZone = (nav: AirportNav, zone: NavZone): NavZone | null => {
  if (zone.checkpoint) return zone;
  const near = nav.links.filter((l) => l.a === zone.id || l.b === zone.id).map((l) => nav.zones.find((z) => z.id === (l.a === zone.id ? l.b : l.a)));
  return near.find((z) => z?.checkpoint) ?? null;
};

export const zonePlace = (z: NavZone, score = 1): PlaceMatch => ({ value: `@${z.id}`, kind: "zone", title: z.name, detail: gateRange(z), zone: z.id, score });

/** The gates in a zone, as signs give them: "Gates B1–B49", "Gates A and B", or nothing when they aren't known. */
export function gateRange(z: NavZone): string {
  const rules = z.gates ?? [];
  if (!rules.length) return z.checkpoint ? "" : "Main hall";
  const parts = rules.map((r) => {
    if (r.from === undefined || r.to === undefined) return r.prefix;
    return `${r.prefix}${r.from}–${r.prefix}${r.to}`;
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

/** Places that match what the traveler typed, best first. */
export function findPlaces(nav: AirportNav, text: string, lounges: readonly Lounge[] = []): PlaceMatch[] {
  if (!clean(text)) return allPlaces(nav);
  const q = readPlace(text);
  const out: PlaceMatch[] = [];
  const zones = nav.zones.map((z) => ({ z, s: zoneScore(z, q) })).filter((x) => x.s > 0);

  if (q.landside) {
    const seen = new Set<string>();
    for (const { z, s } of zones) {
      const cp = checkpointZone(nav, z);
      if (cp && !seen.has(cp.id)) {
        seen.add(cp.id);
        out.push(landsidePlace(cp, 20 + s));
      }
    }
    const checkpoints = nav.zones.filter((z) => z.checkpoint);
    if (!out.length) out.push(landsidePlace(checkpoints.length === 1 ? checkpoints[0] : null, 20));
    if (!zones.length && checkpoints.length > 1) out.push(...checkpoints.map((z) => landsidePlace(z, 12)));
    return out.sort((a, b) => b.score - a.score);
  }

  if (q.gate) {
    const digits = q.gate.label.replace(/[a-z]$/, "");
    const typed = parseGate(digits) ?? parseGate(q.gate.label);
    // The zones named along with the gate ("terminal 4 gate b32"), without the bare number standing for both.
    const named = q.pairs.filter((p) => !(p.type === null && p.des === q.gate!.label));
    const context = named.length || q.words.length ? nav.zones.filter((z) => zoneScore(z, { ...q, pairs: named }) > 0) : [];
    if (typed) {
      const found: { z: NavZone; g: ParsedGate; s: number }[] = [];
      const add = (z: NavZone, g: ParsedGate, s: number) => !found.some((f) => f.z === z) && found.push({ z, g, s });
      for (const z of zonesForGate(nav, typed)) if (!context.length || context.includes(z)) add(z, typed, 24);
      // "Concourse B gate 22": the letter comes from the concourse.
      if (!typed.prefix)
        for (const z of context)
          for (const r of z.gates ?? []) {
            const g = parseGate(`${r.prefix}${typed.number}`);
            if (g && zonesForGate(nav, g).includes(z)) add(z, g, 23);
          }
      // Zones whose gate numbers aren't known: any of them could have it (but "T4" at JFK is just Terminal 4).
      if (!found.length && (q.gate.explicit || !zones.length)) for (const z of context.length ? context : nav.zones) if (!z.gates?.length && (context.length || nav.zones.every((x) => !x.gates?.length))) add(z, typed, 15);
      // A bare "5" is Terminal 5 where there is one, before gate 5.
      const weak = q.gate.explicit ? 0 : 13;
      for (const { z, g, s } of found)
        out.push({
          value: found.length === 1 && zonesForGate(nav, g).length === 1 ? g.label : `@${z.id}:${g.label}`,
          kind: "gate",
          title: gateTitle(g),
          detail: z.name,
          zone: z.id,
          score: s - weak,
        });
    }
  }
  if (!q.gate?.explicit || !out.length) out.push(...zones.map(({ z, s }) => zonePlace(z, s)));
  // A gate that isn't in the terminal they named: either could be the slip, so offer both.
  const g = q.gate && (q.gate.explicit || !out.length) && !out.some((p) => p.kind === "gate") ? parseGate(q.gate.label.replace(/[a-z]$/, "")) : null;
  const homes = g ? zonesForGate(nav, g) : [];
  if (g && homes.length) {
    const named = q.pairs.filter((p) => !(p.type === null && p.des === q.gate!.label));
    if (!out.length && (named.length || q.words.length)) out.push(...nav.zones.filter((z) => zoneScore(z, { ...q, pairs: named }) > 0).map((z) => zonePlace(z, 8)));
    const score = Math.max(8, ...out.map((p) => p.score));
    for (const z of homes) out.push({ value: homes.length === 1 ? g.label : `@${z.id}:${g.label}`, kind: "gate", title: gateTitle(g), detail: z.name, zone: z.id, score });
  }

  // "At the Centurion Lounge": next to one of the lounges.
  if (q.words.length)
    for (const l of lounges) {
      const names = clean(`${l.name} ${l.network}`).split(" ");
      const hits = q.words.filter((w) => w.length >= 3 && names.some((n) => n.startsWith(w))).length;
      const z = hits ? zoneForLounge(nav, l) : null;
      if (!z || hits < q.words.length) continue;
      const g = parseGate(gateOf(l) ?? "");
      out.push({ value: g ? `@${z.id}:${g.label}` : `@${z.id}`, kind: "lounge", title: `At ${l.name}`, detail: l.location ? `${z.name} · ${l.location}` : z.name, zone: z.id, score: 4 + hits });
    }

  const seen = new Set<string>();
  return out
    .sort((a, b) => b.score - a.score)
    .filter((p) => {
      const key = `${p.kind === "lounge" ? p.title : ""}${p.value}`;
      return !seen.has(key) && seen.add(key);
    });
}

/** The one place that clearly fits what was typed best, or null when it could be more than one (or none). */
export function clearWinner(places: readonly PlaceMatch[]): PlaceMatch | null {
  return places.length === 1 || (places.length > 1 && places[0].score >= places[1].score + 3) ? places[0] : null;
}

/**
 * Where the traveler is, from what's in `?from=` or what they typed: the values places hold resolve as they are, and
 * plain words go through the search when one place clearly fits best.
 */
export function resolvePlace(nav: AirportNav, from: string, lounges: readonly Lounge[] = []): OriginResult {
  // "gate b35" is B35.
  const direct = resolveOrigin(nav, from.replace(/^\s*gate\s+(?=[a-z]{0,2}\s?-?\d)/i, ""));
  if (direct.ok || direct.reason === "empty") return direct;
  const places = findPlaces(nav, from, lounges);
  if (!places.length) return direct;
  const winner = clearWinner(places);
  const best = winner && resolveOrigin(nav, winner.value);
  if (best?.ok) return best;
  if (direct.reason !== "unknown") return direct;
  const ids = [...new Set(places.filter((p) => p.score >= places[0].score - 2).map((p) => p.zone))];
  const options = nav.zones.filter((z) => ids.includes(z.id));
  return { ok: false, reason: options.length ? "ambiguous" : "unknown", options: options.length ? options : nav.zones, gate: direct.gate };
}
