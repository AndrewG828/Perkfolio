"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { airportGeo } from "@/shared/data/airport-geo";
import type { AirportNav } from "@/shared/data/airport-nav";
import { placeAt, type AreaAtSpot, type PlaceOnMap } from "@/shared/lib/airport-map";
import { haversineKm } from "@/shared/lib/geo";
import { howFar, couldBeAtAirport, type Fix } from "@/shared/lib/nearest-airport";
import { projector } from "@/shared/lib/osm-airport";
import { useHydrated } from "@/frontend/state/wallet-store";
import { askPhone, LONGEST_KEPT_MS, onLeavingApp, takeHandedOver } from "./phone-location";
import type { Locating } from "./place-picker";
import type { AirportMapState } from "./use-airport-map";

export interface Spot extends Omit<PlaceOnMap, "orIn"> {
  source: "map" | "phone";
}

export const spotsFor = ({ orIn, ...place }: PlaceOnMap, source: Spot["source"]): Spot[] => [place, ...orIn.map((area: AreaAtSpot) => ({ ...place, ...area }))].map((p) => ({ ...p, source }));

const TOO_VAGUE_METERS = 250;
const LEAST_REACH_METERS = 60;
const MOST_REACH_METERS = 150;

export const placeToShare = ({ source, zone, gate, beforeSecurity }: Spot) =>
  source === "phone" ? "" : beforeSecurity ? `landside:${zone}` : `@${zone}${gate ? `:${gate.label}` : ""}`;

interface Uses {
  isUsed: boolean;
  onFound: (s: Spot) => void;
  onForget: () => void;
}

export function useLocation(code: string, data: AirportMapState["data"], nav: AirportNav | null, miles: boolean, { isUsed, onFound, onForget }: Uses): Locating & { cancel: () => void } {
  const hydrated = useHydrated();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [couldBeAt, setCouldBeAt] = useState<Spot[]>([]);
  const available = hydrated && Boolean(data && nav) && "geolocation" in navigator;
  const latestRequest = useRef(0);
  const latestOnFound = useRef(onFound);
  const latestForget = useRef(() => {});

  const cancel = () => {
    latestRequest.current++;
    takeHandedOver(code);
    setBusy(false);
    setProblem(null);
    setCouldBeAt([]);
  };
  useLayoutEffect(() => {
    latestOnFound.current = onFound;
    latestForget.current = () => {
      cancel();
      onForget();
    };
  });
  useLayoutEffect(() => {
    const forgetWhenPageIsHidden = () => latestForget.current();
    return forgetWhenPageIsHidden;
  }, []);
  const holdsLocation = busy || isUsed || couldBeAt.length > 0;
  useEffect(() => {
    if (!holdsLocation) return;
    const forget = () => {
      latestForget.current();
      setProblem("Your location was cleared. Tap the location button to use it again.");
    };
    const stopListening = onLeavingApp(() => flushSync(forget));
    const timer = window.setTimeout(forget, LONGEST_KEPT_MS);
    return () => {
      stopListening();
      window.clearTimeout(timer);
    };
  }, [holdsLocation]);
  const fail = (why: string) => {
    setBusy(false);
    setProblem(`${why} Type your terminal or gate instead.`);
  };
  const settle = (fix: Fix) => {
    if (!data || !nav) return;
    const reach = Math.min(MOST_REACH_METERS, Math.max(LEAST_REACH_METERS, fix.accuracyMeters));
    const place = placeAt(data, nav, projector(code)(fix), reach);
    const kmAway = haversineKm(fix, airportGeo[code]);
    const isHere = couldBeAtAirport(kmAway, fix);
    if (fix.accuracyMeters > TOO_VAGUE_METERS && isHere) return fail("Your location is too rough in here to go by.");
    if (!place) return fail(isHere ? `You don't look to be inside a terminal at ${code} yet.` : `You're about ${howFar(kmAway, miles)} from ${code}.`);
    setBusy(false);
    const spots = spotsFor(place, "phone");
    if (spots.length > 1) setCouldBeAt(spots);
    else latestOnFound.current(spots[0]);
  };
  useEffect(() => {
    if (!data || !nav) return;
    const arrival = window.setTimeout(() => {
      const fix = takeHandedOver(code);
      if (fix) settle(fix);
    });
    return () => window.clearTimeout(arrival);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, data, nav]);
  const start = () => {
    if (!data || !nav || busy) return;
    const request = ++latestRequest.current;
    const ifCurrent =
      <T,>(then: (value: T) => void) =>
      (value: T) => {
        if (request === latestRequest.current) then(value);
      };
    setBusy(true);
    setProblem(null);
    askPhone(ifCurrent(settle), ifCurrent(fail));
  };
  const pick = (spot: Spot) => {
    setCouldBeAt([]);
    onFound(spot);
  };
  return { available, busy, problem, couldBeAt, start, pick, cancel };
}
