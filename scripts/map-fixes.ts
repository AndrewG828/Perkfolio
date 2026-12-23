import type { AirportMapData } from "../src/shared/lib/airport-map";
import { labelGates, outline, type OsmElement } from "../src/shared/lib/osm-airport";
import { inRing, shareInside } from "./airport-scene";

/**
 * Terminals OpenStreetMap doesn't name yet, still has after they closed, or draws together with their neighbors:
 * applied to every map the build writes or keeps. Each entry says why; delete it once the raw data has caught up. (Gate
 * labels: GATE_LABELS in osm-airport.ts.)
 */
export const MAP_FIXES: Record<
  string,
  {
    /** Buildings to add as terminals, or to name if they're there without one: OpenStreetMap id ("w123") → name. */
    add?: Record<string, string>;
    /** Outlines of buildings the raw data doesn't have, in the map's meters: name → corners. */
    draw?: Record<string, [number, number][]>;
    /** Terminals to leave out, with their gates, by name. */
    drop?: string[];
    /** Buildings that a terminal's outline takes in but you don't walk through to a gate: OpenStreetMap ids. */
    without?: string[];
    /** Gate labels where there's no such gate: the label, and where it stands in the map's meters. */
    strays?: [ref: string, x: number, y: number][];
  }
> = {
  JFK: {
    // Terminal 6 opened and Terminal 7 closed on December 3, 2026.
    add: { w1556624971: "Terminal 6" },
    drop: ["Terminal 7"],
    // Terminal 5's outline has the TWA Hotel and the Yellow Parking Garage in it.
    without: ["w284907419", "w284907731"],
  },
  // A second "E16" out on the ramp, 250 m from the gate, and an "H17" at an airport whose gates are A–E and Z.
  IAD: {
    strays: [
      ["E16", 1151, 1427],
      ["H17", 708, 155],
    ],
  },
  // Opened in September 2025 as part of the West Gates.
  LAX: { add: { w1343236011: "Midfield Satellite Concourse South" } },
  // The hall behind security between piers E and F has no name yet.
  ARN: { add: { w1415784760: "Terminal 5 Marketplace" } },
  // Terminal 2, next to Terminal 3, is mapped without its name.
  DEL: { add: { w35261858: "Terminal 2" } },
  // Where Terminal 2's passengers check in since May 2026: no gates of its own yet.
  HKG: { add: { w1204348925: "Terminal 2" } },
  // Public buildings joined to a terminal, each with a lounge in it.
  HND: { add: { w819644297: "Haneda Airport Garden" } },
  SIN: { add: { w744520551: "Jewel" } },
  // A bus station.
  MEX: { drop: ["Terminal ADO"] },
  // Not in the directions: it's a one-way bus ride after security (torontopearson.com, "Infield Concourse"), and which
  // flights use it isn't confirmed.
  YYZ: { drop: ["Infield Concourse"] },
  // The data has Terminal 2F's gates and the walkways in it, but not the building: this is drawn around them.
  CDG: {
    draw: {
      "Terminal 2F": [
        [1893, 497],
        [1946, 478],
        [1934, 440],
        [1923, 370],
        [1921, 345],
        [1940, 330],
        [1958, 336],
        [1969, 355],
        [1994, 420],
        [2001, 466],
        [2060, 455],
        [2107, 449],
        [2213, 451],
        [2220, 420],
        [2227, 370],
        [2243, 316],
        [2262, 305],
        [2280, 318],
        [2286, 345],
        [2286, 395],
        [2281, 455],
        [2326, 459],
        [2330, 545],
        [2272, 533],
        [2206, 527],
        [2162, 526],
        [2097, 530],
        [2038, 541],
        [1988, 554],
        [1937, 577],
        [1911, 558],
        [1907, 536],
      ],
    },
  },
};

export function fixMap(map: AirportMapData, elements: OsmElement[]): AirportMapData {
  const fix = MAP_FIXES[map.code] ?? {};
  const building = (osm: string) => {
    const e = elements.find((x) => x.tags?.osm === osm);
    const rings = e ? outline(map.code, e) : [];
    if (!rings.length) throw new Error(`${map.code}: no building ${osm} in the raw data; look it up again`);
    return rings;
  };
  const others = (fix.without ?? []).flatMap(building);
  const terminals: AirportMapData["terminals"] = [];
  const seen = new Set<string>();
  for (const t of map.terminals) {
    if (fix.drop?.includes(t.name ?? "")) continue;
    const rings = t.rings.filter((r) => !others.some((o) => shareInside(r, (p) => inRing(p, o)) > 0.5));
    // What's left of an outline of several buildings can be one the map already has.
    const key = JSON.stringify([t.name, rings]);
    if (!rings.length || seen.has(key)) continue;
    seen.add(key);
    terminals.push({ ...t, rings });
  }
  for (const [osm, name] of Object.entries(fix.add ?? {})) {
    if (terminals.some((t) => t.name === name)) continue;
    const rings = building(osm);
    const same = terminals.findIndex((t) => !t.name && JSON.stringify(t.rings) === JSON.stringify(rings));
    if (same >= 0) terminals[same] = { ...terminals[same], name };
    else terminals.push({ name, rings });
  }
  for (const [name, ring] of Object.entries(fix.draw ?? {})) if (!terminals.some((t) => t.name === name)) terminals.push({ name, rings: [ring] });
  const isStray = (g: AirportMapData["gates"][number]) => (fix.strays ?? []).some(([ref, x, y]) => g.ref === ref && Math.hypot(g.x - x, g.y - y) < 5);
  const gates = map.gates.filter((g) => !fix.drop?.includes(g.t ?? "") && !isStray(g));
  return { ...map, terminals, gates: labelGates(map.code, gates, terminals) };
}
