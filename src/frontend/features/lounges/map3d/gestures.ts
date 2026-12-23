import type { Pt } from "@/shared/lib/map-geometry";
import { clampView, deg, groundAt, metersPerPixel, rad, shortestTurn, type Degrees, type Frame, type Pixels, type View } from "./camera";

type Pixel = [x: Pixels, y: Pixels];

export interface GestureHost {
  view: () => View;
  frame: () => Frame;
  onView: (v: View) => void;
  onTap: (at: Pixel) => void;
  onHint: (kind: "wheel" | "touch") => void;
  fullScreen: () => boolean;
  flat: () => boolean;
}

const MAX_DRAG_STEP_PX = 60;

export function dragTo(v: View, f: Frame, grabbed: Pt, px: Pixels, py: Pixels): View {
  const now = groundAt(v, f, px, py);
  if (!now) return v;
  const [dx, dy] = [grabbed[0] - now[0], grabbed[1] - now[1]];
  const maxStep = MAX_DRAG_STEP_PX * metersPerPixel(v, f);
  const k = Math.min(1, maxStep / (Math.hypot(dx, dy) || 1));
  return { ...v, x: v.x + dx * k, y: v.y + dy * k };
}

function keepGroundUnder(px: Pixels, py: Pixels, f: Frame, before: View, after: View): View {
  const was = groundAt(before, f, px, py);
  const is = groundAt(after, f, px, py);
  return was && is ? { ...after, x: after.x + was[0] - is[0], y: after.y + was[1] - is[1] } : after;
}

export function zoomAt(v: View, f: Frame, distFactor: number, px: Pixels, py: Pixels): View {
  return keepGroundUnder(px, py, f, v, clampView({ ...v, dist: v.dist * distFactor }));
}

export function turnAt(v: View, f: Frame, by: Degrees, px: Pixels, py: Pixels): View {
  return keepGroundUnder(px, py, f, v, clampView({ ...v, heading: v.heading + by }));
}

interface TwoFingers {
  apart: Pixels;
  angle: Degrees;
  x: Pixels;
  y: Pixels;
}

interface Pinch extends TwoFingers {
  mode: "undecided" | "move" | "tilt";
  zoomed: number;
  turned: Degrees;
  slidDown: Pixels;
}

const PINCH_ZOOM_SLOP = 0.06;
const PINCH_TURN_SLOP_DEGREES = 8;

function pinchMode(p: Pinch, now: TwoFingers, flat: boolean): Pinch["mode"] {
  const sideBySide = Math.abs(Math.sin(rad(now.angle))) < 0.45;
  const slidTogether = p.zoomed < PINCH_ZOOM_SLOP && Math.abs(p.turned) < 6 && Math.abs(p.slidDown) > 14;
  if (!flat && sideBySide && slidTogether) return "tilt";
  const movedAside = Math.abs(now.x - p.x) > 3;
  return p.zoomed > PINCH_ZOOM_SLOP || Math.abs(p.turned) > PINCH_TURN_SLOP_DEGREES || Math.abs(p.slidDown) > 26 || movedAside ? "move" : "undecided";
}

interface SafariTrackpadPinch extends Event {
  scale: number;
  clientX: Pixels;
  clientY: Pixels;
}

const RIGHT_BUTTON = 2;
const WHEEL_LINE_PX = 16;
const MAX_WHEEL_STEP_PX = 60;
const CLICK_AFTER_DRAG_MS = 80;
const tapSlop = (pointerType: string): Pixels => (pointerType === "mouse" ? 3 : 8);

export function attachGestures(el: HTMLElement, host: GestureHost): () => void {
  const pointers = new Map<number, { x: Pixels; y: Pixels; type: string }>();
  let grab: Pt | null = null;
  let turning = false;
  let moved: Pixels = 0;
  let downAt: Pixel = [0, 0];
  let beganOnPin = false;
  let dragEndedAt = -Infinity;
  let clickedMap = false;
  let hadTwoFingers = false;
  let pinch: Pinch | null = null;

  const local = (e: { clientX: number; clientY: number }): Pixel => {
    const r = el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const pinAt = (e: Event) => (e.target as Element | null)?.closest("[data-map-pin]") ?? null;
  const onControl = (e: Event) => !pinAt(e) && (e.target as Element | null)?.closest("button, a") !== null;
  const hold = (id: number) => {
    if (!el.hasPointerCapture(id)) el.setPointerCapture(id);
  };

  const down = (e: PointerEvent) => {
    if (onControl(e)) return;
    const [x, y] = local(e);
    pointers.set(e.pointerId, { x, y, type: e.pointerType });
    if (e.pointerType === "mouse") clickedMap = true;
    hadTwoFingers = pointers.size > 1;
    if (!hadTwoFingers) {
      moved = 0;
      downAt = [x, y];
      beganOnPin = pinAt(e) !== null;
      turning = (e.button === RIGHT_BUTTON || e.ctrlKey || e.metaKey || e.shiftKey) && !host.flat();
      grab = groundAt(host.view(), host.frame(), x, y);
      if (e.pointerType === "mouse" && !beganOnPin) {
        hold(e.pointerId);
        el.style.cursor = "grabbing";
      }
    } else {
      grab = null;
      pinch = null;
      moved = Infinity;
      for (const [id, p] of pointers) if (p.type !== "mouse") hold(id);
    }
  };

  const move = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const releasedOffMap = p.type === "mouse" && !e.buttons;
    if (releasedOffMap) return up(e);
    const [x, y] = local(e);
    const [dx, dy] = [x - p.x, y - p.y];
    p.x = x;
    p.y = y;
    if (pointers.size === 2) return movePinch();
    if (pointers.size !== 1) return;
    moved = Math.max(moved, Math.hypot(x - downAt[0], y - downAt[1]));
    if (moved < tapSlop(p.type)) return;
    if (p.type !== "mouse" && !host.fullScreen()) {
      if (!hadTwoFingers) host.onHint("touch");
      return;
    }
    if (beganOnPin) {
      hold(e.pointerId);
      if (p.type === "mouse") el.style.cursor = "grabbing";
    }
    if (turning) {
      const v = host.view();
      host.onView({ ...v, heading: v.heading - dx * 0.35, tilt: v.tilt - dy * 0.3 });
    } else if (grab) host.onView(dragTo(host.view(), host.frame(), grab, x, y));
  };

  const movePinch = () => {
    const [a, b] = [...pointers.values()];
    const now: TwoFingers = { apart: Math.hypot(a.x - b.x, a.y - b.y), angle: deg(Math.atan2(b.y - a.y, b.x - a.x)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (!pinch) {
      pinch = { ...now, mode: "undecided", zoomed: 0, turned: 0, slidDown: 0 };
      return;
    }
    const turnedBy = shortestTurn(pinch.angle, now.angle);
    const slidBy = now.y - pinch.y;
    pinch.turned += turnedBy;
    pinch.zoomed += Math.abs(Math.log(now.apart / pinch.apart));
    pinch.slidDown += slidBy;
    if (pinch.mode === "undecided") pinch.mode = pinchMode(pinch, now, host.flat());
    let v = host.view();
    const f = host.frame();
    if (pinch.mode === "tilt") v = { ...v, tilt: v.tilt - slidBy * 0.32 };
    else {
      const from = groundAt(v, f, pinch.x, pinch.y);
      if (from) v = dragTo(v, f, from, now.x, now.y);
      v = zoomAt(v, f, pinch.apart / Math.max(1, now.apart), now.x, now.y);
      if (Math.abs(pinch.turned) > PINCH_TURN_SLOP_DEGREES && !host.flat()) v = turnAt(v, f, -turnedBy, now.x, now.y);
    }
    pinch = { ...pinch, ...now };
    host.onView(v);
  };

  const up = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    el.style.cursor = "";
    if (moved >= tapSlop(e.pointerType)) dragEndedAt = performance.now();
    else if (pointers.size === 0 && e.type === "pointerup" && !turning && !beganOnPin) host.onTap(local(e));
    pinch = null;
    if (pointers.size === 1) {
      const [remaining] = pointers.values();
      grab = groundAt(host.view(), host.frame(), remaining.x, remaining.y);
    }
  };

  const wheel = (e: WheelEvent) => {
    const zooms = e.ctrlKey || e.metaKey || clickedMap || host.fullScreen();
    if (!zooms) {
      if (Math.abs(e.deltaY) > 3) host.onHint("wheel");
      return;
    }
    e.preventDefault();
    const [x, y] = local(e);
    const scrolled: Pixels = e.deltaMode === e.DOM_DELTA_LINE ? e.deltaY * WHEEL_LINE_PX : e.deltaY;
    const step = Math.max(-MAX_WHEEL_STEP_PX, Math.min(MAX_WHEEL_STEP_PX, scrolled));
    const trackpadPinch = e.ctrlKey;
    host.onView(zoomAt(host.view(), host.frame(), Math.exp(step * (trackpadPinch ? 0.012 : 0.0035)), x, y));
  };
  let pinchedTo = 1;
  const safariPinchStart = (e: Event) => {
    e.preventDefault();
    pinchedTo = 1;
  };
  const safariPinchChange = (e: Event) => {
    e.preventDefault();
    const pinched = e as SafariTrackpadPinch;
    const isOnTouchscreen = pointers.size > 0;
    if (!isOnTouchscreen) host.onView(zoomAt(host.view(), host.frame(), pinchedTo / pinched.scale, ...local(pinched)));
    pinchedTo = pinched.scale;
  };
  const leave = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && pointers.size === 0) clickedMap = false;
  };
  const keepPageStill = (e: TouchEvent) => {
    if (onControl(e) || !e.cancelable) return;
    const mayBeATapOnAPin = e.type === "touchstart" && pinAt(e) !== null;
    if (e.touches.length > 1 || (host.fullScreen() && !mayBeATapOnAPin)) e.preventDefault();
  };
  const menu = (e: MouseEvent) => {
    if (!onControl(e)) e.preventDefault();
  };
  const noClickAfterDrag = (e: MouseEvent) => {
    const endsADrag = performance.now() - dragEndedAt <= CLICK_AFTER_DRAG_MS;
    if (!endsADrag || !pinAt(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  el.addEventListener("pointerleave", leave);
  el.addEventListener("wheel", wheel, { passive: false });
  el.addEventListener("gesturestart", safariPinchStart);
  el.addEventListener("gesturechange", safariPinchChange);
  el.addEventListener("touchstart", keepPageStill, { passive: false });
  el.addEventListener("touchmove", keepPageStill, { passive: false });
  el.addEventListener("contextmenu", menu);
  el.addEventListener("click", noClickAfterDrag, true);
  return () => {
    el.removeEventListener("pointerdown", down);
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", up);
    el.removeEventListener("pointerleave", leave);
    el.removeEventListener("wheel", wheel);
    el.removeEventListener("gesturestart", safariPinchStart);
    el.removeEventListener("gesturechange", safariPinchChange);
    el.removeEventListener("touchstart", keepPageStill);
    el.removeEventListener("touchmove", keepPageStill);
    el.removeEventListener("contextmenu", menu);
    el.removeEventListener("click", noClickAfterDrag, true);
  };
}
