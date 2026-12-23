import { airportGeo } from "@/shared/data/airport-geo";
import type { AirportMapData } from "./airport-map";
import { gateRef } from "./gate-refs";
import { areaOf, boxesWithin, boxOf, closestOnSegment, isInRing, type Box } from "./map-geometry";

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

export function projector(code: string): (p: LatLon) => [metersEast: number, metersSouth: number] {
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

const GATE_LABELS: Record<string, (osmRef: string, terminal: string | null) => string | null> = {
  LHR: (osmRef, terminal) => {
    const [stand, terminalDigit, gateDigits] = /^([24])(\d\d)[LR]?$/.exec(osmRef) ?? [];
    if (!stand || !terminal?.startsWith(`Terminal ${terminalDigit}`)) return osmRef;
    const gate = Number(gateDigits);
    if (terminalDigit === "4") return gate >= 1 && gate <= 25 ? String(gate) : osmRef;
    return `${gate <= 26 ? "A" : "B"}${gate}`;
  },
  IAH: (osmRef) => {
    const isCargoStand = /^C[A-E]\d$/.test(osmRef);
    return isCargoStand ? null : osmRef;
  },
  PEK: (osmRef, terminal) => {
    const [stand, hall, gate] = /^([12])(\d\d)$/.exec(osmRef) ?? [];
    if (!stand) return osmRef;
    if (hall === "1") return terminal === "West Satellite" ? `A${Number(gate)}` : null;
    return terminal === "Terminal 2" ? String(Number(gate)) : null;
  },
  PVG: (osmRef, terminal) => {
    const lettersOfHall: Record<string, string> = { "Terminal 2": "CD", "Satellite S1": "HG", "Satellite S2": "HG" };
    const letters = lettersOfHall[terminal ?? ""];
    const [first, last = first] = osmRef.split(/[-/]/).map(Number);
    if (!letters || !(last - first < 5)) return osmRef;
    const numbers = Array.from({ length: last - first + 1 }, (_, i) => first + i);
    return [...letters].flatMap((letter) => numbers.map((n) => `${letter}${n}`)).join("/");
  },
  SHA: (osmRef, terminal) => (terminal === "Terminal 1" ? null : osmRef),
};

export function labelGates(code: string, gates: AirportMapData["gates"], terminals: AirportMapData["terminals"]): AirportMapData["gates"] {
  return gates.flatMap((g) => {
    const t = g.t ?? terminalOf([g.x, g.y], terminals);
    const osmRef = gateRef(g.ref);
    const label = osmRef && GATE_LABELS[code] ? GATE_LABELS[code](osmRef, t) : osmRef;
    return label ? [{ ...g, ref: label, t }] : [];
  });
}

const OUTLINE_TOLERANCE_METERS = 1.5;
const MIN_COURTYARD_SQUARE_METERS = 500;

export function outline(code: string, e: OsmElement): [number, number][][] {
  const proj = projector(code);
  const lines = e.geometry ? [e.geometry] : (e.members ?? []).filter((m) => m.role !== "inner" && m.geometry).map((m) => m.geometry!);
  return lines.map((l) => simplifyRing(l.map(proj), OUTLINE_TOLERANCE_METERS)).filter((r) => r.length >= 3);
}

function courtyards(code: string, e: OsmElement): [number, number][][] {
  const proj = projector(code);
  return (e.members ?? [])
    .filter((m) => m.role === "inner" && m.geometry)
    .map((m) => simplifyRing(m.geometry!.map(proj), OUTLINE_TOLERANCE_METERS))
    .filter((r) => r.length >= 3 && areaOf(r) >= MIN_COURTYARD_SQUARE_METERS);
}

const MAX_GATE_TO_TERMINAL_METERS = 120;

function terminalOf(gate: [number, number], terminals: AirportMapData["terminals"]): string | null {
  const named = terminals.filter((t) => t.name);
  const hit = named.find((t) => t.rings.some((r) => isInRing(gate, r)));
  if (hit) return hit.name;
  let nearest: { distance: number; name: string | null } = { distance: MAX_GATE_TO_TERMINAL_METERS, name: null };
  for (const t of named)
    for (const r of t.rings)
      r.forEach((a, i) => {
        const { distance } = closestOnSegment(gate, a, r[(i + 1) % r.length]);
        if (distance < nearest.distance) nearest = { distance, name: t.name };
      });
  return nearest.name;
}

const NAMES_ABROAD: [RegExp, (digit: string) => string][] = [
  [/第\s*(\d)\s*(?:旅客)?\s*ターミナル/, (digit) => `Terminal ${digit}`],
  [/^S(\d)卫星厅$/, (digit) => `Satellite S${digit}`],
  [/西区卫星厅$/, () => "West Satellite"],
  [/(\d)号航站楼$/, (digit) => `Terminal ${digit}`],
  [/^航站楼$/, () => "Main Terminal"],
];

const terminalName = (name: string | null) => {
  const plain = name?.normalize("NFKC") ?? "";
  for (const [pattern, english] of NAMES_ABROAD) {
    const match = pattern.exec(plain);
    if (match) return english(match[1]);
  }
  return name;
};

const GATE_NUMBER = /^[A-Z]?\d{1,3}$/;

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
    } else if (t.aeroway === "gate" && e.lat !== undefined && (t.ref || GATE_NUMBER.test(t.name ?? ""))) {
      const ref = gateRef(t.ref ?? t.name!);
      const [x, y] = proj({ lat: e.lat, lon: e.lon! });
      if (ref) gates.push({ ref, x, y, t: null });
    }
  }
  // Which named terminal building each gate is in (or nearest to), to tell apart same-numbered gates (JFK 1 vs 8).
  const labeled = labelGates(code, gates, terminals);
  const area = passengerArea(gates, terminals) ?? passengerArea(labeled, terminals.filter((t) => t.name));
  return { code, origin: [g.lat, g.lon], terminals, ...(area ? { area } : {}), runways, gates: labeled, attribution: "© OpenStreetMap contributors (ODbL)" };
}

const FAR_FROM_GATES_METERS = 300;

function passengerArea(gates: AirportMapData["gates"], terminals: AirportMapData["terminals"]): Box | null {
  if (!gates.length) return null;
  const gateSpots = gates.map((g): [number, number] => [g.x, g.y]);
  const gatesBox = boxOf(gateSpots);
  const farTerminals = terminals.map((t) => t.rings.flat()).filter((corners) => !boxesWithin(gatesBox, boxOf(corners), FAR_FROM_GATES_METERS));
  return farTerminals.length ? boxOf([...gateSpots, ...farTerminals.flat()]) : null;
}

