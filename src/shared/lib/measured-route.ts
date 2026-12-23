import type { Lounge } from "@/shared/data/types";
import type { AirportNav, LinkMode } from "@/shared/data/airport-nav";
import { gateOf } from "./lounge-directory";
import { gatesNamed } from "./gate-refs";
import { gateNodes, gatesOnWay, halfOf, isInZone, routeGeometry, routeToArea, spotKnown, type AirportMapData, type Pt, type RouteGeometry, type SegmentMode } from "./airport-map";
import { inSentence, lowerFirst, outOfTheWay, parseGate, routeTo, WALK_PACE, type Origin, type Route, type RouteStep, type StepKind } from "./wayfinding";

export interface MapStep {
  kind: StepKind;
  text: string;
  note?: string;
  caution?: string;
  minutes: number;
  meters?: number;
  turn?: "left" | "right" | "straight";
  by?: LinkMode;
  span?: [number, number];
}

export interface MeasuredRoute {
  lounge: Lounge;
  route: Route;
  geo: RouteGeometry;
  steps: MapStep[];
  minutes: number;
  meters: number | null;
  exact: number;
  approx: boolean;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lengthOf = (pts: readonly Pt[]) => pts.slice(1).reduce((s, p, i) => s + dist(pts[i], p), 0);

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

export function turnFor(facing: Pt, way: Pt): MapStep["turn"] | null {
  const deg = (Math.atan2(facing[0] * way[1] - facing[1] * way[0], facing[0] * way[0] + facing[1] * way[1]) * 180) / Math.PI;
  if (Math.abs(deg) < 35) return "straight";
  if (Math.abs(deg) > 155) return null;
  return deg > 0 ? "right" : "left";
}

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
    if (best.d < 30 && best.at > 18 && best.at < total - 12) found.push({ label: g.label, at: best.at });
  }
  const out: string[] = [];
  for (const f of found.sort((a, b) => a.at - b.at)) if (!skip.has(f.label) && !out.includes(f.label)) out.push(f.label);
  return out;
}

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

interface TimedStep extends Omit<MapStep, "minutes"> {
  time: number;
}

const MIN_STEP = 15;

const timeOf = (steps: readonly TimedStep[]) => steps.reduce((sum, s) => sum + s.time, 0);
const bothCautions = (a: string | undefined, b: string | undefined) => (a && b && a !== b ? `${a} ${b}` : (a ?? b));

export function measureRoute(data: AirportMapData, nav: AirportNav, origin: Origin, lounge: Lounge): MeasuredRoute | null {
  const route = routeTo(nav, origin, lounge);
  if (!route) return null;
  const geo = routeGeometry(data, nav, origin, route, lounge);
  const approx = !spotKnown(data, nav, lounge);
  if (route.offLimits) return { lounge, route, geo, steps: [], minutes: route.minutes, meters: null, exact: Infinity, approx };
  let steps = timeSteps(data, nav, route, geo, gatesToSkip(data, nav, origin, route, lounge));
  const exact = steps && (approx ? timeToArea(data, nav, origin, route, lounge) : timeOf(steps));
  if (!steps || exact === null) {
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

function gatesToSkip(data: AirportMapData, nav: AirportNav, origin: Origin, route: Route, lounge: Lounge): Set<string> {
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

  const take = (fits: (mode: SegmentMode) => boolean): { pts: Pt[]; from: number; length: number } => {
    const [pts, from]: [Pt[], number] = [[], done];
    for (; next < segs.length && fits(segs[next].mode); next++) {
      pts.push(...(pts.length ? segs[next].pts.slice(1) : segs[next].pts));
      done += lengthOf(segs[next].pts);
    }
    return { pts, from, length: done - from };
  };

  const walk = (list: readonly Pick<RouteStep, "kind" | "text" | "caution" | "to">[]) => {
    const { pts, from, length } = take(isWalk);
    let at = 0;
    list.forEach((s, i) => {
      let end = length;
      if (i < list.length - 1) {
        end = at;
        while (s.to && end < length && !isInZone(data, nav, pointAlong(pts, end), s.to)) end += 4;
        if (end >= length) end = list.slice(i + 1).some((next) => next.to) ? at : length;
      }
      const meters = end - at;
      const note = pts.length > 1 && meters > 1 ? passing(gatesAlong(gates, cut(pts, at, end), skip)) : undefined;
      steps.push({ kind: s.kind, text: s.text, note, caution: s.caution, meters, time: meters / WALK_PACE, span: spanOf(from + at, from + end) });
      at = end;
    });
  };

  const ride = (s: RouteStep, lead = 0) => {
    let drawn = 0;
    const { from, length } = take((mode) => mode === s.kind && drawn++ === 0);
    const onFoot = s.indoors && length > 0;
    const time = onFoot ? (lead + length) / WALK_PACE : lead / WALK_PACE + s.minutes;
    steps.push({ kind: s.kind, text: s.text, caution: s.caution, by: s.by, meters: onFoot ? lead + length : undefined, time, span: length > 0 ? spanOf(from - lead, from + length) : undefined });
  };

  let pending: RouteStep[] = [];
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

function timeToArea(data: AirportMapData, nav: AirportNav, origin: Origin, route: Route, lounge: Lounge): number | null {
  let byOrigin = areaTimes.get(data);
  if (!byOrigin) areaTimes.set(data, (byOrigin = new WeakMap()));
  let times = byOrigin.get(origin);
  if (!times) byOrigin.set(origin, (times = new Map()));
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

function guessLast(steps: readonly TimedStep[], exact: number): TimedStep[] {
  const [before, last] = [steps.slice(0, -1), steps[steps.length - 1]];
  return [...before, { ...last, time: Math.max(0, exact - timeOf(before)), meters: undefined, note: undefined }];
}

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

export function rankMeasured(measured: readonly MeasuredRoute[]): MeasuredRoute[] {
  return measured.filter((m) => !m.route.offLimits).sort((a, b) => outOfTheWay(a.route) - outOfTheWay(b.route) || a.exact - b.exact);
}

export function formatWalk(meters: number, miles: boolean): string {
  const tens = Math.max(10, Math.round(meters / 10) * 10);
  if (!miles) return tens < 1000 ? `${tens} m` : `${(meters / 1000).toFixed(1)} km`;
  const feet = Math.max(50, Math.round((meters * 3.28084) / 50) * 50);
  return feet < 1000 ? `${feet} ft` : `${(meters / 1609.34).toFixed(1)} mi`;
}

export function stepTime(s: Pick<MapStep, "meters" | "minutes">, miles: boolean): string {
  const time = s.minutes > 0 ? `${s.minutes} min` : "under 1 min";
  return s.meters !== undefined && s.meters > 8 ? `${formatWalk(s.meters, miles)} · ${time}` : time;
}

export function stretchOf(steps: readonly Pick<MapStep, "span">[], i: number): [number, number] | null {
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
