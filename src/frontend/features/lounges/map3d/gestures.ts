import { MAX_TILT, clampView, groundAt, metersPerPixel, type Frame, type Pt, type View } from "./camera";

/**
 * Moving the 3D map by hand. A mouse drags it, and turns and tilts it with the right button or Ctrl; the wheel zooms
 * once you've clicked the map (or with Ctrl or ⌘, which is also a trackpad's pinch), so scrolling the page past it
 * doesn't get stuck. On a touchscreen two fingers move, zoom, turn and tilt it, and one finger scrolls the page, except
 * in full screen, where it moves the map. A drag or a pinch can start on a lounge's pin; a tap there is the pin's own.
 */

export interface GestureHost {
  view: () => View;
  frame: () => Frame;
  /** A new view from a gesture. */
  onView: (v: View) => void;
  /** A click or tap that didn't move, in the map's pixels. */
  onTap: (p: Pt) => void;
  /** They tried to move or zoom the map in a way that scrolls the page instead. */
  onHint: (kind: "wheel" | "touch") => void;
  /** Full screen: nothing else to scroll. */
  full: () => boolean;
  /** Turning and tilting are off in the flat view. */
  flat: () => boolean;
}

/** The view after dragging the ground point `from` to where the pointer is now. */
export function dragTo(v: View, f: Frame, from: Pt, px: number, py: number): View {
  const now = groundAt(v, f, px, py);
  if (!now) return v;
  const [dx, dy] = [from[0] - now[0], from[1] - now[1]];
  // Near the horizon a pixel is a long way: don't fling the map.
  const most = 60 * metersPerPixel(v, f);
  const k = Math.min(1, most / (Math.hypot(dx, dy) || 1));
  return { ...v, x: v.x + dx * k, y: v.y + dy * k };
}

/** The view zoomed by `factor` (below 1 is closer), keeping the point under a pixel where it is. */
export function zoomAt(v: View, f: Frame, factor: number, px: number, py: number): View {
  const at = groundAt(v, f, px, py);
  const next = clampView({ ...v, dist: v.dist * factor });
  if (!at) return next;
  const after = groundAt(next, f, px, py);
  return after ? { ...next, x: next.x + at[0] - after[0], y: next.y + at[1] - after[1] } : next;
}

/** The view turned by `deg` around the point under a pixel. */
export function turnAt(v: View, f: Frame, deg: number, px: number, py: number): View {
  const at = groundAt(v, f, px, py);
  const next = clampView({ ...v, heading: v.heading + deg });
  if (!at) return next;
  const after = groundAt(next, f, px, py);
  return after ? { ...next, x: next.x + at[0] - after[0], y: next.y + at[1] - after[1] } : next;
}

/** How far a press may stray, in pixels, and still be a click or a tap. */
const SLOP = (type: string) => (type === "mouse" ? 3 : 8);

export function attachGestures(el: HTMLElement, host: GestureHost): () => void {
  const pointers = new Map<number, { x: number; y: number; type: string }>();
  let grab: Pt | null = null;
  let turning = false;
  let moved = 0;
  let downAt: Pt = [0, 0];
  /** The press began on a lounge's pin. */
  let onPin = false;
  /** When a drag or a pinch last let go. */
  let letGo = -Infinity;
  let active = false;
  /** Two fingers: the last distance, angle and middle, and whether they tilt or turn. */
  let pinch: { d: number; a: number; x: number; y: number; mode: "none" | "move" | "tilt"; turned: number; sum: number; zoomed: number } | null = null;

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const pinAt = (e: Event) => (e.target as Element | null)?.closest("[data-map-pin]") ?? null;
  /** Buttons, links and menus over the map handle their own presses. */
  const onControl = (e: Event) => !pinAt(e) && (e.target as Element | null)?.closest("button, a, [data-map-ui]") !== null;
  /** Follow this pointer wherever it goes from here on; the pin it began on then gets no click. */
  const hold = (id: number) => {
    if (!el.hasPointerCapture(id)) el.setPointerCapture(id);
  };

  const down = (e: PointerEvent) => {
    if (onControl(e)) return;
    const [x, y] = local(e);
    pointers.set(e.pointerId, { x, y, type: e.pointerType });
    if (e.pointerType === "mouse") active = true;
    if (pointers.size === 1) {
      moved = 0;
      downAt = [x, y];
      onPin = pinAt(e) !== null;
      turning = (e.button === 2 || e.ctrlKey || e.metaKey || e.shiftKey) && !host.flat();
      grab = groundAt(host.view(), host.frame(), x, y);
      if (e.pointerType === "mouse" && !onPin) {
        hold(e.pointerId);
        el.style.cursor = "grabbing";
      }
    } else {
      grab = null;
      pinch = null;
      moved = 99;
      for (const [id, p] of pointers) if (p.type !== "mouse") hold(id);
    }
  };

  const move = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    // Let go of outside the map, before it was held.
    if (p.type === "mouse" && !e.buttons) return up(e);
    const [x, y] = local(e);
    const [dx, dy] = [x - p.x, y - p.y];
    p.x = x;
    p.y = y;
    if (pointers.size === 1) {
      moved = Math.max(moved, Math.hypot(x - downAt[0], y - downAt[1]));
      if (moved < SLOP(p.type)) return;
      if (p.type !== "mouse" && !host.full()) {
        host.onHint("touch");
        return;
      }
      if (onPin) {
        hold(e.pointerId);
        if (p.type === "mouse") el.style.cursor = "grabbing";
      }
      if (turning) {
        const v = host.view();
        host.onView({ ...v, heading: v.heading - dx * 0.35, tilt: Math.min(MAX_TILT, Math.max(0, v.tilt - dy * 0.3)) });
      } else if (grab) host.onView(dragTo(host.view(), host.frame(), grab, x, y));
      return;
    }
    if (pointers.size !== 2) return;
    const [a, b] = [...pointers.values()];
    const now = { d: Math.hypot(a.x - b.x, a.y - b.y), a: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (!pinch) {
      pinch = { ...now, mode: "none", turned: 0, sum: 0, zoomed: 0 };
      return;
    }
    let v = host.view();
    const f = host.frame();
    const da = ((((now.a - pinch.a) % 360) + 540) % 360) - 180;
    pinch.turned += da;
    pinch.zoomed += Math.abs(Math.log(now.d / pinch.d));
    pinch.sum += now.y - pinch.y;
    if (pinch.mode === "none") {
      // Two fingers side by side moving up or down together tilt the map; anything else moves it.
      const level = Math.abs(Math.sin((now.a * Math.PI) / 180)) < 0.45;
      if (!host.flat() && level && Math.abs(pinch.sum) > 14 && pinch.zoomed < 0.06 && Math.abs(pinch.turned) < 6) pinch.mode = "tilt";
      else if (pinch.zoomed > 0.06 || Math.abs(pinch.turned) > 8 || Math.abs(pinch.sum) > 26 || Math.hypot(now.x - pinch.x, 0) > 3) pinch.mode = "move";
    }
    if (pinch.mode === "tilt") v = { ...v, tilt: Math.min(MAX_TILT, Math.max(0, v.tilt - (now.y - pinch.y) * 0.32)) };
    else {
      const from = groundAt(v, f, pinch.x, pinch.y);
      if (from) v = dragTo(v, f, from, now.x, now.y);
      v = zoomAt(v, f, pinch.d / Math.max(1, now.d), now.x, now.y);
      if (Math.abs(pinch.turned) > 8 && !host.flat()) v = turnAt(v, f, -da, now.x, now.y);
    }
    pinch = { ...pinch, ...now };
    host.onView(v);
  };

  const up = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    el.style.cursor = "";
    if (moved >= SLOP(e.pointerType)) letGo = performance.now();
    else if (pointers.size === 0 && e.type === "pointerup" && !turning && !onPin) host.onTap(local(e));
    pinch = null;
    // One finger left: go on from where it is.
    if (pointers.size === 1) {
      const p = [...pointers.values()][0];
      grab = groundAt(host.view(), host.frame(), p.x, p.y);
    }
  };

  const wheel = (e: WheelEvent) => {
    if ((e.target as Element | null)?.closest("[data-map-scroll]")) return;
    const zooms = e.ctrlKey || e.metaKey || active || host.full();
    if (!zooms) {
      if (Math.abs(e.deltaY) > 3) host.onHint("wheel");
      return;
    }
    e.preventDefault();
    const [x, y] = local(e);
    const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    host.onView(zoomAt(host.view(), host.frame(), Math.exp(Math.max(-60, Math.min(60, step)) * (e.ctrlKey ? 0.012 : 0.0035)), x, y));
  };
  const leave = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && pointers.size === 0) active = false;
  };
  // Two fingers are for the map: keep the browser from scrolling or zooming the page with them. One finger on a pin may
  // yet be a tap, which the browser only turns into a click when it's left alone.
  const touch = (e: TouchEvent) => {
    if (onControl(e) || !e.cancelable) return;
    if (e.touches.length > 1 || (host.full() && !(e.type === "touchstart" && pinAt(e)))) e.preventDefault();
  };
  const menu = (e: MouseEvent) => {
    if (!onControl(e)) e.preventDefault();
  };
  // Letting go of the map over a pin isn't a click on it, whichever element the browser gives that click to.
  const click = (e: MouseEvent) => {
    if (performance.now() - letGo > 80 || !pinAt(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  el.addEventListener("pointerleave", leave);
  el.addEventListener("wheel", wheel, { passive: false });
  el.addEventListener("touchstart", touch, { passive: false });
  el.addEventListener("touchmove", touch, { passive: false });
  el.addEventListener("contextmenu", menu);
  el.addEventListener("click", click, true);
  return () => {
    el.removeEventListener("pointerdown", down);
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", up);
    el.removeEventListener("pointerleave", leave);
    el.removeEventListener("wheel", wheel);
    el.removeEventListener("touchstart", touch);
    el.removeEventListener("touchmove", touch);
    el.removeEventListener("contextmenu", menu);
    el.removeEventListener("click", click, true);
  };
}
