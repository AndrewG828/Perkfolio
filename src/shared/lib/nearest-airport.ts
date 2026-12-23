import { airportGeo } from "@/shared/data/airport-geo";
import type { Airport } from "@/shared/data/types";
import { haversineKm, kmToMiles, type LatLon } from "./geo";

export interface Fix extends LatLon {
  accuracyMeters: number;
}

export interface AirportAway {
  airport: Airport;
  km: number;
}

const AT_THE_AIRPORT_KM = 4;
const TOO_ROUGH_TO_CHOOSE_METERS = 5_000;
const WORTH_OFFERING_KM = 80;
const MOST_OFFERED = 3;

export const couldBeAtAirport = (kmAway: number, { accuracyMeters }: Fix): boolean => kmAway <= AT_THE_AIRPORT_KM + accuracyMeters / 1000;

export function airportsByDistance(fix: Fix, airports: readonly Airport[]): AirportAway[] {
  return airports
    .filter((a) => airportGeo[a.code])
    .map((airport) => ({ airport, km: haversineKm(fix, airportGeo[airport.code]) }))
    .sort((a, b) => a.km - b.km);
}

export type WhereYouAre = { at: Airport } | { near: AirportAway[] };

export function airportFor(fix: Fix, airports: readonly Airport[]): WhereYouAre {
  const [closest, ...others] = airportsByDistance(fix, airports);
  if (!closest) return { near: [] };
  const isClearEnough = fix.accuracyMeters <= TOO_ROUGH_TO_CHOOSE_METERS;
  const couldBeAtAnother = others.some((o) => couldBeAtAirport(o.km, fix));
  if (isClearEnough && couldBeAtAirport(closest.km, fix) && !couldBeAtAnother) return { at: closest.airport };
  return { near: [closest, ...others.filter((o) => o.km <= WORTH_OFFERING_KM)].slice(0, MOST_OFFERED) };
}

export const usesMiles = (airport: Airport): boolean => airport.country === "United States";

export const howFar = (km: number, miles: boolean): string => `${Math.max(1, Math.round(miles ? kmToMiles(km) : km)).toLocaleString("en-US")} ${miles ? "mi" : "km"}`;
