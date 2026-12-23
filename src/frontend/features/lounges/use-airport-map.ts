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
const localKey = (code: string) => `perkfolio:airport-map:v1:${code}`;

async function buildFromOsm(code: string): Promise<AirportMapData | null> {
  try {
    const saved = window.localStorage.getItem(localKey(code));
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
    window.localStorage.setItem(localKey(code), JSON.stringify(data));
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

const SLICE_MS = 12;
const LONGEST_WAIT_MS = 60;
const PREPARE_PIECE_MS = 4;

function whenIdle(work: (msLeft: () => number) => void): () => void {
  const w = window as Window & {
    requestIdleCallback?: (cb: (deadline: { timeRemaining: () => number; didTimeout: boolean }) => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  const startSlice = () => {
    const start = performance.now();
    return () => SLICE_MS - (performance.now() - start);
  };
  if (w.requestIdleCallback && w.cancelIdleCallback) {
    const id = w.requestIdleCallback(
      (deadline) => {
        const msLeft = startSlice();
        work(deadline.didTimeout ? msLeft : () => Math.min(deadline.timeRemaining(), msLeft()));
      },
      { timeout: LONGEST_WAIT_MS },
    );
    return () => w.cancelIdleCallback!(id);
  }
  const id = window.setTimeout(() => work(startSlice()), 16);
  return () => window.clearTimeout(id);
}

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

type StillLoading = undefined;
type Unavailable = null;

export interface AirportMapState {
  data: AirportMapData | Unavailable | StillLoading;
  scene: AirportScene | Unavailable | StillLoading;
}

export function useAirportMap(code: string, nav: AirportNav | null): AirportMapState {
  const [data, setData] = useState<AirportMapState["data"]>(undefined);
  const [scene, setScene] = useState<AirportMapState["scene"]>(undefined);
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

  const ready = Boolean(data && nav && (prepared === data || isMapPrepared(data, nav)));
  useEffect(() => {
    if (!data || !nav || isMapPrepared(data, nav)) return;
    let cancel = () => {};
    const step = (msLeft: () => number) => {
      do {
        if (prepareMapStep(data, nav)) return setPrepared(data);
      } while (msLeft() > PREPARE_PIECE_MS);
      cancel = whenIdle(step);
    };
    cancel = whenIdle(step);
    return () => cancel();
  }, [data, nav]);

  return { data: data === null ? null : ready ? data : undefined, scene };
}

const routesByMap = new WeakMap<AirportMapData, Map<string, MeasuredRoute | null>>();

const PATIENCE_MS = 4_000;
const MOST_KEPT_ROUTES = 400;

interface MeasuredWays {
  routes: Map<string, MeasuredRoute> | null;
  pending: boolean;
  nothingYet: boolean;
}

export function useMeasuredRoutes(data: AirportMapState["data"], nav: AirportNav | null, origin: Origin | null, lounges: readonly Lounge[]): MeasuredWays {
  const originKey = data && nav && origin ? `${data.code}|${JSON.stringify(origin)}` : "";
  const [done, setDone] = useState<{ originKey: string; routes: Map<string, MeasuredRoute> } | null>(null);
  useEffect(() => {
    if (!data || !nav || !origin) return;
    let known = routesByMap.get(data);
    if (!known) routesByMap.set(data, (known = new Map()));
    if (known.size > MOST_KEPT_ROUTES) known.clear();
    const todo = [...lounges];
    const routes = new Map<string, MeasuredRoute>();
    const measureSome = (msLeft: () => number): boolean => {
      while (todo.length) {
        const l = todo[0];
        const k = `${originKey}|${l.id}`;
        if (!known.has(k)) {
          if (msLeft() <= 1) return false;
          known.set(k, measureRoute(data, nav, origin, l));
        }
        const m = known.get(k);
        if (m) routes.set(l.id, m);
        todo.shift();
      }
      setDone({ originKey, routes });
      return true;
    };
    let cancel = () => {};
    const step = (msLeft: () => number) => {
      if (!measureSome(msLeft)) cancel = whenIdle(step);
    };
    cancel = whenIdle(step);
    return () => cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originKey, data, nav]);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (data !== undefined) return;
    const t = window.setTimeout(() => setLate(true), PATIENCE_MS);
    return () => window.clearTimeout(t);
  }, [data]);
  const routes = done && done.originKey === originKey ? done.routes : null;
  const isMapWorthWaitingFor = data === undefined ? !late : data !== null;
  const pending = Boolean(nav && origin) && !routes && isMapWorthWaitingFor;
  return { routes, pending, nothingYet: pending && !done && !late };
}
