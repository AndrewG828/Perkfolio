import { areaOf, boxesWithin, boxOf, closestOnSegment, isInRing, type Box, type Pt } from "../src/shared/lib/map-geometry";
import { projector, type OsmElement } from "../src/shared/lib/osm-airport";

interface Building {
  e: OsmElement;
  name: string;
  kind: string;
  rings: Pt[][];
  box: Box;
  squareMeters: number;
  gatesAt: number;
  gatesNear: number;
}

const TERMINAL_NAME = /\b(terminal|concourse|pier|satellite|gates?|airside|boarding area|flugsteig|halle?)\b|\d号航站楼|卫星厅/i;
const EXACT_TERMINAL_NAME = /^(?:(?:passenger |finger )?terminal [0-9a-z]{1,2}|\d号航站楼)$/i;
const TERMINAL_PART_NAME = /\b(ticketing|baggage|bag claim|customs|arrivals?|departures?|lobby|atrium|connector|security|rotunda|check-?in|main hall|skywalk|walkway|bridge)\b/i;
const OTHER_BUILDING_NAME = /\b(parking|garage|cargo|freight|fedex|ups|dhl|executive|fbo|hotel|cruise|ferry|bus|coach|rental|fire|police|maintenance|catering|hangar|airmail|post|private|general aviation|signature|warehouse|office|hall of|town hall|city hall|station)\b/i;
const OTHER_BUILDING_KINDS = new Set(["parking", "garage", "hotel", "hangar", "warehouse", "house", "residential", "apartments", "retail", "industrial", "train_station", "roof", "shed", "storage_tank", "carport", "school", "church", "office"]);
const HALL_KINDS = new Set(["transportation", "terminal", "yes", "commercial", "civic", "public"]);

const MAX_TERMINAL_TO_GATES_METERS = 700;
const NEAR_GATE_METERS = 25;
const TOUCHING_METERS = 1.6;
const GRID_METERS = 6;

function distance(p: Pt, b: Building): number {
  if (b.rings.some((r) => isInRing(p, r))) return 0;
  return Math.min(...b.rings.flatMap((r) => r.slice(1).map((v, i) => closestOnSegment(p, r[i], v).distance)));
}
const hasCornerAt = (a: Building, b: Building) => a.rings.some((r) => r.some((p) => distance(p, b) <= TOUCHING_METERS));
const touches = (a: Building, b: Building) => boxesWithin(a.box, b.box, TOUCHING_METERS) && (hasCornerAt(a, b) || hasCornerAt(b, a));

export function terminalBuildings(code: string, elements: OsmElement[]): OsmElement[] {
  const proj = projector(code);
  const gates = elements.filter((e) => e.tags?.aeroway === "gate" && e.lat !== undefined).map((e): Pt => proj({ lat: e.lat!, lon: e.lon! }));
  if (!gates.length) return [];
  const gatesBox = boxOf(gates);
  const all: Building[] = [];
  for (const e of elements) {
    if (!e.tags?.building) continue;
    const rings = (e.geometry ? [e.geometry] : (e.members ?? []).filter((m) => m.role !== "inner").map((m) => m.geometry ?? [])).map((r) => r.map(proj)).filter((r) => r.length >= 4);
    if (!rings.length) continue;
    const box = boxOf(rings.flat());
    if (!boxesWithin(box, gatesBox, MAX_TERMINAL_TO_GATES_METERS)) continue;
    const squareMeters = rings.reduce((s, r) => s + areaOf(r), 0);
    if (squareMeters < 60) continue;
    all.push({ e, name: e.tags.name ?? "", kind: e.tags.building, rings, box, squareMeters, gatesAt: 0, gatesNear: 0 });
  }
  for (const g of gates) {
    const near = all
      .filter((b) => boxesWithin(b.box, boxOf([g]), NEAR_GATE_METERS))
      .map((b) => ({ b, d: distance(g, b) }))
      .filter(({ d }) => d < NEAR_GATE_METERS)
      .sort((x, y) => x.d - y.d || x.b.squareMeters - y.b.squareMeters);
    for (const { b } of near) b.gatesNear++;
    if (near.length) near[0].b.gatesAt++;
  }
  const isNamed = (b: Building) => TERMINAL_NAME.test(b.name);
  const isOtherBuilding = (b: Building) => OTHER_BUILDING_NAME.test(b.name) || (OTHER_BUILDING_KINDS.has(b.kind) && !(isNamed(b) && b.gatesNear >= 2));
  const isTerminal = (b: Building) => {
    const hasGates = b.gatesAt >= 2 || (b.gatesAt === 1 && (isNamed(b) || b.squareMeters > 800)) || (isNamed(b) && b.gatesNear >= 2);
    const isBigEnoughWithoutGates = EXACT_TERMINAL_NAME.test(b.name.trim()) && b.squareMeters >= 5000;
    return hasGates || isBigEnoughWithoutGates;
  };
  const picked = new Set(all.filter((b) => isTerminal(b) && !isOtherBuilding(b)));
  for (let grew = true; grew; ) {
    grew = false;
    for (const b of all) {
      if (picked.has(b) || isOtherBuilding(b)) continue;
      const isUnnamedHall = !b.name && HALL_KINDS.has(b.kind) && b.squareMeters < 45_000;
      const couldBePart = isNamed(b) || TERMINAL_PART_NAME.test(b.name) || isUnnamedHall;
      if (couldBePart && [...picked].some((p) => touches(b, p))) {
        picked.add(b);
        grew = true;
      }
    }
  }
  const vagueness = (b: Building) => (/\b(concourse|pier|satellite|gates?)\b/i.test(b.name) ? 0 : b.name ? 1 : 2);
  const sameSize = (a: Building, b: Building) => Math.abs(a.squareMeters - b.squareMeters) < 0.03 * a.squareMeters;
  const mostSpecificFirst = [...picked].sort((a, b) => (sameSize(a, b) ? vagueness(a) - vagueness(b) : 0) || a.squareMeters - b.squareMeters);
  const kept = mostSpecificFirst.filter((b, i) => !mostlyCoveredBy(b, mostSpecificFirst.slice(0, i).filter(isNamed)));
  return kept.map((b) => ({ ...b.e, tags: { ...b.e.tags, aeroway: "terminal" } }));
}

function mostlyCoveredBy(b: Building, others: Building[]): boolean {
  const over = others.filter((o) => boxesWithin(o.box, b.box, 0));
  if (!over.length) return false;
  let [all, covered] = [0, 0];
  for (let x = b.box[0] + GRID_METERS / 2; x < b.box[2]; x += GRID_METERS)
    for (let y = b.box[1] + GRID_METERS / 2; y < b.box[3]; y += GRID_METERS) {
      if (!b.rings.some((r) => isInRing([x, y], r))) continue;
      all++;
      if (over.some((o) => distance([x, y], o) <= 2)) covered++;
    }
  return all > 0 && covered / all > 0.93;
}
