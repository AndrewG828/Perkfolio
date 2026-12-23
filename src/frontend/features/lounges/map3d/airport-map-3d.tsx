"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Compass, LocateFixed, Maximize2, Minimize2, Minus, Navigation, Play, Plus, Square } from "lucide-react";
import type { Lounge } from "@/shared/data/types";
import type { AirportNav } from "@/shared/data/airport-nav";
import { loungeNetworks } from "@/shared/data/networks";
import { gateNodes, loungePoint, originGeometry, placeAt, terminalGates, zoneMarkers, type AirportMapData, type RouteGeometry, type SegmentMode } from "@/shared/lib/airport-map";
import type { AirportScene } from "@/shared/lib/airport-scene";
import { cn } from "@/shared/lib/format";
import { gateText } from "@/shared/lib/gate-refs";
import { gateOf } from "@/shared/lib/lounge-directory";
import { isInRing, type Pt } from "@/shared/lib/map-geometry";
import { pausesOf, stretchOf, type MapStep } from "@/shared/lib/measured-route";
import { isZoneBeforeSecurity, zoneForLounge, type Origin } from "@/shared/lib/wayfinding";
import type { LoungeWay } from "../lounge-ways";
import { MapCredit } from "../map-credit";
import { shortLoungeName, zoneLabels } from "../map-labels";
import { spotsFor, type Spot } from "../use-location";
import { clampView, fitView, freeCenter, groundAt, metersPerPixel, project, rad, wayView, type Frame, type View } from "./camera";
import { MapEngine, type FrameInfo } from "./engine";
import { alongRoute, type RouteMesh } from "./geometry";
import { attachGestures, turnAt, zoomAt } from "./gestures";
import { PIN_R, PIN_R_SELECTED, ROOM_FOR_SELECTED_PIN, Space, drawLabels, placeMarks, placePopup, yourTagSize, type LabelScene, type PlacedPin } from "./overlay";
import { useFullScreen } from "./use-full-screen";
import { WayCard } from "./way-card";

export interface AirportMap3DProps {
  data: AirportMapData;
  scene: AirportScene | null | undefined;
  nav: AirportNav;
  ways: LoungeWay[];
  selected: LoungeWay | null;
  geo: RouteGeometry | null;
  pending: boolean;
  origin: Origin | null;
  locatedByPhone: boolean;
  zonesOnWay: readonly string[];
  miles: boolean;
  step: number | null;
  onStep: (i: number | null) => void;
  onPick: (l: Lounge) => void;
  onStart: (spot: Spot) => void;
  onUnsupported: () => void;
}

type Stretch = readonly [from: number, to: number];
type Shown = "nothing" | "airport" | `way ${string}`;

interface PinName {
  el: HTMLElement;
  w: number;
  h: number;
}

const ROOM_FOR_CONTROLS = { top: 92, right: 58, bottom: 58, left: 22 };
const ROOM_FOR_CONTROLS_NARROW = { ...ROOM_FOR_CONTROLS, right: 50, left: 12 };
const CLOSEST_METERS = { airport: 500, way: 330, step: 240 };
const SHORTEST_FOCUS_METERS = 8;
const HELD_KEY_SHARE = 0.25;
const TAP_REACH_METERS = 14;
const AT_THE_LOUNGE_METERS = 60;
const ASSUMED_HEIGHT_SCALE = 1.6;
const UNMEASURED_NAME = { w: 120, h: 22 };
const FLIGHT_MS = 950;
const HINT_MS = 1600;

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const isMuted = (way: LoungeWay) => way.state === "no" || way.state === "closed";

const zoneName = (nav: AirportNav, id: string) => zoneLabels(nav.zones).get(id) ?? id;

function startLabel(nav: AirportNav, origin: Origin | null, geo: RouteGeometry | null, locatedByPhone: boolean, way: LoungeWay | null): string {
  if (locatedByPhone) return "You are here";
  const wayStarts = way?.steps[0]?.kind === "security" ? `After ${way.clears}` : "Before security";
  if (!origin?.zone || (origin.kind === "landside" && !isZoneBeforeSecurity(nav, origin.zone))) return wayStarts;
  const gate = origin.kind === "gate" && geo?.startAt !== "zone" ? origin.gate : undefined;
  if (gate) return `You · Gate ${gate.label}`;
  return geo?.startAt === "spot" ? "You are here" : `You · ${zoneName(nav, origin.zone)}`;
}

const wayKey = (geo: RouteGeometry | null, end: Pt | null): Shown =>
  `way ${JSON.stringify({ start: geo?.start, legs: geo?.segments.map((s) => [s.mode, s.pts.map((p) => p.map(Math.round))]), end })}`;

const stretchOfStep = (steps: readonly MapStep[], step: number | null): Stretch | null => (step === null ? null : stretchOf(steps, step));

function focusRange([from, to]: Stretch, routeLength: number): [number, number] {
  const [a, b] = [from * routeLength, to * routeLength];
  const widen = Math.max(0, (SHORTEST_FOCUS_METERS - (b - a)) / 2);
  return [a - widen, b + widen];
}

const pathBetween = (path: RouteMesh["path"], from: number, to: number) =>
  [alongRoute(path, from), ...path.filter((p) => p.meters > from && p.meters < to), alongRoute(path, to)].filter((p) => p !== null);

function airportView(data: AirportMapData, nav: AirportNav, lounges: readonly Pt[], f: Frame, flat: boolean): View {
  const inUse: Pt[] = [...terminalGates(data, nav).map((g): Pt => [g.x, g.y]), ...lounges];
  const outlines = data.terminals.flatMap((t) => t.rings).filter((ring) => inUse.some((p) => isInRing(p, ring)));
  const roomForPins = { ...f.pad, top: 44 };
  return fitView([...inUse, ...outlines.flat()], 0, flat ? 0 : 50, f, 20, CLOSEST_METERS.airport, roomForPins);
}

const exposeToConsole = (canvas: HTMLCanvasElement, map: MapEngine) => Object.assign(canvas, { map });

function keepClearOf(panels: readonly (HTMLElement | null)[], stage: HTMLElement, space: Space) {
  const edge = stage.getBoundingClientRect();
  for (const el of panels) {
    const r = el?.getBoundingClientRect();
    if (r?.width) space.takePanel(r.left - edge.left, r.top - edge.top, r.width, r.height);
  }
}

function moveTo(el: HTMLElement, x: number, y: number) {
  el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
}

function movePins(pins: ReadonlyMap<string, HTMLElement>, names: ReadonlyMap<string, PinName>, placed: readonly PlacedPin[], selectedId: string | null, width: number) {
  const placedById = new Map(placed.map((p) => [p.id, p]));
  for (const [id, el] of pins) {
    const p = placedById.get(id);
    if (!p) {
      // Hiding the pin that has the focus would send the focus to the top of the page.
      const hasFocus = el === document.activeElement;
      el.style.visibility = hasFocus ? "visible" : "hidden";
      if (hasFocus) moveTo(el, -300, -300);
      el.dataset.named = "no";
      continue;
    }
    el.style.visibility = "visible";
    moveTo(el, p.x - p.r, p.y - p.r);
    el.style.zIndex = id === selectedId ? "900" : String(Math.round(Math.min(800, Math.max(1, p.footY))));
    const name = names.get(id);
    if (!name) continue;
    const besideBadge = { x: p.x + p.r + name.w > width ? -name.w - 4 : 2 * p.r + 4, y: p.r - name.h / 2 };
    const at = p.nameAt ? { x: p.nameAt.x - p.x + p.r, y: p.nameAt.y - p.y + p.r } : besideBadge;
    name.el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
    el.dataset.named = p.nameAt ? "yes" : "no";
  }
}

const RIDE_NAMES: Partial<Record<SegmentMode, string>> = { train: "Train", bus: "Bus", landside: "Outside security" };

function rideLabels({ path, routeParts }: MapEngine, steps: readonly MapStep[]): LabelScene["rides"] {
  return routeParts.flatMap((part, i) => {
    const name = RIDE_NAMES[part.mode];
    const middle = alongRoute(path, (part.from + part.to) / 2);
    if (!name || !middle) return [];
    const earlier = routeParts.slice(0, i).filter((p) => p.mode === part.mode).length;
    const itsStep = steps.filter((s) => s.kind === part.mode)[earlier];
    return [{ x: middle.x, y: middle.z, up: middle.y, text: itsStep ? `${name} · ${itsStep.minutes} min` : name, warn: part.mode === "landside" }];
  });
}

function stepReached(steps: readonly MapStep[], { walkAt, pauseIndex }: FrameInfo, routeLength: number): number | null {
  if (walkAt === null) return null;
  if (pauseIndex !== null) return pausesOf(steps).at(pauseIndex)?.step ?? null;
  const share = walkAt / Math.max(1, routeLength);
  const i = steps.findIndex((s) => s.span && share <= s.span[1] + 1e-4 && share >= s.span[0] - 1e-4);
  return i < 0 ? null : i;
}

export default function AirportMap3D(given: AirportMap3DProps) {
  const { data, scene, nav, ways, selected, origin, pending, miles, step, onStep, onPick, onStart } = given;
  const target = selected?.lounge ?? null;
  const startOnly = useMemo(() => (target || !origin ? null : originGeometry(data, nav, origin)), [target, origin, data, nav]);
  const geo = target ? given.geo : startOnly;
  const steps = selected?.steps ?? [];
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const glCanvas = useRef<HTMLCanvasElement>(null);
  const textCanvas = useRef<HTMLCanvasElement>(null);
  const compass = useRef<HTMLSpanElement>(null);
  const popupEl = useRef<HTMLDivElement>(null);
  const popupDot = useRef<HTMLSpanElement>(null);
  const cardEl = useRef<HTMLDivElement>(null);
  const sideEl = useRef<HTMLDivElement>(null);
  const barEl = useRef<HTMLDivElement>(null);
  const creditEl = useRef<HTMLDivElement>(null);
  const fullButton = useRef<HTMLButtonElement>(null);
  const pinEls = useRef(new Map<string, HTMLButtonElement>());
  const pinNames = useRef(new Map<string, PinName>());
  const lastPinSpots = useRef(new Map<string, number>());
  const engine = useRef<MapEngine | null>(null);
  const [enginesMade, setEnginesMade] = useState(0);
  const frame = useRef<Frame>({ width: 1, height: 1, pad: ROOM_FOR_CONTROLS });
  const shown = useRef<Shown>("nothing");
  const stepInFocus = useRef(false);
  const previewStep = useRef<number | null>(null);
  const movedByHand = useRef(false);
  const [offerRefit, setOfferRefit] = useState(false);
  const [flat, setFlat] = useState(false);
  const [full, setFull] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [popup, setPopup] = useState<{ at: Pt; spots: Spot[] } | null>(null);

  const pins = useMemo(
    () =>
      ways.flatMap((way) => {
        const at = loungePoint(data, nav, way.lounge);
        return at ? [{ way, at }] : [];
      }),
    [data, nav, ways],
  );
  const markers = useMemo(() => {
    const names = zoneLabels(nav.zones);
    return zoneMarkers(data, nav).map((m) => ({ id: m.zone.id, text: names.get(m.zone.id)!, spots: [m.p, ...m.alt] }));
  }, [data, nav]);
  const end = target ? (pins.find((p) => p.way.lounge.id === target.id)?.at ?? geo?.end ?? null) : null;
  const gatesAtEnds = useMemo(() => {
    const yours = origin?.kind === "gate" && origin.gate ? gateNodes(data, nav, origin.zone, origin.gate.label) : [];
    const label = target && gateOf(target);
    const its = label ? gateNodes(data, nav, zoneForLounge(nav, target)?.id ?? "", label) : [];
    const isBy = (p: Pt | null | undefined) => (g: { x: number; y: number }) => Boolean(p && Math.hypot(g.x - p[0], g.y - p[1]) < 60);
    return new Set([...yours.filter(isBy(geo?.start)), ...its.filter(isBy(end))]);
  }, [data, nav, origin, target, geo, end]);

  const state = { ...given, geo, steps, end, pins, markers, gatesAtEnds, flat, full, popup };
  const latest = useRef(state);
  useLayoutEffect(() => {
    latest.current = state;
  });

  const drawOverlay = useCallback(({ view, frame: f, heightScale, walkAt }: FrameInfo) => {
    const now = latest.current;
    const e = engine.current;
    const canvas = textCanvas.current;
    const ctx = canvas?.getContext("2d");
    if (!e || !canvas || !ctx || !stage.current) return;
    const space = new Space(f.width, f.height);
    keepClearOf([cardEl.current, sideEl.current, barEl.current, creditEl.current], stage.current, space);

    const selectedId = now.selected?.lounge.id ?? null;
    const label = startLabel(now.nav, now.origin, now.geo, now.locatedByPhone, now.selected);
    const walker = walkAt === null ? null : alongRoute(e.path, walkAt);
    const start = walkAt === null ? now.geo?.start : null;
    const mutedLast = [...now.pins].sort((a, b) => Number(isMuted(a.way)) - Number(isMuted(b.way)));
    const closeUp = metersPerPixel(view, f) < 1.7;
    const placed = placeMarks(
      {
        pins: mutedLast.map(({ way: { lounge }, at: [x, y] }) => ({
          id: lounge.id,
          x,
          y,
          selected: lounge.id === selectedId,
          nameSize: pinNames.current.get(lounge.id) ?? UNMEASURED_NAME,
        })),
        you: walker ? { x: walker.x, y: walker.z, tagSize: null } : start ? { x: start[0], y: start[1], tagSize: yourTagSize(ctx, label) } : null,
        way: e.path.map((p) => project(view, f, p.x, p.z, p.y * heightScale)).filter((p) => p.depth > 0),
        nameAll: closeUp || !selectedId,
        lastSpots: lastPinSpots.current,
      },
      view,
      f,
      space,
    );
    movePins(pinEls.current, pinNames.current, placed.pins, selectedId, f.width);
    const isOnYourTag = (name: string) => placed.yourTag !== null && label.endsWith(` ${name}`);

    const pixelRatio = canvas.width / Math.max(1, f.width);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, f.width, f.height);
    drawLabels(
      ctx,
      {
        yourTag: placed.yourTag ? { ...placed.yourTag, text: label } : null,
        rides: rideLabels(e, now.steps),
        zones: now.markers.filter((z) => !isOnYourTag(z.text)).map((z) => ({ text: z.text, onWay: now.zonesOnWay.includes(z.id), spots: z.spots })),
        gates: now.data.gates.map((g) => ({ ref: gateText(g.ref), x: g.x, y: g.y, atEnd: now.gatesAtEnds.has(g) })),
        pins: placed.pins,
        selectedId,
      },
      view,
      f,
      heightScale,
      space,
    );
    if (compass.current) compass.current.style.transform = `rotate(${(-view.heading).toFixed(1)}deg)`;
    if (now.popup && popupEl.current && popupDot.current) {
      const tapped = project(view, f, ...now.popup.at);
      const at = placePopup(tapped, { w: popupEl.current.offsetWidth, h: popupEl.current.offsetHeight }, f, space);
      for (const el of [popupEl.current, popupDot.current]) el.style.visibility = at ? "visible" : "hidden";
      moveTo(popupDot.current, tapped.x, tapped.y);
      if (at) moveTo(popupEl.current, at.x, at.y);
    }
  }, []);

  const tellPreviewStep = useCallback((info: FrameInfo) => {
    const now = latest.current;
    const reached = engine.current && stepReached(now.steps, info, engine.current.routeLength);
    const pickedAnother = now.step !== previewStep.current;
    if (reached === null || reached === now.step || pickedAnother) return;
    previewStep.current = reached;
    now.onStep(reached);
  }, []);

  const frameRoute = useCallback((stretch?: Stretch | null): View => {
    const e = engine.current!;
    const now = latest.current;
    const f = frame.current;
    const card = cardEl.current;
    const [from, endOfStep] = (stretch ?? [0, 1]).map((share) => share * e.routeLength);
    const endsAtLounge = endOfStep > e.routeLength - AT_THE_LOUNGE_METERS;
    const to = endsAtLounge ? e.routeLength : endOfStep;
    const path = stretch ? pathBetween(e.path, from, to) : e.path;
    const points: [number, number, number][] = path.map((p) => [p.x, p.z, p.y * ASSUMED_HEIGHT_SCALE]);
    const noWayToIt = !path.length && now.end && shown.current !== "airport";
    if (noWayToIt) for (const p of [now.geo?.start, now.end]) if (p) points.push([...p, 0]);
    if (!points.length) return airportView(now.data, now.nav, now.pins.map((p) => p.at), f, now.flat);
    const tooShortToAim = stretch && to - from < 10;
    return wayView(points, f, {
      card: card ? { right: card.offsetLeft + card.offsetWidth, bottom: card.offsetTop + card.offsetHeight } : { right: 0, bottom: 0 },
      flat: now.flat,
      closest: stretch ? CLOSEST_METERS.step : CLOSEST_METERS.way,
      heading: tooShortToAim ? alongRoute(e.path, from)?.heading : undefined,
      pin: now.end && endsAtLounge ? now.end : undefined,
      pinHeight: ROOM_FOR_SELECTED_PIN,
    });
  }, []);

  const frameNow = useCallback((): View => frameRoute(stretchOfStep(latest.current.steps, latest.current.step)), [frameRoute]);

  const fly = useCallback((v: View, ms = FLIGHT_MS) => {
    movedByHand.current = false;
    setOfferRefit(false);
    engine.current?.flyTo(v, ms);
  }, []);
  const markMoved = useCallback(() => {
    if (!movedByHand.current) setOfferRefit(true);
    movedByHand.current = true;
  }, []);

  useEffect(() => {
    const canvas = glCanvas.current!;
    const onFrame = (info: FrameInfo) => {
      drawOverlay(info);
      tellPreviewStep(info);
    };
    const e = MapEngine.create(canvas, { onFrame, still: prefersReducedMotion() });
    if (!e) {
      latest.current.onUnsupported();
      return;
    }
    engine.current = e;
    exposeToConsole(canvas, e);
    setEnginesMade((n) => n + 1);
    return () => {
      e.stopWalk("cameraTaken");
      setPopup(null);
      setFull(false);
      setOfferRefit(false);
      shown.current = "nothing";
      stepInFocus.current = false;
      movedByHand.current = false;
      engine.current = null;
      e.destroy();
    };
  }, [drawOverlay, tellPreviewStep]);

  useLayoutEffect(() => {
    const el = stage.current;
    const e = engine.current;
    if (!el || !e || !enginesMade) return;
    const measure = () => {
      const [width, height] = [el.clientWidth, el.clientHeight];
      if (width < 2 || height < 2) return;
      frame.current = { width, height, pad: width < 480 ? ROOM_FOR_CONTROLS_NARROW : ROOM_FOR_CONTROLS };
      const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
      const text = textCanvas.current!;
      text.width = Math.round(width * pixelRatio);
      text.height = Math.round(height * pixelRatio);
      e.resize(frame.current, pixelRatio);
      if (!movedByHand.current && shown.current !== "nothing" && !e.walking) e.flyTo(frameNow(), 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const io = new IntersectionObserver(([entry]) => e.setVisible(entry.isIntersecting));
    io.observe(el);
    const letThePageScroll = () => e.yieldToScrolling();
    window.addEventListener("scroll", letThePageScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", letThePageScroll);
      ro.disconnect();
      io.disconnect();
    };
  }, [enginesMade, frameNow, full]);

  // These three effects stay in this order: setRoute() needs the airport's data, and undoes setFocus().
  useEffect(() => {
    engine.current?.setAirport(data, scene ?? null);
  }, [data, scene, enginesMade]);

  const key = useMemo(() => wayKey(geo, end), [geo, end]);
  useEffect(() => {
    const e = engine.current;
    if (!e || !enginesMade) return;
    if (shown.current === "nothing") {
      shown.current = "airport";
      e.setRoute(null, null);
      e.setView(frameRoute());
      movedByHand.current = false;
    }
    if (pending || shown.current === key) return;
    const now = latest.current;
    const first = shown.current === "airport";
    const alreadyInView = first && !now.geo && !now.end;
    shown.current = key;
    e.setRoute(now.geo, now.end, { roughly: Boolean(now.selected?.approx) });
    setPopup(null);
    if (!alreadyInView) fly(frameRoute(), first ? 1500 : FLIGHT_MS);
  }, [key, pending, enginesMade, frameRoute, fly]);

  const stepKey = step === null ? "" : `${step}:${stretchOfStep(steps, step)?.join("-")}`;
  useEffect(() => {
    const e = engine.current;
    if (!e || !enginesMade) return;
    const now = latest.current;
    const wasPlaying = e.walking;
    if (wasPlaying && now.step === previewStep.current) return;
    if (wasPlaying) e.stopWalk("cameraTaken");
    const stretch = stretchOfStep(now.steps, now.step);
    if (!stretch && !stepInFocus.current && !wasPlaying) return;
    stepInFocus.current = stretch !== null;
    e.setFocus(stretch && focusRange(stretch, e.routeLength));
    fly(frameRoute(stretch), 800);
  }, [stepKey, enginesMade, frameRoute, fly]);

  const pinKey = pins.map(({ way }) => `${way.lounge.id}:${way.pinNumber}:${way.minutes}:${way.state}`).join() + (target?.id ?? "");
  useLayoutEffect(() => {
    pinNames.current.clear();
    for (const [id, pin] of pinEls.current) {
      const el = pin.querySelector<HTMLElement>("[data-name]");
      if (el) pinNames.current.set(id, { el, w: el.offsetWidth, h: el.offsetHeight });
    }
    engine.current?.invalidate();
  }, [pinKey, enginesMade, popup]);

  const hintTimer = useRef(0);
  const showHint = useCallback((text: string) => {
    setHint(text);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(null), HINT_MS);
  }, []);
  useEffect(
    () => () => {
      window.clearTimeout(hintTimer.current);
      setHint(null);
    },
    [],
  );

  useEffect(() => {
    const el = stage.current;
    if (!el || !enginesMade) return;
    return attachGestures(el, {
      view: () => engine.current!.view,
      aim: () => engine.current!.aim,
      frame: () => frame.current,
      onView: (v) => {
        markMoved();
        engine.current?.setView(latest.current.flat ? { ...v, tilt: 0 } : v);
      },
      onAim: (v) => {
        markMoved();
        engine.current?.easeTo(v);
      },
      onHold: () => engine.current?.hold(),
      onLetGo: (speed) => engine.current?.glide(speed),
      onTap: ([x, y]) => {
        const e = engine.current;
        if (!e) return;
        const tapped = groundAt(e.view, frame.current, x, y);
        const now = latest.current;
        const place = tapped && placeAt(now.data, now.nav, tapped, TAP_REACH_METERS);
        if (!place) return setPopup(null);
        const spots = spotsFor(place, "map");
        const atGates = spots.filter((s) => s.gate);
        setPopup({ at: place.at, spots: atGates.length ? atGates : spots });
      },
      onHint: (kind) => showHint(kind === "touch" ? "Use two fingers to move the map" : `Click the map, or hold ${/Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl"}, to zoom by scrolling`),
      fullScreen: () => latest.current.full,
      flat: () => latest.current.flat,
    });
  }, [enginesMade, showHint, markMoved]);

  const nudge = (change: (v: View, f: Frame) => View, ms?: number) => {
    const e = engine.current;
    if (!e) return;
    markMoved();
    const v = change(e.aim, frame.current);
    if (ms) e.flyTo(v, ms);
    else e.easeTo(v);
  };
  const zoom = (factor: number) => nudge((v, f) => zoomAt(v, f, factor, ...freeCenter(f)));
  const northUp = () => {
    if (engine.current?.aim.heading) nudge((v) => ({ ...v, heading: 0 }), 600);
  };
  const refit = () => {
    onStep(null);
    fly(frameRoute());
  };
  const switchFlat = (on: boolean) => {
    setFlat(on);
    latest.current.flat = on;
  };
  const toggleFlat = () => {
    const next = !flat;
    switchFlat(next);
    if (movedByHand.current) nudge((v) => ({ ...v, tilt: next ? 0 : 52, heading: next ? 0 : v.heading }), 700);
    else fly(playing ? frameRoute() : frameNow(), 700);
  };
  const play = () => {
    const e = engine.current;
    if (!e?.path.length) return;
    if (playing) return e.stopWalk();
    onStep(null);
    setPopup(null);
    switchFlat(false);
    setPlaying(true);
    setOfferRefit(false);
    movedByHand.current = false;
    stepInFocus.current = false;
    previewStep.current = null;
    e.playWalk(pausesOf(steps).map((p) => p.at), (how) => {
      setPlaying(false);
      const pickedAnother = latest.current.step !== previewStep.current;
      if (!pickedAnother) latest.current.onStep(null);
      previewStep.current = null;
      if (how === "over") fly(frameRoute(), 1200);
    });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const forTheBrowser = e.ctrlKey || e.metaKey || e.altKey;
    if (forTheBrowser) return;
    if (e.key === "Escape" && popup) {
      e.stopPropagation();
      return setPopup(null);
    }
    if (e.target !== e.currentTarget) return;
    const share = e.repeat ? HELD_KEY_SHARE : 1;
    const pan = (right: number, up: number) =>
      nudge((v, f) => {
        const px = f.height * 0.16 * share;
        const mpp = metersPerPixel(v, f);
        const h = rad(v.heading);
        return clampView({ ...v, x: v.x + (right * Math.cos(h) + up * Math.sin(h)) * px * mpp, y: v.y + (right * Math.sin(h) - up * Math.cos(h)) * px * mpp });
      });
    const tilt = (deg: number) => nudge((v) => ({ ...v, tilt: v.tilt + deg * share }));
    const turn = (deg: number) => nudge((v, f) => turnAt(v, f, deg * share, ...freeCenter(f)));
    const keys: Record<string, () => void> = {
      ArrowUp: () => (e.shiftKey && !flat ? tilt(-8) : pan(0, 1)),
      ArrowDown: () => (e.shiftKey && !flat ? tilt(8) : pan(0, -1)),
      ArrowLeft: () => (e.shiftKey ? turn(-15) : pan(-1, 0)),
      ArrowRight: () => (e.shiftKey ? turn(15) : pan(1, 0)),
      "+": () => zoom(1.4 ** -share),
      "=": () => zoom(1.4 ** -share),
      "-": () => zoom(1.4 ** share),
      "0": refit,
    };
    const run = keys[e.key];
    if (!run) return;
    e.preventDefault();
    run();
  };

  useFullScreen(full, box, fullButton, () => setFull(false));

  const indexInList = target ? ways.findIndex((w) => w.lounge.id === target.id) : -1;
  const tooShortToPlay = selected?.meters != null && selected.meters <= 30 && !steps.some((s) => s.kind === "train" || s.kind === "bus");
  const canPlay = Boolean(selected && geo?.segments.length) && !tooShortToPlay;
  const refitLabel = target ? "Show the whole way" : "Show the whole airport";
  const tappedGate = popup?.spots[0].gate?.label;
  const sharedGate = popup && popup.spots.length > 1 && popup.spots.every((s) => s.gate?.label === tappedGate) ? tappedGate : undefined;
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
        {pins.map(({ way }) => {
          const chosen = target?.id === way.lounge.id;
          const muted = isMuted(way);
          const r = chosen ? PIN_R_SELECTED : PIN_R;
          return (
            <button
              key={way.lounge.id}
              ref={(el) => {
                if (el) pinEls.current.set(way.lounge.id, el);
                else pinEls.current.delete(way.lounge.id);
              }}
              type="button"
              data-map-pin
              onClick={() => onPick(way.lounge)}
              aria-pressed={chosen}
              aria-label={`${way.pinNumber ? `${way.pinNumber}. ` : ""}${way.lounge.name}${way.minutes !== null ? `, about ${way.minutes} minute${way.minutes === 1 ? "" : "s"} away` : ""}${way.state === "no" ? ", not with your cards" : way.state === "closed" ? ", closed for now" : ""}`}
              className="group invisible absolute top-0 left-0 cursor-pointer rounded-full outline-none hover:z-[940]! focus-visible:z-[940]!"
              style={{ width: 2 * r, height: 2 * r }}
            >
              <span
                className={cn(
                  "grid h-full w-full place-items-center rounded-full border-2 text-xs font-bold tabular-nums shadow-[0_2px_6px_rgba(0,23,90,0.35)] transition-transform group-hover:scale-110 group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-brand",
                  chosen ? "border-white bg-brand text-sm text-white" : muted ? "border-[#8a97a8] bg-white text-[#5f6d7f]" : "border-white text-white",
                  way.state === "closed" && !chosen && "border-dashed border-warn text-warn",
                )}
                style={!chosen && !muted ? { background: loungeNetworks[way.lounge.network].color } : undefined}
              >
                {way.pinNumber ?? <span className={cn("h-2 w-2 rounded-full", muted && !chosen ? "bg-[#8a97a8]" : "bg-white")} />}
              </span>
              <span
                data-name
                className={cn(
                  "invisible absolute top-0 left-0 rounded-md px-1.5 py-1 text-left text-xs leading-none font-semibold whitespace-nowrap shadow-[0_1px_4px_rgba(0,23,90,0.22)]",
                  "group-data-[named=yes]:visible group-data-[named=no]:group-hover:visible group-data-[named=no]:group-focus-visible:visible",
                  chosen ? "bg-brand px-2 py-1.5 text-[13px] text-white" : muted ? "bg-white/90 text-ink-2" : "bg-white text-navy",
                )}
              >
                {shortLoungeName(way.lounge.name, chosen ? 30 : 24)}
                {way.minutes !== null && !pending && <span className={cn("ml-1.5 font-bold", chosen ? "text-white/85" : "text-brand")}>{way.minutes} min</span>}
              </span>
            </button>
          );
        })}
        {popup && (
          <>
            <span ref={popupDot} className="pointer-events-none invisible absolute -top-1.5 -left-1.5 z-[945] h-3 w-3 rounded-full border-2 border-white bg-navy shadow" aria-hidden />
            <div ref={popupEl} className="invisible absolute top-0 left-0 z-[950] max-w-[min(300px,84%)] rounded-lg bg-white shadow-[var(--shadow-lift)]">
              {popup.spots.length > 1 && <p className="px-3.5 pt-2.5 pb-0.5 text-[13px] leading-snug text-ink-2">{sharedGate ? `I'm at gate ${sharedGate}:` : "I'm here:"}</p>}
              {popup.spots.map((spot) => (
                <button
                  key={spot.zone}
                  type="button"
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-4 border-white bg-white px-2.5 py-1.5 text-sm font-semibold text-brand hover:bg-sky focus-visible:outline-2 focus-visible:outline-brand"
                  onClick={() => {
                    onStart(spot);
                    setPopup(null);
                  }}
                >
                  <Navigation className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="text-left leading-tight">
                    {popup.spots.length === 1 && "I'm here: "}
                    {spot.gate && !sharedGate ? `Gate ${spot.gate.label}` : zoneName(nav, spot.zone)}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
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
          <button type="button" className={cn(control, "text-xs font-bold")} onClick={toggleFlat} aria-label={flat ? "3D view" : "2D view, from above"} title={flat ? "3D view" : "2D view, from above"}>
            {flat ? "3D" : "2D"}
          </button>
          <button
            type="button"
            className={control}
            onClick={offerRefit ? refit : northUp}
            aria-label={offerRefit ? refitLabel : "Turn north up"}
            title={offerRefit ? refitLabel : "Turn north up"}
          >
            <LocateFixed className={cn("h-5 w-5", !offerRefit && "hidden")} />
            <span ref={compass} className={cn("block", offerRefit && "hidden")}>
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
          {full && indexInList >= 0 && ways.length > 1 && !playing && (
            <span className="flex shrink-0 items-center overflow-hidden rounded-full bg-white shadow-[var(--shadow-lift)]">
              <button type="button" className={cn(arrow, "rounded-l-full")} disabled={indexInList === 0} onClick={() => onPick(ways[indexInList - 1].lounge)} aria-label="Previous lounge">
                <ChevronLeft className="h-5 w-5" />
              </button>
              <span className="px-0.5 text-xs font-semibold whitespace-nowrap text-ink-2 tabular-nums">
                {indexInList + 1} of {ways.length}
              </span>
              <button type="button" className={cn(arrow, "rounded-r-full")} disabled={indexInList === ways.length - 1} onClick={() => onPick(ways[indexInList + 1].lounge)} aria-label="Next lounge">
                <ChevronRight className="h-5 w-5" />
              </button>
            </span>
          )}
        </div>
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
