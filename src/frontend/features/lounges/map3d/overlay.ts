import { metersPerPixel, project, type Frame, type Pt, type View } from "./camera";
import { WALL_HEIGHT } from "./geometry";

const CELL = 6;

export const TAKEN = { line: 1, mark: 2, cover: 3 } as const;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class Space {
  private cols: number;
  private rows: number;
  private taken: Uint8Array;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.cols = Math.max(1, Math.ceil(width / CELL));
    this.rows = Math.max(1, Math.ceil(height / CELL));
    this.taken = new Uint8Array(this.cols * this.rows);
  }

  private each(left: number, top: number, w: number, h: number, fn: (i: number) => boolean | void): boolean {
    const [c0, c1] = [Math.max(0, Math.floor(left / CELL)), Math.min(this.cols - 1, Math.floor((left + w) / CELL))];
    const [r0, r1] = [Math.max(0, Math.floor(top / CELL)), Math.min(this.rows - 1, Math.floor((top + h) / CELL))];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (fn(r * this.cols + c)) return true;
    return false;
  }

  private onMap(left: number, top: number, w: number, h: number) {
    return left >= 2 && top >= 2 && left + w <= this.width - 2 && top + h <= this.height - 2;
  }

  free(left: number, top: number, w: number, h: number, over = 0): boolean {
    return this.onMap(left, top, w, h) && !this.each(left, top, w, h, (i) => this.taken[i] > over);
  }

  covered(left: number, top: number, w: number, h: number): number {
    if (!this.onMap(left, top, w, h)) return Infinity;
    let sum = 0;
    this.each(left, top, w, h, (i) => {
      const t = this.taken[i];
      sum += t === TAKEN.cover ? Infinity : t === TAKEN.mark ? 4 : t;
      return sum === Infinity;
    });
    return sum;
  }

  take(left: number, top: number, w: number, h: number, by: number = TAKEN.mark) {
    this.each(left, top, w, h, (i) => {
      this.taken[i] = Math.max(this.taken[i], by);
    });
  }

  takeLine(pts: readonly { x: number; y: number }[], half = 5, by: number = TAKEN.line) {
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const n = Math.min(400, Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / CELL)));
      for (let k = 0; k <= n; k++) this.take(a.x + ((b.x - a.x) * k) / n - half, a.y + ((b.y - a.y) * k) / n - half, 2 * half, 2 * half, by);
    }
  }
}

export interface PinSpec {
  id: string;
  x: number;
  y: number;
  selected: boolean;
  label: { w: number; h: number };
}

export interface PlacedPin {
  id: string;
  x: number;
  y: number;
  gx: number;
  gy: number;
  r: number;
  name: { x: number; y: number } | null;
}

export const PIN_R = 14;
export const PIN_R_SELECTED = 17;

export interface Marks {
  pins: readonly PinSpec[];
  you: { x: number; y: number; tag: { w: number; h: number } | null } | null;
  line: readonly { x: number; y: number }[];
  names: boolean;
  last?: Map<string, number>;
}

const inFrame = (p: { x: number; y: number; depth: number }, f: Frame, m = 0) => p.depth > 0 && p.x > -m && p.y > -m && p.x < f.width + m && p.y < f.height + m;

export function placeMarks(m: Marks, view: View, frame: Frame, space: Space): { pins: PlacedPin[]; you: Box | null } {
  const pins: PlacedPin[] = [];
  const stem = 16 + 26 * Math.sin((view.tilt * Math.PI) / 180);
  const ground = (p: PinSpec) => {
    const g = project(view, frame, p.x, p.y);
    return g.depth <= 0 || g.x < -30 || g.x > frame.width + 30 || g.y < -10 || g.y > frame.height + 80 ? null : g;
  };
  const put = (p: PinSpec, g: { x: number; y: number }, r: number, at: { x: number; y: number }, name: PlacedPin["name"]) => {
    const pin: PlacedPin = { id: p.id, x: at.x, y: at.y, gx: g.x, gy: g.y, r, name };
    space.take(at.x - r, at.y - r, 2 * r, 2 * r);
    if (name) space.take(name.x, name.y, p.label.w, p.label.h);
    space.takeLine([at, g], 3, TAKEN.mark);
    pins.push(pin);
  };
  const around = (g: { x: number; y: number }, r: number) => {
    const step = 2 * r + 4;
    const base = g.y - stem - r;
    const out: { x: number; y: number; off: number }[] = [];
    for (const side of [0, 1, -1, 2, -2, 3, -3])
      for (const y of [0, 1, 2, 3, 4].map((k) => base - k * step).concat(g.y - r - 8, side ? [g.y] : []))
        out.push({ x: g.x + side * step, y, off: Math.hypot(1.4 * side * step, y - base) + (Math.abs(side) > 2 ? 200 : 0) });
    return out;
  };
  const best = (id: string, g: { x: number; y: number }, r: number) => {
    let least: { x: number; y: number; cost: number; i: number } | null = null;
    const before = m.last?.get(id);
    for (const [i, q] of around(g, r).entries()) {
      const cost = space.covered(q.x - r, q.y - r, 2 * r, 2 * r) * 12 + q.off - (i === before ? 16 : 0);
      if (cost < (least?.cost ?? Infinity)) least = { x: q.x, y: q.y, cost, i };
    }
    if (least) m.last?.set(id, least.i);
    return least;
  };

  space.takeLine(m.line, 7);
  const me = m.you ? project(view, frame, m.you.x, m.you.y) : null;
  const here = me && inFrame(me, frame, 20) ? me : null;
  if (here) space.take(here.x - 14, here.y - 42, 28, 52);

  for (const p of m.pins) {
    const g = p.selected ? ground(p) : null;
    if (!g) continue;
    const r = PIN_R_SELECTED;
    const { w, h } = p.label;
    const levels = [0, 1, 2, 3, 4].map((k) => g.y - stem - r - k * (2 * r + 4));
    const xs = [0.5, 0.72, 0.28, 0.92, 0.08].map((k) => Math.min(frame.width - w - 6, Math.max(6, g.x - k * w)));
    const spots = (y: number) => {
      const beside = [
        { x: g.x + r + 4, y: y - h / 2 },
        { x: g.x - r - 4 - w, y: y - h / 2 },
      ];
      if (g.x + r + w > frame.width - frame.pad.right) beside.reverse();
      return [...beside, ...xs.map((x) => ({ x, y: y - r - 4 - h })), { x: g.x + 8, y: y + r + 2 }, { x: g.x - 8 - w, y: y + r + 2 }, ...xs.map((x) => ({ x, y: g.y + 10 }))];
    };
    const tries = [...levels.slice(0, 3).map((y) => ({ y, over: 0 as number })), ...levels.map((y) => ({ y, over: TAKEN.line as number }))];
    let done = false;
    for (const { y, over } of tries) {
      if (!space.free(g.x - r, y - r, 2 * r, 2 * r, TAKEN.line)) continue;
      const name = spots(y).find((q) => space.free(q.x, q.y, w, h, over));
      if (!name) continue;
      put(p, g, r, { x: g.x, y }, name);
      done = true;
      break;
    }
    if (!done) put(p, g, r, best(p.id, g, r) ?? { x: g.x, y: levels[0] }, null);
  }

  let you: Box | null = null;
  if (here && m.you?.tag) {
    const { w, h } = m.you.tag;
    const side = w / 2 + 20;
    const offsets = [
      [0, 30],
      [-side, -8],
      [side, -8],
      [0, 54],
      [0, -58],
      [-side, 24],
      [side, 24],
    ];
    let least = Infinity;
    for (const [i, [dx, dy]] of offsets.entries()) {
      const x = Math.min(frame.width - w - 4, Math.max(4, here.x + dx - w / 2));
      const y = Math.min(frame.height - h - 4, Math.max(4, here.y + dy - h / 2));
      const cost = space.covered(x, y, w, h) + i * 0.1;
      if (cost < least) [least, you] = [cost, { x, y, w, h }];
    }
    if (you) space.take(you.x, you.y, you.w, you.h);
  }

  for (const p of m.pins) {
    const g = p.selected ? null : ground(p);
    const at = g && best(p.id, g, PIN_R);
    if (g && at) put(p, g, PIN_R, at, null);
  }
  if (m.names)
    for (const pin of pins) {
      const p = m.pins.find((q) => q.id === pin.id)!;
      if (p.selected) continue;
      const { w, h } = p.label;
      const out = pin.r + CELL;
      const beside = [
        { x: pin.x + out, y: pin.y - h / 2 },
        { x: pin.x - out - w, y: pin.y - h / 2 },
      ];
      if (pin.x + out + w > frame.width - frame.pad.right) beside.reverse();
      const spot = [...beside, { x: pin.x - w / 2, y: pin.y - out - h }].find((q) => space.free(q.x, q.y, w, h));
      if (!spot) continue;
      pin.name = spot;
      space.take(spot.x, spot.y, w, h);
    }
  return { pins, you };
}

export function placePopup(p: { x: number; y: number; depth: number }, size: { w: number; h: number }, frame: Frame, space: Space): { x: number; y: number } | null {
  if (!inFrame(p, frame)) return null;
  const { w, h } = size;
  const across = (x: number) => Math.min(frame.width - w - 8, Math.max(8, x));
  const xs = [p.x - w / 2, p.x - w * 0.8, p.x - w * 0.2, p.x - w - CELL, p.x + CELL, p.x - w - 24].map(across);
  const spots = [p.y - h - 12, ...[12, 30, 48, 66, 84, 102].map((d) => p.y + d)].flatMap((y) => xs.map((x) => ({ x, y })));
  return spots.find((q) => space.free(q.x, q.y, w, h, TAKEN.mark)) ?? { x: xs[0], y: Math.min(frame.height - h - 8, Math.max(8, spots[0].y)) };
}

export interface ZoneLabel {
  text: string;
  main: boolean;
  spots: Pt[];
}

export interface GateLabel {
  ref: string;
  x: number;
  y: number;
  main: boolean;
}

export interface LabelScene {
  you: (Box & { text: string }) | null;
  rides: { x: number; y: number; up: number; text: string; warn: boolean }[];
  zones: ZoneLabel[];
  gates: GateLabel[];
  pins: readonly PlacedPin[];
  selected: string | null;
}

const FONT = (weight: number, size: number) => `${weight} ${size}px Inter, "Helvetica Neue", Helvetica, Arial, sans-serif`;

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

export function youSize(ctx: CanvasRenderingContext2D, text: string): { w: number; h: number } {
  ctx.font = FONT(700, 12);
  return { w: Math.ceil(ctx.measureText(text).width) + 16, h: 22 };
}

export function drawLabels(ctx: CanvasRenderingContext2D, s: LabelScene, view: View, frame: Frame, lift: number, space: Space) {
  const mpp = metersPerPixel(view, frame);
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";

  for (const p of s.pins) {
    const chosen = p.id === s.selected;
    ctx.strokeStyle = chosen ? "#006fcf" : "rgba(31,48,78,0.55)";
    ctx.lineWidth = chosen ? 2.5 : 1.5;
    const [dx, dy] = [p.gx - p.x, p.gy - p.y];
    const k = (p.r - 1) / (Math.hypot(dx, dy) || 1);
    ctx.beginPath();
    ctx.moveTo(p.x + dx * k, p.y + dy * k);
    ctx.lineTo(p.gx, p.gy);
    ctx.stroke();
    if (!chosen) {
      ctx.beginPath();
      ctx.ellipse(p.gx, p.gy, 4, 4 * Math.max(0.35, Math.cos((view.tilt * Math.PI) / 180)), 0, 0, Math.PI * 2);
      ctx.fillStyle = "#1f304e";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }
  }

  const at = (x: number, y: number, up = 0) => project(view, frame, x, y, up);
  const inside = (p: { x: number; y: number; depth: number }) => inFrame(p, frame);

  const tag = (text: string, spots: { x: number; y: number }[], o: { font: string; h: number; fill: string; color: string; stroke?: string; pad?: number }) => {
    ctx.font = o.font;
    const w = ctx.measureText(text).width + 2 * (o.pad ?? 8);
    const spot = spots.find((p) => space.free(p.x - w / 2, p.y - o.h / 2, w, o.h));
    if (!spot) return;
    space.take(spot.x - w / 2, spot.y - o.h / 2, w, o.h);
    pill(ctx, spot.x - w / 2, spot.y - o.h / 2, w, o.h, o.fill, o.stroke);
    ctx.fillStyle = o.color;
    ctx.fillText(text, spot.x, spot.y + 0.5);
  };

  if (s.you) {
    const { x, y, w, h, text } = s.you;
    ctx.font = FONT(700, 12);
    pill(ctx, x, y, w, h, "#00175a");
    ctx.fillStyle = "#fff";
    ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
  }
  for (const r of s.rides) {
    const p = at(r.x, r.y, r.up * lift);
    if (inside(p)) tag(r.text, [{ x: p.x, y: p.y - 34 }, { x: p.x, y: p.y + 26 }, { x: p.x, y: p.y - 56 }], { font: FONT(700, 11.5), h: 21, fill: "#fff", color: r.warn ? "#b25e09" : "#0056a3", stroke: "rgba(0,23,90,0.16)" });
  }

  for (const z of [...s.zones].sort((a, b) => Number(b.main) - Number(a.main))) {
    const spots = z.spots.map((q) => at(q[0], q[1])).filter((p) => inside(p));
    if (!spots.length) continue;
    const tries = spots.flatMap((p) => [p, { x: p.x, y: p.y + 24 }, { x: p.x, y: p.y - 26 }, { x: p.x, y: p.y + 40 }]);
    tag(z.text, tries, z.main ? { font: FONT(700, 11.5), h: 20, fill: "rgba(31,48,78,0.92)", color: "#fff" } : { font: FONT(600, 11), h: 18, fill: "rgba(82,101,124,0.82)", color: "#fff", pad: 7 });
  }

  const close = mpp < 0.8;
  const seen: { ref: string; x: number; y: number }[] = [];
  ctx.lineJoin = "round";
  for (const g of [...s.gates].sort((a, b) => Number(b.main) - Number(a.main))) {
    if (!close && !g.main) break;
    if (seen.some((o) => o.ref === g.ref && Math.hypot(o.x - g.x, o.y - g.y) < 60)) continue;
    const p = at(g.x, g.y, WALL_HEIGHT * lift);
    if (!inside(p)) continue;
    const size = g.main ? 12 : mpp < 0.35 ? 11 : 10;
    ctx.font = FONT(g.main ? 700 : 600, size);
    const w = ctx.measureText(g.ref).width + 4;
    const spot = [p.y - 6, p.y + 10].find((y) => space.free(p.x - w / 2, y - size / 2, w, size));
    if (spot === undefined) continue;
    seen.push({ ref: g.ref, x: g.x, y: g.y });
    space.take(p.x - w / 2, spot - size / 2, w, size);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255,255,255,0.92)";
    ctx.strokeText(g.ref, p.x, spot);
    ctx.fillStyle = g.main ? "#00175a" : "#4d6480";
    ctx.fillText(g.ref, p.x, spot);
  }
}
