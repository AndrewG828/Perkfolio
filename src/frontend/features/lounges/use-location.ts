"use client";

import { useEffect, useRef, useState } from "react";
import { airportGeo } from "@/shared/data/airport-geo";
import type { AirportNav } from "@/shared/data/airport-nav";
import { placeAt, type AirportMapData, type Pt } from "@/shared/lib/airport-map";
import { haversineKm, kmToMiles } from "@/shared/lib/geo";
import { projector } from "@/shared/lib/osm-airport";
import type { ParsedGate } from "@/shared/lib/wayfinding";
import { useHydrated } from "@/frontend/state/wallet-store";
import type { Locating } from "./place-picker";

export interface Spot {
  zone: string;
  gate: ParsedGate | null;
  at: Pt;
  source: "map" | "phone";
}

const TOO_VAGUE_METERS = 250;
const NEARBY_METERS = 4_000;

const far = (km: number, miles: boolean) => `${Math.max(1, Math.round(miles ? kmToMiles(km) : km)).toLocaleString("en-US")} ${miles ? "mi" : "km"}`;

export function useLocation(code: string, data: AirportMapData | null | undefined, nav: AirportNav | null, miles: boolean, onFound: (s: Spot) => void): Locating & { cancel: () => void } {
  const hydrated = useHydrated();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const available = hydrated && Boolean(data && nav) && "geolocation" in navigator;
  const asked = useRef(0);
  const found = useRef(onFound);
  useEffect(() => {
    found.current = onFound;
  });

  const cancel = () => {
    asked.current++;
    setBusy(false);
    setProblem(null);
  };
  const start = () => {
    if (!data || !nav || busy) return;
    const mine = ++asked.current;
    setBusy(true);
    setProblem(null);
    const fail = (why: string) => {
      if (mine !== asked.current) return;
      setBusy(false);
      setProblem(`${why} Type your terminal or gate instead.`);
    };
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (mine !== asked.current) return;
        const at = projector(code)({ lat: coords.latitude, lon: coords.longitude });
        const place = placeAt(data, nav, at, Math.min(150, Math.max(60, coords.accuracy)));
        const away = haversineKm({ lat: coords.latitude, lon: coords.longitude }, airportGeo[code]) * 1000;
        if (coords.accuracy > TOO_VAGUE_METERS && away <= coords.accuracy + NEARBY_METERS) return fail("Your location is too rough in here to go by.");
        if (!place) return fail(away > NEARBY_METERS ? `You're about ${far(away / 1000, miles)} from ${code}.` : `You don't look to be inside a terminal at ${code} yet.`);
        setBusy(false);
        found.current({ ...place, source: "phone" });
      },
      (e) => fail(e.code === e.PERMISSION_DENIED ? "Location is turned off for this site." : "Your location isn't available right now."),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 20_000 },
    );
  };
  return { available, busy, problem, start, cancel };
}
