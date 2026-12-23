import type { Pt } from "@/shared/lib/map-geometry";

export type Meters = number;
export type Pixels = number;
export type Degrees = number;

export type Mat4 = Float32Array;

export interface View {
  x: Meters;
  y: Meters;
  dist: Meters;
  heading: Degrees;
  tilt: Degrees;
}

export interface Frame {
  width: Pixels;
  height: Pixels;
  pad: { top: Pixels; right: Pixels; bottom: Pixels; left: Pixels };
}

const FOV: Degrees = 32;
const MAX_TILT: Degrees = 66;
const MIN_DIST: Meters = 90;
export const MAX_DIST: Meters = 14_000;

export const rad = (degrees: Degrees) => (degrees * Math.PI) / 180;
export const deg = (radians: number): Degrees => (radians * 180) / Math.PI;

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const focalLength = (f: Frame): Pixels => f.height / 2 / Math.tan(rad(FOV) / 2);

export const metersPerPixel = (v: View, f: Frame) => v.dist / focalLength(f);

export const freeCenter = (f: Frame): [x: Pixels, y: Pixels] => [(f.pad.left + f.width - f.pad.right) / 2, (f.pad.top + f.height - f.pad.bottom) / 2];

export const directionOf = (heading: Degrees): Pt => [Math.sin(rad(heading)), -Math.cos(rad(heading))];

interface Basis {
  right: Pt;
  ahead: Pt;
  sinTilt: number;
  cosTilt: number;
}

let lastBasis: { heading: Degrees; tilt: Degrees; basis: Basis } | null = null;

function basis({ heading, tilt }: View): Basis {
  if (lastBasis?.heading === heading && lastBasis.tilt === tilt) return lastBasis.basis;
  const made = basisFor(heading, tilt);
  lastBasis = { heading, tilt, basis: made };
  return made;
}

function basisFor(heading: Degrees, tilt: Degrees): Basis {
  const h = rad(heading);
  const t = rad(tilt);
  return { right: [Math.cos(h), Math.sin(h)], ahead: directionOf(heading), sinTilt: Math.sin(t), cosTilt: Math.cos(t) };
}

export function aimedAbove(v: View, up: Meters): View {
  const b = basis(v);
  const toGround = up / b.cosTilt;
  return { ...v, x: v.x + b.ahead[0] * toGround * b.sinTilt, y: v.y + b.ahead[1] * toGround * b.sinTilt, dist: v.dist + toGround };
}

export function project(v: View, f: Frame, x: Meters, y: Meters, up: Meters = 0): { x: Pixels; y: Pixels; depth: Meters } {
  const b = basis(v);
  const [dx, dy] = [x - v.x, y - v.y];
  const r = dx * b.right[0] + dy * b.right[1];
  const a = dx * b.ahead[0] + dy * b.ahead[1];
  const depth = v.dist + a * b.sinTilt - up * b.cosTilt;
  const [cx, cy] = freeCenter(f);
  const pixelsPerMeter = focalLength(f) / Math.max(depth, 1e-3);
  return { x: cx + r * pixelsPerMeter, y: cy - (a * b.cosTilt + up * b.sinTilt) * pixelsPerMeter, depth };
}

export function groundAt(v: View, f: Frame, px: Pixels, py: Pixels): Pt | null {
  const b = basis(v);
  const [cx, cy] = freeCenter(f);
  const F = focalLength(f);
  const slopeRight = (px - cx) / F;
  const slopeUp = (cy - py) / F;
  const descent = b.cosTilt - slopeUp * b.sinTilt;
  const aboveHorizon = descent < 1e-3;
  if (aboveHorizon) return null;
  const a = (slopeUp * v.dist) / descent;
  const r = slopeRight * (v.dist + a * b.sinTilt);
  return [v.x + r * b.right[0] + a * b.ahead[0], v.y + r * b.right[1] + a * b.ahead[1]];
}

const within360 = (degrees: Degrees): Degrees => ((degrees % 360) + 360) % 360;

export const shortestTurn = (from: Degrees, to: Degrees): Degrees => ((((to - from) % 360) + 540) % 360) - 180;

export const clampView = (v: View): View => ({
  ...v,
  dist: Math.min(MAX_DIST, Math.max(MIN_DIST, v.dist)),
  tilt: Math.min(MAX_TILT, Math.max(0, v.tilt)),
  heading: within360(v.heading),
});

export function fitView(
  points: readonly (readonly [x: Meters, y: Meters, up?: Meters])[],
  heading: Degrees,
  tilt: Degrees,
  f: Frame,
  margin: Pixels = 36,
  minDist: Meters = MIN_DIST,
  keepClear = f.pad,
): View {
  if (!points.length) return { x: 0, y: 0, dist: 2000, heading, tilt };
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  let v: View = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
    dist: Math.max(minDist, Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 2),
    heading,
    tilt,
  };
  const w = Math.max(60, f.width - keepClear.left - keepClear.right - 2 * margin);
  const h = Math.max(60, f.height - keepClear.top - keepClear.bottom - 2 * margin);
  const [cx, cy] = freeCenter({ ...f, pad: keepClear });
  const b = basis(v);
  for (let i = 0; i < 40; i++) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    let behind = false;
    for (const [x, y, up = 0] of points) {
      const p = project(v, f, x, y, up);
      if (p.depth < v.dist * 0.15) behind = true;
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y);
      y1 = Math.max(y1, p.y);
    }
    if (behind) {
      v = { ...v, dist: v.dist * 1.6 };
      continue;
    }
    const scale = Math.max((x1 - x0) / w, (y1 - y0) / h);
    const mpp = metersPerPixel(v, f);
    const offRight = ((x0 + x1) / 2 - cx) * mpp;
    const offAhead = ((cy - (y0 + y1) / 2) * mpp) / b.cosTilt;
    const dist = Math.max(minDist, v.dist * (0.25 + 0.75 * scale));
    const change = Math.abs(offRight) + Math.abs(offAhead) + Math.abs(dist - v.dist);
    v = { ...v, x: v.x + 0.9 * (offRight * b.right[0] + offAhead * b.ahead[0]), y: v.y + 0.9 * (offRight * b.right[1] + offAhead * b.ahead[1]), dist };
    if (change < 0.2) break;
  }
  return clampView(v);
}

export function routeHeading(points: readonly Pt[], f: Frame): Degrees {
  if (points.length < 2) return 0;
  const start = points[0];
  const fromStart = (p: Pt) => Math.hypot(p[0] - start[0], p[1] - start[1]);
  const end = points[points.length - 1];
  const isLoop = fromStart(end) < 25;
  const goal = isLoop ? points.reduce((m, p) => (fromStart(p) > fromStart(m) ? p : m), start) : end;
  const [dx, dy] = [goal[0] - start[0], goal[1] - start[1]];
  if (!dx && !dy) return 0;
  const bearing = deg(Math.atan2(dx, -dy));
  const aspect = (f.width - f.pad.left - f.pad.right) / Math.max(1, f.height - f.pad.top - f.pad.bottom);
  const lean = Math.max(0, Math.min(58, (aspect - 0.8) * 62));
  const closestToNorth = [bearing - lean, bearing + lean].reduce((m, h) => (Math.abs(shortestTurn(0, h)) < Math.abs(shortestTurn(0, m)) ? h : m));
  return within360(closestToNorth);
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

function withPinInside(v: View, f: Frame, pin: Pt, box: { left: Pixels; right: Pixels; top: Pixels; bottom: Pixels }): View {
  const { x, y } = project(v, f, ...pin);
  const spotThere = groundAt(v, f, clamp(x, box.left, box.right), clamp(y, box.top, box.bottom));
  return spotThere ? { ...v, x: v.x + pin[0] - spotThere[0], y: v.y + pin[1] - spotThere[1] } : v;
}

export function wayView(
  way: readonly (readonly [x: Meters, y: Meters, up: Meters])[],
  f: Frame,
  o: { card: { right: Pixels; bottom: Pixels }; flat: boolean; closest: Meters; heading?: Degrees; pin?: Pt; pinHeight: Pixels },
): View {
  const margin: Pixels = 34;
  const belowCard = (gap: Pixels) => ({ ...f.pad, top: Math.max(f.pad.top, o.card.bottom + gap) });
  const besideCard = { ...f.pad, left: o.card.right + 12 };
  const headingIn = (pad: Frame["pad"]) => (o.flat ? 0 : (o.heading ?? routeHeading(way.map(([x, y]): Pt => [x, y]), { ...f, pad })));
  const fit = (pad: Frame["pad"], heading: Degrees) => {
    const v = fitView(way, heading, o.flat ? 0 : 54, f, margin, o.closest, pad);
    const far = v.dist > 1500;
    return far && !o.flat ? fitView(way, heading, 47, f, margin, o.closest, pad) : v;
  };
  const heading = headingIn(belowCard(32));
  let below = fit(belowCard(32), heading);
  if (o.pin) {
    const box = { left: f.pad.left + 24, right: f.width - f.pad.right - 24, top: o.card.bottom + o.pinHeight, bottom: f.height - 12 };
    const foot = project(below, f, ...o.pin);
    const isInSight = foot.x >= box.left && foot.x <= box.right && foot.y >= box.top && foot.y <= box.bottom;
    if (!isInSight) below = withPinInside(fit(belowCard(o.pinHeight), heading), f, o.pin, box);
  }
  const widthBeside = f.width - besideCard.left - besideCard.right - 2 * margin;
  if (widthBeside < 200) return below;
  const beside = fit(besideCard, headingIn(besideCard));
  return beside.dist < below.dist ? beside : below;
}

export function mixView(a: View, b: View, t: number): View {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    dist: Math.exp(lerp(Math.log(a.dist), Math.log(b.dist), t)),
    heading: a.heading + shortestTurn(a.heading, b.heading) * t,
    tilt: lerp(a.tilt, b.tilt, t),
  };
}

export function approach(from: View, to: View, share: number): View {
  const mixed = mixView(from, to, share);
  const isZooming = Math.abs(Math.log(to.dist / from.dist)) > 1e-3;
  if (!isZooming) return mixed;
  const zoomed = (mixed.dist - from.dist) / (to.dist - from.dist);
  return { ...mixed, x: lerp(from.x, to.x, zoomed), y: lerp(from.y, to.y, zoomed) };
}

export interface Speed {
  x: Meters;
  y: Meters;
  zoom: number;
  heading: Degrees;
}

export const speedBetween = (from: View, to: View, seconds: number): Speed => ({
  x: (to.x - from.x) / seconds,
  y: (to.y - from.y) / seconds,
  zoom: Math.log(to.dist / from.dist) / seconds,
  heading: shortestTurn(from.heading, to.heading) / seconds,
});

export const movedAt = (v: View, speed: Speed, seconds: number): View =>
  clampView({ ...v, x: v.x + speed.x * seconds, y: v.y + speed.y * seconds, dist: v.dist * Math.exp(speed.zoom * seconds), heading: v.heading + speed.heading * seconds });

function eye(v: View): [east: Meters, up: Meters, south: Meters] {
  const b = basis(v);
  return [v.x - b.ahead[0] * v.dist * b.sinTilt, v.dist * b.cosTilt, v.y - b.ahead[1] * v.dist * b.sinTilt];
}

export function viewProjection(v: View, f: Frame): Mat4 {
  const b = basis(v);
  const [ex, ey, ez] = eye(v);
  const right = [b.right[0], 0, b.right[1]];
  const up = [b.ahead[0] * b.cosTilt, b.sinTilt, b.ahead[1] * b.cosTilt];
  const back = [-b.ahead[0] * b.sinTilt, b.cosTilt, -b.ahead[1] * b.sinTilt];
  const eyeAlong = (axis: number[]) => axis[0] * ex + axis[1] * ey + axis[2] * ez;
  const near = Math.max(1, v.dist * 0.08);
  const far = v.dist * 12 + 200;
  const F = focalLength(f);
  const scaleX = (2 * F) / f.width;
  const scaleY = (2 * F) / f.height;
  const [cx, cy] = freeCenter(f);
  const shiftX = (2 * cx) / f.width - 1;
  const shiftY = 1 - (2 * cy) / f.height;
  const depthScale = (far + near) / (near - far);
  const depthShift = (2 * far * near) / (near - far);
  const m = new Float32Array(16);
  const row = (i: number, x: number, y: number, z: number, w: number) => {
    m[i] = x;
    m[4 + i] = y;
    m[8 + i] = z;
    m[12 + i] = w;
  };
  const screenRow = (i: number, axis: number[], scale: number, shift: number) => {
    const [x, y, z] = axis.map((a, k) => scale * a - shift * back[k]);
    row(i, x, y, z, -scale * eyeAlong(axis) + shift * eyeAlong(back));
  };
  screenRow(0, right, scaleX, shiftX);
  screenRow(1, up, scaleY, shiftY);
  row(2, depthScale * back[0], depthScale * back[1], depthScale * back[2], -depthScale * eyeAlong(back) + depthShift);
  row(3, -back[0], -back[1], -back[2], eyeAlong(back));
  return m;
}

export function raised(vp: Mat4, up: Meters): Mat4 {
  const m = new Float32Array(vp);
  for (let i = 0; i < 4; i++) m[12 + i] += m[4 + i] * up;
  return m;
}
