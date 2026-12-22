import { airportNav } from "@/shared/data/airport-nav";
import { loungesAt } from "./lounge-directory";
import { findPlaces, type PlaceMatch } from "./place-search";

/**
 * Places at an airport that match what was typed ("t4", "gate b32"), or none where we have no terminal map. It brings
 * every airport's terminals with it, so the search box loads it when it's first used.
 */
export function placesAt(code: string, text: string): PlaceMatch[] {
  const nav = airportNav[code];
  return nav && text.trim() ? findPlaces(nav, text, loungesAt(code)) : [];
}
