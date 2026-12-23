import type { AirportMapData } from "../src/shared/lib/airport-map";
import { unflat, type AirportScene, type FlatXY } from "../src/shared/lib/airport-scene";
import { areaOf, boxesWithin, boxOf, closestOnSegment, inside, projector, simplify, simplifyRing, type Box, type OsmElement } from "../src/shared/lib/osm-airport";
import { terminalHoles, terminalRings } from "../src/shared/lib/walkable";

type Pt = [number, number];
type Segment = [Pt, Pt];

const AIRFIELD_REACH_METERS = 900;
const NEIGHBORS_REACH_METERS = 380;
const BUILDING_OVERHANG_METERS = 200;
const MAX_BLOCKS = 240;
export const WATER_REACH_METERS = 10_000;
const MIN_WATER_SQUARE_METERS = 2500;
const MIN_ISLAND_SQUARE_METERS = 400;
const MIN_CANAL_WIDTH_METERS = 20;
const WATER_TOLERANCE_METERS = 6;
const LINE_TOLERANCE_METERS = 1.5;

const distance = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const step = (from: Pt, direction: Pt, meters: number): Pt => [from[0] + direction[0] * meters, from[1] + direction[1] * meters];
const perimeterOf = (r: Pt[]) => r.reduce((s, p, i) => s + distance(r[(i + 1) % r.length], p), 0);
const averageWidth = (r: Pt[]) => (2 * areaOf(r)) / perimeterOf(r);
const flat = (pts: Pt[]): FlatXY => pts.flatMap(([x, y]) => [Math.round(x), Math.round(y)]);
const dropRepeatedEnd = (r: Pt[]) => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r);
const isClosed = (l: NonNullable<OsmElement["geometry"]>) => l.length > 3 && l[0].lat === l[l.length - 1].lat && l[0].lon === l[l.length - 1].lon;

function clipRing(ring: Pt[], [x0, y0, x1, y1]: Box): Pt[] {
  let out = dropRepeatedEnd(ring);
  const edges: { inside: (p: Pt) => boolean; crossing: (a: Pt, b: Pt) => Pt }[] = [
    { inside: (p) => p[0] >= x0, crossing: (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])] },
    { inside: (p) => p[0] <= x1, crossing: (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])] },
    { inside: (p) => p[1] >= y0, crossing: (a, b) => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0] },
    { inside: (p) => p[1] <= y1, crossing: (a, b) => [a[0] + ((b[0] - a[0]) * (y1 - a[1])) / (b[1] - a[1]), y1] },
  ];
  for (const e of edges) {
    const src = out;
    out = [];
    src.forEach((p, i) => {
      const q = src[(i + 1) % src.length];
      if (e.inside(p)) out.push(p);
      if (e.inside(p) !== e.inside(q)) out.push(e.crossing(p, q));
    });
  }
  return out;
}

function runsOfSegmentsIn(pts: Pt[], box: Box): Pt[][] {
  const runs: Pt[][] = [];
  let run: Pt[] = [];
  for (let i = 1; i < pts.length; i++) {
    if (boxesWithin(boxOf([pts[i - 1], pts[i]]), box, 0)) {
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

function seededRandom(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  h ^= h >>> 13;
  h = Math.imul(h, 1540483477);
  return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32;
}

const WATER_NOT_DRAWN = /swimming|fountain|fairway/;
const CANAL = /canal|stream|drain|ditch/;
const ROAD_WIDTH_METERS: Record<string, number> = { motorway: 15, trunk: 14, primary: 12, secondary: 11, tertiary: 10, unclassified: 8, service: 6 };
const RAMP_WIDTH_METERS = 7;
const RAIL = new Set(["light_rail", "monorail", "subway", "tram", "standard_gauge", "narrow_gauge", "rail"]);
const METERS_PER_FLOOR = 3.4;

function blockHeight(t: Record<string, string>): number {
  const h = Number(t.height) || Number(t["building:levels"]) * METERS_PER_FLOOR;
  if (h) return h;
  const kind = `${t.building} ${t.name ?? ""}`.toLowerCase();
  if (/park|garage/.test(kind)) return 14;
  if (/hotel|tower/.test(kind)) return 28;
  if (/hangar|cargo|warehouse|industrial/.test(kind)) return 14;
  return 8;
}

interface PlaneSize {
  length: number;
  span: number;
}
interface Plane extends PlaneSize {
  nose: Pt;
  facing: Pt;
}

const WIDE_BODY: PlaneSize = { length: 62, span: 60 };
const NARROW_BODY: PlaneSize = { length: 39, span: 36 };
const REGIONAL_JET: PlaneSize = { length: 30, span: 26 };
const BIGGEST_PLANE_FIRST = [WIDE_BODY, NARROW_BODY, REGIONAL_JET];
const SHARE_OF_GATES_WITH_PLANE = 0.8;
const SHARE_OF_GATES_FOR_WIDE_BODIES = 0.45;

const MAX_GATE_TO_WALL_METERS = 40;
const MAX_BRIDGE_TO_WALL_METERS = 25;
const MAX_BRIDGE_TO_GATE_METERS = 28;
const UNMAPPED_BRIDGE_LENGTH_METERS = 17;
const SAME_SPOT_METERS = 6;
const MIN_PLANE_TO_WALL_METERS = 2.5;
const MIN_PLANE_TO_PLANE_METERS = 5;

const SAMPLES_PER_SIDE = 24;

export function shareInside(ring: Pt[], isInside: (p: Pt) => boolean): number {
  const [x0, y0, x1, y1] = boxOf(ring);
  const sample = (from: number, to: number, i: number) => from + ((i + 0.5) / SAMPLES_PER_SIDE) * (to - from);
  let [n, hit] = [0, 0];
  for (let i = 0; i < SAMPLES_PER_SIDE; i++)
    for (let k = 0; k < SAMPLES_PER_SIDE; k++) {
      const p: Pt = [sample(x0, x1, i), sample(y0, y1, k)];
      if (!inside(p, ring)) continue;
      n++;
      if (isInside(p)) hit++;
    }
  return n ? hit / n : 0;
}

function smallestAround(island: Pt[], shores: Pt[][]): Pt[] | undefined {
  if (shores.length < 2) return shores[0];
  return shores
    .filter((shore) => areaOf(shore) >= areaOf(island) && shareInside(island, (p) => inside(p, shore)) > 0.5)
    .sort((a, b) => areaOf(a) - areaOf(b))[0];
}

function segmentsCross(e: Segment, f: Segment): boolean {
  const side = ([a, b]: Segment, p: Pt) => Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
  return side(e, f[0]) * side(e, f[1]) < 0 && side(f, e[0]) * side(f, e[1]) < 0;
}

function edgesCross(rings: Pt[][]): boolean {
  const edges = rings.flatMap((r) => r.map((a, i): Segment => [a, r[(i + 1) % r.length]]));
  return edges.some((e, i) => edges.slice(i + 1).some((f) => segmentsCross(e, f)));
}

const rightOf = ([east, south]: Pt): Pt => [-south, east];
const compassHeading = ([east, south]: Pt) => Math.round((Math.atan2(east, -south) * 180) / Math.PI + 360) % 360;

function parkedAt(door: Pt, facing: Pt, size: PlaneSize): Plane {
  const doorBehindNose = size.length * 0.13;
  const doorLeftOfNose = 2;
  return { ...size, facing, nose: step(step(door, facing, doorBehindNose), rightOf(facing), doorLeftOfNose) };
}

function fuselageAndWings({ nose, facing, length, span }: Plane): Segment[] {
  const wings = step(nose, facing, -length * 0.52);
  return [
    [nose, step(nose, facing, -length)],
    [step(wings, rightOf(facing), -span / 2), step(wings, rightOf(facing), span / 2)],
  ];
}

const pointsAlong = ([a, b]: Segment, n: number): Pt[] =>
  Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);

export function buildScene(code: string, elements: OsmElement[], map: AirportMapData): AirportScene {
  const proj = projector(code);
  const holes = terminalHoles(map);
  const shapes = terminalRings(map).map((rings, i) => ({ rings, holes: holes[i] }));
  const terminals = shapes.flatMap((s) => s.rings);
  const terminalBoxes = terminals.map(boxOf);
  const [x0, y0, x1, y1] = boxOf(terminals.flat());
  const around = (meters: number): Box => [x0 - meters, y0 - meters, x1 + meters, y1 + meters];
  const airfield = around(AIRFIELD_REACH_METERS);
  const neighbors = around(NEIGHBORS_REACH_METERS);
  const wholeNeighbors = around(NEIGHBORS_REACH_METERS + BUILDING_OVERHANG_METERS);
  const waters: Box = [-WATER_REACH_METERS, -WATER_REACH_METERS, WATER_REACH_METERS, WATER_REACH_METERS];
  const boxNearTerminal = (r: Pt[], meters: number) => {
    const box = boxOf(r);
    return terminalBoxes.some((t) => boxesWithin(t, box, meters));
  };
  const inTerminal = (p: Pt) => shapes.some((s) => s.rings.some((r) => inside(p, r)) && !s.holes.some((h) => inside(p, h)));
  const exteriorWalls = terminals.flatMap((r) =>
    dropRepeatedEnd(r).flatMap((a, i, ring) => {
      const b = ring[(i + 1) % ring.length];
      const length = distance(b, a);
      if (length < 1) return [];
      let outward: Pt = [(b[1] - a[1]) / length, -(b[0] - a[0]) / length];
      const middle: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (inside(step(middle, outward, 0.5), r)) outward = [-outward[0], -outward[1]];
      const opensIntoNextBuilding = inTerminal(step(middle, outward, 3));
      return opensIntoNextBuilding ? [] : [{ a, b, outward }];
    }),
  );
  const nearestWall = (p: Pt) =>
    exteriorWalls.reduce<{ point: Pt; distance: number; outward: Pt }>(
      (nearest, { a, b, outward }) => {
        const wall = closestOnSegment(p, a, b);
        return wall.distance < nearest.distance ? { ...wall, outward } : nearest;
      },
      { point: p, distance: Infinity, outward: [0, 0] },
    );
  const distanceToWall = (p: Pt) => nearestWall(p).distance;

  const pointsOf = (e: OsmElement): Pt[] => (e.geometry ?? []).map(proj);
  const linesIn = (e: OsmElement, box: Box): FlatXY[] => runsOfSegmentsIn(pointsOf(e), box).map((l) => flat(simplify(l, LINE_TOLERANCE_METERS)));
  const ringsIn = (e: OsmElement, role: "outer" | "inner", box: Box): Pt[][] =>
    (e.geometry ? [{ role: "outer", geometry: e.geometry }] : (e.members ?? []))
      .filter((m) => (m.role === "inner") === (role === "inner") && m.geometry && isClosed(m.geometry))
      .map((m) => clipRing(m.geometry!.map(proj), box))
      .filter((r) => r.length >= 3);
  const simplified = (r: Pt[], tolerance: number): Pt[] => dropRepeatedEnd(simplifyRing([...r, r[0]], tolerance));
  const simplifiedRings = (rings: Pt[][], { tolerance, minArea }: { tolerance: number; minArea: number }): Pt[][] =>
    rings.map((r) => simplified(r, tolerance)).filter((r) => r.length >= 3 && areaOf(r) >= minArea);
  const simplifiedWater = (shore: Pt[], islands: Pt[][]): Pt[][] => {
    for (let tolerance = Math.min(WATER_TOLERANCE_METERS, averageWidth(shore) / 3); ; tolerance /= 2) {
      const rings = [simplified(shore, tolerance), ...simplifiedRings(islands, { tolerance, minArea: MIN_ISLAND_SQUARE_METERS })];
      if (tolerance < 1 || !edgesCross(rings)) return rings;
    }
  };
  const openWaterArea = ([shore, ...islands]: Pt[][]) => areaOf(shore) - islands.reduce((sum, r) => sum + areaOf(r), 0);
  const waterIn = (e: OsmElement): Pt[][][] => {
    const shores = ringsIn(e, "outer", waters);
    const islands = ringsIn(e, "inner", waters).map((ring) => ({ ring, shore: smallestAround(ring, shores) }));
    const minWidth = CANAL.test(e.tags?.water ?? "") ? MIN_CANAL_WIDTH_METERS : 0;
    return shores
      .filter((shore) => averageWidth(shore) >= minWidth)
      .map((shore) => simplifiedWater(shore, islands.filter((i) => i.shore === shore).map((i) => i.ring)))
      .filter((shoreAndIslands) => openWaterArea(shoreAndIslands) >= MIN_WATER_SQUARE_METERS);
  };

  const scene: AirportScene = { code, aprons: [], taxiways: [], roads: [], rail: [], water: [], bridges: [], blocks: [], planes: [], attribution: "© OpenStreetMap contributors (ODbL), Overture Maps Foundation" };
  const blocks: { h: number; r: Pt[]; size: number }[] = [];
  const jetBridges: Pt[][] = [];
  for (const e of elements) {
    const t = e.tags ?? {};
    if (t.aeroway === "apron") scene.aprons.push(...simplifiedRings(ringsIn(e, "outer", airfield), { tolerance: 2.5, minArea: 400 }).map(flat));
    else if ((t.aeroway === "taxiway" || t.aeroway === "taxilane") && e.geometry) scene.taxiways.push(...linesIn(e, airfield));
    else if (t.aeroway === "jet_bridge" && e.geometry) jetBridges.push(simplify(pointsOf(e), 1));
    else if (t.natural === "water") {
      if (!WATER_NOT_DRAWN.test(t.water ?? "")) scene.water.push(...waterIn(e).map((shoreAndIslands) => shoreAndIslands.map(flat)));
    } else if (t.railway && RAIL.has(t.railway) && t.tunnel !== "yes" && e.geometry) scene.rail.push(...linesIn(e, neighbors));
    else if (t.highway && t.tunnel !== "yes" && t.indoor !== "yes" && e.geometry) {
      const width = ROAD_WIDTH_METERS[t.highway];
      const isAirsideRoad = t.highway === "service" && !t.name;
      const isParkingAisleOrDriveway = t.highway === "service" && Boolean(t.service);
      if (!width || isAirsideRoad || isParkingAisleOrDriveway) continue;
      const isRamp = t.service === "link";
      scene.roads.push(...linesIn(e, neighbors).map((l) => [isRamp ? RAMP_WIDTH_METERS : width, ...l]));
    } else if (t.building && t.aeroway !== "terminal") {
      for (const r of simplifiedRings(ringsIn(e, "outer", wholeNeighbors), { tolerance: 1.5, minArea: 140 })) {
        const isNeighbor = boxNearTerminal(r, NEIGHBORS_REACH_METERS) && Math.min(...r.map(distanceToWall)) <= NEIGHBORS_REACH_METERS;
        const isPartOfTerminal = boxNearTerminal(r, 0) && shareInside(r, inTerminal) > 0.06;
        const isCanopy = t.building === "roof" && areaOf(r) < 500;
        if (!isNeighbor || isPartOfTerminal || isCanopy) continue;
        blocks.push({ h: Math.max(4, Math.min(45, Math.round(blockHeight(t)))), r, size: areaOf(r) });
      }
    }
  }
  blocks.sort((a, b) => b.size - a.size);
  scene.blocks = blocks.slice(0, MAX_BLOCKS).map((b) => [b.h, ...flat(b.r)]);

  const bridges = jetBridges
    .map((l) => (distanceToWall(l[0]) <= distanceToWall(l[l.length - 1]) ? l : [...l].reverse()))
    .filter(([terminalEnd]) => distanceToWall(terminalEnd) < MAX_BRIDGE_TO_WALL_METERS);
  const drawnBridges: Pt[][] = [];
  const aprons = scene.aprons.map((f) => unflat(f));
  const roadPieces = scene.roads.map((f) => unflat(f, 1)).flatMap((line) => line.slice(1).map((p, i): Segment => [line[i], p]));
  const planes: Plane[] = [];
  const isOnApron = ({ nose, facing, length }: Plane) => aprons.some((r) => inside(step(nose, facing, -length / 2), r));
  const isAcrossRoad = (plane: Plane, bridge: Segment) => [bridge, ...fuselageAndWings(plane)].some((part) => roadPieces.some((road) => segmentsCross(part, road)));
  const standsClear = (plane: Plane) => {
    const parts = fuselageAndWings(plane);
    const pointsOnOthers = planes.flatMap(fuselageAndWings).flatMap((part) => pointsAlong(part, 10));
    const hitsBuilding = (p: Pt) => inTerminal(p) || distanceToWall(p) < MIN_PLANE_TO_WALL_METERS || blocks.some((b) => inside(p, b.r));
    const hitsPlane = (p: Pt) => parts.some(([a, b]) => closestOnSegment(p, a, b).distance < MIN_PLANE_TO_PLANE_METERS);
    return !parts.flatMap((part) => pointsAlong(part, 8)).some(hitsBuilding) && !pointsOnOthers.some(hitsPlane);
  };
  const gates = map.gates
    .map((g) => ({ ref: g.ref, wall: nearestWall([g.x, g.y]) }))
    .filter((g) => g.wall.distance < MAX_GATE_TO_WALL_METERS)
    .sort((a, b) => a.ref.localeCompare(b.ref, "en", { numeric: true }));
  const usedBridges = new Set<Pt[]>();
  for (const { ref, wall } of gates) {
    const distanceToBridge = ([terminalEnd]: Pt[]) => distance(terminalEnd, wall.point);
    const bridge = bridges
      .filter((l) => !usedBridges.has(l) && distanceToBridge(l) < MAX_BRIDGE_TO_GATE_METERS)
      .sort((a, b) => distanceToBridge(a) - distanceToBridge(b))[0];
    if (bridge) usedBridges.add(bridge);
    const staysEmpty = seededRandom(`${code}${ref}`) > SHARE_OF_GATES_WITH_PLANE;
    if (staysEmpty) continue;
    const door = bridge ? bridge[bridge.length - 1] : step(wall.point, wall.outward, UNMAPPED_BRIDGE_LENGTH_METERS);
    const facing: Pt = [-wall.outward[0], -wall.outward[1]];
    const facesSameWay = (other: Pt) => other[0] * wall.outward[0] + other[1] * wall.outward[1] > 0.5;
    const gaps = gates.filter((g) => facesSameWay(g.wall.outward)).map((g) => distance(g.wall.point, wall.point)).filter((d) => d > SAME_SPOT_METERS);
    const widestSpan = Math.min(...gaps) * 1.03;
    const takesWideBodies = seededRandom(`${ref}${code}`) < SHARE_OF_GATES_FOR_WIDE_BODIES;
    const plane = BIGGEST_PLANE_FIRST.filter((size) => size.span <= widestSpan && (size !== WIDE_BODY || takesWideBodies))
      .map((size) => parkedAt(door, facing, size))
      .find((p) => standsClear(p) && (isOnApron(p) || !isAcrossRoad(p, [wall.point, door])));
    if (!plane) continue;
    planes.push(plane);
    if (!bridge) drawnBridges.push([wall.point, door]);
  }
  scene.bridges = [...bridges, ...drawnBridges].map(flat);
  scene.planes = planes.map((p) => [Math.round(p.nose[0]), Math.round(p.nose[1]), compassHeading(p.facing), p.length]);
  return scene;
}
