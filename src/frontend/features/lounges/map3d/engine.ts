import type { AirportMapData, RouteGeometry, SegmentMode } from "@/shared/lib/airport-map";
import type { AirportScene } from "@/shared/lib/airport-scene";
import type { Pt } from "@/shared/lib/map-geometry";
import {
  MAX_DIST,
  aimedAbove,
  approach,
  clampView,
  directionOf,
  lerp,
  metersPerPixel,
  mixView,
  movedAt,
  project,
  rad,
  raised,
  shortestTurn,
  viewProjection,
  type Degrees,
  type Frame,
  type Mat4,
  type Meters,
  type Pixels,
  type Speed,
  type View,
} from "./camera";
import {
  COLOR_OFFSET,
  LINE_FLOATS,
  NORMAL_OFFSET,
  PALETTE,
  VERTEX_BYTES,
  WALL_HEIGHT,
  airfieldMesh,
  alongRoute,
  beaconMesh,
  isInShape,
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
import { ATTRIBUTE, DISC_FS, DISC_KIND, DISC_VS, LINE_ATTRIBUTE, LINE_FS, LINE_STYLE, LINE_VS, SHADOW_FS, SOLID_FS, SOLID_VS, UNIFORMS } from "./shaders";

const BRAND: Rgb = [0, 111, 207];
const WARN: Rgb = [178, 94, 9];
const NAVY: Rgb = [0, 23, 90];
const unit = (c: Rgb): [number, number, number] => [c[0] / 255, c[1] / 255, c[2] / 255];

type MeshName = "field" | "skirt" | "floors" | "shade" | "walls" | "caps" | "around" | "planes" | "person" | "train" | "beacon" | "quad" | "route";
interface Mesh {
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  count: number;
}
interface Program {
  id: WebGLProgram;
  u: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
}

const FLOAT_BYTES = Float32Array.BYTES_PER_ELEMENT;
interface Layout {
  stride: number;
  perInstance?: boolean;
  attributes: { location: number; size: number; type: "FLOAT" | "BYTE" | "UNSIGNED_BYTE"; offset: number }[];
}
const VERTEX_LAYOUT: Layout = {
  stride: VERTEX_BYTES,
  attributes: [
    { location: ATTRIBUTE.position, size: 3, type: "FLOAT", offset: 0 },
    { location: ATTRIBUTE.normal, size: 3, type: "BYTE", offset: NORMAL_OFFSET },
    { location: ATTRIBUTE.color, size: 4, type: "UNSIGNED_BYTE", offset: COLOR_OFFSET },
  ],
};
const INSTANCE_LAYOUT: Layout = {
  stride: 8 * FLOAT_BYTES,
  perInstance: true,
  attributes: [
    { location: ATTRIBUTE.pose, size: 4, type: "FLOAT", offset: 0 },
    { location: ATTRIBUTE.tintAndSize, size: 4, type: "FLOAT", offset: 4 * FLOAT_BYTES },
  ],
};
const LINE_LAYOUT: Layout = {
  stride: LINE_FLOATS * FLOAT_BYTES,
  attributes: [
    { location: LINE_ATTRIBUTE.position, size: 3, type: "FLOAT", offset: 0 },
    { location: LINE_ATTRIBUTE.toSide, size: 2, type: "FLOAT", offset: 3 * FLOAT_BYTES },
    { location: LINE_ATTRIBUTE.along, size: 3, type: "FLOAT", offset: 5 * FLOAT_BYTES },
  ],
};
const QUAD_LAYOUT: Layout = { stride: 2 * FLOAT_BYTES, attributes: [{ location: ATTRIBUTE.position, size: 2, type: "FLOAT", offset: 0 }] };

export interface FrameInfo {
  view: View;
  frame: Frame;
  heightScale: number;
  walkAt: Meters | null;
  pauseIndex: number | null;
}

interface Flight {
  from: View;
  to: View;
  startedAt: DOMHighResTimeStamp;
  ms: number;
  onArrival?: () => void;
}

interface Walk {
  at: Meters;
  metersPerSecond: number;
  heading: Degrees;
  pauses: readonly Meters[];
  nextPause: number;
  stoodSeconds: number;
}

interface EngineOptions {
  onFrame: (info: FrameInfo) => void;
  still: boolean;
}

type WalkEnd = "over" | "cameraTaken";

const EASE_SECONDS = 0.085;
const GLIDE_SECONDS = 0.3;
const FASTEST_GLIDE_PX = 3200;
const FASTEST_GLIDE_ZOOM = 2.5;
const FASTEST_GLIDE_TURN: Degrees = 240;
const SLOWEST_GLIDE_PX = 6;
const FIRST_FRAME_MS = 1000 / 60;

const SLOW_FRAME_MS = 24;
const FRAMES_TO_JUDGE = 12;
const LOADING_MS = 1000;
const LEAST_GAIN = 0.85;
const STILL_AFTER_MS = 250;
const SCROLLING_MS = 150;

const PAUSE_SECONDS = 2.5;
const REST_AT_LOUNGE_SECONDS = 1.3;

const STENCIL_FLOOR = 0x80;
const STENCIL_SHADED = 0x01;

const WHOLE_LINE: Meters = 1e9;
const ROUTE_OPACITY = { glow: 0.34, floor: 1, hidden: 0.32, rides: 1 };

interface Shot {
  vp: Mat4;
  mpp: number;
  heightScale: number;
  planeHeightScale: number;
  sun: [east: number, up: number, south: number];
  fogAt: [from: Meters, to: Meters];
}

const MIN_WALL_PX = 11.5;
const MAX_HEIGHT_SCALE = 2.6;

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class MapEngine {
  view: View = { x: 0, y: 0, dist: 2400, heading: 0, tilt: 48 };
  private frame: Frame = { width: 1, height: 1, pad: { top: 0, right: 0, bottom: 0, left: 0 } };
  private pixelRatio = 1;
  private resolution = 1;
  private gl: WebGL2RenderingContext;
  private solid!: Program;
  private solidInst!: Program;
  private shadow!: Program;
  private shadowInst!: Program;
  private line!: Program;
  private disc!: Program;
  private meshes: Partial<Record<MeshName, Mesh>> = {};
  private floorRanges: { start: number; count: number }[] = [];
  private planeCount = 0;
  private data: AirportMapData | null = null;
  private scene: AirportScene | null = null;
  private geo: RouteGeometry | null = null;
  private route: RouteMesh | null = null;
  private floorsOnRoute = new Set<number>();
  private target: Pt | null = null;
  private roughly = false;
  private start: Pt | null = null;
  private startHeading: Degrees | null = null;
  private focus: [from: Meters, to: Meters] | null = null;
  private reveal: Meters = 0;
  private revealStartsAt: DOMHighResTimeStamp = 0;
  private flight: Flight | null = null;
  private easing: View | null = null;
  private gliding: Speed | null = null;
  private movedAt: DOMHighResTimeStamp = -Infinity;
  private walk: Walk | null = null;
  private flyingToWalk = false;
  private onWalkEnd: ((how: WalkEnd) => void) | null = null;
  private sunHeading: Degrees = 0;
  private clock = 0;
  private lastTick: DOMHighResTimeStamp = 0;
  private animateUntil: DOMHighResTimeStamp = 0;
  private frameTimes: number[] = [];
  private judgeFrom: DOMHighResTimeStamp = 0;
  private msWhenSharp = 0;
  private lowest = { resolution: 1, ms: 0 };
  private sharpnessSettled = false;
  private yieldUntil: DOMHighResTimeStamp = 0;
  private mustDraw = false;
  private raf = 0;
  private contextLost = false;
  private destroyed = false;
  private shot!: Shot;
  private visible = true;

  static create(canvas: HTMLCanvasElement, options: EngineOptions): MapEngine | null {
    const gl = canvas.getContext("webgl2", { antialias: true, stencil: true, alpha: false, powerPreference: "high-performance" });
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
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    for (const key of Object.keys(this.meshes) as MeshName[]) this.drop(key);
    for (const p of [this.solid, this.solidInst, this.shadow, this.shadowInst, this.line, this.disc]) this.gl.deleteProgram(p.id);
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  };

  private onContextRestored = () => {
    this.contextLost = false;
    this.meshes = {};
    this.setup();
    if (this.data) this.setAirport(this.data, this.scene);
    const step = this.focus;
    this.setRoute(this.geo, this.target, { animate: false, roughly: this.roughly });
    this.setFocus(step);
  };

  setAirport(data: AirportMapData, scene: AirportScene | null) {
    const same = this.data === data;
    this.judgeFrom = performance.now() + LOADING_MS;
    this.data = data;
    this.scene = scene;
    if (this.contextLost) return;
    if (!same || !this.meshes.floors) {
      const t = terminalMesh(data);
      this.put("skirt", t.shadeOutside);
      this.put("floors", t.floors);
      this.put("shade", t.shadeInside);
      this.put("walls", t.walls);
      this.putLines("caps", t.wallTops);
      this.floorRanges = t.floorRanges;
    }
    this.put("field", airfieldMesh(data, scene));
    if (scene) {
      this.put("around", surroundingsMesh(scene));
      this.planeCount = scene.planes.length;
      this.put("planes", planeMesh(), planeInstances(scene));
    }
    this.invalidate();
  }

  setRoute(geo: RouteGeometry | null, target: Pt | null, { animate = true, roughly = false }: { animate?: boolean; roughly?: boolean } = {}) {
    this.geo = geo;
    this.target = target;
    this.roughly = roughly;
    this.focus = null;
    this.start = geo?.start ?? null;
    this.stopWalk("cameraTaken");
    this.drop("route");
    this.route = geo && geo.segments.length ? routeMesh(geo.segments) : null;
    if (this.route && !this.contextLost) this.putLines("route", this.route.lines);
    const first = this.route ? alongRoute(this.route.path, 0) : null;
    this.startHeading = first ? first.heading : null;
    this.reveal = this.route && animate && !this.options.still ? 0 : Infinity;
    this.revealStartsAt = performance.now() + 250;
    this.floorsOnRoute.clear();
    if (this.data && geo) {
      const walked = geo.segments.filter((s) => !isRide(s.mode)).flatMap((s) => s.pts);
      if (geo.start) walked.push(geo.start);
      if (geo.end) walked.push(geo.end);
      terminalShapes(this.data).forEach((shapes, i) => {
        if (shapes.some((s) => walked.some((p) => isInShape(p, s)))) this.floorsOnRoute.add(i);
      });
    }
    this.keepAnimating();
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

  setFocus(range: [from: Meters, to: Meters] | null) {
    this.focus = range;
    this.keepAnimating();
  }

  resize(frame: Frame, pixelRatio: number) {
    const isOtherSize = frame.width !== this.frame.width || frame.height !== this.frame.height || pixelRatio !== this.pixelRatio;
    this.frame = frame;
    this.pixelRatio = pixelRatio;
    if (isOtherSize) {
      this.lowest = { resolution: 1, ms: 0 };
      this.sharpnessSettled = false;
      this.frameTimes = [];
    }
    // Resizing clears the canvas: waiting for the next frame would show it blank.
    if (this.setResolution(this.resolution) && this.data) this.draw();
    this.invalidate();
  }

  private setResolution(resolution: number): boolean {
    const { frame, canvas } = this;
    const scale = Math.max(1, this.pixelRatio * resolution);
    const [w, h] = [Math.max(1, Math.round(frame.width * scale)), Math.max(1, Math.round(frame.height * scale))];
    if (canvas.width === w && canvas.height === h) return false;
    canvas.width = w;
    canvas.height = h;
    return true;
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (visible) this.invalidate();
  }

  setView(v: View) {
    this.flight = null;
    this.hold();
    this.stopWalk("cameraTaken");
    this.view = clampView(v);
    this.movedAt = performance.now();
    this.keepAnimating(4000);
  }

  easeTo(v: View) {
    if (this.options.still) return this.setView(v);
    this.flight = null;
    this.gliding = null;
    this.stopWalk("cameraTaken");
    this.easing = clampView(v);
    this.keepAnimating(4000);
  }

  glide(speed: Speed) {
    if (this.options.still) return;
    const px = Math.hypot(speed.x, speed.y) / metersPerPixel(this.view, this.frame);
    const slower = Math.min(1, FASTEST_GLIDE_PX / Math.max(px, 1), FASTEST_GLIDE_ZOOM / Math.max(Math.abs(speed.zoom), 1e-6), FASTEST_GLIDE_TURN / Math.max(Math.abs(speed.heading), 1e-6));
    this.gliding = { x: speed.x * slower, y: speed.y * slower, zoom: speed.zoom * slower, heading: speed.heading * slower };
    this.keepAnimating(4000);
  }

  hold() {
    this.easing = null;
    this.gliding = null;
  }

  yieldToScrolling() {
    this.yieldUntil = performance.now() + SCROLLING_MS;
  }

  flyTo(v: View, ms = 900) {
    this.stopWalk("cameraTaken");
    this.startFlight(v, ms);
  }

  private startFlight(v: View, ms: number, onArrival?: () => void) {
    const to = clampView(v);
    this.hold();
    if (this.options.still || ms <= 0 || this.contextLost) {
      this.flight = null;
      this.view = to;
      this.sunHeading = to.heading;
      this.invalidate();
      onArrival?.();
      return;
    }
    this.flight = { from: this.view, to, startedAt: performance.now(), ms, onArrival };
    this.keepAnimating();
  }

  get aim(): View {
    return this.flight?.to ?? this.easing ?? this.view;
  }

  playWalk(pauseShares: readonly number[], onEnd: (how: WalkEnd) => void) {
    if (!this.route) return;
    const { length, path } = this.route;
    const seconds = Math.min(24, Math.max(6, length / 42));
    const start = alongRoute(path, 0)!;
    this.focus = null;
    this.reveal = Infinity;
    this.stopWalk("cameraTaken");
    this.onWalkEnd = onEnd;
    this.flyingToWalk = true;
    this.startFlight(this.walkView(start, start.heading), 900, () => {
      this.flyingToWalk = false;
      const pauses = pauseShares.map((share) => share * length);
      this.walk = { at: 0, metersPerSecond: length / seconds, heading: start.heading, pauses, nextPause: 0, stoodSeconds: 0 };
      this.invalidate();
    });
  }

  private walkView(at: { x: Meters; y: Meters; z: Meters }, heading: Degrees): View {
    return aimedAbove({ x: at.x, y: at.z, dist: this.frame.height < 480 ? 210 : 260, heading, tilt: 58 }, at.y);
  }

  private get pausedAt(): number | null {
    const w = this.walk;
    return w && w.nextPause < w.pauses.length && w.at >= w.pauses[w.nextPause] ? w.nextPause : null;
  }

  get walking() {
    return this.walk !== null || this.flyingToWalk;
  }

  stopWalk(how: WalkEnd = "over") {
    if (!this.walking) return;
    if (this.flyingToWalk) this.flight = null;
    this.flyingToWalk = false;
    this.walk = null;
    const end = this.onWalkEnd;
    this.onWalkEnd = null;
    end?.(how);
    this.invalidate();
  }

  invalidate() {
    this.mustDraw = true;
    this.schedule();
  }

  private schedule() {
    if (!this.raf && !this.contextLost && !this.destroyed && this.visible) this.raf = requestAnimationFrame(this.tick);
  }

  private keepAnimating(ms = 14_000) {
    if (!this.options.still) this.animateUntil = Math.max(this.animateUntil, performance.now() + ms);
    this.invalidate();
  }

  private tick = (now: DOMHighResTimeStamp) => {
    this.raf = 0;
    const { mustDraw } = this;
    const isMoving = Boolean(this.flight || this.walk || this.easing || this.gliding) || now - this.movedAt < STILL_AFTER_MS;
    const onlyDecorating = !mustDraw && !isMoving && !(this.route && this.reveal < this.route.length);
    if (onlyDecorating && now < this.yieldUntil) {
      this.lastTick = now;
      return this.schedule();
    }
    this.mustDraw = false;
    const frameMs = this.lastTick ? now - this.lastTick : FIRST_FRAME_MS;
    const seconds = Math.min(0.1, Math.max(0, frameMs / 1000));
    const canDecorate = this.resolution === 1 || isMoving;
    const animating = now < this.animateUntil && !this.options.still && canDecorate;
    if (animating || this.walk || this.flight) this.clock += seconds;
    const flying = this.advanceFlight(now);
    const easing = this.advanceEasing(now, seconds);
    const gliding = this.advanceGlide(now, seconds);
    const walking = this.advanceWalk(seconds);
    const revealing = this.advanceReveal(now);
    const goesOn = flying || easing || gliding || walking || revealing || animating || isMoving;
    this.setResolution(goesOn ? this.resolution : 1);
    this.draw();
    this.options.onFrame({ view: this.view, frame: this.frame, heightScale: this.heightScale, walkAt: this.walk?.at ?? null, pauseIndex: this.pausedAt });
    if (goesOn) {
      this.lastTick = now;
      this.schedule();
      this.lowerResolutionIfSlow(now, frameMs);
    } else this.lastTick = 0;
  };

  private advanceEasing(now: DOMHighResTimeStamp, seconds: number): boolean {
    const to = this.easing;
    if (!to) return false;
    this.view = approach(this.view, to, 1 - Math.exp(-seconds / EASE_SECONDS));
    this.movedAt = now;
    const { view } = this;
    const pxAway = Math.hypot(to.x - view.x, to.y - view.y) / metersPerPixel(view, this.frame);
    const isThere = pxAway < 0.3 && Math.abs(Math.log(to.dist / view.dist)) < 1e-3 && Math.abs(shortestTurn(view.heading, to.heading)) < 0.05 && Math.abs(to.tilt - view.tilt) < 0.05;
    if (isThere) {
      this.view = to;
      this.easing = null;
    }
    return true;
  }

  private advanceGlide(now: DOMHighResTimeStamp, seconds: number): boolean {
    const speed = this.gliding;
    if (!speed) return false;
    const left = Math.exp(-seconds / GLIDE_SECONDS);
    this.view = movedAt(this.view, speed, GLIDE_SECONDS * (1 - left));
    this.movedAt = now;
    const slower = { x: speed.x * left, y: speed.y * left, zoom: speed.zoom * left, heading: speed.heading * left };
    const px = Math.hypot(slower.x, slower.y) / metersPerPixel(this.view, this.frame);
    const hasStopped = px < SLOWEST_GLIDE_PX && Math.abs(slower.zoom) < 0.02 && Math.abs(slower.heading) < 1;
    this.gliding = hasStopped ? null : slower;
    return true;
  }

  private advanceFlight(now: DOMHighResTimeStamp): boolean {
    const f = this.flight;
    if (!f) return false;
    const t = Math.min(1, (now - f.startedAt) / f.ms);
    if (t >= 1) {
      this.view = f.to;
      this.sunHeading = f.to.heading;
      this.flight = null;
      f.onArrival?.();
      return true;
    }
    const e = easeInOutCubic(t);
    const v = mixView(f.from, f.to, e);
    const hop = Math.hypot(f.to.x - f.from.x, f.to.y - f.from.y);
    const pullBack = Math.max(0, Math.log((hop * 1.15) / Math.max(f.from.dist, f.to.dist)));
    this.view = { ...v, dist: Math.min(MAX_DIST, v.dist * Math.exp(pullBack * 4 * e * (1 - e))) };
    this.sunHeading += shortestTurn(this.sunHeading, f.to.heading) * e * 0.5;
    return true;
  }

  private advanceWalk(seconds: number): boolean {
    const w = this.walk;
    if (!w || !this.route) return false;
    const { length, path } = this.route;
    if (this.pausedAt !== null) {
      w.stoodSeconds += seconds;
      if (w.stoodSeconds > PAUSE_SECONDS) {
        w.stoodSeconds = 0;
        w.nextPause++;
      }
    }
    w.at = Math.min(w.pauses[w.nextPause] ?? length, w.at + w.metersPerSecond * seconds);
    const p = alongRoute(path, w.at)!;
    w.heading += shortestTurn(w.heading, p.heading) * Math.min(1, seconds * 2.4);
    const to = this.walkView(p, w.heading);
    const pull = Math.min(1, seconds * 6);
    const follow = (part: "x" | "y" | "dist" | "tilt") => lerp(this.view[part], to[part], pull);
    this.view = { ...to, x: follow("x"), y: follow("y"), dist: follow("dist"), tilt: follow("tilt") };
    const atLounge = w.at >= length && this.pausedAt === null;
    if (atLounge) {
      w.stoodSeconds += seconds;
      if (w.stoodSeconds > REST_AT_LOUNGE_SECONDS) this.stopWalk();
    }
    return true;
  }

  private advanceReveal(now: DOMHighResTimeStamp): boolean {
    if (!this.route || this.reveal >= this.route.length) return false;
    const { length } = this.route;
    const ms = Math.min(1500, 650 + length * 0.55);
    const t = Math.min(1, Math.max(0, (now - this.revealStartsAt) / ms));
    this.reveal = t >= 1 ? Infinity : length * (1 - Math.pow(1 - t, 2.2));
    return true;
  }

  private lowerResolutionIfSlow(now: DOMHighResTimeStamp, frameMs: number) {
    const wasResting = frameMs > 400;
    if (wasResting || now < this.judgeFrom || this.sharpnessSettled) return;
    this.frameTimes.push(frameMs);
    if (this.frameTimes.length < FRAMES_TO_JUDGE) return;
    const median = this.frameTimes.sort((a, b) => a - b)[FRAMES_TO_JUDGE / 2];
    this.frameTimes = [];
    if (median <= SLOW_FRAME_MS) return;
    const { lowest } = this;
    if (this.resolution === 1 && lowest.ms) {
      this.sharpnessSettled = true;
      if (lowest.ms < median * LEAST_GAIN) this.resolution = lowest.resolution;
      return;
    }
    if (this.resolution === 1) this.msWhenSharp = median;
    if (this.resolution > 0.5 && this.pixelRatio * this.resolution > 1) this.resolution -= 0.25;
    else if (median < this.msWhenSharp * LEAST_GAIN) this.sharpnessSettled = true;
    else {
      this.lowest = { resolution: this.resolution, ms: median };
      this.resolution = 1;
    }
  }

  private get heightScale() {
    const mpp = metersPerPixel(this.view, this.frame);
    return Math.min(MAX_HEIGHT_SCALE, Math.max(1, (MIN_WALL_PX * mpp) / WALL_HEIGHT));
  }

  private draw() {
    if (this.contextLost || !this.meshes.field) return;
    const { view, frame, heightScale } = this;
    const sunHeight = rad(50);
    const sunFrom = rad(this.sunHeading - 52);
    this.shot = {
      vp: viewProjection(view, frame),
      mpp: metersPerPixel(view, frame),
      heightScale,
      planeHeightScale: 1 + (heightScale - 1) * 0.3,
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
    this.drawFiguresOnTop();
  }

  private use(p: Program, heightScale = this.shot.heightScale) {
    const { gl, shot } = this;
    gl.useProgram(p.id);
    gl.uniformMatrix4fv(p.u.uVP, false, shot.vp);
    gl.uniform1f(p.u.uHeightScale, heightScale);
    gl.uniform3fv(p.u.uSun, shot.sun);
    gl.uniform3fv(p.u.uFog, unit(PALETTE.land));
    gl.uniform2fv(p.u.uFogAt, shot.fogAt);
    gl.uniform1f(p.u.uShadow, 0);
  }

  private useSolid(p: Program, lighting: "lit" | "unlit", heightScale?: number) {
    const { gl } = this;
    this.use(p, heightScale);
    gl.uniform1f(p.u.uLit, lighting === "lit" ? 1 : 0);
    gl.uniform1f(p.u.uFlip, 1);
    gl.uniform1f(p.u.uGlass, 0);
    gl.uniform1f(p.u.uWallHeight, WALL_HEIGHT);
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
    if (this.floorsOnRoute.size) {
      gl.uniform4f(this.solid.u.uTint, ...unit(PALETTE.floorOnRoute), 1);
      for (const i of this.floorsOnRoute) if (this.floorRanges[i]?.count) this.drawMesh("floors", this.floorRanges[i]);
      gl.uniform4f(this.solid.u.uTint, 0, 0, 0, 0);
    }
    gl.stencilMask(0);
    gl.stencilFunc(gl.EQUAL, STENCIL_FLOOR, STENCIL_FLOOR);
    this.drawMesh("shade");
  }

  private drawShadows() {
    const { gl } = this;
    const castBy = (p: Program, heightScale?: number) => {
      this.use(p, heightScale);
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
      castBy(this.shadowInst, this.shot.planeHeightScale);
      this.drawMesh("planes", { instances: this.planeCount });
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
      this.useSolid(this.solidInst, "lit", this.shot.planeHeightScale);
      gl.uniform1f(this.solidInst.u.uFins, 1);
      this.drawMesh("planes", { instances: this.planeCount });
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
    gl.uniform1f(this.line.u.uHalfWidth, Math.max(0.32, this.shot.mpp * 0.8));
    gl.uniform1f(this.line.u.uRaise, 0.02);
    gl.uniform1f(this.line.u.uReveal, WHOLE_LINE);
    gl.uniform4f(this.line.u.uColor, ...unit(PALETTE.wallTop), 1);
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
    const glassOpacity = 0.3 - 0.2 * zoomedOut;
    gl.depthMask(false);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    this.useSolid(this.solid, "lit");
    gl.uniform1f(this.solid.u.uGlass, 1);
    gl.uniform4f(this.solid.u.uTint, 0.55, 0.69, 0.85, 0.35);
    gl.blendColor(0, 0, 0, glassOpacity);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    this.drawMesh("walls");
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private drawRides() {
    this.gl.disable(this.gl.CULL_FACE);
    this.drawRoute("rides");
  }

  private drawRoute(pass: keyof typeof ROUTE_OPACITY) {
    if (!this.meshes.route || !this.route) return;
    const { gl } = this;
    const { mpp } = this.shot;
    const [thinnest, usual, widestIndoors] = [4.6 * mpp, 8.5 * mpp, 5.6];
    const halfWidth = Math.max(thinnest, Math.min(usual, widestIndoors));
    const u = this.line.u;
    this.use(this.line);
    gl.uniform1f(u.uReveal, Math.min(this.reveal, WHOLE_LINE));
    gl.uniform1f(u.uTime, this.clock);
    gl.uniform2fv(u.uFocus, this.focus ?? [0, 0]);
    gl.uniform1f(u.uRaise, 0);
    for (const p of this.route.parts) {
      const ride = isRide(p.mode);
      const rideShadow = ride && pass === "glow";
      const inThisPass = ride ? pass === "rides" || rideShadow : pass !== "rides";
      if (!inThisPass) continue;
      gl.uniform1i(u.uStyle, pass === "glow" ? LINE_STYLE.glow : styleOf(p.mode));
      gl.uniform2f(u.uRange, p.from, p.to);
      gl.uniform1f(u.uShadow, rideShadow ? 1 : 0);
      if (rideShadow) {
        gl.uniform1f(u.uHalfWidth, halfWidth * 1.3);
        gl.uniform4f(u.uColor, 0.05, 0.16, 0.36, 0.1);
      } else {
        gl.uniform1f(u.uHalfWidth, pass === "glow" ? halfWidth * 2.2 : halfWidth);
        gl.uniform4f(u.uColor, ...unit(p.mode === "landside" ? WARN : BRAND), ROUTE_OPACITY[pass]);
      }
      this.drawMesh("route", { start: p.start, count: p.count });
    }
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
    const drawDisc = (p: Pt, kind: keyof typeof DISC_KIND, radius: Meters, heading: Degrees | null = null) => {
      gl.uniform3f(u.uCenter, p[0], 0, p[1]);
      gl.uniform1f(u.uRadius, radius);
      gl.uniform1i(u.uKind, DISC_KIND[kind]);
      gl.uniform3fv(u.uColor, unit(BRAND));
      gl.uniform2fv(u.uAim, heading === null ? [0, 0] : directionOf(heading));
      this.drawMesh("quad");
    };
    const size = Math.max(9, 40 * this.shot.mpp * this.zoomedOutShrink);
    if (this.target && this.roughly) drawDisc(this.target, "somewhere", Math.max(38, size));
    else if (this.target) drawDisc(this.target, "lounge", size);
    if (this.start && !this.walk) drawDisc(this.start, "you", size, this.startHeading);
  }

  private metersFor(px: Pixels, [x, y]: Pt, atLeast: Meters): Meters {
    const { depth } = project(this.view, this.frame, x, y);
    return Math.max(atLeast, px * this.zoomedOutShrink * this.shot.mpp * (depth / this.view.dist));
  }

  private drawFiguresOnTop() {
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
      if (q) this.drawFigure("train", [q.x, q.z], q.y * this.shot.heightScale + 0.5, q.heading, this.metersFor(46, [q.x, q.z], 16));
    }
    const you: Pt | null = at ? [at.x, at.z] : this.start;
    if (you && !(at && isRide(at.mode))) this.drawFigure("person", you, 0, at ? at.heading : (this.startHeading ?? 0), this.metersFor(40, you, 3.2));
    if (this.target && !this.roughly && this.reveal > this.routeLength * 0.85) this.drawBeacon(this.target);
  }

  private drawFigure(mesh: "person" | "train", p: Pt, up: Meters, heading: Degrees, size: Meters) {
    this.useSolid(this.solidInst, "lit", 1);
    this.gl.uniformMatrix4fv(this.solidInst.u.uVP, false, raised(this.shot.vp, up));
    this.setPose(p, heading, size);
    this.drawMesh(mesh);
  }

  private drawBeacon(p: Pt) {
    const { gl } = this;
    const width = this.metersFor(24, p, 6);
    const height = this.metersFor(78, p, 14);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    this.useSolid(this.solidInst, "unlit", height / width);
    this.setPose(p, 0, width);
    this.drawMesh("beacon");
  }

  private setPose([x, z]: Pt, heading: Degrees, size: Meters) {
    const h = rad(heading);
    this.gl.vertexAttrib4f(ATTRIBUTE.pose, x, z, Math.cos(h), Math.sin(h));
    this.gl.vertexAttrib4f(ATTRIBUTE.tintAndSize, 1, 1, 1, size);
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
    this.upload("quad", new Uint32Array([0, 1, 2, 0, 2, 3]), [{ data: new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), layout: QUAD_LAYOUT }]);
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
    const u = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(id, name)])) as Program["u"];
    return { id, u };
  }

  private put(key: MeshName, mesh: MeshData, instances?: Float32Array) {
    const vertices = { data: mesh.vertices, layout: VERTEX_LAYOUT };
    this.upload(key, mesh.indices, instances ? [vertices, { data: instances, layout: INSTANCE_LAYOUT }] : [vertices]);
  }

  private putLines(key: MeshName, lines: LineData) {
    this.upload(key, lines.indices, [{ data: lines.vertices, layout: LINE_LAYOUT }]);
  }

  private upload(key: MeshName, indices: Uint32Array, parts: { data: ArrayBuffer | Float32Array; layout: Layout }[]) {
    this.drop(key);
    const { gl } = this;
    const buffer = (target: number, data: ArrayBuffer | Float32Array | Uint32Array) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(target, b);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      return b;
    };
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const buffers = parts.map(({ data, layout }) => {
      const b = buffer(gl.ARRAY_BUFFER, data);
      for (const a of layout.attributes) {
        const bytesAsFractions = a.type !== "FLOAT";
        gl.enableVertexAttribArray(a.location);
        gl.vertexAttribPointer(a.location, a.size, gl[a.type], bytesAsFractions, layout.stride, a.offset);
        if (layout.perInstance) gl.vertexAttribDivisor(a.location, 1);
      }
      return b;
    });
    buffers.push(buffer(gl.ELEMENT_ARRAY_BUFFER, indices));
    gl.bindVertexArray(null);
    this.meshes[key] = { vao, buffers, count: indices.length };
  }

  private drop(key: MeshName) {
    const m = this.meshes[key];
    if (!m) return;
    this.gl.deleteVertexArray(m.vao);
    for (const b of m.buffers) this.gl.deleteBuffer(b);
    delete this.meshes[key];
  }

  private drawMesh(key: MeshName, { start = 0, count, instances }: { start?: number; count?: number; instances?: number } = {}) {
    const m = this.meshes[key];
    if (!m || !m.count) return;
    const { gl } = this;
    const offset = start * Uint32Array.BYTES_PER_ELEMENT;
    gl.bindVertexArray(m.vao);
    if (instances) gl.drawElementsInstanced(gl.TRIANGLES, count ?? m.count, gl.UNSIGNED_INT, offset, instances);
    else gl.drawElements(gl.TRIANGLES, count ?? m.count, gl.UNSIGNED_INT, offset);
    gl.bindVertexArray(null);
  }
}

const isRide = (mode: SegmentMode) => mode === "train" || mode === "bus";

function styleOf(mode: SegmentMode): number {
  if (mode === "walk") return LINE_STYLE.route;
  return isRide(mode) ? LINE_STYLE.dashes : LINE_STYLE.dots;
}
