"use client";

import { useEffect, useRef, useState } from "react";
import { airportGeo } from "@/shared/data/airport-geo";
import type { AirportNav } from "@/shared/data/airport-nav";
import { placeAt } from "@/shared/lib/airport-map";
import { haversineKm, kmToMiles } from "@/shared/lib/geo";
import type { Pt } from "@/shared/lib/map-geometry";
import { projector } from "@/shared/lib/osm-airport";
import type { ParsedGate } from "@/shared/lib/wayfinding";
import { useHydrated } from "@/frontend/state/wallet-store";
import type { Locating } from "./place-picker";
import type { AirportMapState } from "./use-airport-map";

export interface Spot {
  zone: string;
  gate: ParsedGate | null;
  at: Pt;
  source: "map" | "phone";
}

const TOO_VAGUE_METERS = 250;
const NEARBY_METERS = 4_000;
const LEAST_REACH_METERS = 60;
const MOST_REACH_METERS = 150;

export const placeToShare = ({ source, zone, gate }: Spot) => (source === "phone" ? "" : `@${zone}${gate ? `:${gate.label}` : ""}`);

const howFar = (km: number, miles: boolean) => `${Math.max(1, Math.round(miles ? kmToMiles(km) : km)).toLocaleString("en-US")} ${miles ? "mi" : "km"}`;

export function useLocation(code: string, data: AirportMapState["data"], nav: AirportNav | null, miles: boolean, onFound: (s: Spot) => void): Locating & { cancel: () => void } {
  const hydrated = useHydrated();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const available = hydrated && Boolean(data && nav) && "geolocation" in navigator;
  const latestRequest = useRef(0);
  const latestOnFound = useRef(onFound);
  useEffect(() => {
    latestOnFound.current = onFound;
  });

  const cancel = () => {
    latestRequest.current++;
    setBusy(false);
    setProblem(null);
  };
  const start = () => {
    if (!data || !nav || busy) return;
    const request = ++latestRequest.current;
    const isOutdated = () => request !== latestRequest.current;
    setBusy(true);
    setProblem(null);
    const fail = (why: string) => {
      if (isOutdated()) return;
      setBusy(false);
      setProblem(`${why} Type your terminal or gate instead.`);
    };
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (isOutdated()) return;
        const at = projector(code)({ lat: coords.latitude, lon: coords.longitude });
        const reach = Math.min(MOST_REACH_METERS, Math.max(LEAST_REACH_METERS, coords.accuracy));
        const place = placeAt(data, nav, at, reach);
        const kmAway = haversineKm({ lat: coords.latitude, lon: coords.longitude }, airportGeo[code]);
        const metersAway = kmAway * 1000;
        if (coords.accuracy > TOO_VAGUE_METERS && metersAway <= coords.accuracy + NEARBY_METERS) return fail("Your location is too rough in here to go by.");
        if (!place) return fail(metersAway > NEARBY_METERS ? `You're about ${howFar(kmAway, miles)} from ${code}.` : `You don't look to be inside a terminal at ${code} yet.`);
        setBusy(false);
        latestOnFound.current({ ...place, source: "phone" });
      },
      (e) => fail(e.code === e.PERMISSION_DENIED ? "Location is turned off for this site." : "Your location isn't available right now."),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 20_000 },
    );
  };
  return { available, busy, problem, start, cancel };
}
