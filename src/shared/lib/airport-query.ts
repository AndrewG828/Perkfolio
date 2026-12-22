import type { Airport } from "@/shared/data/types";

/**
 * One box for the airport and where you are in it: "JFK T4", "terminal 4 jfk", "denver gate b32", "New York T4".
 * This finds the airport in what was typed and hands back the rest, for place-search.ts to read. It needs only the list
 * of airports, so pages with the search box don't load every terminal.
 */

export interface AirportQuery {
  airport: Airport;
  /** What's left once the airport is taken out: "t4", "gate b32", or nothing. */
  rest: string;
}

const clean = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f’'.]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Words in airports' names that don't say which airport it is. */
const COMMON = new Set("international intl airport regional metropolitan county city north south east west northern southern central united states".split(" "));

interface Names {
  code: string;
  words: Set<string>;
}
const cache = new WeakMap<Airport, Names>();
function namesOf(a: Airport): Names {
  let n = cache.get(a);
  if (!n) cache.set(a, (n = { code: a.code.toLowerCase(), words: new Set(`${clean(a.city)} ${clean(a.name)}`.split(" ")) }));
  return n;
}

/** The words that name this airport: its code, or a run of its city's or its own name; null when none do. */
function named(tokens: readonly string[], a: Airport): { from: number; to: number; score: number } | null {
  const { code, words } = namesOf(a);
  const fits = (t: string) => words.has(t) || (t.length >= 4 && [...words].some((w) => w.startsWith(t)));
  let best: { from: number; to: number; score: number } | null = null;
  for (let from = 0; from < tokens.length; from++) {
    let [to, whole, tells, byCode] = [from, 0, false, false];
    for (; to < tokens.length; to++) {
      const t = tokens[to];
      if (t === code) byCode = true;
      else if (fits(t)) {
        if (words.has(t)) whole++;
        if (t.length >= 4 && !COMMON.has(t)) tells = true;
      } else break;
    }
    // "York" or "Kennedy" says which; "new" or "international" alone doesn't, but "new york" and "salt lake" do.
    if (to === from || !(byCode || tells || whole >= 2)) continue;
    const score = to - from + (byCode ? 0.5 : 0);
    if (!best || score > best.score) best = { from, to, score };
  }
  return best;
}

/** The airports what was typed could name, best first, each with the words left over. */
export function splitAirportQuery(text: string, airports: readonly Airport[]): AirportQuery[] {
  const tokens = clean(text).split(" ").filter(Boolean);
  if (!tokens.length) return [];
  const found = airports.flatMap((airport) => {
    const hit = named(tokens, airport);
    return hit ? [{ airport, hit }] : [];
  });
  const most = Math.max(...found.map((x) => x.hit.score));
  return found
    .filter((x) => x.hit.score === most)
    .sort((a, b) => a.hit.from - b.hit.from)
    .map(({ airport, hit }) => ({ airport, rest: [...tokens.slice(0, hit.from), ...tokens.slice(hit.to)].join(" ") }));
}

/** Airports whose code, name, city or country has what was typed in it, the exact code first. */
export function airportsMatching(text: string, airports: readonly Airport[]): Airport[] {
  const q = clean(text);
  if (!q) return [];
  return airports
    .filter((a) => clean(`${a.code} ${a.name} ${a.city} ${a.country}`).includes(q))
    .sort((a, b) => Number(b.code.toLowerCase() === q) - Number(a.code.toLowerCase() === q));
}
