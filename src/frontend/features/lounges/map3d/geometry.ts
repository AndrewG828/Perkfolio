import earcut from "earcut";
import { bounds, type AirportMapData, type Pt, type SegmentMode } from "@/shared/lib/airport-map";
import type { AirportScene, FlatXY } from "@/shared/lib/airport-scene";
import { terminalHoles, terminalRings } from "@/shared/lib/walkable";
import { deg, rad } from "./camera";

export type Rgb = readonly [number, number, number];

const NORMAL_OFFSET = 3 * Float32Array.BYTES_PER_ELEMENT;
const COLOR_OFFSET = NORMAL_OFFSET + 4;
export const VERTEX_BYTES = COLOR_OFFSET + 4;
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
  wallTop: rgb("#7f95ae"),
  block: rgb("#e4eaf1"),
  bridge: rgb("#c4d0dd"),
  plane: rgb("#fbfcfe"),
  wing: rgb("#d8e0ea"),
  engine: rgb("#a9b6c5"),
  glass: rgb("#4d6480"),
} as const;

export const WALL_HEIGHT = 7;

class MeshBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  readonly indices: number[] = [];

  get vertexCount() {
    return this.pos.length / 3;
  }

  vertex(x: number, y: number, z: number, n: V3, c: Rgb, alpha = 255): number {
    this.pos.push(x, y, z);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(c[0], c[1], c[2], alpha);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number) {
    this.indices.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number) {
    this.indices.push(a, b, c, a, c, d);
  }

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
      const at = i * VERTEX_BYTES;
      for (let k = 0; k < 3; k++) f[at / Float32Array.BYTES_PER_ELEMENT + k] = this.pos[i * 3 + k];
      for (let k = 0; k < 3; k++) i8[at + NORMAL_OFFSET + k] = Math.round(this.nor[i * 3 + k] * 127);
      for (let k = 0; k < 4; k++) u8[at + COLOR_OFFSET + k] = this.col[i * 4 + k];
    }
    return { vertices, indices: new Uint32Array(this.indices) };
  }
}

type V3 = readonly [east: number, up: number, south: number];
const UP: V3 = [0, 1, 0];

function normal(a: V3, b: V3, c: V3): V3 {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

export const unflat = (f: FlatXY, from = 0): Pt[] => {
  const out: Pt[] = [];
  for (let i = from; i + 1 < f.length; i += 2) out.push([f[i], f[i + 1]]);
  return out;
};

const distance = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const leftOf = ([dx, dy]: Pt): Pt => [dy, -dx];
const rightOf = ([dx, dy]: Pt): Pt => [-dy, dx];

const SAME_SPOT_METERS = 0.05;
const sameSpot = (a: Pt, b: Pt) => distance(a, b) <= SAME_SPOT_METERS;

function openRing(ring: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of ring) if (!out.length || !sameSpot(p, out[out.length - 1])) out.push(p);
  while (out.length > 1 && sameSpot(out[0], out[out.length - 1])) out.pop();
  return out;
}

const clockwiseArea = (r: readonly Pt[]) => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2;
const ringArea = (r: readonly Pt[]) => Math.abs(clockwiseArea(r));
const clockwise = (r: Pt[]) => (clockwiseArea(r) > 0 ? r : [...r].reverse());
const counterclockwise = (r: Pt[]) => (clockwiseArea(r) > 0 ? [...r].reverse() : r);

export function inRing(p: Pt, r: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [a, b] = [r[i], r[j]];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

interface Shape {
  outer: Pt[];
  holes: Pt[][];
}

const SMALLEST_SHAPE_SQUARE_METERS = 4;

export function shapesOf(rings: readonly (readonly Pt[])[]): Shape[] {
  const largestFirst = rings
    .map(openRing)
    .filter((r) => r.length >= 3 && ringArea(r) > SMALLEST_SHAPE_SQUARE_METERS)
    .sort((a, b) => ringArea(b) - ringArea(a));
  const shapes: Shape[] = [];
  for (const r of largestFirst) {
    const around = shapes.find((s) => r.every((p) => inRing(p, s.outer)) && !s.holes.some((h) => inRing(r[0], h)));
    if (around) around.holes.push(counterclockwise(r));
    else shapes.push({ outer: clockwise(r), holes: [] });
  }
  return shapes;
}

export function terminalShapes(data: AirportMapData): Shape[][] {
  const holes = terminalHoles(data);
  return terminalRings(data).map((rings, i) => shapesOf([...rings, ...holes[i]]));
}

const insideShape = (p: Pt, s: Shape) => inRing(p, s.outer) && !s.holes.some((h) => inRing(p, h));

function area(m: MeshBuilder, s: Shape, y: number, color: Rgb) {
  const pts = [s.outer, ...s.holes].flat();
  const holeStarts: number[] = [];
  let at = s.outer.length;
  for (const h of s.holes) {
    holeStarts.push(at);
    at += h.length;
  }
  const base = m.vertexCount;
  for (const p of pts) m.vertex(p[0], y, p[1], UP, color);
  const tris = earcut(pts.flat(), holeStarts);
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [pts[tris[i]], pts[tris[i + 1]], pts[tris[i + 2]]];
    const facesUp = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) > 0;
    m.tri(base + tris[i], base + tris[i + (facesUp ? 1 : 2)], base + tris[i + (facesUp ? 2 : 1)]);
  }
}

function miters(pts: readonly Pt[], closed: boolean, longest = 2.2): Pt[] {
  const n = pts.length;
  const direction = (i: number, step: 1 | -1): Pt | null => {
    for (let k = 1; k < n; k++) {
      const other = pts[closed ? (i + k * step + n) % n : i + k * step];
      if (!other) return null;
      const [dx, dy] = [(other[0] - pts[i][0]) * step, (other[1] - pts[i][1]) * step];
      const l = Math.hypot(dx, dy);
      if (l > 1e-3) return [dx / l, dy / l];
    }
    return null;
  };
  const nowhere: Pt = [0, 0];
  return pts.map((_, i) => {
    const [before, after] = [direction(i, -1), direction(i, 1)];
    const [a, b] = [before ?? after ?? nowhere, after ?? before ?? nowhere];
    const side = rightOf([a[0] + b[0], a[1] + b[1]]);
    const l = Math.hypot(...side);
    if (l < 1e-3) return rightOf(b);
    const [mx, my] = [side[0] / l, side[1] / l];
    const cosHalfTurn = -mx * b[1] + my * b[0];
    const length = Math.min(longest, 1 / Math.max(0.2, cosHalfTurn));
    return [mx * length, my * length];
  });
}

function ribbon(m: MeshBuilder, pts: readonly Pt[], width: number, color: Rgb) {
  if (pts.length < 2) return;
  const off = miters(pts, false);
  const base = m.vertexCount;
  pts.forEach((p, i) => {
    m.vertex(p[0] - (off[i][0] * width) / 2, 0, p[1] - (off[i][1] * width) / 2, UP, color);
    m.vertex(p[0] + (off[i][0] * width) / 2, 0, p[1] + (off[i][1] * width) / 2, UP, color);
  });
  for (let i = 0; i < pts.length - 1; i++) m.quad(base + 2 * i, base + 2 * i + 1, base + 2 * i + 3, base + 2 * i + 2);
}

function fadingStrip(m: MeshBuilder, a: Pt, b: Pt, toward: Pt, width: number, color: Rgb, alpha: number) {
  const i = m.vertex(a[0], 0, a[1], UP, color, alpha);
  m.vertex(b[0], 0, b[1], UP, color, alpha);
  m.vertex(b[0] + toward[0] * width, 0, b[1] + toward[1] * width, UP, color, 0);
  m.vertex(a[0] + toward[0] * width, 0, a[1] + toward[1] * width, UP, color, 0);
  m.quad(i, i + 1, i + 2, i + 3);
}

function prism(m: MeshBuilder, s: Shape, height: number, color: Rgb) {
  area(m, s, height, color);
  for (const ring of [s.outer, ...s.holes]) for (let i = 0; i < ring.length; i++) wallFacingLeft(m, ring[i], ring[(i + 1) % ring.length], 0, height, color);
}

function wallFacingLeft(m: MeshBuilder, a: Pt, b: Pt, bottom: number, top: number, color: Rgb) {
  m.face([a[0], bottom, a[1]], [a[0], top, a[1]], [b[0], top, b[1]], [b[0], bottom, b[1]], color);
}

function jetBridge(m: MeshBuilder, pts: readonly Pt[]) {
  if (pts.length < 2) return;
  const [width, floor, roof, color] = [3.6, 1.9, 4.9, PALETTE.bridge];
  const off = miters(pts, false, 1.6);
  const left = pts.map((p, i): Pt => [p[0] - (off[i][0] * width) / 2, p[1] - (off[i][1] * width) / 2]);
  const right = pts.map((p, i): Pt => [p[0] + (off[i][0] * width) / 2, p[1] + (off[i][1] * width) / 2]);
  for (let i = 0; i < pts.length - 1; i++) {
    m.face([left[i][0], roof, left[i][1]], [right[i][0], roof, right[i][1]], [right[i + 1][0], roof, right[i + 1][1]], [left[i + 1][0], roof, left[i + 1][1]], color);
    wallFacingLeft(m, left[i], left[i + 1], floor, roof, color);
    wallFacingLeft(m, right[i + 1], right[i], floor, roof, color);
  }
  const n = pts.length - 1;
  wallFacingLeft(m, right[0], left[0], floor, roof, color);
  wallFacingLeft(m, left[n], right[n], floor, roof, color);
  const [dx, dy] = [pts[n][0] - pts[n - 1][0], pts[n][1] - pts[n - 1][1]];
  const l = Math.hypot(dx, dy) || 1;
  const leg: Pt = [pts[n][0] - (dx / l) * 3, pts[n][1] - (dy / l) * 3];
  const half = 0.7;
  prism(m, { outer: [[leg[0] - half, leg[1] - half], [leg[0] + half, leg[1] - half], [leg[0] + half, leg[1] + half], [leg[0] - half, leg[1] + half]], holes: [] }, floor, color);
}

function split(a: Pt, b: Pt, longest: number): Pt[] {
  const n = Math.max(1, Math.ceil(distance(a, b) / longest));
  return Array.from({ length: n + 1 }, (_, i): Pt => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
}

interface IndexRange {
  start: number;
  count: number;
}

interface TerminalMesh {
  shadeOutside: MeshData;
  floors: MeshData;
  floorRanges: IndexRange[];
  shadeInside: MeshData;
  walls: MeshData;
  wallTops: LineData;
}

export function terminalMesh(data: AirportMapData): TerminalMesh {
  const all = terminalShapes(data);
  const boxes = all.map((shapes) => bounds(shapes.flatMap((s) => s.outer)));
  const indoors = (p: Pt) =>
    all.some((shapes, i) => {
      const box = boxes[i];
      return box && p[0] >= box.minX && p[0] <= box.maxX && p[1] >= box.minY && p[1] <= box.maxY && shapes.some((s) => insideShape(p, s));
    });

  const shadeOutside = new MeshBuilder();
  const floors = new MeshBuilder();
  const shadeInside = new MeshBuilder();
  const walls = new MeshBuilder();
  const wallTops = new LineBuilder();
  const floorRanges: IndexRange[] = [];
  const SHADE: Rgb = [64, 96, 140];
  for (const shapes of all) {
    const start = floors.indices.length;
    for (const s of shapes) area(floors, s, 0, PALETTE.floor);
    floorRanges.push({ start, count: floors.indices.length - start });
    for (const ring of shapes.flatMap((s) => [s.outer, ...s.holes]))
      for (const { pts, closed } of outsideWalls(ring, indoors)) {
        const line = cornersOf(pts, closed);
        const n = line.length;
        for (let i = 0; i < (closed ? n : n - 1); i++) {
          const [a, b] = [line[i], line[(i + 1) % n]];
          const out = outward(a, b);
          wallFacingLeft(walls, a, b, 0, WALL_HEIGHT, PALETTE.wall);
          fadingStrip(shadeOutside, a, b, out, 7, SHADE, 58);
          fadingStrip(shadeInside, a, b, [-out[0], -out[1]], 8, SHADE, 44);
        }
        wallTops.add(line.map((p): V3 => [p[0], WALL_HEIGHT, p[1]]), { closed });
      }
  }
  return { shadeOutside: shadeOutside.build(), floors: floors.build(), floorRanges, shadeInside: shadeInside.build(), walls: walls.build(), wallTops: wallTops.build() };
}

const outward = (a: Pt, b: Pt): Pt => {
  const len = distance(a, b) || 1;
  return leftOf([(b[0] - a[0]) / len, (b[1] - a[1]) / len]);
};

function outsideWalls(ring: readonly Pt[], indoors: (p: Pt) => boolean): { pts: Pt[]; closed: boolean }[] {
  const pts: Pt[] = [];
  const facesOutside: boolean[] = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const out = outward(a, b);
    const pieces = split(a, b, 10);
    for (let k = 0; k < pieces.length - 1; k++) {
      const beyond: Pt = [(pieces[k][0] + pieces[k + 1][0]) / 2 + out[0] * 2.5, (pieces[k][1] + pieces[k + 1][1]) / 2 + out[1] * 2.5];
      pts.push(pieces[k]);
      facesOutside.push(!indoors(beyond));
    }
  });
  const opening = facesOutside.indexOf(false);
  if (opening < 0) return [{ pts, closed: true }];
  const walls: { pts: Pt[]; closed: boolean }[] = [];
  let run: Pt[] = [];
  for (let k = 1; k <= pts.length; k++) {
    const i = (opening + k) % pts.length;
    if (facesOutside[i]) run.push(pts[i]);
    else if (run.length) {
      walls.push({ pts: [...run, pts[i]], closed: false });
      run = [];
    }
  }
  return walls;
}

function cornersOf(pts: Pt[], closed: boolean): Pt[] {
  const n = pts.length;
  return pts.filter((p, i) => {
    if (!closed && (i === 0 || i === n - 1)) return true;
    const [a, b] = [pts[(i + n - 1) % n], pts[(i + 1) % n]];
    const cross = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
    return Math.abs(cross) > 0.02 * distance(a, p) * distance(p, b);
  });
}

class LineBuilder {
  private v: number[] = [];
  readonly indices: number[] = [];

  add(pts: readonly V3[], { closed = false, fromMeters = 0, roundEnds = false } = {}): number {
    if (pts.length < 2) return fromMeters;
    const onMap = pts.map((p): Pt => [p[0], p[2]]);
    const off = miters(onMap, closed);
    const base = this.v.length / LINE_FLOATS;
    let meters = fromMeters;
    const n = pts.length;
    const count = closed ? n + 1 : n;
    for (let k = 0; k < count; k++) {
      const i = k % n;
      if (k > 0) meters += distance(onMap[(i + n - 1) % n], onMap[i]);
      const cap = !roundEnds || closed ? 0 : k === 0 ? -1 : k === count - 1 ? 1 : 0;
      for (const side of [-1, 1]) this.v.push(...pts[i], off[i][0] * side, off[i][1] * side, meters, side, cap);
    }
    for (let k = 0; k < count - 1; k++) {
      const a = base + 2 * k;
      this.indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    return meters;
  }

  build(): LineData {
    return { vertices: new Float32Array(this.v), indices: new Uint32Array(this.indices) };
  }
}

function roundCorners(pts: readonly Pt[], cutBack: number): Pt[] {
  if (pts.length < 3) return [...pts];
  const out: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, p, b] = [pts[i - 1], pts[i], pts[i + 1]];
    const [la, lb] = [distance(p, a), distance(p, b)];
    const cut = Math.min(cutBack, la / 2, lb / 2);
    if (cut < 0.3) {
      out.push(p);
      continue;
    }
    const s: Pt = [p[0] + ((a[0] - p[0]) * cut) / la, p[1] + ((a[1] - p[1]) * cut) / la];
    const e: Pt = [p[0] + ((b[0] - p[0]) * cut) / lb, p[1] + ((b[1] - p[1]) * cut) / lb];
    const steps = 6;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const [ofStart, ofCorner, ofEnd] = [(1 - t) * (1 - t), 2 * t * (1 - t), t * t];
      out.push([ofStart * s[0] + ofCorner * p[0] + ofEnd * e[0], ofStart * s[1] + ofCorner * p[1] + ofEnd * e[1]]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

interface RoutePart extends IndexRange {
  mode: SegmentMode;
  from: number;
  to: number;
}

export interface RouteMesh {
  lines: LineData;
  parts: RoutePart[];
  length: number;
  path: { x: number; y: number; z: number; meters: number; mode: SegmentMode }[];
}

function rideArcs(hops: readonly (readonly Pt[])[]): V3[] {
  const line: V3[] = [];
  for (const hop of hops) {
    const height = Math.min(60, 10 + lengthOf(hop) * 0.07);
    const pts = resample(hop, 24);
    pts.forEach((p, i) => {
      if (i === 0 && line.length) return;
      const t = i / (pts.length - 1);
      line.push([p[0], height * 4 * t * (1 - t), p[1]]);
    });
  }
  return line;
}

function lineInSpace(mode: SegmentMode, pts: readonly Pt[]): V3[] {
  if (mode === "train") return rideArcs(pts.slice(1).map((stop, i) => [pts[i], stop]));
  if (mode === "bus") return rideArcs([pts]);
  return roundCorners(pts, mode === "landside" ? 14 : 7).map((p) => [p[0], 0, p[1]]);
}

export function routeMesh(segments: readonly { mode: SegmentMode; pts: readonly Pt[] }[]): RouteMesh {
  const lines = new LineBuilder();
  const parts: RoutePart[] = [];
  const path: RouteMesh["path"] = [];
  let length = 0;
  for (const { mode, pts } of segments) {
    if (pts.length < 2) continue;
    const line = lineInSpace(mode, pts);
    const start = lines.indices.length;
    const from = length;
    length = lines.add(line, { fromMeters: from, roundEnds: true });
    parts.push({ mode, start, count: lines.indices.length - start, from, to: length });
    let meters = from;
    line.forEach(([x, y, z], i) => {
      if (i > 0) meters += Math.hypot(x - line[i - 1][0], z - line[i - 1][2]);
      path.push({ x, y, z, meters, mode });
    });
  }
  return { lines: lines.build(), parts, length, path };
}

export const lengthOf = (pts: readonly Pt[]) => pts.slice(1).reduce((s, p, i) => s + distance(pts[i], p), 0);

function resample(pts: readonly Pt[], steps: number): Pt[] {
  const total = lengthOf(pts);
  const out: Pt[] = [pts[0]];
  let i = 1;
  let done = 0;
  for (let k = 1; k < steps; k++) {
    const at = (total * k) / steps;
    while (i < pts.length - 1 && done + distance(pts[i - 1], pts[i]) < at) {
      done += distance(pts[i - 1], pts[i]);
      i++;
    }
    const len = distance(pts[i - 1], pts[i]) || 1;
    const t = Math.min(1, (at - done) / len);
    out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function pointOn(path: RouteMesh["path"], meters: number) {
  const last = path.length - 1;
  let i = Math.min(1, last);
  while (i < last && path[i].meters < meters) i++;
  const [a, b] = [path[Math.max(0, i - 1)], path[i]];
  const len = b.meters - a.meters;
  const t = len > 0 ? Math.min(1, Math.max(0, (meters - a.meters) / len)) : 0;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, mode: b.mode };
}

export function alongRoute(path: RouteMesh["path"], meters: number): { x: number; y: number; z: number; heading: number; mode: SegmentMode } | null {
  if (!path.length) return null;
  const { x, y, z, mode } = pointOn(path, meters);
  const [behind, ahead] = [pointOn(path, meters - 6), pointOn(path, meters + 18)];
  return { x, y, z, heading: deg(Math.atan2(ahead.x - behind.x, -(ahead.z - behind.z))), mode };
}

const standOf = ([noseX, noseY, heading, length]: AirportScene["planes"][number]): Pt[] => {
  const h = rad(heading);
  const at = (ahead: number, side: number): Pt => [noseX + Math.sin(h) * ahead + Math.cos(h) * side, noseY - Math.cos(h) * ahead + Math.sin(h) * side];
  const [front, back, halfWidth] = [28, -length - 10, length / 2 + 10];
  return [at(front, -halfWidth), at(front, halfWidth), at(back, halfWidth), at(back, -halfWidth)];
};

export function airfieldMesh(data: AirportMapData, scene: AirportScene | null): MeshData {
  const m = new MeshBuilder();
  for (const f of scene?.aprons ?? []) for (const s of shapesOf([unflat(f)])) area(m, s, 0, PALETTE.apron);
  for (const plane of scene?.planes ?? []) area(m, { outer: standOf(plane), holes: [] }, 0, PALETTE.apron);
  for (const rings of scene?.water ?? []) {
    const [shore, ...islands] = rings.map((f) => openRing(unflat(f)));
    area(m, { outer: shore, holes: islands }, 0, PALETTE.water);
  }
  for (const f of scene?.taxiways ?? []) ribbon(m, unflat(f), 23, PALETTE.taxiway);
  for (const r of data.runways) runway(m, r);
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

function runway(m: MeshBuilder, pts: readonly Pt[]) {
  const WIDTH = 50;
  ribbon(m, pts, WIDTH, PALETTE.runway);
  const length = lengthOf(pts);
  if (length < 400) return;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  const endToEnd = distance(a, b);
  const straight = endToEnd > length * 0.995;
  if (!straight) return;
  const [dx, dy] = [(b[0] - a[0]) / endToEnd, (b[1] - a[1]) / endToEnd];
  const at = (along: number, side: number): Pt => [a[0] + dx * along - dy * side, a[1] + dy * along + dx * side];
  const stripe = (from: number, to: number, side: number, width: number) => ribbon(m, [at(from, side), at(to, side)], width, PALETTE.paint);
  const edge = WIDTH / 2 - 2.5;
  for (const side of [-edge, edge]) stripe(20, length - 20, side, 1.4);
  for (let from = 120; from < length - 120; from += 60) stripe(from, from + 36, 0, 1.8);
  const barsAcross = [-1, 1].flatMap((s) => [0, 1, 2, 3].map((k) => s * (4 + k * 4.6)));
  for (const from of [14, length - 14 - 36]) for (const side of barsAcross) stripe(from, from + 36, side, 2.4);
}

const heightToSeePast = (height: number) => Math.min(22, height <= 8 ? height : 8 + (height - 8) * 0.3);

export function surroundingsMesh(scene: AirportScene): MeshData {
  const m = new MeshBuilder();
  for (const f of scene.blocks) for (const s of shapesOf([unflat(f, 1)])) prism(m, s, heightToSeePast(f[0]), PALETTE.block);
  for (const f of scene.bridges) jetBridge(m, unflat(f));
  return m.build();
}

type Profile = readonly (readonly [radius: number, along: number])[];

function lathe(m: MeshBuilder, profile: Profile, sides: number, color: Rgb, place: (x: number, along: number, y: number) => V3) {
  const base = m.vertexCount;
  const center = place(0, 0, 0);
  profile.forEach(([radius, along], i) => {
    const [p, q] = [profile[Math.max(0, i - 1)], profile[Math.min(profile.length - 1, i + 1)]];
    const [dr, dl] = [q[0] - p[0], q[1] - p[1]];
    const s = Math.hypot(dr, dl) || 1;
    for (let k = 0; k < sides; k++) {
      const t = (k / sides) * Math.PI * 2;
      const at = place(Math.cos(t) * radius, along, Math.sin(t) * radius);
      const [nx, ny, nz] = place(Math.cos(t) * (dl / s), -dr / s, Math.sin(t) * (dl / s));
      m.vertex(...at, [nx - center[0], ny - center[1], nz - center[2]], color);
    }
  });
  for (let i = 0; i < profile.length - 1; i++)
    for (let k = 0; k < sides; k++) {
      const [a, b] = [base + i * sides + k, base + i * sides + ((k + 1) % sides)];
      m.quad(a, b, b + sides, a + sides);
    }
}

function slab(m: MeshBuilder, outline: readonly V3[], thick: V3, color: Rgb, alpha = 255) {
  const top = outline.map((p): V3 => [p[0] + thick[0] / 2, p[1] + thick[1] / 2, p[2] + thick[2] / 2]);
  const bottom = outline.map((p): V3 => [p[0] - thick[0] / 2, p[1] - thick[1] / 2, p[2] - thick[2] / 2]);
  const facing = normal(top[0], top[1], top[2]);
  const topFacesOut = facing[0] * thick[0] + facing[1] * thick[1] + facing[2] * thick[2] > 0;
  const [t, b] = topFacesOut ? [top, bottom] : [[...top].reverse(), [...bottom].reverse()];
  m.face(t[0], t[1], t[2], t[3], color, alpha);
  m.face(b[3], b[2], b[1], b[0], color, alpha);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    m.face(t[i], b[i], b[j], t[j], color, alpha);
  }
}

const FIN_COLOR_ALPHA = 0;

export function planeMesh(): MeshData {
  const m = new MeshBuilder();
  const [radius, axisHeight, tailStart] = [0.053, 0.098, 0.64];
  const fuselage: Profile = [
    [0.004, 0],
    [0.022, 0.012],
    [0.038, 0.035],
    [0.049, 0.07],
    [radius, 0.12],
    [radius, tailStart],
    [0.047, 0.75],
    [0.034, 0.86],
    [0.018, 0.95],
    [0.006, 0.995],
  ];
  const tailRise = (along: number) => Math.max(0, along - tailStart) * 0.09;
  lathe(m, fuselage, 14, PALETTE.plane, (x, along, y) => [x, axisHeight + y + tailRise(along), along]);
  for (const s of [-1, 1]) {
    const wing: V3[] = [[s * 0.03, 0.078, 0.36], [s * 0.47, 0.118, 0.6], [s * 0.47, 0.118, 0.645], [s * 0.03, 0.078, 0.56]];
    const winglet: V3[] = [[s * 0.468, 0.118, 0.61], [s * 0.478, 0.158, 0.645], [s * 0.478, 0.158, 0.665], [s * 0.468, 0.118, 0.645]];
    const tailplane: V3[] = [[s * 0.015, 0.125, 0.86], [s * 0.165, 0.137, 0.945], [s * 0.165, 0.137, 0.985], [s * 0.015, 0.125, 0.945]];
    const engine: Profile = [[0.012, 0.372], [0.026, 0.375], [0.029, 0.4], [0.026, 0.45], [0.016, 0.475], [0.001, 0.476]];
    const wheels: V3[] = [[s * 0.035, 0, 0.5], [s * 0.035, 0.05, 0.5], [s * 0.035, 0.05, 0.525], [s * 0.035, 0, 0.525]];
    slab(m, wing, [0, 0.012, 0], PALETTE.wing);
    slab(m, winglet, [0.006, 0, 0], PALETTE.wing, FIN_COLOR_ALPHA);
    slab(m, tailplane, [0, 0.01, 0], PALETTE.wing);
    lathe(m, engine, 10, PALETTE.engine, (x, along, y) => [s * 0.16 + x, 0.05 + y, along]);
    slab(m, wheels, [0.014, 0, 0], PALETTE.glass);
  }
  const noseWheel: V3[] = [[0, 0, 0.135], [0, 0.05, 0.135], [0, 0.05, 0.155], [0, 0, 0.155]];
  const fin: V3[] = [[0, 0.145, 0.8], [0, 0.295, 0.945], [0, 0.295, 0.995], [0, 0.135, 0.96]];
  slab(m, noseWheel, [0.012, 0, 0], PALETTE.glass);
  slab(m, fin, [0.012, 0, 0], PALETTE.wing, FIN_COLOR_ALPHA);
  for (const s of [-1, 1]) {
    const [a, b, c, d]: V3[] = [[s * 0.001, 0.1335, 0.0325], [s * 0.001, 0.144, 0.049], [s * 0.03, 0.1335, 0.054], [s * 0.027, 0.1255, 0.038]];
    if (s > 0) m.face(a, b, c, d, PALETTE.glass);
    else m.face(d, c, b, a, PALETTE.glass);
  }
  return m.build();
}

const FIN_COLORS: readonly Rgb[] = [rgb("#0a4d94"), rgb("#33567f"), rgb("#7f9bb8"), rgb("#1c7f9c"), rgb("#52657c"), rgb("#94a6ba")];

export function planeInstances(scene: AirportScene): Float32Array {
  const out = new Float32Array(scene.planes.length * 8);
  scene.planes.forEach(([x, y, heading, length], i) => {
    const h = rad(heading);
    const fin = FIN_COLORS[Math.abs(Math.round(x * 7 + y * 13)) % FIN_COLORS.length];
    out.set([x, y, Math.cos(h), Math.sin(h), fin[0] / 255, fin[1] / 255, fin[2] / 255, length], i * 8);
  });
  return out;
}

const WHITE = rgb("#ffffff");

export function personMesh(color: Rgb): MeshData {
  const m = new MeshBuilder();
  const standingAt = (bottom: number) => (x: number, along: number, y: number): V3 => [x, bottom + along, -y];
  const body: Profile = [[0.001, 0], [0.13, 0.004], [0.145, 0.03], [0.16, 0.3], [0.2, 0.52], [0.195, 0.6], [0.13, 0.67], [0.001, 0.69]];
  const head: Profile = Array.from({ length: 9 }, (_, i) => {
    const t = (i / 8) * Math.PI;
    return [Math.max(0.001, Math.sin(t) * 0.135), 0.135 - Math.cos(t) * 0.135];
  });
  lathe(m, body, 20, color, standingAt(0));
  lathe(m, head, 20, WHITE, standingAt(0.725));
  return m.build();
}

export function trainMesh(): MeshData {
  const m = new MeshBuilder();
  const band = (halfWidth: number, bottom: number, top: number, color: Rgb) => {
    const ring: Pt[] = [[-halfWidth, -0.5], [halfWidth, -0.5], [halfWidth, 0.5], [-halfWidth, 0.5]];
    for (let i = 0; i < 4; i++) wallFacingLeft(m, ring[i], ring[(i + 1) % 4], bottom, top, color);
  };
  band(0.13, 0.02, 0.1, rgb("#006fcf"));
  band(0.13, 0.1, 0.16, WHITE);
  band(0.131, 0.16, 0.24, PALETTE.glass);
  band(0.13, 0.24, 0.29, WHITE);
  m.face([-0.13, 0.29, -0.5], [-0.13, 0.29, 0.5], [0.13, 0.29, 0.5], [0.13, 0.29, -0.5], WHITE);
  return m.build();
}

export function beaconMesh(color: Rgb): MeshData {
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
