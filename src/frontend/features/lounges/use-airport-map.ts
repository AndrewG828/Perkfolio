"use client";

import { useEffect, useState } from "react";
import type { Lounge } from "@/shared/data/types";
import type { AirportNav } from "@/shared/data/airport-nav";
import { PREBUILT_AIRPORT_MAPS } from "@/shared/data/airport-map-files";
import { isMapPrepared, prepareMapStep, type AirportMapData } from "@/shared/lib/airport-map";
import type { AirportScene } from "@/shared/lib/airport-scene";
import { measureRoute, type MeasuredRoute } from "@/shared/lib/measured-route";
import { build, overpassQuery } from "@/shared/lib/osm-airport";
import type { Origin } from "@/shared/lib/wayfinding";

const cache = new Map<string, Promise<AirportMapData | null>>();
const scenes = new Map<string, Promise<AirportScene | null>>();
const LOCAL_KEY = (code: string) => `perkfolio:airport-map:v1:${code}`;

/** Builds the map in the browser from OpenStreetMap when there's no pre-built file for this airport. */
async function buildFromOsm(code: string): Promise<AirportMapData | null> {
  try {
    const saved = window.localStorage.getItem(LOCAL_KEY(code));
    if (saved) return JSON.parse(saved) as AirportMapData;
  } catch {}
  const res = await fetch("https://overpass-api.de/api/interpreter", {
    method: "POST",
    body: new URLSearchParams({ data: overpassQuery(code) }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) return null;
  const data = build(code, await res.json());
  if (data.gates.length === 0 && data.terminals.length === 0) return null;
  try {
    window.localStorage.setItem(LOCAL_KEY(code), JSON.stringify(data));
  } catch {}
  return data;
}

function loadMap(code: string) {
  if (!cache.has(code)) {
    cache.set(
      code,
      (PREBUILT_AIRPORT_MAPS.includes(code)
        ? fetch(`/airport-maps/${code}.json`).then((r) => (r.ok ? (r.json() as Promise<AirportMapData>) : buildFromOsm(code)))
        : buildFromOsm(code)
      ).catch(() => null),
    );
  }
  return cache.get(code)!;
}

/**
 * Runs `fn` when the browser is idle, or soon anyway (the map may keep it busy drawing), passing how many milliseconds
 * it may take before it should yield; returns a cancel function.
 */
function whenIdle(fn: (budget: () => number) => void): () => void {
  const w = window as Window & {
    requestIdleCallback?: (cb: (deadline: { timeRemaining: () => number; didTimeout: boolean }) => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  /** Up to 12 ms from now. */
  const slice = () => {
    const t0 = performance.now();
    return () => 12 - (performance.now() - t0);
  };
  if (w.requestIdleCallback && w.cancelIdleCallback) {
    const id = w.requestIdleCallback(
      (deadline) => {
        const left = slice();
        fn(deadline.didTimeout ? left : () => Math.min(deadline.timeRemaining(), left()));
      },
      { timeout: 60 },
    );
    return () => w.cancelIdleCallback!(id);
  }
  const id = window.setTimeout(() => fn(slice()), 16);
  return () => window.clearTimeout(id);
}

/** What's around the terminals (planes, taxiways, roads): only for airports with a pre-built map, and never required. */
function loadScene(code: string) {
  if (!scenes.has(code))
    scenes.set(
      code,
      PREBUILT_AIRPORT_MAPS.includes(code)
        ? fetch(`/airport-scenes/${code}.json`)
            .then((r) => (r.ok ? (r.json() as Promise<AirportScene>) : null))
            .catch(() => null)
        : Promise.resolve(null),
    );
  return scenes.get(code)!;
}

export interface AirportMapState {
  /** The map, once it's loaded and its zones and pins are worked out; null when it couldn't load. */
  data: AirportMapData | null | undefined;
  scene: AirportScene | null | undefined;
  /** Loaded, but still being worked out. */
  preparing: boolean;
}

/** Loads an airport's map and works out its walkable grid, zones and pins in idle time (once per airport). */
export function useAirportMap(code: string, nav: AirportNav | null): AirportMapState {
  const [data, setData] = useState<AirportMapData | null | undefined>(undefined);
  const [scene, setScene] = useState<AirportScene | null | undefined>(undefined);
  const [prepared, setPrepared] = useState<AirportMapData | null>(null);

  useEffect(() => {
    if (!nav) return;
    let alive = true;
    loadMap(code).then((d) => alive && setData(d));
    loadScene(code).then((s) => alive && setScene(s));
    return () => {
      alive = false;
    };
  }, [code, nav]);

  // The walkable grid, zones, pins and crossings take ~150–350 ms to work out the first time: do it in pieces of a
  // few milliseconds when the browser is idle, not in a render. Later visits to the same airport find it cached.
  const ready = Boolean(data && nav && (prepared === data || isMapPrepared(data, nav)));
  useEffect(() => {
    if (!data || !nav || isMapPrepared(data, nav)) return;
    let cancel = () => {};
    // A few pieces per idle period, while it has time to spare (each piece takes a few milliseconds).
    const step = (budget: () => number) => {
      do {
        if (prepareMapStep(data, nav)) return setPrepared(data);
      } while (budget() > 4);
      cancel = whenIdle(step);
    };
    cancel = whenIdle(step);
    return () => cancel();
  }, [data, nav]);

  return { data: data === null ? null : ready ? data : undefined, scene, preparing: Boolean(data && !ready) };
}

const measured = new WeakMap<AirportMapData, Map<string, MeasuredRoute | null>>();

/** How long to hold out for the map before going by our own estimates of the times. */
const PATIENCE = 4_000;

export interface MeasuredWays {
  /** The way to every lounge from where the traveler is, or null while there's none (yet). */
  routes: Map<string, MeasuredRoute> | null;
  /** They're on their way, and worth waiting for. */
  pending: boolean;
  /** Nothing's been measured or shown yet: until the map is here, which lounge is the closest is only a guess. */
  first: boolean;
}

/**
 * The way to every lounge, measured on the map from where the traveler is. It takes well under a second once the map is
 * here, in pieces while the browser is idle.
 */
export function useMeasuredRoutes(data: AirportMapData | null | undefined, nav: AirportNav | null, origin: Origin | null, lounges: readonly Lounge[]): MeasuredWays {
  const key = data && nav && origin ? `${data.code}|${JSON.stringify(origin)}` : "";
  const [done, setDone] = useState<{ key: string; routes: Map<string, MeasuredRoute> } | null>(null);
  useEffect(() => {
    if (!data || !nav || !origin) return;
    let known = measured.get(data);
    if (!known) measured.set(data, (known = new Map()));
    // Only where you are now is worth keeping.
    if (known.size > 400) known.clear();
    const todo = [...lounges];
    const routes = new Map<string, MeasuredRoute>();
    const run = (budget: () => number): boolean => {
      while (todo.length) {
        const l = todo[0];
        const k = `${key}|${l.id}`;
        if (!known.has(k)) {
          if (budget() <= 1) return false;
          known.set(k, measureRoute(data, nav, origin, l));
        }
        const m = known.get(k);
        if (m) routes.set(l.id, m);
        todo.shift();
      }
      setDone({ key, routes });
      return true;
    };
    let cancel = () => {};
    const step = (budget: () => number) => {
      if (!run(budget)) cancel = whenIdle(step);
    };
    cancel = whenIdle(step);
    return () => cancel();
    // The key says everything about the origin; the lounges come with the airport.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, data, nav]);
  // A map that doesn't come (a stalled connection) mustn't leave the page without times.
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (data !== undefined) return;
    const t = window.setTimeout(() => setLate(true), PATIENCE);
    return () => window.clearTimeout(t);
  }, [data]);
  const routes = done && done.key === key ? done.routes : null;
  const pending = Boolean(nav && origin) && !routes && (data === undefined ? !late : data !== null);
  return { routes, pending, first: pending && !done && !late };
}
