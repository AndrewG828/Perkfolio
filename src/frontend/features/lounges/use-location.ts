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

/** An exact spot in a terminal: tapped on the map, or where the phone says it is. */
export interface Spot {
  zone: string;
  gate: ParsedGate | null;
  at: Pt;
  source: "map" | "phone";
}

/** Phones are rarely sure to better than this indoors; past it, a guess would send people the wrong way. */
const TOO_VAGUE = 250;
const NEARBY = 4_000;

const far = (km: number, miles: boolean) => `${Math.max(1, Math.round(miles ? kmToMiles(km) : km)).toLocaleString("en-US")} ${miles ? "mi" : "km"}`;

/**
 * The phone's location as a spot in the terminal. It's asked for only when the traveler taps the button, used only in
 * this browser, and never sent, stored or put in the address bar. Indoors the answer can take many seconds: `cancel` it
 * once they've said where they are some other way, so it doesn't take the place of that.
 */
export function useLocation(code: string, data: AirportMapData | null | undefined, nav: AirportNav | null, miles: boolean, onFound: (s: Spot) => void): Locating & { cancel: () => void } {
  const hydrated = useHydrated();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const available = hydrated && Boolean(data && nav) && "geolocation" in navigator;
  /** Counts what's been asked or given up on: only the answer to the latest counts. */
  const asked = useRef(0);
  // What's on the page by the time the answer comes.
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
        if (coords.accuracy > TOO_VAGUE && away <= coords.accuracy + NEARBY) return fail("Your location is too rough in here to go by.");
        if (!place) return fail(away > NEARBY ? `You're about ${far(away / 1000, miles)} from ${code}.` : `You don't look to be inside a terminal at ${code} yet.`);
        setBusy(false);
        found.current({ ...place, source: "phone" });
      },
      (e) => fail(e.code === e.PERMISSION_DENIED ? "Location is turned off for this site." : "Your location isn't available right now."),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 20_000 },
    );
  };
  return { available, busy, problem, start, cancel };
}
