import { airportNav } from "@/shared/data/airport-nav";
import { loungesAt } from "./lounge-directory";
import { findPlaces, knowsWords, type PlaceMatch } from "./place-search";

export function placesAt(code: string, text: string): PlaceMatch[] {
  const nav = airportNav[code];
  return nav && text.trim() ? findPlaces(nav, text, loungesAt(code)) : [];
}

const AIRLINES = new Set("united delta american southwest alaska jetblue spirit frontier hawaiian air british virgin qantas".split(" "));

export function isPlaceWord(code: string, word: string): boolean {
  const nav = airportNav[code];
  return !!nav && (AIRLINES.has(word) || knowsWords(nav, word, loungesAt(code)));
}
