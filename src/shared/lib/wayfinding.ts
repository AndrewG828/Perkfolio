import type { Lounge } from "@/shared/data/types";
import type { AirportNav, GateRule, LinkMode, NavLink, NavZone } from "@/shared/data/airport-nav";
import { gateOf } from "./lounge-directory";

/**
 * Gate-to-lounge routing over the zone graph in airport-nav.ts. Pure functions: the airport page and tests share them.
 * Times are estimates; the UI always pairs a route with "follow airport signs".
 */

/** Typical time to clear security, used when a route has to leave and re-enter. */
export const SECURITY_MINUTES = 15;
export const WALK_METERS_PER_MINUTE = 70;
/** Walking within a zone when we don't know both gates. */
const ZONE_WALK = 3;
const PUBLIC_HALL_WALK_MINUTES = 5;
const LONGEST_ZONE_WALK_MINUTES = 15;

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

type ExactSpot = [metersEast: number, metersSouth: number];

/** Where the traveler is starting: a gate (in a zone) or before security. */
export type Origin =
  | { kind: "gate"; zone: string; gate?: ParsedGate; at?: ExactSpot }
  | { kind: "zone"; zone: string }
  | { kind: "landside"; zone?: string; at?: ExactSpot };

export const isBeforeSecurity = (z: NavZone): boolean => Boolean(z.landsideOf || z.checkInOnly);

export const isZoneBeforeSecurity = (nav: AirportNav, zone: string | undefined): boolean => nav.zones.some((z) => z.id === zone && isBeforeSecurity(z));

export const originAt = ({ zone, gate, at, beforeSecurity }: { zone: string; gate: ParsedGate | null; at: ExactSpot; beforeSecurity: boolean }): Origin =>
  beforeSecurity ? { kind: "landside", zone, at } : { kind: "gate", zone, gate: gate ?? undefined, at };

export type StepKind = LinkMode | "security" | "exit" | "landside" | "arrive";

export interface RouteStep {
  kind: StepKind;
  text: string;
  minutes: number;
  caution?: string;
  toZone?: string;
  leavingGate?: boolean;
  boardAtGate?: string;
  by?: LinkMode;
  indoors?: boolean;
}

export function landsideMode(how: string): LinkMode {
  const firstMention = (re: RegExp) => {
    const i = how.search(re);
    return i < 0 ? Infinity : i;
  };
  const [walk, bus, train] = [/\bwalk/i, /\b(bus|shuttle|coach)\b/i, /train\b|\b(rail|metro)\b|aerotr|cdgval|skyline/i].map(firstMention);
  return train < Math.min(walk, bus) ? "train" : bus < walk ? "bus" : "walk";
}

export interface Route {
  steps: RouteStep[];
  minutes: number;
  minutesBack: number;
  /** Zone ids in order, for highlighting the map. */
  zones: string[];
  links: NavLink[];
  /** Route leaves and re-clears security. */
  reclearsSecurity: boolean;
  changesTerminal: boolean;
  offLimits: NonNullable<AirportNav["ownTerminalOnly"]> | null;
  clears: "security" | "immigration" | null;
  clearsAfter: Route["clears"];
  leaves: "security" | "immigration" | null;
  otherSide: { flights: "schengen" | "non-schengen"; only: boolean } | null;
}

export const wayKey = ({ zones, links }: Pick<Route, "zones" | "links">): string => [...zones, ...links.map((l) => l.mode)].join(" ");
export const joins = (l: NavLink, a: string, b: string): boolean => (l.a === a && l.b === b) || (l.a === b && l.b === a);

const EXTRA_MINUTES_FOR_A_CAUTION = 8;
export const minutesForCautions = (links: readonly NavLink[]): number => EXTRA_MINUTES_FOR_A_CAUTION * links.filter((l) => l.caution).length;
const linkCost = (l: NavLink) => l.minutes + minutesForCautions([l]);

/** Cheapest airside path between zones (Dijkstra). Null if they aren't connected after security. */
function airsidePath(nav: AirportNav, from: string, to: string, closed: readonly NavLink[] = []): { zones: string[]; links: NavLink[] } | null {
  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, { zone: string; link: NavLink }>();
  const todo = new Set(nav.zones.map((z) => z.id));
  while (todo.size) {
    let cur: string | null = null;
    for (const z of todo) if (dist.has(z) && (cur === null || dist.get(z)! < dist.get(cur)!)) cur = z;
    if (cur === null) break;
    todo.delete(cur);
    if (cur === to) break;
    if (cur !== from && isZoneBeforeSecurity(nav, cur)) continue;
    for (const l of nav.links) {
      const next = l.a === cur ? l.b : l.b === cur ? l.a : null;
      if (!next || !todo.has(next) || closed.includes(l)) continue;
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
const nameAlone = (z: NavZone) => z.name.replace(/ \(.*\)$/, "");

function terminalBuildingOf(nav: AirportNav, id: string): string {
  const zone = nav.zones.find((z) => z.id === id);
  if (zone?.landsideOf) return terminalBuildingOf(nav, zone.landsideOf);
  return /^(?:\w+ )?Terminal \w+/.exec(zone?.name ?? "")?.[0] ?? id;
}

export const sharePublicHall = (nav: AirportNav, a: string, b: string): boolean =>
  Boolean(nav.landside.indoors) || terminalBuildingOf(nav, a) === terminalBuildingOf(nav, b);

/**
 * Turns a chain of links into steps. Consecutive rides on the same train become one step ("3 stops"), and
 * consecutive plain walks become one step that names the zones you pass through.
 */
function rideSteps(nav: AirportNav, zones: string[], links: NavLink[]): RouteStep[] {
  type Seg = { link: NavLink; from: string; to: string; hops: number; through: string[]; minutes: number };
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
    segs.push({ link: l, from: zones[i], to, hops: 1, through: [], minutes: l.minutes });
  }
  return segs.map(({ link: l, from, to, hops, through, minutes }, i): RouteStep => {
    const dest = zoneName(nav, to);
    const text =
      l.mode === "train"
        ? `Take the ${l.via ?? "train"} ${hops > 1 ? `${hops} stops ` : ""}to ${dest}`
        : l.mode === "bus"
          ? `Take the ${l.via ?? "bus"} to ${dest}`
          : `Walk to ${dest}${l.via ? ` via ${l.via}` : through.length ? `, through ${through.map((z) => zoneName(nav, z)).join(" and ")}` : ""}`;
    return { kind: l.mode, text, minutes, caution: l.caution === segs[i - 1]?.link.caution ? undefined : l.caution, toZone: to, boardAtGate: l.stopsAtGate?.[from] };
  });
}

/**
 * A location as it reads inside a sentence: "near gate B18", "across from gate B22", but "Concourse F", "A/B
 * connector", "S1 concourse" and "Lounge F" keep their capitals (names, codes and proper nouns).
 */
export function inSentence(location: string): string {
  const COMMON =
    /^(Near|Level|Mezzanine|After|Between|Across|Airside|Center|Next|Just|Past|Post-security|Main|Above|Opposite|Right|Left|Marketplace|Retail|On|Central|Gate|At|In|Before|Third|Beside|To|Upstairs|Downstairs|Inside|Behind|Below|Upper|Lower|Ground|Top|End|Departures|Arrivals|Landside|By|Off|East|West|North|South|Domestic|International|Transit|Ticketing|Entrance|Satellite|Facing|One|Gallery|Check|Levels|Food|Concourse level)\b/;
  const NAME = /^(North|South|East|West|Central|Main|International|Domestic) [A-Z][a-z]/;
  return COMMON.test(location) && !NAME.test(location) ? `${location.charAt(0).toLowerCase()}${location.slice(1)}` : location;
}

function minutesBetweenGates(zone: NavZone, from: ParsedGate | null, to: ParsedGate | null): number {
  const covers = (r: GateRule, g: ParsedGate) =>
    (r.prefix === g.prefix || !g.prefix) && (r.from === undefined || g.number >= r.from) && (r.to === undefined || g.number <= r.to);
  if (!from || !to) return ZONE_WALK;
  if (!zone.gates?.some((r) => covers(r, from) && covers(r, to))) return zone.minutesBetweenPiers ?? ZONE_WALK;
  return Math.min(LONGEST_ZONE_WALK_MINUTES, Math.round(Math.abs(from.number - to.number) * 0.3) + 1);
}

export const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

function finalWalk(l: Lounge, zone: NavZone, minutes = ZONE_WALK): RouteStep {
  const where = l.location ? ` (${inSentence(l.location)})` : "";
  return { kind: "arrive", text: `Walk to ${l.name}${zone.landsideOf ? ` in ${zone.name}` : ""}${where}`, minutes };
}

export const clearedAt = (checkpoint: string): Route["clears"] => (/security/i.test(checkpoint) ? "security" : "immigration");

function beforeWhat(l: Lounge, zone: NavZone): string {
  const said = /\bbefore ((?:security|immigration)(?: and passport control)?)\b/i.exec(l.location ?? "")?.[1];
  return said?.toLowerCase() ?? (zone.checkpoint ? clearedAt(zone.checkpoint) : null) ?? "security";
}

export const checkpointWord = (nav: AirportNav): string =>
  nav.zones.every((z) => !z.checkpoint || clearedAt(z.checkpoint) === "security") ? "security checkpoint" : "checkpoint";

function otherSideOf(nav: AirportNav, origin: Origin, dest: NavZone, lounge: Lounge): Route["otherSide"] {
  if (lounge.beforeSecurity) return null;
  const yours = nav.zones.find((z) => z.id === origin.zone)?.flights;
  const flights = lounge.flights ?? dest.flights;
  return yours && flights && flights !== yours ? { flights, only: lounge.flights !== undefined } : null;
}

function pathFromSecurity(nav: AirportNav, checkpoint: string, to: string, closed: readonly NavLink[]) {
  return airsidePath(nav, checkpoint, to, [...closed, ...nav.links.filter((l) => l.connectingOnly)]);
}

/** Best checkpoint to enter by for a destination zone: its own, else the one with the shortest airside ride. */
function bestCheckpoint(nav: AirportNav, dest: string, closed: readonly NavLink[] = []): { zone: NavZone; path: { zones: string[]; links: NavLink[] } } | null {
  let best: { zone: NavZone; path: { zones: string[]; links: NavLink[] }; cost: number } | null = null;
  for (const z of nav.zones.filter((z) => z.checkpoint)) {
    const path = pathFromSecurity(nav, z.id, dest, closed);
    if (!path) continue;
    const cost = path.links.reduce((s, l) => s + linkCost(l), 0);
    if (!best || cost < best.cost) best = { zone: z, path, cost };
  }
  return best;
}

function pathToNearestCheckpoint(nav: AirportNav, from: string): { zones: string[]; links: NavLink[] } {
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

function whyOffLimits(nav: AirportNav, lounge: Lounge, flyingFrom: string | undefined, changesTerminal: boolean): Route["offLimits"] {
  const takes = lounge.flightsFromZones;
  if (takes && flyingFrom && !takes.includes(flyingFrom)) return "lounges";
  const opensToOtherTerminals = lounge.beforeSecurity || (takes && nav.ownTerminalOnly === "lounges");
  return changesTerminal && !opensToOtherTerminals ? (nav.ownTerminalOnly ?? null) : null;
}

/** Step-by-step route from an origin to a lounge, or null if we can't place the lounge. */
export function routeTo(nav: AirportNav, origin: Origin, lounge: Lounge, closed: readonly NavLink[] = [], enterBy: "your checkpoint" | "its checkpoint" = "your checkpoint"): Route | null {
  const dest = zoneForLounge(nav, lounge);
  if (!dest) return null;
  const steps: RouteStep[] = [];
  const zones: string[] = [];
  const used: NavLink[] = [];
  let reclears = false;
  let changesTerminal = false;
  let minutesBack = 0;
  let clears: Route["clears"] = null;
  let clearsAfter: Route["clearsAfter"] = null;
  let leaves: Route["leaves"] = null;

  const zoneOf = (id: string | undefined) => nav.zones.find((z) => z.id === id);
  const enter = (cp = bestCheckpoint(nav, dest.id, closed)) => {
    if (!cp?.zone.checkpoint) return false;
    clears = clearedAt(cp.zone.checkpoint);
    const lines = clears === "security" ? "Security lines vary" : "Lines vary";
    steps.push({ kind: "security", text: `Clear ${cp.zone.checkpoint}`, minutes: SECURITY_MINUTES, caution: `${lines}; allow 15–30 minutes, more at peak times.` });
    steps.push(...rideSteps(nav, cp.path.zones, cp.path.links));
    zones.push(...cp.path.zones);
    used.push(...cp.path.links);
    return true;
  };

  const goToExit = (from: string): string => {
    reclears = true;
    const exit = pathToNearestCheckpoint(nav, from);
    steps.push(...rideSteps(nav, exit.zones, exit.links));
    zones.push(...exit.zones);
    used.push(...exit.links);
    return exit.zones[exit.zones.length - 1];
  };

  const goLandside = (from: string, to: NavZone) => {
    const isInOneHall = sharePublicHall(nav, from, to.id);
    const betweenTerminals = nav.landside.exceptFor?.find((way) => way.zone === from || way.zone === to.id) ?? nav.landside;
    const { how, minutes } =
      isInOneHall && !nav.landside.indoors
        ? { how: `walk through the public part of ${terminalBuildingOf(nav, to.id)}`, minutes: PUBLIC_HALL_WALK_MINUTES }
        : { how: betweenTerminals.how.replace(/^(Walk|Free|Shuttle|Covered|Ride)\b/, (w) => w.toLowerCase()), minutes: betweenTerminals.minutes };
    const text = isInOneHall && zoneOf(from)?.landsideOf ? `Walk over to ${to.checkpoint ?? to.name}` : `Go to ${to.name}: ${how}`;
    steps.push({ kind: "landside", text, minutes, by: landsideMode(how), indoors: isInOneHall || undefined });
  };
  const zoneToEnterBy = () => bestCheckpoint(nav, dest.id, closed)?.zone ?? dest;

  const landsideAt = origin.kind === "landside" ? zoneOf(origin.zone) : undefined;
  const nearest = landsideAt && zoneOf(pathToNearestCheckpoint(nav, landsideAt.landsideOf ?? landsideAt.id).zones.at(-1));
  const ownCheckpoint = nearest?.checkpoint ? nearest : undefined;
  const landsideStart = landsideAt?.landsideOf ? landsideAt.id : ownCheckpoint?.id;
  if (lounge.beforeSecurity) {
    let from = landsideStart;
    if (from) zones.push(from);
    const last = finalWalk(lounge, dest);
    if (ownCheckpoint) clearsAfter = clearedAt(ownCheckpoint.checkpoint!);
    if (lounge.beforeSecurity === "likely") last.caution = "Sources disagree on whether this lounge is before or after security: ask before you go through.";
    if (origin.kind !== "landside") {
      from = goToExit(origin.zone);
      const out = `Leave the secure area in ${zoneName(nav, from)}`;
      const what = beforeWhat(lounge, dest);
      leaves = clearedAt(what);
      const caution =
        lounge.beforeSecurity === "likely"
          ? "Sources disagree on whether this lounge is before or after security: ask before you leave the secure area."
          : `This lounge is before ${what}: allow time to go through ${what.includes(" and ") ? "both" : "it"} again on your way back.`;
      const isHere = sharePublicHall(nav, from, dest.id);
      steps.push({ kind: "exit", text: isHere ? `${out} and ${lowerFirst(last.text)}` : out, minutes: ZONE_WALK + (isHere ? last.minutes : 0), caution });
    }
    if (!from || !sharePublicHall(nav, from, dest.id)) {
      if (from) {
        changesTerminal = true;
        goLandside(from, dest);
        if (ownCheckpoint) {
          const wayOver = steps[steps.length - 1];
          minutesBack = wayOver.minutes;
          wayOver.caution = `If you fly from ${nameAlone(ownCheckpoint)}, you still go through ${clearsAfter} there afterwards.`;
        }
      }
      zones.push(dest.id);
    }
    if (steps.at(-1)?.kind !== "exit") steps.push(last);
  } else if (origin.kind === "landside") {
    const isPastYourCheckpoint = Boolean(ownCheckpoint && pathFromSecurity(nav, ownCheckpoint.id, dest.id, []));
    const path = ownCheckpoint && enterBy === "your checkpoint" ? pathFromSecurity(nav, ownCheckpoint.id, dest.id, closed) : null;
    const isOwnTheOnlyWay = nav.landside.exceptFor?.some((way) => way.ownCheckpointOnly && way.zone === ownCheckpoint?.id);
    const canGoOverFirst = nav.landside.minutes > 0 && !isOwnTheOnlyWay && zoneToEnterBy() !== ownCheckpoint;
    if (!path && isPastYourCheckpoint && !canGoOverFirst) return null;
    if (ownCheckpoint && landsideStart && (landsideStart !== ownCheckpoint.id || !path)) {
      zones.push(landsideStart);
      changesTerminal = !path;
      goLandside(landsideStart, path ? ownCheckpoint : zoneToEnterBy());
      if (!isPastYourCheckpoint) steps[steps.length - 1].caution = `If you fly from ${nameAlone(ownCheckpoint)}, you go through ${clearedAt(ownCheckpoint.checkpoint!)} again there afterwards.`;
    }
    if (!enter(ownCheckpoint && path ? { zone: ownCheckpoint, path } : undefined)) return null;
    steps.push(finalWalk(lounge, dest));
  } else {
    const path = airsidePath(nav, origin.zone, dest.id, closed);
    if (path) {
      zones.push(...path.zones);
      used.push(...path.links);
      if (path.links.length > 0 && origin.kind === "gate" && origin.gate) {
        steps.push({ kind: "walk", text: `From gate ${origin.gate.label}, head to the ${path.links[0].mode === "train" ? "train" : path.links[0].mode === "bus" ? "bus" : "connector"}`, minutes: ZONE_WALK, leavingGate: true });
      }
      steps.push(...rideSteps(nav, path.zones, path.links));
      const from = origin.kind === "gate" ? (origin.gate ?? null) : null;
      steps.push(finalWalk(lounge, dest, path.links.length ? ZONE_WALK : minutesBetweenGates(dest, from, parseGate(gateOf(lounge) ?? ""))));
    } else {
      const exit = goToExit(origin.zone);
      steps.push({
        kind: "exit",
        text: `Leave the secure area in ${zoneName(nav, exit)}`,
        minutes: ZONE_WALK,
        caution: "This lounge isn't connected to you after security.",
      });
      changesTerminal = true;
      goLandside(exit, zoneToEnterBy());
      if (!enter()) return null;
      steps.push(finalWalk(lounge, dest));
    }
  }
  return {
    steps,
    minutes: steps.reduce((s, x) => s + x.minutes, 0),
    minutesBack,
    zones: Array.from(new Set(zones)),
    links: used,
    reclearsSecurity: reclears || origin.kind === "landside",
    changesTerminal,
    offLimits: whyOffLimits(nav, lounge, landsideAt?.landsideOf ?? origin.zone, changesTerminal),
    clears,
    clearsAfter,
    leaves,
    otherSide: otherSideOf(nav, origin, dest, lounge),
  };
}

/**
 * Lounges ranked by how long they take to reach from the origin (unplaceable lounges dropped). Where departing
 * travelers can only use their own terminal (`ownTerminalOnly`), lounges behind another terminal's security are left
 * out once we know where you are.
 */
export function rankByDistance(nav: AirportNav, origin: Origin, ls: Lounge[]): { lounge: Lounge; route: Route }[] {
  return ls
    .map((lounge) => ({ lounge, route: routeTo(nav, origin, lounge) }))
    .filter((x): x is { lounge: Lounge; route: Route } => x.route !== null)
    .filter((x) => !x.route.offLimits)
    .sort((a, b) => rankingTier(a.route) - rankingTier(b.route) || thereAndBack(a.route) - thereAndBack(b.route));
}

export const rankingTier = (r: Route): number => (r.otherSide ? 2 : 0) + (r.reclearsSecurity ? 1 : 0);
const thereAndBack = (r: Route): number => r.minutes + r.minutesBack;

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
    const zone = nav.zones.find((z) => z.id === from.slice("landside:".length));
    if (!zone) return { ok: false, reason: "unknown", options: nav.zones };
    const label = isBeforeSecurity(zone) ? `${zone.name} · before security` : `Before security · ${zone.name}`;
    return { ok: true, origin: { kind: "landside", zone: zone.id }, label };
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
