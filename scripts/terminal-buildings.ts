import { projector, type OsmElement } from "../src/shared/lib/osm-airport";

/**
 * Which buildings make up an airport's terminals, for airports whose map is built from Overture data (it keeps every
 * building but not OpenStreetMap's "aeroway=terminal" tag): the buildings gates are at, the ones named like a terminal
 * next to them or as big as one, and the halls and connectors that touch those. What this gets wrong at one airport
 * goes in map-fixes.ts.
 */

type Pt = [number, number];
interface Building {
  e: OsmElement;
  id: string;
  name: string;
  rings: Pt[][];
  box: [number, number, number, number];
  area: number;
  /** Gates this is the closest building to. */
  gates: number;
  /** Gates it's close to, whatever stands between (a canopy, a walkway). */
  near: number;
}

const TERMINAL_NAME = /\b(terminal|concourse|pier|satellite|gates?|airside|boarding area|flugsteig|halle?)\b/i;
const PART_NAME = /\b(ticketing|baggage|bag claim|customs|arrivals?|departures?|lobby|atrium|connector|security|rotunda|check-?in|main hall|skywalk|walkway|bridge)\b/i;
const NOT_TERMINAL = /\b(parking|garage|cargo|freight|fedex|ups|dhl|executive|fbo|hotel|cruise|ferry|bus|coach|rental|fire|police|maintenance|catering|hangar|airmail|post|private|general aviation|signature|warehouse|office|hall of|town hall|city hall|station)\b/i;
/** "Terminal C" and nothing more: a terminal even when no gate is mapped at it (Monterrey's). */
const IS_TERMINAL = /^(?:passenger |finger )?terminal [0-9a-z]{1,2}$/i;
const NOT_CLASS = new Set(["parking", "garage", "hotel", "hangar", "warehouse", "house", "residential", "apartments", "retail", "industrial", "train_station", "roof", "shed", "storage_tank", "carport", "school", "church", "office"]);

const inRing = ([x, y]: Pt, r: Pt[]) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const toEdge = (p: Pt, a: Pt, b: Pt) => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const distance = (p: Pt, b: Building) =>
  b.rings.reduce((d, r) => (inRing(p, r) ? 0 : r.reduce((m, v, i) => (i ? Math.min(m, toEdge(p, r[i - 1], v)) : m), d)), Infinity);
const boxesNear = (a: Building["box"], b: Building["box"], m: number) => a[0] - m <= b[2] && a[2] + m >= b[0] && a[1] - m <= b[3] && a[3] + m >= b[1];
const touches = (a: Building, b: Building, m = 1.6) =>
  boxesNear(a.box, b.box, m) && (a.rings.some((r) => r.some((p) => distance(p, b) <= m)) || b.rings.some((r) => r.some((p) => distance(p, a) <= m)));

export function terminalBuildings(code: string, elements: OsmElement[]): OsmElement[] {
  const proj = projector(code);
  const gates = elements.filter((e) => e.tags?.aeroway === "gate" && e.lat !== undefined).map((e): Pt => proj({ lat: e.lat!, lon: e.lon! }));
  if (!gates.length) return [];
  const gateBox: Building["box"] = [Math.min(...gates.map((g) => g[0])), Math.min(...gates.map((g) => g[1])), Math.max(...gates.map((g) => g[0])), Math.max(...gates.map((g) => g[1]))];
  const all: Building[] = [];
  for (const e of elements) {
    if (!e.tags?.building) continue;
    const rings = (e.geometry ? [e.geometry] : (e.members ?? []).filter((m) => m.role !== "inner").map((m) => m.geometry ?? [])).map((r) => r.map(proj)).filter((r) => r.length >= 4);
    if (!rings.length) continue;
    const pts = rings.flat();
    const box: Building["box"] = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
    if (!boxesNear(box, gateBox, 700)) continue;
    const area = rings.reduce((s, r) => s + Math.abs(r.reduce((t, [x, y], i) => t + x * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * y, 0)) / 2, 0);
    if (area < 60) continue;
    all.push({ e, id: e.tags.osm ?? "", name: e.tags.name ?? "", rings, box, area, gates: 0, near: 0 });
  }
  // Each gate counts for the building it's at.
  for (const g of gates) {
    let best: { d: number; b: Building | null } = { d: 25, b: null };
    for (const b of all) {
      if (!boxesNear(b.box, [g[0], g[1], g[0], g[1]], 25)) continue;
      const d = distance(g, b);
      if (d < 25) b.near++;
      if (d < best.d || (d === best.d && best.b && b.area < best.b.area)) best = { d, b };
    }
    if (best.b) best.b.gates++;
  }
  const bad = (b: Building) => NOT_TERMINAL.test(b.name) || (NOT_CLASS.has(b.e.tags!.building) && !(b.near >= 2 && TERMINAL_NAME.test(b.name)));
  const picked = new Set<Building>(
    all.filter(
      (b) =>
        !bad(b) &&
        (b.gates >= 2 || (b.gates === 1 && (b.area > 800 || TERMINAL_NAME.test(b.name))) || (b.near >= 2 && TERMINAL_NAME.test(b.name)) || (b.area >= 5000 && IS_TERMINAL.test(b.name.trim()))),
    ),
  );
  for (let grew = true; grew; ) {
    grew = false;
    for (const b of all) {
      if (picked.has(b) || bad(b)) continue;
      const near = [...picked].filter((p) => touches(b, p));
      const named = TERMINAL_NAME.test(b.name) || PART_NAME.test(b.name);
      const plain = !b.name && ["transportation", "terminal", "yes", "commercial", "civic", "public"].includes(b.e.tags!.building) && b.area < 45_000;
      if (near.length && (named || plain)) {
        picked.add(b);
        grew = true;
      }
    }
  }
  // An outline drawn over several concourses ("Central Terminal" over E, F and G) hides which one a gate is in: leave it
  // out when the concourses cover it anyway. The most specific building comes first, so gates take its name.
  const specific = (b: Building) => (/\b(concourse|pier|satellite|gates?)\b/i.test(b.name) ? 0 : b.name ? 1 : 2);
  const parts = [...picked].sort((a, b) => (Math.abs(a.area - b.area) < 0.03 * a.area ? specific(a) - specific(b) : 0) || a.area - b.area);
  const kept = parts.filter((b, i) => !coveredBy(b, parts.slice(0, i).filter((p) => TERMINAL_NAME.test(p.name))));
  return kept.map((b) => ({ ...b.e, tags: { ...b.e.tags, aeroway: "terminal" } }));
}

/** True when nearly all of a building lies in the others (checked on a 6 m grid). */
function coveredBy(b: Building, others: Building[]): boolean {
  const over = others.filter((o) => boxesNear(o.box, b.box, 0));
  if (!over.length) return false;
  let [all, covered] = [0, 0];
  for (let x = b.box[0] + 3; x < b.box[2]; x += 6)
    for (let y = b.box[1] + 3; y < b.box[3]; y += 6) {
      if (!b.rings.some((r) => inRing([x, y], r))) continue;
      all++;
      if (over.some((o) => distance([x, y], o) <= 2)) covered++;
    }
  return all > 0 && covered / all > 0.93;
}
