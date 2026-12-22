import { airportGeo } from "@/shared/data/airport-geo";
import type { AirportMapData } from "./airport-map";
import { gateRef } from "./gate-refs";

/**
 * Turns OpenStreetMap (Overpass) data for an airport into the compact map in AirportMapData: terminal outlines,
 * runways and gates (with the terminal each gate is in), projected to meters. Used by scripts/build-airport-maps.ts
 * to pre-build public/airport-maps/*.json, and by the browser as a fallback when a pre-built file is missing.
 * Map data © OpenStreetMap contributors, ODbL.
 */

type LatLon = { lat: number; lon: number };
export interface OsmElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: LatLon[];
  members?: { type: string; role: string; geometry?: LatLon[] }[];
}

/** Overpass QL for an airport's terminals, gates and runways (a box around the airport's reference point). */
export function overpassQuery(code: string): string {
  const g = airportGeo[code];
  const dLat = (g.span ?? 0.02) * 1.6;
  const dLon = dLat * 1.9;
  const b = [g.lat - dLat, g.lon - dLon, g.lat + dLat, g.lon + dLon].map((n) => n.toFixed(4)).join(",");
  return `[out:json][timeout:170];(way["aeroway"="terminal"](${b});relation["aeroway"="terminal"](${b});way["building"="terminal"](${b});node["aeroway"="gate"](${b});way["aeroway"="runway"](${b}););out geom;`;
}

/** Projects positions to meters from the airport's reference point: x east, y south. */
export function projector(code: string): (p: LatLon) => [number, number] {
  const g = airportGeo[code];
  const k = Math.cos((g.lat * Math.PI) / 180);
  return (p) => [Math.round((p.lon - g.lon) * 111_320 * k), Math.round(-(p.lat - g.lat) * 110_540)];
}

/** Douglas–Peucker in meters. */
export function simplify(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let maxD = 0;
  let idx = 0;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + b[0] * a[1] - b[1] * a[0]) / len;
    if (d > maxD) [maxD, idx] = [d, i];
  }
  if (maxD <= tol) return [a, b];
  return [...simplify(pts.slice(0, idx + 1), tol).slice(0, -1), ...simplify(pts.slice(idx), tol)];
}

/** Simplifies a closed ring by splitting it at the point farthest from the start (DP needs distinct ends). */
export function simplifyRing(pts: [number, number][], tol: number): [number, number][] {
  const closed = pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1];
  if (!closed) return simplify(pts, tol);
  let far = 1;
  for (let i = 1; i < pts.length - 1; i++)
    if (Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]) > Math.hypot(pts[far][0] - pts[0][0], pts[far][1] - pts[0][1])) far = i;
  return [...simplify(pts.slice(0, far + 1), tol).slice(0, -1), ...simplify(pts.slice(far), tol)];
}

function inside([x, y]: [number, number], ring: [number, number][]) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/**
 * Gates OpenStreetMap labels otherwise than the signs do, by airport: what passengers call a gate with this ref in this
 * terminal, or null for one that isn't theirs.
 */
export const GATE_LABELS: Record<string, (ref: string, terminal: string | null) => string | null> = {
  // Some are tagged with their stand's number, the terminal's digit in front: Terminal 4's gate 10 is 410, and Terminal
  // 2's A23 is 223 and its B36 is 236.
  LHR: (ref, terminal) => {
    const m = /^([24])(\d\d)[LR]?$/.exec(ref);
    if (!m || !terminal?.startsWith(`Terminal ${m[1]}`)) return ref;
    const n = Number(m[2]);
    if (m[1] === "4") return n >= 1 && n <= 25 ? String(n) : ref;
    return `${n <= 26 ? "A" : "B"}${n}`;
  },
  // CA1 to CE5 are cargo stands.
  IAH: (ref) => (/^C[A-E]\d$/.test(ref) ? null : ref),
};

/** Each gate with its terminal and the label on its signs, without the ones that aren't for passengers. */
export function labelGates(code: string, gates: AirportMapData["gates"], terminals: AirportMapData["terminals"]): AirportMapData["gates"] {
  return gates.flatMap((g) => {
    const t = g.t ?? terminalOf([g.x, g.y], terminals);
    const plain = gateRef(g.ref);
    const ref = plain && GATE_LABELS[code] ? GATE_LABELS[code](plain, t) : plain;
    return ref ? [{ ...g, ref, t }] : [];
  });
}

const areaOf = (r: [number, number][]) => Math.abs(r.reduce((s, [x, y], i) => s + x * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * y, 0)) / 2;

/** Courtyards at least this big (m²) are cut out of a terminal; smaller ones are light wells you'd walk around anyway. */
const COURTYARD = 500;

/** A building's outline (its outer rings), in the map's meters. */
export function outline(code: string, e: OsmElement): [number, number][][] {
  const proj = projector(code);
  const lines = e.geometry ? [e.geometry] : (e.members ?? []).filter((m) => m.role !== "inner" && m.geometry).map((m) => m.geometry!);
  return lines.map((l) => simplifyRing(l.map(proj), 1.5)).filter((r) => r.length >= 3);
}

/** The courtyards in a building, in the map's meters. */
export function courtyards(code: string, e: OsmElement): [number, number][][] {
  const proj = projector(code);
  return (e.members ?? [])
    .filter((m) => m.role === "inner" && m.geometry)
    .map((m) => simplifyRing(m.geometry!.map(proj), 1.5))
    .filter((r) => r.length >= 3 && areaOf(r) >= COURTYARD);
}

/** The named terminal a gate is in, or nearest to (within 120 m). */
export function terminalOf([x, y]: [number, number], terminals: AirportMapData["terminals"]): string | null {
  const named = terminals.filter((t) => t.name);
  const hit = named.find((t) => t.rings.some((r) => inside([x, y], r)));
  if (hit) return hit.name;
  let best: { d: number; name: string | null } = { d: 120, name: null };
  for (const t of named)
    for (const r of t.rings)
      r.forEach((a, i) => {
        const b = r[(i + 1) % r.length];
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const k = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        const d = Math.hypot(a[0] + k * dx - x, a[1] + k * dy - y);
        if (d < best.d) best = { d, name: t.name };
      });
  return best.name;
}

/** A terminal's name in the letters our own data uses: Haneda's and Narita's are in Japanese. */
const terminalName = (name: string | null) => {
  const jp = /第\s*([0-9０-９])\s*(?:旅客)?\s*ターミナル/.exec(name ?? "");
  return jp ? `Terminal ${jp[1].normalize("NFKC")}` : name;
};

export function build(code: string, raw: { elements: OsmElement[] }): AirportMapData {
  const g = airportGeo[code];
  const proj = projector(code);
  const seen = new Set<string>();
  const terminals: AirportMapData["terminals"] = [];
  const runways: AirportMapData["runways"] = [];
  const gates: AirportMapData["gates"] = [];

  for (const e of raw.elements) {
    const key = `${e.type}${e.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const t = e.tags ?? {};
    if (t.aeroway === "runway" && e.geometry) {
      runways.push(e.geometry.map(proj));
    } else if ((t.aeroway === "terminal" || t.building === "terminal") && (e.geometry || e.members)) {
      const rings = outline(code, e);
      const holes = courtyards(code, e);
      if (rings.length) terminals.push({ name: terminalName(t.name ?? t.ref ?? null), rings, ...(holes.length ? { holes } : {}) });
    } else if (t.aeroway === "gate" && e.lat !== undefined && t.ref) {
      const ref = gateRef(t.ref);
      const [x, y] = proj({ lat: e.lat, lon: e.lon! });
      if (ref) gates.push({ ref, x, y, t: null });
    }
  }
  // Which named terminal building each gate is in (or nearest to), to tell apart same-numbered gates (JFK 1 vs 8).
  const area = passengerArea(gates, terminals);
  return { code, origin: [g.lat, g.lon], terminals, ...(area ? { area } : {}), runways, gates: labelGates(code, gates, terminals), attribution: "© OpenStreetMap contributors (ODbL)" };
}

/** See AirportMapData.area: null when the terminals are all around the numbered gates. */
function passengerArea(gates: AirportMapData["gates"], terminals: AirportMapData["terminals"]): AirportMapData["area"] | null {
  if (!gates.length) return null;
  const box = (pts: [number, number][]): [number, number, number, number] => {
    const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const around = box(gates.map((g) => [g.x, g.y]));
  const out = terminals.filter((t) => {
    const b = box(t.rings.flat());
    return b[0] > around[2] + 300 || b[2] < around[0] - 300 || b[1] > around[3] + 300 || b[3] < around[1] - 300;
  });
  return out.length ? box([...gates.map((g): [number, number] => [g.x, g.y]), ...out.flatMap((t) => t.rings.flat())]) : null;
}

