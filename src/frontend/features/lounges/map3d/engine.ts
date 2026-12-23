import type { AirportMapData, Pt, RouteGeometry, SegmentMode } from "@/shared/lib/airport-map";
import type { AirportScene } from "@/shared/lib/airport-scene";
import { MAX_DIST, clampView, metersPerPixel, mixView, project, turn, viewProjection, type Frame, type View } from "./camera";
import {
  LINE_FLOATS,
  PALETTE,
  VERTEX_BYTES,
  WALL_HEIGHT,
  airfieldMesh,
  alongRoute,
  beaconMesh,
  inRing,
  personMesh,
  planeInstances,
  planeMesh,
  routeMesh,
  terminalShapes,
  surroundingsMesh,
  terminalMesh,
  trainMesh,
  type LineData,
  type MeshData,
  type Rgb,
  type RouteMesh,
} from "./geometry";
import { DISC_FS, DISC_VS, LINE_FS, LINE_VS, SHADOW_FS, SOLID_FS, SOLID_VS } from "./shaders";

/**
 * Draws the 3D airport map with WebGL2 and moves its camera. Nothing here knows React: the map component hands it an
 * airport, a route and a view, and gets a call after each frame to place its own labels and pins. It only draws when
 * something changes or moves, so an idle map costs nothing.
 */

const BRAND: Rgb = [0, 111, 207];
const WARN: Rgb = [178, 94, 9];
const NAVY: Rgb = [0, 23, 90];
const unit = (c: Rgb): [number, number, number] => [c[0] / 255, c[1] / 255, c[2] / 255];

interface Mesh {
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  count: number;
}
interface Program {
  id: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

/** What the map component needs to lay out its labels and pins for the frame just drawn. */
export interface FrameInfo {
  view: View;
  frame: Frame;
  /** How much taller than life things are drawn (more when zoomed out), for points above the ground. */
  lift: number;
  /** Where the preview of the walk is, in meters along the route, or null when it isn't playing. */
  walkAt: number | null;
  /** The pause the preview is in, or null. */
  pause: number | null;
  /** The camera or something else is still moving. */
  moving: boolean;
}

interface Flight {
  from: View;
  to: View;
  t0: number;
  ms: number;
  done?: () => void;
}

export interface EngineOptions {
  onFrame: (info: FrameInfo) => void;
  onLost: () => void;
  /** No drifting arrows, pulses or flights: views change at once. */
  still: boolean;
}

/** How a preview ended: it was over (or stopped), or something else took the camera, like a drag or another route. */
export type WalkEnd = "over" | "taken";

const PAUSE_SECONDS = 2.5;

/** Buildings are drawn taller the further out you zoom, so the map keeps its depth. */
export function liftFor(mpp: number): number {
  return Math.min(2.6, Math.max(1, (11.5 * mpp) / WALL_HEIGHT));
}

export class MapEngine {
  view: View = { x: 0, y: 0, dist: 2400, heading: 0, tilt: 48 };
  private frame: Frame = { width: 1, height: 1, pad: { top: 0, right: 0, bottom: 0, left: 0 } };
  private ratio = 1;
  private gl: WebGL2RenderingContext;
  private solid!: Program;
  private solidInst!: Program;
  private shadow!: Program;
  private shadowInst!: Program;
  private line!: Program;
  private disc!: Program;
  private meshes: Partial<Record<"field" | "skirt" | "floors" | "shade" | "walls" | "caps" | "around" | "planes" | "person" | "train" | "beacon" | "quad" | "route", Mesh>> = {};
  private floorRanges: { start: number; count: number }[] = [];
  private planeCount = 0;
  private data: AirportMapData | null = null;
  private scene: AirportScene | null = null;
  private geo: RouteGeometry | null = null;
  private route: RouteMesh | null = null;
  private onRoute = new Set<number>();
  private target: Pt | null = null;
  /** Nobody says where in its terminal the lounge is: the map shows about where. */
  private roughly = false;
  private start: Pt | null = null;
  private startHeading: number | null = null;
  private focus: [number, number] | null = null;
  private reveal = 0;
  private revealFrom = 0;
  private flight: Flight | null = null;
  private walk: { at: number; speed: number; heading: number; hold: number; next: number } | null = null;
  private pauses: readonly number[] = [];
  /** The preview is flying to where it starts. */
  private leadIn = false;
  private onWalkEnd: ((how: WalkEnd) => void) | null = null;
  private sunHeading = 0;
  private clock = 0;
  private last = 0;
  private liveUntil = 0;
  private raf = 0;
  private slow = 0;
  private lost = false;
  private gone = false;
  private visible = true;

  /** Null when the browser has no WebGL2 (the flat map is shown instead). */
  static create(canvas: HTMLCanvasElement, options: EngineOptions): MapEngine | null {
    const gl = canvas.getContext("webgl2", { antialias: true, stencil: true, alpha: false });
    if (!gl) return null;
    try {
      return new MapEngine(canvas, gl, options);
    } catch {
      return null;
    }
  }

  private constructor(
    private canvas: HTMLCanvasElement,
    gl: WebGL2RenderingContext,
    private options: EngineOptions,
  ) {
    this.gl = gl;
    this.setup();
    canvas.addEventListener("webglcontextlost", this.onContextLost);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);
  }

  destroy() {
    this.gone = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    for (const key of Object.keys(this.meshes) as (keyof typeof this.meshes)[]) this.drop(key);
    for (const p of [this.solid, this.solidInst, this.shadow, this.shadowInst, this.line, this.disc]) if (p) this.gl.deleteProgram(p.id);
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.options.onLost();
  };

  private onContextRestored = () => {
    this.lost = false;
    this.meshes = {};
    this.setup();
    if (this.data) this.setAirport(this.data, this.scene);
    const step = this.focus;
    this.setRoute(this.geo, this.target, { redraw: false, roughly: this.roughly });
    this.setFocus(step);
  };

  // --- What to draw ---------------------------------------------------------------------------------------------

  setAirport(data: AirportMapData, scene: AirportScene | null) {
    const same = this.data === data;
    this.data = data;
    this.scene = scene;
    if (this.lost) return;
    if (!same || !this.meshes.floors) {
      const t = terminalMesh(data);
      this.put("skirt", t.skirt);
      this.put("floors", t.floors);
      this.put("shade", t.shade);
      this.put("walls", t.walls);
      this.putLines("caps", t.caps);
      this.floorRanges = t.floorRanges;
    }
    this.put("field", airfieldMesh(data, scene));
    if (scene) {
      this.put("around", surroundingsMesh(scene));
      const planes = planeInstances(scene);
      this.planeCount = planes.length / 8;
      this.put("planes", planeMesh(), planes);
    }
    this.invalidate();
  }

  /** The route to show (or none), and the lounge it goes to. Drawn from its start unless it's the same one again. */
  setRoute(geo: RouteGeometry | null, target: Pt | null, { redraw = true, roughly = false }: { redraw?: boolean; roughly?: boolean } = {}) {
    this.geo = geo;
    this.target = target;
    this.roughly = roughly;
    this.focus = null;
    this.start = geo?.start ?? null;
    this.stopWalk("taken");
    this.drop("route");
    this.route = geo && geo.segments.length ? routeMesh(geo.segments) : null;
    if (this.route && !this.lost) this.putLines("route", this.route.lines);
    const first = this.route ? alongRoute(this.route.path, 0) : null;
    this.startHeading = first ? first.heading : null;
    this.reveal = this.route && redraw && !this.options.still ? 0 : Infinity;
    this.revealFrom = performance.now() + 250;
    // Floors the route walks on.
    this.onRoute.clear();
    if (this.data && geo) {
      const pts = geo.segments.filter((s) => s.mode !== "train" && s.mode !== "bus").flatMap((s) => s.pts);
      if (geo.start) pts.push(geo.start);
      if (geo.end) pts.push(geo.end);
      terminalShapes(this.data).forEach((shapes, i) => {
        if (shapes.some((s) => pts.some((p) => inRing(p, s.outer) && !s.holes.some((h) => inRing(p, h))))) this.onRoute.add(i);
      });
    }
    this.enliven();
  }

  get path(): RouteMesh["path"] {
    return this.route?.path ?? [];
  }
  get routeLength() {
    return this.route?.length ?? 0;
  }
  get routeParts() {
    return this.route?.parts ?? [];
  }

  /** Brings out one stretch of the route (a step), in meters along it, or all of it. */
  setFocus(range: [number, number] | null) {
    this.focus = range;
    this.enliven();
  }

  resize(frame: Frame, pixelRatio: number) {
    this.frame = frame;
    this.ratio = pixelRatio;
    const scale = Math.max(1, pixelRatio * (1 - 0.25 * this.slow));
    const [w, h] = [Math.max(1, Math.round(frame.width * scale)), Math.max(1, Math.round(frame.height * scale))];
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      // Resizing clears the canvas: draw again before the browser shows it.
      if (this.data) this.draw();
    }
    this.invalidate();
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (visible) this.invalidate();
  }

  // --- The camera -----------------------------------------------------------------------------------------------

  /** Moves the camera at once (dragging, zooming), stopping any flight or preview. */
  setView(v: View) {
    this.flight = null;
    this.stopWalk("taken");
    this.view = clampView(v);
    this.enliven(4000);
  }

  flyTo(v: View, ms = 900, done?: () => void) {
    const to = clampView(v);
    this.stopWalk("taken");
    if (this.options.still || ms <= 0 || this.lost) {
      this.flight = null;
      this.view = to;
      this.sunHeading = to.heading;
      this.invalidate();
      done?.();
      return;
    }
    this.flight = { from: this.view, to, t0: performance.now(), ms, done };
    this.enliven();
  }

  /** Where a flight is heading, or where the camera is. */
  get aim(): View {
    return this.flight?.to ?? this.view;
  }

  /**
   * Plays the way from where you are to the lounge, following it from behind and stopping for a moment at each of the
   * `pauses` (shares of its length). `onEnd` hears how it ended, even when that's before it has flown to its start.
   */
  playWalk(pauses: readonly number[], onEnd: (how: WalkEnd) => void) {
    if (!this.route) return;
    const length = this.route.length;
    const seconds = Math.min(24, Math.max(6, length / 42));
    const first = alongRoute(this.route.path, 0)!;
    this.focus = null;
    this.reveal = Infinity;
    this.flyTo(this.walkView(first.x, first.z, first.heading), 900, () => {
      this.leadIn = false;
      this.pauses = pauses;
      this.walk = { at: 0, speed: length / seconds, heading: first.heading, hold: 0, next: 0 };
      this.invalidate();
    });
    // After the flight has begun, which ends any preview before this one.
    this.onWalkEnd = onEnd;
    this.leadIn = !this.walk;
  }

  private walkView(x: number, y: number, heading: number): View {
    return { x, y, dist: this.frame.height < 480 ? 210 : 260, heading, tilt: 58 };
  }

  private get pausedAt(): number | null {
    const w = this.walk;
    return w && w.next < this.pauses.length && w.at >= this.pauses[w.next] * this.routeLength ? w.next : null;
  }

  /** A preview is playing, or on its way to the start. */
  get walking() {
    return this.walk !== null || this.leadIn;
  }

  stopWalk(how: WalkEnd = "over") {
    if (!this.walking) return;
    if (this.leadIn) this.flight = null;
    this.leadIn = false;
    this.walk = null;
    const end = this.onWalkEnd;
    this.onWalkEnd = null;
    end?.(how);
    this.invalidate();
  }

  // --- The loop ------------------------------------------------------------------------------------------------

  invalidate() {
    if (!this.raf && !this.lost && !this.gone && this.visible) this.raf = requestAnimationFrame(this.tick);
  }

  /** Keeps the arrows and pulses moving for a while after something changes, then lets the map rest. */
  private enliven(ms = 14_000) {
    if (!this.options.still) this.liveUntil = Math.max(this.liveUntil, performance.now() + ms);
    this.invalidate();
  }

  private tick = (now: number) => {
    this.raf = 0;
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    const gap = now - this.last;
    this.last = now;
    let moving = false;
    const live = now < this.liveUntil && !this.options.still;
    if (live || this.walk || this.flight) this.clock += dt;

    if (this.flight) {
      const f = this.flight;
      const t = Math.min(1, (now - f.t0) / f.ms);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const v = mixView(f.from, f.to, e);
      // A long hop pulls back on the way, so you see where you're going.
      const span = Math.hypot(f.to.x - f.from.x, f.to.y - f.from.y);
      const rise = Math.max(0, Math.log((span * 1.15) / Math.max(f.from.dist, f.to.dist)));
      v.dist = Math.min(MAX_DIST, v.dist * Math.exp(rise * 4 * e * (1 - e)));
      this.view = v;
      this.sunHeading += turn(this.sunHeading, f.to.heading) * Math.min(1, e * 0.5 + (t === 1 ? 1 : 0));
      moving = true;
      if (t >= 1) {
        this.view = f.to;
        this.sunHeading = f.to.heading;
        this.flight = null;
        f.done?.();
      }
    }
    if (this.walk && this.route) {
      const w = this.walk;
      const L = this.route.length;
      if (this.pausedAt !== null && (w.hold += dt) > PAUSE_SECONDS) {
        w.hold = 0;
        w.next++;
      }
      w.at = Math.min((this.pauses[w.next] ?? 1) * L, w.at + w.speed * dt);
      const p = alongRoute(this.route.path, w.at)!;
      w.heading += turn(w.heading, p.heading) * Math.min(1, dt * 2.4);
      const to = this.walkView(p.x, p.z, w.heading);
      const pull = Math.min(1, dt * 6);
      this.view = { ...to, x: this.view.x + (to.x - this.view.x) * pull, y: this.view.y + (to.y - this.view.y) * pull, dist: this.view.dist + (to.dist - this.view.dist) * pull, tilt: this.view.tilt + (to.tilt - this.view.tilt) * pull };
      moving = true;
      if (w.at >= L && this.pausedAt === null && (w.hold += dt) > 1.3) this.stopWalk();
    }
    if (this.route && this.reveal < this.route.length) {
      const ms = Math.min(1500, 650 + this.route.length * 0.55);
      const t = Math.min(1, Math.max(0, (now - this.revealFrom) / ms));
      this.reveal = t >= 1 ? Infinity : this.route.length * (1 - Math.pow(1 - t, 2.2));
      moving = true;
    }
    this.draw();
    this.options.onFrame({ view: this.view, frame: this.frame, lift: this.lift, walkAt: this.walk ? this.walk.at : null, pause: this.pausedAt, moving });
    if (moving || live) {
      this.invalidate();
      this.adapt(gap);
    }
  };

  /** On a slow graphics chip, draws fewer pixels rather than fewer frames. */
  private frames: number[] = [];
  private adapt(gap: number) {
    if (gap > 400) return;
    this.frames.push(gap);
    if (this.frames.length < 12) return;
    const typical = [...this.frames].sort((a, b) => a - b)[6];
    this.frames = [];
    if (typical > 42 && this.slow < 2 && this.ratio * (1 - 0.25 * this.slow) > 1) {
      this.slow++;
      this.resize(this.frame, this.ratio);
    }
  }

  private get lift() {
    return liftFor(metersPerPixel(this.view, this.frame));
  }

  private draw() {
    if (this.lost || !this.meshes.field) return;
    const { gl, view, frame } = this;
    const vp = viewProjection(view, frame);
    const mpp = metersPerPixel(view, frame);
    const lift = this.lift;
    const el = (50 * Math.PI) / 180;
    const az = ((this.sunHeading - 52) * Math.PI) / 180;
    const sun: [number, number, number] = [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
    const land = unit(PALETTE.land);
    const fogAt: [number, number] = [view.dist * 1.7, view.dist * 4.6];

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(land[0], land[1], land[2], 1);
    gl.clearStencil(0);
    gl.depthMask(true);
    gl.stencilMask(0xff);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const common = (p: Program, l = lift) => {
      gl.useProgram(p.id);
      gl.uniformMatrix4fv(p.u.uVP, false, vp);
      gl.uniform1f(p.u.uLift, l);
      gl.uniform3fv(p.u.uSun, sun);
      gl.uniform3fv(p.u.uFog, land);
      gl.uniform2fv(p.u.uFogAt, fogAt);
      gl.uniform1f(p.u.uFlat, 0);
    };
    const lit = (p: Program, on: number, l = lift) => {
      common(p, l);
      gl.uniform1f(p.u.uLit, on);
      gl.uniform1f(p.u.uFlip, 1);
      gl.uniform1f(p.u.uGlass, 0);
      gl.uniform1f(p.u.uTall, WALL_HEIGHT);
      gl.uniform1f(p.u.uFins, 0);
      gl.uniform4f(p.u.uTint, 0, 0, 0, 0);
    };
    /** Planes grow less than buildings, or they'd look bloated. */
    const planeLift = 1 + (lift - 1) * 0.3;

    // 1. The ground, painted in order.
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.STENCIL_TEST);
    lit(this.solid, 0);
    this.drawMesh("field");
    this.drawMesh("skirt");
    gl.enable(gl.STENCIL_TEST);
    gl.stencilMask(0x80);
    gl.stencilFunc(gl.ALWAYS, 0x80, 0x80);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    this.drawMesh("floors");
    if (this.onRoute.size) {
      const tint = unit(PALETTE.floorOnRoute);
      gl.uniform4f(this.solid.u.uTint, tint[0], tint[1], tint[2], 1);
      for (const i of this.onRoute) if (this.floorRanges[i]?.count) this.drawMesh("floors", this.floorRanges[i].start, this.floorRanges[i].count);
      gl.uniform4f(this.solid.u.uTint, 0, 0, 0, 0);
    }
    gl.stencilMask(0);
    gl.stencilFunc(gl.EQUAL, 0x80, 0x80);
    this.drawMesh("shade");

    // 2. Shadows: every spot is darkened once.
    gl.stencilMask(0x01);
    gl.stencilFunc(gl.EQUAL, 0, 0x01);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
    const shade: [number, number, number, number] = [0.08, 0.2, 0.42, 0.17];
    common(this.shadow);
    gl.uniform1f(this.shadow.u.uFlat, 1);
    gl.uniform4fv(this.shadow.u.uShade, shade);
    this.drawMesh("around");
    this.drawMesh("walls");
    if (this.planeCount) {
      common(this.shadowInst, planeLift);
      gl.uniform1f(this.shadowInst.u.uFlat, 1);
      gl.uniform4fv(this.shadowInst.u.uShade, shade);
      this.drawMesh("planes", 0, undefined, this.planeCount);
    }
    gl.disable(gl.STENCIL_TEST);
    gl.stencilMask(0xff);

    // 3. The route on the floor, then where you are and where you're going.
    const half = this.routeHalf(mpp);
    if (this.meshes.route && this.route) {
      common(this.line);
      this.drawRoute(half, "glow");
      this.drawRoute(half, "floor");
    }
    this.drawDiscs(vp, mpp);

    // 4. Everything that stands up. Of the terminals' walls, the far ones (seen from inside) are solid.
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    lit(this.solid, 1);
    this.drawMesh("around");
    if (this.planeCount) {
      lit(this.solidInst, 1, planeLift);
      gl.uniform1f(this.solidInst.u.uFins, 1);
      this.drawMesh("planes", 0, undefined, this.planeCount);
    }
    lit(this.solid, 1);
    gl.cullFace(gl.FRONT);
    gl.uniform1f(this.solid.u.uFlip, -1);
    gl.uniform1f(this.solid.u.uGlass, 1);
    this.drawMesh("walls");
    gl.disable(gl.CULL_FACE);
    common(this.line);
    gl.uniform1i(this.line.u.uStyle, 0);
    gl.uniform1f(this.line.u.uHalf, Math.max(0.32, mpp * 0.8));
    gl.uniform1f(this.line.u.uRaise, 0.02);
    gl.uniform1f(this.line.u.uReveal, 1e9);
    gl.uniform4f(this.line.u.uColor, ...unit(PALETTE.cap), 1);
    this.drawMesh("caps");

    // 5. The route where something stands in front of it, faintly; then rides, which arc over the buildings.
    if (this.meshes.route && this.route) {
      gl.depthMask(false);
      gl.depthFunc(gl.GREATER);
      this.drawRoute(half, "hidden");
      gl.depthFunc(gl.LEQUAL);
    }

    // 6. The near walls, as glass.
    gl.depthMask(false);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    lit(this.solid, 1);
    gl.uniform1f(this.solid.u.uGlass, 1);
    gl.uniform4f(this.solid.u.uTint, 0.55, 0.69, 0.85, 0.35);
    // Clearer from further out, where they'd cover most of a narrow concourse.
    gl.blendColor(0, 0, 0, 0.3 - 0.2 * Math.min(1, Math.max(0, (mpp - 0.6) / 1.4)));
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    this.drawMesh("walls");
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (this.meshes.route && this.route) {
      gl.disable(gl.CULL_FACE);
      common(this.line);
      this.drawRoute(half, "rides");
      gl.enable(gl.CULL_FACE);
    }

    // 7. You, the train and the lounge's light: always on top.
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.drawFigures(vp, lit, mpp, lift);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(true);
  }

  /** Half the route's width in meters: about 17 px wide, but never wider than a walkway or thinner than you can see. */
  private routeHalf(mpp: number) {
    return Math.max(4.6 * mpp, Math.min(8.5 * mpp, 5.6));
  }

  private drawRoute(half: number, pass: "glow" | "floor" | "hidden" | "rides") {
    const { gl } = this;
    const u = this.line.u;
    gl.uniform1f(u.uHalf, pass === "glow" ? half * 2.2 : half);
    gl.uniform1f(u.uReveal, Math.min(this.reveal, 1e9));
    gl.uniform1f(u.uTime, this.clock);
    gl.uniform2fv(u.uFocus, this.focus ?? [0, 0]);
    gl.uniform1f(u.uRaise, 0);
    for (const p of this.route!.parts) {
      const ride = p.mode === "train" || p.mode === "bus";
      if (ride !== (pass === "rides") && !(ride && pass === "glow")) continue;
      const color = p.mode === "landside" ? WARN : BRAND;
      const style = pass === "glow" ? 4 : styleOf(p.mode);
      gl.uniform1i(u.uStyle, style);
      gl.uniform2f(u.uRange, p.from, p.to);
      gl.uniform1f(u.uArrows, 1);
      if (pass === "glow" && ride) {
        // A ride's shadow on the ground, so its arc reads as high. Only just there: any darker and it's a second way.
        gl.uniform1f(u.uFlat, 1);
        gl.uniform1f(u.uHalf, half * 1.3);
        gl.uniform4f(u.uColor, 0.05, 0.16, 0.36, 0.1);
      } else gl.uniform4f(u.uColor, ...unit(color), pass === "glow" ? 0.34 : pass === "hidden" ? 0.32 : 1);
      this.drawMesh("route", p.start, p.count);
      if (pass === "glow" && ride) {
        gl.uniform1f(u.uFlat, 0);
        gl.uniform1f(u.uHalf, half * 2.2);
      }
    }
  }

  private drawDiscs(vp: Float32Array, mpp: number) {
    const { gl } = this;
    gl.useProgram(this.disc.id);
    gl.uniformMatrix4fv(this.disc.u.uVP, false, vp);
    gl.uniform1f(this.disc.u.uTime, this.options.still ? 0 : this.clock);
    const put = (p: Pt, kind: number, radius: number, color: Rgb, aim: [number, number]) => {
      gl.uniform3f(this.disc.u.uCenter, p[0], 0, p[1]);
      gl.uniform1f(this.disc.u.uRadius, radius);
      gl.uniform1i(this.disc.u.uKind, kind);
      gl.uniform3fv(this.disc.u.uColor, unit(color));
      gl.uniform2fv(this.disc.u.uAim, aim);
      gl.uniform1f(this.disc.u.uFade, 1);
      this.drawMesh("quad");
    };
    const size = Math.max(9, 40 * mpp * (1 - 0.38 * Math.min(1, Math.max(0, (mpp - 1) / 2.5))));
    if (this.target) put(this.target, this.roughly ? 2 : 1, this.roughly ? Math.max(38, size) : size, BRAND, [0, 0]);
    if (this.start && !this.walk) {
      const h = this.startHeading === null ? null : (this.startHeading * Math.PI) / 180;
      put(this.start, 0, size, BRAND, h === null ? [0, 0] : [Math.sin(h), -Math.cos(h)]);
    }
  }

  private drawFigures(vp: Float32Array, lit: (p: Program, on: number, l?: number) => void, mpp: number, lift: number) {
    const { gl } = this;
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    // Smaller when the whole airport is in view.
    const shrink = 1 - 0.38 * Math.min(1, Math.max(0, (mpp - 1) / 2.5));
    /** Size in meters that shows as about `px` pixels at a point, but no smaller than life. */
    const sized = (x: number, y: number, px: number, least: number) => {
      const depth = project(this.view, this.frame, x, y).depth;
      return Math.max(least, px * shrink * mpp * (depth / this.view.dist));
    };
    const at = this.walk && this.route ? alongRoute(this.route.path, this.walk.at) : null;
    const place = (x: number, y: number, z: number, heading: number, scale: number, mesh: "person" | "train") => {
      const h = (heading * Math.PI) / 180;
      lit(this.solidInst, 1, 1);
      // Raised by moving the view down: these meshes stand on y = 0.
      const m = new Float32Array(vp);
      for (let i = 0; i < 4; i++) m[12 + i] += m[4 + i] * y;
      gl.uniformMatrix4fv(this.solidInst.u.uVP, false, m);
      gl.vertexAttrib4f(3, x, z, Math.cos(h), Math.sin(h));
      gl.vertexAttrib4f(4, 1, 1, 1, scale);
      this.drawMesh(mesh);
    };
    // The train waits at the top of each train ride, and carries you over it in the preview.
    for (const p of this.route?.parts ?? []) {
      if ((p.mode !== "train" && p.mode !== "bus") || this.reveal < p.to) continue;
      const riding = at && this.walk!.at >= p.from && this.walk!.at <= p.to;
      const q = riding ? at : alongRoute(this.route!.path, (p.from + p.to) / 2);
      if (q) place(q.x, q.y * lift + 0.5, q.z, q.heading, sized(q.x, q.z, 46, 16), "train");
    }
    const riding = at && (at.mode === "train" || at.mode === "bus");
    const you: Pt | null = at ? [at.x, at.z] : this.start;
    if (you && !riding) place(you[0], 0, you[1], at ? at.heading : (this.startHeading ?? 0), sized(you[0], you[1], 40, 3.2), "person");
    // A column of light says "right here", which only holds where that's known.
    if (this.target && !this.roughly && this.reveal > (this.route?.length ?? 0) * 0.85) {
      gl.disable(gl.CULL_FACE);
      gl.depthMask(false);
      const s = sized(this.target[0], this.target[1], 24, 6);
      lit(this.solidInst, 0, (sized(this.target[0], this.target[1], 78, 14) / s) * 1);
      gl.vertexAttrib4f(3, this.target[0], this.target[1], 1, 0);
      gl.vertexAttrib4f(4, ...unit(BRAND), s);
      this.drawMesh("beacon");
    }
  }

  // --- WebGL plumbing -------------------------------------------------------------------------------------------

  private setup() {
    this.solid = this.program(SOLID_VS(false), SOLID_FS);
    this.solidInst = this.program(SOLID_VS(true), SOLID_FS);
    this.shadow = this.program(SOLID_VS(false), SHADOW_FS);
    this.shadowInst = this.program(SOLID_VS(true), SHADOW_FS);
    this.line = this.program(LINE_VS, LINE_FS);
    this.disc = this.program(DISC_VS, DISC_FS);
    this.put("person", personMesh(NAVY));
    this.put("train", trainMesh());
    this.put("beacon", beaconMesh(BRAND));
    this.putQuad();
  }

  private program(vs: string, fs: string): Program {
    const { gl } = this;
    const id = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src.trim());
      gl.compileShader(s);
      gl.attachShader(id, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) {
      const log = gl.getAttachedShaders(id)?.map((s) => gl.getShaderInfoLog(s)).join("\n") || gl.getProgramInfoLog(id);
      throw new Error(`map shader: ${log}`);
    }
    const u: Program["u"] = {};
    const n = gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(id, i)!.name;
      u[name] = gl.getUniformLocation(id, name);
    }
    // Uniforms a program doesn't use are quietly skipped (WebGL ignores a null location).
    return { id, u: new Proxy(u, { get: (t, k: string) => t[k] ?? null }) };
  }

  private put(key: keyof MapEngine["meshes"], mesh: MeshData, instances?: Float32Array) {
    this.drop(key);
    const { gl } = this;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_BYTES, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.BYTE, true, VERTEX_BYTES, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, VERTEX_BYTES, 16);
    const buffers = [vb];
    if (instances) {
      const ib = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, ib);
      gl.bufferData(gl.ARRAY_BUFFER, instances, gl.STATIC_DRAW);
      for (const [loc, off] of [
        [3, 0],
        [4, 16],
      ]) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 32, off);
        gl.vertexAttribDivisor(loc, 1);
      }
      buffers.push(ib);
    }
    buffers.push(this.indices(mesh.indices));
    gl.bindVertexArray(null);
    this.meshes[key] = { vao, buffers, count: mesh.indices.length };
  }

  private putLines(key: keyof MapEngine["meshes"], lines: LineData) {
    this.drop(key);
    const { gl } = this;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, lines.vertices, gl.STATIC_DRAW);
    const stride = LINE_FLOATS * 4;
    for (const [loc, size, off] of [
      [0, 3, 0],
      [1, 2, 12],
      [2, 3, 20],
    ]) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
    }
    const ib = this.indices(lines.indices);
    gl.bindVertexArray(null);
    this.meshes[key] = { vao, buffers: [vb, ib], count: lines.indices.length };
  }

  private putQuad() {
    const { gl } = this;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    const ib = this.indices(new Uint32Array([0, 1, 2, 0, 2, 3]));
    gl.bindVertexArray(null);
    this.meshes.quad = { vao, buffers: [vb, ib], count: 6 };
  }

  private indices(data: Uint32Array): WebGLBuffer {
    const { gl } = this;
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return b;
  }

  private drop(key: keyof MapEngine["meshes"]) {
    const m = this.meshes[key];
    if (!m) return;
    this.gl.deleteVertexArray(m.vao);
    for (const b of m.buffers) this.gl.deleteBuffer(b);
    delete this.meshes[key];
  }

  private drawMesh(key: keyof MapEngine["meshes"], start = 0, count?: number, instances?: number) {
    const m = this.meshes[key];
    if (!m || !m.count) return;
    const { gl } = this;
    gl.bindVertexArray(m.vao);
    if (instances) gl.drawElementsInstanced(gl.TRIANGLES, count ?? m.count, gl.UNSIGNED_INT, start * 4, instances);
    else gl.drawElements(gl.TRIANGLES, count ?? m.count, gl.UNSIGNED_INT, start * 4);
    gl.bindVertexArray(null);
  }
}

/** The line shader's style for a stretch of the route. */
function styleOf(mode: SegmentMode): number {
  if (mode === "walk") return 1;
  if (mode === "train" || mode === "bus") return 2;
  return 3;
}
