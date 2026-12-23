"use client";

import { useEffect, useRef, useState } from "react";
import { airportGeo } from "@/shared/data/airport-geo";
import type { AirportNav } from "@/shared/data/airport-nav";
import { placeAt, type AreaAtSpot, type PlaceOnMap } from "@/shared/lib/airport-map";
import { haversineKm, kmToMiles } from "@/shared/lib/geo";
import { projector } from "@/shared/lib/osm-airport";
import { useHydrated } from "@/frontend/state/wallet-store";
import type { Locating } from "./place-picker";
import type { AirportMapState } from "./use-airport-map";

export interface Spot extends Omit<PlaceOnMap, "orIn"> {
  source: "map" | "phone";
}

export const spotsFor = ({ orIn, ...place }: PlaceOnMap, source: Spot["source"]): Spot[] => [place, ...orIn.map((area: AreaAtSpot) => ({ ...place, ...area }))].map((p) => ({ ...p, source }));

const TOO_VAGUE_METERS = 250;
const NEARBY_METERS = 4_000;
const LEAST_REACH_METERS = 60;
const MOST_REACH_METERS = 150;

export const placeToShare = ({ source, zone, gate, beforeSecurity }: Spot) =>
  source === "phone" ? "" : beforeSecurity ? `landside:${zone}` : `@${zone}${gate ? `:${gate.label}` : ""}`;

const howFar = (km: number, miles: boolean) => `${Math.max(1, Math.round(miles ? kmToMiles(km) : km)).toLocaleString("en-US")} ${miles ? "mi" : "km"}`;

export function useLocation(code: string, data: AirportMapState["data"], nav: AirportNav | null, miles: boolean, onFound: (s: Spot) => void): Locating & { cancel: () => void } {
  const hydrated = useHydrated();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [couldBeAt, setCouldBeAt] = useState<Spot[]>([]);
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
    setCouldBeAt([]);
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
        const spots = spotsFor(place, "phone");
        if (spots.length > 1) setCouldBeAt(spots);
        else latestOnFound.current(spots[0]);
      },
      (e) => fail(e.code === e.PERMISSION_DENIED ? "Location is turned off for this site." : "Your location isn't available right now."),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 20_000 },
    );
  };
  const pick = (spot: Spot) => {
    setCouldBeAt([]);
    onFound(spot);
  };
  return { available, busy, problem, couldBeAt, start, pick, cancel };
}
