import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { aimedAbove, approach, clampView, fitView, freeCenter, groundAt, metersPerPixel, mixView, project, raised, routeHeading, shortestTurn, viewProjection, wayView, type Frame, type Speed, type View } from "../src/frontend/features/lounges/map3d/camera";
import { MapEngine, type FrameInfo } from "../src/frontend/features/lounges/map3d/engine";
import { airfieldMesh, alongRoute, beaconMesh, LINE_FLOATS, PALETTE, personMesh, planeMesh, routeMesh, shapesOf, terminalMesh, terminalShapes, trainMesh, VERTEX_BYTES, type MeshData } from "../src/frontend/features/lounges/map3d/geometry";
import { attachGestures, dragTo, turnAt, zoomAt, type GestureHost } from "../src/frontend/features/lounges/map3d/gestures";
import { drawLabels, placeMarks, placePopup, Space, type LabelScene, type Marks, type PinSpec } from "../src/frontend/features/lounges/map3d/overlay";
import { DISC_FS, DISC_VS, LINE_FS, LINE_VS, SHADOW_FS, SOLID_FS, SOLID_VS, UNIFORMS } from "../src/frontend/features/lounges/map3d/shaders";
import { shortZoneName, zoneLabels } from "../src/frontend/features/lounges/map-labels";
import { airportNav } from "../src/shared/data/airport-nav";
import { lounges } from "../src/shared/data/lounges";
import { loungePoint, type AirportMapData } from "../src/shared/lib/airport-map";
import { unflat, type AirportScene } from "../src/shared/lib/airport-scene";
import { areaOf, isInRing, type Pt } from "../src/shared/lib/map-geometry";

const wide: Frame = { width: 820, height: 600, pad: { top: 92, right: 58, bottom: 58, left: 22 } };
const phone: Frame = { width: 358, height: 420, pad: { top: 92, right: 50, bottom: 58, left: 12 } };
const view: View = { x: 120, y: -40, dist: 700, heading: 35, tilt: 54 };
const near = (a: number, b: number, tolerance: number, why: string) => assert.ok(Math.abs(a - b) <= tolerance, `${why}: ${a} is not ${b}`);

test("x is east and y south, headings turn clockwise from north, and a view without tilt looks straight down", () => {
  const down: View = { x: 0, y: 0, dist: 700, heading: 0, tilt: 0 };
  const middle = project(down, wide, 0, 0);
  assert.ok(project(down, wide, 100, 0).x > middle.x, "east is right");
  assert.ok(project(down, wide, 0, 100).y > middle.y, "south is down");
  const facingEast = project({ ...down, heading: 90 }, wide, 100, 0);
  near(facingEast.x, middle.x, 1e-6, "facing east, what's east is straight ahead");
  assert.ok(facingEast.y < middle.y, "and up the screen");
  const roof = project(down, wide, 0, 0, 30);
  assert.deepEqual([roof.x, roof.y], [middle.x, middle.y], "from straight above, a roof is over its floor");
});

test("aimed above a spot, the camera has that height in the middle, as near as the spot was", () => {
  for (const tilt of [0, 47, 58])
    for (const heading of [0, 75, 200])
      for (const up of [0, 20, 60]) {
        const p = project(aimedAbove({ ...view, tilt, heading }, up), phone, view.x, view.y, up);
        const [cx, cy] = freeCenter(phone);
        near(p.x, cx, 1e-6, "across");
        near(p.y, cy, 1e-6, "down");
        near(p.depth, view.dist, 1e-6, "away");
      }
});

test("a pixel on the ground and the spot under it are each other's", () => {
  for (const f of [wide, phone])
    for (const tilt of [0, 30, 54, 66])
      for (const heading of [0, 35, 200, 359])
        for (const [px, py] of [[40, 300], [200, 200], [300, 380], freeCenter(f)]) {
          const v = { ...view, tilt, heading };
          const g = groundAt(v, f, px, py);
          if (!g) continue;
          const p = project(v, f, ...g);
          near(p.x, px, 0.01, "x");
          near(p.y, py, 0.01, "y");
        }
  assert.equal(groundAt({ ...view, tilt: 66 }, wide, 400, -900), null, "nothing's under a pixel above the horizon");
});

test("the labels' projection is the picture's: both put a point in the same place", () => {
  for (const f of [wide, phone])
    for (const v of [view, { ...view, tilt: 0 }, { ...view, heading: 250, dist: 3000 }]) {
      const m = viewProjection(v, f);
      for (const [x, y, up] of [[100, -20, 0], [160, -80, 12], [90, 10, 7]]) {
        const p = project(v, f, x, y, up);
        const at = (row: number) => m[row] * x + m[4 + row] * up + m[8 + row] * y + m[12 + row];
        near((at(0) / at(3) / 2 + 0.5) * f.width, p.x, 0.05, "x");
        near((0.5 - at(1) / at(3) / 2) * f.height, p.y, 0.05, "y");
        const lifted = raised(m, up);
        for (const row of [0, 1, 2, 3]) near(lifted[row] * x + lifted[8 + row] * y + lifted[12 + row], at(row), 0.01, "drawn raised");
      }
    }
});

test("fitting shows every point, clear of the cards and buttons, and no further out than it has to be", () => {
  const route: [number, number, number][] = [[0, 0, 0], [180, 40, 0], [420, -160, 20], [430, -520, 0]];
  for (const f of [wide, phone])
    for (const [heading, tilt] of [[0, 0], [30, 54], [215, 47], [300, 54]]) {
      const pad = { ...f.pad, top: f.pad.top + 60 };
      for (const clear of [f.pad, pad]) {
        const v = fitView(route, heading, tilt, f, 20, 90, clear);
        const at = route.map((p) => project(v, f, ...p));
        for (const p of at) {
          assert.ok(p.x >= clear.left - 1 && p.x <= f.width - clear.right + 1, `x ${p.x}`);
          assert.ok(p.y >= clear.top - 1 && p.y <= f.height - clear.bottom + 1, `y ${p.y}`);
        }
        const [w, h] = [Math.max(...at.map((p) => p.x)) - Math.min(...at.map((p) => p.x)), Math.max(...at.map((p) => p.y)) - Math.min(...at.map((p) => p.y))];
        const share = Math.max(w / (f.width - clear.left - clear.right - 40), h / (f.height - clear.top - clear.bottom - 40));
        assert.ok(share > 0.9, `the route fills only ${Math.round(share * 100)}% of the space`);
      }
    }
});

test("a step's stretch shows whole and close, also next to a card with a long warning", () => {
  const desk: Frame = { ...wide, width: 984, height: 666 };
  const stretches: [number, number, number][][] = [
    [[0, 0, 0], [40, -210, 0], [300, -230, 0]],
    [[0, 0, 0], [0, 520, 0]],
    [[0, 0, 0], [-700, 60, 10], [-900, 300, 0]],
  ];
  for (const flat of [false, true])
    for (const way of stretches) {
      const small = wayView(way, desk, { card: { right: 300, bottom: 69 }, flat, closest: 240, pinHeight: 82 });
      for (const card of [{ right: 372, bottom: 120 }, { right: 372, bottom: 186 }, { right: 372, bottom: 235 }]) {
        const v = wayView(way, desk, { card, flat, closest: 240, pinHeight: 82 });
        for (const p of way.map((q) => project(v, desk, ...q))) {
          assert.ok(p.x > 0 && p.x < desk.width - desk.pad.right && p.y > 0 && p.y < desk.height - desk.pad.bottom, "on the map");
          assert.ok(p.x > card.right || p.y > card.bottom, "clear of the card");
        }
        assert.ok(v.dist < small.dist * 1.3, `${Math.round(v.dist)} m away with a card ${card.bottom} px high, ${Math.round(small.dist)} m with a small one`);
      }
    }
  const pin: [number, number] = [0, -300];
  const up = wayView([[0, 0, 0], [...pin, 0]], phone, { card: { right: 304, bottom: 80 }, flat: false, closest: 240, pin, pinHeight: 82 });
  assert.ok(project(up, phone, ...pin).y > 80 + 82, "with room for the lounge's pin under the card");
});

test("the lounge's pin stands under the step card, however tall the card and small the map", () => {
  const lastSteps: { way: Pt[]; lounge: Pt; heading?: number }[] = [
    { way: [[0, 0], [30, -40]], lounge: [30, -40] },
    { way: [[0, 0], [0, -300]], lounge: [0, -300] },
    { way: [[0, 0], [-260, -20]], lounge: [-260, -20] },
    { way: [[0, 0], [0, -200]], lounge: [45, -200] },
    { way: [[0, 0], [0, -200]], lounge: [0, -150] },
    { way: [[0, 0], [0, -120], [20, -120], [20, -6]], lounge: [20, -6] },
    { way: [[0, 0], [4, -3]], lounge: [40, -40], heading: 140 },
  ];
  for (const width of [288, 343, 358])
    for (const height of [330, 370, 420])
      for (const bottom of [69, 120, 186, 235, 262])
        for (const flat of [false, true])
          for (const { way, lounge, heading } of lastSteps) {
            const f: Frame = { width, height, pad: phone.pad };
            const v = wayView(way.map(([x, y]) => [x, y, 0]), f, { card: { right: width - 54, bottom }, flat, closest: 240, heading, pin: lounge, pinHeight: 82 });
            const { x, y } = project(v, f, ...lounge);
            const why = `${width}x${height}${flat ? ", flat" : ""}, card ${bottom} px high, to ${lounge}: ${Math.round(x)},${Math.round(y)}`;
            assert.ok(x > 0 && x < width - phone.pad.right && y <= height - 11, `on the map: ${why}`);
            assert.ok(y >= Math.min(bottom + 82, height - 12) - 1, `under the card: ${why}`);
          }
});

test("with a short walk left, you stay on a small map together with the lounge", () => {
  for (const [width, height, bottom] of [[356, 330, 133], [356, 330, 115], [286, 328, 133]])
    for (const flat of [false, true])
      for (const lounge of [[30, -40], [-45, 10], [5, 55], [0, -12], [-58, -8]] as Pt[]) {
        const f: Frame = { width, height, pad: phone.pad };
        const v = wayView([[0, 0, 0], [...lounge, 0]], f, { card: { right: width - 54, bottom }, flat, closest: 240, pin: lounge, pinHeight: 82 });
        const you = project(v, f, 0, 0);
        assert.ok(you.x > 0 && you.x < width - phone.pad.right && you.y > bottom && you.y < height - 36, `${width}x${height}${flat ? ", flat" : ""}, to ${lounge}: you at ${Math.round(you.x)},${Math.round(you.y)}`);
      }
});

test("a route is turned so you're at the bottom and the lounge is above you", () => {
  for (const f of [wide, phone])
    for (const deg of [0, 45, 90, 135, 180, 225, 270, 315]) {
      const end: [number, number] = [400 * Math.sin((deg * Math.PI) / 180), -400 * Math.cos((deg * Math.PI) / 180)];
      const heading = routeHeading([[0, 0], end], f);
      const v = fitView([[0, 0], end], heading, 54, f);
      assert.ok(project(v, f, 0, 0).y > project(v, f, ...end).y, `walking ${deg}° on a ${f.width} px map`);
    }
  assert.equal(routeHeading([[5, 5]], wide), 0);
});

test("a route runs straight up a tall map and leans across a wide one, with north as near the top as it can be", () => {
  const tall: Frame = { ...phone, height: 760 };
  const [east, west]: [number, number][][] = [[[0, 0], [400, 0]], [[0, 0], [-400, 0]]];
  near(routeHeading(east, tall), 90, 1e-9, "east, tall");
  near(routeHeading(west, tall), 270, 1e-9, "west, tall");
  const [eastWide, westWide] = [routeHeading(east, wide), routeHeading(west, wide)];
  assert.ok(eastWide > 20 && eastWide < 60, `east, wide: ${eastWide}`);
  near(westWide, 360 - eastWide, 1e-9, "west, wide");
  near(routeHeading([[0, 0], [0, -300], [10, 0]], tall), 0, 1e-9, "a loop is turned for its farthest point");
});

test("moving the map: the spot under your finger stays there", () => {
  for (const tilt of [0, 54]) {
    const v = { ...view, tilt };
    const from = groundAt(v, wide, 300, 320)!;
    const dragged = project(dragTo(v, wide, from, 325, 300), wide, ...from);
    near(dragged.x, 325, 0.5, "dragged x");
    near(dragged.y, 300, 0.5, "dragged y");
    const flung = dragTo(v, wide, from, 300, 5);
    assert.ok(Math.hypot(flung.x - v.x, flung.y - v.y) <= 60 * metersPerPixel(v, wide) + 1e-6, "one jump of the pointer near the horizon doesn't throw the map");
    const zoomed = zoomAt(v, wide, 0.5, 300, 320);
    near(zoomed.dist, 350, 0.01, "twice as close");
    near(project(zoomed, wide, ...from).x, 300, 0.5, "zoomed x");
    near(project(zoomed, wide, ...from).y, 320, 0.5, "zoomed y");
    const turned = turnAt(v, wide, 40, 300, 320);
    near(shortestTurn(v.heading, turned.heading), 40, 0.01, "turned");
    near(project(turned, wide, ...from).x, 300, 0.5, "turned x");
  }
});

test("views stay in range and move the short way round", () => {
  assert.deepEqual(clampView({ x: 0, y: 0, dist: 1, heading: -10, tilt: 90 }), { x: 0, y: 0, dist: 90, heading: 350, tilt: 66 });
  assert.equal(shortestTurn(350, 10), 20);
  assert.equal(shortestTurn(10, 350), -20);
  const half = mixView({ ...view, heading: 350 }, { ...view, heading: 10 }, 0.5);
  near(Math.abs(shortestTurn(half.heading, 0)), 0, 0.01, "through north");
});

function flatArea(m: MeshData): { area: number; facingUp: boolean } {
  const f = new Float32Array(m.vertices);
  const at = (i: number) => [f[i * (VERTEX_BYTES / 4)], f[i * (VERTEX_BYTES / 4) + 2]];
  let area = 0;
  let facingUp = true;
  for (let i = 0; i < m.indices.length; i += 3) {
    const [a, b, c] = [at(m.indices[i]), at(m.indices[i + 1]), at(m.indices[i + 2])];
    const twice = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
    if (twice < -1e-6) facingUp = false;
    area += Math.abs(twice) / 2;
  }
  return { area, facingUp };
}
const TRIANGLES_PER_WALL = 2;
const wallCount = ({ walls }: { walls: MeshData }) => walls.indices.length / 3 / TRIANGLES_PER_WALL;
const box = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const airport = (terminals: AirportMapData["terminals"]): AirportMapData => ({ code: "TST", origin: [0, 0], terminals, runways: [], gates: [], attribution: "test" });

test("a courtyard is a hole in the floor with walls round it", () => {
  const shapes = shapesOf([box(0, 0, 100, 80), box(30, 20, 60, 50)]);
  assert.equal(shapes.length, 1);
  assert.equal(shapes[0].holes.length, 1);
  const m = terminalMesh(airport([{ name: "Terminal 1", rings: [box(0, 0, 100, 80)], holes: [box(30, 20, 60, 50)] }]));
  const floor = flatArea(m.floors);
  near(floor.area, 100 * 80 - 30 * 30, 1, "floor");
  assert.ok(floor.facingUp, "floors face up");
  assert.equal(wallCount(m), 4 + 4, "four outside and four round the courtyard");
});

test("there's no wall where one building opens into the next", () => {
  const apart = terminalMesh(airport([{ name: "A", rings: [box(0, 0, 100, 40)] }, { name: "B", rings: [box(200, 0, 300, 40)] }]));
  const joined = terminalMesh(airport([{ name: "A", rings: [box(0, 0, 100, 40)] }, { name: "B", rings: [box(100, 0, 200, 40)] }]));
  assert.equal(wallCount(apart), 8);
  assert.equal(wallCount(joined), 6, "the two facing walls are gone");
});

test("every airport's terminals make a sound mesh", () => {
  for (const code of Object.keys(airportNav)) {
    const data: AirportMapData = JSON.parse(readFileSync(join(__dirname, "..", "public", "airport-maps", `${code}.json`), "utf8"));
    const m = terminalMesh(data);
    const want = terminalShapes(data).flat().reduce((s, x) => s + areaOf(x.outer) - x.holes.reduce((h, r) => h + areaOf(r), 0), 0);
    const got = flatArea(m.floors);
    assert.ok(Math.abs(got.area - want) < 0.02 * want, `${code}: floors cover ${Math.round(got.area)} m², not ${Math.round(want)}`);
    assert.ok(got.facingUp, `${code}: a floor faces down`);
    assert.equal(m.floorRanges.length, data.terminals.length, code);
    for (const part of [m.floors, m.walls, m.shadeOutside, m.shadeInside]) {
      const n = part.vertices.byteLength / VERTEX_BYTES;
      assert.ok(part.indices.every((i) => i < n), `${code}: an index past the end`);
      const f = new Float32Array(part.vertices);
      for (let i = 0; i < n; i++) assert.ok(Number.isFinite(f[i * 5]) && Number.isFinite(f[i * 5 + 1]) && Number.isFinite(f[i * 5 + 2]), `${code}: a corner isn't a number`);
    }
  }
});

const bare: AirportScene = { code: "TST", aprons: [], taxiways: [], roads: [], rail: [], water: [], bridges: [], blocks: [], planes: [], attribution: "test" };

test("every parked plane stands on paved ground", () => {
  for (const heading of [0, 73, 251]) {
    const m = airfieldMesh(airport([]), { ...bare, planes: [[100, -50, heading, 40]] });
    const { area, facingUp } = flatArea(m);
    near(area, (28 + 40 + 10) * 60, 1, "as big as the plane and room around it");
    assert.ok(facingUp, "it faces up");
    const h = (heading * Math.PI) / 180;
    const f = new Float32Array(m.vertices);
    const corner = (i: number): [number, number] => [f[i * (VERTEX_BYTES / 4)], f[i * (VERTEX_BYTES / 4) + 2]];
    const triangles = Array.from({ length: m.indices.length / 3 }, (_, t) => [0, 1, 2].map((k) => corner(m.indices[t * 3 + k])));
    for (const [ahead, side] of [[-1, 0], [-39, 1], [-20, 19], [-20, -19]]) {
      const p: [number, number] = [100 + Math.sin(h) * ahead + Math.cos(h) * side, -50 - Math.cos(h) * ahead + Math.sin(h) * side];
      assert.ok(triangles.some((t) => isInRing(p, t)), `${ahead} m along and ${side} m to the side, heading ${heading}`);
    }
  }
});

const waterMesh = (water: AirportScene["water"]) => airfieldMesh(airport([]), { ...bare, water });
const openWaterArea = (water: AirportScene["water"]) =>
  water.reduce((sum, rings) => {
    const [outline, ...islands] = rings.map((r) => areaOf(unflat(r)));
    return sum + outline - islands.reduce((s, a) => s + a, 0);
  }, 0);

test("water leaves its islands uncovered, also one that ends where the water does", () => {
  const sea = [box(0, 0, 1000, 800), box(300, 200, 500, 400), box(700, 300, 1000, 500)].map((r) => r.flat());
  const m = waterMesh([sea]);
  const { area, facingUp } = flatArea(m);
  near(area, 1000 * 800 - 200 * 200 - 300 * 200, 1, "the sea without its two islands");
  assert.ok(facingUp, "it faces up");
  const f = new Float32Array(m.vertices);
  const corner = (i: number): [number, number] => [f[i * (VERTEX_BYTES / 4)], f[i * (VERTEX_BYTES / 4) + 2]];
  const covers = (p: [number, number]) => Array.from({ length: m.indices.length / 3 }, (_, t) => [0, 1, 2].map((k) => corner(m.indices[t * 3 + k]))).some((triangle) => isInRing(p, triangle));
  assert.ok(covers([601, 99]), "the sea");
  assert.ok(!covers([401, 299]), "the island inside it");
  assert.ok(!covers([851, 399]), "the one at its edge");
});

test("each stretch of water at every airport covers its outline and none of its islands", () => {
  for (const code of Object.keys(airportNav)) {
    const { water }: AirportScene = JSON.parse(readFileSync(join(__dirname, "..", "public", "airport-scenes", `${code}.json`), "utf8"));
    for (const rings of water) {
      const [got, want] = [flatArea(waterMesh([rings])).area, openWaterArea([rings])];
      assert.ok(Math.abs(got - want) < 0.01 * want, `${code}: ${Math.round(got)} m² of water painted where there are ${Math.round(want)}`);
    }
  }
});

test("the ground is painted in order: a taxiway's line goes on across the runway, and roads join where they cross", () => {
  const scene: AirportScene = {
    ...bare,
    aprons: [box(-500, -500, 500, 500).flat()],
    taxiways: [[-400, 0, 400, 0]],
    roads: [[10, -400, 200, 400, 200], [10, 200, -400, 200, 400]],
  };
  const m = airfieldMesh({ ...airport([]), runways: [[[0, -150], [0, 150]]] }, scene);
  const [f, bytes] = [new Float32Array(m.vertices), new Uint8Array(m.vertices)];
  const corner = (i: number): [number, number] => [f[i * (VERTEX_BYTES / 4)], f[i * (VERTEX_BYTES / 4) + 2]];
  const triangles = Array.from({ length: m.indices.length / 3 }, (_, t) => [0, 1, 2].map((k) => m.indices[t * 3 + k]));
  const paintAt = (...p: [number, number]) => {
    const onTop = triangles.findLast((t) => isInRing(p, t.map(corner)))!;
    const color = (onTop[0] + 1) * VERTEX_BYTES - 4;
    return Object.entries(PALETTE).find(([, c]) => c.every((v, k) => v === bytes[color + k]))?.[0];
  };
  assert.deepEqual([paintAt(300, 30), paintAt(300, 8), paintAt(300, 0.2)], ["apron", "taxiway", "taxiLine"]);
  assert.deepEqual([paintAt(10, 8), paintAt(10, 0.2)], ["runway", "taxiLine"]);
  assert.deepEqual([paintAt(300, 200.3), paintAt(300, 205.6)], ["road", "roadEdge"]);
  assert.deepEqual([paintAt(200.3, 205.6), paintAt(205.6, 200.3)], ["road", "road"]);
});

test("models are one unit big, stand on the ground, and their faces look the way their normals do", () => {
  for (const [name, m] of Object.entries({ plane: planeMesh(), person: personMesh(PALETTE.runway), train: trainMesh(), beacon: beaconMesh(PALETTE.runway) })) {
    const [f, bytes] = [new Float32Array(m.vertices), new Int8Array(m.vertices)];
    const corners = Array.from({ length: m.vertices.byteLength / VERTEX_BYTES }, (_, i) => ({
      at: [0, 1, 2].map((k) => f[i * (VERTEX_BYTES / 4) + k]),
      normal: [0, 1, 2].map((k) => bytes[i * VERTEX_BYTES + 12 + k]),
    }));
    const [low, high] = [Math.min, Math.max].map((pick) => [0, 1, 2].map((k) => pick(...corners.map((c) => c.at[k]))));
    near(Math.max(...high.map((h, k) => h - low[k])), 1, 0.01, `the ${name}'s size`);
    near(low[1], 0, 0.021, `the ${name}'s foot`);
    for (let i = 0; i < m.indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => corners[m.indices[i + k]]);
      const [u, v] = [b, c].map((q) => q.at.map((x, k) => x - a.at[k]));
      const facing = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const agree = facing.reduce((s, x, k) => s + x * (a.normal[k] + b.normal[k] + c.normal[k]), 0);
      assert.ok(agree > 0, `a face of the ${name} looks inward, at ${a.at}`);
    }
  }
});

test("the line runs from you to the lounge: walks on the floor, rides over it", () => {
  const mesh = routeMesh([
    { mode: "walk", pts: [[0, 0], [100, 0], [100, 60]] },
    { mode: "train", pts: [[100, 60], [500, 60], [900, 60]] },
    { mode: "walk", pts: [[900, 60], [900, 160]] },
  ]);
  assert.deepEqual(mesh.parts.map((p) => p.mode), ["walk", "train", "walk"]);
  const [first, last] = [mesh.path[0], mesh.path[mesh.path.length - 1]];
  assert.deepEqual([first.x, first.z, first.meters], [0, 0, 0]);
  assert.deepEqual([last.x, last.z], [900, 160]);
  near(last.meters, mesh.length, 0.01, "length");
  near(mesh.length, 1060, 15, "rounded corners cut a little off");
  assert.ok(mesh.path.filter((p) => p.mode === "walk").every((p) => p.y === 0), "walks stay on the floor");
  assert.ok(alongRoute(mesh.path, 300)!.y > 10, "the train is up in the air between stations");
  near(alongRoute(mesh.path, mesh.parts[1].from + 400)!.y, 0, 1, "and down at the stop between");
  near(alongRoute(mesh.path, 40)!.heading, 90, 1, "heading east");
  near(alongRoute(mesh.path, mesh.length - 20)!.heading, 180, 1, "heading south");
  for (let i = 1; i < mesh.path.length; i++) assert.ok(mesh.path[i].meters >= mesh.path[i - 1].meters, "meters only go up");
  assert.equal(alongRoute([], 5), null);
});

test("the line is as wide in a bend as anywhere, also where one bend starts right after another", () => {
  const gate22ToCenturionAtEze: [number, number][] = [[-618.5, -692.5], [-516.5, -689.5], [-513.5, -692.5], [-510.5, -695.5], [-507.5, -698.5], [-456.5, -716.5]];
  const { vertices } = routeMesh([{ mode: "walk", pts: gate22ToCenturionAtEze }]).lines;
  for (let i = 0; i < vertices.length; i += LINE_FLOATS) {
    const out = Math.hypot(vertices[i + 3], vertices[i + 4]);
    assert.ok(out > 0.99 && out < 1.1, `an edge is ${out.toFixed(2)} half widths from the middle, at ${vertices[i]}, ${vertices[i + 2]}`);
  }
});

const pin = (id: string, x: number, y: number, selected = false): PinSpec => ({ id, x, y, selected, nameSize: { w: 130, h: 24 } });
type Rect = { x: number; y: number; w: number; h: number };
const badge = (p: { x: number; y: number; r: number }): Rect => ({ x: p.x - p.r, y: p.y - p.r, w: 2 * p.r, h: 2 * p.r });
const GRID_ROUNDING_PX = 6;
const overlap = (a: Rect, b: Rect) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > GRID_ROUNDING_PX && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > GRID_ROUNDING_PX;
const above: View = { x: 0, y: 0, dist: 800, heading: 0, tilt: 50 };
const place = (f: Frame, marks: Partial<Marks>, cards: Rect[] = []) => {
  const space = new Space(f.width, f.height);
  for (const c of cards) space.takePanel(c.x, c.y, c.w, c.h);
  return { ...placeMarks({ pins: [], you: null, way: [], nameAll: true, ...marks }, above, f, space), space };
};
const card: Rect = { x: 0, y: 0, w: 300, h: 90 };

test("every lounge in view has a pin, clear of the cards and, where there's room, of each other", () => {
  for (const f of [wide, phone]) {
    const some = [pin("chosen", 10, 0, true), ...Array.from({ length: 6 }, (_, i) => pin(`p${i}`, (i % 3) * 14 - 20, Math.floor(i / 3) * 16 - 10))];
    const { pins } = place(f, { pins: some }, [card]);
    assert.deepEqual(pins.map((p) => p.id).sort(), some.map((p) => p.id).sort());
    pins.forEach((p, i) => {
      assert.ok(!overlap(badge(p), card), `${p.id} is under the card`);
      for (const q of pins) {
        if (q !== p && pins.indexOf(q) > i) assert.ok(!overlap(badge(p), badge(q)), `${p.id} covers ${q.id}`);
        if (q !== p && p.nameAt) assert.ok(!overlap({ ...p.nameAt, w: 130, h: 24 }, badge(q)), `${p.id}'s name covers ${q.id}`);
      }
    });
    const crowd = [pin("chosen", 10, 0, true), ...Array.from({ length: 24 }, (_, i) => pin(`p${i}`, (i % 5) * 6, Math.floor(i / 5) * 6))];
    const all = place(f, { pins: crowd }, [card]).pins;
    assert.equal(all.length, crowd.length, "all of them, however little room there is");
    for (const p of all) assert.ok(!overlap(badge(p), card), `${p.id} is under the card`);
  }
  assert.equal(place(wide, { pins: [pin("far", 4000, 0)] }).pins.length, 0, "off the map");
  assert.equal(place(wide, { pins: [pin("under", 0, 0)] }, [{ x: 0, y: 0, w: wide.width, h: wide.height }]).pins.length, 0, "nowhere but under a card");
});

test("the chosen lounge, you and the way come first, and the other pins make room", () => {
  for (const f of [wide, phone]) {
    const at = (x: number, y: number) => project(above, f, x, y);
    const line = [at(0, 90), at(0, 30), at(60, 30), at(60, -40)];
    const { pins, yourTag: you } = place(f, {
      pins: [pin("chosen", 60, -40, true), pin("a", 0, 80), pin("b", 4, 60), pin("c", 20, 30), pin("d", 58, 0), pin("e", 62, -36)],
      you: { x: 0, y: 90, tagSize: { w: 110, h: 22 } },
      way: line,
    });
    assert.equal(pins.length, 6);
    const chosen = pins.find((p) => p.id === "chosen")!;
    assert.ok(chosen.nameAt, "the chosen lounge has its name");
    assert.ok(you, "you have your tag");
    const figure = { x: line[0].x - 10, y: line[0].y - 38, w: 20, h: 44 };
    const light = { x: chosen.footX - 13, y: chosen.y, w: 26, h: chosen.footY - chosen.y };
    const others = pins.filter((p) => p !== chosen);
    for (const p of others) {
      assert.ok(!overlap(badge(p), you!), `${p.id} covers your tag`);
      assert.ok(!overlap(badge(p), figure), `${p.id} covers you`);
      assert.ok(!overlap(badge(p), badge(chosen)), `${p.id} covers the chosen lounge`);
      assert.ok(!overlap(badge(p), light), `${p.id} stands in the chosen lounge's light`);
      assert.ok(!overlap(badge(p), { ...chosen.nameAt!, w: 130, h: 24 }), `${p.id} covers its name`);
    }
    for (const p of others)
      for (let i = 1; i < line.length; i++)
        for (let t = 0; t <= 1; t += 0.05) {
          const q = { x: line[i - 1].x + (line[i].x - line[i - 1].x) * t, y: line[i - 1].y + (line[i].y - line[i - 1].y) * t };
          assert.ok(Math.hypot(q.x - p.x, q.y - p.y) > p.r - 2, `${p.id} is on the way`);
        }
  }
});

test("names give way: the chosen one moves to where there's room, the others are left off", () => {
  const f = phone;
  const g = project(above, f, 0, 0);
  const one = (cards: Rect[]) => place(f, { pins: [pin("chosen", 0, 0, true)] }, cards).pins[0];
  const free = one([]);
  assert.ok(free.nameAt && free.nameAt.x > free.x, "beside the badge when it can");
  const boxed = one([
    { x: 0, y: 0, w: f.width / 2 - 24, h: g.y },
    { x: f.width / 2 + 4, y: 0, w: f.width / 2, h: g.y },
  ]);
  if (boxed.nameAt) assert.ok(boxed.nameAt.y > g.y - 1 || boxed.nameAt.y + 24 <= boxed.y - boxed.r, "clear of what's there");
  const nowhere = one([{ x: 0, y: 0, w: f.width, h: f.height }]);
  assert.equal(nowhere.nameAt, null);
  assert.equal(nowhere.id, "chosen", "its pin still shows");
  const two = [pin("chosen", 0, 0, true), pin("other", 60, 30)];
  assert.ok(place(wide, { pins: two }).pins.every((p) => p.nameAt));
  assert.deepEqual(place(wide, { pins: two, nameAll: false }).pins.map((p) => Boolean(p.nameAt)), [true, false]);
});

test("a terminal's name goes further down in a crowd, but only where that terminal is still the nearest", () => {
  const f = wide;
  const foot = project(above, f, 0, 0);
  const named = (others: LabelScene["zones"]) => {
    const space = new Space(f.width, f.height);
    space.take(foot.x - 60, foot.y - 50, 120, 90);
    const written: { text: string; x: number; y: number }[] = [];
    const calls: Record<string, unknown> = {
      measureText: (text: string) => ({ width: 7 * text.length }),
      fillText: (text: string, x: number, y: number) => written.push({ text, x, y }),
    };
    const ctx = new Proxy(calls, { get: (all, name: string) => all[name] ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
    const zones: LabelScene["zones"] = [{ text: "Concourse D", spots: [[0, 0]], onWay: false }, ...others];
    drawLabels(ctx, { pins: [], selectedId: null, yourTag: null, rides: [], gates: [], zones }, above, f, 1, space);
    return written.find((w) => w.text === "Concourse D");
  };
  const alone = named([]);
  assert.ok(alone && alone.y > foot.y + 50 && alone.y < foot.y + 64, "under the crowd");
  const lower = groundAt(above, f, foot.x, foot.y + 70)!;
  assert.equal(named([{ text: "Concourse E", spots: [lower], onWay: false }]), undefined, "not on the next one");
});

test("a pin keeps its side while the map moves a little", () => {
  const last = new Map<string, number>();
  const pins = [pin("chosen", 0, 0, true), pin("a", 3, 2), pin("b", -3, 2)];
  const sides = [0, 1, 2, 3, 4, 5].map((k) => {
    const v = { ...above, x: k * 1.5, heading: k * 1.2 };
    return placeMarks({ pins, you: null, way: [], nameAll: false, lastSpots: last }, v, wide, new Space(wide.width, wide.height)).pins.map((p) => `${p.id}:${Math.round((p.x - p.footX) / 32)}`).join();
  });
  assert.equal(new Set(sides).size, 1, sides.join(" | "));
});

const pinsAt = (code: string): PinSpec[] => {
  const data: AirportMapData = JSON.parse(readFileSync(join(__dirname, "..", "public", "airport-maps", `${code}.json`), "utf8"));
  return lounges.filter((l) => l.airportCode === code).flatMap((l) => {
    const at = loungePoint(data, airportNav[code], l);
    return at ? [pin(l.id, ...at)] : [];
  });
};

test("on a phone, the busiest airports' pins cover neither each other nor the chosen lounge's name", () => {
  const cards: Rect[] = [{ x: 12, y: 12, w: 280, h: 56 }, { x: 304, y: 12, w: 40, h: 216 }, { x: 12, y: 372, w: 336, h: 40 }];
  for (const code of ["ATL", "DFW", "JFK", "SFO", "DXB", "LHR", "MEX"]) {
    const all = pinsAt(code);
    const v = fitView(all.map((p) => [p.x, p.y]), 0, 50, phone, 20, 400);
    for (const heading of [0, 90, 180, 270])
      for (const chosen of all) {
        const space = new Space(phone.width, phone.height);
        for (const c of cards) space.takePanel(c.x, c.y, c.w, c.h);
        const turned = { ...v, heading };
        const pins = all.map((p) => ({ ...p, selected: p === chosen }));
        const placed = placeMarks({ pins, you: null, way: [], nameAll: false }, turned, phone, space).pins;
        const where = `${code} facing ${heading}, ${chosen.id} chosen`;
        const inTheOpen = all.filter((p) => {
          const g = project(turned, phone, p.x, p.y);
          const isOver = (c: Rect, margin: number) => g.x > c.x - margin && g.x < c.x + c.w + margin && g.y > c.y - margin && g.y < c.y + c.h + margin;
          return isOver({ x: 0, y: 0, w: phone.width, h: phone.height }, -13) && !cards.some((c) => isOver(c, 1));
        });
        for (const p of inTheOpen) assert.ok(placed.some((q) => q.id === p.id), `${where}: ${p.id} has no pin`);
        const its = placed.find((p) => p.id === chosen.id);
        placed.forEach((p, i) => {
          for (const q of placed.slice(i + 1)) assert.ok(!overlap(badge(p), badge(q)), `${where}: ${p.id} covers ${q.id}`);
          if (its?.nameAt && p !== its) assert.ok(!overlap(badge(p), { ...its.nameAt, w: 130, h: 24 }), `${where}: ${p.id} covers the chosen name`);
        });
      }
  }
});

test("a lounge off the map or under a card has no pin, but the chosen one keeps its own as long as it can", () => {
  const middle = project(above, phone, 0, 0);
  const onTop: Rect = { x: middle.x - 20, y: middle.y - 10, w: 40, h: 20 };
  assert.equal(place(phone, { pins: [pin("other", 0, 0)] }, [onTop]).pins.length, 0, "under a card");
  assert.equal(place(phone, { pins: [pin("chosen", 0, 0, true)] }, [onTop]).pins.length, 1, "chosen, under a card");
  const justAbove: Rect = { x: middle.x - 140, y: middle.y - 60, w: 280, h: 56 };
  const [beside] = place(phone, { pins: [pin("other", 0, 0)] }, [justAbove]).pins;
  assert.ok(beside && !overlap(badge(beside), justAbove), "right below a card, its pin is clear of it");
  const nearTheEdge: Rect = { x: middle.x + 6, y: 12, w: phone.width - middle.x - 18, h: phone.height - 24 };
  const [x, y] = groundAt(above, phone, phone.width - 6, middle.y)!;
  assert.equal(place(phone, { pins: [pin("other", x, y)] }, [nearTheEdge]).pins.length, 0, "in the strip between a card and the map's edge");
  const [, southOfTheMap] = groundAt(above, phone, middle.x, phone.height + 40)!;
  assert.equal(place(phone, { pins: [pin("other", 0, southOfTheMap)] }).pins.length, 0, "just off the map");
  assert.equal(place(phone, { pins: [pin("chosen", 0, southOfTheMap, true)] }).pins.length, 1, "chosen, just off the map");
});

test("pins don't jump from side to side while the map turns", () => {
  const pins = pinsAt("ATL");
  assert.ok(pins.length > 8);
  const jumps = (last?: Map<string, number>) => {
    let before = new Map<string, number>();
    let n = 0;
    for (let heading = 0; heading <= 60; heading++) {
      const placed = placeMarks({ pins, you: null, way: [], nameAll: false, lastSpots: last }, { x: 0, y: 0, dist: 5000, heading, tilt: 50 }, wide, new Space(wide.width, wide.height)).pins;
      const sides = new Map(placed.map((p) => [p.id, Math.round((p.x - p.footX) / 32)]));
      for (const [id, side] of sides) if (before.has(id) && before.get(id) !== side) n++;
      before = sides;
    }
    return n;
  };
  const [free, kept] = [jumps(), jumps(new Map())];
  assert.ok(kept < free / 2, `${kept} jumps where there'd be ${free}`);
});

test("a button about a spot stays on the map, clear of the cards and other buttons", () => {
  const f = phone;
  const size = { w: 190, h: 44 };
  const buttons: Rect = { x: f.width - 54, y: 0, w: 54, h: 236 };
  const put = (x: number, y: number) => {
    const space = new Space(f.width, f.height);
    for (const c of [card, buttons]) space.takePanel(c.x, c.y, c.w, c.h);
    return placePopup({ x, y, depth: 100 }, size, f, space);
  };
  for (let x = 4; x < f.width - 54; x += 7)
    for (let y = 12; y < f.height; y += 14) {
      const at = put(x, y)!;
      const r = { ...at, ...size };
      assert.ok(at.x >= 2 && at.y >= 2 && at.x + size.w <= f.width - 2 && at.y + size.h <= f.height - 2, `${x},${y}: on the map`);
      assert.ok(!overlap(r, card) && !overlap(r, buttons), `${x},${y}: clear of the card and the buttons`);
      assert.ok(at.y + size.h <= y - 6 || at.y >= y + 6, `${x},${y}: beside its spot, not over it`);
    }
  assert.equal(put(-20, 200), null, "gone with its spot");
});

function touchpad({ fullScreen = false, flat = false, pageIsScrolling = false } = {}) {
  const on = new Map<string, ((e: unknown) => void)[]>();
  const held = new Set<number>();
  const el = {
    style: { cursor: "" },
    addEventListener: (type: string, fn: (e: unknown) => void) => on.set(type, [...(on.get(type) ?? []), fn]),
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    setPointerCapture: (id: number) => held.add(id),
    releasePointerCapture: (id: number) => held.delete(id),
    hasPointerCapture: (id: number) => held.has(id),
  };
  const map = { closest: () => null };
  const aPin = { closest: (q: string) => (q.includes("data-map-pin") || q.includes("button") ? {} : null) };
  const calls: string[] = [];
  const letGoAt: Speed[] = [];
  let v: View = { ...above };
  const host: GestureHost = {
    view: () => v,
    frame: () => wide,
    aim: () => v,
    onView: (n) => ((v = clampView(n)), calls.push("view")),
    onAim: (n) => ((v = clampView(n)), calls.push("aim")),
    onHold: () => {},
    onLetGo: (speed) => letGoAt.push(speed),
    onTap: () => calls.push("tap"),
    pageIsScrolling: () => pageIsScrolling,
    fullScreen: () => fullScreen,
    flat: () => flat,
  };
  attachGestures(el as unknown as HTMLElement, host);
  type PointerFields = Partial<Pick<PointerEvent & WheelEvent, "pointerType" | "pointerId" | "button" | "buttons" | "isPrimary" | "ctrlKey" | "metaKey" | "deltaY" | "timeStamp"> & { scale: number }>;
  const mouse = { isPrimary: true, pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, target: map, cancelable: true, timeStamp: 0, deltaMode: 0, DOM_DELTA_LINE: 1 };
  const send = (type: string, x: number, y: number, o: PointerFields & { target?: unknown; touches?: unknown[] } = {}) => {
    let stopped = false;
    const e = { ...mouse, type, clientX: x, clientY: y, preventDefault: () => (stopped = true), stopPropagation: () => {}, ...o };
    for (const fn of on.get(type) ?? []) fn(e);
    return stopped;
  };
  return { send, pageStops: () => (pageIsScrolling = false), letGoAt, calls, pin: aPin, held, now: () => v };
}

test("a drag can start on a lounge's pin without choosing it, and a click there is only the pin's", () => {
  const { send, calls, pin: p, held } = touchpad();
  send("pointerdown", 300, 300, { target: p });
  assert.equal(held.size, 0, "a press isn't taken from the pin");
  send("pointermove", 340, 320, { target: p });
  assert.ok(calls.includes("view"), "the map moves");
  assert.equal(held.size, 1);
  send("pointerup", 340, 320, { target: p, buttons: 0 });
  assert.ok(send("click", 340, 320, { target: p }), "and the pin isn't clicked");
  const again = touchpad();
  again.send("pointerdown", 300, 300, { target: again.pin });
  again.send("pointerup", 301, 300, { target: again.pin, buttons: 0 });
  assert.ok(!again.send("click", 301, 300, { target: again.pin }), "a click on the pin gets through");
  assert.deepEqual(again.calls, [], "and doesn't tap the map under it");
});

test("two fingers move the map even when one is on a pin", () => {
  const { send, calls, pin: p } = touchpad();
  const touch = { pointerType: "touch" };
  send("pointerdown", 300, 300, { ...touch, target: p, pointerId: 1 });
  send("pointerdown", 420, 300, { ...touch, pointerId: 2, isPrimary: false });
  for (let i = 1; i <= 6; i++) {
    send("pointermove", 300 - 6 * i, 300, { ...touch, target: p, pointerId: 1 });
    send("pointermove", 420 + 6 * i, 300, { ...touch, pointerId: 2 });
  }
  assert.ok(calls.includes("view"), calls.join());
  send("pointerup", 264, 300, { ...touch, target: p, pointerId: 1 });
  send("pointermove", 457, 301, { ...touch, pointerId: 2 });
  send("pointermove", 470, 330, { ...touch, pointerId: 2 });
  send("pointerup", 470, 330, { ...touch, pointerId: 2 });
  assert.ok(!calls.includes("tap"), "lifting two fingers isn't a tap");
});

test("a mouse button let go of outside the map ends the drag", () => {
  const { send, calls, pin: p } = touchpad();
  send("pointerdown", 300, 300, { target: p });
  send("pointermove", 360, 300, { target: p, buttons: 0 });
  send("pointermove", 420, 300, { buttons: 0 });
  assert.deepEqual(calls, []);
});

test("the right button, or Ctrl, turns and tilts the map where it stands; flat, it only moves", () => {
  const drag = (how: { button?: number; ctrlKey?: boolean }, flat: boolean) => {
    const { send, now } = touchpad({ flat });
    send("pointerdown", 300, 300, how);
    send("pointermove", 340, 270, how);
    return now();
  };
  for (const how of [{ button: 2 }, { ctrlKey: true }]) {
    const turned = drag(how, false);
    assert.ok(turned.heading !== above.heading && turned.tilt > above.tilt);
    assert.deepEqual([turned.x, turned.y], [above.x, above.y]);
    const moved = drag(how, true);
    assert.deepEqual([moved.heading, moved.tilt], [above.heading, above.tilt]);
    assert.ok(moved.x !== above.x);
  }
});

test("a trackpad pinch in Safari zooms the map under the pointer, and fingers on a touchscreen don't count twice", () => {
  const pinch = ({ send }: ReturnType<typeof touchpad>, scales: number[]) => {
    assert.ok(send("gesturestart", 400, 260, { scale: 1 }), "the page doesn't zoom");
    for (const scale of scales) assert.ok(send("gesturechange", 400, 260, { scale }));
  };
  const trackpad = touchpad();
  const underPointer = groundAt(trackpad.now(), wide, 400, 260)!;
  pinch(trackpad, [1.2, 1.6, 2]);
  assert.ok(Math.abs(trackpad.now().dist / above.dist - 0.5) < 1e-9, "twice as close");
  const [x, y] = groundAt(trackpad.now(), wide, 400, 260)!;
  assert.ok(Math.hypot(x - underPointer[0], y - underPointer[1]) < 0.01, "around the pointer");
  pinch(trackpad, [0.8, 0.5]);
  assert.ok(Math.abs(trackpad.now().dist / above.dist - 1) < 1e-9, "and back");
  const screen = touchpad();
  for (const pointerId of [1, 2]) screen.send("pointerdown", 300 + 60 * pointerId, 260, { pointerType: "touch", pointerId, isPrimary: pointerId === 1 });
  pinch(screen, [1.2, 2]);
  assert.deepEqual(screen.calls, []);
});

test("the wheel zooms the map, but a page scroll that comes past the map goes on", (t) => {
  let now = 1000;
  t.mock.method(performance, "now", () => now);
  const wheel = { deltaY: -40 };
  const map = touchpad();
  assert.ok(map.send("wheel", 300, 300, wheel), "without a click first");
  assert.ok(map.now().dist < above.dist, "closer");
  const passing = touchpad({ pageIsScrolling: true });
  assert.ok(!passing.send("wheel", 300, 300, wheel), "the page keeps scrolling");
  passing.pageStops();
  now += 100;
  assert.ok(!passing.send("wheel", 300, 300, wheel), "also at the end of the page, while it's the same scroll");
  assert.deepEqual(passing.calls, []);
  now += 300;
  assert.ok(passing.send("wheel", 300, 300, wheel), "a new one is the map's");
  for (const how of [{ ctrlKey: true }, { metaKey: true }]) assert.ok(touchpad({ pageIsScrolling: true }).send("wheel", 300, 300, { ...wheel, ...how }), Object.keys(how)[0]);
});

test("two fingers zoom apart, turn with a twist, tilt side by side and move otherwise", () => {
  const twoFingers = (from: [number, number][], to: [number, number][], flat = false) => {
    const { send, now } = touchpad({ flat });
    const finger = (i: number) => ({ pointerType: "touch", pointerId: i + 1, isPrimary: i === 0 });
    from.forEach(([x, y], i) => send("pointerdown", x, y, finger(i)));
    for (let t = 1 / 32; t <= 1; t += 1 / 32) from.forEach(([x, y], i) => send("pointermove", x + (to[i][0] - x) * t, y + (to[i][1] - y) * t, finger(i)));
    return now();
  };
  const [side, up]: [number, number][][] = [[[300, 300], [400, 300]], [[300, 200], [400, 200]]];
  near(twoFingers(side, [[250, 300], [450, 300]]).dist, above.dist / 2, above.dist * 0.05, "twice as far apart");
  assert.ok(Math.abs(shortestTurn(above.heading, twoFingers(side, [[312, 268], [388, 332]]).heading)) > 20, "twisted");
  const tilted = twoFingers(side, up);
  assert.ok(tilted.tilt > above.tilt + 10, "side by side");
  near(tilted.dist, above.dist, above.dist * 0.01, "no closer");
  for (const moved of [twoFingers([[300, 60], [300, 590]], [[300, 20], [300, 550]]), twoFingers(side, up, true)]) {
    assert.equal(moved.tilt, above.tilt, "one over the other, or on a flat map");
    assert.ok(moved.y > above.y);
  }
});

test("one finger moves the map, not the page, in full screen or not", () => {
  for (const fullScreen of [false, true]) {
    const { send, calls, now } = touchpad({ fullScreen });
    const spot = groundAt(now(), wide, 300, 308)!;
    send("pointerdown", 300, 300, { pointerType: "touch" });
    assert.equal(send("touchstart", 300, 300, { touches: [{}] }), fullScreen, "a tap still closes what's open on the page");
    assert.ok(send("touchmove", 300, 340, { touches: [{}] }), "kept from the page");
    send("pointermove", 300, 340, { pointerType: "touch" });
    assert.deepEqual(calls, ["view"]);
    const p = project(now(), wide, ...spot);
    near(p.y, 340, 0.5, "under the finger");
  }
});

test("a finger whose lift the map never heard of doesn't turn the next one into a pinch", () => {
  const { send, now, pin: p } = touchpad();
  const touch = { pointerType: "touch" };
  send("pointerdown", 100, 100, { ...touch, target: p, pointerId: 1 });
  send("pointerdown", 300, 300, { ...touch, pointerId: 2 });
  for (let i = 1; i <= 10; i++) send("pointermove", 300 + 8 * i, 300, { ...touch, pointerId: 2 });
  assert.equal(now().dist, above.dist, "no zoom");
  assert.ok(now().x !== above.x, "it moves");
});

test("a uniform the engine sets is one the shaders have: WebGL says nothing about a name it doesn't know", () => {
  const glsl = [SOLID_VS(true), SOLID_FS, SHADOW_FS, LINE_VS, LINE_FS, DISC_VS, DISC_FS].join("\n");
  assert.deepEqual([...new Set([...glsl.matchAll(/uniform \w+ (\w+);/g)].map((m) => m[1]))].sort(), [...UNIFORMS].sort());
});

function engineWithoutPictures(t: TestContext, pixelRatio = 1) {
  let now = 1000;
  let frame: FrameRequestCallback | null = null;
  t.mock.method(performance, "now", () => now);
  globalThis.requestAnimationFrame = (fn) => ((frame = fn), 1);
  globalThis.cancelAnimationFrame = () => {};
  const gl = new Proxy({}, { get: () => () => ({}) });
  const canvas = { width: 0, height: 0, getContext: () => gl, addEventListener: () => {}, removeEventListener: () => {} };
  const frames: FrameInfo[] = [];
  const engine = MapEngine.create(canvas as unknown as HTMLCanvasElement, { onFrame: (info) => frames.push(info), still: false })!;
  engine.resize(wide, pixelRatio);
  engine.setAirport(airport([{ name: "Terminal 1", rings: [box(-20, -300, 20, 20)] }]), null);
  engine.setRoute({ segments: [{ mode: "walk", pts: [[0, 0], [0, -252]] }], start: [0, 0], end: [0, -252], startAt: "gate" }, [0, -252]);
  const run = (count: number, frameMs: number | (() => number)) => {
    for (let i = 0; i < count && frame; i++) {
      now += typeof frameMs === "number" ? frameMs : frameMs();
      const draw = frame;
      frame = null;
      draw(now);
    }
  };
  return { engine, canvas, frames, run };
}

test("the preview waits at each pause, rests at the lounge and then is over", (t) => {
  const { engine, frames, run } = engineWithoutPictures(t);
  const ends: string[] = [];
  engine.playWalk([0.5], (how) => ends.push(how));
  run(2000, 10);
  const walked = frames.filter((f) => f.walkAt !== null);
  const paused = walked.filter((f) => f.pauseIndex === 0);
  near(paused[0].walkAt!, 126, 0.01, "halfway");
  near(paused.length * 10, 2500, 20, "ms at the pause");
  near(walked.length * 10, 6000 + 2500 + 1300, 50, "ms from the start to the end of the rest");
  assert.deepEqual(ends, ["over"]);
});

test("the preview keeps you in the middle of the map, also up on a train's arc", (t) => {
  const { engine, frames, run } = engineWithoutPictures(t);
  engine.resize(phone, 1);
  engine.setRoute({ segments: [{ mode: "walk", pts: [[0, 0], [0, -40]] }, { mode: "train", pts: [[0, -40], [0, -1140]] }, { mode: "walk", pts: [[0, -1140], [0, -1180]] }], start: [0, 0], end: [0, -1180], startAt: "gate" }, [0, -1180]);
  const { path } = engine;
  assert.ok(Math.max(...path.map((p) => p.y)) > 40, "the arc is high");
  engine.playWalk([], () => {});
  run(4000, 16);
  const walked = frames.filter((f) => f.walkAt !== null);
  assert.ok(walked.length > 1000);
  const [cx, cy] = freeCenter(phone);
  for (const f of walked) {
    const you = alongRoute(path, f.walkAt!)!;
    const p = project(f.view, f.frame, you.x, you.z, you.y * f.heightScale);
    near(p.x, cx, 4, `across, ${Math.round(f.walkAt!)} m on`);
    near(p.y, cy, 45, `down, ${Math.round(f.walkAt!)} m on`);
  }
});

test("a preview ends once, whatever takes the camera, also before it has flown to its start", (t) => {
  const { engine, frames, run } = engineWithoutPictures(t);
  const ends: string[] = [];
  const play = (name: string) => engine.playWalk([], (how) => ends.push(`${name} ${how}`));
  play("first");
  run(5, 10);
  play("second");
  assert.deepEqual(ends, ["first cameraTaken"]);
  engine.setView(view);
  play("third");
  engine.stopWalk();
  assert.deepEqual(ends, ["first cameraTaken", "second cameraTaken", "third over"]);
  run(500, 10);
  assert.ok(!engine.walking && frames.every((f) => f.walkAt === null), "none ever starts");
});

test("a slow graphics chip draws fewer pixels while the map moves, and a sharp picture once it stands still", (t) => {
  const { engine, canvas, run } = engineWithoutPictures(t, 2);
  const sharpness = () => canvas.width / wide.width;
  const move = (frames: number, ms: number | (() => number)) => {
    for (let i = 0; i < frames; i++) {
      engine.setView({ ...view, x: i });
      run(1, ms);
    }
  };
  const byPixels = (msWhenSharp: number) => () => (msWhenSharp * sharpness() ** 2) / 4;
  run(300, 16);
  move(60, 16);
  assert.equal(sharpness(), 2, "fast enough");
  run(1, 500);
  assert.equal(sharpness(), 2, "a rest between frames isn't slow drawing");
  move(60, byPixels(36));
  assert.equal(sharpness(), 1.5, "as sharp as it can be and still smooth");
  run(40, 16);
  assert.equal(sharpness(), 2, "standing still");
  move(2, 16);
  assert.equal(sharpness(), 1.5, "moving again");
});

test("where fewer pixels don't help, the map stays sharp", (t) => {
  const { engine, canvas, run } = engineWithoutPictures(t, 2);
  run(200, 16);
  for (let i = 0; i < 80; i++) {
    engine.setView({ ...view, x: i });
    run(1, 33);
  }
  assert.equal(canvas.width / wide.width, 2, "a phone that saves power draws 30 frames a second at any size");
});

test("a phone that gets slower while the sharpness is being judged still ends up with fewer pixels", (t) => {
  const { engine, canvas, run } = engineWithoutPictures(t, 2);
  const sharpness = () => canvas.width / wide.width;
  run(200, 16);
  for (let i = 0; i < 200; i++) {
    engine.setView({ ...view, x: i });
    run(1, () => ((i < 26 ? 30 : 120) * sharpness() ** 2) / 4 + 15);
  }
  assert.equal(sharpness(), 1);
});

const steps = (frames: readonly FrameInfo[], part: (v: View) => number) => frames.slice(1).map((f, i) => part(f.view) - part(frames[i].view));

test("zooming with the wheel is spread over frames and keeps the spot under the pointer", (t) => {
  const { engine, frames, run } = engineWithoutPictures(t);
  run(300, 16);
  engine.setView(view);
  run(1, 16);
  frames.length = 0;
  const spot = groundAt(view, wide, 500, 400)!;
  const to = zoomAt(view, wide, 0.7, 500, 400);
  engine.easeTo(to);
  assert.deepEqual(engine.aim, clampView(to));
  run(80, 16);
  assert.deepEqual(engine.view, clampView(to), "gets there");
  for (const step of steps(frames, (v) => Math.log(v.dist))) assert.ok(step <= 0 && step > Math.log(0.7) * 0.25, `a step of ${step}`);
  for (const f of frames) {
    const p = project(f.view, wide, ...spot);
    near(p.x, 500, 0.5, "across");
    near(p.y, 400, 0.5, "down");
  }
});

test("a key held down moves the map all the while", (t) => {
  const { engine, frames, run } = engineWithoutPictures(t);
  run(300, 16);
  engine.setView(view);
  run(1, 16);
  frames.length = 0;
  for (let i = 0; i < 30; i++) {
    engine.easeTo({ ...engine.aim, x: engine.aim.x + 20 });
    run(2, 16);
  }
  const moved = steps(frames, (v) => v.x).slice(12);
  assert.ok(Math.min(...moved) > 7 && Math.max(...moved) < 13, `${Math.min(...moved)} to ${Math.max(...moved)} m a frame`);
});

test("let go while moving, the map glides to a stop, unless you touch it again or want less motion", (t) => {
  const { engine, frames, run } = engineWithoutPictures(t);
  run(300, 16);
  engine.setView(view);
  run(1, 16);
  frames.length = 0;
  engine.glide({ x: 300, y: 0, zoom: 0, heading: 0 });
  run(200, 16);
  const moved = steps(frames, (v) => v.x);
  moved.slice(1).forEach((m, i) => assert.ok(m >= 0 && m <= moved[i] + 1e-9, "slower and slower"));
  near(engine.view.x - view.x, 300 * 0.3, 3, "metres on");
  engine.glide({ x: 300, y: 0, zoom: 0, heading: 0 });
  run(3, 16);
  const { x } = engine.view;
  engine.hold();
  run(20, 16);
  assert.equal(engine.view.x, x);
  engine.glide({ x: 1e7, y: 0, zoom: 900, heading: 0 });
  run(200, 16);
  assert.ok(engine.view.dist < view.dist * 3, "however fast the flick");
});

test("however far, easing gets a whole share closer, zooming around one spot", () => {
  const to = zoomAt(view, wide, 0.5, 100, 500);
  const there = approach(view, to, 1);
  for (const k of ["x", "y", "dist", "heading", "tilt"] as const) near(there[k], to[k], 1e-6, k);
  const spot = groundAt(view, wide, 100, 500)!;
  const p = project(approach(view, to, 0.4), wide, ...spot);
  near(p.x, 100, 0.01, "across");
  near(p.y, 500, 0.01, "down");
});

test("a flick tells how fast the map went, a finger that stopped first doesn't", () => {
  let now = 1000;
  const flick = (waitMs: number) => {
    const { send, letGoAt } = touchpad({ fullScreen: true });
    const touch = () => ({ pointerType: "touch", timeStamp: now });
    send("pointerdown", 300, 300, touch());
    for (let i = 1; i <= 8; i++) {
      now += 16;
      send("pointermove", 300 - 12 * i, 300, touch());
    }
    now += waitMs;
    send("pointerup", 204, 300, touch());
    return letGoAt;
  };
  const [speed] = flick(8);
  assert.ok(speed, "let go");
  near(Math.hypot(speed.x, speed.y) / metersPerPixel(above, wide), 750, 150, "pixels a second");
  assert.equal(flick(200).length, 0, "stopped");
});

test("names on the map are short, and no two areas of an airport share one", () => {
  assert.equal(shortZoneName("Terminal 4, Concourse A"), "Concourse A");
  assert.equal(shortZoneName("Terminal 1, gates 10–38"), "T1 gates 10–38");
  assert.equal(shortZoneName("Terminal B, gates B40–B49"), "Gates B40–B49");
  assert.equal(shortZoneName("Tom Bradley International Terminal"), "Tom Bradley Intl");
  for (const [code, nav] of Object.entries(airportNav)) {
    const names = [...zoneLabels(nav.zones).values()];
    assert.equal(new Set(names).size, names.length, `${code}: ${names.join(", ")}`);
    for (const n of names) assert.ok(n.length > 0 && n.length <= 40, `${code}: "${n}"`);
  }
  assert.deepEqual([...zoneLabels(airportNav.LHR.zones).values()].filter((n) => /gates/.test(n)), ["T2 B gates", "T5 B gates", "T5 C gates"]);
});
