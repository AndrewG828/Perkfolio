import { metersPerPixel, project, type Frame, type Pt, type View } from "./camera";
import { WALL_HEIGHT } from "./geometry";

/**
 * What's written over the 3D map: lounge pins (placed here, drawn as buttons by the component) and labels for you, the
 * rides, the concourses and the gates, drawn on a canvas. Everything claims space on one grid in order of importance,
 * so nothing is ever written over something that matters more.
 */

const CELL = 6;

/** Which parts of the map are already taken, in cells of a few pixels. */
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

  /** Free and all on the map. */
  free(left: number, top: number, w: number, h: number): boolean {
    if (left < 2 || top < 2 || left + w > this.width - 2 || top + h > this.height - 2) return false;
    return !this.each(left, top, w, h, (i) => this.taken[i] !== 0);
  }

  take(left: number, top: number, w: number, h: number) {
    this.each(left, top, w, h, (i) => {
      this.taken[i] = 1;
    });
  }

  /** A line's own space, `half` pixels to each side. */
  takeLine(pts: readonly { x: number; y: number }[], half = 5) {
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const n = Math.min(400, Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / CELL)));
      for (let k = 0; k <= n; k++) this.take(a.x + ((b.x - a.x) * k) / n - half, a.y + ((b.y - a.y) * k) / n - half, 2 * half, 2 * half);
    }
  }
}

// --- Pins -------------------------------------------------------------------------------------------------------

export interface PinSpec {
  id: string;
  x: number;
  y: number;
  /** The chosen lounge: always shown in full. */
  selected: boolean;
  /** The size of its name's label, in pixels. */
  label: { w: number; h: number };
}

export interface PlacedPin {
  id: string;
  /** Middle of the badge, in pixels. */
  x: number;
  y: number;
  /** The spot on the floor it marks. */
  gx: number;
  gy: number;
  r: number;
  /** Where its name goes (left and top, in pixels), or null when there's no room for it. */
  name: { x: number; y: number } | null;
}

export const PIN_R = 14;
export const PIN_R_SELECTED = 17;

/**
 * Places the pins on stems above their spots, most important first: a pin that would cover another one is raised, and
 * shows only its badge when there's no room for its name. Pins under a card or the controls are left out.
 */
export function placePins(pins: readonly PinSpec[], view: View, frame: Frame, space: Space, names: boolean): PlacedPin[] {
  const out: PlacedPin[] = [];
  const stem = 16 + 26 * Math.sin((view.tilt * Math.PI) / 180);
  for (const p of pins) {
    const g = project(view, frame, p.x, p.y);
    if (g.depth <= 0 || g.x < -30 || g.x > frame.width + 30 || g.y < -10 || g.y > frame.height + 80) continue;
    const r = p.selected ? PIN_R_SELECTED : PIN_R;
    const { w, h } = p.label;
    const base = g.y - stem - r;
    const levels = [0, 1, 2, 3, 4].map((k) => base - k * (2 * r + 4));
    /**
     * Beside the badge. The chosen lounge's name can also go above it (slid over to stay on a narrow map), beside its
     * stem or below its foot, wherever the cards over the map leave room.
     */
    const spots = (y: number): { x: number; y: number }[] => {
      const beside = [
        { x: g.x + r + 4, y: y - h / 2 },
        { x: g.x - r - 4 - w, y: y - h / 2 },
      ];
      if (g.x + r + w > frame.width - frame.pad.right) beside.reverse();
      if (!p.selected) return beside;
      const across = Math.min(frame.width - frame.pad.right - w, Math.max(6, g.x - w / 2));
      return [...beside, { x: across, y: y - r - 4 - h }, { x: g.x + 8, y: y + r + 2 }, { x: g.x - 8 - w, y: y + r + 2 }, { x: across, y: g.y + 10 }];
    };
    let put: { y: number; name: PlacedPin["name"] } | null = null;
    if (p.selected || names)
      for (const y of p.selected ? levels : levels.slice(0, 2)) {
        if (put || !space.free(g.x - r, y - r, 2 * r, 2 * r)) continue;
        const name = spots(y).find((q) => space.free(q.x, q.y, w, h));
        if (name) put = { y, name };
      }
    if (!put) {
      const y = levels.find((y) => space.free(g.x - r, y - r, 2 * r, 2 * r));
      if (y !== undefined || p.selected) put = { y: y ?? base, name: null };
    }
    if (!put) continue;
    space.take(g.x - r, put.y - r, 2 * r, 2 * r);
    if (put.name) space.take(put.name.x, put.name.y, w, h);
    // Its stem, and its foot on the floor.
    space.take(g.x - 3, put.y, 6, g.y - put.y);
    out.push({ id: p.id, x: g.x, y: put.y, gx: g.x, gy: g.y, r, name: put.name });
  }
  return out;
}

// --- Labels -----------------------------------------------------------------------------------------------------

export interface ZoneLabel {
  text: string;
  /** On the route, so it's named first and stands out. */
  main: boolean;
  /** Where it can go, best first (map meters). */
  spots: Pt[];
}

export interface GateLabel {
  ref: string;
  x: number;
  y: number;
  /** Your gate, or the lounge's. */
  main: boolean;
}

export interface LabelScene {
  you: { x: number; y: number; text: string } | null;
  rides: { x: number; y: number; up: number; text: string; warn: boolean }[];
  zones: ZoneLabel[];
  gates: GateLabel[];
  pins: readonly PlacedPin[];
  /** Pins' stems are drawn in this color when chosen. */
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

/** Draws every label for one frame. `space` already holds the pins and the route. */
export function drawLabels(ctx: CanvasRenderingContext2D, s: LabelScene, view: View, frame: Frame, lift: number, space: Space) {
  const mpp = metersPerPixel(view, frame);
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";

  // Stems from the pins down to the floor.
  for (const p of s.pins) {
    const chosen = p.id === s.selected;
    ctx.strokeStyle = chosen ? "#006fcf" : "rgba(31,48,78,0.55)";
    ctx.lineWidth = chosen ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y + p.r - 1);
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
  const inside = (p: { x: number; y: number; depth: number }, m = 0) => p.depth > 0 && p.x > -m && p.y > -m && p.x < frame.width + m && p.y < frame.height + m;

  /** A label on a colored pill; true when it found room. */
  const tag = (text: string, spots: { x: number; y: number }[], o: { font: string; h: number; fill: string; color: string; stroke?: string; pad?: number; force?: boolean }) => {
    ctx.font = o.font;
    const w = ctx.measureText(text).width + 2 * (o.pad ?? 8);
    const box = (p: { x: number; y: number }): [number, number, number, number] => [p.x - w / 2, p.y - o.h / 2, w, o.h];
    const spot = spots.find((p) => space.free(...box(p))) ?? (o.force ? spots[0] : undefined);
    if (!spot) return false;
    // Kept on the map when it has to show.
    const x = Math.min(frame.width - w / 2 - 4, Math.max(w / 2 + 4, spot.x));
    const y = Math.min(frame.height - o.h / 2 - 4, Math.max(o.h / 2 + 4, spot.y));
    space.take(x - w / 2, y - o.h / 2, w, o.h);
    pill(ctx, x - w / 2, y - o.h / 2, w, o.h, o.fill, o.stroke);
    ctx.fillStyle = o.color;
    ctx.fillText(text, x, y + 0.5);
    return true;
  };

  if (s.you) {
    const p = at(s.you.x, s.you.y);
    if (inside(p, 20)) {
      const spots = [
        { x: p.x, y: p.y + 30 },
        { x: p.x - 60, y: p.y + 12 },
        { x: p.x + 60, y: p.y + 12 },
        { x: p.x, y: p.y + 54 },
        { x: p.x, y: p.y - 66 },
      ];
      tag(s.you.text, spots, { font: FONT(700, 12), h: 22, fill: "#00175a", color: "#fff", force: true });
    }
  }
  for (const r of s.rides) {
    const p = at(r.x, r.y, r.up * lift);
    if (inside(p)) tag(r.text, [{ x: p.x, y: p.y - 34 }, { x: p.x, y: p.y + 26 }, { x: p.x, y: p.y - 56 }], { font: FONT(700, 11.5), h: 21, fill: "#fff", color: r.warn ? "#b25e09" : "#0056a3", stroke: "rgba(0,23,90,0.16)" });
  }

  for (const z of [...s.zones].sort((a, b) => Number(b.main) - Number(a.main))) {
    const spots = z.spots.map((q) => at(q[0], q[1])).filter((p) => inside(p));
    if (!spots.length) continue;
    // On its spot, or just off it (the walk runs down the middle of most concourses).
    const tries = spots.flatMap((p) => [p, { x: p.x, y: p.y + 24 }, { x: p.x, y: p.y - 26 }, { x: p.x, y: p.y + 40 }]);
    tag(z.text, tries, z.main ? { font: FONT(700, 11.5), h: 20, fill: "rgba(31,48,78,0.92)", color: "#fff" } : { font: FONT(600, 11), h: 18, fill: "rgba(82,101,124,0.82)", color: "#fff", pad: 7 });
  }

  // Gate numbers, like signs along the walls.
  const close = mpp < 0.8;
  const seen: { ref: string; x: number; y: number }[] = [];
  ctx.lineJoin = "round";
  for (const g of [...s.gates].sort((a, b) => Number(b.main) - Number(a.main))) {
    if (!close && !g.main) break;
    // OpenStreetMap sometimes has a gate twice, a few meters apart: write it once.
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
