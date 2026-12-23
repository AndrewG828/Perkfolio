import earcut from "earcut";
import type { AirportMapData, Pt, SegmentMode } from "@/shared/lib/airport-map";
import type { AirportScene, Flat } from "@/shared/lib/airport-scene";
import { terminalHoles, terminalRings } from "@/shared/lib/walkable";

/**
 * Meshes for the 3D airport map. The terminals are cut open (floors and outside walls, no roof) so the way inside them
 * shows; around them are the aprons, taxiways, runways, roads, jet bridges, parked planes and nearby buildings. World
 * axes: x = east, y = up, z = south, in meters. Pure (no WebGL), so it's tested without a browser.
 */

export type Rgb = readonly [number, number, number];

/** Interleaved vertices for the lit and ground shaders: position (3 floats), normal (4 int8), color (4 uint8). */
export const VERTEX_BYTES = 20;
/** Vertices for ribbons: position (3), offset to the side (2), meters along (1), side −1…1 (1), cap −1/0/1 (1). */
export const LINE_FLOATS = 8;

export interface MeshData {
  vertices: ArrayBuffer;
  indices: Uint32Array;
}
export interface LineData {
  vertices: Float32Array;
  indices: Uint32Array;
}

const rgb = (hex: string): Rgb => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/** The map's colors: a quiet blue-grey airfield, so the terminals' pale floors and the route stand out. */
export const PALETTE = {
  land: rgb("#cddad3"),
  apron: rgb("#dbe2ea"),
  taxiway: rgb("#c4cfda"),
  taxiLine: rgb("#e9c566"),
  runway: rgb("#a3b1c1"),
  paint: rgb("#f7f9fb"),
  road: rgb("#eef1f5"),
  roadEdge: rgb("#b7c3d0"),
  rail: rgb("#8fa0b3"),
  water: rgb("#a9cdea"),
  floor: rgb("#f6f5f1"),
  floorOnRoute: rgb("#ffffff"),
  wall: rgb("#f3f7fb"),
  cap: rgb("#7f95ae"),
  block: rgb("#e4eaf1"),
  bridge: rgb("#c4d0dd"),
  plane: rgb("#fbfcfe"),
  wing: rgb("#d8e0ea"),
  engine: rgb("#a9b6c5"),
  glass: rgb("#4d6480"),
} as const;

/** How tall the terminals' cut walls are (m), before the map's height scale. */
export const WALL_HEIGHT = 7;

export class MeshBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  readonly indices: number[] = [];

  get vertexCount() {
    return this.pos.length / 3;
  }

  vertex(x: number, y: number, z: number, n: readonly [number, number, number], c: Rgb, alpha = 255): number {
    this.pos.push(x, y, z);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(c[0], c[1], c[2], alpha);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number) {
    this.indices.push(a, b, c);
  }

  /** A quad with corners in order round it (counterclockwise seen from its front). */
  quad(a: number, b: number, c: number, d: number) {
    this.indices.push(a, b, c, a, c, d);
  }

  /** A flat-shaded quad from four corners, its normal worked out from them. */
  face(a: V3, b: V3, c: V3, d: V3, color: Rgb, alpha = 255) {
    const n = normal(a, b, c);
    this.quad(this.vertex(...a, n, color, alpha), this.vertex(...b, n, color, alpha), this.vertex(...c, n, color, alpha), this.vertex(...d, n, color, alpha));
  }

  build(): MeshData {
    const n = this.vertexCount;
    const vertices = new ArrayBuffer(n * VERTEX_BYTES);
    const f = new Float32Array(vertices);
    const i8 = new Int8Array(vertices);
    const u8 = new Uint8Array(vertices);
    for (let i = 0; i < n; i++) {
      f[i * 5] = this.pos[i * 3];
      f[i * 5 + 1] = this.pos[i * 3 + 1];
      f[i * 5 + 2] = this.pos[i * 3 + 2];
      for (let k = 0; k < 3; k++) i8[i * VERTEX_BYTES + 12 + k] = Math.round(this.nor[i * 3 + k] * 127);
      for (let k = 0; k < 4; k++) u8[i * VERTEX_BYTES + 16 + k] = this.col[i * 4 + k];
    }
    return { vertices, indices: new Uint32Array(this.indices) };
  }
}

type V3 = readonly [number, number, number];
const UP: V3 = [0, 1, 0];

function normal(a: V3, b: V3, c: V3): V3 {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

// --- Rings ------------------------------------------------------------------------------------------------------

export const unflat = (f: Flat, from = 0): Pt[] => {
  const out: Pt[] = [];
  for (let i = from; i + 1 < f.length; i += 2) out.push([f[i], f[i + 1]]);
  return out;
};

/** A ring without its closing point and repeated points. */
function openRing(ring: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of ring) if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 0.05) out.push(p);
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 0.05) out.pop();
  return out;
}

/** Twice the signed area: positive when the ring runs clockwise on the map (x east, y south). */
export const signedArea = (r: readonly Pt[]) => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0);

export function inRing(p: Pt, r: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [a, b] = [r[i], r[j]];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** One building: its outline (clockwise on the map) and the courtyards in it (counterclockwise). */
export interface Shape {
  outer: Pt[];
  holes: Pt[][];
}

/** A terminal's stitched rings as shapes: a ring inside another one is a courtyard. */
export function shapesOf(rings: readonly (readonly Pt[])[]): Shape[] {
  const open = rings.map(openRing).filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > 8);
  const sorted = open.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
  const shapes: Shape[] = [];
  for (const r of sorted) {
    const home = shapes.find((s) => r.every((p) => inRing(p, s.outer)) && !s.holes.some((h) => inRing(r[0], h)));
    if (home) home.holes.push(signedArea(r) > 0 ? [...r].reverse() : r);
    else shapes.push({ outer: signedArea(r) > 0 ? r : [...r].reverse(), holes: [] });
  }
  return shapes;
}

/** Every terminal's shapes, in the order of data.terminals. */
export function terminalShapes(data: AirportMapData): Shape[][] {
  const holes = terminalHoles(data);
  return terminalRings(data).map((rings, i) => shapesOf([...rings, ...holes[i]]));
}

const insideShape = (p: Pt, s: Shape) => inRing(p, s.outer) && !s.holes.some((h) => inRing(p, h));

// --- Pieces -----------------------------------------------------------------------------------------------------

/** A flat area at a height, facing up. */
function area(m: MeshBuilder, s: Shape, y: number, color: Rgb, alpha = 255) {
  const pts = [s.outer, ...s.holes].flat();
  const holes: number[] = [];
  let at = s.outer.length;
  for (const h of s.holes) {
    holes.push(at);
    at += h.length;
  }
  const base = m.vertexCount;
  for (const p of pts) m.vertex(p[0], y, p[1], UP, color, alpha);
  const tris = earcut(pts.flat(), holes.length ? holes : undefined, 2);
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [pts[tris[i]], pts[tris[i + 1]], pts[tris[i + 2]]];
    // Counterclockwise seen from above.
    const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) > 0;
    m.tri(base + tris[i], base + tris[i + (up ? 1 : 2)], base + tris[i + (up ? 2 : 1)]);
  }
}

/**
 * Side offsets for a polyline (or a ring): at each point the direction to its right-hand side, stretched at corners so
 * a ribbon's edges stay parallel to the line (capped, so sharp corners don't spike).
 */
export function miters(pts: readonly Pt[], closed: boolean, limit = 2.2): Pt[] {
  const n = pts.length;
  /** Which way the line comes to point i (−1) or goes on from it (1), past any points in the same spot. */
  const heading = (i: number, step: 1 | -1): Pt | null => {
    for (let j = i + step; j !== i && (closed || (j >= 0 && j < n)); j += step) {
      j = (j + n) % n;
      const [dx, dy] = [(pts[j][0] - pts[i][0]) * step, (pts[j][1] - pts[i][1]) * step];
      const l = Math.hypot(dx, dy);
      if (l > 1e-3) return [dx / l, dy / l];
    }
    return null;
  };
  return pts.map((_, i) => {
    const [before, after] = [heading(i, -1), heading(i, 1)];
    const [a, b] = [before ?? after ?? [0, 0], after ?? before ?? [0, 0]];
    // Right of (dx, dy) on a map with y south is (−dy, dx).
    let [mx, my] = [-(a[1] + b[1]), a[0] + b[0]];
    const l = Math.hypot(mx, my);
    if (l < 1e-3) return [-b[1], b[0]];
    [mx, my] = [mx / l, my / l];
    const k = Math.min(limit, 1 / Math.max(0.2, -mx * b[1] + my * b[0]));
    return [mx * k, my * k];
  });
}

/** A flat ribbon along a line, on the ground layer. */
function ribbon(m: MeshBuilder, pts: readonly Pt[], width: number, color: Rgb, y = 0, alpha = 255) {
  if (pts.length < 2) return;
  const off = miters(pts, false);
  const base = m.vertexCount;
  pts.forEach((p, i) => {
    m.vertex(p[0] - (off[i][0] * width) / 2, y, p[1] - (off[i][1] * width) / 2, UP, color, alpha);
    m.vertex(p[0] + (off[i][0] * width) / 2, y, p[1] + (off[i][1] * width) / 2, UP, color, alpha);
  });
  for (let i = 0; i < pts.length - 1; i++) m.quad(base + 2 * i, base + 2 * i + 1, base + 2 * i + 3, base + 2 * i + 2);
}

/** A strip beside a wall that fades out: a soft contact shadow outside it, or the shade along it inside. */
function fade(m: MeshBuilder, a: Pt, b: Pt, side: Pt, width: number, color: Rgb, alpha: number) {
  const i = m.vertex(a[0], 0, a[1], UP, color, alpha);
  m.vertex(b[0], 0, b[1], UP, color, alpha);
  m.vertex(b[0] + side[0] * width, 0, b[1] + side[1] * width, UP, color, 0);
  m.vertex(a[0] + side[0] * width, 0, a[1] + side[1] * width, UP, color, 0);
  m.quad(i, i + 1, i + 2, i + 3);
}

/** A building: walls from the ground and a roof. */
function prism(m: MeshBuilder, s: Shape, height: number, color: Rgb) {
  area(m, s, height, color);
  for (const ring of [s.outer, ...s.holes]) for (let i = 0; i < ring.length; i++) wallFace(m, ring[i], ring[(i + 1) % ring.length], 0, height, color);
}

/** One wall, facing away from the building (rings run clockwise on the map, so outside is on the left). */
function wallFace(m: MeshBuilder, a: Pt, b: Pt, y0: number, y1: number, color: Rgb) {
  m.face([a[0], y0, a[1]], [a[0], y1, a[1]], [b[0], y1, b[1]], [b[0], y0, b[1]], color);
}

/** A covered walkway raised on the way to a plane's door: a box along a line. */
function tube(m: MeshBuilder, pts: readonly Pt[], width: number, y0: number, y1: number, color: Rgb) {
  if (pts.length < 2) return;
  const off = miters(pts, false, 1.6);
  const left = pts.map((p, i): Pt => [p[0] - (off[i][0] * width) / 2, p[1] - (off[i][1] * width) / 2]);
  const right = pts.map((p, i): Pt => [p[0] + (off[i][0] * width) / 2, p[1] + (off[i][1] * width) / 2]);
  for (let i = 0; i < pts.length - 1; i++) {
    m.face([left[i][0], y1, left[i][1]], [right[i][0], y1, right[i][1]], [right[i + 1][0], y1, right[i + 1][1]], [left[i + 1][0], y1, left[i + 1][1]], color);
    wallFace(m, left[i], left[i + 1], y0, y1, color);
    wallFace(m, right[i + 1], right[i], y0, y1, color);
  }
  const n = pts.length - 1;
  wallFace(m, right[0], left[0], y0, y1, color);
  wallFace(m, left[n], right[n], y0, y1, color);
  // The leg it stands on near the plane.
  const [dx, dy] = [pts[n][0] - pts[n - 1][0], pts[n][1] - pts[n - 1][1]];
  const l = Math.hypot(dx, dy) || 1;
  const c: Pt = [pts[n][0] - (dx / l) * 3, pts[n][1] - (dy / l) * 3];
  const w = 0.7;
  prism(m, { outer: [[c[0] - w, c[1] - w], [c[0] + w, c[1] - w], [c[0] + w, c[1] + w], [c[0] - w, c[1] + w]], holes: [] }, y0, color);
}

// --- The terminals ----------------------------------------------------------------------------------------------

/** Points along a segment, at most `step` apart, ends included. */
function split(a: Pt, b: Pt, step: number): Pt[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
  return Array.from({ length: n + 1 }, (_, i): Pt => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
}

export interface TerminalMesh {
  /** Shade on the ground outside the walls, drawn under the floors. */
  skirt: MeshData;
  /** One floor per terminal (same order as the map's), so the ones on the route can be tinted. */
  floors: MeshData;
  floorRanges: { start: number; count: number }[];
  /** Shade inside along the walls, drawn on the floors only. */
  shade: MeshData;
  /** Outside walls, facing out. */
  walls: MeshData;
  /** The walls' top edges, as ribbons. */
  caps: LineData;
}

/**
 * The terminals: floors, and walls only where they face outside (where one building opens into the next, there's none,
 * so concourses read as one space with the hall they come off).
 */
export function terminalMesh(data: AirportMapData): TerminalMesh {
  const all = terminalShapes(data);
  const boxes = all.map((shapes) => {
    const pts = shapes.flatMap((s) => s.outer);
    return { x0: Math.min(...pts.map((p) => p[0])) - 4, y0: Math.min(...pts.map((p) => p[1])) - 4, x1: Math.max(...pts.map((p) => p[0])) + 4, y1: Math.max(...pts.map((p) => p[1])) + 4 };
  });
  /** In any terminal: a wall whose far side is in one is between two parts of the building. */
  const indoors = (p: Pt) => all.some((shapes, i) => p[0] >= boxes[i].x0 && p[0] <= boxes[i].x1 && p[1] >= boxes[i].y0 && p[1] <= boxes[i].y1 && shapes.some((s) => insideShape(p, s)));

  const skirt = new MeshBuilder();
  const floors = new MeshBuilder();
  const shade = new MeshBuilder();
  const walls = new MeshBuilder();
  const caps = new LineBuilder();
  const floorRanges: TerminalMesh["floorRanges"] = [];
  const SHADE: Rgb = [64, 96, 140];
  for (const shapes of all) {
    const start = floors.indices.length;
    for (const s of shapes) area(floors, s, 0, PALETTE.floor);
    floorRanges.push({ start, count: floors.indices.length - start });
    for (const s of shapes)
      for (const ring of [s.outer, ...s.holes]) {
        // Runs of outside wall along the ring.
        const outside: boolean[] = [];
        const pts: Pt[] = [];
        for (let i = 0; i < ring.length; i++) {
          const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
          const bits = split(a, b, 10);
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          // Left of the direction of travel on a clockwise ring is outside.
          const out: Pt = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
          for (let k = 0; k < bits.length - 1; k++) {
            const mid: Pt = [(bits[k][0] + bits[k + 1][0]) / 2 + out[0] * 2.5, (bits[k][1] + bits[k + 1][1]) / 2 + out[1] * 2.5];
            pts.push(bits[k]);
            outside.push(!indoors(mid));
          }
        }
        const n = pts.length;
        const first = outside.indexOf(false);
        const runs: { pts: Pt[]; closed: boolean }[] = [];
        if (first < 0) runs.push({ pts, closed: true });
        else {
          let run: Pt[] | null = null;
          for (let t = 1; t <= n; t++) {
            const i = (first + t) % n;
            if (outside[i]) (run ??= [pts[i]]).push(pts[(i + 1) % n]);
            else if (run) {
              runs.push({ pts: run, closed: false });
              run = null;
            }
          }
          if (run) runs.push({ pts: run, closed: false });
        }
        for (const run of runs) {
          // Straight stretches as one wall again.
          const line = straighten(run.pts, run.closed);
          const m = line.length;
          for (let i = 0; i < (run.closed ? m : m - 1); i++) {
            const [a, b] = [line[i], line[(i + 1) % m]];
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            const out: Pt = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
            wallFace(walls, a, b, 0, WALL_HEIGHT, PALETTE.wall);
            fade(skirt, a, b, out, 7, SHADE, 58);
            fade(shade, a, b, [-out[0], -out[1]], 8, SHADE, 44);
          }
          caps.add(line.map((p): [number, number, number] => [p[0], WALL_HEIGHT, p[1]]), run.closed);
        }
      }
  }
  return { skirt: skirt.build(), floors: floors.build(), floorRanges, shade: shade.build(), walls: walls.build(), caps: caps.build() };
}

/** Drops the points a line runs straight through. */
function straighten(pts: Pt[], closed: boolean): Pt[] {
  const n = pts.length;
  return pts.filter((p, i) => {
    if (!closed && (i === 0 || i === n - 1)) return true;
    const [a, b] = [pts[(i + n - 1) % n], pts[(i + 1) % n]];
    const cross = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
    return Math.abs(cross) > 0.02 * Math.hypot(p[0] - a[0], p[1] - a[1]) * Math.hypot(b[0] - p[0], b[1] - p[1]);
  });
}

// --- Ribbons drawn by the line shader ---------------------------------------------------------------------------

export class LineBuilder {
  private v: number[] = [];
  readonly indices: number[] = [];

  /** Adds a ribbon along a line in space; `from` is how many meters along the whole route it starts. */
  add(pts: readonly (readonly [number, number, number])[], closed = false, from = 0, caps = false) {
    if (pts.length < 2) return from;
    const flat = pts.map((p): Pt => [p[0], p[2]]);
    const off = miters(flat, closed);
    const base = this.v.length / LINE_FLOATS;
    let u = from;
    const n = pts.length;
    const count = closed ? n + 1 : n;
    for (let k = 0; k < count; k++) {
      const i = k % n;
      if (k > 0) u += Math.hypot(flat[i][0] - flat[(i + n - 1) % n][0], flat[i][1] - flat[(i + n - 1) % n][1]);
      const cap = !caps || closed ? 0 : k === 0 ? -1 : k === count - 1 ? 1 : 0;
      for (const side of [-1, 1]) this.v.push(pts[i][0], pts[i][1], pts[i][2], off[i][0] * side, off[i][1] * side, u, side, cap);
    }
    for (let k = 0; k < count - 1; k++) {
      const a = base + 2 * k;
      this.indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    return u;
  }

  build(): LineData {
    return { vertices: new Float32Array(this.v), indices: new Uint32Array(this.indices) };
  }
}

/** A polyline with its corners rounded (each cut back by up to `r` meters), so the route bends instead of kinking. */
export function rounded(pts: readonly Pt[], r = 7): Pt[] {
  if (pts.length < 3) return [...pts];
  const out: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, p, b] = [pts[i - 1], pts[i], pts[i + 1]];
    const [la, lb] = [Math.hypot(a[0] - p[0], a[1] - p[1]), Math.hypot(b[0] - p[0], b[1] - p[1])];
    const cut = Math.min(r, la / 2, lb / 2);
    if (cut < 0.3) {
      out.push(p);
      continue;
    }
    const s: Pt = [p[0] + ((a[0] - p[0]) * cut) / la, p[1] + ((a[1] - p[1]) * cut) / la];
    const e: Pt = [p[0] + ((b[0] - p[0]) * cut) / lb, p[1] + ((b[1] - p[1]) * cut) / lb];
    const steps = 6;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const [x, y] = [(1 - t) * (1 - t), 2 * t * (1 - t)];
      out.push([x * s[0] + y * p[0] + t * t * e[0], x * s[1] + y * p[1] + t * t * e[1]]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export interface RoutePart {
  mode: SegmentMode;
  start: number;
  count: number;
  /** Meters along the whole route where it starts and ends. */
  from: number;
  to: number;
}

export interface RouteMesh {
  lines: LineData;
  parts: RoutePart[];
  length: number;
  /** The route as drawn (rounded corners, rides raised), with meters along: for the walk preview and the camera. */
  path: { x: number; y: number; z: number; at: number; mode: SegmentMode }[];
}

/** How high a ride's arc rises at its middle (m, before the height scale). */
export const rideHeight = (length: number) => Math.min(60, 10 + length * 0.07);

/** The route as ribbons: walks on the floor, train and bus rides as arcs from stop to stop. */
export function routeMesh(segments: readonly { mode: SegmentMode; pts: readonly Pt[] }[]): RouteMesh {
  const b = new LineBuilder();
  const parts: RoutePart[] = [];
  const path: RouteMesh["path"] = [];
  let at = 0;
  for (const s of segments) {
    if (s.pts.length < 2) continue;
    const ride = s.mode === "train" || s.mode === "bus";
    let line: [number, number, number][] = [];
    if (ride) {
      // From stop to stop (a train may pass several), each hop its own arc.
      const hops = s.mode === "train" ? s.pts.slice(1).map((p, i) => [s.pts[i], p]) : [s.pts as Pt[]];
      for (const hop of hops) {
        const fine = resample(hop, 24);
        const len = lengthOf(hop);
        const h = rideHeight(len);
        fine.forEach((p, i) => {
          if (i === 0 && line.length) return;
          const t = i / (fine.length - 1);
          line.push([p[0], h * 4 * t * (1 - t), p[1]]);
        });
      }
    } else line = rounded(s.pts, s.mode === "landside" ? 14 : 7).map((p) => [p[0], 0, p[1]]);
    const start = b.indices.length;
    const from = at;
    at = b.add(line, false, from, true);
    parts.push({ mode: s.mode, start, count: b.indices.length - start, from, to: at });
    let u = from;
    line.forEach((p, i) => {
      if (i > 0) u += Math.hypot(p[0] - line[i - 1][0], p[2] - line[i - 1][2]);
      path.push({ x: p[0], y: p[1], z: p[2], at: u, mode: s.mode });
    });
  }
  return { lines: b.build(), parts, length: at, path };
}

export const lengthOf = (pts: readonly Pt[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);

/** The line as `n` even steps. */
export function resample(pts: readonly Pt[], n: number): Pt[] {
  const total = lengthOf(pts);
  const out: Pt[] = [pts[0]];
  let i = 1;
  let done = 0;
  for (let k = 1; k < n; k++) {
    const at = (total * k) / n;
    while (i < pts.length - 1 && done + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) < at) {
      done += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      i++;
    }
    const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) || 1;
    const t = Math.min(1, (at - done) / len);
    out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Where the route is after `at` meters, and which way it heads there (degrees clockwise from north). */
export function alongRoute(path: RouteMesh["path"], at: number): { x: number; y: number; z: number; heading: number; mode: SegmentMode } | null {
  if (!path.length) return null;
  let i = 1;
  while (i < path.length - 1 && path[i].at < at) i++;
  const [a, b] = [path[Math.max(0, i - 1)], path[Math.min(i, path.length - 1)]];
  const len = b.at - a.at;
  const t = len > 0 ? Math.min(1, Math.max(0, (at - a.at) / len)) : 0;
  // The heading a few meters either side, so it turns smoothly through corners.
  const look = (d: number) => {
    let j = 1;
    const want = Math.min(path[path.length - 1].at, Math.max(0, at + d));
    while (j < path.length - 1 && path[j].at < want) j++;
    const [p, q] = [path[j - 1] ?? path[0], path[j] ?? path[0]];
    const l = q.at - p.at;
    const k = l > 0 ? Math.min(1, Math.max(0, (want - p.at) / l)) : 0;
    return [p.x + (q.x - p.x) * k, p.z + (q.z - p.z) * k];
  };
  const [p0, p1] = [look(-6), look(18)];
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    heading: (Math.atan2(p1[0] - p0[0], -(p1[1] - p0[1])) * 180) / Math.PI,
    mode: b.mode,
  };
}

// --- The airfield -----------------------------------------------------------------------------------------------

const standOf = ([x, y, heading, length]: AirportScene["planes"][number]): Pt[] => {
  const h = (heading * Math.PI) / 180;
  const at = (ahead: number, side: number): Pt => [x + Math.sin(h) * ahead + Math.cos(h) * side, y - Math.cos(h) * ahead + Math.sin(h) * side];
  const [nose, tail, wing] = [28, -length - 10, length / 2 + 10];
  return [at(nose, -wing), at(nose, wing), at(tail, wing), at(tail, -wing)];
};

/** Everything flat around the terminals, in the order it's painted. */
export function airfieldMesh(data: AirportMapData, scene: AirportScene | null): MeshData {
  const m = new MeshBuilder();
  const flat = (f: Flat, color: Rgb) => {
    for (const s of shapesOf([unflat(f)])) area(m, s, 0, color);
  };
  for (const f of scene?.aprons ?? []) flat(f, PALETTE.apron);
  for (const plane of scene?.planes ?? []) area(m, { outer: standOf(plane), holes: [] }, 0, PALETTE.apron);
  // The file says which islands are in which water. (shapesOf would miss one that's cut off where its sea is.)
  for (const rings of scene?.water ?? []) {
    const [outer, ...holes] = rings.map((f) => openRing(unflat(f)));
    area(m, { outer, holes }, 0, PALETTE.water);
  }
  for (const f of scene?.taxiways ?? []) ribbon(m, unflat(f), 23, PALETTE.taxiway);
  for (const r of data.runways) runway(m, r as Pt[]);
  for (const f of scene?.taxiways ?? []) ribbon(m, unflat(f), 1.1, PALETTE.taxiLine);
  const roads = (scene?.roads ?? []).map((f) => ({ width: f[0], pts: unflat(f, 1) }));
  for (const r of roads) ribbon(m, r.pts, r.width + 2.4, PALETTE.roadEdge);
  for (const r of roads) ribbon(m, r.pts, r.width, PALETTE.road);
  for (const f of scene?.rail ?? []) {
    const pts = unflat(f);
    ribbon(m, pts, 4.4, PALETTE.rail);
    ribbon(m, pts, 1.8, PALETTE.road);
  }
  return m.build();
}

/** A runway: dark strip, edge lines, a dashed center line and the bars at its ends. */
function runway(m: MeshBuilder, pts: Pt[]) {
  const WIDTH = 50;
  ribbon(m, pts, WIDTH, PALETTE.runway);
  const total = lengthOf(pts);
  if (total < 400) return;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  const [dx, dy] = [(b[0] - a[0]) / Math.hypot(b[0] - a[0], b[1] - a[1]), (b[1] - a[1]) / Math.hypot(b[0] - a[0], b[1] - a[1])];
  const at = (u: number, side: number): Pt => [a[0] + dx * u - dy * side, a[1] + dy * u + dx * side];
  const straight = Math.hypot(b[0] - a[0], b[1] - a[1]) > total * 0.995;
  if (!straight) return;
  for (const side of [-WIDTH / 2 + 2.5, WIDTH / 2 - 2.5]) ribbon(m, [at(20, side), at(total - 20, side)], 1.4, PALETTE.paint);
  for (let u = 120; u < total - 120; u += 60) ribbon(m, [at(u, 0), at(u + 36, 0)], 1.8, PALETTE.paint);
  for (const end of [14, total - 14 - 36])
    for (let k = 0; k < 8; k++) {
      const side = (k < 4 ? -1 : 1) * (4 + (k % 4) * 4.6);
      ribbon(m, [at(end, side), at(end + 36, side)], 2.4, PALETTE.paint);
    }
}

/** Buildings around the terminals and the jet bridges. Tall ones are cut down so they don't hide the terminals. */
export function surroundingsMesh(scene: AirportScene): MeshData {
  const m = new MeshBuilder();
  for (const f of scene.blocks) {
    const h = f[0] <= 8 ? f[0] : 8 + (f[0] - 8) * 0.3;
    for (const s of shapesOf([unflat(f, 1)])) prism(m, s, Math.min(h, 22), PALETTE.block);
  }
  for (const f of scene.bridges) tube(m, unflat(f), 3.6, 1.9, 4.9, PALETTE.bridge);
  return m.build();
}

// --- Models -----------------------------------------------------------------------------------------------------

/** Turns a profile (radius, height or length) round an axis. `place` maps (across, along, up) to world axes. */
function lathe(m: MeshBuilder, profile: readonly (readonly [number, number])[], sides: number, color: Rgb, alpha: number, place: (a: number, along: number, b: number) => V3) {
  const base = m.vertexCount;
  const center = place(0, 0, 0);
  profile.forEach(([r, l], i) => {
    const [p, q] = [profile[Math.max(0, i - 1)], profile[Math.min(profile.length - 1, i + 1)]];
    const [dr, dl] = [q[0] - p[0], q[1] - p[1]];
    const s = Math.hypot(dr, dl) || 1;
    for (let k = 0; k < sides; k++) {
      const t = (k / sides) * Math.PI * 2;
      const at = place(Math.cos(t) * r, l, Math.sin(t) * r);
      const [nx, ny, nz] = place(Math.cos(t) * (dl / s), -dr / s, Math.sin(t) * (dl / s));
      m.vertex(...at, [nx - center[0], ny - center[1], nz - center[2]], color, alpha);
    }
  });
  // `place` may mirror the axes: wind the faces whichever way looks outward.
  const [o, across, on, up] = [center, place(1, 0, 0), place(0, 1, 0), place(0, 0, 1)].map((v) => [v[0] - center[0], v[1] - center[1], v[2] - center[2]]);
  const hand = across[0] * (on[1] * up[2] - on[2] * up[1]) - across[1] * (on[0] * up[2] - on[2] * up[0]) + across[2] * (on[0] * up[1] - on[1] * up[0]) + o[0];
  for (let i = 0; i < profile.length - 1; i++)
    for (let k = 0; k < sides; k++) {
      const [a, b] = [base + i * sides + k, base + i * sides + ((k + 1) % sides)];
      if (hand > 0) m.quad(a, a + sides, b + sides, b);
      else m.quad(a, b, b + sides, a + sides);
    }
}

/** A thin slab (a wing or a tail fin): a flat outline and how thick it is, as a closed solid. */
function slab(m: MeshBuilder, outline: readonly V3[], thick: V3, color: Rgb, alpha = 255) {
  const top = outline.map((p): V3 => [p[0] + thick[0] / 2, p[1] + thick[1] / 2, p[2] + thick[2] / 2]);
  const bottom = outline.map((p): V3 => [p[0] - thick[0] / 2, p[1] - thick[1] / 2, p[2] - thick[2] / 2]);
  const facing = normal(top[0], top[1], top[2]);
  const same = facing[0] * thick[0] + facing[1] * thick[1] + facing[2] * thick[2] > 0;
  const [t, b] = same ? [top, bottom] : [[...top].reverse(), [...bottom].reverse()];
  m.face(t[0], t[1], t[2], t[3], color, alpha);
  m.face(b[3], b[2], b[1], b[0], color, alpha);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    m.face(t[i], b[i], b[j], t[j], color, alpha);
  }
}

/** Vertices with this alpha take the instance's color (a plane's tail). */
const TINTED = 0;

/**
 * An airliner one unit long, nose at the origin and pointing north (−z), standing on the ground: scaled by the plane's
 * length. The fin takes each plane's own color.
 */
export function planeMesh(): MeshData {
  const m = new MeshBuilder();
  const R = 0.053;
  const CY = 0.098;
  const body: [number, number][] = [
    [0.004, 0],
    [0.022, 0.012],
    [0.038, 0.035],
    [0.049, 0.07],
    [R, 0.12],
    [R, 0.64],
    [0.047, 0.75],
    [0.034, 0.86],
    [0.018, 0.95],
    [0.006, 0.995],
  ];
  // The tail end rises, as on real jets.
  lathe(m, body, 14, PALETTE.plane, 255, (a, l, b) => [a, CY + b + (l > 0.64 ? (l - 0.64) * 0.09 : 0), l]);
  for (const s of [-1, 1]) {
    // Wings, swept back and slightly raised at the tips.
    slab(m, [[s * 0.03, 0.078, 0.36], [s * 0.47, 0.118, 0.6], [s * 0.47, 0.118, 0.645], [s * 0.03, 0.078, 0.56]], [0, 0.012, 0], PALETTE.wing);
    slab(m, [[s * 0.468, 0.118, 0.61], [s * 0.478, 0.158, 0.645], [s * 0.478, 0.158, 0.665], [s * 0.468, 0.118, 0.645]], [0.006, 0, 0], PALETTE.wing, TINTED);
    slab(m, [[s * 0.015, 0.125, 0.86], [s * 0.165, 0.137, 0.945], [s * 0.165, 0.137, 0.985], [s * 0.015, 0.125, 0.945]], [0, 0.01, 0], PALETTE.wing);
    // Engines under the wings.
    lathe(m, [[0.012, 0.372], [0.026, 0.375], [0.029, 0.4], [0.026, 0.45], [0.016, 0.475], [0.001, 0.476]], 10, PALETTE.engine, 255, (a, l, b) => [s * 0.16 + a, 0.05 + b, l]);
    // Wheels.
    slab(m, [[s * 0.035, 0, 0.5], [s * 0.035, 0.05, 0.5], [s * 0.035, 0.05, 0.525], [s * 0.035, 0, 0.525]], [0.014, 0, 0], PALETTE.glass);
  }
  slab(m, [[0, 0, 0.135], [0, 0.05, 0.135], [0, 0.05, 0.155], [0, 0, 0.155]], [0.012, 0, 0], PALETTE.glass);
  // Fin.
  slab(m, [[0, 0.145, 0.8], [0, 0.295, 0.945], [0, 0.295, 0.995], [0, 0.135, 0.96]], [0.012, 0, 0], PALETTE.wing, TINTED);
  // Cockpit windows.
  const w = (x: number, z: number, y: number): V3 => [x, y, z];
  for (const s of [-1, 1]) {
    const q: V3[] = [w(0.001 * s, 0.0325, 0.1335), w(0.001 * s, 0.049, 0.144), w(0.03 * s, 0.054, 0.1335), w(0.027 * s, 0.038, 0.1255)];
    m.face(...((s > 0 ? [q[0], q[1], q[2], q[3]] : [q[3], q[2], q[1], q[0]]) as [V3, V3, V3, V3]), PALETTE.glass);
  }
  return m.build();
}

/** Colors for the planes' fins: neutral blues and greys, no airline's. */
export const FIN_COLORS: readonly Rgb[] = [rgb("#0a4d94"), rgb("#33567f"), rgb("#7f9bb8"), rgb("#1c7f9c"), rgb("#52657c"), rgb("#94a6ba")];

/** Where each parked plane stands: x, z, cos and sin of its heading, fin color (0–1) and length. */
export function planeInstances(scene: AirportScene): Float32Array {
  const out = new Float32Array(scene.planes.length * 8);
  scene.planes.forEach(([x, y, heading, length], i) => {
    const h = (heading * Math.PI) / 180;
    const c = FIN_COLORS[Math.abs(Math.round(x * 7 + y * 13)) % FIN_COLORS.length];
    out.set([x, y, Math.cos(h), Math.sin(h), c[0] / 255, c[1] / 255, c[2] / 255, length], i * 8);
  });
  return out;
}

/** You: a standing figure one unit tall. */
export function personMesh(body: Rgb = rgb("#00175a"), head: Rgb = rgb("#ffffff")): MeshData {
  const m = new MeshBuilder();
  const upright = (cy: number) => (a: number, l: number, b: number): V3 => [a, cy + l, -b];
  lathe(m, [[0.001, 0], [0.13, 0.004], [0.145, 0.03], [0.16, 0.3], [0.2, 0.52], [0.195, 0.6], [0.13, 0.67], [0.001, 0.69]], 20, body, 255, upright(0));
  const ball: [number, number][] = Array.from({ length: 9 }, (_, i) => {
    const t = (i / 8) * Math.PI;
    return [Math.max(0.001, Math.sin(t) * 0.135), 0.135 - Math.cos(t) * 0.135];
  });
  lathe(m, ball, 20, head, 255, upright(0.725));
  return m.build();
}

/** A train car one unit long, centered, along the z axis. */
export function trainMesh(body: Rgb = rgb("#ffffff"), stripe: Rgb = rgb("#006fcf")): MeshData {
  const m = new MeshBuilder();
  const box = (x: number, y0: number, y1: number, z: number, color: Rgb) => {
    const ring: Pt[] = [[-x, -z], [x, -z], [x, z], [-x, z]];
    for (let i = 0; i < 4; i++) wallFace(m, ring[i], ring[(i + 1) % 4], y0, y1, color);
    return ring;
  };
  box(0.13, 0.02, 0.1, 0.5, stripe);
  box(0.13, 0.1, 0.16, 0.5, body);
  box(0.131, 0.16, 0.24, 0.5, PALETTE.glass);
  const roof = box(0.13, 0.24, 0.29, 0.5, body);
  m.face([roof[0][0], 0.29, roof[0][1]], [roof[3][0], 0.29, roof[3][1]], [roof[2][0], 0.29, roof[2][1]], [roof[1][0], 0.29, roof[1][1]], body);
  return m.build();
}

/** A light column: a cylinder one unit across and tall, fading out toward its top. */
export function beaconMesh(color: Rgb = rgb("#006fcf")): MeshData {
  const m = new MeshBuilder();
  const sides = 24;
  for (let k = 0; k <= sides; k++) {
    const t = (k / sides) * Math.PI * 2;
    const [x, z] = [Math.cos(t) / 2, Math.sin(t) / 2];
    m.vertex(x, 0, z, [Math.cos(t), 0, Math.sin(t)], color, 150);
    m.vertex(x * 0.8, 1, z * 0.8, [Math.cos(t), 0, Math.sin(t)], color, 0);
  }
  for (let k = 0; k < sides; k++) m.quad(2 * k, 2 * k + 1, 2 * k + 3, 2 * k + 2);
  return m.build();
}
