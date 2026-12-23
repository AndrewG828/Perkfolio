import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { airportNav, type AirportNav, type NavLink } from "../src/shared/data/airport-nav";
import { gatesNamed } from "../src/shared/lib/gate-refs";
import { gateOf, loungesAt } from "../src/shared/lib/lounge-access";
import { closestOnSegment, distance, lengthOf, pointAlong, type Pt } from "../src/shared/lib/map-geometry";
import { measureRoute, rankMeasured, type MeasuredRoute } from "../src/shared/lib/measured-route";
import { isBeforeSecurity, joins, rankingTier, parseGate, sharePublicHall, WALK_METERS_PER_MINUTE, zoneForLounge, zonesForGate, type Origin, type ParsedGate } from "../src/shared/lib/wayfinding";
import { cellAt, cellCenter, isWalkable, rasterize, terminalHoles, terminalRings, visible, walkGrid, type WalkGrid } from "../src/shared/lib/walkable";
import { gateNodes, gatePoint, gatesOnWay, isInZone, loungePoint, originGeometry, placeAt, prepareMapStep, trainStations, zoneAt, zoneMarkers, type AirportMapData, type RouteGeometry } from "../src/shared/lib/airport-map";

/**
 * Every pre-built airport map with wayfinding data, from security, from each zone, from every gate OSM has (each
 * gate to a few lounges, so it stays quick) and from every lounge's gate (some of which OSM lacks): the start is in
 * the zone you said, well inside the building (not in a jet bridge or a gate's stub); walks stay inside the buildings
 * (and, but for the seams between buildings drawn apart, inside their real outlines) as clean polylines down the
 * middle of the concourses, not along their walls; trains stop only at stations; buses and trips outside security
 * keep off the buildings between their stops, and a walk never runs back over one it leaves or meets, or turns
 * straight back before one; rides start and end apart from the You marker and the pin; a connector (a walkway the map
 * doesn't draw, like ORD's B–C tunnel) only joins zones that have a walkway between them, always in the same place;
 * and pins and zone middles sit well inside the buildings (as roomy as the building within 50 m allows), pins by
 * their gates.
 */

const dir = join(__dirname, "..", "public", "airport-maps");
/** Longest allowed connector: LAX's Midfield Satellite tunnel to Tom Bradley is about 280 m on the map. */
const MAX_CONNECTOR = 300;
const longestConnector = (walkway: NavLink | undefined) => (walkway?.via ? Math.max(MAX_CONNECTOR, walkway.minutes * WALK_METERS_PER_MINUTE) : MAX_CONNECTOR);

/** Points every ~2 m along a segment. */
const along = (a: Pt, b: Pt) => {
  const n = Math.max(1, Math.ceil(distance(a, b) / 2));
  return Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n] as Pt);
};

/**
 * Meters of a walk (from 12 m to 100 m along it from where it meets the ride) within 10 m of the ride's first 150 m
 * from there: a walk doubling back over the ride (a train run past the lounge, a trip outside security set off back
 * over the walk to the exit). `walk` and `ride` both start where they meet.
 */
function overRide(walk: Pt[], ride: Pt[]): number {
  const stops: Pt[] = [];
  for (let s = 0; s <= Math.min(150, lengthOf(ride)); s += 3) stops.push(pointAlong(ride, s));
  let m = 0;
  for (let s = 12; s <= Math.min(100, lengthOf(walk)); s += 2) {
    const q = pointAlong(walk, s);
    if (stops.slice(1).some((r, i) => closestOnSegment(q, stops[i], r).distance < 10)) m += 2;
  }
  return m;
}

function gateCorridor(g: WalkGrid, gate: Pt): number {
  const toRoomySpots = Array.from(g.room, (room, i) => (g.walk[i] && room >= 6 ? distance(gate, cellCenter(g, i)) : Infinity));
  return toRoomySpots.reduce((least, d) => Math.min(least, d), Infinity);
}

function walksOf(geo: RouteGeometry): Pt[][] {
  const walks: Pt[][] = [[]];
  for (const s of geo.segments) {
    if (s.mode === "walk" || s.mode === "connector" || s.mode === "seam") walks[walks.length - 1].push(...s.pts);
    else walks.push([]);
  }
  return walks;
}

function detourOf(g: WalkGrid, walk: Pt[], isAllowed: (p: Pt) => boolean): string | null {
  const total = lengthOf(walk);
  const isOpenBetween = (a: Pt, b: Pt) => visible(g, a, b, 6, (cell) => isAllowed(cellCenter(g, cell)), g.room);
  for (const stretch of [30, 60, 120, 240])
    for (let at = 0; at + stretch <= total; at += 10) {
      const [a, b] = [pointAlong(walk, at), pointAlong(walk, at + stretch)];
      if (distance(a, b) < 0.8 * stretch && isOpenBetween(a, b)) return `${stretch} m from ${a.map(Math.round)} to ${b.map(Math.round)}, ${Math.round(distance(a, b))} m away`;
    }
  return null;
}

/** The most room from the real outline within `r` meters of a point in its building (how wide the building is there). */
function roomNear(g: WalkGrid, p: Pt, r: number): number {
  const i = cellAt(g, p);
  const R = Math.ceil(r / g.cell);
  const [c0, r0] = [i % g.cols, Math.floor(i / g.cols)];
  let m = 0;
  for (let y = Math.max(0, r0 - R); y <= Math.min(g.rows - 1, r0 + R); y++)
    for (let x = Math.max(0, c0 - R); x <= Math.min(g.cols - 1, c0 + R); x++)
      if ((x - c0) ** 2 + (y - r0) ** 2 <= R * R && g.comp[y * g.cols + x] === g.comp[i]) m = Math.max(m, g.room[y * g.cols + x]);
  return m;
}

function inCorridor(g: WalkGrid, p: Pt): boolean {
  const i = cellAt(g, p);
  if (i < 0 || g.room[i] < roomNear(g, p, 12) - 1.5) return false;
  const [c0, r0] = [i % g.cols, Math.floor(i / g.cols)];
  const metersAway = (j: number) => Math.hypot((j % g.cols) - c0, Math.floor(j / g.cols) - r0) * g.cell;
  const isFloorRightHere = (j: number) => metersAway(j) <= g.room[i] + 4;
  const seen = new Set<number>();
  let waysOn = 0;
  const R = Math.ceil(60 / g.cell);
  for (let y = r0 - R; y <= r0 + R; y++)
    for (let x = c0 - R; x <= c0 + R; x++) {
      const todo = [y * g.cols + x];
      let size = 0;
      while (todo.length) {
        const j = todo.pop()!;
        if (seen.has(j) || !g.walk[j] || g.room[j] < 1 || metersAway(j) > 60 || isFloorRightHere(j)) continue;
        seen.add(j);
        size++;
        todo.push(j - 1, j + 1, j - g.cols, j + g.cols);
      }
      const squareMeters = size * g.cell ** 2;
      if (squareMeters >= 200) waysOn++;
    }
  return waysOn >= 2;
}

/** Degrees between two directions (0 the same way, 180 straight back). */
function angle(u: Pt, v: Pt): number {
  const [lu, lv] = [Math.hypot(u[0], u[1]), Math.hypot(v[0], v[1])];
  return lu && lv ? (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) * 180) / Math.PI : 0;
}

function runwaysCrossed(data: AirportMapData, pts: Pt[]): number {
  const side = (p: Pt, q: Pt, r: Pt) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const cross = (a: Pt, b: Pt, c: Pt, d: Pt) => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
  let crossed = 0;
  for (const runway of data.runways) for (let j = 1; j < runway.length; j++) for (let i = 1; i < pts.length; i++) if (cross(pts[i - 1], pts[i], runway[j - 1], runway[j])) crossed++;
  return crossed;
}

const GATES_IN_NO_ZONE: Record<string, RegExp> = { LAX: /^52[A-I]$/ };

function isSameGate(a: string, b: string): boolean {
  const [p, q] = [parseGate(a), parseGate(b)];
  return Boolean(p && q && p.number === q.number && (p.prefix === q.prefix || !p.prefix || !q.prefix));
}

function skippedGates(data: AirportMapData, nav: AirportNav, zone: string): ParsedGate[] {
  const byLetter = new Map<string, number[]>();
  for (const g of gatesOnWay(data, nav, [zone])) {
    const p = parseGate(g.label);
    if (p) byLetter.set(p.prefix, [...(byLetter.get(p.prefix) ?? []), p.number]);
  }
  const skipped: ParsedGate[] = [];
  for (const [prefix, numbers] of byLetter) {
    for (let n = Math.min(...numbers) + 1; n < Math.max(...numbers); n++) {
      const gate = parseGate(`${prefix}${n}`)!;
      const near = numbers.some((m) => Math.abs(m - n) <= 5);
      if (near && !numbers.includes(n) && zonesForGate(nav, gate).some((z) => z.id === zone)) skipped.push(gate);
    }
  }
  return skipped;
}

function checkGates(data: AirportMapData, nav: AirportNav) {
  for (const z of nav.zones) {
    for (const gate of skippedGates(data, nav, z.id)) {
      const { startAt } = originGeometry(data, nav, { kind: "gate", zone: z.id, gate })!;
      assert.notEqual(startAt, "zone", `the map skips gate ${gate.label}, but has gates right by it: You go by those, not in the middle of ${z.name}`);
    }
    for (const g of gatesOnWay(data, nav, [z.id])) {
      const p = parseGate(g.label);
      const lettersLeftOut = p && !p.prefix ? (z.gates ?? []).filter((r) => r.prefix && p.number >= (r.from ?? 0) && p.number <= (r.to ?? Infinity)) : [];
      for (const { prefix } of lettersLeftOut) {
        const found = gateNodes(data, nav, z.id, `${prefix}${p!.number}`);
        assert.ok(found.some((n) => n.x === g.x && n.y === g.y), `gate ${prefix}${p!.number} isn't found, though ${z.name} has a gate ${g.label} on the map`);
      }
    }
  }
  let tooFarOut = 0;
  for (const g of data.gates) {
    const named = gatesNamed(g.ref).map((p) => ({ p, zones: zonesForGate(nav, p) }));
    if (!named.length || named.some((x) => x.zones.length !== 1) || GATES_IN_NO_ZONE[data.code]?.test(g.ref)) continue;
    const here = placeAt(data, nav, [g.x, g.y]);
    if (!here) {
      tooFarOut++;
      continue;
    }
    const isInItsZone = named.some(({ p, zones: [z] }) => {
      const start = originGeometry(data, nav, { kind: "gate", zone: z.id, gate: p })?.start;
      const doZonesShareItsFloor = start && isInZone(data, nav, start, here.zone);
      return here.zone === z.id || doZonesShareItsFloor;
    });
    assert.ok(isInItsZone, `at gate ${g.ref} (${g.t}) you're in zone ${here.zone}, not ${named.map((x) => x.zones[0].id).join(" or ")}`);
  }
  assert.ok(tooFarOut <= 3, `${tooFarOut} gates on the map aren't in any terminal`);
}

function checkBuildings(data: AirportMapData, nav: AirportNav, g: WalkGrid) {
  const names = new Set(nav.zones.flatMap((z) => [z.name, ...(z.terminals ?? [])]));
  data.terminals.forEach(({ name }, i) => {
    if (!name || !names.has(name)) return;
    const floor = new Uint8Array(g.cols * g.rows);
    rasterize(g, terminalRings(data)[i], floor, 1, terminalHoles(data)[i]);
    const cells = Array.from(floor.keys()).filter((c) => floor[c] && g.walk[c]);
    const lost = cells.filter((c) => !zoneAt(data, nav, cellCenter(g, c))).length;
    assert.ok(lost <= 0.05 * cells.length, `${Math.round((100 * lost) / cells.length)}% of ${name} is in no zone`);
  });
}

function placesToStart(data: AirportMapData, nav: AirportNav): { origin: Origin; name: string }[] {
  const places: { origin: Origin; name: string }[] = [{ origin: { kind: "landside" }, name: "security" }];
  for (const z of nav.zones) {
    if (z.checkpoint) places.push({ origin: { kind: "landside", zone: z.id }, name: `before security at ${z.name}` });
    places.push({ origin: { kind: "gate", zone: z.id }, name: `@${z.id}` });
    const gates = gatesOnWay(data, nav, [z.id]).flatMap((g) => parseGate(g.label) ?? []).sort((a, b) => a.prefix.localeCompare(b.prefix) || a.number - b.number);
    const some = new Set([0, 0.25, 0.5, 0.75, 1].flatMap((share) => gates[Math.round(share * (gates.length - 1))] ?? []));
    for (const gate of some) places.push({ origin: { kind: "gate", zone: z.id, gate }, name: `gate ${gate.label}` });
  }
  return places;
}

const PASSED_WITHIN_METERS = 30;
const LOOK_EVERY_METERS = 2;

function passedAt(line: Pt[], from: number, to: number, spots: { x: number; y: number }[]): number {
  const farthestSeen = Math.hypot(PASSED_WITHIN_METERS, LOOK_EVERY_METERS / 2);
  for (let at = from; at <= to; at += LOOK_EVERY_METERS) {
    const p = pointAlong(line, at);
    if (spots.some((g) => distance(p, [g.x, g.y]) < farthestSeen)) return at;
  }
  return Infinity;
}

function isBetween(gate: ParsedGate, first: string, last: string): boolean {
  const sides = [first, last].map((label) => {
    const passed = parseGate(label);
    return passed?.prefix === gate.prefix ? Math.sign(passed.number - gate.number) : 0;
  });
  return sides[0] * sides[1] < 0;
}

function checkList(data: AirportMapData, nav: AirportNav, origin: Origin, name: string) {
  const list = rankMeasured(loungesAt(data.code).flatMap((l) => measureRoute(data, nav, origin, l) ?? []));
  const times = new Map<string, MeasuredRoute>();
  list.forEach((m, i) => {
    const where = `${name} → ${m.lounge.id}`;
    assert.ok(m.minutes >= 1 && m.steps.every((s) => Number.isInteger(s.minutes) && s.minutes >= 0), `${where}: whole minutes`);
    assert.equal(m.steps.reduce((sum, s) => sum + s.minutes, 0), m.minutes, `${where}: the steps add up to the total`);
    const before = list[i - 1];
    if (before && rankingTier(before.route) === rankingTier(m.route)) assert.ok(m.minutes + m.route.minutesBack >= before.minutes + before.route.minutesBack, `${where}: ${m.minutes} min, listed after ${before.lounge.id} with ${before.minutes}`);
    const line = m.geo.segments.flatMap((s) => s.pts);
    const total = lengthOf(line);
    if (!total) assert.ok(m.geo.start && m.geo.end && distance(m.geo.start, m.geo.end) < 25, `${where}: no way is drawn`);
    const gates = gatesOnWay(data, nav, m.route.zones);
    for (const s of m.steps) {
      assert.ok(s.span || !total || s.kind === "security", `${where}: "${s.text}" isn't on the map`);
      assert.ok(s.kind !== "walk" || s.meters! >= 15, `${where}: "${s.text}" is a step of its own for ${Math.round(s.meters ?? 0)} m`);
      const [, first, last] = /^Past gates (\S+) to (\S+)$/.exec(s.note ?? "") ?? [];
      if (!first) continue;
      const ends = [origin.kind === "gate" ? origin.gate : null, parseGate(gateOf(m.lounge) ?? "")];
      for (const own of ends) assert.ok(!own || !isBetween(own, first, last), `${where}: "${s.note}" from or to gate ${own?.label}`);
      const [a, b] = [first, last].map((label) => passedAt(line, s.span![0] * total, s.span![1] * total, gates.filter((g) => g.label === label)));
      assert.ok(a <= b + 25, `${where}: "${s.note}", but ${last} comes ${Math.round(a - b)} m before ${first}`);
    }
    const last = m.steps[m.steps.length - 1];
    if (last?.kind === "arrive" && last.span && m.steps.length > 1) {
      const from = last.span[0] * total;
      const zone = m.route.zones[m.route.zones.length - 1];
      const startsThere = [0, 5, 10, 15].some((more) => isInZone(data, nav, pointAlong(line, from + more), zone));
      assert.ok(total - from < 15 || startsThere, `${where}: "${last.text}" starts ${Math.round(total - from)} m away, before ${zone}`);
    }
    if (!m.approx) return;
    const side = /\b(?:east|west|north|south) side\b/i.exec(m.lounge.location ?? "")?.[0] ?? "anywhere";
    const area = `${m.lounge.terminal}, ${side}, ${m.lounge.beforeSecurity ? "before" : "past"} security`;
    const same = times.get(area) ?? m;
    assert.equal(m.exactMinutes, same.exactMinutes, `${where}: not as far as ${same.lounge.id}, whose spot in ${area} isn't known either`);
    times.set(area, same);
  });
}

const maps = readdirSync(dir)
  .map((f) => f.replace(/\.json$/, ""))
  .filter((code) => airportNav[code]);

test("there are pre-built maps to check", () => assert.ok(maps.length >= 10));

for (const code of maps) {
  test(`${code}: routes start where you are, stay inside the terminals down the middle, and never double back`, () => {
    const data: AirportMapData = JSON.parse(readFileSync(join(dir, `${code}.json`), "utf8"));
    const nav = airportNav[code];
    // Prepared in pieces small enough for idle callbacks (loose: the pieces are a few ms, but the tests run in parallel).
    let biggest = 0;
    for (let done = false; !done; ) {
      const t0 = performance.now();
      done = prepareMapStep(data, nav);
      biggest = Math.max(biggest, performance.now() - t0);
    }
    assert.ok(biggest < 100, `a prepare step took ${Math.round(biggest)} ms`);
    const g = walkGrid(data);
    assert.ok(g, "map has terminal outlines");
    // The real outlines (the walkable grid is a cell wider all round).
    const inside = new Uint8Array(g.cols * g.rows);
    terminalRings(data).forEach((rs, i) => rasterize(g, rs, inside, 1, terminalHoles(data)[i]));
    const inOutline = (p: Pt) => inside[cellAt(g, p)] === 1;
    /** Well inside the building: as far from the real wall as `want` meters, or nearly as far as it's wide there. */
    const wellInside = (p: Pt, want: number, r: number) => isWalkable(g, p) && g.room[cellAt(g, p)] >= Math.min(want, roomNear(g, p, r) - 2);

    const lounges = loungesAt(code);
    for (const l of lounges) {
      const p = loungePoint(data, nav, l);
      // As roomy as the building within 50 m allows: never in a jet bridge or a gate's stub off the concourse.
      assert.ok(p && wellInside(p, 6, 50), `${l.id} pin at ${p} is on a wall, in a stub or outside`);
      // By its gate, when the gate is on the map.
      const gate = gateOf(l);
      const zone = zoneForLounge(nav, l);
      const at = gate && zone ? gatePoint(data, nav, zone, gate) : null;
      const isDownALongCorridor = at && distance(p, at) > 60 && gateCorridor(g, at) > 50;
      if (at && !isDownALongCorridor) assert.ok(distance(p, at) <= 60, `${l.id} is ${Math.round(distance(p, at))} m from gate ${gate}`);
      const same = gate && zone ? gatesOnWay(data, nav, [zone.id]).filter((n) => isSameGate(n.label, gate)) : [];
      const off = Math.min(...same.map((n) => distance(p, [n.x, n.y])));
      assert.ok(!same.length || off <= 60 || (isDownALongCorridor && off <= gateCorridor(g, at) + 15), `${l.id} is ${Math.round(off)} m from ${same[0]?.label}, the map's gate ${gate}`);
    }
    for (const m of zoneMarkers(data, nav)) {
      assert.ok(wellInside(m.p, 8, 20), `${m.zone.id} middle at ${m.p} is on a wall or outside`);
      assert.equal(placeAt(data, nav, m.p)?.beforeSecurity, isBeforeSecurity(m.zone), `which side of security the middle of ${m.zone.id} is on`);
    }

    const origins: { origin: Origin; name: string; to: typeof lounges }[] = [{ origin: { kind: "landside" }, name: "security", to: lounges }];
    let turn = 0;
    for (const z of nav.zones) {
      if (z.checkpoint) origins.push({ origin: { kind: "landside", zone: z.id }, name: `before security at ${z.name}`, to: lounges });
      origins.push({ origin: { kind: "gate", zone: z.id }, name: `@${z.id}`, to: lounges });
      const gates = new Map<string, ParsedGate>();
      const add = (label: string) => {
        const p = parseGate(label);
        if (p && zonesForGate(nav, p).some((x) => x.id === z.id)) gates.set(p.label, p);
      };
      for (const gt of data.gates) {
        const m = /^([A-Z]{0,2})-?(\d{1,3})/.exec(gt.ref);
        if (m) add(`${m[1]}${m[2]}`);
      }
      // Lounges' own gates, some of which OSM lacks (placed from their neighbours, or at the zone's middle).
      for (const l of lounges) add(gateOf(l) ?? "");
      for (const gate of gates.values()) {
        // A few lounges per gate, a different few each time, so between them the gates reach every lounge.
        const to = lounges.length <= 3 ? lounges : [0, 1, 2].map((k) => lounges[(turn + k * Math.ceil(lounges.length / 3)) % lounges.length]);
        turn++;
        origins.push({ origin: { kind: "gate", zone: z.id, gate }, name: `gate ${gate.label}`, to });
      }
    }

    const stations = nav.zones.flatMap((z) => trainStations(data, nav, z));
    /** Meters of a polyline over the buildings' real outlines, but for its runs out of (or into) the buildings at its ends. */
    const overBuildings = (pts: Pt[], canWalkThrough: (p: Pt) => boolean) => {
      const inside = pts.slice(1).flatMap((b, i) => along(pts[i], b).slice(1)).map((p) => inOutline(p) && !canWalkThrough(p));
      const [lo, hi] = [inside.indexOf(false), inside.lastIndexOf(false)];
      return { over: lo < 0 ? 0 : 2 * inside.slice(lo, hi + 1).filter(Boolean).length, ends: 2 * (lo < 0 ? inside.length : lo + inside.length - 1 - hi) };
    };
    const crossings = new Map<string, string>();
    let [walked, outside, nearWall, rides, ridesAtMarker, slowest] = [0, 0, 0, 0, 0, 0];
    const alongWall = (p: Pt) => g.room[cellAt(g, p)] < 3 && g.room[cellAt(g, p)] < 0.45 * roomNear(g, p, 9);
    for (const { origin, name, to } of origins) {
      for (const l of to) {
        const t0 = performance.now();
        const measured = measureRoute(data, nav, origin, l);
        slowest = Math.max(slowest, performance.now() - t0);
        if (!measured || (measured.route.offLimits && !measured.geo.segments.length)) continue;
        const { route, geo } = measured;
        const where = `${name} → ${l.id}`;
        const leavesFrom = route.zones.findIndex((z, i) => i + 1 < route.zones.length && !route.links.some((link) => joins(link, z, route.zones[i + 1])));
        const isThroughHall = leavesFrom >= 0 && sharePublicHall(nav, route.zones[leavesFrom], route.zones[leavesFrom + 1]);
        for (const p of [geo.start, geo.end]) assert.ok(p && isWalkable(g, p), `${where}: end point ${p} is outside`);
        // The start is in the zone you said (at your gate, or its middle when the gate isn't on the map).
        if (origin.kind === "gate") assert.ok(isInZone(data, nav, geo.start!, origin.zone), `${where}: starts in ${zoneAt(data, nav, geo.start!)} at ${geo.start}`);
        if (origin.kind === "gate" && geo.startAt !== "zone") assert.ok(wellInside(geo.start!, 6, 50) || inCorridor(g, geo.start!), `${where}: You at ${geo.start} is on a wall or in a stub`);
        geo.segments.forEach((s, i) => {
          if (s.mode === "walk" || s.mode === "connector" || s.mode === "seam") return;
          const [prev, next] = [geo.segments[i - 1], geo.segments[i + 1]];
          if (s.mode === "train") {
            // Trains stop only at stations (a zone's middle, or one of its stations).
            for (const p of s.pts) assert.ok(stations.some((q) => distance(p, q) < 1), `${where}: the train stops at ${p.map(Math.round)}, not a station`);
          } else if (s.mode === "landside" && isThroughHall) {
            for (let k = 1; k < s.pts.length; k++) for (const p of along(s.pts[k - 1], s.pts[k])) assert.ok(isWalkable(g, p), `${where}: the walk outside security leaves the buildings at ${p.map(Math.round)}`);
            assert.ok(lengthOf(s.pts) >= 20, `${where}: the walk outside security is ${Math.round(lengthOf(s.pts))} m long`);
          } else {
            const joinedTerminals = route.zones.flatMap((id) => nav.zones.find((z) => z.id === id)?.landsideOf ?? []);
            const { over, ends } = overBuildings(s.pts, (p) => joinedTerminals.some((id) => isInZone(data, nav, p, id)));
            assert.ok(over <= 40 && ends <= 80, `${where}: the ${s.mode} runs ${over} m over buildings (${ends} m getting out and in)`);
            const [crossed, between] = [runwaysCrossed(data, s.pts), runwaysCrossed(data, [s.pts[0], s.pts[s.pts.length - 1]])];
            assert.ok(crossed <= between, `${where}: the ${s.mode} crosses runways ${crossed} times, not the ${between} it has to`);
            if (next?.mode === "walk") assert.ok(overRide(next.pts, [...s.pts].reverse()) < 25, `${where}: the walk after the ${s.mode} runs back over it`);
            if (prev?.mode === "walk") assert.ok(overRide([...prev.pts].reverse(), s.pts) < 25, `${where}: the ${s.mode} sets off back over the walk`);
            const leavesFromAGivenGate = route.links.some((l) => l.mode === s.mode && l.stopsAtGate);
            if (prev?.mode === "walk" && lengthOf(prev.pts) >= 30 && !leavesFromAGivenGate) {
              const [a, b] = [pointAlong([...prev.pts].reverse(), 25), pointAlong(s.pts, 25)];
              const turn = angle([s.pts[0][0] - a[0], s.pts[0][1] - a[1]], [b[0] - s.pts[0][0], b[1] - s.pts[0][1]]);
              assert.ok(turn < 135, `${where}: the walk turns ${Math.round(turn)}° back to get on the ${s.mode}`);
            }
          }
          // A bus can stop right at your gate or the lounge's (LAX's pier-tip bus gates); a train or a trip outside
          // security starts and ends a walk away.
          if (s.mode === "bus") return;
          rides++;
          if ((geo.start && distance(s.pts[0], geo.start) < 3 && geo.startAt !== "zone" && origin.kind === "gate") || (geo.end && distance(s.pts[s.pts.length - 1], geo.end) < 3)) ridesAtMarker++;
        });
        let routeWalked = 0;
        let routeNear = 0;
        for (const s of geo.segments) {
          if (s.mode === "connector") {
            const [a, b] = [s.pts[0], s.pts[s.pts.length - 1]];
            const [za, zb] = [zoneAt(data, nav, a), zoneAt(data, nav, b)];
            assert.ok(za && zb, `${where}: connector end outside every zone`);
            const walkway = nav.links.find((link) => link.mode === "walk" && joins(link, za!, zb!));
            assert.ok(distance(a, b) <= longestConnector(walkway), `${where}: ${Math.round(distance(a, b))} m connector`);
            for (const p of [a, b]) assert.ok(wellInside(p, 4, 20), `${where}: the walkway starts or ends in a jet bridge at ${p.map(Math.round)}`);
            if (za !== zb) assert.ok(walkway, `${where}: connector between ${za} and ${zb}, which have no walkway`);
            // One walkway, one place, whatever the route.
            const key = [za, zb].sort().join("|");
            const at = [a, b].map((p) => p.map(Math.round).join(",")).sort().join(" ");
            assert.equal(crossings.get(key) ?? at, at, `${where}: the ${key} walkway moved`);
            crossings.set(key, at);
          } else if (s.mode === "seam") {
            // A gap between buildings drawn apart: short, from a building to a building.
            assert.ok(lengthOf(s.pts) <= 40, `${where}: ${Math.round(lengthOf(s.pts))} m seam near ${s.pts[0].map(Math.round)}`);
            for (const p of [s.pts[0], s.pts[s.pts.length - 1]]) assert.ok(isWalkable(g, p), `${where}: seam ends outside at ${p}`);
          } else if (s.mode === "walk") {
            let steps = 0;
            for (let i = 1; i < s.pts.length; i++) {
              // A clean polyline, not a staircase of grid cells.
              steps = distance(s.pts[i - 1], s.pts[i]) <= g.cell * Math.SQRT2 + 0.01 ? steps + 1 : 0;
              assert.ok(steps < 10, `${where}: walk is a staircase of grid cells near ${s.pts[i].map(Math.round)}`);
              let run = 0;
              for (const p of along(s.pts[i - 1], s.pts[i])) {
                assert.ok(isWalkable(g, p), `${where}: walk leaves the buildings at ${p.map(Math.round)}`);
                walked++;
                routeWalked++;
                run = inOutline(p) ? 0 : run + 1;
                if (run) outside++;
                if (alongWall(p)) {
                  nearWall++;
                  routeNear++;
                }
                // Only the seams between buildings OSM draws a few meters apart are outside the real outlines.
                assert.ok(run * 2 <= 30, `${where}: walk runs outside the terminal's outline near ${p.map(Math.round)}`);
              }
            }
          }
        }
        const isOnItsWay = (p: Pt) => zoneAt(data, nav, p) === null || route.zones.some((z) => isInZone(data, nav, p, z));
        for (const walk of walksOf(geo)) assert.equal(detourOf(g, walk, isOnItsWay), null, `${where}: the walk goes out of its way`);
        // Down the middle: a long walk is mostly clear of the walls (narrow piers and connectors allowing).
        if (routeWalked * 2 > 150) assert.ok(routeNear / routeWalked < 0.7, `${where}: ${Math.round((100 * routeNear) / routeWalked)}% of the walk is along a wall`);
      }
    }
    assert.ok(outside / Math.max(walked, 1) < 0.02, `${((100 * outside) / walked).toFixed(1)}% of the walking is outside the real outlines`);
    assert.ok(nearWall / Math.max(walked, 1) < 0.1, `${((100 * nearWall) / walked).toFixed(1)}% of the walking is along a wall`);
    assert.ok(ridesAtMarker <= Math.max(2, rides * 0.01), `${ridesAtMarker} of ${rides} rides start at the You marker or end on the pin`);
    // Once the map is prepared, a route is quick (no grid-wide search while the page renders).
    assert.ok(slowest < 150, `slowest route took ${Math.round(slowest)} ms`);

    checkGates(data, nav);
    checkBuildings(data, nav, g);
    for (const { origin, name } of placesToStart(data, nav)) checkList(data, nav, origin, name);
  });
}
