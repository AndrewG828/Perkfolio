import { test } from "node:test";
import assert from "node:assert/strict";
import { areaOf, boxesWithin, boxOf, clockwiseArea, closestOnSegment, headOf, isInRing, lengthOf, partOfLine, pointAlong, tailOf, type Pt } from "../src/shared/lib/map-geometry";

const bend: Pt[] = [[0, 0], [30, 0], [30, 40]];
const square: Pt[] = [[0, 0], [10, 0], [10, 10], [0, 10]];

test("a point some meters along a line is on it, and past its end it's the end", () => {
  assert.equal(lengthOf(bend), 70);
  assert.deepEqual(pointAlong(bend, 0), [0, 0]);
  assert.deepEqual(pointAlong(bend, 10), [10, 0]);
  assert.deepEqual(pointAlong(bend, 50), [30, 20]);
  assert.deepEqual(pointAlong(bend, 500), [30, 40]);
});

test("a line's head, tail and middle part start and end where it's cut", () => {
  assert.deepEqual(headOf(bend, 50), [[0, 0], [30, 0], [30, 20]]);
  assert.deepEqual(headOf(bend, 500), bend);
  assert.deepEqual(tailOf(bend, 20), [[30, 20], [30, 40]]);
  assert.deepEqual(partOfLine(bend, 10, 50), [[10, 0], [30, 0], [30, 20]]);
  assert.deepEqual(partOfLine(bend, 35, 500), [[30, 5], [30, 40]]);
});

test("the closest spot on a stretch is between its ends, or one of them", () => {
  assert.deepEqual(closestOnSegment([10, 5], [0, 0], [30, 0]), { point: [10, 0], distance: 5 });
  assert.deepEqual(closestOnSegment([33, 4], [0, 0], [30, 0]), { point: [30, 0], distance: 5 });
  assert.deepEqual(closestOnSegment([3, 4], [0, 0], [0, 0]), { point: [0, 0], distance: 5 });
});

test("a ring's area is the same either way round, and a spot is in it or not", () => {
  const otherWay = [...square].reverse();
  assert.deepEqual([areaOf(square), areaOf(otherWay)], [100, 100]);
  assert.ok(clockwiseArea(square) > 0 && clockwiseArea(otherWay) < 0, "with south down, right then down is clockwise");
  assert.ok(isInRing([5, 5], square) && !isInRing([15, 5], square));
});

test("boxes are near each other when the gap between them is small enough, on both sides", () => {
  const [near, beside] = [boxOf(square), boxOf([[14, 3], [20, 30]])];
  assert.deepEqual(beside, [14, 3, 20, 30]);
  assert.ok(boxesWithin(near, beside, 4) && !boxesWithin(near, beside, 3));
  assert.ok(!boxesWithin(near, boxOf([]), 1000), "nothing is near an empty box");
});
