/**
 * The 3D map's camera: it looks at a point on the ground (x east, y south, in meters) from a distance, turned by a
 * heading (degrees clockwise from north at the top of the screen) and tilted away from straight down. World axes in the
 * matrices are x = east, y = up, z = south. Pure math, so it's tested without a browser.
 */

export type Pt = [number, number];
export type Mat4 = Float32Array;

export interface View {
  /** Point on the ground at the center of the free area. */
  x: number;
  y: number;
  /** Meters from the camera to that point. */
  dist: number;
  /** Direction that's up on the screen, in degrees clockwise from north. */
  heading: number;
  /** 0 looks straight down (a flat map); more leans toward the horizon. */
  tilt: number;
}

/** The map's size in CSS pixels, and the edges covered by panels and controls. */
export interface Frame {
  width: number;
  height: number;
  pad: { top: number; right: number; bottom: number; left: number };
}

export const FOV = 32;
export const MAX_TILT = 66;
export const MIN_DIST = 90;
export const MAX_DIST = 14_000;

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Pixels per unit of slope: how big one meter looks one meter away. */
export const focal = (f: Frame) => f.height / 2 / Math.tan(rad(FOV) / 2);

/** Meters on the ground that one CSS pixel covers at the point the camera looks at. */
export const metersPerPixel = (v: View, f: Frame) => v.dist / focal(f);

/** Center of the part of the map no panel covers, in CSS pixels. */
export const freeCenter = (f: Frame): Pt => [(f.pad.left + f.width - f.pad.right) / 2, (f.pad.top + f.height - f.pad.bottom) / 2];

interface Basis {
  /** Ground directions (east, south) that are right and up on the screen. */
  right: Pt;
  ahead: Pt;
  sin: number;
  cos: number;
}

function basis(v: View): Basis {
  const h = rad(v.heading);
  const t = rad(v.tilt);
  return { right: [Math.cos(h), Math.sin(h)], ahead: [Math.sin(h), -Math.cos(h)], sin: Math.sin(t), cos: Math.cos(t) };
}

/** Where a point (at a height above the ground) is on the map, in CSS pixels, with its distance from the camera. */
export function project(v: View, f: Frame, x: number, y: number, up = 0): { x: number; y: number; depth: number } {
  const b = basis(v);
  const [dx, dy] = [x - v.x, y - v.y];
  const r = dx * b.right[0] + dy * b.right[1];
  const a = dx * b.ahead[0] + dy * b.ahead[1];
  const depth = v.dist + a * b.sin - up * b.cos;
  const [cx, cy] = freeCenter(f);
  const k = focal(f) / Math.max(depth, 1e-3);
  return { x: cx + r * k, y: cy - (a * b.cos + up * b.sin) * k, depth };
}

/** The point on the ground under a pixel, or null above the horizon. */
export function groundAt(v: View, f: Frame, px: number, py: number): Pt | null {
  const b = basis(v);
  const [cx, cy] = freeCenter(f);
  const F = focal(f);
  const sx = (px - cx) / F;
  const sy = (cy - py) / F;
  // On the ground: a·cos = sy·(dist + a·sin), so a = sy·dist / (cos − sy·sin).
  const den = b.cos - sy * b.sin;
  if (den < 1e-3) return null;
  const a = (sy * v.dist) / den;
  const r = sx * (v.dist + a * b.sin);
  return [v.x + r * b.right[0] + a * b.ahead[0], v.y + r * b.right[1] + a * b.ahead[1]];
}

/** Angle difference b − a in degrees, −180…180. */
export const turn = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

export const clampView = (v: View): View => ({
  ...v,
  dist: Math.min(MAX_DIST, Math.max(MIN_DIST, v.dist)),
  tilt: Math.min(MAX_TILT, Math.max(0, v.tilt)),
  heading: ((v.heading % 360) + 360) % 360,
});

/**
 * The closest view with this heading and tilt that keeps every point (with its height, e.g. a pin's) inside the free
 * area. `margin` is the space left around them in pixels; `pad` is for edges to keep clear this time that aren't the
 * frame's own (a card that's only there now: the camera still looks at the middle of the frame's free area).
 */
export function fitView(points: readonly (readonly [number, number, number?])[], heading: number, tilt: number, f: Frame, margin = 36, minDist = MIN_DIST, pad = f.pad): View {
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
  const w = Math.max(60, f.width - pad.left - pad.right - 2 * margin);
  const h = Math.max(60, f.height - pad.top - pad.bottom - 2 * margin);
  const [cx, cy] = freeCenter({ ...f, pad });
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
    const k = v.dist / focal(f);
    const dx = ((x0 + x1) / 2 - cx) * k;
    const dy = ((cy - (y0 + y1) / 2) * k) / Math.max(0.35, b.cos);
    const next = Math.max(minDist, v.dist * (0.25 + 0.75 * scale));
    const moved = Math.abs(dx) + Math.abs(dy) + Math.abs(next - v.dist);
    v = { ...v, x: v.x + 0.9 * (dx * b.right[0] + dy * b.ahead[0]), y: v.y + 0.9 * (dx * b.right[1] + dy * b.ahead[1]), dist: next };
    if (moved < 0.2) break;
  }
  return clampView(v);
}

/**
 * The way to turn the map for a route: you at the bottom, the lounge toward the top. On a wide map the route leans
 * across it, which uses the width; on a tall one it runs straight up.
 */
export function routeHeading(points: readonly Pt[], f: Frame): number {
  if (points.length < 2) return 0;
  const [a, b] = [points[0], points[points.length - 1]];
  let [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  if (Math.hypot(dx, dy) < 25) {
    // A loop back to where it starts: use its farthest point.
    const far = points.reduce((m, p) => (Math.hypot(p[0] - a[0], p[1] - a[1]) > Math.hypot(m[0] - a[0], m[1] - a[1]) ? p : m), a);
    [dx, dy] = [far[0] - a[0], far[1] - a[1]];
  }
  if (!dx && !dy) return 0;
  const bearing = (Math.atan2(dx, -dy) * 180) / Math.PI;
  const aspect = (f.width - f.pad.left - f.pad.right) / Math.max(1, f.height - f.pad.top - f.pad.bottom);
  const lean = Math.max(0, Math.min(58, (aspect - 0.8) * 62));
  // Lean left or right, whichever leaves north closer to the top.
  const options = [bearing - lean, bearing + lean];
  const best = options.reduce((m, h) => (Math.abs(turn(0, h)) < Math.abs(turn(0, m)) ? h : m));
  return ((best % 360) + 360) % 360;
}

/** The view of a way, or a stretch of it: under the card at the top left, or beside it when that's closer. */
export function wayView(way: readonly (readonly [number, number, number])[], f: Frame, o: { card: { right: number; bottom: number }; flat: boolean; closest: number; heading?: number; pin?: Pt; pinHeight: number }): View {
  const MARGIN = 34;
  const below = (gap: number) => ({ ...f.pad, top: Math.max(f.pad.top, o.card.bottom + gap) });
  const headingIn = (pad: Frame["pad"]) => (o.flat ? 0 : (o.heading ?? routeHeading(way.map(([x, y]): Pt => [x, y]), { ...f, pad })));
  const fit = (pad: Frame["pad"], heading: number) => {
    const v = fitView(way, heading, o.flat ? 0 : 54, f, MARGIN, o.closest, pad);
    return v.dist > 1500 && !o.flat ? fitView(way, heading, 47, f, MARGIN, o.closest, pad) : v;
  };
  const heading = headingIn(below(32));
  let under = fit(below(32), heading);
  const foot = o.pin && project(under, f, ...o.pin);
  if (foot && foot.x > 0 && foot.x < f.width && foot.y > 0 && foot.y < o.card.bottom + o.pinHeight) under = fit(below(o.pinHeight), heading);
  const right = { ...f.pad, left: o.card.right + 12 };
  if (f.width - right.left - right.right - 2 * MARGIN < 200) return under;
  const beside = fit(right, headingIn(right));
  return beside.dist < under.dist ? beside : under;
}

/** The view a share `t` (0–1) of the way from one to another, turning the short way round and zooming evenly. */
export function mixView(a: View, b: View, t: number): View {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    dist: Math.exp(Math.log(a.dist) + (Math.log(b.dist) - Math.log(a.dist)) * t),
    heading: a.heading + turn(a.heading, b.heading) * t,
    tilt: a.tilt + (b.tilt - a.tilt) * t,
  };
}

/** Where the camera is, in world axes (east, up, south). */
export function eye(v: View): [number, number, number] {
  const b = basis(v);
  return [v.x - b.ahead[0] * v.dist * b.sin, v.dist * b.cos, v.y - b.ahead[1] * v.dist * b.sin];
}

/** World → clip space (column-major, for WebGL), with the view's point at the center of the free area. */
export function viewProjection(v: View, f: Frame): Mat4 {
  const b = basis(v);
  const [ex, ey, ez] = eye(v);
  // Camera axes in world coordinates: right, up, and back (away from what it looks at).
  const rx = [b.right[0], 0, b.right[1]];
  const ux = [b.ahead[0] * b.cos, b.sin, b.ahead[1] * b.cos];
  const bx = [-b.ahead[0] * b.sin, b.cos, -b.ahead[1] * b.sin];
  const dot = (a: number[]) => a[0] * ex + a[1] * ey + a[2] * ez;
  const near = Math.max(1, v.dist * 0.08);
  const far = v.dist * 12 + 200;
  const F = focal(f);
  const px = (2 * F) / f.width;
  const py = (2 * F) / f.height;
  const [cx, cy] = freeCenter(f);
  // Shifts the image so the point looked at lands on the free area's center.
  const ox = (2 * cx) / f.width - 1;
  const oy = 1 - (2 * cy) / f.height;
  const zz = (far + near) / (near - far);
  const zw = (2 * far * near) / (near - far);
  const m = new Float32Array(16);
  const row = (i: number, x: number, y: number, z: number, w: number) => {
    m[i] = x;
    m[4 + i] = y;
    m[8 + i] = z;
    m[12 + i] = w;
  };
  // clip.w = distance in front of the camera = −(back · (p − eye)).
  row(0, px * rx[0] - ox * bx[0], px * rx[1] - ox * bx[1], px * rx[2] - ox * bx[2], -px * dot(rx) + ox * dot(bx));
  row(1, py * ux[0] - oy * bx[0], py * ux[1] - oy * bx[1], py * ux[2] - oy * bx[2], -py * dot(ux) + oy * dot(bx));
  row(2, zz * bx[0], zz * bx[1], zz * bx[2], -zz * dot(bx) + zw);
  row(3, -bx[0], -bx[1], -bx[2], dot(bx));
  return m;
}
