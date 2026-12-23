"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Compass, LocateFixed, Maximize2, Minimize2, Minus, Navigation, Play, Plus, Square } from "lucide-react";
import type { Lounge } from "@/shared/data/types";
import type { AirportNav } from "@/shared/data/airport-nav";
import { loungeNetworks } from "@/shared/data/networks";
import { gateNodes, loungePoint, originGeometry, placeAt, terminalGates, zoneMarkers, type AirportMapData, type Pt, type RouteGeometry } from "@/shared/lib/airport-map";
import type { AirportScene } from "@/shared/lib/airport-scene";
import { cn } from "@/shared/lib/format";
import { gateText } from "@/shared/lib/gate-refs";
import { gateOf } from "@/shared/lib/lounge-directory";
import { stretchOf } from "@/shared/lib/measured-route";
import { isOutside, zoneForLounge, type Origin } from "@/shared/lib/wayfinding";
import type { LoungeWay } from "../lounge-ways";
import { MapCredit } from "../map-credit";
import { shortLoungeName, zoneLabels } from "../map-labels";
import type { Spot } from "../use-location";
import { clampView, fitView, groundAt, metersPerPixel, project, routeHeading, type Frame, type View } from "./camera";
import { MapEngine, type FrameInfo } from "./engine";
import { alongRoute, inRing } from "./geometry";
import { attachGestures, turnAt, zoomAt } from "./gestures";
import { PIN_R, PIN_R_SELECTED, Space, TAKEN, drawLabels, placeMarks, placePopup, youSize, type LabelScene, type PlacedPin } from "./overlay";
import { useFullScreen } from "./use-full-screen";
import { WayCard } from "./way-card";

export interface AirportMap3DProps {
  data: AirportMapData;
  scene: AirportScene | null | undefined;
  nav: AirportNav;
  /** Every lounge shown, in the list's order (closest first). */
  ways: LoungeWay[];
  selected: LoungeWay | null;
  /** The way to the chosen lounge, or null when there's none to show. */
  geo: RouteGeometry | null;
  /** The ways are being worked out: keep what's on the map until they are. */
  pending: boolean;
  origin: Origin | null;
  /** Where they are is an exact spot from the phone. */
  here: boolean;
  /** Zones the way goes through. */
  zones: readonly string[];
  /** Feet and miles, as in the United States. */
  miles: boolean;
  /** The step whose stretch is brought out, or null for the whole way. */
  step: number | null;
  onStep: (i: number | null) => void;
  onPick: (l: Lounge) => void;
  /** Start from a spot on the map. */
  onStart: (spot: Spot) => void;
  /** This browser can't draw it. */
  onUnsupported: () => void;
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Edges kept clear of the route: the card at the top, the buttons at the right and bottom. */
const PAD = { top: 92, right: 58, bottom: 58, left: 22 };
/** From the chosen lounge's spot on the floor to the top of its pin, and a little air. */
const PIN_HEIGHT = 2 * PIN_R_SELECTED + 48;

const zoneName = (nav: AirportNav, id: string) => zoneLabels(nav.zones).get(id) ?? id;

/** What to call where you are on the map. */
function youLabel(nav: AirportNav, origin: Origin | null, geo: RouteGeometry | null, here: boolean, clears: LoungeWay["clears"]): string {
  if (here) return "You are here";
  // Before security, the way starts past the checkpoint; with nothing to wait in line for there, the lounge is before it too.
  if (!origin?.zone || (origin.kind === "landside" && !isOutside(nav, origin.zone))) return clears ? `After ${clears}` : "Before security";
  const gate = origin.kind === "gate" && geo?.startAt !== "zone" ? origin.gate : undefined;
  if (gate) return `You · Gate ${gate.label}`;
  return geo?.startAt === "spot" ? "You are here" : `You · ${zoneName(nav, origin.zone)}`;
}

/**
 * The airport in 3D: its terminals cut open, with you, every lounge and the way to the chosen one. Drawn by MapEngine;
 * this holds the pins, labels and controls over it.
 */
export default function AirportMap3D(given: AirportMap3DProps) {
  const { data, scene, nav, ways, selected, origin, pending, miles, step, onStep, onPick, onStart } = given;
  const target = selected?.lounge ?? null;
  // With no lounge to go to, still where you are.
  const alone = useMemo(() => (target || !origin ? null : originGeometry(data, nav, origin)), [target, origin, data, nav]);
  const geo = target ? given.geo : alone;
  const props = { ...given, geo };
  const steps = useMemo(() => selected?.steps ?? [], [selected]);
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const glCanvas = useRef<HTMLCanvasElement>(null);
  const textCanvas = useRef<HTMLCanvasElement>(null);
  const compass = useRef<HTMLSpanElement>(null);
  const menuEl = useRef<HTMLButtonElement>(null);
  const menuDot = useRef<HTMLSpanElement>(null);
  const cardEl = useRef<HTMLDivElement>(null);
  const sideEl = useRef<HTMLDivElement>(null);
  const barEl = useRef<HTMLDivElement>(null);
  const creditEl = useRef<HTMLDivElement>(null);
  const fullButton = useRef<HTMLButtonElement>(null);
  const pinEls = useRef(new Map<string, HTMLButtonElement>());
  const pinLabels = useRef(new Map<string, { el: HTMLElement; w: number; h: number }>());
  const pinSpots = useRef(new Map<string, number>());
  const engine = useRef<MapEngine | null>(null);
  const frame = useRef<Frame>({ width: 1, height: 1, pad: PAD });
  /** The user has moved the map since it last framed the route. */
  const moved = useRef(false);
  /** The way that's drawn: null before anything is, "" while it's just the airport. */
  const shown = useRef<string | null>(null);
  /** A step's stretch is brought out. */
  const hadStep = useRef(false);
  /** The step the preview has got to, which it told the page. */
  const walkStep = useRef<number | null>(null);
  /** Counts the engines made: a page that's come back to gets a new one, which has everything to draw again. */
  const [ready, setReady] = useState(0);
  const [flat, setFlat] = useState(false);
  const [full, setFull] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ spot: Spot; title: string } | null>(null);
  /** The map isn't where it was put: offer to bring the way back into view. */
  const [away, setAway] = useState(false);

  // --- What the labels say, worked out once per route ---------------------------------------------------------
  const spots = useMemo(() => {
    const m = new Map<string, Pt>();
    for (const { lounge } of ways) {
      const p = loungePoint(data, nav, lounge);
      if (p) m.set(lounge.id, p);
    }
    return m;
  }, [data, nav, ways]);
  const markers = useMemo(() => {
    const names = zoneLabels(nav.zones);
    return zoneMarkers(data, nav).map((m) => ({ id: m.zone.id, text: names.get(m.zone.id)!, spots: [m.p, ...m.alt] }));
  }, [data, nav]);
  const end = target ? (spots.get(target.id) ?? geo?.end ?? null) : null;
  const pinList = useMemo(() => ways.filter((w) => spots.has(w.lounge.id)), [ways, spots]);
  /** The gates that stand out: yours, and the one the lounge is by. */
  const marked = useMemo(() => {
    const yours = origin?.kind === "gate" && origin.gate ? gateNodes(data, nav, origin.zone, origin.gate.label) : [];
    const by = target && gateOf(target);
    const its = by ? gateNodes(data, nav, zoneForLounge(nav, target)?.id ?? "", by) : [];
    const near = (p: Pt | null | undefined) => (g: { x: number; y: number }) => Boolean(p && Math.hypot(g.x - p[0], g.y - p[1]) < 60);
    return new Set([...yours.filter(near(geo?.start)), ...its.filter(near(end))]);
  }, [data, nav, origin, target, geo, end]);

  // The latest of everything the frame callback reads (it runs outside React's renders).
  const live = useRef({ props, steps, flat, full, playing, menu, spots, markers, pinList, marked, end });
  useLayoutEffect(() => {
    live.current = { props, steps, flat, full, playing, menu, spots, markers, pinList, marked, end };
  });

  /** Places pins and writes labels for the frame just drawn. */
  const layout = useCallback((info: FrameInfo) => {
    const { props: q, steps: qSteps, menu: m, spots: at, markers: zonesHere, pinList: list, marked: ends } = live.current;
    const e = engine.current;
    const canvas = textCanvas.current;
    const ctx = canvas?.getContext("2d");
    if (!e || !canvas || !ctx || !stage.current) return;
    const { view, lift } = info;
    const f = info.frame;
    const space = new Space(f.width, f.height);
    // The card and the buttons.
    const edge = stage.current.getBoundingClientRect();
    for (const el of [cardEl.current, sideEl.current, barEl.current, creditEl.current]) {
      const r = el?.getBoundingClientRect();
      if (r?.width) space.take(r.left - edge.left - 5, r.top - edge.top - 5, r.width + 10, r.height + 10, TAKEN.cover);
    }
    const you = q.geo?.start && info.walkAt === null ? q.geo.start : null;
    const walker = info.walkAt !== null ? alongRoute(e.path, info.walkAt) : null;
    const label = youLabel(q.nav, q.origin, q.geo, q.here, q.selected?.clears ?? null);
    const mpp = metersPerPixel(view, f);
    const chosen = q.selected?.lounge.id ?? null;
    const order = [...list].sort((a, b) => Number(b.lounge.id === chosen) - Number(a.lounge.id === chosen) || Number(a.state === "no" || a.state === "closed") - Number(b.state === "no" || b.state === "closed"));
    const placed = placeMarks(
      {
        pins: order.map((p) => ({ id: p.lounge.id, x: at.get(p.lounge.id)![0], y: at.get(p.lounge.id)![1], selected: p.lounge.id === chosen, label: pinLabels.current.get(p.lounge.id) ?? { w: 120, h: 22 } })),
        you: you ? { x: you[0], y: you[1], tag: youSize(ctx, label) } : walker ? { x: walker.x, y: walker.z, tag: null } : null,
        line: e.path.map((p) => project(view, f, p.x, p.z, p.y * lift)).filter((p) => p.depth > 0),
        names: mpp < 1.7 || !chosen,
        last: pinSpots.current,
      },
      view,
      f,
      space,
    );
    const where = new Map<string, PlacedPin>(placed.pins.map((p) => [p.id, p]));
    for (const [id, el] of pinEls.current) {
      const p = where.get(id);
      if (!p) {
        // Its name too: a visible part shows even inside a hidden button. One with the focus only moves out of sight,
        // since hiding it would send the focus back to the top of the page.
        const kept = el === document.activeElement;
        el.style.visibility = kept ? "visible" : "hidden";
        if (kept) el.style.transform = "translate3d(-300px, -300px, 0)";
        el.dataset.named = "no";
        continue;
      }
      el.style.visibility = "visible";
      el.style.transform = `translate3d(${(p.x - p.r).toFixed(1)}px, ${(p.y - p.r).toFixed(1)}px, 0)`;
      el.style.zIndex = id === chosen ? "900" : String(Math.round(Math.min(800, Math.max(1, p.gy))));
      const name = pinLabels.current.get(id);
      if (!name) continue;
      // Without room for it, the name shows on hover or focus, beside the badge.
      const [nx, ny] = p.name ? [p.name.x - p.x + p.r, p.name.y - p.y + p.r] : [p.x + p.r + name.w > f.width ? -name.w - 4 : 2 * p.r + 4, p.r - name.h / 2];
      name.el.style.transform = `translate(${nx.toFixed(1)}px, ${ny.toFixed(1)}px)`;
      el.dataset.named = p.name ? "yes" : "no";
    }

    const onWay = new Set(q.zones);
    const rides: LabelScene["rides"] = [];
    const used = new Map<string, number>();
    for (const part of e.routeParts) {
      if (part.mode !== "train" && part.mode !== "bus" && part.mode !== "landside") continue;
      const n = used.get(part.mode) ?? 0;
      used.set(part.mode, n + 1);
      const s = qSteps.filter((x) => x.kind === part.mode)[n];
      const p = alongRoute(e.path, (part.from + part.to) / 2);
      if (p) rides.push({ x: p.x, y: p.z, up: p.y, text: `${part.mode === "train" ? "Train" : part.mode === "bus" ? "Bus" : "Outside security"}${s ? ` · ${s.minutes} min` : ""}`, warn: part.mode === "landside" });
    }
    const ratio = canvas.width / Math.max(1, f.width);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, f.width, f.height);
    drawLabels(
      ctx,
      {
        you: placed.you ? { ...placed.you, text: label } : null,
        rides,
        zones: zonesHere.map((z) => ({ text: z.text, main: onWay.has(z.id), spots: z.spots })),
        gates: q.data.gates.map((g) => ({ ref: gateText(g.ref), x: g.x, y: g.y, main: ends.has(g) })),
        pins: placed.pins,
        selected: chosen,
      },
      view,
      f,
      lift,
      space,
    );
    if (compass.current) compass.current.style.transform = `rotate(${(-view.heading).toFixed(1)}deg)`;
    if (m && menuEl.current && menuDot.current) {
      const p = project(view, f, m.spot.at[0], m.spot.at[1]);
      const to = placePopup(p, { w: menuEl.current.offsetWidth, h: menuEl.current.offsetHeight }, f, space);
      for (const el of [menuEl.current, menuDot.current]) el.style.visibility = to ? "visible" : "hidden";
      menuDot.current.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
      if (to) menuEl.current.style.transform = `translate3d(${to.x.toFixed(1)}px, ${to.y.toFixed(1)}px, 0)`;
    }
    // Tell the page which step the preview has got to, unless another was picked just now.
    if (info.walkAt !== null && qSteps.length && q.step === walkStep.current) {
      const share = info.walkAt / Math.max(1, e.routeLength);
      const i = qSteps.findIndex((s) => s.span && share <= s.span[1] + 1e-4 && share >= s.span[0] - 1e-4);
      if (i >= 0 && i !== q.step) {
        walkStep.current = i;
        q.onStep(i);
      }
    }
  }, []);

  // --- The camera ----------------------------------------------------------------------------------------------
  /** The view that shows the whole route (or a stretch of it), you at the bottom; without one, the airport. */
  const frameRoute = useCallback((span?: readonly [number, number] | null): View => {
    const e = engine.current!;
    const { props: q, flat: isFlat, end: to, pinList: list, spots: at } = live.current;
    // Below the card at the top, with room for a pin to stand above its spot.
    const card = cardEl.current ? cardEl.current.offsetTop + cardEl.current.offsetHeight : 0;
    const f = frame.current;
    const below = (px: number) => ({ ...f.pad, top: Math.max(f.pad.top, card + px) });
    // The airport until the first way is drawn.
    const none = shown.current === "";
    // A stretch from its first meter to its last, with the bends between them.
    const [from, till] = span ? [span[0] * e.routeLength, span[1] * e.routeLength] : [0, 0];
    const ends = span ? [alongRoute(e.path, from), alongRoute(e.path, till)] : [];
    const path = !span ? e.path : [ends[0], ...e.path.filter((p) => p.at > from && p.at < till), ends[1]].filter((p) => p !== null);
    const pts: [number, number, number][] = path.map((p) => [p.x, p.z, p.y * 1.6]);
    if (!none && to && !path.length) for (const p of [q.geo?.start, to]) if (p) pts.push([p[0], p[1], 0]);
    if (!pts.length) {
      // Nothing chosen: the terminals, to their far ends, and the lounges in them.
      const all: Pt[] = [...terminalGates(q.data, q.nav).map((g): Pt => [g.x, g.y]), ...list.map((p) => at.get(p.lounge.id)!)];
      const inUse = (ring: readonly Pt[]) => all.some((p) => inRing(p, ring));
      all.push(...q.data.terminals.flatMap((t) => t.rings).filter(inUse).flat());
      // There's no card at the top then, just the pins' height to allow for.
      return fitView(all, 0, isFlat ? 0 : 50, f, 20, 500, { ...f.pad, top: 44 });
    }
    // Too short to have a direction of its own: up is the way you're walking.
    const spot = span && till - from < 10 ? ends[0] : null;
    const heading = isFlat ? 0 : spot ? spot.heading : routeHeading(pts.map((p): Pt => [p[0], p[1]]), { ...f, pad: below(32) });
    const fit = (pad: Frame["pad"]) => {
      const v = fitView(pts, heading, isFlat ? 0 : 54, f, 34, span ? 240 : 330, pad);
      // Long ways lie flatter to the eye from further up.
      return v.dist > 1500 && !isFlat ? fitView(pts, heading, 47, f, 34, 330, pad) : v;
    };
    const v = fit(below(32));
    // The lounge's pin stands well above its spot: lower everything when the card would cover it.
    const foot = to && card ? project(v, f, to[0], to[1]) : null;
    const under = foot && foot.x > 0 && foot.x < f.width && foot.y > 0 && foot.y < card + PIN_HEIGHT;
    return under ? fit(below(PIN_HEIGHT)) : v;
  }, []);

  /** The view for what's shown now: the step picked, or the whole way. */
  const frameNow = useCallback((): View => {
    const { steps: all, props: q } = live.current;
    return frameRoute(q.step === null ? null : stretchOf(all, q.step));
  }, [frameRoute]);

  const fly = useCallback((v: View, ms = 950) => {
    moved.current = false;
    setAway(false);
    engine.current?.flyTo(v, ms);
  }, []);
  const wander = useCallback(() => {
    if (!moved.current) setAway(true);
    moved.current = true;
  }, []);

  // An engine for as long as the map is on the page. A page that's left is kept for a while, without its effects, so
  // coming back to it makes another, on the same canvas.
  useEffect(() => {
    const canvas = glCanvas.current!;
    const e = MapEngine.create(canvas, { onFrame: layout, onLost: () => {}, still: reducedMotion() });
    if (!e) {
      live.current.props.onUnsupported();
      return;
    }
    engine.current = e;
    // For checking the map from a test or the console.
    (canvas as HTMLCanvasElement & { map?: MapEngine }).map = e;
    shown.current = null;
    moved.current = false;
    hadStep.current = false;
    setReady((n) => n + 1);
    return () => {
      e.stopWalk("taken");
      setMenu(null);
      setFull(false);
      engine.current = null;
      e.destroy();
    };
  }, [layout]);

  // The size on screen, and only drawing while it can be seen.
  useLayoutEffect(() => {
    const el = stage.current;
    const e = engine.current;
    if (!el || !e || !ready) return;
    const measure = () => {
      const [width, height] = [el.clientWidth, el.clientHeight];
      if (width < 2 || height < 2) return;
      const small = width < 480;
      frame.current = { width, height, pad: small ? { ...PAD, left: 12, right: 50 } : PAD };
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const text = textCanvas.current!;
      text.width = Math.round(width * ratio);
      text.height = Math.round(height * ratio);
      e.resize(frame.current, ratio);
      if (!moved.current && shown.current !== null && !e.walking) e.flyTo(frameNow(), 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const io = new IntersectionObserver(([entry]) => e.setVisible(entry.isIntersecting));
    io.observe(el);
    return () => {
      ro.disconnect();
      io.disconnect();
    };
  }, [ready, frameNow, full]);

  useEffect(() => {
    engine.current?.setAirport(data, scene ?? null);
  }, [data, scene, ready]);

  // A new way: draw it from where you are and bring it into view. The page makes new objects as it re-renders, so this
  // goes by what the way is.
  const key = useMemo(
    () => (geo ? `${geo.segments.map((s) => `${s.mode}${s.pts.map((p) => p.map(Math.round).join(",")).join(" ")}`).join("|")}>${end}<${geo.start}` : `none>${end}`),
    [geo, end],
  );
  useEffect(() => {
    const e = engine.current;
    if (!e || !ready) return;
    const q = live.current;
    if (shown.current === null) {
      // Open on the whole airport.
      shown.current = "";
      e.setRoute(null, null);
      e.setView(frameRoute());
      moved.current = false;
      if (pending) return;
    }
    if (pending || shown.current === key) return;
    const first = shown.current === "";
    shown.current = key;
    e.setRoute(q.props.geo, q.end, { roughly: Boolean(q.props.selected?.approx) });
    setMenu(null);
    if (q.props.geo || q.end || !first) fly(frameRoute(), first ? 1500 : 950);
  }, [key, pending, ready, frameRoute, fly]);

  // A step picked, in the list or on the card. The preview turns them too, and has the camera while it does.
  const stretch = step === null ? null : stretchOf(steps, step);
  const stepKey = step === null ? "" : `${step}:${stretch?.join("-")}`;
  useEffect(() => {
    const e = engine.current;
    if (!e || !ready) return;
    const { props: q, steps: all } = live.current;
    let was = hadStep.current;
    if (e.walking) {
      if (q.step === walkStep.current) return;
      e.stopWalk("taken");
      was = true;
    }
    const span = q.step === null ? null : stretchOf(all, q.step);
    if (!span && !was) return;
    hadStep.current = span !== null;
    // A few meters of the line at least, for a step that's only a spot on it.
    const [a, b] = span ? span.map((t) => t * e.routeLength) : [0, 0];
    const short = Math.max(0, (8 - (b - a)) / 2);
    e.setFocus(span ? [a - short, b + short] : null);
    fly(frameRoute(span), 800);
  }, [stepKey, ready, frameRoute, fly]);

  // Pins: how wide their names are, then place them.
  const pinKey = pinList.map((p) => `${p.lounge.id}:${p.n}:${p.minutes}:${p.state}`).join() + (target?.id ?? "");
  useLayoutEffect(() => {
    pinLabels.current.clear();
    for (const [id, pin] of pinEls.current) {
      const el = pin.querySelector<HTMLElement>("[data-name]");
      if (el) pinLabels.current.set(id, { el, w: el.offsetWidth, h: el.offsetHeight });
    }
    engine.current?.invalidate();
  }, [pinKey, ready, menu]);

  // --- Moving it by hand ---------------------------------------------------------------------------------------
  const hintTimer = useRef(0);
  const say = useCallback((text: string) => {
    setHint(text);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(null), 1600);
  }, []);
  useEffect(() => () => window.clearTimeout(hintTimer.current), []);

  useEffect(() => {
    const el = stage.current;
    if (!el || !ready) return;
    return attachGestures(el, {
      view: () => engine.current!.view,
      frame: () => frame.current,
      onView: (v) => {
        wander();
        engine.current?.setView(live.current.flat ? { ...v, tilt: 0 } : v);
      },
      onTap: ([x, y]) => {
        const e = engine.current;
        if (!e) return;
        const v = e.view;
        const p = groundAt(v, frame.current, x, y);
        const { props: q } = live.current;
        const place = p && placeAt(q.data, q.nav, p, 14);
        if (!place) return setMenu(null);
        setMenu({ spot: { ...place, source: "map" }, title: place.gate ? `Gate ${place.gate.label}` : zoneName(q.nav, place.zone) });
      },
      onHint: (kind) => say(kind === "touch" ? "Use two fingers to move the map" : `Click the map, or hold ${/Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl"}, to zoom by scrolling`),
      full: () => live.current.full,
      flat: () => live.current.flat,
    });
  }, [ready, say, wander]);

  const nudge = (fn: (v: View, f: Frame) => View, ms = 260) => {
    const e = engine.current;
    if (!e) return;
    wander();
    e.flyTo(fn(e.aim, frame.current), ms);
  };
  const middle = (): Pt => {
    const f = frame.current;
    return [(f.pad.left + f.width - f.pad.right) / 2, (f.pad.top + f.height - f.pad.bottom) / 2];
  };
  const zoom = (factor: number) => nudge((v, f) => zoomAt(v, f, factor, ...middle()));
  const refit = () => {
    onStep(null);
    fly(frameRoute());
  };
  const northUp = () => {
    engine.current?.flyTo({ ...engine.current.aim, heading: 0 }, 600);
    wander();
  };
  const toggleFlat = () => {
    const next = !flat;
    setFlat(next);
    live.current.flat = next;
    if (moved.current) nudge((v) => ({ ...v, tilt: next ? 0 : 52, heading: next ? 0 : v.heading }), 700);
    else fly(frameNow(), 700);
  };
  const play = () => {
    const e = engine.current;
    if (!e?.path.length) return;
    if (playing) return e.stopWalk();
    onStep(null);
    setMenu(null);
    if (flat) {
      setFlat(false);
      live.current.flat = false;
    }
    setPlaying(true);
    setAway(false);
    moved.current = false;
    hadStep.current = false;
    walkStep.current = null;
    e.playWalk((how) => {
      setPlaying(false);
      // Leave a step that was picked meanwhile.
      if (live.current.props.step === walkStep.current) live.current.props.onStep(null);
      walkStep.current = null;
      // Back to the whole way, unless they took over the map or chose another lounge or step.
      if (how === "over") fly(frameRoute(), 1200);
    });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // The browser's own shortcuts (Ctrl and + to zoom the page) stay the browser's.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape" && menu) {
      e.stopPropagation();
      return setMenu(null);
    }
    if (e.target !== e.currentTarget) return;
    const f = frame.current;
    const step = f.height * 0.16;
    const by = (dx: number, dy: number) =>
      nudge((v) => {
        const k = metersPerPixel(v, f);
        const h = (v.heading * Math.PI) / 180;
        return clampView({ ...v, x: v.x + (dx * Math.cos(h) + dy * Math.sin(h)) * step * k, y: v.y + (dx * Math.sin(h) - dy * Math.cos(h)) * step * k });
      });
    const keys: Record<string, () => void> = {
      ArrowUp: () => (e.shiftKey && !flat ? nudge((v) => ({ ...v, tilt: v.tilt - 8 })) : by(0, 1)),
      ArrowDown: () => (e.shiftKey && !flat ? nudge((v) => ({ ...v, tilt: v.tilt + 8 })) : by(0, -1)),
      ArrowLeft: () => (e.shiftKey ? nudge((v, fr) => turnAt(v, fr, -15, ...middle())) : by(-1, 0)),
      ArrowRight: () => (e.shiftKey ? nudge((v, fr) => turnAt(v, fr, 15, ...middle())) : by(1, 0)),
      "+": () => zoom(1 / 1.4),
      "=": () => zoom(1 / 1.4),
      "-": () => zoom(1.4),
      "0": refit,
    };
    const run = keys[e.key];
    if (!run) return;
    e.preventDefault();
    run();
  };

  useFullScreen(full, box, fullButton, () => setFull(false));

  const at = target ? ways.findIndex((w) => w.lounge.id === target.id) : -1;
  const canPlay = Boolean(geo?.segments.length) && (selected?.meters === null || (selected?.meters ?? 0) > 30 || steps.some((s) => s.kind === "train" || s.kind === "bus"));
  const fitLabel = target ? "Show the whole way" : "Show the whole airport";
  const control = "grid h-10 w-10 place-items-center bg-white text-navy hover:bg-sky focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand";
  const arrow = "grid h-9 w-9 shrink-0 cursor-pointer place-items-center text-navy hover:bg-sky focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand disabled:opacity-40";

  return (
    <div
      ref={box}
      className={cn("overflow-hidden bg-[#cddad3] select-none", full ? "fixed inset-0 z-[80]" : "relative h-full w-full rounded-xl border border-line shadow-[var(--shadow-card)]")}
      {...(full ? { role: "dialog", "aria-modal": true, "aria-label": `Map of ${data.code}` } : {})}
    >
      <div
        ref={stage}
        role="group"
        aria-roledescription="3D map"
        aria-label={`${data.code} terminals in 3D${target ? `, with the way to ${target.name}` : ""}. Arrow keys move it, plus and minus zoom, Shift with the arrows turns and tilts it.`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        className={cn("group/stage absolute inset-0 isolate cursor-grab outline-none", full ? "touch-none" : "touch-pan-y")}
      >
        <canvas ref={glCanvas} className="absolute inset-0 h-full w-full" aria-hidden />
        <canvas ref={textCanvas} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden />
        {pinList.map((p) => {
          const chosen = target?.id === p.lounge.id;
          const muted = p.state === "no" || p.state === "closed";
          const r = chosen ? PIN_R_SELECTED : PIN_R;
          return (
            <button
              key={p.lounge.id}
              ref={(el) => {
                if (el) pinEls.current.set(p.lounge.id, el);
                else pinEls.current.delete(p.lounge.id);
              }}
              type="button"
              data-map-pin
              onClick={() => onPick(p.lounge)}
              aria-pressed={chosen}
              aria-label={`${p.n ? `${p.n}. ` : ""}${p.lounge.name}${p.minutes !== null ? `, about ${p.minutes} minutes away` : ""}${p.state === "no" ? ", not with your cards" : p.state === "closed" ? ", closed for now" : ""}`}
              className="group invisible absolute top-0 left-0 cursor-pointer rounded-full outline-none hover:z-[940]! focus-visible:z-[940]!"
              style={{ width: 2 * r, height: 2 * r }}
            >
              <span
                className={cn(
                  "grid h-full w-full place-items-center rounded-full border-2 text-xs font-bold tabular-nums shadow-[0_2px_6px_rgba(0,23,90,0.35)] transition-transform group-hover:scale-110 group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-brand",
                  chosen ? "border-white bg-brand text-sm text-white" : muted ? "border-[#8a97a8] bg-white text-[#5f6d7f]" : "border-white text-white",
                  p.state === "closed" && !chosen && "border-dashed border-warn text-warn",
                )}
                style={!chosen && !muted ? { background: loungeNetworks[p.lounge.network].color } : undefined}
              >
                {p.n ?? <span className={cn("h-2 w-2 rounded-full", muted && !chosen ? "bg-[#8a97a8]" : "bg-white")} />}
              </span>
              <span
                data-name
                className={cn(
                  "invisible absolute top-0 left-0 rounded-md px-1.5 py-1 text-left text-xs leading-none font-semibold whitespace-nowrap shadow-[0_1px_4px_rgba(0,23,90,0.22)]",
                  "group-data-[named=yes]:visible group-data-[named=no]:group-hover:visible group-data-[named=no]:group-focus-visible:visible",
                  chosen ? "bg-brand px-2 py-1.5 text-[13px] text-white" : muted ? "bg-white/90 text-ink-2" : "bg-white text-navy",
                )}
              >
                {shortLoungeName(p.lounge.name, chosen ? 30 : 24)}
                {p.minutes !== null && !pending && <span className={cn("ml-1.5 font-bold", chosen ? "text-white/85" : "text-brand")}>{p.minutes} min</span>}
              </span>
            </button>
          );
        })}
        {menu && (
          <>
            <span ref={menuDot} className="pointer-events-none invisible absolute -top-1.5 -left-1.5 z-[945] h-3 w-3 rounded-full border-2 border-white bg-navy shadow" aria-hidden />
            <button
              ref={menuEl}
              type="button"
              className="invisible absolute top-0 left-0 z-[950] flex max-w-[min(300px,80%)] cursor-pointer items-center gap-2 rounded-lg border-4 border-white bg-white px-2.5 py-1.5 text-sm font-semibold text-brand shadow-[var(--shadow-lift)] hover:bg-sky focus-visible:outline-2 focus-visible:outline-brand"
              onClick={() => {
                onStart(menu.spot);
                setMenu(null);
              }}
            >
              <Navigation className="h-4 w-4 shrink-0" aria-hidden /> <span className="truncate">I&apos;m here: {menu.title}</span>
            </button>
          </>
        )}
        {/* Around the whole map, over the pins, while it has the keyboard. */}
        <span className="pointer-events-none absolute inset-0 z-[960] ring-brand ring-inset group-focus-visible/stage:ring-3" aria-hidden />
      </div>

      {selected && !pending && <WayCard ref={cardEl} way={selected} step={step} onStep={onStep} playing={playing} miles={miles} full={full} />}

      <div ref={sideEl} className="absolute top-3 right-3 z-10 flex flex-col gap-2 [&>*]:overflow-hidden [&>*]:rounded-lg [&>*]:shadow-[var(--shadow-lift)]">
        <button ref={fullButton} type="button" className={control} onClick={() => setFull(!full)} aria-label={full ? "Leave full screen" : "Full screen"} aria-pressed={full} title={full ? "Leave full screen" : "Full screen"}>
          {full ? <Minimize2 className="h-[18px] w-[18px]" /> : <Maximize2 className="h-[18px] w-[18px]" />}
        </button>
        <div className="flex flex-col divide-y divide-line">
          <button type="button" className={control} onClick={() => zoom(1 / 1.5)} aria-label="Zoom in">
            <Plus className="h-5 w-5" />
          </button>
          <button type="button" className={control} onClick={() => zoom(1.5)} aria-label="Zoom out">
            <Minus className="h-5 w-5" />
          </button>
        </div>
        <div className="flex flex-col divide-y divide-line">
          <button type="button" className={cn(control, "text-xs font-bold")} onClick={toggleFlat} aria-label={flat ? "Show in 3D" : "Show flat, from above"} title={flat ? "Show in 3D" : "Show flat, from above"}>
            {flat ? "3D" : "2D"}
          </button>
          <button
            type="button"
            className={control}
            onClick={away ? refit : northUp}
            aria-label={away ? fitLabel : "Turn north up"}
            title={away ? fitLabel : "Turn north up"}
          >
            <LocateFixed className={cn("h-5 w-5", !away && "hidden")} />
            <span ref={compass} className={cn("block", away && "hidden")}>
              <Compass className="h-5 w-5 -rotate-45" />
            </span>
          </button>
        </div>
      </div>

      <div className="pointer-events-none absolute right-2 bottom-2 left-3 z-10 flex flex-wrap items-end justify-end gap-x-3 gap-y-1 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">
        <div ref={barEl} className="mr-auto mb-1 flex shrink-0 items-center gap-2 empty:hidden">
          {canPlay && (
            <button
              type="button"
              onClick={play}
              className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full bg-navy py-2 pr-4 pl-3 text-sm font-semibold text-white shadow-[var(--shadow-lift)] hover:bg-navy-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              {playing ? <Square className="h-3.5 w-3.5 fill-current" /> : <Play className="h-4 w-4 fill-current" />} {playing ? "Stop" : "Preview"}
              {!playing && <span className="-ml-1 max-sm:sr-only">the walk</span>}
            </button>
          )}
          {full && at >= 0 && ways.length > 1 && !playing && (
            <span className="flex shrink-0 items-center overflow-hidden rounded-full bg-white shadow-[var(--shadow-lift)]">
              <button type="button" className={cn(arrow, "rounded-l-full")} disabled={at === 0} onClick={() => onPick(ways[at - 1].lounge)} aria-label="Previous lounge">
                <ChevronLeft className="h-5 w-5" />
              </button>
              <span className="px-0.5 text-xs font-semibold whitespace-nowrap text-ink-2 tabular-nums">
                {at + 1} of {ways.length}
              </span>
              <button type="button" className={cn(arrow, "rounded-r-full")} disabled={at === ways.length - 1} onClick={() => onPick(ways[at + 1].lounge)} aria-label="Next lounge">
                <ChevronRight className="h-5 w-5" />
              </button>
            </span>
          )}
        </div>
        {/* As wide as there's room for beside the buttons; with none, on a line of its own. */}
        <div ref={creditEl} className="max-w-max flex-[1_1_7.5rem] rounded bg-white/75 px-1.5 py-0.5">
          <MapCredit className="text-right text-[10px] leading-tight" />
        </div>
      </div>

      {hint && (
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center" role="status">
          <span className="rounded-full bg-navy/85 px-4 py-2 text-center text-sm font-semibold text-white shadow-lg">{hint}</span>
        </div>
      )}
    </div>
  );
}
