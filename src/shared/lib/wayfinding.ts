import type { Lounge } from "@/shared/data/types";
import type { AirportNav, GateRule, LinkMode, NavLink, NavZone } from "@/shared/data/airport-nav";
import { gateOf } from "./lounge-directory";

/**
 * Gate-to-lounge routing over the zone graph in airport-nav.ts. Pure functions: the airport page and tests share them,
 * and they're given the airport's graph (the page gets only its own, not every airport's).
 * Times are estimates; the UI always pairs a route with "follow airport signs".
 */

/** Typical time to clear security, used when a route has to leave and re-enter. */
export const SECURITY_MINUTES = 15;
/** An easy walking pace with a bag, in meters a minute (about 2.6 mph). */
export const WALK_PACE = 70;
/** Walking within a zone when we don't know both gates. */
const ZONE_WALK = 3;
/** Walking through the public hall two zones share, before it's measured. */
const HALL_WALK = 5;
/** The longest walk within a zone that gate numbers are taken to mean, in minutes. */
const LONGEST_ZONE_WALK = 15;

export interface ParsedGate {
  prefix: string;
  number: number;
  label: string;
}

/** "b18", "B 18", "E-11", "64" → { prefix, number }. */
export function parseGate(input: string): ParsedGate | null {
  const m = /^\s*([A-Za-z]{0,2})\s*-?\s*(\d{1,3})\s*$/.exec(input);
  if (!m) return null;
  const prefix = m[1].toUpperCase();
  return { prefix, number: Number(m[2]), label: `${prefix}${Number(m[2])}` };
}

/** Zones a gate could be in (more than one means we need to ask, e.g. JFK gate 5 is in Terminal 1 and 8). */
export function zonesForGate(nav: AirportNav, gate: ParsedGate): NavZone[] {
  return nav.zones.filter((z) =>
    (z.gates ?? []).some(
      (r) => r.prefix === gate.prefix && (r.from === undefined || gate.number >= r.from) && (r.to === undefined || gate.number <= r.to),
    ),
  );
}

/** The zone a lounge is in: by its gate if we know it, otherwise by its terminal name. */
export function zoneForLounge(nav: AirportNav, l: Lounge): NavZone | null {
  const g = gateOf(l);
  if (g) {
    const p = parseGate(g);
    const z = p ? zonesForGate(nav, p) : [];
    if (z.length === 1) return z[0];
  }
  const t = l.terminal.toLowerCase();
  const parts = [t, ...t.split(",").map((s) => s.trim())];
  for (const candidate of parts) {
    const z = nav.zones.find((zone) => (zone.terminals ?? []).some((name) => name.toLowerCase() === candidate));
    if (z) return z;
  }
  return null;
}

/**
 * Where the traveler is starting: a gate (in a zone), or before security, at a terminal if they said which. `at` is an
 * exact spot on the map (tapped, or the phone's location), in the map's meters; without one, or a gate, routes start in
 * the zone's middle.
 */
export type Origin =
  | { kind: "gate"; zone: string; gate?: ParsedGate; at?: [number, number] }
  | { kind: "zone"; zone: string }
  | { kind: "landside"; zone?: string; at?: [number, number] };

/** Whether being in a zone is being before security: a public building (Singapore's Jewel), or a hall where people only check in (Denver's). */
export const isBeforeSecurity = (z: NavZone): boolean => Boolean(z.outside || z.checkIn);

/** The same for a zone by its id. The way then sets off from in there, not from the checkpoint. */
export const startsOutside = (nav: AirportNav, zone: string | undefined): boolean => nav.zones.some((z) => z.id === zone && isBeforeSecurity(z));

/** Starting from an exact spot in a zone: before security in a public building or a check-in hall, past it elsewhere. */
export const originAt = (nav: AirportNav, { zone, gate, at }: { zone: string; gate: ParsedGate | null; at: [number, number] }): Origin =>
  startsOutside(nav, zone) ? { kind: "landside", zone, at } : { kind: "gate", zone, gate: gate ?? undefined, at };

export type StepKind = LinkMode | "security" | "exit" | "landside" | "arrive";

export interface RouteStep {
  kind: StepKind;
  text: string;
  minutes: number;
  caution?: string;
  /** The zone this step ends in, for a walk or ride to another one. */
  to?: string;
  /** The walk from your gate to the first train, bus or walkway. */
  leaving?: boolean;
  /** How a trip outside security is made. */
  by?: LinkMode;
  /** It's a walk through public halls, so the map draws and measures it inside the building. */
  indoors?: boolean;
}

/** How people get between terminals outside security: what the airport's `how` names first. */
export function landsideMode(how: string): LinkMode {
  const at = (re: RegExp) => {
    const i = how.search(re);
    return i < 0 ? Infinity : i;
  };
  const [walk, bus, train] = [at(/\bwalk/i), at(/\b(bus|shuttle|coach)\b/i), at(/\b(train|rail|metro|airtrain)\b|aerotr|cdgval|skyline/i)];
  return train < Math.min(walk, bus) ? "train" : bus < walk ? "bus" : "walk";
}

export interface Route {
  steps: RouteStep[];
  minutes: number;
  /** Zone ids in order, for highlighting the map. */
  zones: string[];
  /** Links used, as "a|b" keys. */
  links: string[];
  /** Route leaves and re-clears security. */
  reclearsSecurity: boolean;
  /** Route goes to another terminal outside security. */
  changesTerminal: boolean;
  /** Why you can't go this way, if you can't: see `ownTerminalOnly`, and `flightsFrom` for a lounge with a rule of its own. */
  offLimits: "security" | "lounges" | null;
  /**
   * What the way waits in line for: immigration at Singapore's Terminals 1–3, where security is at the gate. Null when it
   * stays past security, or goes to a lounge before it.
   */
  clears: "security" | "immigration" | null;
  /**
   * The lounge is on the other side of passport control from where you are (Amsterdam): `flights` says which flights it's
   * for, and `only` that it takes no others. Ranked after the rest and never picked for you, but not off limits: you may
   * be connecting to such a flight.
   */
  otherSide: { flights: "schengen" | "non-schengen"; only: boolean } | null;
}

export const linkKey = (a: string, b: string) => [a, b].sort().join("|");
/** Cautioned links (closures, restrictions) cost extra so routes prefer a clean alternative. */
const linkCost = (l: NavLink) => l.minutes + (l.caution ? 8 : 0);

/** Cheapest airside path between zones (Dijkstra). Null if they aren't connected after security. */
function airsidePath(nav: AirportNav, from: string, to: string): { zones: string[]; links: NavLink[] } | null {
  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, { zone: string; link: NavLink }>();
  const todo = new Set(nav.zones.map((z) => z.id));
  while (todo.size) {
    let cur: string | null = null;
    for (const z of todo) if (dist.has(z) && (cur === null || dist.get(z)! < dist.get(cur)!)) cur = z;
    if (cur === null) break;
    todo.delete(cur);
    if (cur === to) break;
    for (const l of nav.links) {
      const next = l.a === cur ? l.b : l.b === cur ? l.a : null;
      if (!next || !todo.has(next)) continue;
      const d = dist.get(cur)! + linkCost(l);
      if (d < (dist.get(next) ?? Infinity)) {
        dist.set(next, d);
        prev.set(next, { zone: cur, link: l });
      }
    }
  }
  if (!dist.has(to)) return null;
  const zones = [to];
  const links: NavLink[] = [];
  for (let z = to; z !== from; ) {
    const p = prev.get(z)!;
    links.unshift(p.link);
    zones.unshift(p.zone);
    z = p.zone;
  }
  return { zones, links };
}

const zoneName = (nav: AirportNav, id: string) => nav.zones.find((z) => z.id === id)?.name ?? id;

/** The building a zone's public hall is in, as far as names say: "Terminal 1" for its D gates, and for the Jewel next to it. */
function hallOf(nav: AirportNav, id: string): string {
  const zone = nav.zones.find((z) => z.id === id);
  if (zone?.outside) return hallOf(nav, zone.outside);
  return /^(?:\w+ )?Terminal \w+/.exec(zone?.name ?? "")?.[0] ?? id;
}

/** Whether you can walk from one zone's checkpoint to another's without going outdoors: they share a public hall. */
export const sharesHall = (nav: AirportNav, a: string, b: string): boolean => Boolean(nav.landside.indoors) || hallOf(nav, a) === hallOf(nav, b);

/**
 * Turns a chain of links into steps. Consecutive rides on the same train become one step ("3 stops"), and
 * consecutive plain walks become one step that names the zones you pass through.
 */
function rideSteps(nav: AirportNav, zones: string[], links: NavLink[]): RouteStep[] {
  type Seg = { link: NavLink; to: string; hops: number; through: string[]; minutes: number };
  const segs: Seg[] = [];
  for (let i = 0; i < links.length; i++) {
    const l = links[i];
    const to = zones[i + 1];
    const last = segs[segs.length - 1];
    const mergeTrain = last && l.mode === "train" && last.link.mode === "train" && last.link.via === l.via && !l.caution;
    const mergeWalk = last && l.mode === "walk" && last.link.mode === "walk" && !l.via && !last.link.via && !l.caution && !last.link.caution;
    if (mergeTrain || mergeWalk) {
      last.through.push(last.to);
      last.to = to;
      last.hops++;
      last.minutes += l.minutes;
      continue;
    }
    segs.push({ link: l, to, hops: 1, through: [], minutes: l.minutes });
  }
  return segs.map(({ link: l, to, hops, through, minutes }, i) => {
    const dest = zoneName(nav, to);
    const text =
      l.mode === "train"
        ? `Take the ${l.via ?? "train"} ${hops > 1 ? `${hops} stops ` : ""}to ${dest}`
        : l.mode === "bus"
          ? `Take the ${l.via ?? "bus"} to ${dest}`
          : `Walk to ${dest}${l.via ? ` via ${l.via}` : through.length ? `, through ${through.map((z) => zoneName(nav, z)).join(" and ")}` : ""}`;
    // Said once when it's the same all the way.
    return { kind: l.mode, text, minutes, caution: l.caution === segs[i - 1]?.link.caution ? undefined : l.caution, to };
  });
}

/**
 * A location as it reads inside a sentence: "near gate B18", "across from gate B22", but "Concourse F", "A/B
 * connector", "S1 concourse", "North Concourse" and "Lounge F" keep their capitals (names, codes and proper nouns).
 */
export function inSentence(location: string): string {
  const COMMON =
    /^(Near|Level|Mezzanine|After|Between|Across|Airside|Center|Next|Just|Past|Post-security|Main|Above|Opposite|Right|Left|Marketplace|Retail|On|Central|Gate|At|In|Before|Third|Beside|To|Upstairs|Downstairs|Inside|Behind|Below|Upper|Lower|Ground|Top|End|Departures|Arrivals|Landside|By|Off|East|West|North|South|Domestic|International|Transit)\b/;
  const NAME = /^(North|South|East|West|Central|Main|International|Domestic) [A-Z][a-z]/;
  return COMMON.test(location) && !NAME.test(location) ? `${location.charAt(0).toLowerCase()}${location.slice(1)}` : location;
}

/**
 * Minutes from one gate of a zone to another, by how far apart their numbers are. That only means something within one
 * run of numbers: Hong Kong's East Hall has gates 1–12 and 511–530, side by side.
 */
function minutesBetweenGates(zone: NavZone, from: ParsedGate | null, to: ParsedGate | null): number {
  const covers = (r: GateRule, g: ParsedGate) =>
    (r.prefix === g.prefix || !g.prefix) && (r.from === undefined || g.number >= r.from) && (r.to === undefined || g.number <= r.to);
  if (!from || !to || !zone.gates?.some((r) => covers(r, from) && covers(r, to))) return ZONE_WALK;
  return Math.min(LONGEST_ZONE_WALK, Math.round(Math.abs(from.number - to.number) * 0.3) + 1);
}

export const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

function finalWalk(l: Lounge, zone: NavZone, minutes = ZONE_WALK): RouteStep {
  const where = l.location ? ` (${inSentence(l.location)})` : "";
  return { kind: "arrive", text: `Walk to ${l.name}${zone.outside ? ` in ${zone.name}` : ""}${where}`, minutes };
}

/** What you wait in line for at a checkpoint, by its name ("Terminal 3 immigration" has no security). */
export const clearedAt = (checkpoint: string): Route["clears"] => (/security/i.test(checkpoint) ? "security" : "immigration");

/** What a lounge before security is before: its location says ("before security and passport control"), else its checkpoint. */
function beforeWhat(l: Lounge, zone: NavZone): string {
  const said = /\bbefore ((?:security|immigration)(?: and passport control)?)\b/i.exec(l.location ?? "")?.[1];
  return said?.toLowerCase() ?? (zone.checkpoint ? clearedAt(zone.checkpoint) : null) ?? "security";
}

/** What an airport's checkpoints are, in words: some of Singapore's are immigration, with security at the gates. */
export const checkpointWord = (nav: AirportNav): string =>
  nav.zones.every((z) => !z.checkpoint || clearedAt(z.checkpoint) === "security") ? "security checkpoint" : "checkpoint";

/** Whether a lounge in zone `dest` is for flights on the other side of passport control from the origin (Route.otherSide). */
function otherSideOf(nav: AirportNav, origin: Origin, dest: NavZone, lounge: Lounge): Route["otherSide"] {
  if (lounge.beforeSecurity) return null;
  const yours = nav.zones.find((z) => z.id === origin.zone)?.flights;
  const flights = lounge.flights ?? dest.flights;
  return yours && flights && flights !== yours ? { flights, only: lounge.flights !== undefined } : null;
}

/** Best checkpoint to enter by for a destination zone: its own, else the one with the shortest airside ride. */
function bestCheckpoint(nav: AirportNav, dest: string): { zone: NavZone; path: { zones: string[]; links: NavLink[] } } | null {
  let best: { zone: NavZone; path: { zones: string[]; links: NavLink[] }; cost: number } | null = null;
  for (const z of nav.zones.filter((z) => z.checkpoint)) {
    const path = airsidePath(nav, z.id, dest);
    if (!path) continue;
    const cost = path.links.reduce((s, l) => s + linkCost(l), 0);
    if (!best || cost < best.cost) best = { zone: z, path, cost };
  }
  return best;
}

/**
 * The way from a zone to where you leave the secure area: the nearest zone with a checkpoint (where the exits are), by
 * walkway or train (JFK's Terminal 4 main hall from either concourse, Miami's Concourse E from its satellite). Just the
 * zone itself when it has a checkpoint, or none is connected.
 */
function exitPath(nav: AirportNav, from: string): { zones: string[]; links: NavLink[] } {
  let best: { zones: string[]; links: NavLink[] } = { zones: [from], links: [] };
  if (nav.zones.find((z) => z.id === from)?.checkpoint) return best;
  let least = Infinity;
  for (const z of nav.zones) {
    const path = z.checkpoint ? airsidePath(nav, from, z.id) : null;
    const cost = path ? path.links.reduce((s, l) => s + linkCost(l), 0) : Infinity;
    if (path && cost < least) [best, least] = [path, cost];
  }
  return best;
}

/** Step-by-step route from an origin to a lounge, or null if we can't place the lounge. */
export function routeTo(nav: AirportNav, origin: Origin, lounge: Lounge): Route | null {
  const dest = zoneForLounge(nav, lounge);
  if (!dest) return null;
  const steps: RouteStep[] = [];
  const zones: string[] = [];
  const used: NavLink[] = [];
  let reclears = false;
  let changesTerminal = false;
  let clears: Route["clears"] = null;

  /** Through security at a checkpoint (the best one for the lounge unless given) and on to the lounge's zone. */
  const enter = (at?: { zone: NavZone; path: { zones: string[]; links: NavLink[] } }) => {
    const cp = at ?? bestCheckpoint(nav, dest.id);
    if (!cp?.zone.checkpoint) return false;
    clears = clearedAt(cp.zone.checkpoint);
    const lines = clears === "security" ? "Security lines vary" : "Lines vary";
    steps.push({ kind: "security", text: `Clear ${cp.zone.checkpoint}`, minutes: SECURITY_MINUTES, caution: `${lines}; allow 15–30 minutes, more at peak times.` });
    steps.push(...rideSteps(nav, cp.path.zones, cp.path.links));
    zones.push(...cp.path.zones);
    used.push(...cp.path.links);
    return true;
  };

  /** Outside security, over to another zone: on foot through the hall they share, or the way between terminals. */
  const goAcross = (from: string, to: NavZone) => {
    const isInHall = sharesHall(nav, from, to.id);
    const how =
      isInHall && !nav.landside.indoors
        ? `walk through the public part of ${hallOf(nav, to.id)}`
        : nav.landside.how.replace(/^(Walk|Free|Shuttle|Covered|Ride)\b/, (w) => w.toLowerCase());
    const minutes = isInHall && !nav.landside.indoors ? HALL_WALK : nav.landside.minutes;
    const text = isInHall && nav.zones.some((z) => z.id === from && z.outside) ? `Walk over to ${to.checkpoint ?? to.name}` : `Go to ${to.name}: ${how}`;
    steps.push({ kind: "landside", text, minutes, by: landsideMode(how), indoors: isInHall || undefined });
  };
  /** The zone to go through security in for the lounge. */
  const entrance = () => bestCheckpoint(nav, dest.id)?.zone ?? dest;

  // Before security, the checkpoint of the terminal you're at, or whose public building you're in.
  const zoneOf = (id: string | undefined) => nav.zones.find((z) => z.id === id);
  const at = origin.kind === "landside" ? zoneOf(origin.zone) : undefined;
  const ownZone = at && zoneOf(exitPath(nav, at.outside ?? at.id).zones.at(-1));
  const own = ownZone?.checkpoint ? ownZone : undefined;
  if (lounge.beforeSecurity) {
    // Outside security all the way, once out of it.
    let from = at?.outside ? at.id : own?.id;
    if (from) zones.push(from);
    const last = finalWalk(lounge, dest);
    if (lounge.beforeSecurity === "likely") last.caution = "Sources disagree on whether this lounge is before or after security: ask before you go through.";
    if (origin.kind !== "landside") {
      reclears = true;
      const exit = exitPath(nav, origin.zone);
      from = exit.zones[exit.zones.length - 1];
      zones.push(...exit.zones);
      used.push(...exit.links);
      steps.push(...rideSteps(nav, exit.zones, exit.links));
      const out = `Leave the secure area in ${zoneName(nav, from)}`;
      const what = beforeWhat(lounge, dest);
      const caution =
        lounge.beforeSecurity === "likely"
          ? "Sources disagree on whether this lounge is before or after security: ask before you leave the secure area."
          : `This lounge is before ${what}: allow time to go through ${what.includes(" and ") ? "both" : "it"} again on your way back.`;
      // Straight on to it, in the hall you come out into.
      const isHere = sharesHall(nav, from, dest.id);
      steps.push({ kind: "exit", text: isHere ? `${out} and ${lowerFirst(last.text)}` : out, minutes: ZONE_WALK + (isHere ? last.minutes : 0), caution });
    }
    if (!from || !sharesHall(nav, from, dest.id)) {
      if (from) {
        changesTerminal = true;
        goAcross(from, dest);
      }
      zones.push(dest.id);
    }
    if (steps.at(-1)?.kind !== "exit") steps.push(last);
  } else if (origin.kind === "landside") {
    // In by its own checkpoint when that leads to the lounge, else over to the one that does.
    const path = own ? airsidePath(nav, own.id, dest.id) : null;
    if (at && own && (at.outside || !path)) {
      zones.push(at.outside ? at.id : own.id);
      changesTerminal = !path;
      goAcross(zones[0], path ? own : entrance());
    }
    if (!enter(own && path ? { zone: own, path } : undefined)) return null;
    steps.push(finalWalk(lounge, dest));
  } else {
    const path = airsidePath(nav, origin.zone, dest.id);
    if (path) {
      zones.push(...path.zones);
      used.push(...path.links);
      if (path.links.length > 0 && origin.kind === "gate" && origin.gate) {
        steps.push({ kind: "walk", text: `From gate ${origin.gate.label}, head to the ${path.links[0].mode === "train" ? "train" : path.links[0].mode === "bus" ? "bus" : "connector"}`, minutes: ZONE_WALK, leaving: true });
      }
      steps.push(...rideSteps(nav, path.zones, path.links));
      const from = origin.kind === "gate" ? (origin.gate ?? null) : null;
      steps.push(finalWalk(lounge, dest, path.links.length ? ZONE_WALK : minutesBetweenGates(dest, from, parseGate(gateOf(lounge) ?? ""))));
    } else {
      reclears = true;
      const exit = exitPath(nav, origin.zone);
      zones.push(...exit.zones);
      used.push(...exit.links);
      steps.push(...rideSteps(nav, exit.zones, exit.links));
      steps.push({
        kind: "exit",
        text: `Leave the secure area in ${zoneName(nav, exit.zones[exit.zones.length - 1])}`,
        minutes: ZONE_WALK,
        caution: "This lounge isn't connected to you after security.",
      });
      changesTerminal = true;
      goAcross(exit.zones[exit.zones.length - 1], entrance());
      if (!enter()) return null;
      steps.push(finalWalk(lounge, dest));
    }
  }
  // Who the lounge itself takes goes before what's usual at the airport. One before security takes anyone who can get to
  // it, whatever terminal they fly from, unless it says otherwise.
  const zone = at?.outside ?? origin.zone;
  const isForOthers = lounge.flightsFrom && zone && !lounge.flightsFrom.includes(zone);
  const usual = !changesTerminal || lounge.beforeSecurity || (lounge.flightsFrom && nav.ownTerminalOnly === "lounges") ? null : (nav.ownTerminalOnly ?? null);
  const offLimits = isForOthers ? "lounges" : usual;
  return {
    steps,
    minutes: steps.reduce((s, x) => s + x.minutes, 0),
    zones: Array.from(new Set(zones)),
    links: used.map((l) => linkKey(l.a, l.b)),
    reclearsSecurity: reclears || origin.kind === "landside",
    changesTerminal,
    offLimits,
    clears,
    otherSide: otherSideOf(nav, origin, dest, lounge),
  };
}

/**
 * Lounges ranked by how long they take to reach from the origin (unplaceable lounges dropped). Ones behind another
 * security line come after the ones you can walk to, and ones on the other side of passport control last. Ones that are
 * off limits from there (`Route.offLimits`) are left out once we know where you are.
 */
export function rankByDistance(nav: AirportNav, origin: Origin, ls: Lounge[]): { lounge: Lounge; route: Route }[] {
  return ls
    .map((lounge) => ({ lounge, route: routeTo(nav, origin, lounge) }))
    .filter((x): x is { lounge: Lounge; route: Route } => x.route !== null)
    .filter((x) => !x.route.offLimits)
    .sort((a, b) => outOfTheWay(a.route) - outOfTheWay(b.route) || a.route.minutes - b.route.minutes);
}

/**
 * What puts a lounge after others however near it is: another security line, more so in another terminal (even one before
 * security there: you have to come back), and most of all being for other flights than yours.
 */
export const outOfTheWay = (r: Route): number => (r.otherSide ? 2 : 0) + (r.reclearsSecurity ? 1 : 0) + (r.changesTerminal ? 0.5 : 0);

/**
 * True when where you clear security decides which lounges you can reach: two security areas that aren't connected
 * after security (JFK's terminals). Before you say where you are, "nearest" means nothing there.
 */
export function terminalsSeparate(nav: AirportNav): boolean {
  const checkpoints = nav.zones.filter((z) => z.checkpoint);
  return checkpoints.some((a, i) => checkpoints.slice(i + 1).some((b) => !isConnected(nav, a.id, b.id)));
}

/**
 * True when, before you say where you are, no lounge is nearer than another: the airport has more than one security
 * checkpoint, so the way from "before security" starts at each lounge's own checkpoint and the lounges tie (DFW's
 * terminals each have their own), or its terminals aren't connected after security at all (terminalsSeparate). Pages
 * then don't call any lounge "nearest" until a gate or terminal is given.
 */
export function nearestNeedsOrigin(nav: AirportNav): boolean {
  return nav.zones.filter((z) => z.checkpoint).length > 1;
}

/** Apple Maps walking directions (indoor maps at many large airports on iPhone/Mac). */
export const appleMapsUrl = (lounge: Lounge, airportName: string) =>
  `https://maps.apple.com/?daddr=${encodeURIComponent(`${lounge.name}, ${lounge.terminal}, ${airportName}`)}&dirflg=w`;

/** Google Maps walking directions. */
export const googleMapsUrl = (lounge: Lounge, airportName: string) =>
  `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lounge.name}, ${lounge.terminal}, ${airportName}`)}&travelmode=walking`;

/** True if two zones are connected after security (directly or through others). */
export const isConnected = (nav: AirportNav, a: string, b: string) => a === b || airsidePath(nav, a, b) !== null;

/**
 * Resolves what the traveler typed into an origin, or explains what's missing: `ambiguous` when the gate is in more
 * than one zone, `terminal` at an airport whose zones have no gate rules, so we ask which.
 */
export type OriginResult =
  | { ok: true; origin: Origin; label: string }
  | { ok: false; reason: "empty" | "unknown" | "ambiguous" | "terminal"; options: NavZone[]; gate?: ParsedGate };

export function resolveOrigin(nav: AirportNav, from: string): OriginResult {
  if (!from) return { ok: false, reason: "empty", options: nav.zones };
  if (from === "landside") return { ok: true, origin: { kind: "landside" }, label: "Before security" };
  if (from.startsWith("landside:")) {
    const zone = nav.zones.find((z) => z.id === from.slice(9));
    if (!zone) return { ok: false, reason: "unknown", options: nav.zones };
    return { ok: true, origin: { kind: "landside", zone: zone.id }, label: `Before security · ${zone.name}` };
  }
  if (from.startsWith("@")) {
    const [zoneId, gateText] = from.slice(1).split(":");
    const zone = nav.zones.find((z) => z.id === zoneId);
    if (!zone) return { ok: false, reason: "unknown", options: nav.zones };
    if (isBeforeSecurity(zone)) return resolveOrigin(nav, `landside:${zone.id}`);
    const gate = gateText ? (parseGate(gateText) ?? undefined) : undefined;
    return { ok: true, origin: { kind: "gate", zone: zone.id, gate }, label: gate ? `Gate ${gate.label} · ${zone.name}` : zone.name };
  }
  const gate = parseGate(from);
  if (!gate) return { ok: false, reason: "unknown", options: nav.zones };
  // No zone knows its gates: ask which terminal the gate is in rather than calling it unknown.
  if (nav.zones.every((z) => !z.gates?.length)) return { ok: false, reason: "terminal", options: nav.zones, gate };
  const zones = zonesForGate(nav, gate);
  if (zones.length === 1) return { ok: true, origin: { kind: "gate", zone: zones[0].id, gate }, label: `Gate ${gate.label} · ${zones[0].name}` };
  return { ok: false, reason: zones.length ? "ambiguous" : "unknown", options: zones.length ? zones : nav.zones, gate };
}
