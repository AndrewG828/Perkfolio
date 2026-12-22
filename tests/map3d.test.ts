import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { clampView, fitView, freeCenter, groundAt, metersPerPixel, mixView, project, routeHeading, turn, viewProjection, type Frame, type View } from "../src/frontend/features/lounges/map3d/camera";
import { alongRoute, inRing, lengthOf, routeMesh, shapesOf, terminalMesh, terminalShapes, VERTEX_BYTES, type MeshData } from "../src/frontend/features/lounges/map3d/geometry";
import { dragTo, turnAt, zoomAt } from "../src/frontend/features/lounges/map3d/gestures";
import { placePins, PIN_R, Space, type PinSpec } from "../src/frontend/features/lounges/map3d/overlay";
import { shortZoneName, zoneLabels } from "../src/frontend/features/lounges/map-labels";
import { airportNav } from "../src/shared/data/airport-nav";
import type { AirportMapData } from "../src/shared/lib/airport-map";

const wide: Frame = { width: 820, height: 600, pad: { top: 92, right: 58, bottom: 58, left: 22 } };
const phone: Frame = { width: 358, height: 420, pad: { top: 92, right: 50, bottom: 58, left: 12 } };
const view: View = { x: 120, y: -40, dist: 700, heading: 35, tilt: 54 };
const near = (a: number, b: number, tolerance: number, why: string) => assert.ok(Math.abs(a - b) <= tolerance, `${why}: ${a} is not ${b}`);

// --- The camera -------------------------------------------------------------------------------------------------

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
    near(turn(v.heading, turned.heading), 40, 0.01, "turned");
    near(project(turned, wide, ...from).x, 300, 0.5, "turned x");
  }
});

test("views stay in range and move the short way round", () => {
  assert.deepEqual(clampView({ x: 0, y: 0, dist: 1, heading: -10, tilt: 90 }), { x: 0, y: 0, dist: 90, heading: 350, tilt: 66 });
  assert.equal(turn(350, 10), 20);
  assert.equal(turn(10, 350), -20);
  const half = mixView({ ...view, heading: 350 }, { ...view, heading: 10 }, 0.5);
  near(Math.abs(turn(half.heading, 0)), 0, 0.01, "through north");
});

// --- The terminals ------------------------------------------------------------------------------------------------

/** Total area and lowest upward tilt of a flat mesh's triangles. */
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
  // A wall is two triangles per straight stretch: four outside and four round the courtyard.
  assert.equal(m.walls.indices.length / 6, 8);
});

test("there's no wall where one building opens into the next", () => {
  const apart = terminalMesh(airport([{ name: "A", rings: [box(0, 0, 100, 40)] }, { name: "B", rings: [box(200, 0, 300, 40)] }]));
  const joined = terminalMesh(airport([{ name: "A", rings: [box(0, 0, 100, 40)] }, { name: "B", rings: [box(100, 0, 200, 40)] }]));
  assert.equal(apart.walls.indices.length / 6, 8);
  assert.equal(joined.walls.indices.length / 6, 6, "the two facing walls are gone");
});

test("every airport's terminals make a sound mesh", () => {
  for (const code of Object.keys(airportNav)) {
    const data: AirportMapData = JSON.parse(readFileSync(join(__dirname, "..", "public", "airport-maps", `${code}.json`), "utf8"));
    const m = terminalMesh(data);
    const want = terminalShapes(data).flat().reduce((s, x) => s + ringArea(x.outer) - x.holes.reduce((h, r) => h + ringArea(r), 0), 0);
    const got = flatArea(m.floors);
    assert.ok(Math.abs(got.area - want) < 0.02 * want, `${code}: floors cover ${Math.round(got.area)} m², not ${Math.round(want)}`);
    assert.ok(got.facingUp, `${code}: a floor faces down`);
    assert.equal(m.floorRanges.length, data.terminals.length, code);
    for (const part of [m.floors, m.walls, m.skirt, m.shade]) {
      const n = part.vertices.byteLength / VERTEX_BYTES;
      assert.ok(part.indices.every((i) => i < n), `${code}: an index past the end`);
      const f = new Float32Array(part.vertices);
      for (let i = 0; i < n; i++) assert.ok(Number.isFinite(f[i * 5]) && Number.isFinite(f[i * 5 + 1]) && Number.isFinite(f[i * 5 + 2]), `${code}: a corner isn't a number`);
    }
  }
});
const ringArea = (r: readonly [number, number][]) => Math.abs(r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0)) / 2;

// --- The route ----------------------------------------------------------------------------------------------------

test("the line runs from you to the lounge: walks on the floor, rides over it", () => {
  const mesh = routeMesh([
    { mode: "walk", pts: [[0, 0], [100, 0], [100, 60]] },
    { mode: "train", pts: [[100, 60], [500, 60], [900, 60]] },
    { mode: "walk", pts: [[900, 60], [900, 160]] },
  ]);
  assert.deepEqual(mesh.parts.map((p) => p.mode), ["walk", "train", "walk"]);
  const [first, last] = [mesh.path[0], mesh.path[mesh.path.length - 1]];
  assert.deepEqual([first.x, first.z, first.at], [0, 0, 0]);
  assert.deepEqual([last.x, last.z], [900, 160]);
  near(last.at, mesh.length, 0.01, "length");
  near(mesh.length, 1060, 15, "rounded corners cut a little off");
  assert.ok(mesh.path.filter((p) => p.mode === "walk").every((p) => p.y === 0), "walks stay on the floor");
  assert.ok(alongRoute(mesh.path, 300)!.y > 10, "the train is up in the air between stations");
  near(alongRoute(mesh.path, mesh.parts[1].from + 400)!.y, 0, 1, "and down at the stop between");
  near(alongRoute(mesh.path, 40)!.heading, 90, 1, "heading east");
  near(alongRoute(mesh.path, mesh.length - 20)!.heading, 180, 1, "heading south");
  for (let i = 1; i < mesh.path.length; i++) assert.ok(mesh.path[i].at >= mesh.path[i - 1].at, "meters only go up");
  near(lengthOf([[0, 0], [3, 4], [3, 10]]), 11, 1e-9, "lengthOf");
  assert.equal(alongRoute([], 5), null);
});

// --- What's written over it ---------------------------------------------------------------------------------------

const pin = (id: string, x: number, y: number, selected = false): PinSpec => ({ id, x, y, selected, label: { w: 130, h: 24 } });
const badge = (p: { x: number; y: number; r: number }) => ({ left: p.x - p.r, top: p.y - p.r, w: 2 * p.r, h: 2 * p.r });
const overlap = (a: ReturnType<typeof badge>, b: ReturnType<typeof badge>) => Math.min(a.left + a.w, b.left + b.w) - Math.max(a.left, b.left) > 6 && Math.min(a.top + a.h, b.top + b.h) - Math.max(a.top, b.top) > 6;

test("pins never cover each other or the cards, and the chosen lounge always has one", () => {
  const flat: View = { x: 0, y: 0, dist: 800, heading: 0, tilt: 50 };
  for (const f of [wide, phone]) {
    // Lounges on top of each other, as in a busy concourse.
    const pins = [pin("chosen", 10, 0, true), ...Array.from({ length: 14 }, (_, i) => pin(`p${i}`, (i % 5) * 14 - 30, Math.floor(i / 5) * 16 - 20))];
    const space = new Space(f.width, f.height);
    const card = { left: 0, top: 0, w: 300, h: 90 };
    space.take(card.left, card.top, card.w, card.h);
    const placed = placePins(pins, flat, f, space, true);
    assert.equal(placed[0].id, "chosen");
    assert.ok(placed.length > 1, "others show too");
    placed.forEach((p, i) => {
      assert.ok(!overlap(badge(p), card), `${p.id} is under the card`);
      for (const q of placed.slice(i + 1)) {
        assert.ok(!overlap(badge(p), badge(q)), `${p.id} covers ${q.id}`);
        if (p.name) assert.ok(!overlap({ left: p.name.x, top: p.name.y, w: 130, h: 24 }, badge(q)), `${p.id}'s name covers ${q.id}`);
      }
      assert.ok(p.y <= p.gy - p.r, `${p.id} stands above its spot`);
    });
  }
});

test("the chosen lounge's name moves to where there's room, or is left off rather than hidden behind a card", () => {
  const flat: View = { x: 0, y: 0, dist: 800, heading: 0, tilt: 50 };
  const f = phone;
  const g = project(flat, f, 0, 0);
  const place = (cards: [number, number, number, number][]) => {
    const space = new Space(f.width, f.height);
    for (const c of cards) space.take(...c);
    return placePins([pin("chosen", 0, 0, true)], flat, f, space, true)[0];
  };
  const free = place([]);
  assert.ok(free.name && free.name.x > free.x, "beside the badge when it can");
  // Both sides taken at every height it could be raised to: below its foot.
  const boxed = place([[0, 0, f.width / 2 - 24, g.y], [f.width / 2 + 24 - 20, 0, f.width / 2, g.y]]);
  if (boxed.name) assert.ok(boxed.name.y > g.y - 1 || boxed.name.y + 24 <= boxed.y - boxed.r, "clear of what's there");
  const nowhere = place([[0, 0, f.width, f.height]]);
  assert.equal(nowhere.name, null);
  assert.equal(nowhere.id, "chosen", "its pin still shows");
  assert.ok(PIN_R > 8);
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

test("a point is in a ring or it isn't", () => {
  assert.ok(inRing([5, 5], box(0, 0, 10, 10)));
  assert.ok(!inRing([15, 5], box(0, 0, 10, 10)));
});
