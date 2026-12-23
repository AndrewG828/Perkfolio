import type { AirportMapData } from "../src/shared/lib/airport-map";
import type { AirportScene, Flat } from "../src/shared/lib/airport-scene";
import { projector, simplify, simplifyRing, type OsmElement } from "../src/shared/lib/osm-airport";
import { terminalHoles, terminalRings } from "../src/shared/lib/walkable";

type Pt = [number, number];
type Rect = [number, number, number, number];

const AIRFIELD = 900;
const NEIGHBORS = 380;
const MAX_BLOCKS = 240;
export const WATER_REACH = 10_000;
const MIN_WATER = 2500;
const MIN_ISLAND = 400;
const MIN_CANAL = 20;

export const inRing = ([x, y]: Pt, r: Pt[]) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const area = (r: Pt[]) => Math.abs(r.reduce((s, [x, y], i) => s + x * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * y, 0)) / 2;
const widthOf = (r: Pt[]) => (2 * area(r)) / r.reduce((s, [x, y], i) => s + Math.hypot(r[(i + 1) % r.length][0] - x, r[(i + 1) % r.length][1] - y), 0);
const flat = (pts: Pt[]): Flat => pts.flatMap(([x, y]) => [Math.round(x), Math.round(y)]);
const open = (r: Pt[]) => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r);
const closes = (l: NonNullable<OsmElement["geometry"]>) => l.length > 3 && l[0].lat === l[l.length - 1].lat && l[0].lon === l[l.length - 1].lon;

function toSegment(p: Pt, a: Pt, b: Pt): { d: number; q: Pt } {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  const q: Pt = [a[0] + t * dx, a[1] + t * dy];
  return { d: Math.hypot(p[0] - q[0], p[1] - q[1]), q };
}

function clipRing(ring: Pt[], [x0, y0, x1, y1]: Rect): Pt[] {
  let out = open(ring);
  const edges: { inside: (p: Pt) => boolean; at: (a: Pt, b: Pt) => Pt }[] = [
    { inside: (p) => p[0] >= x0, at: (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])] },
    { inside: (p) => p[0] <= x1, at: (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])] },
    { inside: (p) => p[1] >= y0, at: (a, b) => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0] },
    { inside: (p) => p[1] <= y1, at: (a, b) => [a[0] + ((b[0] - a[0]) * (y1 - a[1])) / (b[1] - a[1]), y1] },
  ];
  for (const e of edges) {
    const src = out;
    out = [];
    src.forEach((p, i) => {
      const q = src[(i + 1) % src.length];
      if (e.inside(p)) out.push(p);
      if (e.inside(p) !== e.inside(q)) out.push(e.at(p, q));
    });
  }
  return out;
}

function clipLine(pts: Pt[], [x0, y0, x1, y1]: Rect): Pt[][] {
  const runs: Pt[][] = [];
  let run: Pt[] = [];
  const near = (a: Pt, b: Pt) => Math.max(a[0], b[0]) >= x0 && Math.min(a[0], b[0]) <= x1 && Math.max(a[1], b[1]) >= y0 && Math.min(a[1], b[1]) <= y1;
  for (let i = 1; i < pts.length; i++) {
    if (near(pts[i - 1], pts[i])) {
      if (!run.length) run.push(pts[i - 1]);
      run.push(pts[i]);
    } else if (run.length) {
      runs.push(run);
      run = [];
    }
  }
  if (run.length) runs.push(run);
  return runs;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 1540483477);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const NOT_DRAWN = /swimming|fountain|fairway/;
const CANAL = /canal|stream|drain|ditch/;
const ROAD_WIDTH: Record<string, number> = { motorway: 15, trunk: 14, primary: 12, secondary: 11, tertiary: 10, unclassified: 8, service: 6 };
const RAIL = new Set(["light_rail", "monorail", "subway", "tram", "standard_gauge", "narrow_gauge", "rail"]);

function blockHeight(t: Record<string, string>): number {
  const h = Number(t.height) || Number(t["building:levels"]) * 3.4;
  if (h) return h;
  const kind = `${t.building} ${t.name ?? ""}`.toLowerCase();
  if (/park|garage/.test(kind)) return 14;
  if (/hotel|tower/.test(kind)) return 28;
  if (/hangar|cargo|warehouse|industrial/.test(kind)) return 14;
  return 8;
}

interface Plane {
  nose: Pt;
  f: Pt;
  length: number;
  span: number;
}

const SIZES = [
  { length: 62, span: 60 },
  { length: 39, span: 36 },
  { length: 30, span: 26 },
];

export function shareInside(r: Pt[], test: (p: Pt) => boolean): number {
  const [xs, ys] = [r.map((p) => p[0]), r.map((p) => p[1])];
  const [x0, y0, w, h] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  let [n, hit] = [0, 0];
  for (let i = 0; i < 24; i++)
    for (let k = 0; k < 24; k++) {
      const p: Pt = [x0 + ((i + 0.5) / 24) * w, y0 + ((k + 0.5) / 24) * h];
      if (!inRing(p, r)) continue;
      n++;
      if (test(p)) hit++;
    }
  return n ? hit / n : 0;
}

function homeOf(island: Pt[], outlines: Pt[][]): Pt[] | undefined {
  if (outlines.length < 2) return outlines[0];
  return outlines
    .filter((o) => area(o) >= area(island) && shareInside(island, (p) => inRing(p, o)) > 0.5)
    .sort((a, b) => area(a) - area(b))[0];
}

function cross(rings: Pt[][]): boolean {
  const edges = rings.flatMap((r) => r.map((a, i): [Pt, Pt] => [a, r[(i + 1) % r.length]]));
  const side = ([a, b]: [Pt, Pt], p: Pt) => Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
  return edges.some((e, i) => edges.slice(i + 1).some((f) => side(e, f[0]) * side(e, f[1]) < 0 && side(f, e[0]) * side(f, e[1]) < 0));
}

const outline = (p: Plane): [Pt, Pt][] => {
  const at = (along: number, side: number): Pt => [p.nose[0] - p.f[0] * along + p.f[1] * side, p.nose[1] - p.f[1] * along - p.f[0] * side];
  return [
    [p.nose, at(p.length, 0)],
    [at(p.length * 0.52, p.span / 2), at(p.length * 0.52, -p.span / 2)],
  ];
};
const along = ([a, b]: [Pt, Pt], n: number): Pt[] => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);

export function buildScene(code: string, elements: OsmElement[], map: AirportMapData): AirportScene {
  const proj = projector(code);
  const shapes = terminalRings(map).map((rings, i) => ({ rings: rings as Pt[][], holes: terminalHoles(map)[i] as Pt[][] }));
  const terminals = shapes.flatMap((s) => s.rings);
  const all = terminals.flat();
  const around = (m: number): Rect => [
    Math.min(...all.map((p) => p[0])) - m,
    Math.min(...all.map((p) => p[1])) - m,
    Math.max(...all.map((p) => p[0])) + m,
    Math.max(...all.map((p) => p[1])) + m,
  ];
  const airfield = around(AIRFIELD);
  const neighbors = around(NEIGHBORS);
  const waters: Rect = [-WATER_REACH, -WATER_REACH, WATER_REACH, WATER_REACH];
  const boxOf = (r: Pt[]): Rect => [Math.min(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1])), Math.max(...r.map((p) => p[0])), Math.max(...r.map((p) => p[1]))];
  const boxes = terminals.map(boxOf);
  const maybeNear = (r: Pt[], m: number) => {
    const b = boxOf(r);
    return boxes.some((t) => t[0] - m <= b[2] && t[2] + m >= b[0] && t[1] - m <= b[3] && t[3] + m >= b[1]);
  };
  const inTerminal = (p: Pt) => shapes.some((s) => s.rings.some((r) => inRing(p, r)) && !s.holes.some((h) => inRing(p, h)));
  const walls = terminals.flatMap((r) =>
    open(r).flatMap((a, i, ring) => {
      const b = ring[(i + 1) % ring.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1) return [];
      let n: Pt = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
      const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (inRing([mid[0] + n[0] * 0.5, mid[1] + n[1] * 0.5], r)) n = [-n[0], -n[1]];
      return inTerminal([mid[0] + n[0] * 3, mid[1] + n[1] * 3]) ? [] : [{ a, b, n }];
    }),
  );
  const toTerminal = (p: Pt) => walls.reduce((d, w) => Math.min(d, toSegment(p, w.a, w.b).d), Infinity);

  const lines = (e: OsmElement): Pt[] => (e.geometry ?? []).map(proj);
  const ringsIn = (e: OsmElement, role: "outer" | "inner", box: Rect): Pt[][] =>
    (e.geometry ? [{ role: "outer", geometry: e.geometry }] : (e.members ?? []))
      .filter((m) => (m.role === "inner") === (role === "inner") && m.geometry && closes(m.geometry))
      .map((m) => clipRing(m.geometry!.map(proj), box))
      .filter((r) => r.length >= 3);
  const simpler = (r: Pt[], tol: number): Pt[] => open(simplifyRing([...r, r[0]], tol));
  const drawn = (rings: Pt[][], tol: number, min: number): Pt[][] => rings.map((r) => simpler(r, tol)).filter((r) => r.length >= 3 && area(r) >= min);
  const simplerWater = (shore: Pt[], islands: Pt[][]): Pt[][] => {
    for (let tol = Math.min(6, widthOf(shore) / 3); ; tol /= 2) {
      const rings = [simpler(shore, tol), ...drawn(islands, tol, MIN_ISLAND)];
      if (tol < 1 || !cross(rings)) return rings;
    }
  };
  const waterIn = (e: OsmElement): Pt[][][] => {
    const shores = ringsIn(e, "outer", waters);
    const islands = ringsIn(e, "inner", waters).map((ring) => ({ ring, home: homeOf(ring, shores) }));
    const narrowest = CANAL.test(e.tags?.water ?? "") ? MIN_CANAL : 0;
    return (
      shores
        .filter((shore) => widthOf(shore) >= narrowest)
        .map((shore) => simplerWater(shore, islands.filter((i) => i.home === shore).map((i) => i.ring)))
        .filter(([water, ...land]) => area(water) - land.reduce((sum, r) => sum + area(r), 0) >= MIN_WATER)
    );
  };

  const scene: AirportScene = { code, aprons: [], taxiways: [], roads: [], rail: [], water: [], bridges: [], blocks: [], planes: [], attribution: "© OpenStreetMap contributors (ODbL), Overture Maps Foundation" };
  const blocks: { h: number; r: Pt[]; size: number }[] = [];
  const jetBridges: Pt[][] = [];
  for (const e of elements) {
    const t = e.tags ?? {};
    if (t.aeroway === "apron") scene.aprons.push(...drawn(ringsIn(e, "outer", airfield), 2.5, 400).map(flat));
    else if ((t.aeroway === "taxiway" || t.aeroway === "taxilane") && e.geometry)
      scene.taxiways.push(...clipLine(lines(e), airfield).map((l) => flat(simplify(l, 1.5))));
    else if (t.aeroway === "jet_bridge" && e.geometry) jetBridges.push(simplify(lines(e), 1));
    else if (t.natural === "water") {
      if (!NOT_DRAWN.test(t.water ?? "")) scene.water.push(...waterIn(e).map((rings) => rings.map(flat)));
    } else if (t.railway && RAIL.has(t.railway) && t.tunnel !== "yes" && e.geometry) scene.rail.push(...clipLine(lines(e), neighbors).map((l) => flat(simplify(l, 1.5))));
    else if (t.highway && t.tunnel !== "yes" && t.indoor !== "yes" && e.geometry) {
      const width = ROAD_WIDTH[t.highway];
      if (!width || (t.highway === "service" && (!t.name || t.service))) continue;
      const w = t.service === "link" ? 7 : width;
      scene.roads.push(...clipLine(lines(e), neighbors).map((l) => [w, ...flat(simplify(l, 1.5))]));
    } else if (t.building && t.aeroway !== "terminal") {
      for (const r of drawn(ringsIn(e, "outer", around(NEIGHBORS + 200)), 1.5, 140)) {
        if (t.building === "roof" && area(r) < 500) continue;
        if (!maybeNear(r, NEIGHBORS) || (maybeNear(r, 0) && shareInside(r, inTerminal) > 0.06)) continue;
        if (Math.min(...r.map(toTerminal)) > NEIGHBORS) continue;
        blocks.push({ h: Math.max(4, Math.min(45, Math.round(blockHeight(t)))), r, size: area(r) });
      }
    }
  }
  blocks.sort((a, b) => b.size - a.size);
  scene.blocks = blocks.slice(0, MAX_BLOCKS).map((b) => [b.h, ...flat(b.r)]);

  const bridges = jetBridges
    .map((l) => (toTerminal(l[0]) <= toTerminal(l[l.length - 1]) ? l : [...l].reverse()))
    .filter((l) => toTerminal(l[0]) < 25);
  const planes: Plane[] = [];
  const spots = map.gates
    .map((g) => {
      const p: Pt = [g.x, g.y];
      let best: { d: number; q: Pt; n: Pt } = { d: 40, q: p, n: [0, 0] };
      for (const w of walls) {
        const { d, q } = toSegment(p, w.a, w.b);
        if (d < best.d) best = { d, q, n: w.n };
      }
      return { ref: g.ref, ...best };
    })
    .filter((s) => s.d < 40)
    .sort((a, b) => a.ref.localeCompare(b.ref, "en", { numeric: true }));
  const used = new Set<Pt[]>();
  for (const s of spots) {
    const bridge = bridges
      .filter((l) => !used.has(l))
      .map((l) => ({ l, d: Math.hypot(l[0][0] - s.q[0], l[0][1] - s.q[1]) }))
      .filter((x) => x.d < 28)
      .sort((a, b) => a.d - b.d)[0]?.l;
    if (bridge) used.add(bridge);
    if (hash(`${code}${s.ref}`) > 0.8) continue;
    const f: Pt = [-s.n[0], -s.n[1]];
    const door: Pt = bridge ? bridge[bridge.length - 1] : [s.q[0] + s.n[0] * 17, s.q[1] + s.n[1] * 17];
    const gap = spots.reduce((m, o) => {
      const d = Math.hypot(o.q[0] - s.q[0], o.q[1] - s.q[1]);
      return o !== s && d > 6 && o.n[0] * s.n[0] + o.n[1] * s.n[1] > 0.5 ? Math.min(m, d) : m;
    }, 80);
    const fits = SIZES.filter((z, i) => z.span <= gap * 1.03 && (i > 0 || hash(`${s.ref}${code}`) < 0.45));
    for (const size of fits) {
      const back = size.length * 0.13;
      const nose: Pt = [door[0] + f[0] * back - f[1] * 2, door[1] + f[1] * back + f[0] * 2];
      const plane: Plane = { nose, f, ...size };
      const parts = outline(plane);
      const probes = [...along(parts[0], 8), ...along(parts[1], 8)];
      if (probes.some((p) => inTerminal(p) || toTerminal(p) < 2.5 || blocks.some((b) => inRing(p, b.r)))) continue;
      if (planes.some((o) => outline(o).some((part) => along(part, 10).some((q) => parts.some(([a, b]) => toSegment(q, a, b).d < 5))))) continue;
      planes.push(plane);
      if (!bridge) bridges.push([s.q, door]);
      break;
    }
  }
  scene.bridges = bridges.map(flat);
  scene.planes = planes.map((p) => [Math.round(p.nose[0]), Math.round(p.nose[1]), Math.round((Math.atan2(p.f[0], -p.f[1]) * 180) / Math.PI + 360) % 360, p.length]);
  return scene;
}
