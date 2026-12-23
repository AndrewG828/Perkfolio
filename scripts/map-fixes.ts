import type { AirportMapData } from "../src/shared/lib/airport-map";
import { isInRing } from "../src/shared/lib/map-geometry";
import { labelGates, outline, type OsmElement } from "../src/shared/lib/osm-airport";
import { shareInside } from "./airport-scene";

type OsmId = `${"w" | "r"}${number}`;
type Rings = AirportMapData["terminals"][number]["rings"];

interface MapFix {
  why: string;
  nameTerminals?: Record<OsmId, string>;
  drawTerminals?: Record<string, [x: number, y: number][]>;
  splitTerminals?: Record<string, [name: string, xInside: number, yInside: number][]>;
  dropTerminals?: string[];
  cutOutBuildings?: OsmId[];
  strayGates?: [ref: string, x: number, y: number][];
}

export const MAP_FIXES: Record<string, MapFix> = {
  JFK: {
    why: "Terminal 6 opened and Terminal 7 closed on December 3, 2026. Terminal 5's outline takes in the TWA Hotel and the Yellow Parking Garage.",
    nameTerminals: { w1556624971: "Terminal 6" },
    dropTerminals: ["Terminal 7"],
    cutOutBuildings: ["w284907419", "w284907731"],
  },
  IAD: {
    why: "A second E16 stands on the ramp, 250 m from the gate, and an H17 where the gates are A to E and Z.",
    strayGates: [
      ["E16", 1151, 1427],
      ["H17", 708, 155],
    ],
  },
  LAX: { why: "Opened in September 2025 as part of the West Gates, and has no name yet.", nameTerminals: { w1343236011: "Midfield Satellite Concourse South" } },
  ARN: { why: "The hall behind security between Piers E and F has no name yet.", nameTerminals: { w1415784760: "Terminal 5 Marketplace" } },
  CVG: { why: "Everyone checks in and goes through security at the main terminal, which stands apart from the concourses and has no gates.", nameTerminals: { w47280261: "Main Terminal" } },
  DEL: { why: "Terminal 2, next to Terminal 3, is mapped without its name.", nameTerminals: { w35261858: "Terminal 2" } },
  HKG: { why: "Passengers check in at Terminal 2 since May 2026. It has no gates of its own yet.", nameTerminals: { w1204348925: "Terminal 2" } },
  HND: { why: "A public building joined to Terminal 3, with a lounge in it.", nameTerminals: { w819644297: "Haneda Airport Garden" } },
  SIN: { why: "A public building joined to Terminal 1, with a lounge in it.", nameTerminals: { w744520551: "Jewel" } },
  PEK: {
    why: "Terminal 3's three buildings, a train ride apart, are mapped as one.",
    splitTerminals: {
      "Terminal 3": [
        ["Terminal 3C", 967, 1967],
        ["Terminal 3D", 733, 767],
        ["Terminal 3E", 673, -467],
      ],
    },
  },
  PVG: { why: "Terminal 3 is under construction.", dropTerminals: ["Terminal 3"] },
  MEX: { why: "Terminal ADO is a bus station.", dropTerminals: ["Terminal ADO"] },
  YYZ: {
    why: "The Infield Concourse is a one-way bus ride after security, and which flights use it isn't confirmed, so the directions leave it out.",
    dropTerminals: ["Infield Concourse"],
  },
  CDG: {
    why: "Terminal 2F's gates and walkways are mapped but its building isn't, so its outline is drawn around them.",
    drawTerminals: {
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
  const fix: Partial<MapFix> = MAP_FIXES[map.code] ?? {};
  const building = (osm: string) => {
    const e = elements.find((x) => x.tags?.osm === osm);
    const rings = e ? outline(map.code, e) : [];
    if (!rings.length) throw new Error(`${map.code}: no building ${osm} in the raw data; look it up again`);
    return rings;
  };
  const sameRings = (a: Rings, b: Rings) => JSON.stringify(a) === JSON.stringify(b);
  const cutOut = (fix.cutOutBuildings ?? []).flatMap(building);
  const terminals: AirportMapData["terminals"] = [];
  for (const t of map.terminals) {
    if (fix.dropTerminals?.includes(t.name ?? "")) continue;
    const rings = t.rings.filter((r) => !cutOut.some((o) => shareInside(r, (p) => isInRing(p, o)) > 0.5));
    const isRepeated = terminals.some((other) => other.name === t.name && sameRings(other.rings, rings));
    if (rings.length && !isRepeated) terminals.push({ ...t, rings });
  }
  for (const [osm, name] of Object.entries(fix.nameTerminals ?? {})) {
    if (terminals.some((t) => t.name === name)) continue;
    const rings = building(osm);
    const unnamed = terminals.findIndex((t) => !t.name && sameRings(t.rings, rings));
    if (unnamed >= 0) terminals[unnamed] = { ...terminals[unnamed], name };
    else terminals.push({ name, rings });
  }
  for (const [name, ring] of Object.entries(fix.drawTerminals ?? {})) if (!terminals.some((t) => t.name === name)) terminals.push({ name, rings: [ring] });
  for (const [whole, parts] of Object.entries(fix.splitTerminals ?? {})) {
    const at = terminals.findIndex((t) => t.name === whole);
    if (at < 0) continue;
    const { rings, holes = [] } = terminals[at];
    const buildings = parts.map(([name, x, y]) => {
      const ring = rings.find((r) => isInRing([x, y], r));
      if (!ring) throw new Error(`${map.code}: no part of ${whole} around ${x}, ${y} for ${name}; look it up again`);
      const itsHoles = holes.filter((h) => isInRing(h[0], ring));
      return { name, rings: [ring], ...(itsHoles.length ? { holes: itsHoles } : {}) };
    });
    terminals.splice(at, 1, ...buildings);
  }
  const isStray = (g: AirportMapData["gates"][number]) => (fix.strayGates ?? []).some(([ref, x, y]) => g.ref === ref && Math.hypot(g.x - x, g.y - y) < 5);
  const gates = map.gates
    .filter((g) => !fix.dropTerminals?.includes(g.t ?? "") && !isStray(g))
    .map((g) => (g.t && fix.splitTerminals?.[g.t] ? { ...g, t: null } : g));
  return { ...map, terminals, gates: labelGates(map.code, gates, terminals) };
}
