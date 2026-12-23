import type { Lounge } from "@/shared/data/types";
import type { AirportNav, LinkMode } from "@/shared/data/airport-nav";
import { gateOf } from "./lounge-directory";
import { gatesNamed } from "./gate-refs";
import { gateNodes, gatesOnWay, halfOf, isInZone, routeGeometry, routeToArea, spotKnown, type AirportMapData, type RouteGeometry, type SegmentMode } from "./airport-map";
import { closestOnSegment, distance, lengthOf, partOfLine, pointAlong, type Pt } from "./map-geometry";
import { doorOnConcourse, facingsOutOf, walkGrid, type WalkGrid } from "./walkable";
import { inSentence, lowerFirst, minutesForCautions, parseGate, rankingTier, routeTo, WALK_METERS_PER_MINUTE, wayKey, type Origin, type Route, type RouteStep, type StepKind } from "./wayfinding";

type RouteStretch = [fromShare: number, toShare: number];

export interface MapStep {
  kind: StepKind;
  text: string;
  note?: string;
  caution?: string;
  minutes: number;
  meters?: number;
  by?: LinkMode;
  span?: RouteStretch;
}

export interface MeasuredRoute {
  lounge: Lounge;
  route: Route;
  geo: RouteGeometry;
  steps: MapStep[];
  minutes: number;
  meters: number | null;
  exactMinutes: number;
  approx: boolean;
}

const STRAIGHT_ON_DEGREES = 35;
const TURNING_BACK_DEGREES = 155;

type Turn = "left" | "right" | "straight";

export function turnFor(facing: Pt, way: Pt): Turn | null {
  const degreesClockwise = (Math.atan2(facing[0] * way[1] - facing[1] * way[0], facing[0] * way[0] + facing[1] * way[1]) * 180) / Math.PI;
  if (Math.abs(degreesClockwise) < STRAIGHT_ON_DEGREES) return "straight";
  if (Math.abs(degreesClockwise) > TURNING_BACK_DEGREES) return null;
  return degreesClockwise > 0 ? "right" : "left";
}

const BESIDE_THE_WALK_METERS = 30;
const AT_THE_START_METERS = 18;
const AT_THE_END_METERS = 12;

function gatesAlong(gates: ReturnType<typeof gatesOnWay>, pts: readonly Pt[], skip: ReadonlySet<string>): string[] {
  const total = lengthOf(pts);
  const found: { label: string; at: number }[] = [];
  for (const g of gates) {
    let nearest = { away: Infinity, at: 0 };
    let done = 0;
    for (let i = 1; i < pts.length; i++) {
      const { point, distance: away } = closestOnSegment([g.x, g.y], pts[i - 1], pts[i]);
      if (away < nearest.away) nearest = { away, at: done + distance(pts[i - 1], point) };
      done += distance(pts[i - 1], pts[i]);
    }
    const isAtAnEnd = nearest.at <= AT_THE_START_METERS || nearest.at >= total - AT_THE_END_METERS;
    if (nearest.away < BESIDE_THE_WALK_METERS && !isAtAnEnd) found.push({ label: g.label, at: nearest.at });
  }
  const out: string[] = [];
  for (const f of found.sort((a, b) => a.at - b.at)) if (!skip.has(f.label) && !out.includes(f.label)) out.push(f.label);
  return out;
}

function sideOf(label: string, end: string): number {
  const [gate, own] = [parseGate(label), parseGate(end)];
  return gate && own && gate.prefix === own.prefix ? Math.sign(gate.number - own.number) : 0;
}

function withoutGatesBehind(passed: readonly string[], ends: ReadonlySet<string>): readonly string[] {
  let ahead = passed;
  for (const end of ends) {
    const sides = ahead.map((label) => sideOf(label, end));
    const lastSide = sides.reduce((last, side) => side || last, 0);
    const sideYouPass = sides.reduce((sum, side) => sum + side, 0) || lastSide;
    ahead = ahead.filter((_, i) => sides[i] * sideYouPass >= 0);
  }
  return ahead;
}

export function passing(passed: readonly string[], ends: ReadonlySet<string> = new Set()): string | undefined {
  const gates = passed.length > 2 ? withoutGatesBehind(passed, ends) : passed;
  if (!gates.length) return undefined;
  if (gates.length === 1) return `Past gate ${gates[0]}`;
  if (gates.length === 2) return `Past gates ${gates[0]} and ${gates[1]}`;
  let [first, last] = [gates[0], gates[gates.length - 1]];
  const numbered = gates.flatMap((label, order) => {
    const gate = parseGate(label);
    return gate ? [{ label, order, prefix: gate.prefix, number: gate.number }] : [];
  });
  const isOneSeries = numbered.length === gates.length && numbered.every((g) => g.prefix === numbered[0].prefix);
  if (isOneSeries) {
    const byNumber = [...numbered].sort((a, b) => a.number - b.number || a.order - b.order);
    const [lowest, highest] = [byNumber[0], byNumber[byNumber.length - 1]];
    const middle = (gates.length - 1) / 2;
    const isCountingUp = byNumber.reduce((sum, g) => sum + (g.order - middle) * g.number, 0) >= 0;
    const [from, to] = isCountingUp ? [lowest, highest] : [highest, lowest];
    if (from.order < to.order) [first, last] = [from.label, to.label];
  }
  return `Past gates ${first} to ${last}`;
}

interface TimedStep extends Omit<MapStep, "minutes"> {
  exactMinutes: number;
}

const SHORTEST_STEP_METERS = 15;

const totalMinutes = (steps: readonly TimedStep[]) => steps.reduce((sum, s) => sum + s.exactMinutes, 0);
const bothCautions = (a: string | undefined, b: string | undefined) => (a && b && a !== b ? `${a} ${b}` : (a ?? b));

function measureWay(data: AirportMapData, nav: AirportNav, origin: Origin, lounge: Lounge, route: Route): MeasuredRoute {
  const geo = routeGeometry(data, nav, origin, route, lounge);
  const approx = !spotKnown(data, nav, lounge);
  if (route.offLimits) return { lounge, route, geo, steps: [], minutes: route.minutes, meters: null, exactMinutes: Infinity, approx };
  let steps = measureSteps(data, nav, origin, route, geo, gatesAtBothEnds(data, nav, origin, route, lounge));
  const exactMinutes = steps && (approx ? minutesToArea(data, nav, origin, route, lounge) : totalMinutes(steps));
  if (!steps || exactMinutes === null) {
    const estimated = route.steps.map(({ kind, text, minutes, caution, by }) => ({ kind, text, minutes, caution, by }));
    return { lounge, route, geo, steps: estimated, minutes: route.minutes, meters: null, exactMinutes: route.minutes, approx };
  }
  if (approx) steps = guessLastWalk(steps, exactMinutes);
  steps = foldShortWalks(steps);
  if (geo.startAt === "gate" && origin.kind === "gate" && origin.gate) steps[0] = sayTurn(data, nav, geo, origin.zone, origin.gate.label, steps[0]);
  const minutes = Math.max(1, Math.round(exactMinutes));
  const hasWalkOffTheMap = steps.some((s) => s.by === "walk" && s.meters === undefined);
  const meters = approx || hasWalkOffTheMap ? null : steps.reduce((sum, s) => sum + (s.meters ?? 0), 0);
  return { lounge, route, geo, steps: inWholeMinutes(steps, minutes), minutes, meters, exactMinutes, approx };
}

const EXTRA_MINUTES_FOR_ANOTHER_CHECKPOINT = 2;
const isMeasured = (m: MeasuredRoute) => m.steps.every((s) => s.span || s.kind === "security");
const minutesAndCautions = (m: MeasuredRoute) => m.exactMinutes + minutesForCautions(m.route.links) + (m.route.changesTerminal ? EXTRA_MINUTES_FOR_ANOTHER_CHECKPOINT : 0);

const WORTH_ANOTHER_WAY_MINUTES = 1;

export function measureRoute(data: AirportMapData, nav: AirportNav, origin: Origin, lounge: Lounge): MeasuredRoute | null {
  const usual = routeTo(nav, origin, lounge);
  if (!usual) return null;
  const measured = measureWay(data, nav, origin, lounge, usual);
  if (usual.offLimits || !isMeasured(measured)) return measured;
  const withoutOneLink = usual.links.flatMap((link) => {
    const other = routeTo(nav, origin, lounge, [link]);
    return other && !other.links.includes(link) ? [other] : [];
  });
  const byItsCheckpoint = origin.kind === "landside" && !lounge.beforeSecurity ? routeTo(nav, origin, lounge, [], "its checkpoint") : null;
  const isAsGood = (other: Route) => !other.offLimits && rankingTier(other) === rankingTier(usual);
  const otherWays = [...withoutOneLink, ...(byItsCheckpoint ? [byItsCheckpoint] : [])].filter(isAsGood).map((other) => measureWay(data, nav, origin, lounge, other));
  const quickest = otherWays.filter(isMeasured).sort((a, b) => minutesAndCautions(a) - minutesAndCautions(b))[0];
  return quickest && minutesAndCautions(quickest) < minutesAndCautions(measured) - WORTH_ANOTHER_WAY_MINUTES ? quickest : measured;
}

function gatesAtBothEnds(data: AirportMapData, nav: AirportNav, origin: Origin, route: Route, lounge: Lounge): Set<string> {
  const yours = origin.kind === "gate" && origin.gate ? gateNodes(data, nav, origin.zone, origin.gate.label) : [];
  const its = gateNodes(data, nav, route.zones[route.zones.length - 1], gateOf(lounge) ?? "");
  return new Set([...yours, ...its].flatMap((g) => gatesNamed(g.ref).map((named) => named.label)));
}

function joinRides(steps: readonly RouteStep[]): RouteStep[] {
  const out: RouteStep[] = [];
  for (const s of steps) {
    const last = out[out.length - 1];
    if (last && last.kind === "train" && s.kind === "train")
      out[out.length - 1] = { ...s, text: `${last.text}, then ${lowerFirst(s.text)}`, minutes: last.minutes + s.minutes, caution: bothCautions(last.caution, s.caution) };
    else out.push(s);
  }
  return out;
}

const isWalk = (mode: SegmentMode) => mode === "walk" || mode === "connector" || mode === "seam";

const AT_ITS_DOOR_METERS = 25;
const ZONE_ENTRY_STRIDE_METERS = 4;

function measureSteps(
  data: AirportMapData,
  nav: AirportNav,
  origin: Origin,
  route: Route,
  geo: RouteGeometry,
  atBothEnds: ReadonlySet<string>,
): TimedStep[] | null {
  const segs = geo.segments;
  const atItsDoor = geo.start && geo.end && route.zones.length === 1 && distance(geo.start, geo.end) < AT_ITS_DOOR_METERS;
  if (!segs.length && !atItsDoor) return null;
  const total = segs.reduce((sum, s) => sum + lengthOf(s.pts), 0);
  const gates = gatesOnWay(data, nav, route.zones);
  const spanOf = (from: number, to: number): MapStep["span"] => (total > 0 ? [from / total, to / total] : undefined);
  const steps: TimedStep[] = [];
  let next = 0;
  let done = 0;
  let isAmongGates = origin.kind !== "landside";

  const takeSegments = (fits: (mode: SegmentMode) => boolean, most = Infinity): { pts: Pt[]; from: number; length: number } => {
    const [pts, from]: [Pt[], number] = [[], done];
    for (let taken = 0; taken < most && next < segs.length && fits(segs[next].mode); taken++, next++) {
      pts.push(...(pts.length ? segs[next].pts.slice(1) : segs[next].pts));
      done += lengthOf(segs[next].pts);
    }
    return { pts, from, length: done - from };
  };

  const addWalk = (parts: readonly Pick<RouteStep, "kind" | "text" | "caution" | "toZone">[]) => {
    const { pts, from, length } = takeSegments(isWalk);
    const entryInto = (zone: string, after: number): number | null => {
      for (let at = after; at < length; at += ZONE_ENTRY_STRIDE_METERS) if (isInZone(data, nav, pointAlong(pts, at), zone)) return at;
      return null;
    };
    let at = 0;
    parts.forEach((s, i) => {
      let end = length;
      if (i < parts.length - 1) {
        const entry = s.toZone ? entryInto(s.toZone, at) : at;
        const isZoneOnlyRunPast = entry === null && parts.slice(i + 1).some((later) => later.toZone);
        end = isZoneOnlyRunPast ? at : (entry ?? length);
      }
      const meters = end - at;
      const note = isAmongGates && pts.length > 1 && meters > 1 ? passing(gatesAlong(gates, partOfLine(pts, at, end), atBothEnds), atBothEnds) : undefined;
      steps.push({ kind: s.kind, text: s.text, note, caution: s.caution, meters, exactMinutes: meters / WALK_METERS_PER_MINUTE, span: spanOf(from + at, from + end) });
      at = end;
    });
  };

  const addTrip = (s: RouteStep, walkBeforeMeters = 0) => {
    const { from, length } = takeSegments((mode) => mode === s.kind, 1);
    const isWalkInside = s.indoors && length > 0;
    steps.push({
      kind: s.kind,
      text: s.text,
      caution: s.caution,
      by: s.by,
      meters: isWalkInside ? walkBeforeMeters + length : undefined,
      exactMinutes: isWalkInside ? (walkBeforeMeters + length) / WALK_METERS_PER_MINUTE : walkBeforeMeters / WALK_METERS_PER_MINUTE + s.minutes,
      span: length > 0 ? spanOf(from - walkBeforeMeters, from + length) : undefined,
    });
  };

  let pendingWalks: RouteStep[] = [];
  const addWalkToStop = (stop: string, gate: string | undefined) => {
    const walksToZones = pendingWalks.filter((s) => !s.leavingGate);
    const last = walksToZones.pop();
    const lastWalk = last && { ...last, text: gate ? `${last.text}: the ${stop} leaves from gate ${gate}` : last.text };
    addWalk([...walksToZones, lastWalk ?? { kind: "walk", text: gate ? `Walk to the ${stop} at gate ${gate}` : `Walk to the ${stop}` }]);
    pendingWalks = [];
  };
  for (const s of joinRides(route.steps)) {
    if (s.kind === "walk" || s.kind === "arrive") pendingWalks.push(s);
    else if (s.kind === "exit") {
      addWalk([...pendingWalks, s]);
      pendingWalks = [];
      isAmongGates = false;
    } else if (s.kind === "security") {
      steps.push({ kind: s.kind, text: s.text, caution: s.caution, exactMinutes: s.minutes });
      isAmongGates = true;
    } else if (s.kind === "landside" && s.by === "walk") addTrip(s, takeSegments(isWalk).length);
    else {
      addWalkToStop(s.by ?? s.kind, s.boardAtGate);
      addTrip(s);
    }
  }
  addWalk(pendingWalks.filter((s) => !s.leavingGate));
  const isWholeLineCovered = next === segs.length;
  return isWholeLineCovered ? steps : null;
}

const minutesToAreas = new WeakMap<AirportMapData, WeakMap<Origin, Map<string, number | null>>>();

function minutesToArea(data: AirportMapData, nav: AirportNav, origin: Origin, route: Route, lounge: Lounge): number | null {
  let byOrigin = minutesToAreas.get(data);
  if (!byOrigin) minutesToAreas.set(data, (byOrigin = new WeakMap()));
  let byArea = byOrigin.get(origin);
  if (!byArea) byOrigin.set(origin, (byArea = new Map()));
  const key = [wayKey(route), lounge.terminal, halfOf(lounge), Boolean(lounge.beforeSecurity)].join(" ");
  let minutes = byArea.get(key);
  if (minutes === undefined) {
    const area = routeToArea(data, nav, origin, route, lounge);
    const steps = area && measureSteps(data, nav, origin, route, area.geo, new Set());
    minutes = null;
    if (area && steps) {
      const metersToMiddle = steps[steps.length - 1].meters ?? 0;
      const metersOffToOneSide = Math.hypot(metersToMiddle, area.expectedMetersAway);
      minutes = totalMinutes(steps.slice(0, -1)) + metersOffToOneSide / WALK_METERS_PER_MINUTE;
    }
    byArea.set(key, minutes);
  }
  return minutes;
}

function guessLastWalk(steps: readonly TimedStep[], minutesInAll: number): TimedStep[] {
  const [before, last] = [steps.slice(0, -1), steps[steps.length - 1]];
  return [...before, { ...last, exactMinutes: Math.max(0, minutesInAll - totalMinutes(before)), meters: undefined, note: undefined }];
}

function foldShortWalks(steps: readonly TimedStep[]): TimedStep[] {
  const out: TimedStep[] = [];
  let short: TimedStep | null = null;
  for (const s of steps) {
    const step: TimedStep = !short
      ? s
      : {
          ...s,
          caution: bothCautions(short.caution, s.caution),
          meters: s.meters === undefined ? undefined : s.meters + short.meters!,
          exactMinutes: s.exactMinutes + short.exactMinutes,
          span: short.span && s.span ? [short.span[0], s.span[1]] : s.span,
        };
    short = step.kind === "walk" && step.meters !== undefined && step.meters < SHORTEST_STEP_METERS ? step : null;
    if (!short) out.push(step);
  }
  return out;
}

const WALK_WORTH_A_TURN_METERS = 35;
const GATE_BY_THE_START_METERS = 45;
const FACING_UNCLEAR_METERS = 3;
const LOOK_AHEAD_METERS = 30;
const SOON_AFTER_THE_GATE_METERS = 120;
const RIGHT_BY_METERS = 15;
const END_OF_AN_ARM_METERS = 30;

const from = (a: Pt, b: Pt): Pt => [b[0] - a[0], b[1] - a[1]];

function directionLeaving(place: Pt, way: readonly Pt[], meters: number): Pt {
  let [nearest, leaves] = [way[0], way[0]];
  for (let at = 0; at <= Math.min(SOON_AFTER_THE_GATE_METERS, meters); at += 3) {
    const p = pointAlong(way, at);
    if (distance(p, place) < distance(nearest, place)) nearest = p;
    if (distance(p, place) <= LOOK_AHEAD_METERS) leaves = pointAlong(way, Math.min(at + 3, meters));
  }
  return from(distance(nearest, place) <= RIGHT_BY_METERS ? nearest : place, leaves);
}

function turnOutOfGate(grid: WalkGrid | null, gate: Pt, way: readonly Pt[], meters: number): Turn | null {
  const door = grid && doorOnConcourse(grid, gate);
  if (door) return turnFor(door.facing, directionLeaving(door.inside, way, meters));
  const start = way[0];
  if (distance(gate, start) <= FACING_UNCLEAR_METERS) return null;
  const leaving = from(start, pointAlong(way, Math.min(LOOK_AHEAD_METERS, meters)));
  const turn = turnFor(from(gate, start), leaving);
  if (turn !== "straight" || !grid) return turn;
  const { intoTheRoom, offItsWall } = facingsOutOf(grid, gate);
  if (!intoTheRoom || turnFor(intoTheRoom, leaving) === "straight") return "straight";
  const isAtTheEndOfAnArm = distance(gate, start) > END_OF_AN_ARM_METERS;
  return isAtTheEndOfAnArm || !offItsWall ? null : turnFor(offItsWall, leaving);
}

function sayTurn(data: AirportMapData, nav: AirportNav, geo: RouteGeometry, zone: string, gate: string, step: TimedStep): TimedStep {
  const start = geo.start;
  if (!start || !step.meters || step.meters < WALK_WORTH_A_TURN_METERS || !/^Walk\b/.test(step.text)) return step;
  const door = gateNodes(data, nav, zone, gate)
    .map((g): Pt => [g.x, g.y])
    .filter((p) => distance(p, start) < GATE_BY_THE_START_METERS)
    .sort((a, b) => distance(a, start) - distance(b, start))[0];
  if (!door) return step;
  const way = [start, ...geo.segments.flatMap((s) => s.pts)];
  const turn = turnOutOfGate(walkGrid(data), door, way, step.meters);
  if (!turn) return step;
  const out = turn === "straight" ? `Go straight out of gate ${gate}` : `Turn ${turn} out of gate ${gate}`;
  return { ...step, text: `${out} and ${inSentence(lowerFirst(step.text))}` };
}

function inWholeMinutes(steps: readonly TimedStep[], total: number): MapStep[] {
  let elapsed = 0;
  let said = 0;
  return steps.map(({ exactMinutes, ...step }, i) => {
    elapsed += exactMinutes;
    const upTo = i === steps.length - 1 ? total : Math.min(total, Math.round(elapsed));
    const minutes = upTo - said;
    said = upTo;
    return { ...step, minutes };
  });
}

export function rankMeasured(measured: readonly MeasuredRoute[]): MeasuredRoute[] {
  return measured.filter((m) => !m.route.offLimits).sort((a, b) => rankingTier(a.route) - rankingTier(b.route) || a.exactMinutes + a.route.minutesBack - b.exactMinutes - b.route.minutesBack);
}

export function formatWalk(meters: number, miles: boolean): string {
  const tens = Math.max(10, Math.round(meters / 10) * 10);
  if (!miles) return tens < 1000 ? `${tens} m` : `${(meters / 1000).toFixed(1)} km`;
  const feet = Math.max(50, Math.round((meters * 3.28084) / 50) * 50);
  return feet < 1000 ? `${feet} ft` : `${(meters / 1609.34).toFixed(1)} mi`;
}

const WORTH_SAYING_METERS = 8;

export function distanceAndTime(s: Pick<MapStep, "meters" | "minutes">, miles: boolean): string {
  const time = s.minutes > 0 ? `${s.minutes} min` : "under 1 min";
  return s.meters !== undefined && s.meters > WORTH_SAYING_METERS ? `${formatWalk(s.meters, miles)} · ${time}` : time;
}

export function stretchOf(steps: readonly Pick<MapStep, "span">[], i: number): RouteStretch | null {
  const own = steps[i]?.span;
  if (own) return own;
  const before = steps.slice(0, i).findLast((s) => s.span)?.span?.[1];
  const after = steps.slice(i + 1).find((s) => s.span)?.span?.[0];
  const [a, b] = [before ?? after, after ?? before];
  return a === undefined || b === undefined ? null : [Math.min(a, b), Math.max(a, b)];
}

export function pausesOf(steps: readonly Pick<MapStep, "span">[]): { step: number; at: number }[] {
  return steps.flatMap((s, step) => {
    const spot = s.span ? null : stretchOf(steps, step);
    return spot ? [{ step, at: spot[0] }] : [];
  });
}
