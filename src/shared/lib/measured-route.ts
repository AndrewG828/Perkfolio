import type { Lounge } from "@/shared/data/types";
import type { AirportNav, LinkMode } from "@/shared/data/airport-nav";
import { gateOf } from "./lounge-directory";
import { gatesNamed } from "./gate-refs";
import { gateNodes, gatesOnWay, halfOf, isInZone, routeGeometry, routeToArea, spotKnown, type AirportMapData, type Pt, type RouteGeometry, type SegmentMode } from "./airport-map";
import { inSentence, lowerFirst, outOfTheWay, parseGate, routeTo, WALK_PACE, type Origin, type Route, type RouteStep, type StepKind } from "./wayfinding";

/**
 * Routes measured on the airport map: how far each walk really is, so "closest" means closest, and steps that say which
 * way to turn out of your gate and which gates you pass. Walks use the drawn route; trains, buses, trips outside
 * security and the security line keep the estimates in airport-nav.ts. The last walk to a lounge whose spot isn't known
 * is an estimate too (see timeToArea).
 */

export interface MapStep {
  kind: StepKind;
  text: string;
  /** Something to look for on the way ("Past gates B24 to B30"). */
  note?: string;
  caution?: string;
  /** Whole minutes, 0 for a step that takes under half a one: pages say "under 1 min". */
  minutes: number;
  /** Meters walked, for a walk the map can measure. */
  meters?: number;
  turn?: "left" | "right" | "straight";
  /** How a trip outside security is made (RouteStep.by). */
  by?: LinkMode;
  /** The stretch of the drawn route this step covers, as shares of its length (0–1). */
  span?: [number, number];
}

export interface MeasuredRoute {
  lounge: Lounge;
  route: Route;
  geo: RouteGeometry;
  steps: MapStep[];
  /** The steps' minutes added up: `exact` in whole minutes, at least 1. */
  minutes: number;
  /**
   * Meters on foot, or null when not all of them are known: the map couldn't draw the way (the times are then the usual
   * estimates), part of it is a walk outside that isn't on the map (Sacramento's garage), or it's `approx`.
   */
  meters: number | null;
  /** Unrounded minutes, to rank by. */
  exact: number;
  /**
   * The lounge's exact spot isn't known (its data names no gate and nothing else on the map), so its pin and the end of
   * the line are a guess within its terminal: `meters` is null, the last step has no `meters`, the minutes are an estimate
   * for that part of the terminal (the same for every such lounge there), and pages say so.
   */
  approx: boolean;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lengthOf = (pts: readonly Pt[]) => pts.slice(1).reduce((s, p, i) => s + dist(pts[i], p), 0);

/** The point `at` meters along a line. */
function pointAlong(pts: readonly Pt[], at: number): Pt {
  let done = 0;
  for (let i = 1; i < pts.length; i++) {
    const len = dist(pts[i - 1], pts[i]);
    if (done + len >= at && len > 0) {
      const t = (at - done) / len;
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
    }
    done += len;
  }
  return pts[pts.length - 1];
}

/** Which way to turn: facing `facing`, to head along `way` (map axes: x east, y south). */
export function turnFor(facing: Pt, way: Pt): MapStep["turn"] | null {
  const deg = (Math.atan2(facing[0] * way[1] - facing[1] * way[0], facing[0] * way[0] + facing[1] * way[1]) * 180) / Math.PI;
  if (Math.abs(deg) < 35) return "straight";
  if (Math.abs(deg) > 155) return null;
  return deg > 0 ? "right" : "left";
}

/** Gates beside a stretch of a walk, in the order you pass them, without repeats. */
function gatesAlong(gates: ReturnType<typeof gatesOnWay>, pts: readonly Pt[], skip: ReadonlySet<string>): string[] {
  const total = lengthOf(pts);
  const found: { label: string; at: number }[] = [];
  for (const g of gates) {
    let best = { d: 30, at: 0 };
    let done = 0;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const len = dist(a, b);
      const t = len ? Math.max(0, Math.min(1, ((g.x - a[0]) * (b[0] - a[0]) + (g.y - a[1]) * (b[1] - a[1])) / (len * len))) : 0;
      const d = Math.hypot(g.x - a[0] - t * (b[0] - a[0]), g.y - a[1] - t * (b[1] - a[1]));
      if (d < best.d) best = { d, at: done + t * len };
      done += len;
    }
    // Not the ones right where you start or end up.
    if (best.d < 30 && best.at > 18 && best.at < total - 12) found.push({ label: g.label, at: best.at });
  }
  const out: string[] = [];
  for (const f of found.sort((a, b) => a.at - b.at)) if (!skip.has(f.label) && !out.includes(f.label)) out.push(f.label);
  return out;
}

/**
 * "Past gates B24 to B30": the lowest and the highest number, counting up or down the way you walk, since gates on both
 * sides aren't passed in strict order. Only if you do pass the first of the two first; else the first and last you pass
 * ("Past gates 1 to 36" at Hong Kong, where 525 comes right after 1).
 */
export function passing(gates: readonly string[]): string | undefined {
  if (!gates.length) return undefined;
  if (gates.length === 1) return `Past gate ${gates[0]}`;
  if (gates.length === 2) return `Past gates ${gates[0]} and ${gates[1]}`;
  let [first, last] = [gates[0], gates[gates.length - 1]];
  const parsed = gates.map((g) => ({ g, p: parseGate(g) }));
  if (parsed.every((x) => x.p && x.p.prefix === parsed[0].p?.prefix)) {
    const byNumber = parsed.map((x, at) => ({ g: x.g, n: x.p!.number, at })).sort((a, b) => a.n - b.n || a.at - b.at);
    const mid = (gates.length - 1) / 2;
    const up = byNumber.reduce((s, x) => s + (x.at - mid) * x.n, 0) >= 0;
    const [from, to] = up ? [byNumber[0], byNumber[byNumber.length - 1]] : [byNumber[byNumber.length - 1], byNumber[0]];
    if (from.at < to.at) [first, last] = [from.g, to.g];
  }
  return `Past gates ${first} to ${last}`;
}

/** A step whose time isn't in whole minutes yet. */
interface TimedStep extends Omit<MapStep, "minutes"> {
  time: number;
}

/** A walk shorter than this (m) isn't worth a step of its own: it's part of the next one. */
const MIN_STEP = 15;

const timeOf = (steps: readonly TimedStep[]) => steps.reduce((sum, s) => sum + s.time, 0);
/** Two cautions as one, said once when they're the same. */
const bothCautions = (a: string | undefined, b: string | undefined) => (a && b && a !== b ? `${a} ${b}` : (a ?? b));

/** A route with its walks measured on the map. */
export function measureRoute(data: AirportMapData, nav: AirportNav, origin: Origin, lounge: Lounge): MeasuredRoute | null {
  const route = routeTo(nav, origin, lounge);
  if (!route) return null;
  const geo = routeGeometry(data, nav, origin, route, lounge);
  const approx = !spotKnown(data, nav, lounge);
  // Just where it is: there's no way to it from here.
  if (route.offLimits) return { lounge, route, geo, steps: [], minutes: route.minutes, meters: null, exact: Infinity, approx };
  let steps = timeSteps(data, nav, route, geo, gatesToSkip(data, nav, origin, route, lounge));
  const exact = steps && (approx ? timeToArea(data, nav, origin, route, lounge) : timeOf(steps));
  if (!steps || exact === null) {
    // The map can't draw the way.
    const usual = route.steps.map(({ kind, text, minutes, caution, by }) => ({ kind, text, minutes, caution, by }));
    return { lounge, route, geo, steps: usual, minutes: route.minutes, meters: null, exact: route.minutes, approx };
  }
  if (approx) steps = guessLast(steps, exact);
  steps = foldShort(steps);
  if (geo.startAt === "gate" && origin.kind === "gate" && origin.gate) steps[0] = sayTurn(data, nav, geo, origin.zone, origin.gate.label, steps[0]);
  const minutes = Math.max(1, Math.round(exact));
  const unmeasured = steps.some((s) => s.by === "walk" && s.meters === undefined);
  const meters = approx || unmeasured ? null : steps.reduce((sum, s) => sum + (s.meters ?? 0), 0);
  return { lounge, route, geo, steps: inWholeMinutes(steps, minutes), minutes, meters, exact, approx };
}

/** The labels of your gate and the lounge's, as the map writes them: no need to say you pass those. */
function gatesToSkip(data: AirportMapData, nav: AirportNav, origin: Origin, route: Route, lounge: Lounge): Set<string> {
  const yours = origin.kind === "gate" && origin.gate ? gateNodes(data, nav, origin.zone, origin.gate.label) : [];
  const its = gateNodes(data, nav, route.zones[route.zones.length - 1], gateOf(lounge) ?? "");
  return new Set([...yours, ...its].flatMap((g) => gatesNamed(g.ref).map((named) => named.label)));
}

/** Train rides in a row, which the map draws as one line through the station between them, as one step. */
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

/**
 * The route's steps, each with its stretch of the drawn line and each walk as long as it's drawn: the line's walks and
 * rides are handed out to the steps in order. Null when the map can't draw the way, or the two don't match up (the
 * usual estimates are better than times that don't add up).
 */
function timeSteps(data: AirportMapData, nav: AirportNav, route: Route, geo: RouteGeometry, skip: ReadonlySet<string>): TimedStep[] | null {
  const segs = geo.segments;
  const atItsDoor = geo.start && geo.end && route.zones.length === 1 && dist(geo.start, geo.end) < 25;
  if (!segs.length && !atItsDoor) return null;
  const total = segs.reduce((sum, s) => sum + lengthOf(s.pts), 0);
  const gates = gatesOnWay(data, nav, route.zones);
  const spanOf = (from: number, to: number): MapStep["span"] => (total > 0 ? [from / total, to / total] : undefined);
  const steps: TimedStep[] = [];
  let next = 0;
  let done = 0;

  /** The drawn stretches of a kind from here on, as one line. */
  const take = (fits: (mode: SegmentMode) => boolean): { pts: Pt[]; from: number; length: number } => {
    const [pts, from]: [Pt[], number] = [[], done];
    for (; next < segs.length && fits(segs[next].mode); next++) {
      pts.push(...(pts.length ? segs[next].pts.slice(1) : segs[next].pts));
      done += lengthOf(segs[next].pts);
    }
    return { pts, from, length: done - from };
  };

  /** The walk up to the next ride (or the end), shared out over the steps that make it. */
  const walk = (list: readonly Pick<RouteStep, "kind" | "text" | "caution" | "to">[]) => {
    const { pts, from, length } = take(isWalk);
    let at = 0;
    list.forEach((s, i) => {
      let end = length;
      if (i < list.length - 1) {
        // Up to where the way comes into the step's zone.
        end = at;
        while (s.to && end < length && !isInZone(data, nav, pointAlong(pts, end), s.to)) end += 4;
        // It can end before it does: the lounge is right where its zone begins ("at the start of Concourse F"). A zone it
        // only runs past on its way to the next one isn't a stop of its own.
        if (end >= length) end = list.slice(i + 1).some((next) => next.to) ? at : length;
      }
      const meters = end - at;
      const note = pts.length > 1 && meters > 1 ? passing(gatesAlong(gates, cut(pts, at, end), skip)) : undefined;
      steps.push({ kind: s.kind, text: s.text, note, caution: s.caution, meters, time: meters / WALK_PACE, span: spanOf(from + at, from + end) });
      at = end;
    });
  };

  /** A ride, or a trip outside security, which starts with the walk to it when that has no step of its own. */
  const ride = (s: RouteStep, lead = 0) => {
    let drawn = 0;
    const { from, length } = take((mode) => mode === s.kind && drawn++ === 0);
    // Through the terminal's public halls, it's a walk like any other.
    const onFoot = s.indoors && length > 0;
    const time = onFoot ? (lead + length) / WALK_PACE : lead / WALK_PACE + s.minutes;
    steps.push({ kind: s.kind, text: s.text, caution: s.caution, by: s.by, meters: onFoot ? lead + length : undefined, time, span: length > 0 ? spanOf(from - lead, from + length) : undefined });
  };

  let pending: RouteStep[] = [];
  /** The walk to a train or bus: "Head to the train" and "Walk to Concourse A" are one walk, to the train when there's only the first. */
  const walkTo = (stop: string) => {
    const own = pending.filter((s) => !s.leaving);
    walk(own.length ? own : [{ kind: "walk", text: `Walk to the ${stop}` }]);
    pending = [];
  };
  for (const s of joinRides(route.steps)) {
    if (s.kind === "walk" || s.kind === "arrive") pending.push(s);
    else if (s.kind === "exit") {
      walk([...pending, s]);
      pending = [];
    } else if (s.kind === "security") steps.push({ kind: s.kind, text: s.text, caution: s.caution, time: s.minutes });
    // Outside security, the way to the train or bus is only still to walk for someone who started there (after leaving the
    // secure area you're at it already), and a trip on foot sets off from where they are.
    else if (s.kind === "landside" && s.by === "walk") ride(s, take(isWalk).length);
    else {
      walkTo(s.by ?? s.kind);
      ride(s);
    }
  }
  walk(pending.filter((s) => !s.leaving));
  return next < segs.length ? null : steps;
}

const areaTimes = new WeakMap<AirportMapData, WeakMap<Origin, Map<string, number | null>>>();

/**
 * Minutes to a lounge whose spot isn't known: the way to the middle of its terminal, and as much further as if it were off
 * to one side of there. Not the way to its made-up pin, so all such lounges in a terminal are equally far (but for one
 * that says which half it's in). Null when the map can't draw the way.
 */
function timeToArea(data: AirportMapData, nav: AirportNav, origin: Origin, route: Route, lounge: Lounge): number | null {
  let byOrigin = areaTimes.get(data);
  if (!byOrigin) areaTimes.set(data, (byOrigin = new WeakMap()));
  let times = byOrigin.get(origin);
  if (!times) byOrigin.set(origin, (times = new Map()));
  // One terminal's name can stand for several zones (the hall and the concourses of Reagan's Terminal 2).
  const key = [route.zones[route.zones.length - 1], lounge.terminal, halfOf(lounge)].join(" ");
  let time = times.get(key);
  if (time === undefined) {
    const area = routeToArea(data, nav, origin, route, lounge);
    const steps = area && timeSteps(data, nav, route, area.geo, new Set());
    time = area && steps ? timeOf(steps.slice(0, -1)) + Math.hypot(steps[steps.length - 1].meters ?? 0, area.spread) / WALK_PACE : null;
    times.set(key, time);
  }
  return time;
}

/**
 * The steps to a lounge whose spot isn't known, `exact` minutes away: the last walk takes what's left after the others,
 * and says nothing about how far it is or what it passes, which would be made up.
 */
function guessLast(steps: readonly TimedStep[], exact: number): TimedStep[] {
  const [before, last] = [steps.slice(0, -1), steps[steps.length - 1]];
  return [...before, { ...last, time: Math.max(0, exact - timeOf(before)), meters: undefined, note: undefined }];
}

/** Walks of a few meters (the last ones to a train, or through the door to the next zone) as part of the step after them. */
function foldShort(steps: readonly TimedStep[]): TimedStep[] {
  const out: TimedStep[] = [];
  let short: TimedStep | null = null;
  for (const s of steps) {
    const step: TimedStep = !short
      ? s
      : {
          ...s,
          caution: bothCautions(short.caution, s.caution),
          meters: s.meters === undefined ? undefined : s.meters + short.meters!,
          time: s.time + short.time,
          span: short.span && s.span ? [short.span[0], s.span[1]] : s.span,
        };
    short = step.kind === "walk" && step.meters !== undefined && step.meters < MIN_STEP ? step : null;
    if (!short) out.push(step);
  }
  return out;
}

/** The first walk with which way to turn out of your gate, when the map has the gate and the walk is long enough to tell. */
function sayTurn(data: AirportMapData, nav: AirportNav, geo: RouteGeometry, zone: string, gate: string, step: TimedStep): TimedStep {
  const start = geo.start;
  if (!start || !step.meters || step.meters < 35 || !/^Walk\b/.test(step.text)) return step;
  const door = gateNodes(data, nav, zone, gate)
    .map((g): Pt => [g.x, g.y])
    .filter((p) => dist(p, start) < 45)
    .sort((a, b) => dist(a, start) - dist(b, start))[0];
  if (!door || dist(door, start) <= 3) return step;
  const line = geo.segments.flatMap((s) => s.pts);
  const ahead = pointAlong(line, Math.min(30, step.meters));
  const turn = turnFor([start[0] - door[0], start[1] - door[1]], [ahead[0] - start[0], ahead[1] - start[1]]);
  if (!turn) return step;
  const out = turn === "straight" ? `Go straight out of gate ${gate}` : `Turn ${turn} out of gate ${gate}`;
  return { ...step, turn, text: `${out} and ${inSentence(lowerFirst(step.text))}` };
}

/** The steps in whole minutes that add up to `total`: the time gone by after each, rounded, less what's been said already. */
function inWholeMinutes(steps: readonly TimedStep[], total: number): MapStep[] {
  let gone = 0;
  let said = 0;
  return steps.map(({ time, ...step }, i) => {
    gone += time;
    const upTo = i === steps.length - 1 ? total : Math.min(total, Math.round(gone));
    const minutes = upTo - said;
    said = upTo;
    return { ...step, minutes };
  });
}

/** The part of a line from `a` to `b` meters along it. */
function cut(pts: readonly Pt[], a: number, b: number): Pt[] {
  const out: Pt[] = [pointAlong(pts, a)];
  let done = 0;
  for (let i = 1; i < pts.length; i++) {
    done += dist(pts[i - 1], pts[i]);
    if (done > a + 0.01 && done < b - 0.01) out.push(pts[i]);
  }
  out.push(pointAlong(pts, b));
  return out;
}

/**
 * Lounges from nearest to furthest by measured time (see rankByDistance: ones behind another security line come after
 * the ones you can walk to, ones for other flights than yours last, and where you can only use your own terminal, the
 * others are left out). Ones that are equally far keep their order.
 */
export function rankMeasured(measured: readonly MeasuredRoute[]): MeasuredRoute[] {
  return measured.filter((m) => !m.route.offLimits).sort((a, b) => outOfTheWay(a.route) - outOfTheWay(b.route) || a.exact - b.exact);
}

/** A distance as people there say it: feet and miles in the United States, meters elsewhere. */
export function formatWalk(meters: number, miles: boolean): string {
  const tens = Math.max(10, Math.round(meters / 10) * 10);
  if (!miles) return tens < 1000 ? `${tens} m` : `${(meters / 1000).toFixed(1)} km`;
  const feet = Math.max(50, Math.round((meters * 3.28084) / 50) * 50);
  return feet < 1000 ? `${feet} ft` : `${(meters / 1609.34).toFixed(1)} mi`;
}

/** A step's distance and time: "250 ft · 1 min". */
export function stepTime(s: Pick<MapStep, "meters" | "minutes">, miles: boolean): string {
  const time = s.minutes > 0 ? `${s.minutes} min` : "under 1 min";
  return s.meters !== undefined && s.meters > 8 ? `${formatWalk(s.meters, miles)} · ${time}` : time;
}

/**
 * Where on the way a step is, as shares of its length: its own stretch or, for one without (a security line), the spot
 * between the stretches before and after it. Null when the way isn't drawn.
 */
export function stretchOf(steps: readonly Pick<MapStep, "span">[], i: number): [number, number] | null {
  const own = steps[i]?.span;
  if (own) return own;
  const before = steps.slice(0, i).findLast((s) => s.span)?.span?.[1];
  const after = steps.slice(i + 1).find((s) => s.span)?.span?.[0];
  const [a, b] = [before ?? after, after ?? before];
  return a === undefined || b === undefined ? null : [Math.min(a, b), Math.max(a, b)];
}

/** The steps that are only a spot on the way (a security line), and where that is. */
export function pausesOf(steps: readonly Pick<MapStep, "span">[]): { step: number; at: number }[] {
  return steps.flatMap((s, step) => {
    const spot = s.span ? null : stretchOf(steps, step);
    return spot ? [{ step, at: spot[0] }] : [];
  });
}
