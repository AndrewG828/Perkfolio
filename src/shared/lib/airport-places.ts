import { airportNav } from "@/shared/data/airport-nav";
import { loungesAt } from "./lounge-directory";
import { findPlaces, knowsWords, type PlaceMatch } from "./place-search";

/**
 * Places at an airport that match what was typed ("t4", "gate b32"), or none where we have no terminal map. It brings
 * every airport's terminals with it, so the search box loads it when it's first used.
 */
export function placesAt(code: string, text: string): PlaceMatch[] {
  const nav = airportNav[code];
  return nav && text.trim() ? findPlaces(nav, text, loungesAt(code)) : [];
}

/** Airlines' names say little about where someone is, but they aren't a city's: "LAS southwest" is still Las Vegas. */
const AIRLINES = new Set("united delta american southwest alaska jetblue spirit frontier hawaiian air british virgin qantas".split(" "));

/** Whether a word next to an airport's name is about a place there ("t2", "gate", "centurion"), not part of another city's. */
export function isPlaceWord(code: string, word: string): boolean {
  const nav = airportNav[code];
  return !!nav && (AIRLINES.has(word) || knowsWords(nav, word, loungesAt(code)));
}
