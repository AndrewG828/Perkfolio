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
import { DISC_FS, DISC_KIND, DISC_VS, LINE_FS, LINE_STYLE, LINE_VS, SHADOW_FS, SOLID_FS, SOLID_VS } from "./shaders";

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

export interface FrameInfo {
  view: View;
  frame: Frame;
  lift: number;
  walkAt: number | null;
  pause: number | null;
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
  still: boolean;
}

export type WalkEnd = "over" | "taken";

const PAUSE_SECONDS = 2.5;

const STENCIL_FLOOR = 0x80;
const STENCIL_SHADED = 0x01;

interface Shot {
  vp: Float32Array;
  mpp: number;
  lift: number;
  planeLift: number;
  sun: [number, number, number];
  fogAt: [number, number];
}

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
  private roughly = false;
  private start: Pt | null = null;
  private startHeading: number | null = null;
  private focus: [number, number] | null = null;
  private reveal = 0;
  private revealFrom = 0;
  private flight: Flight | null = null;
  private walk: { at: number; speed: number; heading: number; hold: number; next: number } | null = null;
  private pauses: readonly number[] = [];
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
  private shot!: Shot;
  private visible = true;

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
    this.onRoute.clear();
    if (this.data && geo) {
      const pts = geo.segments.filter((s) => !isRide(s.mode)).flatMap((s) => s.pts);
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
      // Resizing has just cleared the canvas: waiting for the next frame would show it blank.
      if (this.data) this.draw();
    }
    this.invalidate();
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (visible) this.invalidate();
  }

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

  get aim(): View {
    return this.flight?.to ?? this.view;
  }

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

  invalidate() {
    if (!this.raf && !this.lost && !this.gone && this.visible) this.raf = requestAnimationFrame(this.tick);
  }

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
    const { view, frame, lift } = this;
    const sunHeight = (50 * Math.PI) / 180;
    const sunFrom = ((this.sunHeading - 52) * Math.PI) / 180;
    this.shot = {
      vp: viewProjection(view, frame),
      mpp: metersPerPixel(view, frame),
      lift,
      planeLift: 1 + (lift - 1) * 0.3,
      sun: [Math.sin(sunFrom) * Math.cos(sunHeight), Math.sin(sunHeight), -Math.cos(sunFrom) * Math.cos(sunHeight)],
      fogAt: [view.dist * 1.7, view.dist * 4.6],
    };
    this.clear();
    this.drawGround();
    this.drawShadows();
    this.drawRoute("glow");
    this.drawRoute("floor");
    this.drawDiscs();
    this.drawSolids();
    this.drawRouteBehindWalls();
    this.drawGlassWalls();
    this.drawRides();
    this.drawFigures();
  }

  private use(p: Program, lift = this.shot.lift) {
    const { gl, shot } = this;
    gl.useProgram(p.id);
    gl.uniformMatrix4fv(p.u.uVP, false, shot.vp);
    gl.uniform1f(p.u.uLift, lift);
    gl.uniform3fv(p.u.uSun, shot.sun);
    gl.uniform3fv(p.u.uFog, unit(PALETTE.land));
    gl.uniform2fv(p.u.uFogAt, shot.fogAt);
    gl.uniform1f(p.u.uShadow, 0);
  }

  private useSolid(p: Program, lighting: "lit" | "unlit", lift?: number) {
    const { gl } = this;
    this.use(p, lift);
    gl.uniform1f(p.u.uLit, lighting === "lit" ? 1 : 0);
    gl.uniform1f(p.u.uFlip, 1);
    gl.uniform1f(p.u.uGlass, 0);
    gl.uniform1f(p.u.uTall, WALL_HEIGHT);
    gl.uniform1f(p.u.uFins, 0);
    gl.uniform4f(p.u.uTint, 0, 0, 0, 0);
  }

  private clear() {
    const { gl } = this;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(...unit(PALETTE.land), 1);
    gl.clearStencil(0);
    gl.depthMask(true);
    gl.stencilMask(0xff);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private drawGround() {
    const { gl } = this;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.STENCIL_TEST);
    this.useSolid(this.solid, "unlit");
    this.drawMesh("field");
    this.drawMesh("skirt");
    gl.enable(gl.STENCIL_TEST);
    gl.stencilMask(STENCIL_FLOOR);
    gl.stencilFunc(gl.ALWAYS, STENCIL_FLOOR, STENCIL_FLOOR);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    this.drawMesh("floors");
    if (this.onRoute.size) {
      gl.uniform4f(this.solid.u.uTint, ...unit(PALETTE.floorOnRoute), 1);
      for (const i of this.onRoute) if (this.floorRanges[i]?.count) this.drawMesh("floors", this.floorRanges[i].start, this.floorRanges[i].count);
      gl.uniform4f(this.solid.u.uTint, 0, 0, 0, 0);
    }
    gl.stencilMask(0);
    gl.stencilFunc(gl.EQUAL, STENCIL_FLOOR, STENCIL_FLOOR);
    this.drawMesh("shade");
  }

  private drawShadows() {
    const { gl } = this;
    const castBy = (p: Program, lift?: number) => {
      this.use(p, lift);
      gl.uniform1f(p.u.uShadow, 1);
      gl.uniform4f(p.u.uShade, 0.08, 0.2, 0.42, 0.17);
    };
    gl.stencilMask(STENCIL_SHADED);
    gl.stencilFunc(gl.EQUAL, 0, STENCIL_SHADED);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
    castBy(this.shadow);
    this.drawMesh("around");
    this.drawMesh("walls");
    if (this.planeCount) {
      castBy(this.shadowInst, this.shot.planeLift);
      this.drawMesh("planes", 0, undefined, this.planeCount);
    }
    gl.disable(gl.STENCIL_TEST);
    gl.stencilMask(0xff);
  }

  private drawSolids() {
    const { gl } = this;
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    this.useSolid(this.solid, "lit");
    this.drawMesh("around");
    if (this.planeCount) {
      this.useSolid(this.solidInst, "lit", this.shot.planeLift);
      gl.uniform1f(this.solidInst.u.uFins, 1);
      this.drawMesh("planes", 0, undefined, this.planeCount);
    }
    this.drawWallsSeenFromInside();
    this.drawWallTops();
  }

  private drawWallsSeenFromInside() {
    const { gl } = this;
    this.useSolid(this.solid, "lit");
    gl.cullFace(gl.FRONT);
    gl.uniform1f(this.solid.u.uFlip, -1);
    gl.uniform1f(this.solid.u.uGlass, 1);
    this.drawMesh("walls");
  }

  private drawWallTops() {
    const { gl } = this;
    gl.disable(gl.CULL_FACE);
    this.use(this.line);
    gl.uniform1i(this.line.u.uStyle, LINE_STYLE.edge);
    gl.uniform1f(this.line.u.uHalf, Math.max(0.32, this.shot.mpp * 0.8));
    gl.uniform1f(this.line.u.uRaise, 0.02);
    gl.uniform1f(this.line.u.uReveal, 1e9);
    gl.uniform4f(this.line.u.uColor, ...unit(PALETTE.cap), 1);
    this.drawMesh("caps");
  }

  private drawRouteBehindWalls() {
    const { gl } = this;
    gl.depthMask(false);
    gl.depthFunc(gl.GREATER);
    this.drawRoute("hidden");
    gl.depthFunc(gl.LEQUAL);
  }

  private drawGlassWalls() {
    const { gl } = this;
    const zoomedOut = Math.min(1, Math.max(0, (this.shot.mpp - 0.6) / 1.4));
    gl.depthMask(false);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    this.useSolid(this.solid, "lit");
    gl.uniform1f(this.solid.u.uGlass, 1);
    gl.uniform4f(this.solid.u.uTint, 0.55, 0.69, 0.85, 0.35);
    gl.blendColor(0, 0, 0, 0.3 - 0.2 * zoomedOut);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    this.drawMesh("walls");
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private drawRides() {
    this.gl.disable(this.gl.CULL_FACE);
    this.drawRoute("rides");
  }

  private drawRoute(pass: "glow" | "floor" | "hidden" | "rides") {
    if (!this.meshes.route || !this.route) return;
    const { gl } = this;
    const { mpp } = this.shot;
    const [thinnest, usual, widestIndoors] = [4.6 * mpp, 8.5 * mpp, 5.6];
    const half = Math.max(thinnest, Math.min(usual, widestIndoors));
    const u = this.line.u;
    this.use(this.line);
    const wide = pass === "glow" ? half * 2.2 : half;
    gl.uniform1f(u.uHalf, wide);
    gl.uniform1f(u.uReveal, Math.min(this.reveal, 1e9));
    gl.uniform1f(u.uTime, this.clock);
    gl.uniform2fv(u.uFocus, this.focus ?? [0, 0]);
    gl.uniform1f(u.uRaise, 0);
    gl.uniform1f(u.uArrows, 1);
    for (const p of this.route.parts) {
      const ride = isRide(p.mode);
      const casts = ride && pass === "glow";
      if (ride !== (pass === "rides") && !casts) continue;
      gl.uniform1i(u.uStyle, pass === "glow" ? LINE_STYLE.glow : styleOf(p.mode));
      gl.uniform2f(u.uRange, p.from, p.to);
      gl.uniform1f(u.uShadow, casts ? 1 : 0);
      gl.uniform1f(u.uHalf, casts ? half * 1.3 : wide);
      if (casts) gl.uniform4f(u.uColor, 0.05, 0.16, 0.36, 0.1);
      else gl.uniform4f(u.uColor, ...unit(p.mode === "landside" ? WARN : BRAND), pass === "glow" ? 0.34 : pass === "hidden" ? 0.32 : 1);
      this.drawMesh("route", p.start, p.count);
    }
    gl.uniform1f(u.uShadow, 0);
  }

  private get zoomedOutShrink() {
    return 1 - 0.38 * Math.min(1, Math.max(0, (this.shot.mpp - 1) / 2.5));
  }

  private drawDiscs() {
    const { gl } = this;
    const { u } = this.disc;
    gl.useProgram(this.disc.id);
    gl.uniformMatrix4fv(u.uVP, false, this.shot.vp);
    gl.uniform1f(u.uTime, this.options.still ? 0 : this.clock);
    const put = (p: Pt, kind: keyof typeof DISC_KIND, radius: number, aim: [number, number] = [0, 0]) => {
      gl.uniform3f(u.uCenter, p[0], 0, p[1]);
      gl.uniform1f(u.uRadius, radius);
      gl.uniform1i(u.uKind, DISC_KIND[kind]);
      gl.uniform3fv(u.uColor, unit(BRAND));
      gl.uniform2fv(u.uAim, aim);
      gl.uniform1f(u.uFade, 1);
      this.drawMesh("quad");
    };
    const size = Math.max(9, 40 * this.shot.mpp * this.zoomedOutShrink);
    if (this.target && this.roughly) put(this.target, "somewhere", Math.max(38, size));
    else if (this.target) put(this.target, "lounge", size);
    if (this.start && !this.walk) {
      const h = this.startHeading === null ? null : (this.startHeading * Math.PI) / 180;
      put(this.start, "you", size, h === null ? undefined : [Math.sin(h), -Math.cos(h)]);
    }
  }

  private sizeOnScreen(x: number, y: number, px: number, leastMeters: number) {
    const { depth } = project(this.view, this.frame, x, y);
    return Math.max(leastMeters, px * this.zoomedOutShrink * this.shot.mpp * (depth / this.view.dist));
  }

  private drawFigures() {
    const { gl } = this;
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    const at = this.walk && this.route ? alongRoute(this.route.path, this.walk.at) : null;
    for (const p of this.route?.parts ?? []) {
      if (!isRide(p.mode) || this.reveal < p.to) continue;
      const riding = at && this.walk!.at >= p.from && this.walk!.at <= p.to;
      const q = riding ? at : alongRoute(this.route!.path, (p.from + p.to) / 2);
      if (q) this.drawFigure("train", q.x, q.y * this.shot.lift + 0.5, q.z, q.heading, this.sizeOnScreen(q.x, q.z, 46, 16));
    }
    const you: Pt | null = at ? [at.x, at.z] : this.start;
    if (you && !(at && isRide(at.mode))) this.drawFigure("person", you[0], 0, you[1], at ? at.heading : (this.startHeading ?? 0), this.sizeOnScreen(you[0], you[1], 40, 3.2));
    if (this.target && !this.roughly && this.reveal > this.routeLength * 0.85) this.drawBeacon(this.target);
  }

  private drawFigure(mesh: "person" | "train", x: number, y: number, z: number, heading: number, scale: number) {
    const { gl } = this;
    const h = (heading * Math.PI) / 180;
    const raised = new Float32Array(this.shot.vp);
    for (let i = 0; i < 4; i++) raised[12 + i] += raised[4 + i] * y;
    this.useSolid(this.solidInst, "lit", 1);
    gl.uniformMatrix4fv(this.solidInst.u.uVP, false, raised);
    gl.vertexAttrib4f(3, x, z, Math.cos(h), Math.sin(h));
    gl.vertexAttrib4f(4, 1, 1, 1, scale);
    this.drawMesh(mesh);
  }

  private drawBeacon([x, z]: Pt) {
    const { gl } = this;
    const width = this.sizeOnScreen(x, z, 24, 6);
    const height = this.sizeOnScreen(x, z, 78, 14);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    this.useSolid(this.solidInst, "unlit", height / width);
    gl.vertexAttrib4f(3, x, z, 1, 0);
    gl.vertexAttrib4f(4, ...unit(BRAND), width);
    this.drawMesh("beacon");
  }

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

const isRide = (mode: SegmentMode) => mode === "train" || mode === "bus";

function styleOf(mode: SegmentMode): number {
  if (mode === "walk") return LINE_STYLE.route;
  return isRide(mode) ? LINE_STYLE.dashes : LINE_STYLE.dots;
}
