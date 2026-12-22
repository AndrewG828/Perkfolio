import type { Lounge } from "@/shared/data/types";
import type { AirportNav, LinkMode } from "@/shared/data/airport-nav";
import { gateOf } from "./lounge-directory";
import { refCovers } from "./gate-refs";
import { gatesOnWay, routeGeometry, isInZone, type AirportMapData, type Pt, type RouteGeometry } from "./airport-map";
import { inSentence, parseGate, routeTo, WALK_PACE, type Origin, type Route, type RouteStep, type StepKind } from "./wayfinding";

/**
 * Routes measured on the airport map: how far each walk really is, so "closest" means closest, and steps that say which
 * way to turn out of your gate and which gates you pass. Walks use the drawn route; trains, buses, trips outside
 * security and the security line keep the estimates in airport-nav.ts.
 */

export interface MapStep {
  kind: StepKind;
  text: string;
  /** Something to look for on the way ("Past gates B24 to B30"). */
  note?: string;
  caution?: string;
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
  /** The steps' minutes added up. */
  minutes: number;
  /** Meters on foot, or null when the map couldn't draw the way (the times are then the usual estimates). */
  meters: number | null;
  /** Unrounded minutes, to rank by. */
  exact: number;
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

/** "Past gates B24 to B30", counting up or down the way you walk: gates on both sides aren't passed in strict order. */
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
    [first, last] = [byNumber[0].g, byNumber[byNumber.length - 1].g];
    if (!up) [first, last] = [last, first];
  }
  return `Past gates ${first} to ${last}`;
}

const round = (minutes: number) => Math.max(1, Math.round(minutes));

/** A route with its walks measured on the map. */
export function measureRoute(data: AirportMapData, nav: AirportNav, origin: Origin, lounge: Lounge): MeasuredRoute | null {
  const route = routeTo(nav, origin, lounge);
  if (!route) return null;
  const geo = routeGeometry(data, nav, origin, route, lounge);
  // Just where it is: there's no way to it from here.
  if (route.offLimits) return { lounge, route, geo, steps: [], minutes: route.minutes, meters: null, exact: Infinity };
  const estimate = (): MeasuredRoute => ({ lounge, route, geo, steps: route.steps.map(({ kind, text, minutes, caution, by }) => ({ kind, text, minutes, caution, by })), minutes: route.minutes, meters: null, exact: route.minutes });
  if (!geo.segments.length) {
    // You're at its door, or the map can't draw the way.
    if (geo.start && geo.end && route.zones.length === 1 && dist(geo.start, geo.end) < 25) {
      const steps = route.steps.map(({ kind, text, minutes, caution }): MapStep => (kind === "arrive" ? { kind, text, minutes: 1, meters: 0 } : { kind, text, minutes, caution }));
      return { lounge, route, geo, steps, minutes: steps.reduce((s, x) => s + x.minutes, 0), meters: 0, exact: steps.reduce((s, x) => s + x.minutes, -0.9) };
    }
    return estimate();
  }

  const segs = geo.segments;
  const lengths = segs.map((s) => lengthOf(s.pts));
  const total = lengths.reduce((a, b) => a + b, 0);
  const gates = gatesOnWay(data, nav, route.zones);
  const isWalk = (i: number) => segs[i].mode === "walk" || segs[i].mode === "connector" || segs[i].mode === "seam";
  const steps: MapStep[] = [];
  let exact = 0;
  let meters = 0;
  let next = 0;
  let done = 0;
  const lookFor = new Set<string>([origin.kind === "gate" && origin.gate ? origin.gate.label : "", parseGate(gateOf(lounge) ?? "")?.label ?? ""]);

  /** The walk up to the next ride (or the end), shared out over the steps that walk it. */
  const walk = (list: RouteStep[], before: "train" | "bus" | "exit" | null) => {
    const pts: Pt[] = [];
    const from = done;
    while (next < segs.length && isWalk(next)) {
      pts.push(...(pts.length ? segs[next].pts.slice(1) : segs[next].pts));
      done += lengths[next++];
    }
    const length = done - from;
    // "Head to the connector" and "Walk to Concourse A" are one walk.
    let parts = list.length > 1 ? list.filter((s) => !s.leaving) : list;
    if (!parts.length) {
      if (length < 15) return;
      parts = [{ kind: "walk", text: before === "train" ? "Walk to the train" : before === "bus" ? "Walk to the bus" : "Walk to the exit", minutes: 0 }];
    } else if (parts.length === 1 && parts[0].leaving) parts = [{ ...parts[0], text: before === "bus" ? "Walk to the bus" : "Walk to the train" }];
    let at = 0;
    parts.forEach((s, i) => {
      let end = length;
      if (i < parts.length - 1) {
        // Up to where the way comes into the step's zone.
        end = at;
        while (s.to && end < length && !isInZone(data, nav, pointAlong(pts, end), s.to)) end += 4;
        end = end >= length ? at + (length - at) / (parts.length - i) : end;
      }
      const m = end - at;
      const stretch = pts.length > 1 && m > 1 ? cut(pts, at, end) : [];
      const step: MapStep = { kind: s.kind, text: s.text, minutes: round(m / WALK_PACE), meters: m, caution: s.caution };
      if (total > 0) step.span = [(from + at) / total, (from + end) / total];
      if (stretch.length) step.note = passing(gatesAlong(gates, stretch, lookFor));
      // Out of your gate: which way.
      if (from === 0 && i === 0 && geo.startAt === "gate" && geo.start && origin.kind === "gate" && origin.gate && m >= 35) {
        const label = origin.gate.label;
        const door = data.gates
          .filter((g) => refCovers(g.ref, label) && dist([g.x, g.y], geo.start!) < 45)
          .sort((a, b) => dist([a.x, a.y], geo.start!) - dist([b.x, b.y], geo.start!))[0];
        if (door && dist([door.x, door.y], geo.start) > 3) {
          const ahead = pointAlong(pts, Math.min(30, length));
          const turn = turnFor([geo.start[0] - door.x, geo.start[1] - door.y], [ahead[0] - geo.start[0], ahead[1] - geo.start[1]]);
          if (turn && /^Walk\b/.test(step.text)) {
            step.turn = turn;
            step.text = `${turn === "straight" ? `Go straight out of gate ${label}` : `Turn ${turn} out of gate ${label}`} and ${inSentence(step.text.charAt(0).toLowerCase() + step.text.slice(1))}`;
          }
        }
      }
      steps.push(step);
      exact += m / WALK_PACE;
      meters += m;
      at = end;
    });
  };
  /** A ride (or a trip outside security) and where it is on the map. */
  const ride = (s: RouteStep) => {
    const from = done;
    let length = 0;
    while (next < segs.length && segs[next].mode === s.kind) {
      length += lengths[next];
      done += lengths[next++];
    }
    const onFoot = s.kind === "landside" && nav.landside.indoors && length > 0;
    const minutes = onFoot ? length / WALK_PACE : s.minutes;
    if (onFoot) meters += length;
    exact += minutes;
    steps.push({ kind: s.kind, text: s.text, minutes: round(minutes), caution: s.caution, by: s.by, meters: onFoot ? length : undefined, span: total > 0 && done > from ? [from / total, done / total] : undefined });
  };

  let pending: RouteStep[] = [];
  for (const s of route.steps) {
    if (s.kind === "walk" || s.kind === "arrive") pending.push(s);
    else if (s.kind === "exit") {
      walk([...pending, s], "exit");
      pending = [];
    } else if (s.kind === "security") {
      steps.push({ kind: s.kind, text: s.text, minutes: s.minutes, caution: s.caution });
      exact += s.minutes;
    } else {
      if (s.kind !== "landside" || pending.length) walk(pending, s.kind === "bus" ? "bus" : "train");
      pending = [];
      ride(s);
    }
  }
  walk(pending, null);
  // Something the steps didn't account for: keep the estimates rather than times that don't add up.
  if (next < segs.length) return estimate();
  return { lounge, route, geo, steps, minutes: steps.reduce((s, x) => s + x.minutes, 0), meters, exact };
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
 * the ones you can walk to, and where you can only use your own terminal, the others are left out).
 */
export function rankMeasured(measured: readonly MeasuredRoute[]): MeasuredRoute[] {
  return measured
    .filter((m) => !m.route.offLimits)
    .sort((a, b) => Number(a.route.reclearsSecurity) - Number(b.route.reclearsSecurity) || a.exact - b.exact || a.route.minutes - b.route.minutes);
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
