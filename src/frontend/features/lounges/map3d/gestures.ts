import { MAX_TILT, clampView, groundAt, metersPerPixel, type Frame, type Pt, type View } from "./camera";

export interface GestureHost {
  view: () => View;
  frame: () => Frame;
  onView: (v: View) => void;
  onTap: (p: Pt) => void;
  onHint: (kind: "wheel" | "touch") => void;
  full: () => boolean;
  flat: () => boolean;
}

export function dragTo(v: View, f: Frame, from: Pt, px: number, py: number): View {
  const now = groundAt(v, f, px, py);
  if (!now) return v;
  const [dx, dy] = [from[0] - now[0], from[1] - now[1]];
  const most = 60 * metersPerPixel(v, f);
  const k = Math.min(1, most / (Math.hypot(dx, dy) || 1));
  return { ...v, x: v.x + dx * k, y: v.y + dy * k };
}

export function zoomAt(v: View, f: Frame, factor: number, px: number, py: number): View {
  const at = groundAt(v, f, px, py);
  const next = clampView({ ...v, dist: v.dist * factor });
  if (!at) return next;
  const after = groundAt(next, f, px, py);
  return after ? { ...next, x: next.x + at[0] - after[0], y: next.y + at[1] - after[1] } : next;
}

export function turnAt(v: View, f: Frame, deg: number, px: number, py: number): View {
  const at = groundAt(v, f, px, py);
  const next = clampView({ ...v, heading: v.heading + deg });
  if (!at) return next;
  const after = groundAt(next, f, px, py);
  return after ? { ...next, x: next.x + at[0] - after[0], y: next.y + at[1] - after[1] } : next;
}

const tapSlop = (type: string) => (type === "mouse" ? 3 : 8);

export function attachGestures(el: HTMLElement, host: GestureHost): () => void {
  const pointers = new Map<number, { x: number; y: number; type: string }>();
  let grab: Pt | null = null;
  let turning = false;
  let moved = 0;
  let downAt: Pt = [0, 0];
  let onPin = false;
  let dragEndedAt = -Infinity;
  let active = false;
  let several = false;
  let pinch: { d: number; a: number; x: number; y: number; mode: "none" | "move" | "tilt"; turned: number; sum: number; zoomed: number } | null = null;

  const local = (e: { clientX: number; clientY: number }): Pt => {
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
    if (e.pointerType === "mouse") active = true;
    several = pointers.size > 1;
    if (!several) {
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
      moved = Infinity;
      for (const [id, p] of pointers) if (p.type !== "mouse") hold(id);
    }
  };

  const move = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (p.type === "mouse" && !e.buttons) return up(e);
    const [x, y] = local(e);
    const [dx, dy] = [x - p.x, y - p.y];
    p.x = x;
    p.y = y;
    if (pointers.size === 1) {
      moved = Math.max(moved, Math.hypot(x - downAt[0], y - downAt[1]));
      if (moved < tapSlop(p.type)) return;
      if (p.type !== "mouse" && !host.full()) {
        if (!several) host.onHint("touch");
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
      const level = Math.abs(Math.sin((now.a * Math.PI) / 180)) < 0.45;
      if (!host.flat() && level && Math.abs(pinch.sum) > 14 && pinch.zoomed < 0.06 && Math.abs(pinch.turned) < 6) pinch.mode = "tilt";
      else if (pinch.zoomed > 0.06 || Math.abs(pinch.turned) > 8 || Math.abs(pinch.sum) > 26 || Math.abs(now.x - pinch.x) > 3) pinch.mode = "move";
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
    if (moved >= tapSlop(e.pointerType)) dragEndedAt = performance.now();
    else if (pointers.size === 0 && e.type === "pointerup" && !turning && !onPin) host.onTap(local(e));
    pinch = null;
    if (pointers.size === 1) {
      const p = [...pointers.values()][0];
      grab = groundAt(host.view(), host.frame(), p.x, p.y);
    }
  };

  const wheel = (e: WheelEvent) => {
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
  const touch = (e: TouchEvent) => {
    if (onControl(e) || !e.cancelable) return;
    const mayBeATapOnAPin = e.type === "touchstart" && pinAt(e) !== null;
    if (e.touches.length > 1 || (host.full() && !mayBeATapOnAPin)) e.preventDefault();
  };
  const menu = (e: MouseEvent) => {
    if (!onControl(e)) e.preventDefault();
  };
  const click = (e: MouseEvent) => {
    const endsADrag = performance.now() - dragEndedAt <= 80;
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
