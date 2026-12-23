export type Pt = [metersEast: number, metersSouth: number];

export const distance = (a: Pt, b: Pt) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2);
export const lengthOf = (line: readonly Pt[]) => line.slice(1).reduce((sum, p, i) => sum + distance(line[i], p), 0);

export function pointAlong(line: readonly Pt[], meters: number): Pt {
  let done = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const length = distance(a, b);
    if (done + length >= meters && length > 0) {
      const share = (meters - done) / length;
      return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
    }
    done += length;
  }
  return line[line.length - 1];
}

export function headOf(line: readonly Pt[], meters: number): Pt[] {
  const head: Pt[] = [line[0]];
  let done = 0;
  for (let i = 1; i < line.length; i++) {
    const length = distance(line[i - 1], line[i]);
    if (done + length >= meters) return [...head, pointAlong([line[i - 1], line[i]], meters - done)];
    head.push(line[i]);
    done += length;
  }
  return head;
}

export const tailOf = (line: readonly Pt[], meters: number): Pt[] => headOf([...line].reverse(), meters).reverse();

export function partOfLine(line: readonly Pt[], fromMeters: number, toMeters: number): Pt[] {
  const head = headOf(line, toMeters);
  return tailOf(head, lengthOf(head) - fromMeters);
}

export function closestOnSegment(p: Pt, a: Pt, b: Pt): { point: Pt; distance: number } {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const share = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  const point: Pt = [a[0] + share * dx, a[1] + share * dy];
  return { point, distance: distance(p, point) };
}

export function isInRing([x, y]: Pt, ring: readonly Pt[]): boolean {
  let isInside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[xi, yi], [xj, yj]] = [ring[i], ring[j]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) isInside = !isInside;
  }
  return isInside;
}

export const clockwiseArea = (ring: readonly Pt[]) =>
  ring.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = ring[(i + 1) % ring.length];
    return sum + x * nextY - nextX * y;
  }, 0) / 2;
export const areaOf = (ring: readonly Pt[]) => Math.abs(clockwiseArea(ring));

export type Box = [minX: number, minY: number, maxX: number, maxY: number];

export function boxOf(pts: readonly Pt[]): Box {
  const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export const boxesWithin = (a: Box, b: Box, meters: number) => a[0] - meters <= b[2] && a[2] + meters >= b[0] && a[1] - meters <= b[3] && a[3] + meters >= b[1];
