import type { Lounge } from "@/shared/data/types";
import type { AirportNav, NavZone } from "@/shared/data/airport-nav";
import { gateName, gatesNamed, refCovers } from "./gate-refs";
import { gateOf, loungesAt } from "./lounge-directory";
import { closestOnSegment, distance, headOf, lengthOf, partOfLine, pointAlong, tailOf, type Pt } from "./map-geometry";
import { projector } from "./osm-airport";
import { isBeforeSecurity, isConnected, joins, parseGate, routeTo, sharePublicHall, WALK_METERS_PER_MINUTE, zoneForLounge, type Origin, type ParsedGate, type Route } from "./wayfinding";
import {
  cellAt,
  cellCenter,
  cellPath,
  fixedGap,
  gapsBetween,
  inPocket,
  isByTheBuilding,
  hasWalkGrid,
  walkGridStep,
  wallCells,
  NARROW_PASSAGE_ROOM,
  nearestCell,
  nearestSeeds,
  nearestSeedsJob,
  nudgeCell,
  outOfArm,
  prepareSearch,
  rasterize,
  smoothCells,
  snapPoint,
  terminalHoles,
  terminalRings,
  visible,
  walkGrid,
  type WalkGrid,
} from "./walkable";

/**
 * Geometry for the airport map: where gates, concourses and lounges are (in projected meters, from
 * public/airport-maps/<CODE>.json, built from OpenStreetMap by scripts/build-airport-maps.ts) and the route drawn
 * between them. Routes are found on the walkable grid (walkable.ts), so they stay inside the terminal buildings.
 * Pure, so it's testable without a browser.
 */

export interface AirportMapData {
  code: string;
  origin: [number, number];
  terminals: { name: string | null; rings: [number, number][][]; holes?: [number, number][][] }[];
  area?: [minX: number, minY: number, maxX: number, maxY: number];
  runways: [number, number][][];
  gates: { ref: string; x: number; y: number; t: string | null }[];
  attribution: string;
}

/**
 * "connector": a walk between buildings OSM doesn't connect (a tunnel or bridge that isn't mapped as a terminal).
 * "seam": a stretch of a walk over a gap between buildings OSM draws a few meters apart.
 */
export type SegmentMode = "walk" | "train" | "bus" | "landside" | "connector" | "seam";

// --- Names and gates --------------------------------------------------------------------------------------------

/** A name reduced to letters and digits, without parentheses ("Concourse G (Building #7)") or plurals ("Concourses"). */
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/\b(concourse|terminal|gate|pier|satellite)s\b/g, "$1")
    .replace(/\bbuilding\b/g, "")
    .replace(/\bt(\d)\b/g, "terminal $1")
    .replace(/\bflugsteig\b/g, "concourse")
    .replace(/[^a-z0-9]/g, "");

/** The places one OSM building name stands for: "Concourse A & B" is Concourse A and Concourse B. */
function nameParts(name: string): string[] {
  const concourse = /^([A-Z]) (?:gates|concourse)$/i.exec(name.trim());
  if (concourse) return [`Concourse ${concourse[1]}`];
  const pier = /^([A-Z])[- ]pier$/i.exec(name.trim());
  if (pier) return [`Pier ${pier[1]}`];
  const parts = name
    .split(/\s*(?:&|\/|\+|\band\b)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) return [name];
  const head = parts[0].replace(/\S+$/, "");
  return parts.map((p, i) => (i > 0 && /^[a-z0-9]{1,2}$/i.test(p) ? `${head}${p}` : p));
}

/** The same name but for one typo before its last two characters ("Terminl 8"; never "Terminal A" for "Terminal E"). */
function nearlyEqual(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 8 || Math.abs(a.length - b.length) > 1 || a.slice(-2) !== b.slice(-2)) return false;
  const [s, t] = a.length <= b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < s.length && s[i] === t[i]) i++;
  return s.slice(i) === t.slice(i + 1) || (s.length === t.length && s.slice(i + 1) === t.slice(i + 1));
}

const isPublicBuilding = (zone: NavZone) => zone.landsideOf !== undefined;

const namesMatch = (z: string, t: string) =>
  z === t || z.startsWith(t) || t.startsWith(z) || (Math.min(t.length, z.length) >= 9 && (z.endsWith(t) || t.endsWith(z))) || nearlyEqual(z, t);

/**
 * True if an OSM terminal name belongs to this zone ("Terminal 4" ↔ "Terminal 4, Concourse A"). Also a building
 * named for just the concourse ("Concourse B" for "Terminal 1, Concourse B"), one with the airport's name in front
 * ("Washington-Dulles International Airport, Main Terminal"), and one named for several ("Concourse A & B").
 */
function namedLike(zone: NavZone, terminalName: string): boolean {
  const terminals = isPublicBuilding(zone) ? [] : (zone.terminals ?? []);
  const names = [zone.name, ...terminals, ...(zone.alsoInBuildings ?? [])].map(norm).filter(Boolean);
  return nameParts(terminalName)
    .map(norm)
    .filter(Boolean)
    // A terminal's main hall (SFO's "International Terminal Main Hall") is before security: no zone of gates'.
    .filter((t) => !(zone.gates?.length && t.endsWith("mainhall") && !names.some((z) => z.endsWith("mainhall"))))
    .some((t) => names.some((z) => namesMatch(z, t)));
}

const namedCache = new WeakMap<AirportNav, Map<string, Set<string>>>();

function zoneHasTerminal(nav: AirportNav, zone: NavZone, terminalName: string | null): boolean {
  if (!terminalName) return false;
  let byName = namedCache.get(nav);
  if (!byName) namedCache.set(nav, (byName = new Map()));
  let ids = byName.get(terminalName);
  if (!ids) {
    const afterComma = norm(/,([^,]+)$/.exec(terminalName)?.[1] ?? "");
    const isCalledThat = (z: NavZone) => [z.name, ...(z.aliases ?? []), ...(z.terminals ?? [])].some((n) => norm(n) === afterComma);
    const calledThat = afterComma ? nav.zones.filter(isCalledThat) : [];
    ids = new Set((calledThat.length ? calledThat : nav.zones.filter((z) => namedLike(z, terminalName))).map((z) => z.id));
    byName.set(terminalName, ids);
  }
  return ids.has(zone.id);
}

const centroid = (pts: Pt[]): Pt | null =>
  pts.length ? [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length] : null;

const inRules = (zone: NavZone, p: ParsedGate) =>
  (zone.gates ?? []).some((r) => r.prefix === p.prefix && (r.from === undefined || p.number >= r.from) && (r.to === undefined || p.number <= r.to));

const gateByRules = (zone: NavZone, ref: string): ParsedGate | undefined => gatesNamed(ref).find((p) => inRules(zone, p));
const gateByRulesOrFirst = (zone: NavZone, ref: string): ParsedGate | undefined => gateByRules(zone, ref) ?? gatesNamed(ref)[0];

type MapGate = AirportMapData["gates"][number];

const coversGate = (zone: NavZone, ref: string) => gateByRules(zone, ref) !== undefined;

export function gatesOnWay(data: AirportMapData, nav: AirportNav, zones: readonly string[]): { label: string; x: number; y: number }[] {
  const out = new Map<MapGate, { label: string; x: number; y: number }>();
  for (const id of zones) {
    const zone = nav.zones.find((z) => z.id === id);
    if (!zone) continue;
    for (const g of gatesInZone(data, nav, zone))
      if (!out.has(g)) out.set(g, { label: gateByRulesOrFirst(zone, g.ref)?.label ?? gateName(g.ref), x: g.x, y: g.y });
  }
  return [...out.values()];
}

export function terminalGates(data: AirportMapData, nav: AirportNav): MapGate[] {
  const inAZone = new Set(nav.zones.flatMap((z) => gatesInZone(data, nav, z)));
  return inAZone.size ? data.gates.filter((g) => inAZone.has(g)) : data.gates;
}

const zoneGateCache = new WeakMap<AirportMapData, Map<string, MapGate[]>>();

function gatesInZone(data: AirportMapData, nav: AirportNav, zone: NavZone): MapGate[] {
  let byZone = zoneGateCache.get(data);
  if (!byZone) zoneGateCache.set(data, (byZone = new Map()));
  const hit = byZone.get(zone.id);
  if (hit) return hit;
  const others = nav.zones.filter((z) => z.id !== zone.id);
  if (!zone.gates?.length) {
    const buildingsWithOthersGates = new Set(data.gates.filter((g) => others.some((z) => coversGate(z, g.ref))).map((g) => g.t));
    const out = data.gates.filter((g) => zoneHasTerminal(nav, zone, g.t) && !buildingsWithOthersGates.has(g.t));
    byZone.set(zone.id, out);
    return out;
  }
  const rivals = (g: MapGate) => others.filter((z) => gatesNamed(g.ref).some((p) => inRules(zone, p) && inRules(z, p)));
  // A gate drawn in a building only another zone claims is that zone's if its number fits there too (JFK Terminal 1's
  // gate 9 isn't Terminal 8's); otherwise it's this zone's wherever OSM drew it (IAH's D7–D9, in Terminal C's outline).
  const mine = data.gates.filter((g) => coversGate(zone, g.ref) && (zoneHasTerminal(nav, zone, g.t) || !rivals(g).some((z) => zoneHasTerminal(nav, z, g.t))));
  const inTerminal = mine.filter((g) => zoneHasTerminal(nav, zone, g.t));
  let out: MapGate[];
  if (inTerminal.length) {
    // Plus gates in buildings OSM names otherwise: numbered so only this zone fits (LAX's Midfield Satellite, gates
    // 201–210, for Tom Bradley), or continuing from the zone's own gates (ORD's E and F concourses off Terminal 2's
    // main building), but not a separate terminal with the same numbers (JFK Terminal 7's for Terminal 8).
    const rest = mine.filter((g) => !zoneHasTerminal(nav, zone, g.t));
    out = [...inTerminal, ...rest.filter((g) => !rivals(g).length)];
    for (let grew = true; grew; ) {
      grew = false;
      for (const g of rest)
        if (!out.includes(g) && out.some((h) => Math.hypot(h.x - g.x, h.y - g.y) < 150)) {
          out.push(g);
          grew = true;
        }
    }
  } else if (data.terminals.some((t) => zoneHasTerminal(nav, zone, t.name))) {
    // The zone's own building is mapped but none of its gates are (LAX T5 mid-rebuild): gates in another building
    // (LAX's remote Eagle terminal, gates 52A–I) aren't this zone's.
    out = mine.filter((g) => !g.t);
  } else out = mine;
  byZone.set(zone.id, out);
  return out;
}

/** The zone's hub gate: the gate nearest the middle of all its gates. */
function hubGate(data: AirportMapData, nav: AirportNav, zone: NavZone): MapGate | null {
  const gates = gatesInZone(data, nav, zone);
  const c = centroid(gates.map((g) => [g.x, g.y]));
  if (!c) return null;
  return gates.reduce((a, b) => (Math.hypot(a.x - c[0], a.y - c[1]) <= Math.hypot(b.x - c[0], b.y - c[1]) ? a : b));
}

/** A rough middle for a zone without the walkable grid: its hub gate, else the middle of its terminal building. */
function roughAnchor(data: AirportMapData, nav: AirportNav, zone: NavZone): Pt | null {
  const hub = hubGate(data, nav, zone);
  if (hub) return [hub.x, hub.y];
  const shapes = data.terminals.filter((t) => zoneHasTerminal(nav, zone, t.name));
  return centroid(shapes.flatMap((s) => s.rings.flat()));
}

const gateLabel = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

function numberedNear(data: AirportMapData, nav: AirportNav, zone: NavZone, p: ParsedGate, maxNumbersAway: number): { n: number; g: MapGate }[] {
  const near = gatesInZone(data, nav, zone).flatMap((g) =>
    gatesNamed(g.ref)
      .filter((q) => Math.abs(q.number - p.number) <= maxNumbersAway)
      .map((q) => ({ n: q.number, letter: q.prefix, g })),
  );
  const withItsLetter = near.filter((x) => x.letter === p.prefix);
  if (withItsLetter.length) return withItsLetter;
  const letters = new Set(near.map((x) => x.letter));
  const isLetterLeftOut = letters.size === 1 && (!p.prefix || letters.has(""));
  return isLetterLeftOut ? near : [];
}

/**
 * OSM gates that are this gate: `own` are the zone's gates (gatesInZone); `loose` aren't in any zone's buildings
 * (untagged, or in a building no zone claims), so they're this gate only if they're in the zone's area. Same-numbered
 * gates in another zone's terminal (JFK Terminal 1's gate 9 for Terminal 8) are neither.
 */
function gateCandidates(data: AirportMapData, nav: AirportNav, zone: NavZone, label: string) {
  const ref = gateLabel(label);
  const same = data.gates.filter((g) => refCovers(g.ref, ref));
  const mine = new Set(gatesInZone(data, nav, zone));
  const own = same.filter((g) => mine.has(g));
  const p = parseGate(label);
  return {
    own: own.length || !p ? own : numberedNear(data, nav, zone, p, 0).map((x) => x.g),
    loose: same.filter((g) => !mine.has(g) && !nav.zones.some((z) => zoneHasTerminal(nav, z, g.t))),
  };
}

export function gateNodes(data: AirportMapData, nav: AirportNav, zoneId: string, label: string): AirportMapData["gates"] {
  const zone = nav.zones.find((z) => z.id === zoneId);
  if (!zone) return [];
  const { own, loose } = gateCandidates(data, nav, zone, label);
  return own.length ? own : loose;
}

interface NearbyGate {
  numberOffset: number;
  p: Pt;
}

function betweenNumbers(gates: NearbyGate[]): Pt | null {
  const below = Math.max(...gates.filter((x) => x.numberOffset < 0).map((x) => x.numberOffset));
  const above = Math.min(...gates.filter((x) => x.numberOffset > 0).map((x) => x.numberOffset));
  // The closest pair of nodes with those numbers (a gate can have several).
  let best: [Pt, Pt] | null = null;
  for (const a of gates.filter((x) => x.numberOffset === below))
    for (const b of gates.filter((x) => x.numberOffset === above)) if (!best || distance(a.p, b.p) < distance(best[0], best[1])) best = [a.p, b.p];
  const areOnOnePier = best && distance(best[0], best[1]) <= 70 * (above - below);
  if (!best || !areOnOnePier) return null;
  const [[ax, ay], [bx, by]] = best;
  const t = -below / (above - below);
  return [ax + (bx - ax) * t, ay + (by - ay) * t];
}

function besideNearestNumber(gates: NearbyGate[]): Pt | null {
  const nearest = Math.min(...gates.map((x) => Math.abs(x.numberOffset)));
  return centroid(gates.filter((x) => Math.abs(x.numberOffset) === nearest).map((x) => x.p));
}

const MAX_NUMBERS_AWAY = 5;

function gateGuesses(data: AirportMapData, nav: AirportNav, zone: NavZone, label: string): Pt[] {
  const p = parseGate(label);
  if (!p) return [];
  const near: NearbyGate[] = numberedNear(data, nav, zone, p, MAX_NUMBERS_AWAY).map(({ n, g }) => ({ numberOffset: n - p.number, p: [g.x, g.y] }));
  const sameSide = near.filter((x) => x.numberOffset % 2 === 0);
  const nextDoor = sameSide.filter((x) => Math.abs(x.numberOffset) === 2);
  const guess = betweenNumbers(sameSide) ?? besideNearestNumber(nextDoor) ?? betweenNumbers(near) ?? besideNearestNumber(near);
  const closestNumbersFirst = [...near].sort((a, b) => Math.abs(a.numberOffset) - Math.abs(b.numberOffset)).map((x) => x.p);
  return guess ? [guess, ...closestNumbersFirst] : [];
}

const FEW_GATES_APART_METERS = 120;

function betweenItsNeighbors(data: AirportMapData, nav: AirportNav, zone: NavZone, label: string): Pt[] {
  const p = parseGate(label);
  if (!p) return [];
  const neighbors = (numberOffset: number) => numberedNear(data, nav, zone, p, 2).filter(({ n }) => n - p.number === numberOffset).map(({ g }): Pt => [g.x, g.y]);
  for (const apart of [2, 1]) {
    const pairs = neighbors(-apart).flatMap((a) => neighbors(apart).map((b) => [a, b] as const));
    const [closest] = pairs.sort((x, y) => distance(...x) - distance(...y));
    if (closest && distance(...closest) <= FEW_GATES_APART_METERS) return [[(closest[0][0] + closest[1][0]) / 2, (closest[0][1] + closest[1][1]) / 2]];
  }
  return [];
}

/** Where a specific gate is (e.g. "B18" in zone B): the zone's OSM gate, else an estimate from its neighbours. */
export function gatePoint(data: AirportMapData, nav: AirportNav, zone: NavZone, label: string): Pt | null {
  const { own, loose } = gateCandidates(data, nav, zone, label);
  const anchor = roughAnchor(data, nav, zone);
  const nearest = (gates: MapGate[]) =>
    gates.length ? gates.reduce((a, b) => (!anchor || distance([a.x, a.y], anchor) <= distance([b.x, b.y], anchor) ? a : b)) : null;
  const g = nearest(own);
  if (g) return [g.x, g.y];
  const [guess] = gateGuesses(data, nav, zone, label);
  if (guess) return guess;
  // Untagged, or in a building no zone claims: only if it's near the zone's other gates.
  const l = nearest(loose);
  return l && (!anchor || distance([l.x, l.y], anchor) < 400) ? [l.x, l.y] : null;
}

// --- Zones on the walkable grid ---------------------------------------------------------------------------------

interface ZoneInfo {
  zone: NavZone;
  /**
   * The hub of the zone, inside the building: where its train stops (but for a zone with several stations, see
   * zoneStations), you come in from security and lounges without a gate sit. For a concourse, a roomy spot near the
   * middle of its part of the building (the core where ATL's and DEN's trains stop; mid-arc on DFW's curved terminals);
   * for a zone without gates (a main hall or atrium), a roomy spot on the side of the zones it connects to, a little
   * away from other zones' gates.
   */
  anchor: Pt | null;
}

interface Crossing {
  a: Pt;
  b: Pt;
  d: number;
}

interface ZoneIndex {
  nav: AirportNav;
  g: WalkGrid;
  zones: ZoneInfo[];
  byId: Map<string, number>;
  /** Which zone each walkable cell belongs to: the nearest zone seed (gates, own building) by walking; -1 if none. */
  label: Int16Array;
  /** Which zones' own buildings cover each cell (a bit per zone; a main hall no zone claims has none). */
  own: Uint16Array;
  /** The zones each zone has a walkway to (a bit per zone). */
  walkLinks: number[];
  sameFloorPlan: ZoneMask[];
  sharedZones: Uint16Array;
  maxWalkwayMeters: Map<number, number>;
  /** Components each zone's cells are in. */
  comps: Set<number>[];
  hallsWithoutGates: ReadonlySet<number>;
  /** Where two zones meet (key pairKey(a, b)). */
  doors: Map<number, Pt>;
  /** Fixed places to cross between zones or buildings the map doesn't join (one per pair, whatever the route). */
  crossings: Map<string, Crossing | null>;
  /** Stations of the zones with several (see zoneStations), by zone index. */
  stations: Map<number, Pt[]>;
  middles: Map<number, Pt | null>;
  legs: Map<string, Piece[] | null>;
  /** Each zone's outer walls (see facades). */
  facades?: Facade[];
  placements?: Map<string, Placement>;
  placementJob?: Generator<void, void>;
  markers?: ZoneMarker[];
  markerJob?: Generator<void, void>;
  /** What's still to work out ahead of the first route (crossings, stations; see prepareMapStep); empty once done. */
  pending?: (() => void)[];
}

export const MAX_ZONES = 16;
type ZoneMask = number;
/**
 * Longest walkway the map draws where OSM has none, unless airport-nav.ts names one there (LAX's Midfield Satellite
 * tunnel is about 280 m on the map).
 */
const MAX_CONNECTOR = 300;
/** A gate takes the cells of another zone's building within this many meters of it (see buildIndex). */
const FOREIGN_GATE = 20;
const SHARED_GATE_METERS = 45;
const ENOUGH_GATES = 4;
const MIN_SHARE_OF_BUILDINGS_GATES = 0.2;
const STACKED_GATE_METERS = 30;
const bit = (k: number): ZoneMask => 1 << k;
const hasZone = (mask: ZoneMask, k: number) => ((mask >> k) & 1) === 1;
const firstZone = (mask: ZoneMask) => 31 - Math.clz32(mask & -mask);
const pairKey = (a: number, b: number) => Math.min(a, b) * MAX_ZONES + Math.max(a, b);

const indexCache = new WeakMap<AirportMapData, WeakMap<AirportNav, ZoneIndex | null>>();
const indexJobs = new WeakMap<AirportMapData, WeakMap<AirportNav, Generator<void, ZoneIndex | null>>>();

/** Zones laid out on the walkable grid (built once per map and nav), or null when the map has no buildings. */
function zoneIndex(data: AirportMapData, nav: AirportNav): ZoneIndex | null {
  while (!zoneIndexStep(data, nav));
  return indexCache.get(data)!.get(nav)!;
}

/** Does the next piece of laying out the zones (see buildIndex); true once they are. */
function zoneIndexStep(data: AirportMapData, nav: AirportNav): boolean {
  let byNav = indexCache.get(data);
  if (!byNav) indexCache.set(data, (byNav = new WeakMap()));
  if (byNav.has(nav)) return true;
  let jobs = indexJobs.get(data);
  if (!jobs) indexJobs.set(data, (jobs = new WeakMap()));
  let job = jobs.get(nav);
  if (!job) jobs.set(nav, (job = buildIndex(data, nav)));
  const step = job.next();
  if (!step.done) return false;
  byNav.set(nav, step.value);
  jobs.delete(nav);
  return true;
}

/** Best cell within `radius` meters of a cell by `score` (higher is better), among cells `ok` allows; -1 if none. */
function bestNear(g: WalkGrid, from: number, radius: number, ok: (cell: number) => boolean, score: (cell: number, d: number) => number): number {
  const fc = from % g.cols;
  const fr = (from - fc) / g.cols;
  const R = Math.ceil(radius / g.cell);
  let best = -1;
  let bestScore = -Infinity;
  for (let y = Math.max(0, fr - R); y <= Math.min(g.rows - 1, fr + R); y++) {
    for (let x = Math.max(0, fc - R); x <= Math.min(g.cols - 1, fc + R); x++) {
      const i = y * g.cols + x;
      if (!g.walk[i]) continue;
      const d = Math.sqrt((x - fc) ** 2 + (y - fr) ** 2) * g.cell;
      if (d > radius || !ok(i)) continue;
      const s = score(i, d);
      if (s > bestScore) [best, bestScore] = [i, s];
    }
  }
  return best;
}

/**
 * Mean distance from each of `cells` to `pts`, with points closer than 40 m to one already counted left out (so a
 * dense patch counts about as much as the same area elsewhere), and at most 24 of them: plenty for a smooth mean.
 */
function meanDistances(g: WalkGrid, cells: number[], pts: Pt[]): Float64Array {
  const spread: Pt[] = [];
  for (const p of pts) if (!spread.some((q) => distance(p, q) < 40)) spread.push(p);
  const step = Math.max(1, Math.ceil(spread.length / 24));
  const sample = spread.filter((_, i) => i % step === 0);
  const out = new Float64Array(cells.length);
  const [qx, qy] = [Float64Array.from(sample, (q) => q[0]), Float64Array.from(sample, (q) => q[1])];
  for (let x = 0; x < cells.length; x++) {
    const c = cells[x] % g.cols;
    const px = g.x0 + (c + 0.5) * g.cell;
    const py = g.y0 + ((cells[x] - c) / g.cols + 0.5) * g.cell;
    let s = 0;
    for (let k = 0; k < qx.length; k++) s += Math.sqrt((px - qx[k]) ** 2 + (py - qy[k]) ** 2);
    out[x] = s / qx.length;
  }
  return out;
}

const minOf = (xs: ArrayLike<number>) => {
  let m = Infinity;
  for (let i = 0; i < xs.length; i++) if (xs[i] < m) m = xs[i];
  return m;
};

/** Lays out the zones on the walkable grid, in pieces (it yields between them) so it can run over idle callbacks. */
function* buildIndex(data: AirportMapData, nav: AirportNav): Generator<void, ZoneIndex | null> {
  const g = walkGrid(data);
  if (!g) return null;
  const n = g.cols * g.rows;
  const zones = nav.zones.slice(0, MAX_ZONES);
  const byId = new Map(zones.map((z, k) => [z.id, k]));

  // Which zones' buildings cover each cell (a bit per zone).
  const inZone = new Uint16Array(n);
  const rings = terminalRings(data);
  const holes = terminalHoles(data);
  const gatesOf = zones.map((z) => gatesInZone(data, nav, z));
  const hasEnoughGates = (k: number) => gatesOf[k].length >= ENOUGH_GATES;
  const terminalsOf: number[][] = zones.map(() => []);
  data.terminals.forEach((t, ti) => {
    const here = gatesOf.map((gates) => gates.filter((gt) => gt.t === t.name).length);
    const all = here.reduce((s, x) => s + x, 0);
    const areItsGatesElsewhere = (k: number) => all > 0 && !here[k] && hasEnoughGates(k);
    const isNamedFor = zones.map((z, k) => zoneHasTerminal(nav, z, t.name) && !areItsGatesElsewhere(k));
    if (!isNamedFor.includes(true)) return;
    const hasShareOfGates = (k: number) => here[k] >= ENOUGH_GATES && here[k] >= MIN_SHARE_OF_BUILDINGS_GATES * all;
    const mask = zones.reduce((m, _, k) => (isNamedFor[k] || hasShareOfGates(k) ? m | bit(k) : m), 0);
    terminalsOf.forEach((ts, k) => hasZone(mask, k) && ts.push(ti));
    rasterize(g, rings[ti], inZone, mask, holes[ti]);
  });
  const shareRightBy = (a: number, b: number) =>
    gatesOf[a].filter((p) => gatesOf[b].some((q) => Math.hypot(p.x - q.x, p.y - q.y) < STACKED_GATE_METERS)).length / gatesOf[a].length;
  const isAboveOrBelow = (a: number, b: number) => Math.max(shareRightBy(a, b), shareRightBy(b, a)) >= 0.5;
  const cantBeToldApart = (a: number, b: number) => {
    const isMissingGates = Boolean(zones[a].gates?.length && zones[b].gates?.length) && !(gatesOf[a].length && gatesOf[b].length);
    return isMissingGates && terminalsOf[a].length > 0 && String(terminalsOf[a]) === String(terminalsOf[b]);
  };
  const shareFloorPlan = (a: number, b: number) => (hasEnoughGates(a) && hasEnoughGates(b) ? isAboveOrBelow(a, b) : cantBeToldApart(a, b));
  const sameFloorPlan = zones.map((_, a) => zones.reduce((m, _z, b) => (a !== b && shareFloorPlan(a, b) ? m | bit(b) : m), bit(a)));
  const zonesByLabel = zones.map((_, l) => zones.flatMap((_z, k) => (hasZone(sameFloorPlan[k], l) ? [k] : [])));
  yield;
  // Gates, moved onto the building when OSM puts them out at the aircraft stand.
  const zoneGates = gatesOf.map((gates) => gates.map((gt) => ({ gt, cell: nearestCell(g, [gt.x, gt.y], 60) })).filter((x) => x.cell >= 0));
  const gateCells = zoneGates.map((zg) => zg.map((x) => x.cell));
  const allGates = gateCells.flat();
  let gateDist: Float32Array | null = null;
  /** Meters walked from each cell to the nearest gate of any zone (worked out, in pieces, when first needed). */
  const distToGates = function* (): Generator<void, Float32Array | null> {
    if (!gateDist && allGates.length) gateDist = (yield* nearestSeedsJob(g, allGates.map((cell) => ({ cell, label: 0 })))).dist;
    return gateDist;
  };

  yield;
  // Seeds: each zone's gates, and the cells only its own buildings cover, but for those right by another zone's gate
  // and none of its own (IAH's D7–D9, in Terminal C's outline), which go with the gate.
  const seeds: { cell: number; label: number }[] = [];
  gateCells.forEach((cells, k) => cells.forEach((cell) => seeds.push({ cell, label: k })));
  const [byGateOf, sharedZones] = [new Uint16Array(n), new Uint16Array(n)];
  const near = Math.ceil(FOREIGN_GATE / g.cell);
  zoneGates.forEach((gates, k) =>
    gates.forEach(({ gt, cell }) => {
      const sharing = gatesOf.reduce((m, all, j) => (all.includes(gt) ? m | bit(j) : m), 0);
      const isShared = sharing !== bit(k);
      const R = isShared ? Math.ceil(SHARED_GATE_METERS / g.cell) : near;
      const [c0, r0] = [cell % g.cols, Math.floor(cell / g.cols)];
      for (let y = Math.max(0, r0 - R); y <= Math.min(g.rows - 1, r0 + R); y++)
        for (let x = Math.max(0, c0 - R); x <= Math.min(g.cols - 1, c0 + R); x++) {
          const d2 = (x - c0) ** 2 + (y - r0) ** 2;
          if (d2 <= near * near) byGateOf[y * g.cols + x] |= bit(k);
          if (isShared && d2 <= R * R) sharedZones[y * g.cols + x] |= sharing;
        }
    }),
  );
  const own: number[][] = zones.map(() => []);
  for (let i = 0; i < n; i++) {
    const m = inZone[i];
    if (!m || !g.walk[i]) continue;
    const first = firstZone(m);
    const isOnOneFloorPlan = (m & ~sameFloorPlan[first]) === 0;
    const isOnlyByOthersGates = byGateOf[i] !== 0 && (byGateOf[i] & m) === 0;
    if (isOnOneFloorPlan && !isOnlyByOthersGates && !isPublicBuilding(zones[first])) seeds.push({ cell: i, label: first });
    for (let k = 0; k < zones.length; k++) if (m & bit(k)) own[k].push(i);
  }
  /** Zones joined to zone k by any link (walkway, train, bus) that have gates on the map. */
  const linkedTo = (k: number) =>
    nav.links
      .filter((l) => l.a === zones[k].id || l.b === zones[k].id)
      .map((l) => ({ mode: l.mode, j: byId.get(l.a === zones[k].id ? l.b : l.a) }))
      .filter((x): x is { mode: typeof x.mode; j: number } => x.j !== undefined && gateCells[x.j].length > 0);

  /**
   * A gate-less zone's middle (a main hall, an atrium), in its own buildings if any are named for it. Between the
   * gated zones it opens onto by walkway when there are two or more (JFK T4's main hall is between Concourses A and B,
   * not the AirTrain building at the end of the same outline); else on the side facing the zones it links to (IAD's
   * AeroTrain leaves the main terminal on its south side, DEN's trains the north end of Jeppesen); else the roomiest
   * spot near the middle of its buildings. Always a little away from other zones' gates.
   */
  const gatelessAnchor = function* (k: number): Generator<void, Pt | null> {
    const z = zones[k];
    const isMissingItsGates = Boolean(z.gates?.length);
    const links = isMissingItsGates ? [] : linkedTo(k);
    const walkLinked = [...new Set(links.filter((x) => x.mode === "walk").map((x) => x.j))];
    const isInNamelessHall = !own[k].length && walkLinked.length >= 2;
    const cells = isInNamelessHall ? Array.from({ length: n }, (_, i) => i).filter((i) => g.walk[i] === 1) : own[k];
    if (!cells.length) {
      // No building on the map: the middle of whatever is named like it, if that's near anything.
      const rough = roughAnchor(data, nav, z);
      const c = rough ? nearestCell(g, rough, 300) : -1;
      return c >= 0 ? cellCenter(g, nudgeCell(g, c, 30, 20)) : null;
    }
    const gd = yield* distToGates();
    const gateTerm = (i: number) => (gd ? 0.3 * Math.max(0, 60 - gd[i]) : 0);
    let score: ((i: number, x: number) => number) | null = null;
    if (walkLinked.length) {
      // Walking distance to each of those zones' gates: least in total (and evenly split) on the way between them;
      // with one, near the walkway to it (IAD's main terminal by the Z gates, not out in the landside hall).
      const fields: Float32Array[] = [];
      for (const j of walkLinked) fields.push((yield* nearestSeedsJob(g, gateCells[j].map((cell) => ({ cell, label: 0 })))).dist);
      const cost = new Float64Array(cells.length);
      let least = Infinity;
      cells.forEach((i, x) => {
        let [sum, lo, hi] = [0, Infinity, -Infinity];
        for (const f of fields) [sum, lo, hi] = [sum + f[i], Math.min(lo, f[i]), Math.max(hi, f[i])];
        cost[x] = sum + 0.5 * (hi - lo);
        least = Math.min(least, cost[x]);
      });
      if (Number.isFinite(least))
        score =
          walkLinked.length >= 2
            ? (i, x) => Math.min(g.clear[i], 40) - 0.15 * (cost[x] - least)
            : (i, x) => Math.min(g.clear[i], 15) - 0.15 * (cost[x] - least) - gateTerm(i);
    }
    if (!score && links.length) {
      const toward = meanDistances(g, cells, [...new Set(links.map((x) => x.j))].flatMap((j) => gateCells[j].map((c) => cellCenter(g, c))));
      const least = minOf(toward);
      score = (i, x) => Math.min(g.clear[i], 15) - 0.25 * (toward[x] - least) - gateTerm(i);
    }
    if (!score) {
      const mid = centroid(cells.map((i) => cellCenter(g, i)))!;
      score = (i) => {
        const [x, y] = cellCenter(g, i);
        return Math.min(g.clear[i], 40) - 0.05 * Math.hypot(x - mid[0], y - mid[1]) - gateTerm(i);
      };
    }
    let best = cells[0];
    let bestScore = -Infinity;
    cells.forEach((i, x) => {
      const v = score!(i, x);
      if (v > bestScore) [best, bestScore] = [i, v];
    });
    return cellCenter(g, best);
  };
  yield;
  const gatedOnFloorPlan = zones.map((_, k) => (gateCells[k].length ? k : zones.findIndex((_z, j) => gateCells[j].length > 0 && hasZone(sameFloorPlan[k], j))));
  const anchors: (Pt | null)[] = [];
  for (let k = 0; k < zones.length; k++) {
    anchors.push(gatedOnFloorPlan[k] >= 0 ? null : yield* gatelessAnchor(k));
    if (anchors[k]) yield;
  }
  anchors.forEach((a, k) => a && !isPublicBuilding(zones[k]) && seeds.push({ cell: cellAt(g, a), label: k }));
  const { label, dist: seedDist } = yield* nearestSeedsJob(g, seeds);
  const around = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => dy * g.cols + dx));
  zones.forEach((z, k) => {
    if (!isPublicBuilding(z)) return;
    for (const i of own[k])
      for (const step of around) {
        const isItsOuterWall = g.walk[i + step] > 0 && !inZone[i + step];
        if (step === 0 || isItsOuterWall) [label[i + step], seedDist[i + step]] = [k, 0];
      }
  });
  yield;

  // How many of each zone's cells are in each component (building).
  const compCount = new Int32Array(zones.length * g.comps);
  const hallsWithoutGates = new Set<number>();
  const checkInHalls = zones.reduce((m, z, k) => (isBeforeSecurity(z) ? m | bit(k) : m), 0);
  for (let i = 0; i < n; i++) {
    const isInUnreachedBuilding = label[i] < 0 && inZone[i] > 0 && g.walk[i] > 0;
    if (isInUnreachedBuilding) {
      label[i] = firstZone(inZone[i]);
      hallsWithoutGates.add(g.comp[i]);
      sharedZones[i] |= inZone[i];
    } else if (label[i] >= 0 && hasZone(checkInHalls, label[i])) sharedZones[i] |= inZone[i] & checkInHalls;
    if (label[i] >= 0) for (const k of zonesByLabel[label[i]]) compCount[k * g.comps + g.comp[i]]++;
  }
  const comps = zones.map((_, k) => new Set(Array.from({ length: g.comps }, (_, c) => c).filter((c) => compCount[k * g.comps + c] > 0)));
  yield;

  // Gated zones' middles, in the zone's main building (the biggest one with its gates: JFK's Terminal 1, not the
  // gate-less New Terminal One next door). Candidates every other row and column.
  const candidates: number[][] = zones.map(() => []);
  for (let r = 0; r < g.rows; r += 2)
    for (let c = 0; c < g.cols; c += 2) {
      const i = r * g.cols + c;
      if (label[i] >= 0) for (const k of zonesByLabel[label[i]]) candidates[k].push(i);
    }
  yield;
  for (let k = 0; k < zones.length; k++) {
    if (anchors[k] || !zoneGates[k].length) continue;
    const withGates = [...new Set(zoneGates[k].map((x) => g.comp[x.cell]))];
    const main = withGates.reduce((a, b) => (compCount[k * g.comps + a] >= compCount[k * g.comps + b] ? a : b));
    let cells = candidates[k].filter((i) => g.comp[i] === main && (inZone[i] & bit(k)) !== 0);
    if (!cells.length) cells = candidates[k].filter((i) => g.comp[i] === main);
    if (!cells.length) {
      anchors[k] = cellCenter(g, zoneGates[k][0].cell);
      continue;
    }
    // Roomy (a concourse's core, where the trains stop) but central: the mean distance to the rest of the zone's part
    // of the building grows slowly along a concourse (DEN C's core is well off the middle of its gates) and fast
    // toward the end of an arc (DFW B's middle is mid-arc, not the roomy hall at one end).
    const mean = meanDistances(g, cells, cells.filter((_, x) => x % Math.max(1, Math.floor(cells.length / 400)) === 0).map((i) => cellCenter(g, i)));
    const least = minOf(mean);
    let best = cells[0];
    let bestScore = -Infinity;
    cells.forEach((i, x) => {
      // Never on a narrow neck (SEA's Concourse C where it joins the main terminal).
      const v = Math.min(g.clear[i], 45) - 0.5 * (mean[x] - least) - 2 * Math.max(0, 12 - g.room[i]);
      if (v > bestScore) [best, bestScore] = [i, v];
    });
    anchors[k] = cellCenter(g, nudgeCell(g, best, 6, 25, (i) => label[i] >= 0 && zonesByLabel[label[i]].includes(k)));
    yield;
  }
  gatedOnFloorPlan.forEach((j, k) => j >= 0 && (anchors[k] = anchors[j]));

  // Doors: where two zones' cells touch, at the point nearest both zones' seeds (the narrowest gap between them),
  // moved to the roomiest spot of the passage nearby.
  const doorAt = new Map<number, { i: number; j: number; v: number }>();
  const rowsPerStep = Math.max(1, Math.ceil(400_000 / g.cols));
  for (let r = 0; r < g.rows; r += rowsPerStep) {
    findDoors(g, label, seedDist, r * g.cols, Math.min(g.rows, r + rowsPerStep) * g.cols, doorAt);
    yield;
  }
  const doors = new Map<number, Pt>();
  for (const [key, { i, j }] of doorAt) {
    const [a, b] = [label[i], label[j]];
    const c = bestNear(g, i, 30, (x) => (label[x] === a || label[x] === b) && g.comp[x] === g.comp[i], (x, d) => Math.min(g.clear[x], 15) - 0.25 * d);
    doors.set(key, cellCenter(g, c >= 0 ? c : i));
  }

  const walkLinks = zones.map((z) =>
    nav.links.reduce((m, l) => {
      const other = l.mode !== "walk" ? undefined : l.a === z.id ? byId.get(l.b) : l.b === z.id ? byId.get(l.a) : undefined;
      return other === undefined ? m : m | bit(other);
    }, 0),
  );
  return {
    nav,
    g,
    zones: zones.map((zone, k) => ({ zone, anchor: anchors[k] })),
    byId,
    label,
    own: inZone,
    walkLinks,
    sameFloorPlan,
    sharedZones,
    maxWalkwayMeters: new Map(
      nav.links.flatMap((l) => {
        const [a, b] = [byId.get(l.a), byId.get(l.b)];
        const isNamedWalkway = l.mode === "walk" && l.via;
        return isNamedWalkway && a !== undefined && b !== undefined ? [[pairKey(a, b), Math.max(MAX_CONNECTOR, l.minutes * WALK_METERS_PER_MINUTE)] as const] : [];
      }),
    ),
    comps,
    hallsWithoutGates,
    doors,
    crossings: new Map(),
    stations: new Map(),
    middles: new Map(),
    legs: new Map(),
  };
}

/** Where two zones' cells touch (cells `from` to `to`), keeping the pair nearest both zones' seeds for each pair. */
function findDoors(g: WalkGrid, label: Int16Array, seedDist: Float32Array, from: number, to: number, doorAt: Map<number, { i: number; j: number; v: number }>) {
  const n = g.cols * g.rows;
  for (let i = from; i < to; i++) {
    const a = label[i];
    if (a < 0) continue;
    for (let side = 0; side < 2; side++) {
      const j = side === 0 ? i + 1 : i + g.cols;
      if (j >= n || (side === 0 && j % g.cols === 0)) continue;
      const b = label[j];
      if (b < 0 || b === a) continue;
      const key = pairKey(a, b);
      const v = seedDist[i] + seedDist[j];
      if (v < (doorAt.get(key)?.v ?? Infinity)) doorAt.set(key, { i, j, v });
    }
  }
}

const isCellIn = (ix: ZoneIndex, k: number, cell: number) =>
  ix.label[cell] >= 0 && (hasZone(ix.sameFloorPlan[k], ix.label[cell]) || hasZone(ix.sharedZones[cell], k));

const LONGEST_JET_BRIDGE_METERS = 160;
const BESIDE_A_GATE_METERS = 15;
const NEARLY_THERE_METERS = 12;
const NEARLY_AS_NEAR_METERS = 6;

function outOfPocket(g: WalkGrid, from: number, gate: Pt, otherGates: readonly Pt[], inZone: (cell: number) => boolean): number {
  const roomiest = (accept: (cell: number) => boolean) =>
    outOfArm(g, from, { want: 6, share: 1, radius: LONGEST_JET_BRIDGE_METERS, reach: LONGEST_JET_BRIDGE_METERS, accept });
  const end = roomiest(inZone);
  const isOnTheWay = (p: Pt) => distance(p, gate) > NEARLY_THERE_METERS && distance(p, cellCenter(g, end)) > NEARLY_THERE_METERS;
  const wayOut = (cellPath(g, from, end) ?? []).map((i) => cellCenter(g, i)).filter(isOnTheWay);
  const isPier = wayOut.some((p) => otherGates.some((other) => distance(p, other) < BESIDE_A_GATE_METERS));
  if (!isPier || !isByTheBuilding(g, gate)) return end;
  const isByThisGate = (i: number) => {
    const p = cellCenter(g, i);
    return inZone(i) && otherGates.every((other) => distance(p, other) > distance(p, gate) - NEARLY_AS_NEAR_METERS);
  };
  const byThisGate = roomiest(isByThisGate);
  return g.room[byThisGate] >= NARROW_PASSAGE_ROOM ? byThisGate : end;
}

/**
 * Where a gate is, moved inside its concourse (off the facade or the apron, toward the middle): the zone's OSM gate,
 * an untagged one in the zone's area, else an estimate from the gates either side (`exact` false). Null when the
 * gate isn't on the map or what we found isn't in the zone (a remote stand, a same-numbered gate elsewhere).
 */
function gateSpot(ix: ZoneIndex, data: AirportMapData, k: number, label: string, guesses = gateGuesses(data, ix.nav, ix.zones[k].zone, label)): { p: Pt; exact: boolean } | null {
  const { g } = ix;
  const zone = ix.zones[k].zone;
  const inZone = (i: number) => isCellIn(ix, k, i);
  const snap = (p: Pt, radius: number): Pt | null => {
    let c = nearestCell(g, p, radius, inZone);
    if (c < 0) return null;
    // Off a sliver OSM draws as part of the terminal (nowhere within 12 m is 6 m wide, like Heathrow T5's): into the
    // nearest roomy spot of the building, if it's not much further.
    if (bestNear(g, c, 12, (i) => g.room[i] >= 3, () => 0) < 0) {
      const roomy = nearestCell(g, p, Math.min(radius, distance(p, cellCenter(g, c)) + 60), (i) => inZone(i) && g.room[i] >= 6);
      if (roomy >= 0) c = roomy;
    }
    // Out of a jet bridge or a gate's stub (JFK's B31), into the concourse it comes off.
    c = outOfArm(g, c, { accept: inZone });
    if (inPocket(g, c)) c = outOfPocket(g, c, p, otherGates, inZone);
    // Well inside the concourse (about 9 m from the real wall where it's that wide), on the gate's side of it.
    return cellCenter(g, nudgeCell(g, c, 30, PIN_ROOM, inZone, g.room));
  };
  const { own, loose } = gateCandidates(data, ix.nav, zone, label);
  const otherGates = data.gates.filter((o) => !own.includes(o) && !loose.includes(o) && !refCovers(o.ref, label)).map((o): Pt => [o.x, o.y]);
  // A gate with several nodes (JFK's A6): the one nearest the zone's middle first.
  const anchor = ix.zones[k].anchor;
  const byMiddle = (gates: MapGate[]) => (anchor ? [...gates].sort((a, b) => distance([a.x, a.y], anchor) - distance([b.x, b.y], anchor)) : gates);
  for (const [gates, radius] of [
    [own, 120],
    [loose, 80],
  ] as const) {
    for (const gt of byMiddle(gates)) {
      const p = snap([gt.x, gt.y], radius);
      if (p) return { p, exact: true };
    }
  }
  for (const guess of guesses) {
    const p = snap(guess, 80);
    if (p) return { p, exact: false };
  }
  return null;
}

const MIN_GATES_FOR_MIDDLE = 4;
const MIN_GATE_SPAN_METERS = 120;
const MAX_METERS_PER_GATE = 75;

function zoneMiddle(ix: ZoneIndex, data: AirportMapData, k: number): Pt | null {
  let middle = ix.middles.get(k);
  if (middle === undefined) ix.middles.set(k, (middle = halfwayAmongGates(ix, data, k) ?? ix.zones[k].anchor));
  return middle;
}

function halfwayAmongGates(ix: ZoneIndex, data: AirportMapData, k: number): Pt | null {
  const { g } = ix;
  const { zone, anchor: hub } = ix.zones[k];
  if (!hub || !zone.gates?.length) return null;
  const comp = g.comp[cellAt(g, hub)];
  const inZone = (c: number) => isCellIn(ix, k, c) && g.comp[c] === comp;
  const cellOfGate = new Map<string, number>();
  for (const gt of gatesInZone(data, ix.nav, zone)) {
    const name = gateName(gt.ref);
    if (cellOfGate.has(name)) continue;
    const c = nearestCell(g, [gt.x, gt.y], 60, inZone);
    if (c >= 0) cellOfGate.set(name, c);
  }
  const gates = [...cellOfGate.values()];
  if (gates.length < MIN_GATES_FOR_MIDDLE) return null;
  const isAtHub = (p: Pt) => distance(p, hub) < 60;
  if (isAtHub(centroid(gates.map((i) => cellCenter(g, i)))!)) return null;
  const farthestGate = (from: number): { cell: number; meters: number } => {
    const d = nearestSeeds(g, [{ cell: from, label: 0 }]).dist;
    const cell = gates.reduce((a, b) => (d[b] > d[a] ? b : a));
    return { cell, meters: d[cell] };
  };
  const oneEnd = farthestGate(cellAt(g, hub));
  const otherEnd = farthestGate(oneEnd.cell);
  const span = otherEnd.meters;
  const areGatesMissing = span > MAX_METERS_PER_GATE * gates.length;
  const isHubCentral = oneEnd.meters <= 0.66 * span;
  if (span < MIN_GATE_SPAN_METERS || areGatesMissing || isHubCentral) return null;
  const path = cellPath(g, oneEnd.cell, otherEnd.cell, zonePenalty(ix, bit(k)))?.filter(inZone).map((i) => cellCenter(g, i));
  if (!path?.length) return null;
  const alongPath = gates
    .map((i) => {
      const p = cellCenter(g, i);
      return path.reduce((best, q, x) => (distance(q, p) < distance(path[best], p) ? x : best), 0);
    })
    .sort((a, b) => a - b);
  const median = (alongPath[Math.floor((alongPath.length - 1) / 2)] + alongPath[Math.floor(alongPath.length / 2)]) / 2;
  const halfway = path[Math.round(median)];
  return isAtHub(halfway) ? null : cellCenter(g, nudgeCell(g, cellAt(g, halfway), 25, 15, inZone, g.room));
}

/** Room (m) a gate's pin (and the You marker at a gate) gets from the real wall, where the building is that wide. */
const PIN_ROOM = 9;
/** Pins sharing a spot spread out this far apart (meters), along the roomy middle of the building. */
const PIN_SPACING = 50;
/** Pins keep this far from zone middles, which the You marker (security, or a concourse with no gate given) uses. */
const MIDDLE_CLEARANCE = 40;

/** Distance from p to segment a–b. */
function segDist(p: Pt, a: Pt, b: Pt): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return Math.sqrt((p[0] - a[0] - t * dx) ** 2 + (p[1] - a[1] - t * dy) ** 2);
}

/**
 * A free spot for a pin near `p`, inside zone k, away from the pins already placed, from zone middles (at least
 * `clearance`) and from the train lines into the zone (`rides`), so a train never runs through a pin before it stops;
 * toward `side` (a unit direction) when the lounge's location says which ("East side").
 */
function freeSpot(
  ix: ZoneIndex,
  p: Pt,
  k: number,
  placed: Pt[],
  middles: Pt[],
  opts: { rides?: [Pt, Pt][]; clearance?: number; side?: Pt | null; spacings?: number[]; pull?: number } = {},
): Pt {
  const { g } = ix;
  const { rides = [], clearance = MIDDLE_CLEARANCE, side = null, spacings = [PIN_SPACING, 20, 12], pull = 0.12 } = opts;
  const from = cellAt(g, p);
  if (from < 0) return p;
  for (const spacing of spacings) {
    const c = bestNear(
      g,
      from,
      140,
      (i) => {
        if (g.comp[i] !== g.comp[from] || !isCellIn(ix, k, i) || g.room[i] < Math.min(6, g.room[from])) return false;
        const q = cellCenter(g, i);
        return placed.every((o) => distance(o, q) >= spacing) && middles.every((m) => distance(m, q) >= Math.min(spacing, clearance));
      },
      (i, d) => {
        const q = cellCenter(g, i);
        const nearRide = rides.reduce((s, [a, b]) => s + Math.max(0, 30 - segDist(q, a, b)), 0);
        const toward = side ? 0.2 * ((q[0] - p[0]) * side[0] + (q[1] - p[1]) * side[1]) : 0;
        return Math.min(g.room[i], 18) - pull * d - 0.5 * nearRide + toward;
      },
    );
    if (c >= 0) return cellCenter(g, c);
  }
  return p;
}

function pinByGate(ix: ZoneIndex, data: AirportMapData, k: number, gate: string): { p: Pt; k: number } | null {
  const p = gateSpot(ix, data, k, gate)?.p;
  if (!p) return null;
  const { g, label, sharedZones } = ix;
  const c = cellAt(g, p);
  const isOnSharedStub = g.room[c] < 6 && sharedZones[c] > 0;
  if (!isOnSharedStub) return { p, k };
  const concourse = nearestCell(g, p, 50, (i) => g.room[i] >= 6 && g.comp[i] === g.comp[c] && label[i] >= 0 && hasZone(sharedZones[c], label[i]));
  return concourse < 0 ? { p, k } : { p: cellCenter(g, concourse), k: label[concourse] };
}

function directionTo(from: Pt, to: Pt | null): Pt | null {
  const d = to ? distance(from, to) : 0;
  return to && d > 1 ? [(to[0] - from[0]) / d, (to[1] - from[1]) / d] : null;
}

function ownSpot(l: Lounge): Pt | null {
  return l.spot ? projector(l.airportCode)({ lat: l.spot[0], lon: l.spot[1] }) : null;
}

function ownSpotIndoors(ix: ZoneIndex, k: number, l: Lounge): Pt | null {
  const p = ownSpot(l);
  if (!p) return null;
  const roomy = (i: number) => isCellIn(ix, k, i) && ix.g.room[i] >= PIN_ROOM - 3;
  const c = cellAt(ix.g, p);
  return c >= 0 && roomy(c) ? p : (snapPoint(ix.g, p, { radius: 20, nudge: 0, accept: roomy }) ?? p);
}

interface Placement {
  p: Pt;
  known: boolean;
}

function zonesCalled(ix: ZoneIndex, name: string): number[] {
  const k = ix.byId.get(name);
  if (k !== undefined) return [k];
  return ix.zones.flatMap(({ zone }, j) => (zone.gates?.some((r) => r.prefix === name) ? [j] : []));
}

function betweenZones(ix: ZoneIndex, k: number, a: string, b: string): Pt | null {
  const pairs = zonesCalled(ix, a).flatMap((i) => zonesCalled(ix, b).map((j) => [i, j]));
  for (const [i, j] of pairs) {
    const door = ix.doors.get(pairKey(i, j));
    if (door) return door;
  }
  for (const [i, j] of pairs) {
    const [toA, toB] = [ix.doors.get(pairKey(i, k)), ix.doors.get(pairKey(j, k))];
    if (toA && toB) return snapPoint(ix.g, [(toA[0] + toB[0]) / 2, (toA[1] + toB[1]) / 2], { accept: (c) => isCellIn(ix, k, c) });
  }
  return null;
}

function wayInto(ix: ZoneIndex, k: number, name: string): Pt | null {
  const zone = ix.byId.get(name);
  if (zone === undefined) return null;
  const isLoungeInIt = hasZone(ix.sameFloorPlan[k], zone);
  if (!isLoungeInIt) return ix.doors.get(pairKey(zone, k)) ?? null;
  const joined = [...ix.zones.keys()].filter((j) => hasZone(ix.walkLinks[zone], j) && ix.doors.has(pairKey(j, zone)));
  const comingFrom = joined.find((j) => ix.zones[j].zone.checkpoint) ?? joined[0];
  return comingFrom === undefined ? null : ix.doors.get(pairKey(comingFrom, zone))!;
}

const LANDMARKS: { says: RegExp; at: (ix: ZoneIndex, k: number, a: string, b: string) => Pt | null }[] = [
  { says: /\b(?:between|connecting|corner of) (?:concourses|terminals|piers) ([A-Z0-9]{1,2}) and ([A-Z0-9]{1,2})\b/i, at: betweenZones },
  { says: /\b([A-Z0-9]{1,2})[/–-]([A-Z0-9]{1,2}) connector\b/i, at: betweenZones },
  { says: /\b(?:entrance to|start of|before|by) (?:concourse|terminal|pier) ([A-Z0-9]{1,2})\b/i, at: wayInto },
  { says: /\b(?:center|center core|central core) of (?:the )?concourse\b|\bbetween the [A-Z] and [A-Z] gates\b/i, at: (ix, k) => ix.zones[k].anchor },
];

function landmark(ix: ZoneIndex, k: number, l: Lounge): { p: Pt; vagueness: number } | null {
  for (const [vagueness, { says, at }] of LANDMARKS.entries()) {
    const m = says.exec(l.location ?? "");
    const p = m && at(ix, k, (m[1] ?? "").toUpperCase(), (m[2] ?? "").toUpperCase());
    if (p) return { p, vagueness };
  }
  return null;
}

function areaOf(ix: ZoneIndex, k: number, l: Lounge): { zones: number[]; middle: Pt | null } {
  const twoNamed = /^(?:terminals|concourses) ([A-Z0-9]{1,2})\/([A-Z0-9]{1,2})$/i.exec(l.terminal);
  const whereTheyMeet = twoNamed && betweenZones(ix, k, twoNamed[1], twoNamed[2]);
  if (!whereTheyMeet) return { zones: [k], middle: ix.zones[k].anchor };
  return { zones: [...zonesCalled(ix, twoNamed[1]), ...zonesCalled(ix, twoNamed[2])], middle: whereTheyMeet };
}

function neighbor(l: Lounge, sameZoneFirst: Lounge[], placed: Map<string, Placement>): Placement | null {
  const next = /\b(?:next to|beside)(?: the)? ([^,;.]+)/i.exec(l.location ?? "");
  if (!next) return null;
  const plain = (name: string) => name.trim().toLowerCase().replace(/^the\s+/, "");
  const name = plain(next[1]);
  const other = sameZoneFirst.find((o) => o.id !== l.id && placed.has(o.id) && (name.startsWith(plain(o.name)) || plain(o.name).startsWith(name)));
  return other ? placed.get(other.id)! : null;
}

/** True if a lounge's location places it by another lounge ("next to the …", "beside …"). */
const byLounge = (l: Lounge) => /\b(?:next to|beside)\b/i.test(l.location ?? "");

/** The side of its concourse a lounge's location names ("East side", "north end"), as a unit direction, or null. */
function sideOf(l: Lounge): Pt | null {
  const m = /\b(east|west|north|south)(?:ern)?\b/i.exec(l.location ?? "");
  if (!m) return null;
  return ({ east: [1, 0], west: [-1, 0], north: [0, -1], south: [0, 1] } as Record<string, Pt>)[m[1].toLowerCase()];
}

type PlacedBy = "spot" | "gate" | "landmark" | "zone";
const MOST_EXACT_FIRST: PlacedBy[] = ["spot", "gate", "landmark", "zone"];

function locate(ix: ZoneIndex, data: AirportMapData, k: number, l: Lounge): { k: number; at: Pt; by: PlacedBy; vagueness: number } | null {
  const spot = ownSpotIndoors(ix, k, l);
  if (spot) return { k, at: spot, by: "spot", vagueness: 0 };
  const gate = gateOf(l);
  const pin = gate ? pinByGate(ix, data, k, gate) : null;
  if (pin) return { k: pin.k, at: pin.p, by: "gate", vagueness: 0 };
  const named = landmark(ix, k, l);
  if (named) return { k, at: named.p, by: "landmark", vagueness: named.vagueness };
  const { middle } = areaOf(ix, k, l);
  return middle && { k, at: middle, by: "zone", vagueness: 0 };
}

/**
 * Every lounge at the airport placed on the map: where its data says it is (see locate), else next to its zone's hub
 * (leaving the hub itself for the You marker, and off the train lines), never two on one spot.
 */
function placements(ix: ZoneIndex, data: AirportMapData, nav: AirportNav): Map<string, Placement> {
  if (!ix.placements) {
    ix.placementJob ??= placementsJob(ix, data, nav);
    while (!ix.placementJob.next().done);
  }
  return ix.placements!;
}

/** Works out the placements in pieces (a few lounges at a time), setting ix.placements once done. */
function* placementsJob(ix: ZoneIndex, data: AirportMapData, nav: AirportNav): Generator<void, void> {
  const out = new Map<string, Placement>();
  const items: (NonNullable<ReturnType<typeof locate>> & { l: Lounge })[] = [];
  const all = loungesAt(data.code);
  for (let x = 0; x < all.length; x++) {
    if (x % 4 === 3) yield;
    const l = all[x];
    const k = ix.byId.get(zoneForLounge(nav, l)?.id ?? "");
    const place = k === undefined ? null : locate(ix, data, k, l);
    if (place) items.push({ l, ...place });
  }
  // Lounges by a gate keep their spot; the rest make room around them, those by another lounge after it.
  items.sort(
    (a, b) =>
      MOST_EXACT_FIRST.indexOf(a.by) - MOST_EXACT_FIRST.indexOf(b.by) ||
      a.vagueness - b.vagueness ||
      Number(byLounge(a.l)) - Number(byLounge(b.l)) ||
      a.l.id.localeCompare(b.l.id),
  );
  const placed: Pt[] = [];
  const middles: Pt[] = [];
  for (let k = 0; k < ix.zones.length; k++) {
    const [hub, mid] = [ix.zones[k].anchor, zoneMiddle(ix, data, k)];
    if (hub) middles.push(hub);
    if (mid && mid !== hub) middles.push(mid);
    yield;
  }
  // Lines to keep pins without a gate off: the trains into the zone, and the walks across it between its middle and
  // the doors to the zones next to it (JFK T4's hall, between Concourses A and B), so a route doesn't run over them.
  const rides = (k: number): [Pt, Pt][] => {
    const mid = ix.zones[k].anchor;
    if (!mid) return [];
    const trains = nav.links
      .filter((l) => l.mode === "train" && (l.a === ix.zones[k].zone.id || l.b === ix.zones[k].zone.id))
      .flatMap((l) => {
        const j = ix.byId.get(l.a === ix.zones[k].zone.id ? l.b : l.a);
        const b = j === undefined ? null : ix.zones[j].anchor;
        return b ? [[b, mid] as [Pt, Pt]] : [];
      });
    const doors = ix.zones.flatMap((_, j) => (j !== k && ix.doors.has(pairKey(j, k)) ? [ix.doors.get(pairKey(j, k))!] : []));
    const walks = [...doors.map((d) => [mid, d] as [Pt, Pt]), ...doors.flatMap((d, x) => doors.slice(x + 1).map((e) => [d, e] as [Pt, Pt]))];
    return [...trains, ...walks];
  };
  const sameZoneFirst = (k: number) => [...items.filter((x) => x.k === k), ...items].map((x) => x.l);
  for (const { l, k, by, at: spot } of items) {
    const nextTo = by === "zone" ? neighbor(l, sameZoneFirst(k), out) : null;
    const at = nextTo?.p ?? spot;
    const isExact = by === "spot" || by === "gate";
    // A lounge by a gate stays there, just off the zone's middle (where the You marker goes) if it's right on it.
    const crowded =
      placed.some((q) => distance(q, at) < 15) || middles.some((m) => distance(m, at) < (isExact ? 15 : MIDDLE_CLEARANCE)) || !isCellIn(ix, k, cellAt(ix.g, at));
    const staysClose = by === "spot" || by === "landmark" || nextTo !== null;
    const toGate = by === "gate" ? directionTo(at, gatePoint(data, nav, ix.zones[k].zone, gateOf(l)!)) : null;
    const opts =
      by === "gate"
        ? { clearance: 20, spacings: [30, 20, 12], pull: 0.3, side: toGate }
        : staysClose
          ? { clearance: 20, spacings: [20, 12], pull: 0.6 }
          : { rides: rides(k), side: sideOf(l) };
    const p = crowded ? freeSpot(ix, at, k, placed, middles, opts) : at;
    placed.push(p);
    out.set(l.id, { p, known: by !== "zone" || (nextTo?.known ?? false) });
    if (crowded) yield;
  }
  ix.placements = out;
}

/** The hub of a zone (see ZoneInfo.anchor); inside the building when the map has buildings. */
export function zoneAnchor(data: AirportMapData, nav: AirportNav, zone: NavZone): Pt | null {
  const ix = zoneIndex(data, nav);
  const k = ix?.byId.get(zone.id);
  return ix && k !== undefined ? ix.zones[k].anchor : roughAnchor(data, nav, zone);
}

/**
 * Where zone k's train stops: its hub; for a zone with several stations (DFW's terminals, two each), points spread
 * along its gates instead: (i + ½)/n of the way along the walk between its lowest- and highest-numbered gates, moved
 * to a roomy spot nearby. Worked out once (prepareMapStep does it ahead of the first route).
 */
function zoneStations(ix: ZoneIndex, data: AirportMapData, k: number): Pt[] {
  const { zone, anchor } = ix.zones[k];
  if (!anchor) return [];
  const n = zone.stations ?? 1;
  if (n < 2) return [anchor];
  const hit = ix.stations.get(k);
  if (hit) return hit;
  const { g } = ix;
  const comp = g.comp[cellAt(g, anchor)];
  const inZone = (c: number) => isCellIn(ix, k, c) && g.comp[c] === comp;
  const gates = gatesInZone(data, ix.nav, zone)
    .flatMap((gt) => {
      const p = gateByRulesOrFirst(zone, gt.ref);
      const c = nearestCell(g, [gt.x, gt.y], 60, inZone);
      return p && c >= 0 ? [{ n: p.number, c }] : [];
    })
    .sort((a, b) => a.n - b.n);
  let out: Pt[] = [anchor];
  const path = gates.length >= 2 ? cellPath(g, gates[0].c, gates[gates.length - 1].c, zonePenalty(ix, bit(k))) : null;
  if (path && path.length > 1) {
    const pts = path.map((c) => cellCenter(g, c));
    const len = lengthOf(pts);
    out = Array.from({ length: n }, (_, i) => cellCenter(g, nudgeCell(g, cellAt(g, pointAlong(pts, ((i + 0.5) / n) * len)), 30, 12, inZone, g.room)));
  }
  ix.stations.set(k, out);
  return out;
}

/** Where trains stop in a zone (its hub, or its stations; see zoneStations); empty if it isn't on the map. */
export function trainStations(data: AirportMapData, nav: AirportNav, zone: NavZone): Pt[] {
  const ix = zoneIndex(data, nav);
  const k = ix?.byId.get(zone.id);
  if (!ix || k === undefined) {
    const a = roughAnchor(data, nav, zone);
    return a ? [a] : [];
  }
  return zoneStations(ix, data, k);
}

/** The zone a point on the map is in (by the walkable grid), or null outside the buildings. */
export function zoneAt(data: AirportMapData, nav: AirportNav, p: Pt): string | null {
  const ix = zoneIndex(data, nav);
  const i = ix ? cellAt(ix.g, p) : -1;
  return ix && i >= 0 && ix.label[i] >= 0 ? ix.zones[ix.label[i]].zone.id : null;
}

export function isInZone(data: AirportMapData, nav: AirportNav, p: Pt, id: string): boolean {
  const ix = zoneIndex(data, nav);
  const [i, k] = [ix ? cellAt(ix.g, p) : -1, ix?.byId.get(id)];
  return Boolean(ix && i >= 0 && k !== undefined && isCellIn(ix, k, i));
}

const AT_GATE_METERS = 35;
const SAME_STAND_METERS = 25;

export interface AreaAtSpot {
  zone: string;
  gate: ParsedGate | null;
}

export interface PlaceOnMap extends AreaAtSpot {
  at: Pt;
  beforeSecurity: boolean;
  orIn: AreaAtSpot[];
}

export function placeAt(data: AirportMapData, nav: AirportNav, p: Pt, reachMeters = 45): PlaceOnMap | null {
  const ix = zoneIndex(data, nav);
  const c = ix ? nearestCell(ix.g, p, reachMeters, (i) => ix.label[i] >= 0) : -1;
  if (!ix || c < 0) return null;
  const { zone } = ix.zones[ix.label[c]];
  const leadsElsewhere = (other: NavZone) => !isConnected(nav, zone.id, other.id) || zone.flights !== other.flights;
  const othersOnThisFloor = [...ix.zones.keys()].filter((k) => isCellIn(ix, k, c) && leadsElsewhere(ix.zones[k].zone));
  const areasHere = [ix.label[c], ...othersOnThisFloor];
  const asGateOf = (k: number, ref: string): ParsedGate | null => {
    const isSomeonesHere = areasHere.some((other) => coversGate(ix.zones[other].zone, ref));
    const gate = (isSomeonesHere ? gateByRules : gateByRulesOrFirst)(ix.zones[k].zone, ref);
    const start = gate && gateSpot(ix, data, k, gate.label)?.p;
    return start && distance(start, p) < AT_GATE_METERS * 1.7 ? gate : null;
  };
  const near = data.gates
    .map((g) => ({ ref: g.ref, at: [g.x, g.y] as Pt }))
    .filter((g) => distance(g.at, p) < AT_GATE_METERS)
    .sort((a, b) => distance(a.at, p) - distance(b.at, p))
    .map((g) => ({ at: g.at, inAreas: areasHere.map((k) => asGateOf(k, g.ref)) }))
    .filter((g) => g.inAreas.some(Boolean));
  const atThisStand = near.filter((g) => distance(g.at, near[0].at) < SAME_STAND_METERS);
  const [area, ...orIn] = areasHere.map((k, i): AreaAtSpot => ({
    zone: ix.zones[k].zone.id,
    gate: atThisStand.map((g) => g.inAreas[i]).find(Boolean) ?? null,
  }));
  return { ...area, at: p, beforeSecurity: isBeforeSecurity(zone) || ix.hallsWithoutGates.has(ix.g.comp[c]), orIn };
}

export interface ZoneMarker {
  zone: NavZone;
  p: Pt;
  /** A few other roomy spots in the zone, 70 m+ apart, for its name when the middle is busy with pins or the route. */
  alt: Pt[];
}

/** Zone names and where to write them on the map. */
export function zoneMarkers(data: AirportMapData, nav: AirportNav): ZoneMarker[] {
  const ix = zoneIndex(data, nav);
  if (!ix) return nav.zones.flatMap((zone) => (roughAnchor(data, nav, zone) ? [{ zone, p: roughAnchor(data, nav, zone)!, alt: [] }] : []));
  if (!ix.markers) {
    ix.markerJob ??= markersJob(ix, data);
    while (!ix.markerJob.next().done);
  }
  return ix.markers!;
}

/** Works out the zone markers in pieces (a zone at a time), setting ix.markers once done. */
function* markersJob(ix: ZoneIndex, data: AirportMapData): Generator<void, void> {
  const cells = markerCells(ix);
  yield;
  const out: ZoneMarker[] = [];
  for (let k = 0; k < ix.zones.length; k++) {
    const p = zoneMiddle(ix, data, k);
    if (!p) continue;
    out.push({ zone: ix.zones[k].zone, p, alt: markerAlts(ix, cells[k], p) });
    yield;
  }
  ix.markers = out;
}

/**
 * Roomy cells of each zone, every other row and column (plenty for picking a few spots), in its own buildings when it
 * has any (not SFO's landside International Terminal Main Hall, which no zone claims).
 */
function markerCells(ix: ZoneIndex): number[][] {
  const { g } = ix;
  const cells: number[][] = ix.zones.map(() => []);
  let owned = 0;
  for (let i = 0; i < ix.own.length; i++) owned |= ix.own[i];
  for (let r = 0; r < g.rows; r += 2) {
    for (let c = 0; c < g.cols; c += 2) {
      const i = r * g.cols + c;
      const k = ix.label[i];
      if (k >= 0 && g.clear[i] >= 6 && ((ix.own[i] >> k) & 1 || !((owned >> k) & 1))) cells[k].push(i);
    }
  }
  return cells;
}

/** A few other roomy spots for a zone's name, 70 m+ apart and within 350 m of its middle, in the same building. */
function markerAlts(ix: ZoneIndex, cells: number[], anchor: Pt): Pt[] {
  const { g } = ix;
  const comp = g.comp[cellAt(g, anchor)];
  const near: { p: Pt; room: number }[] = [];
  for (const i of cells) {
    if (g.comp[i] !== comp) continue;
    const p = cellCenter(g, i);
    if (distance(p, anchor) <= 350) near.push({ p, room: Math.min(g.clear[i], 15) - 0.01 * distance(p, anchor) });
  }
  const chosen: Pt[] = [anchor];
  for (let t = 0; t < 5; t++) {
    let best: Pt | null = null;
    let bestScore = -Infinity;
    for (const { p, room } of near) if (room > bestScore && !chosen.some((q) => distance(q, p) < 70)) [best, bestScore] = [p, room];
    if (!best) break;
    chosen.push(best);
  }
  return chosen.slice(1);
}

export function loungePoint(data: AirportMapData, nav: AirportNav, l: Lounge): Pt | null {
  const ix = zoneIndex(data, nav);
  if (ix) return placements(ix, data, nav).get(l.id)?.p ?? null;
  const zone = zoneForLounge(nav, l);
  if (!zone) return null;
  const gate = gateOf(l);
  return ownSpot(l) ?? ((gate && gatePoint(data, nav, zone, gate)) || roughAnchor(data, nav, zone));
}

export function spotKnown(data: AirportMapData, nav: AirportNav, l: Lounge): boolean {
  const ix = zoneIndex(data, nav);
  if (ix) return placements(ix, data, nav).get(l.id)?.known ?? false;
  const [zone, gate] = [zoneForLounge(nav, l), gateOf(l)];
  return zone !== null && (ownSpot(l) !== null || (gate !== null && gatePoint(data, nav, zone, gate) !== null));
}

/**
 * Builds everything the map needs for an airport up front (the walkable grid, zones, pins, zone names and the
 * crossings routes use), all at once: ~100–350 ms the first time; later calls return at once. A page does the same
 * in pieces with prepareMapStep.
 */
export function prepareMap(data: AirportMapData, nav: AirportNav): void {
  while (!prepareMapStep(data, nav));
}

/**
 * The same work in pieces of a few milliseconds each (the walkable grid, the zones, the pins, the zone names, then
 * each fixed crossing a route may need): does the next one and returns true once everything is ready, so a page can
 * spread it over idle callbacks instead of one long task, and no route works anything out while it renders.
 */
export function prepareMapStep(data: AirportMapData, nav: AirportNav): boolean {
  if (!hasWalkGrid(data)) {
    walkGridStep(data);
    return false;
  }
  if (!indexCache.get(data)?.has(nav)) {
    zoneIndexStep(data, nav);
    return false;
  }
  const ix = zoneIndex(data, nav);
  if (!ix) return true;
  if (!ix.placements) {
    ix.placementJob ??= placementsJob(ix, data, nav);
    ix.placementJob.next();
    return false;
  }
  if (!ix.markers) {
    ix.markerJob ??= markersJob(ix, data);
    ix.markerJob.next();
    return false;
  }
  if (!ix.pending) {
    // The search's scratch arrays, the stations of zones with several, and the crossings routes use: between
    // walk-linked zones the map doesn't join, and between the buildings of a zone spread over several (the order
    // matters: a link's crossing works out its zone crossing first).
    const tasks: (() => void)[] = [() => prepareSearch(ix.g), () => wallCells(ix.g), () => facades(ix, data.runways as Pt[][])];
    ix.zones.forEach((z, k) => (z.zone.stations ?? 1) > 1 && tasks.push(() => zoneStations(ix, data, k)));
    for (const l of nav.links) {
      const [a, b] = [ix.byId.get(l.a), ix.byId.get(l.b)];
      if (l.mode === "walk" && a !== undefined && b !== undefined && !ix.doors.has(pairKey(a, b))) tasks.push(() => zoneCrossing(ix, a, b), () => linkCrossing(ix, a, b));
    }
    ix.comps.forEach((set, k) => {
      const list = [...set];
      list.forEach((ca, x) => list.slice(x + 1).forEach((cb) => tasks.push(() => buildingCrossing(ix, ca, cb, bit(k)))));
    });
    // Last, one route (from security to the first lounge), so the code every route runs is warmed up before the page
    // asks for its own.
    const lounge = loungesAt(data.code)[0];
    const route = lounge && routeTo(nav, { kind: "landside" }, lounge);
    if (route) tasks.push(() => walkableRoute(ix, data, nav, { kind: "landside" }, route, loungePoint(data, nav, lounge)));
    ix.pending = tasks;
    return false;
  }
  ix.pending.shift()?.();
  return ix.pending.length === 0;
}

/** True once prepareMap (or every prepareMapStep) has run for this map and nav. */
export function isMapPrepared(data: AirportMapData, nav: AirportNav): boolean {
  const byNav = indexCache.get(data);
  if (!byNav?.has(nav)) return false;
  const ix = byNav.get(nav);
  return !ix || Boolean(ix.placements && ix.markers && ix.pending && ix.pending.length === 0);
}

// --- Routes -----------------------------------------------------------------------------------------------------

export interface RouteGeometry {
  segments: { mode: SegmentMode; pts: Pt[] }[];
  start: Pt | null;
  end: Pt | null;
  startAt: "gate" | "near-gate" | "zone" | "spot";
}

interface Piece {
  pts: Pt[];
  connector: boolean;
}

/** Meters walked inside the buildings from a point to a cell (Infinity if the buildings don't connect them). */
function walkLength(g: WalkGrid, from: Pt, to: number): number {
  const cells = cellPath(g, cellAt(g, from), to);
  return cells ? lengthOf(cells.map((c) => cellCenter(g, c))) : Infinity;
}

/**
 * The one place to cross between two zones that don't touch on the map (a tunnel or bridge OSM doesn't map as a
 * terminal, like ORD's B–C walkway): the narrowest gap between them, and of those nearly as narrow, the one nearest
 * both zones' middles. Fixed per pair, so every route draws the walkway in the same place.
 */
function zoneCrossing(ix: ZoneIndex, a: number, b: number): Crossing | null {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  const key = `z${lo}-${hi}`;
  if (!ix.crossings.has(key)) {
    const { label } = ix;
    const [ma, mb] = [ix.zones[lo].anchor, ix.zones[hi].anchor];
    const farFromHubs = (pa: Pt, pb: Pt) => 0.15 * ((ma ? distance(pa, ma) : 0) + (mb ? distance(pb, mb) : 0));
    const longest = ix.maxWalkwayMeters.get(pairKey(lo, hi));
    const areBothOnMap = ix.comps[lo].size > 0 && ix.comps[hi].size > 0;
    ix.crossings.set(key, areBothOnMap ? narrowestCrossing(ix, (c) => label[c] === lo, (c) => label[c] === hi, longest, farFromHubs) : null);
  }
  const c = ix.crossings.get(key)!;
  return c && a > b ? { a: c.b, b: c.a, d: c.d } : c;
}

const CONCOURSE_ROOM = 5;

function narrowestCrossing(
  ix: ZoneIndex,
  inA: (cell: number) => boolean,
  inB: (cell: number) => boolean,
  longest = MAX_CONNECTOR,
  extra?: (a: Pt, b: Pt) => number,
): Crossing | null {
  const { g } = ix;
  const narrowest = (minRoom: number): Crossing | null => {
    const gap = fixedGap(g, gapsBetween(g, inA, inB, Math.max(400, longest), minRoom), extra);
    const c = gap && inward(ix, gap);
    return c && distance(c.a, c.b) <= longest ? c : null;
  };
  const anywhere = narrowest(0);
  const isFromJetBridge = anywhere && [anywhere.a, anywhere.b].some((p) => g.room[cellAt(g, p)] < 4);
  return isFromJetBridge ? (narrowest(CONCOURSE_ROOM) ?? anywhere) : anywhere;
}

/**
 * How a walk between two walk-linked zones that don't touch on the map is drawn, the same for every route: at their
 * fixed crossing (a dotted connector), unless the buildings join their middles by a walk not much longer than the
 * one through the crossing (then through the buildings, and this is null). Decided once per pair, from the zones'
 * middles, so neighbouring gates never get two different drawings of the same walkway (IAH's D–E).
 */
function linkCrossing(ix: ZoneIndex, a: number, b: number): Crossing | null {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  const key = `l${lo}-${hi}`;
  if (!ix.crossings.has(key)) {
    const { g } = ix;
    const cross = zoneCrossing(ix, lo, hi);
    const [ma, mb] = [ix.zones[lo].anchor, ix.zones[hi].anchor];
    let use = cross;
    if (cross && ma && mb) {
      const through = walkLength(g, ma, cellAt(g, mb));
      const via = walkLength(g, ma, cellAt(g, cross.a)) + cross.d + walkLength(g, cross.b, cellAt(g, mb));
      if (through <= via + Math.max(150, 3 * cross.d)) use = null;
    }
    ix.crossings.set(key, use);
  }
  const c = ix.crossings.get(key)!;
  return c && a > b ? { a: c.b, b: c.a, d: c.d } : c;
}

/** A gap's two ends moved a few meters in from the walls (the grid's outline is a cell wider than the building's). */
function inward(ix: ZoneIndex, gap: { a: number; b: number; d: number }): Crossing {
  const { g, label } = ix;
  const end = (c: number) => cellCenter(g, nudgeCell(g, c, 9, 4, (i) => label[i] === label[c], g.room));
  return { a: end(gap.a), b: end(gap.b), d: gap.d };
}

/**
 * The one place to cross between two buildings (components) of the zones in `mask` (a zone spread over buildings
 * the map doesn't join, like LAX's Midfield Satellite and Tom Bradley): the narrowest gap between their cells.
 */
function buildingCrossing(ix: ZoneIndex, ca: number, cb: number, mask: number): Crossing | null {
  const [lo, hi] = ca < cb ? [ca, cb] : [cb, ca];
  const key = `c${lo}-${hi}-${mask}`;
  if (!ix.crossings.has(key)) {
    const { g, label } = ix;
    const member = (comp: number) => (c: number) => g.comp[c] === comp && label[c] >= 0 && ((mask >> label[c]) & 1) === 1;
    ix.crossings.set(key, narrowestCrossing(ix, member(lo), member(hi)));
  }
  const c = ix.crossings.get(key)!;
  return c && ca > cb ? { a: c.b, b: c.a, d: c.d } : c;
}

/**
 * The crossing between two buildings for a walk from cell `a` to cell `b` in zones `mask`: between the buildings of
 * a's zone when it has cells in b's building too (a zone spread over buildings, always crossed in the same place),
 * else between those of the walk's zones.
 */
function crossingFor(ix: ZoneIndex, a: number, b: number, mask: number): Crossing | null {
  const { g, label } = ix;
  const za = label[a];
  if (za >= 0 && ix.comps[za].has(g.comp[b])) {
    const own = buildingCrossing(ix, g.comp[a], g.comp[b], bit(za));
    if (own) return own;
  }
  return buildingCrossing(ix, g.comp[a], g.comp[b], mask);
}

/** A cost multiplier that discourages cells of zones outside `allowed` (a bit mask), or none. */
const zonePenalty = (ix: ZoneIndex, allowed: ZoneMask | null) => {
  if (allowed === null) return undefined;
  const allowedLabels = ix.sameFloorPlan.reduce((m, zones, k) => (hasZone(allowed, k) ? m | zones : m), allowed);
  return (c: number) => {
    const l = ix.label[c];
    return l < 0 || hasZone(allowedLabels, l) ? 1 : 4;
  };
};

/** The door or crossing a walk through zones `zs` leaves its first zone by, or null if there's none (one zone). */
function firstWaypoint(ix: ZoneIndex, zs: number[]): Pt | null {
  return zs.length < 2 ? null : (ix.doors.get(pairKey(zs[0], zs[1])) ?? linkCrossing(ix, zs[0], zs[1])?.a ?? null);
}

/** The door or crossing a walk through zones `zs` enters its last zone by, or null if there's none (one zone). */
function lastWaypoint(ix: ZoneIndex, zs: number[]): Pt | null {
  const n = zs.length;
  return n < 2 ? null : (ix.doors.get(pairKey(zs[n - 2], zs[n - 1])) ?? linkCrossing(ix, zs[n - 2], zs[n - 1])?.b ?? null);
}

function walkLeg(ix: ZoneIndex, zs: number[], from: Pt, to: Pt): Piece[] | null {
  const key = `${zs} ${from} ${to}`;
  let leg = ix.legs.get(key);
  if (leg === undefined) ix.legs.set(key, (leg = walkByDoors(ix, zs, from, to)));
  return leg;
}

const AROUND_DOOR_CELLS = [50, 25, 12];

function withoutDoorDetours(ix: ZoneIndex, zs: number[], cells: number[]): number[] {
  const doors = zs.slice(1).flatMap((b, i) => {
    const door = ix.doors.get(pairKey(zs[i], b));
    return door ? [cellAt(ix.g, door)] : [];
  });
  if (!doors.some((door) => cells.includes(door))) return cells;
  let out = straightAcross(ix, zs, cells) ?? cells;
  for (const reach of AROUND_DOOR_CELLS)
    for (const door of doors) {
      const at = out.indexOf(door);
      if (at < 0) continue;
      const [from, to] = [Math.max(0, at - reach), Math.min(out.length - 1, at + reach)];
      const across = straightAcross(ix, zs, out.slice(from, to + 1));
      if (across) out = [...out.slice(0, from), ...across, ...out.slice(to + 1)];
    }
  return out;
}

const MAX_SHARE_OF_WAY_BY_DOOR = 0.85;
const OPEN_FLOOR_ROOM = 6;

function straightAcross(ix: ZoneIndex, zs: number[], byDoor: number[]): number[] | null {
  const { g } = ix;
  const [a, b] = [byDoor[0], byDoor[byDoor.length - 1]];
  const metersWalked = (cells: number[]) => lengthOf(smoothCells(g, cells));
  const longest = MAX_SHARE_OF_WAY_BY_DOOR * metersWalked(byDoor);
  if (distance(cellCenter(g, a), cellCenter(g, b)) > longest) return null;
  const inside = (c: number) => zs.some((z) => isCellIn(ix, z, c));
  const cells = cellPath(g, a, b, zonePenalty(ix, zs.reduce((m, z) => m | bit(z), 0)));
  if (!cells?.every(inside) || metersWalked(cells) > longest) return null;
  const isOpenOrWhereBuildingsTouch = (i: number) => cells.slice(Math.max(0, i - 2), i + 3).some((c) => g.room[c] >= OPEN_FLOOR_ROOM);
  const line = byDoor.map((c) => cellCenter(g, c));
  const isOnWayByDoor = (p: Pt) => line.some((q) => distance(p, q) <= OPEN_FLOOR_ROOM);
  return cells.every((c, i) => isOpenOrWhereBuildingsTouch(i) || isOnWayByDoor(cellCenter(g, c))) ? cells : null;
}

function withoutHooks(g: WalkGrid, line: Pt[], accept?: (cell: number) => boolean): Pt[] {
  if (line.length < 3) return line;
  const out = [line[0]];
  for (let k = 1; k < line.length - 1; k++) {
    const [a, b, c] = [out[out.length - 1], line[k], line[k + 1]];
    const turnsBack = (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0;
    if (!turnsBack || !visible(g, a, c, OPEN_FLOOR_ROOM, accept, g.room)) out.push(b);
  }
  return [...out, line[line.length - 1]];
}

const SHORTCUT_STRETCHES_METERS = [240, 120, 60, 30];
const MAX_STRAIGHT_SHARE_OF_DETOUR = 0.85;
const LOOK_FOR_DETOURS_EVERY_METERS = 6;

function withShortcuts(g: WalkGrid, line: Pt[], accept?: (cell: number) => boolean): Pt[] {
  const isInRoom = (c: number) => g.room[c] > 0 && (!accept || accept(c));
  const isOpenBetween = (a: Pt, b: Pt) => visible(g, a, b, OPEN_FLOOR_ROOM + g.cell, isInRoom);
  let out = line;
  for (const stretch of SHORTCUT_STRETCHES_METERS)
    for (let at = worstDetour(out, stretch, isOpenBetween); at !== null; at = worstDetour(out, stretch, isOpenBetween))
      out = straightened(out, at, stretch);
  return out;
}

function worstDetour(line: Pt[], stretch: number, isOpenBetween: (a: Pt, b: Pt) => boolean): number | null {
  const lastStart = lengthOf(line) - stretch;
  let worst: number | null = null;
  let shortest = MAX_STRAIGHT_SHARE_OF_DETOUR * stretch;
  for (let at = 0; at <= lastStart; at += LOOK_FOR_DETOURS_EVERY_METERS) {
    const [a, b] = [pointAlong(line, at), pointAlong(line, at + stretch)];
    const straight = distance(a, b);
    if (straight < shortest && isOpenBetween(a, b)) [worst, shortest] = [at, straight];
  }
  return worst;
}

function straightened(line: Pt[], from: number, stretch: number): Pt[] {
  const rest = tailOf(line, lengthOf(line) - from - stretch);
  return [...headOf(line, from), ...rest].filter((p, i, all) => !i || distance(p, all[i - 1]) > 0.01);
}

/**
 * One walk through a run of zones joined by walkways (zone indexes in order), from a point to a point: through the
 * doors where consecutive zones meet, each stretch kept to its two zones, then smoothed into a polyline down the
 * middle of the building. Zones that don't touch on the map are joined at their fixed crossing (a dotted connector),
 * or through the buildings, whichever linkCrossing decided for the pair. A connector only ever joins zones of this
 * walk; where the buildings don't connect a stretch any other way, there's no walk (null).
 */
function walkByDoors(ix: ZoneIndex, zs: number[], from: Pt, to: Pt): Piece[] | null {
  const { g } = ix;
  type Sub = { from: Pt; to: Pt; allowed: number | null; connector?: boolean };
  const subs: Sub[] = [];
  let prev = from;
  let allowed: number | null = bit(zs[0]);
  for (let t = 0; t + 1 < zs.length; t++) {
    const [a, b] = [zs[t], zs[t + 1]];
    if (allowed !== null) allowed |= bit(b);
    const door = ix.doors.get(pairKey(a, b));
    if (door) {
      subs.push({ from: prev, to: door, allowed });
      prev = door;
      allowed = bit(a) | bit(b);
      continue;
    }
    const cross = linkCrossing(ix, a, b);
    if (cross) {
      subs.push({ from: prev, to: cross.a, allowed: allowed ?? bit(a) }, { from: cross.a, to: cross.b, allowed: null, connector: true });
      prev = cross.b;
      allowed = bit(b);
      continue;
    }
    allowed = null;
  }
  subs.push({ from: prev, to, allowed });

  const legMask = zs.reduce((m, z) => m | bit(z), 0);
  const pieces: Piece[] = [];
  let run: number[] = [];
  let runFrom: Pt = from;
  let runFree = false;
  const flush = (end: Pt) => {
    if (run.length) {
      // Shortcuts may cross the zones of this walk and any the path itself goes through (so a path that has to cut
      // through another zone still gets smoothed).
      let ok = legMask;
      for (const c of run) if (ix.label[c] >= 0) ok |= bit(ix.label[c]);
      const accept = runFree ? undefined : (c: number) => ix.label[c] < 0 || ((ok >> ix.label[c]) & 1) === 1;
      const line = smoothCells(g, withoutDoorDetours(ix, zs, run), runFrom, end, accept);
      pieces.push({ pts: withShortcuts(g, withoutHooks(g, line, accept), accept), connector: false });
    }
    run = [];
    runFree = false;
  };
  const extend = (cells: number[], start: Pt, free: boolean) => {
    if (!run.length) runFrom = start;
    run.push(...(run.length && run[run.length - 1] === cells[0] ? cells.slice(1) : cells));
    runFree ||= free;
  };
  const connect = (a: Pt, b: Pt) => {
    flush(a);
    pieces.push({ pts: [a, b], connector: true });
  };
  for (const s of subs) {
    if (s.connector) {
      connect(s.from, s.to);
      continue;
    }
    const a = cellAt(g, s.from);
    const b = cellAt(g, s.to);
    if (a < 0 || b < 0 || !g.walk[a] || !g.walk[b]) return null;
    const pen = zonePenalty(ix, s.allowed);
    if (g.comp[a] === g.comp[b]) {
      extend(cellPath(g, a, b, pen)!, s.from, s.allowed === null);
      continue;
    }
    // A zone spread over buildings the map doesn't join: cross at their fixed crossing, if it joins the same zone or
    // two with a walkway between them.
    const cross = crossingFor(ix, a, b, s.allowed ?? legMask);
    const [ca, cb] = cross ? [cellAt(g, cross.a), cellAt(g, cross.b)] : [-1, -1];
    if (!cross || g.comp[ca] !== g.comp[a] || g.comp[cb] !== g.comp[b]) return null;
    const [za, zb] = [ix.label[ca], ix.label[cb]];
    if (za !== zb && !((ix.walkLinks[za] >> zb) & 1)) return null;
    extend(cellPath(g, a, ca, pen)!, s.from, s.allowed === null);
    connect(cross.a, cross.b);
    extend(cellPath(g, cb, b, pen)!, cross.b, s.allowed === null);
  }
  flush(to);
  return pieces;
}

/** A zone's outer walls in its main building: the cells, where they are, which way is outside, how far to a runway. */
interface Facade {
  cells: number[];
  x: Float64Array;
  y: Float64Array;
  /** The way out of the building from each (a unit-ish step toward the outside). */
  ox: Int8Array;
  oy: Int8Array;
  runway: Float64Array;
}

/** Each zone's outer walls (every other wall cell of its main building), worked out once. */
function facades(ix: ZoneIndex, runways: Pt[][]): Facade[] {
  if (ix.facades) return ix.facades;
  const { g, label } = ix;
  const main = ix.zones.map(({ anchor }) => (anchor ? g.comp[cellAt(g, anchor)] : -1));
  const lists: number[][] = ix.zones.map(() => []);
  for (const i of wallCells(g)) {
    if (label[i] < 0) continue;
    for (let k = 0; k < lists.length; k++) if (g.comp[i] === main[k] && isCellIn(ix, k, i)) lists[k].push(i);
  }
  return (ix.facades = lists.map((all) => {
    const cells = all.filter((_, x) => x % 2 === 0);
    const f: Facade = {
      cells,
      x: new Float64Array(cells.length),
      y: new Float64Array(cells.length),
      ox: new Int8Array(cells.length),
      oy: new Int8Array(cells.length),
      runway: new Float64Array(cells.length),
    };
    cells.forEach((c, x) => {
      [f.x[x], f.y[x]] = cellCenter(g, c);
      f.ox[x] = (g.walk[c + 1] ? 0 : 1) - (g.walk[c - 1] ? 0 : 1);
      f.oy[x] = (g.walk[c + g.cols] ? 0 : 1) - (g.walk[c - g.cols] ? 0 : 1);
      f.runway[x] = toRunway(runways, [f.x[x], f.y[x]]);
    });
    return f;
  }));
}

/** Meters from a point to the nearest runway (Infinity without runways). */
function toRunway(runways: Pt[][], p: Pt): number {
  let m = Infinity;
  for (const r of runways) for (let i = 1; i < r.length; i++) m = Math.min(m, segDist(p, r[i - 1], r[i]));
  return m;
}

const HALL_RADIUS_METERS = 220;

/**
 * Where a bus might leave zone k for `toward` (or arrive from it): the zone's outer walls nearest `toward`, on the
 * airfield's side (toward the runways); for a trip outside security, where you'd go out to the roads: the outer walls
 * by the zone's hub (its main hall), on the roads' side (away from the runways) and toward `toward`, plus a couple
 * across the hall, sometimes the side the roads are on (JFK's Terminal 4). Each faces `toward` and is a little inside;
 * the best few, 60 m+ apart, with what each costs over the best.
 */
function busStops(ix: ZoneIndex, runways: Pt[][], area: "airside" | "landside", k: number, toward: Pt): { p: Pt; extra: number }[] {
  const { g } = ix;
  const f = facades(ix, runways)[k];
  const anchor = ix.zones[k].anchor;
  if (!anchor) return [];
  if (!f.cells.length) return [{ p: anchor, extra: 0 }];
  const cost = new Float64Array(f.cells.length);
  const fromHub = new Float64Array(f.cells.length);
  for (let x = 0; x < f.cells.length; x++) {
    const [dx, dy] = [toward[0] - f.x[x], toward[1] - f.y[x]];
    const side = runways.length ? 0.5 * f.runway[x] : 0;
    // Facing `toward` (the outside is on its side), so the ride doesn't set off across the building.
    const away = f.ox[x] * dx + f.oy[x] * dy < 0 ? 200 : 0;
    const there = Math.sqrt(dx * dx + dy * dy);
    fromHub[x] = Math.hypot(f.x[x] - anchor[0], f.y[x] - anchor[1]);
    cost[x] = (area === "airside" ? there + side : fromHub[x] + 0.25 * there - side) + away;
  }
  const least = minOf(cost);
  const out: { p: Pt; extra: number; at: Pt }[] = [];
  const addStops = (upTo: number, rank: (x: number) => number) => {
    const order = Array.from(cost.keys()).sort((a, b) => rank(a) - rank(b));
    for (const x of order) {
      if (out.length >= upTo || rank(x) === Infinity) break;
      const at: Pt = [f.x[x], f.y[x]];
      if (out.some((o) => distance(o.at, at) < 60)) continue;
      out.push({ at, p: cellCenter(g, nudgeCell(g, f.cells[x], 20, 8, (c) => isCellIn(ix, k, c), g.room)), extra: cost[x] - least });
    }
  };
  addStops(3, (x) => cost[x]);
  const acrossHall = (x: number) => (fromHub[x] < HALL_RADIUS_METERS ? cost[x] - 0.7 * fromHub[x] : Infinity);
  if (area === "landside") addStops(5, acrossHall);
  return out.map(({ p, extra }) => ({ p, extra }));
}

function runwayCrossings(runways: Pt[][], pts: Pt[]): number {
  const side = (p: Pt, a: Pt, b: Pt) => Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
  let count = 0;
  for (const r of runways) {
    const [oneEnd, otherEnd] = [r[0], r[r.length - 1]];
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      if (side(a, oneEnd, otherEnd) !== side(b, oneEnd, otherEnd) && side(oneEnd, a, b) !== side(otherEnd, a, b)) count++;
    }
  }
  return count;
}

const RUNWAY_CROSSING_COST = 500;
const BOWS = [0.2, 0.3, 0.45, 0.7, 1];
const NEARLY_STRAIGHT_BOWS = [0.1, 0.05, 0.02];
const DETOUR_COST_OF_FLATTEST_BOW = 0.016;
const POOR_ARC_OVER_BUILDINGS_METERS = 40;
const CROSSES_A_BUILDING_METERS = 25;
const CROSSES_A_BUILDING_COST = 120;
const POOR_ARC_DETOUR = 1.6;

/**
 * A ride drawn as a gentle arc (buses and trips outside security), so it reads as a ride rather than a walk across
 * whatever is in between: of a few bows either side, the one over the least building (a bus drives around the piers
 * in its way; past its first and last 30 m, on the way out of and into its own buildings, those count too), the
 * flattest of those, and one that doesn't set off back over the walk that came from `from` (or arrive back over the
 * one that goes on to `to`). An airside bus bows toward the runways, a trip outside security away from them (to the
 * landside roads), where that's no worse. Returns the arc and its score (lower is better).
 */
function arc(
  ix: ZoneIndex,
  runways: Pt[][],
  area: "airside" | "landside",
  nearlyStraight: "freely" | "if need be" | "never",
  a: Pt,
  b: Pt,
  from: Pt | null,
  to: Pt | null,
): { pts: Pt[]; score: number } {
  const { g } = ix;
  const len = distance(a, b);
  if (len < 1) return { pts: [a, b], score: 0 };
  const [nx, ny] = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
  // The airfield's side of the line from a to b: toward the nearest runway.
  const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let near: Pt | null = null;
  for (const r of runways)
    for (let i = 1; i < r.length; i++) {
      const [dx, dy] = [r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]];
      const t = Math.max(0, Math.min(1, ((mid[0] - r[i - 1][0]) * dx + (mid[1] - r[i - 1][1]) * dy) / (dx * dx + dy * dy || 1)));
      const q: Pt = [r[i - 1][0] + t * dx, r[i - 1][1] + t * dy];
      if (!near || distance(mid, q) < distance(mid, near)) near = q;
    }
  const airfield = near ? Math.sign((near[0] - mid[0]) * nx + (near[1] - mid[1]) * ny) : 0;
  const n = Math.max(24, Math.ceil(len / 12));
  const curve = (side: number, bow: number): Pt[] => {
    const c: Pt = [(a[0] + b[0]) / 2 + side * nx * bow * 2, (a[1] + b[1]) / 2 + side * ny * bow * 2];
    return Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n;
      return [(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t ** 2 * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t ** 2 * b[1]] as Pt;
    });
  };
  /** The building (component) a point is in, or -1. */
  const building = (p: Pt) => {
    const c = cellAt(g, p);
    return c >= 0 && g.walk[c] ? g.comp[c] : -1;
  };
  const ends = [building(a), building(b)];
  /** Meters of the curve over buildings, but for its first and last 30 m on the way out of (or into) its own. */
  const over = (pts: Pt[]) => {
    const inside = pts.map(building);
    const free = (30 * n) / Math.max(lengthOf(pts), 1);
    let lo = 0;
    while (lo < inside.length && lo <= free && inside[lo] >= 0 && inside[lo] === ends[0]) lo++;
    let hi = inside.length - 1;
    while (hi >= lo && inside.length - 1 - hi <= free && inside[hi] >= 0 && inside[hi] === ends[1]) hi--;
    let m = 0;
    for (let i = lo; i <= hi; i++) if (inside[i] >= 0) m++;
    return (m * lengthOf(pts)) / n;
  };
  /** Degrees a route turns at p, coming from q and going on to r (0 straight on, 180 straight back). */
  const turn = (q: Pt, p: Pt, r: Pt) => {
    const [u, v] = [[p[0] - q[0], p[1] - q[1]], [r[0] - p[0], r[1] - p[1]]];
    const lu = Math.hypot(u[0], u[1]);
    const lv = Math.hypot(v[0], v[1]);
    return lu < 5 || lv < 1 ? 0 : (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) * 180) / Math.PI;
  };
  const unavoidable = runwayCrossings(runways, [a, b]);
  let best: Pt[] = [a, b];
  let bestScore = Infinity;
  const isPoor = () => over(best) > POOR_ARC_OVER_BUILDINGS_METERS || lengthOf(best) > POOR_ARC_DETOUR * len;
  for (const share of [...BOWS, ...NEARLY_STRAIGHT_BOWS]) {
    if (NEARLY_STRAIGHT_BOWS.includes(share) && !(nearlyStraight === "freely" || (nearlyStraight === "if need be" && isPoor()))) break;
    for (const side of [1, -1]) {
      const pts = curve(side, Math.min(share * len, 1500 * share));
      const sharpTurnCost = (deg: number) => 0.3 * Math.max(0, deg - 60) + 3 * Math.max(0, deg - 120);
      const turnsCost = (from ? sharpTurnCost(turn(from, a, pts[2])) : 0) + (to ? sharpTurnCost(turn(pts[n - 2], b, to)) : 0);
      const wrongSideCost = airfield !== 0 && side === (area === "airside" ? -airfield : airfield) ? 60 : 0;
      const nearlyStraightCost = NEARLY_STRAIGHT_BOWS.includes(share) ? 15 + DETOUR_COST_OF_FLATTEST_BOW * len : 0;
      const metersOver = over(pts);
      const crossingCost = metersOver > CROSSES_A_BUILDING_METERS ? CROSSES_A_BUILDING_COST : 0;
      let score = 3 * metersOver + crossingCost + 0.15 * (lengthOf(pts) - len) + turnsCost + wrongSideCost + nearlyStraightCost;
      if (score < bestScore) score += RUNWAY_CROSSING_COST * Math.max(0, runwayCrossings(runways, pts) - unavoidable);
      if (score < bestScore) [best, bestScore] = [pts, score];
    }
  }
  return { pts: best, score: bestScore };
}

/** A walk to or from a ride keeps at least this long where it can (m), so the stop shows clear of the pin or You. */
const MIN_ACCESS = 45;

/**
 * Where to get on a bus or a trip outside security (`pts`, its arc from the first stop) for a walk that comes from
 * `toward` (your gate, or the door you came in by). Where the arc passes `toward` clearly closer than its stop does, in
 * the building of one of `zones` (the ride's zone, and the one the walk comes through before it), it starts there
 * instead: at the point nearest `toward` that's past it (so the walk there and the ride head the same way), but not
 * nearer than MIN_ACCESS while there's room. So a ride never sets off back past where you came from. Run on a reversed
 * ride, it's where to get off for a walk on to `toward` (the lounge, or the door to the next zone), before the ride
 * runs past it. Returns the ride from that point on, and the zone it's in.
 */
function boardAt(ix: ZoneIndex, pts: Pt[], zones: number[], toward: Pt): { pts: Pt[]; zone: number } {
  const { g, label } = ix;
  const c0 = cellAt(g, pts[0]);
  const stay = { pts, zone: zones[0] };
  if (c0 < 0 || pts.length < 2) return stay;
  const comp = g.comp[c0];
  const atStop = distance(pts[0], toward);
  // Points along the ride (every 2 m) where you could get on: in those zones' building, clear of its walls, and past
  // `toward` (the ride heads on away from it, or across: within 100° of straight on).
  const cands: { i: number; p: Pt; d: number; zone: number; isPastAGap: boolean }[] = [];
  let hasLeftTheBuilding = false;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const len = distance(a, b);
    const m = Math.max(1, Math.ceil(len / 2));
    for (let x = 1; x <= m; x++) {
      const p: Pt = [a[0] + ((b[0] - a[0]) * x) / m, a[1] + ((b[1] - a[1]) * x) / m];
      const c = cellAt(g, p);
      if (c < 0 || !g.walk[c]) hasLeftTheBuilding = true;
      if (c < 0 || !g.walk[c] || !zones.includes(label[c]) || g.comp[c] !== comp || g.room[c] < 4) continue;
      const d = distance(p, toward);
      const ahead = len ? ((p[0] - toward[0]) * (b[0] - a[0]) + (p[1] - toward[1]) * (b[1] - a[1])) / len : 0;
      if (d <= atStop - 5 && ahead >= -0.17 * d) cands.push({ i, p, d, zone: label[c], isPastAGap: hasLeftTheBuilding });
    }
  }
  // Nearest at least MIN_ACCESS away; else the furthest of those a few steps away; else, when the stop is far, where
  // the ride passes (it starts right where you are).
  const floor = Math.min(MIN_ACCESS, atStop);
  const bestOf = (spots: typeof cands) =>
    spots.filter((x) => x.d >= floor).sort((a, b) => a.d - b.d)[0] ??
    spots.filter((x) => x.d >= 10).sort((a, b) => b.d - a.d)[0] ??
    (atStop > 60 ? [...spots].sort((a, b) => b.d - a.d)[0] : undefined);
  let pick = bestOf(cands);
  const isFurtherOnFoot = pick?.isPastAGap && walkBetween(g, pick.p, toward) > walkBetween(g, pts[0], toward);
  if (isFurtherOnFoot) pick = bestOf(cands.filter((x) => !x.isPastAGap));
  return pick ? { pts: [pick.p, ...pts.slice(pick.i)], zone: pick.zone } : stay;
}

const JUST_INSIDE_METERS = 15;

function rideFromDoor(ix: ZoneIndex, ride: Pt[], k: number): Pt[] {
  if (!isPublicBuilding(ix.zones[k].zone)) return ride;
  const isInside = (s: number) => ix.label[cellAt(ix.g, pointAlong(ride, s))] === k;
  let toDoor = 0;
  while (isInside(toDoor + 2)) toDoor += 2;
  return toDoor > 2 * JUST_INSIDE_METERS ? tailOf(ride, lengthOf(ride) - toDoor + JUST_INSIDE_METERS) : ride;
}

const walkBetween = (g: WalkGrid, p: Pt, q: Pt) => {
  const meters = walkLength(g, p, cellAt(g, q));
  return Number.isFinite(meters) ? meters : 3 * distance(p, q);
};

/**
 * The stations a train from zone j to zone k stops at, for the walks either side (in from `from`, on to `to`): each
 * zone's one station, or of several, the pair that makes those walks shortest (walking in the buildings).
 */
function pickStations(ix: ZoneIndex, data: AirportMapData, j: number, k: number, from: Pt, to: Pt): [Pt, Pt] {
  const [a, b] = [zoneStations(ix, data, j), zoneStations(ix, data, k)];
  if (a.length < 2 && b.length < 2) return [a[0], b[0]];
  const wa = a.map((s) => (a.length > 1 ? walkBetween(ix.g, from, s) : 0));
  const wb = b.map((s) => (b.length > 1 ? walkBetween(ix.g, to, s) : 0));
  let best: [Pt, Pt] = [a[0], b[0]];
  let least = Infinity;
  a.forEach((p, x) =>
    b.forEach((q, y) => {
      // Riding further costs a little, so of two stations about as far from the lounge, the train stops at the nearer.
      const cost = wa[x] + wb[y] + 0.05 * distance(p, q);
      if (cost < least) [best, least] = [[p, q], cost];
    }),
  );
  return best;
}

/**
 * Where a walk (from `minAlong` meters along it to `maxAlong`) first comes within 12 m of a ride's line, at a point
 * of the line inside a building: the walk's position then, and the point and segment of the line it meets.
 */
function meetsLine(g: WalkGrid, walk: Pt[], line: Pt[], minAlong: number, maxAlong: number, backward: boolean): { s: number; q: Pt; seg: number } | null {
  const hit = (s: number) => {
    const p = pointAlong(walk, s);
    for (let j = 1; j < line.length; j++) {
      const [a, b] = [line[j - 1], line[j]];
      const { point: q, distance: away } = closestOnSegment(p, a, b);
      const c = cellAt(g, q);
      if (away < 12 && c >= 0 && g.walk[c] && g.room[c] >= 2) return { s, q, seg: j - 1 };
    }
    return null;
  };
  if (backward) {
    for (let s = maxAlong; s >= minAlong; s -= 2) {
      const h = hit(s);
      if (h) return h;
    }
  } else {
    for (let s = minAlong; s <= maxAlong; s += 2) {
      const h = hit(s);
      if (h) return h;
    }
  }
  return null;
}

/**
 * Where a walk to a bus or a trip outside security runs alongside its arc before it gets to the stop, the ride starts
 * where the walk first comes up to it, and the rest of the walk goes; likewise where the walk from one runs back
 * alongside it, the ride ends where the walk last leaves it. Leaves at least MIN_ACCESS of each walk, so the stop still
 * shows apart from the You marker and the pin. Trains keep to their stations.
 */
function untangle(g: WalkGrid, segments: RouteGeometry["segments"], keepsItsStop: (p: Pt) => boolean) {
  for (let r = 0; r < segments.length; r++) {
    const ride = segments[r];
    if (ride.mode !== "bus" && ride.mode !== "landside") continue;
    // The first or last 200 m of the arc.
    const startLine = headOf(ride.pts, 200);
    const prev = segments[r - 1];
    if (prev?.mode === "walk" && !keepsItsStop(ride.pts[0])) {
      const len = lengthOf(prev.pts);
      const m = meetsLine(g, prev.pts, startLine, Math.min(MIN_ACCESS, len), len - 15, false);
      if (m && m.seg + 1 < ride.pts.length) {
        prev.pts = [...headOf(prev.pts, m.s), m.q];
        ride.pts = [m.q, ...ride.pts.slice(m.seg + 1)];
      }
    }
    const back = [...ride.pts].reverse();
    const endLine = headOf(back, 200);
    const next = segments[r + 1];
    if (next?.mode === "walk" && !keepsItsStop(back[0])) {
      const len = lengthOf(next.pts);
      const m = meetsLine(g, next.pts, endLine, 15, len - Math.min(MIN_ACCESS, len), true);
      if (m && m.seg + 1 < back.length) {
        next.pts = [m.q, ...tailOf(next.pts, len - m.s)];
        ride.pts = [...back.slice(m.seg + 1)].reverse().concat([m.q]);
      }
    }
  }
}

function indoorTrip(ix: ZoneIndex, a: number, b: number, from: Pt, to: Pt): Pt[] | null {
  const { g, label } = ix;
  const security = isPublicBuilding(ix.zones[a].zone) ? ix.zones[b].anchor : null;
  const [s, t] = [nearestCell(g, from, 60), nearestCell(g, security ?? to, 60)];
  const cells = s < 0 || t < 0 ? null : cellPath(g, s, t);
  if (!cells || cells.length < 3) return null;
  const last = cells.length - 1;
  let leavesA = 0;
  while (leavesA < last && label[cells[leavesA + 1]] === a) leavesA++;
  let entersB = last;
  while (!security && entersB - 1 > leavesA && label[cells[entersB - 1]] === b) entersB--;
  const cellsTooShort = () => Math.max(0, Math.ceil(MIN_ACCESS / g.cell) - (entersB - leavesA));
  const quarter = Math.max(1, Math.floor(cells.length / 4));
  leavesA = Math.max(Math.min(quarter, leavesA), leavesA - cellsTooShort());
  entersB = Math.min(last - Math.min(quarter, last - entersB), entersB + cellsTooShort());
  return entersB > leavesA ? smoothCells(g, cells.slice(leavesA, entersB + 1)) : null;
}

function startOf(ix: ZoneIndex, data: AirportMapData, origin: Origin, k: number): { start: Pt | null; startAt: RouteGeometry["startAt"] } {
  const at = origin.kind !== "zone" && origin.at ? snapPoint(ix.g, origin.at, { radius: 60, nudge: 9, cap: 6, accept: (c) => isCellIn(ix, k, c) }) : null;
  const spot = !at && origin.kind === "gate" && origin.gate ? gateSpot(ix, data, k, origin.gate.label) : null;
  const start = at ?? spot?.p ?? (origin.kind === "landside" ? ix.zones[k].anchor : zoneMiddle(ix, data, k));
  return { start, startAt: at ? "spot" : spot ? (spot.exact ? "gate" : "near-gate") : "zone" };
}

export function originGeometry(data: AirportMapData, nav: AirportNav, origin: Origin): RouteGeometry | null {
  const ix = zoneIndex(data, nav);
  const k = origin.zone ? ix?.byId.get(origin.zone) : undefined;
  if (!ix || k === undefined || (origin.kind === "landside" && !origin.at)) return null;
  const { start, startAt } = startOf(ix, data, origin, k);
  return start && { segments: [], start, end: null, startAt };
}

/** The route on the walkable grid, or null if a point can't be placed on it. */
function walkableRoute(ix: ZoneIndex, data: AirportMapData, nav: AirportNav, origin: Origin, route: Route, end: Pt | null): RouteGeometry | null {
  const ks = route.zones.map((id) => ix.byId.get(id));
  if (!ks.length || ks.some((k) => k === undefined)) return null;
  const zs = ks as number[];
  const { start, startAt } = startOf(ix, data, origin, zs[0]);
  if (!start || !end || cellAt(ix.g, end) < 0 || !ix.g.walk[cellAt(ix.g, end)]) return null;
  /** Where you are and the lounge, without the way between, when it can't be drawn inside the buildings. */
  const markersOnly: RouteGeometry = { segments: [], start, end, startAt };
  const modes: SegmentMode[] = [];
  for (let i = 0; i < zs.length - 1; i++) {
    modes.push(route.links.find((l) => joins(l, route.zones[i], route.zones[i + 1]))?.mode ?? "landside");
  }
  const n = zs.length;

  // The route as walks (runs of zones joined by walkways) between rides: runs[r] comes before rides[r].
  const runs: number[][] = [];
  const rides: { mode: SegmentMode; from: number; to: number; pts: Pt[]; indoors?: boolean }[] = [];
  const stopsAtGates: Pt[] = [];
  /** Where the run of walkways from zone index i ends (the next ride's first zone, or the last zone). */
  const runEnd = (i: number) => {
    let j = i;
    while (j < n - 1 && modes[j] === "walk") j++;
    return j;
  };
  for (let i = 0; ; ) {
    const j = runEnd(i);
    runs.push(zs.slice(i, j + 1));
    if (j === n - 1) break;
    const mode = modes[j];
    const staysAboardAt = (leg: number) => mode === "train" && modes[leg] === "train";
    let k = j + 1;
    while (k < n - 1 && staysAboardAt(k)) k++;
    const stops = zs.slice(j, k + 1).map((z) => ix.zones[z].anchor);
    if (stops.some((s) => !s)) return markersOnly;
    const pts = stops as Pt[];
    // The walks either side: in from the last door of the one before (or from where you are), and on to the first door
    // of the one after (or the lounge).
    const prev = rides[rides.length - 1];
    const from = lastWaypoint(ix, runs[runs.length - 1]) ?? (prev ? prev.pts[prev.pts.length - 1] : start);
    const k2 = runEnd(k);
    const to = firstWaypoint(ix, zs.slice(k, k2 + 1)) ?? (k2 === n - 1 ? end : ix.zones[zs[k2]].anchor!);
    let line = pts;
    const hall = mode === "landside" && sharePublicHall(nav, route.zones[j], route.zones[k]) ? indoorTrip(ix, zs[j], zs[k], from, to) : null;
    if (hall) line = hall;
    else if (mode === "train") {
      // Trains are straight hops between stations and stop only there: of a zone's several stations (DFW's), the ones
      // that make the walks either side shortest.
      [pts[0], pts[pts.length - 1]] = pickStations(ix, data, zs[j], zs[k], from, to);
    } else {
      // Buses, and trips outside security, leave and arrive by the facades facing each other, drawn as arcs that set off
      // away from the walk that comes in and arrive away from the one that goes on.
      // Of the few likely stops at either end, the pair whose arc keeps off the buildings best.
      const area = mode === "bus" ? "airside" : "landside";
      const isAwayFromRoads = area === "airside" || [zs[j], zs[k]].some((z) => isPublicBuilding(ix.zones[z].zone));
      const nearlyStraight = isAwayFromRoads ? "freely" : origin.kind === "landside" ? "if need be" : "never";
      const runways = data.runways as Pt[][];
      const link = route.links.find((l) => joins(l, route.zones[j], route.zones[k]));
      const stopsNear = (z: number, toward: Pt) => {
        const name = link?.stopsAtGate?.[route.zones[z]];
        const gate = name && gateSpot(ix, data, zs[z], name, betweenItsNeighbors(data, nav, ix.zones[zs[z]].zone, gateName(name)));
        if (!gate) return busStops(ix, runways, area, zs[z], toward);
        stopsAtGates.push(gate.p);
        return [{ p: gate.p, extra: 0 }];
      };
      const [first, last] = [stopsNear(j, pts[1]), stopsNear(k, pts[pts.length - 2])];
      let least = Infinity;
      for (const a of first)
        for (const b of last) {
          const stops = [a.p, ...pts.slice(1, -1), b.p];
          const arcs = stops
            .slice(1)
            .map((p, x) => arc(ix, runways, area, nearlyStraight, stops[x], p, x === 0 ? from : null, x === stops.length - 2 ? to : null));
          const score = arcs.reduce((sum, x) => sum + x.score, 0) + 0.5 * (a.extra + b.extra);
          if (score < least) [least, line] = [score, arcs.flatMap((x, i) => x.pts.slice(i ? 1 : 0))];
        }
    }
    rides.push({ mode, from: zs[j], to: zs[k], pts: line, indoors: Boolean(hall) });
    i = k;
  }
  // Get on and off a bus or a trip outside security where the walks meet it (not past the lounge, or back past your
  // gate): toward the last door (or the start) of the walk before, and the first door (or the lounge, or the next
  // ride) of the walk after. Getting on in the zone the walk comes through (or off in the one it goes on to) leaves the
  // zone of the stop out of that walk. Trains stop at their stations.
  const same = (a: Pt, b: Pt) => a[0] === b[0] && a[1] === b[1];
  const isAtGateStop = (p: Pt) => stopsAtGates.some((stop) => same(stop, p));
  const boardWhereYouMeetIt = (pts: Pt[], zones: number[], toward: Pt) =>
    isAtGateStop(pts[0]) ? { pts, zone: zones[0] } : boardAt(ix, rideFromDoor(ix, pts, zones[0]), zones, toward);
  rides.forEach((ride, r) => {
    if (ride.mode === "train" || ride.indoors) return;
    const [run, next] = [runs[r], runs[r + 1]];
    const before = r === 0 ? start : rides[r - 1].pts[rides[r - 1].pts.length - 1];
    const on = boardWhereYouMeetIt(ride.pts, [ride.from, ...run.slice(-2, -1)], lastWaypoint(ix, run) ?? before);
    if (run.length > 1 && on.zone === run[run.length - 2]) runs[r] = run.slice(0, -1);
    const after = r + 1 < rides.length ? rides[r + 1].pts[0] : end;
    const off = boardWhereYouMeetIt([...on.pts].reverse(), [ride.to, ...next.slice(1, 2)], firstWaypoint(ix, next) ?? after);
    if (next.length > 1 && off.zone === next[1]) runs[r + 1] = next.slice(1);
    ride.pts = off.pts.reverse();
  });

  const segments: RouteGeometry["segments"] = [];
  const push = (mode: SegmentMode, pts: Pt[]) => {
    if (pts.length < 2 || pts.every((p) => same(p, pts[0]))) return;
    const last = segments[segments.length - 1];
    if (last && last.mode === mode && mode !== "bus" && same(last.pts[last.pts.length - 1], pts[0])) last.pts.push(...pts.slice(1));
    else segments.push({ mode, pts: [...pts] });
  };
  let cur = start;
  for (let r = 0; r < runs.length; r++) {
    const ride = rides[r];
    const pieces = walkLeg(ix, runs[r], cur, ride ? ride.pts[0] : end);
    if (!pieces) return markersOnly;
    for (const p of pieces) push(p.connector ? "connector" : "walk", p.pts);
    if (!ride) break;
    push(ride.mode, ride.pts);
    cur = ride.pts[ride.pts.length - 1];
  }
  untangle(ix.g, segments, isAtGateStop);
  return { segments: segments.flatMap((sg) => (sg.mode === "walk" ? splitSeams(ix.g, sg.pts) : [sg])), start, end, startAt };
}

/** Longest stretch of a walk drawn as a walk outside the real outline (m); a longer one is a seam. */
const SEAM = 6;

/**
 * A walk split where it crosses a gap between buildings OSM draws apart (more than SEAM meters outside the real
 * outline, like the 13–16 m between SFO's Boarding Area G and Terminal 3): those stretches are drawn dotted, as seams,
 * rather than as a solid walk over the apron.
 */
function splitSeams(g: WalkGrid, pts: Pt[]): RouteGeometry["segments"] {
  // Meters along the walk where it's outside the real outline, as [from, to] runs.
  const runs: [number, number][] = [];
  let done = 0;
  let runStart = -1;
  for (let i = 1; i < pts.length; i++) {
    const len = distance(pts[i - 1], pts[i]);
    const m = Math.max(1, Math.ceil(len));
    for (let k = 0; k < m; k++) {
      const at = done + ((k + 0.5) * len) / m;
      const c = cellAt(g, pointAlong([pts[i - 1], pts[i]], (k + 0.5) * (len / m)));
      const out = c < 0 || g.room[c] === 0;
      if (out && runStart < 0) runStart = at;
      if (!out && runStart >= 0) {
        runs.push([runStart, at]);
        runStart = -1;
      }
    }
    done += len;
  }
  if (runStart >= 0) runs.push([runStart, done]);
  const seams = runs.filter(([a, b]) => b - a > SEAM && a > 0.5 && b < done - 0.5);
  if (!seams.length) return [{ mode: "walk", pts }];
  const out: RouteGeometry["segments"] = [];
  let from = 0;
  for (const [a, b] of seams) {
    out.push({ mode: "walk", pts: partOfLine(pts, from, a) }, { mode: "seam", pts: partOfLine(pts, a, b) });
    from = b;
  }
  out.push({ mode: "walk", pts: partOfLine(pts, from, done) });
  return out.filter((sg) => lengthOf(sg.pts) > 0.5);
}

/**
 * The route as map segments: walks inside the buildings (down the middle of concourses, through the doors between
 * zones), train rides as straight hops between the zones' stations, buses and landside trips as arcs (but indoors
 * through a hall both zones share). Without building outlines it falls back to following the gates. With them, a way
 * the buildings can't carry (one missing from the map) isn't drawn across the apron: the route is just where you are
 * and the lounge (no segments), or, if those can't be placed either, nothing.
 */
export function routeGeometry(data: AirportMapData, nav: AirportNav, origin: Origin, route: Route, lounge: Lounge): RouteGeometry {
  const ix = zoneIndex(data, nav);
  const end = loungePoint(data, nav, lounge);
  const geo = ix ? walkableRoute(ix, data, nav, origin, route, end) : gateFollowingRoute(data, nav, origin, route, lounge);
  if (!geo) return { segments: [], start: null, end, startAt: "zone" };
  return route.offLimits ? { ...geo, segments: [] } : geo;
}

export const halfOf = (l: Lounge): Pt | null => (/\b(?:east|west|north|south) side\b/i.test(l.location ?? "") ? sideOf(l) : null);

const EXPECTED_SHARE_OF_GATE_DISTANCE = 0.5;

export function routeToArea(
  data: AirportMapData,
  nav: AirportNav,
  origin: Origin,
  route: Route,
  l: Lounge,
): { geo: RouteGeometry; expectedMetersAway: number } | null {
  const ix = zoneIndex(data, nav);
  const zone = zoneForLounge(nav, l);
  const k = zone ? ix?.byId.get(zone.id) : undefined;
  if (!ix || !zone || k === undefined) return null;
  const { zones, middle } = areaOf(ix, k, l);
  const geo = walkableRoute(ix, data, nav, origin, route, halfOf(l) ? loungePoint(data, nav, l) : middle);
  if (!geo || !middle) return null;
  const gates = zones.flatMap((j) => gatesInZone(data, nav, ix.zones[j].zone)).map((g): Pt => [g.x, g.y]);
  const roomySpots = () => zoneMarkers(data, nav).find((m) => m.zone.id === zone.id)?.alt ?? [];
  const spots = gates.length >= MIN_GATES_FOR_MIDDLE ? gates : roomySpots();
  const expectedMetersAway = spots.length ? (EXPECTED_SHARE_OF_GATE_DISTANCE * spots.reduce((sum, p) => sum + distance(middle, p), 0)) / spots.length : 0;
  return { geo, expectedMetersAway };
}

// --- Fallback without building outlines: follow the gates -------------------------------------------------------

interface Stop {
  pt: Pt;
  prefix?: string;
  number?: number;
}

/** Moving average over ±2 points, run twice: cancels the odd/even zig-zag between the two sides of a concourse. */
function smooth(pts: Pt[]): Pt[] {
  let out = pts;
  for (let pass = 0; pass < 2; pass++) {
    const src = out;
    out = src.map((p, i) => {
      if (i === 0 || i === src.length - 1) return p;
      const win = src.slice(Math.max(0, i - 2), Math.min(src.length, i + 3));
      return [win.reduce((s, q) => s + q[0], 0) / win.length, win.reduce((s, q) => s + q[1], 0) / win.length] as Pt;
    });
  }
  return out;
}

/**
 * A walk inside one zone: along the gates numbered between the two ends (smoothed so it runs down the middle of the
 * concourse), or straight when we can't tell or when the numbering wanders off (gates split across piers).
 */
function gateWalk(data: AirportMapData, nav: AirportNav, zone: NavZone, from: Stop, to: Stop): Pt[] {
  if (from.number === undefined || to.number === undefined || from.prefix !== to.prefix) return [from.pt, to.pt];
  const lo = Math.min(from.number, to.number);
  const hi = Math.max(from.number, to.number);
  const between = gatesInZone(data, nav, zone)
    .map((g) => ({ g, p: gateByRulesOrFirst(zone, g.ref) }))
    .filter(({ p }) => p && p.prefix === from.prefix && p.number > lo && p.number < hi)
    .sort((a, b) => (a.p!.number - b.p!.number) * (from.number! <= to.number! ? 1 : -1))
    .map(({ g }) => [g.x, g.y] as Pt);
  const pts: Pt[] = [from.pt, ...between, to.pt];
  if (pts.length < 4) return pts;
  const path = smooth(pts);
  const direct = distance(from.pt, to.pt);
  return lengthOf(path) > direct * 1.25 + 40 ? [from.pt, to.pt] : path;
}

function stopAt(g: MapGate): Stop {
  const p = gatesNamed(g.ref)[0];
  return { pt: [g.x, g.y], prefix: p?.prefix, number: p?.number };
}

function hubStop(data: AirportMapData, nav: AirportNav, zone: NavZone): Stop | null {
  const hub = hubGate(data, nav, zone);
  if (hub) return stopAt(hub);
  const a = roughAnchor(data, nav, zone);
  return a ? { pt: a } : null;
}

function gateStop(data: AirportMapData, nav: AirportNav, zone: NavZone, label: string | null | undefined): Stop | null {
  if (!label) return null;
  const pt = gatePoint(data, nav, zone, label);
  const p = parseGate(label);
  return pt ? { pt, prefix: p?.prefix, number: p?.number } : null;
}

/**
 * Where a walk from one zone into the next crosses over: the closest pair of gates between them (the ends of two
 * connected concourses), or the gate nearest a zone that has no gates of its own (a main terminal or atrium).
 */
function crossing(data: AirportMapData, nav: AirportNav, a: NavZone, b: NavZone): [Stop, Stop] | null {
  const ga = gatesInZone(data, nav, a);
  const gb = gatesInZone(data, nav, b);
  if (ga.length && gb.length) {
    let best: [MapGate, MapGate] = [ga[0], gb[0]];
    for (const x of ga) for (const y of gb) if (Math.hypot(x.x - y.x, x.y - y.y) < Math.hypot(best[0].x - best[1].x, best[0].y - best[1].y)) best = [x, y];
    return [stopAt(best[0]), stopAt(best[1])];
  }
  const nearest = (gates: MapGate[], to: Pt) => stopAt(gates.reduce((p, q) => (distance([p.x, p.y], to) <= distance([q.x, q.y], to) ? p : q)));
  const aa = roughAnchor(data, nav, a);
  const ab = roughAnchor(data, nav, b);
  if (!aa || !ab) return null;
  if (ga.length) return [nearest(ga, ab), { pt: ab }];
  if (gb.length) return [{ pt: aa }, nearest(gb, aa)];
  return [{ pt: aa }, { pt: ab }];
}

/**
 * The route without building outlines (unit-test fixtures, maps built in the browser without terminals): rides and
 * landside hops go hub to hub; walks between zones cross where the zones meet; inside each zone the path follows
 * the gates from where you enter to where you leave.
 */
function gateFollowingRoute(data: AirportMapData, nav: AirportNav, origin: Origin, route: Route, lounge: Lounge): RouteGeometry {
  const zone = (id: string) => nav.zones.find((z) => z.id === id)!;
  const zones = route.zones.map(zone);
  const n = zones.length;
  const segments: RouteGeometry["segments"] = [];
  const same = (a: Pt, b: Pt) => a[0] === b[0] && a[1] === b[1];
  const push = (mode: SegmentMode, pts: Pt[]) => {
    if (pts.length < 2 || pts.every((p) => same(p, pts[0]))) return;
    const last = segments[segments.length - 1];
    if (last && last.mode === mode && mode !== "bus" && same(last.pts[last.pts.length - 1], pts[0])) last.pts.push(...pts.slice(1));
    else segments.push({ mode, pts: [...pts] });
  };

  const entry: (Stop | null)[] = zones.map(() => null);
  const exit: (Stop | null)[] = zones.map(() => null);
  const modes: SegmentMode[] = [];
  for (let i = 0; i < n - 1; i++) {
    const mode: SegmentMode = route.links.find((l) => joins(l, route.zones[i], route.zones[i + 1]))?.mode ?? "landside";
    modes.push(mode);
    const cross = mode === "walk" ? crossing(data, nav, zones[i], zones[i + 1]) : null;
    exit[i] = cross ? cross[0] : hubStop(data, nav, zones[i]);
    entry[i + 1] = cross ? cross[1] : hubStop(data, nav, zones[i + 1]);
  }
  const fromGate = origin.kind === "gate" ? gateStop(data, nav, zones[0], origin.gate?.label) : null;
  const startStop = fromGate ?? exit[0] ?? hubStop(data, nav, zones[0]);
  const endStop = gateStop(data, nav, zones[n - 1], gateOf(lounge)) ?? entry[n - 1] ?? hubStop(data, nav, zones[n - 1]);
  entry[0] = startStop;
  exit[n - 1] = endStop;

  for (let i = 0; i < n; i++) {
    const a = entry[i];
    const b = exit[i];
    if (a && b) push("walk", gateWalk(data, nav, zones[i], a, b));
    const next = entry[i + 1];
    if (i < n - 1 && b && next) push(modes[i], [b.pt, next.pt]);
  }
  return { segments, start: startStop?.pt ?? null, end: endStop?.pt ?? null, startAt: fromGate ? "gate" : "zone" };
}
