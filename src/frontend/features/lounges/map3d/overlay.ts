import type { Pt } from "@/shared/lib/map-geometry";
import { metersPerPixel, project, rad, type Frame, type View } from "./camera";
import { WALL_HEIGHT } from "./geometry";

const CELL_PX = 6;
const GAP_BY_PANEL_PX = 5;
const PANEL_INSET_PX = 12;

export const TAKEN = { nothing: 0, way: 1, mark: 2, panel: 3 } as const;
type TakenBy = (typeof TAKEN)[keyof typeof TAKEN];
const COST_PER_CELL: Record<number, number> = { [TAKEN.nothing]: 0, [TAKEN.way]: 1, [TAKEN.mark]: 4, [TAKEN.panel]: Infinity };

interface Pixel {
  x: number;
  y: number;
}
interface Size {
  w: number;
  h: number;
}
type Box = Pixel & Size;

export class Space {
  private cols: number;
  private rows: number;
  private taken: Uint8Array;
  private panels: { left: number; top: number; right: number; bottom: number }[] = [];

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.cols = Math.max(1, Math.ceil(width / CELL_PX));
    this.rows = Math.max(1, Math.ceil(height / CELL_PX));
    this.taken = new Uint8Array(this.cols * this.rows);
  }

  private everyCell(left: number, top: number, w: number, h: number, check: (i: number) => boolean): boolean {
    const [c0, c1] = [Math.max(0, Math.floor(left / CELL_PX)), Math.min(this.cols - 1, Math.floor((left + w) / CELL_PX))];
    const [r0, r1] = [Math.max(0, Math.floor(top / CELL_PX)), Math.min(this.rows - 1, Math.floor((top + h) / CELL_PX))];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (!check(r * this.cols + c)) return false;
    return true;
  }

  private onMap(left: number, top: number, w: number, h: number) {
    return left >= 2 && top >= 2 && left + w <= this.width - 2 && top + h <= this.height - 2;
  }

  free(left: number, top: number, w: number, h: number, mayCover: TakenBy = TAKEN.nothing): boolean {
    return this.onMap(left, top, w, h) && this.everyCell(left, top, w, h, (i) => this.taken[i] <= mayCover);
  }

  costOfCovering(left: number, top: number, w: number, h: number): number {
    if (!this.onMap(left, top, w, h)) return Infinity;
    let cost = 0;
    this.everyCell(left, top, w, h, (i) => (cost += COST_PER_CELL[this.taken[i]]) < Infinity);
    return cost;
  }

  take(left: number, top: number, w: number, h: number, by: TakenBy = TAKEN.mark) {
    this.everyCell(left, top, w, h, (i) => {
      if (this.taken[i] < by) this.taken[i] = by;
      return true;
    });
  }

  takePanel(left: number, top: number, w: number, h: number) {
    const [right, bottom] = [left + w, top + h];
    this.take(left - GAP_BY_PANEL_PX, top - GAP_BY_PANEL_PX, w + 2 * GAP_BY_PANEL_PX, h + 2 * GAP_BY_PANEL_PX, TAKEN.panel);
    this.panels.push({
      left: left <= PANEL_INSET_PX ? 0 : left,
      top: top <= PANEL_INSET_PX ? 0 : top,
      right: right >= this.width - PANEL_INSET_PX ? this.width : right,
      bottom: bottom >= this.height - PANEL_INSET_PX ? this.height : bottom,
    });
  }

  isUnderPanel({ x, y }: Pixel): boolean {
    return this.panels.some((p) => x >= p.left && x <= p.right && y >= p.top && y <= p.bottom);
  }

  takeLine(pts: readonly Pixel[], halfWidth: number, by: TakenBy) {
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const n = Math.min(400, Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / CELL_PX)));
      for (let k = 0; k <= n; k++) this.take(a.x + ((b.x - a.x) * k) / n - halfWidth, a.y + ((b.y - a.y) * k) / n - halfWidth, 2 * halfWidth, 2 * halfWidth, by);
    }
  }
}

export interface PinSpec {
  id: string;
  x: number;
  y: number;
  selected: boolean;
  nameSize: Size;
}

export interface PlacedPin {
  id: string;
  x: number;
  y: number;
  footX: number;
  footY: number;
  r: number;
  nameAt: Pixel | null;
}

export const PIN_R = 14;
export const PIN_R_SELECTED = 17;
const stemLength = (tilt: number) => 16 + 26 * Math.sin(rad(tilt));
export const ROOM_FOR_SELECTED_PIN = stemLength(90) + 2 * PIN_R_SELECTED + 6;

export interface Marks {
  pins: readonly PinSpec[];
  you: { x: number; y: number; tagSize: Size | null } | null;
  way: readonly Pixel[];
  nameAll: boolean;
  lastSpots?: Map<string, number>;
}

const inFrame = (p: Pixel & { depth: number }, f: Frame, margin = 0) => p.depth > 0 && p.x > -margin && p.y > -margin && p.x < f.width + margin && p.y < f.height + margin;

const keepWithin = (start: number, length: number, room: number, margin: number) => Math.min(room - length - margin, Math.max(margin, start));

function cheapest<T>(options: readonly T[], costOf: (option: T, i: number) => number): number | null {
  const costs = options.map(costOf);
  const least = Math.min(...costs);
  return least < Infinity ? costs.indexOf(least) : null;
}

export function placeMarks(m: Marks, view: View, frame: Frame, space: Space): { pins: PlacedPin[]; yourTag: Box | null } {
  const stem = stemLength(view.tilt);
  const levelsAbove = (foot: Pixel, r: number) => [0, 1, 2, 3, 4].map((k) => foot.y - stem - r - k * (2 * r + 4));

  const footOf = ({ x, y, selected }: PinSpec): Pixel | null => {
    const g = project(view, frame, x, y);
    const canBeSeen = inFrame(g, frame) && !space.isUnderPanel(g);
    const pinCanBeSeen = selected && inFrame(g, frame, stem + 2 * PIN_R_SELECTED);
    return canBeSeen || pinCanBeSeen ? g : null;
  };
  const put = (p: PinSpec, foot: Pixel, r: number, at: Pixel, nameAt: Pixel | null): PlacedPin => {
    space.take(at.x - r, at.y - r, 2 * r, 2 * r);
    if (nameAt) space.take(nameAt.x, nameAt.y, p.nameSize.w, p.nameSize.h);
    space.takeLine([at, foot], 3, TAKEN.mark);
    return { id: p.id, x: at.x, y: at.y, footX: foot.x, footY: foot.y, r, nameAt };
  };
  const spotsAround = (foot: Pixel, r: number) => {
    const step = 2 * r + 4;
    const levels = levelsAbove(foot, r);
    const usual = levels[0];
    const justAboveFoot = foot.y - r - 8;
    const below = [1, 2, 3].map((k) => foot.y + k * step);
    return [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5].flatMap((side) => {
      const lastResort = Math.abs(side) > 2 ? 200 : 0;
      const heights = [...levels, justAboveFoot, ...(side ? [foot.y] : []), ...below];
      return heights.map((y) => ({ x: foot.x + side * step, y, away: Math.hypot(1.4 * side * step, y - usual) + lastResort }));
    });
  };
  const leastCovering = (id: string, foot: Pixel, r: number): Pixel | null => {
    const spots = spotsAround(foot, r);
    const before = m.lastSpots?.get(id);
    const i = cheapest(spots, (q, k) => {
      const forStaying = k === before ? 16 : 0;
      return space.costOfCovering(q.x - r, q.y - r, 2 * r, 2 * r) * 12 + q.away - forStaying;
    });
    if (i === null) return null;
    m.lastSpots?.set(id, i);
    return spots[i];
  };

  const placeSelected = (p: PinSpec, foot: Pixel): PlacedPin => {
    const r = PIN_R_SELECTED;
    const { w, h } = p.nameSize;
    const levels = levelsAbove(foot, r);
    const slidAlong = [0.5, 0.72, 0.28, 0.92, 0.08].map((k) => keepWithin(foot.x - k * w, w, frame.width, 6));
    const nameSpots = (y: number): Pixel[] => {
      const beside = [
        { x: foot.x + r + 4, y: y - h / 2 },
        { x: foot.x - r - 4 - w, y: y - h / 2 },
      ];
      if (foot.x + r + w > frame.width - frame.pad.right) beside.reverse();
      const above = slidAlong.map((x) => ({ x, y: y - r - 4 - h }));
      const besideStem = [
        { x: foot.x + 8, y: y + r + 2 },
        { x: foot.x - 8 - w, y: y + r + 2 },
      ];
      const belowFoot = slidAlong.map((x) => ({ x, y: foot.y + 10 }));
      return [...beside, ...above, ...besideStem, ...belowFoot];
    };
    const tries = [...levels.slice(0, 3).map((y) => ({ y, mayCover: TAKEN.nothing })), ...levels.map((y) => ({ y, mayCover: TAKEN.way }))];
    for (const { y, mayCover } of tries) {
      if (!space.free(foot.x - r, y - r, 2 * r, 2 * r, TAKEN.way)) continue;
      const nameAt = nameSpots(y).find((q) => space.free(q.x, q.y, w, h, mayCover));
      if (nameAt) return put(p, foot, r, { x: foot.x, y }, nameAt);
    }
    return put(p, foot, r, leastCovering(p.id, foot, r) ?? { x: foot.x, y: levels[0] }, null);
  };

  const placeYourTag = (you: Pixel, { w, h }: Size): Box | null => {
    const side = w / 2 + 20;
    const spots = [
      [0, 30],
      [-side, -8],
      [side, -8],
      [0, 54],
      [0, -58],
      [-side, 24],
      [side, 24],
    ].map(([dx, dy]) => ({ x: keepWithin(you.x + dx - w / 2, w, frame.width, 4), y: keepWithin(you.y + dy - h / 2, h, frame.height, 4) }));
    const i = cheapest(spots, (q) => space.costOfCovering(q.x, q.y, w, h));
    if (i === null) return null;
    space.take(spots[i].x, spots[i].y, w, h);
    return { ...spots[i], w, h };
  };

  const nameWhereFree = (pin: PlacedPin, { w, h }: Size) => {
    const pastBadge = pin.r + CELL_PX;
    const beside = [
      { x: pin.x + pastBadge, y: pin.y - h / 2 },
      { x: pin.x - pastBadge - w, y: pin.y - h / 2 },
    ];
    if (pin.x + pastBadge + w > frame.width - frame.pad.right) beside.reverse();
    const above = { x: pin.x - w / 2, y: pin.y - pastBadge - h };
    pin.nameAt = [...beside, above].find((q) => space.free(q.x, q.y, w, h)) ?? null;
    if (pin.nameAt) space.take(pin.nameAt.x, pin.nameAt.y, w, h);
  };

  space.takeLine(m.way, 7, TAKEN.way);
  const yourSpot = m.you && project(view, frame, m.you.x, m.you.y);
  const you = yourSpot && inFrame(yourSpot, frame, 20) ? yourSpot : null;
  if (you) space.take(you.x - 14, you.y - 42, 28, 52);

  const inView = m.pins.flatMap((p) => {
    const foot = footOf(p);
    return foot ? [{ p, foot }] : [];
  });
  const selected = inView.filter(({ p }) => p.selected).map(({ p, foot }) => placeSelected(p, foot));
  const yourTag = you && m.you?.tagSize ? placeYourTag(you, m.you.tagSize) : null;
  for (const { footX, footY } of selected) space.take(footX - PIN_R, footY - stem - 2 * PIN_R_SELECTED, 2 * PIN_R, stem + 2 * PIN_R_SELECTED);
  const others = inView.flatMap(({ p, foot }) => {
    const at = p.selected ? null : leastCovering(p.id, foot, PIN_R);
    return at ? [{ pin: put(p, foot, PIN_R, at, null), nameSize: p.nameSize }] : [];
  });
  if (m.nameAll) for (const { pin, nameSize } of others) nameWhereFree(pin, nameSize);
  return { pins: [...selected, ...others.map((o) => o.pin)], yourTag };
}

export function placePopup(p: Pixel & { depth: number }, { w, h }: Size, frame: Frame, space: Space): Pixel | null {
  if (!inFrame(p, frame)) return null;
  const lefts = [p.x - w / 2, p.x - w * 0.8, p.x - w * 0.2, p.x - w - CELL_PX, p.x + CELL_PX, p.x - w - 24].map((x) => keepWithin(x, w, frame.width, 8));
  const above = p.y - h - 12;
  const below = [12, 30, 48, 66, 84, 102].map((d) => p.y + d);
  const spots = [above, ...below].flatMap((y) => lefts.map((x) => ({ x, y })));
  return spots.find((q) => space.free(q.x, q.y, w, h, TAKEN.mark)) ?? { x: lefts[0], y: keepWithin(above, h, frame.height, 8) };
}

interface ZoneLabel {
  text: string;
  onWay: boolean;
  spots: Pt[];
}

interface GateLabel {
  ref: string;
  x: number;
  y: number;
  atEnd: boolean;
}

export interface LabelScene {
  yourTag: (Box & { text: string }) | null;
  rides: { x: number; y: number; up: number; text: string; warn: boolean }[];
  zones: ZoneLabel[];
  gates: GateLabel[];
  pins: readonly PlacedPin[];
  selectedId: string | null;
}

const font = (weight: number, size: number) => `${weight} ${size}px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif`;
const YOUR_TAG_FONT = font(700, 12);

interface TagLook {
  font: string;
  h: number;
  padX: number;
  fill: string;
  color: string;
  stroke?: string;
}
const RIDE_TAG: TagLook = { font: font(700, 11.5), h: 21, padX: 8, fill: "#fff", color: "#0056a3", stroke: "rgba(0,23,90,0.16)" };
const RIDE_WARNING_TAG: TagLook = { ...RIDE_TAG, color: "#b25e09" };
const ZONE_TAG: TagLook = { font: font(600, 11), h: 18, padX: 7, fill: "rgba(82,101,124,0.82)", color: "#fff" };
const ZONE_ON_WAY_TAG: TagLook = { font: font(700, 11.5), h: 20, padX: 8, fill: "rgba(31,48,78,0.92)", color: "#fff" };

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string, stroke?: string) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(h / 2, 7));
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

export function yourTagSize(ctx: CanvasRenderingContext2D, text: string): Size {
  ctx.font = YOUR_TAG_FONT;
  return { w: Math.ceil(ctx.measureText(text).width) + 16, h: 22 };
}

function drawStem(ctx: CanvasRenderingContext2D, p: PlacedPin, selected: boolean, tilt: number) {
  const [dx, dy] = [p.footX - p.x, p.footY - p.y];
  const badgeEdge = (p.r - 1) / (Math.hypot(dx, dy) || 1);
  ctx.strokeStyle = selected ? "#006fcf" : "rgba(31,48,78,0.55)";
  ctx.lineWidth = selected ? 2.5 : 1.5;
  ctx.beginPath();
  ctx.moveTo(p.x + dx * badgeEdge, p.y + dy * badgeEdge);
  ctx.lineTo(p.footX, p.footY);
  ctx.stroke();
  if (selected) return;
  ctx.beginPath();
  ctx.ellipse(p.footX, p.footY, 4, 4 * Math.max(0.35, Math.cos(rad(tilt))), 0, 0, Math.PI * 2);
  ctx.fillStyle = "#1f304e";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#fff";
  ctx.stroke();
}

function drawYourTag(ctx: CanvasRenderingContext2D, { x, y, w, h, text }: Box & { text: string }) {
  ctx.font = YOUR_TAG_FONT;
  pill(ctx, x, y, w, h, "#00175a");
  ctx.fillStyle = "#fff";
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
}

const SAME_GATE_METERS = 60;

function drawGateNumbers(ctx: CanvasRenderingContext2D, gates: readonly GateLabel[], view: View, frame: Frame, heightScale: number, space: Space) {
  const mpp = metersPerPixel(view, frame);
  const closeUp = mpp < 0.8;
  const [ends, others] = [gates.filter((g) => g.atEnd), gates.filter((g) => !g.atEnd)];
  const written: GateLabel[] = [];
  ctx.lineJoin = "round";
  for (const g of closeUp ? [...ends, ...others] : ends) {
    if (written.some((o) => o.ref === g.ref && Math.hypot(o.x - g.x, o.y - g.y) < SAME_GATE_METERS)) continue;
    const p = project(view, frame, g.x, g.y, WALL_HEIGHT * heightScale);
    if (!inFrame(p, frame)) continue;
    const size = g.atEnd ? 12 : mpp < 0.35 ? 11 : 10;
    ctx.font = font(g.atEnd ? 700 : 600, size);
    const w = ctx.measureText(g.ref).width + 4;
    const y = [p.y - 6, p.y + 10].find((middle) => space.free(p.x - w / 2, middle - size / 2, w, size));
    if (y === undefined) continue;
    written.push(g);
    space.take(p.x - w / 2, y - size / 2, w, size);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255,255,255,0.92)";
    ctx.strokeText(g.ref, p.x, y);
    ctx.fillStyle = g.atEnd ? "#00175a" : "#4d6480";
    ctx.fillText(g.ref, p.x, y);
  }
}

export function drawLabels(ctx: CanvasRenderingContext2D, s: LabelScene, view: View, frame: Frame, heightScale: number, space: Space) {
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const tagWhereFree = (text: string, spots: readonly Pixel[], look: TagLook) => {
    ctx.font = look.font;
    const { h } = look;
    const w = ctx.measureText(text).width + 2 * look.padX;
    const spot = spots.find((p) => space.free(p.x - w / 2, p.y - h / 2, w, h));
    if (!spot) return;
    space.take(spot.x - w / 2, spot.y - h / 2, w, h);
    pill(ctx, spot.x - w / 2, spot.y - h / 2, w, h, look.fill, look.stroke);
    ctx.fillStyle = look.color;
    ctx.fillText(text, spot.x, spot.y + 0.5);
  };
  const aboveOrBelow = (p: Pixel, offsets: readonly number[]) => offsets.map((dy) => ({ x: p.x, y: p.y + dy }));

  for (const p of s.pins) drawStem(ctx, p, p.id === s.selectedId, view.tilt);
  if (s.yourTag) drawYourTag(ctx, s.yourTag);
  for (const r of s.rides) {
    const p = project(view, frame, r.x, r.y, r.up * heightScale);
    if (inFrame(p, frame)) tagWhereFree(r.text, aboveOrBelow(p, [-34, 26, -56]), r.warn ? RIDE_WARNING_TAG : RIDE_TAG);
  }
  const zones = s.zones.map((z) => ({ ...z, onMap: z.spots.map((q) => project(view, frame, q[0], q[1])).filter((p) => inFrame(p, frame)) }));
  for (const z of zones.sort((a, b) => Number(b.onWay) - Number(a.onWay))) {
    const isNearest = (p: Pixel) => {
      const away = (spots: readonly Pixel[]) => Math.min(...spots.map((q) => Math.hypot(q.x - p.x, q.y - p.y)));
      return zones.every((other) => other === z || away(other.onMap) > away(z.onMap));
    };
    const onSpotOrNear = z.onMap.flatMap((p) => aboveOrBelow(p, [0, 24, -26, 40]));
    const further = z.onMap.flatMap((p) => aboveOrBelow(p, [58])).filter(isNearest);
    tagWhereFree(z.text, [...onSpotOrNear, ...further], z.onWay ? ZONE_ON_WAY_TAG : ZONE_TAG);
  }
  drawGateNumbers(ctx, s.gates, view, frame, heightScale, space);
}
