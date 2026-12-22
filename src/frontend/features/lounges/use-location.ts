"use client";

import { useState } from "react";
import type { AirportNav } from "@/shared/data/airport-nav";
import { placeAt, type AirportMapData, type Pt } from "@/shared/lib/airport-map";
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

const far = (meters: number, miles: boolean) => (miles ? `${Math.max(1, Math.round(meters / 1609.34))} mi` : `${Math.max(1, Math.round(meters / 1000))} km`);

/**
 * The phone's location as a spot in the terminal. It's asked for only when the traveler taps the button, used only in
 * this browser, and never sent, stored or put in the address bar.
 */
export function useLocation(code: string, data: AirportMapData | null | undefined, nav: AirportNav | null, miles: boolean, onFound: (s: Spot) => void): Locating {
  const hydrated = useHydrated();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const available = hydrated && Boolean(data && nav) && "geolocation" in navigator;

  const start = () => {
    if (!data || !nav || busy) return;
    setBusy(true);
    setProblem(null);
    const fail = (why: string) => {
      setBusy(false);
      setProblem(`${why} Type your terminal or gate instead.`);
    };
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const at = projector(code)({ lat: coords.latitude, lon: coords.longitude });
        const place = placeAt(data, nav, at, Math.min(150, Math.max(60, coords.accuracy)));
        const away = Math.hypot(at[0], at[1]);
        if (!place) return fail(away > 4000 ? `You're about ${far(away, miles)} from ${code}.` : `You don't look to be inside a terminal at ${code} yet.`);
        if (coords.accuracy > TOO_VAGUE) return fail("Your location is too rough in here to go by.");
        setBusy(false);
        onFound({ ...place, source: "phone" });
      },
      (e) => fail(e.code === e.PERMISSION_DENIED ? "Location is turned off for this site." : "Your location isn't available right now."),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 20_000 },
    );
  };
  return { available, busy, problem, start };
}
