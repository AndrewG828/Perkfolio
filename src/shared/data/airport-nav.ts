export type LinkMode = "walk" | "train" | "bus";

export interface GateRule {
  /** Gate letter(s) before the number, e.g. "B" for B18; "" for numeric-only gates (LAX 64). */
  prefix: string;
  from?: number;
  to?: number;
}

export interface NavZone {
  id: string;
  name: string;
  gates?: GateRule[];
  terminals?: string[];
  alsoInBuildings?: string[];
  aliases?: string[];
  /** Security checkpoint that puts you in this zone, if there is one. */
  checkpoint?: string;
  landsideOf?: NavZone["id"];
  checkInOnly?: true;
  flights?: "schengen" | "non-schengen";
  /**
   * How many stations the zone's train stops at, when it's more than one (in the zone's middle): DFW's terminals have
   * two Skylink stations each. The map spreads them along the zone's gates, a quarter of the way in from each end; the
   * exact spots aren't in this data, so they're approximate.
   */
  stations?: number;
  minutesBetweenPiers?: number;
}

export interface NavLink {
  a: string;
  b: string;
  mode: LinkMode;
  minutes: number;
  /** Name of the train/walkway/bus, e.g. "Plane Train". */
  via?: string;
  /** Shown as a warning when the route uses this link (restrictions, construction). */
  caution?: string;
  connectingOnly?: true;
  stopsAtGate?: Record<NavZone["id"], string>;
}

export interface LandsideWay {
  how: string;
  minutes: number;
  ownCheckpointOnly?: true;
}

export interface AirportNav {
  /** Zones in physical order (how they appear on the terminal map). */
  zones: NavZone[];
  /** Airside connections; each works both ways. */
  links: NavLink[];
  /** How to get between zones that aren't connected after security. */
  landside: LandsideWay & { indoors?: boolean; exceptFor?: (LandsideWay & { zone: NavZone["id"] })[] };
  ownTerminalOnly?: "security" | "lounges";
  note?: string;
}

const letters = (...ps: string[]): GateRule[] => ps.map((prefix) => ({ prefix }));
const numbers = (...ranges: [number, number][]): GateRule[] => ranges.map(([from, to]) => ({ prefix: "", from, to }));
const concourse = (id: string, extra: Partial<NavZone> = {}): NavZone => ({
  id,
  name: `Concourse ${id}`,
  gates: letters(id),
  terminals: [`Concourse ${id}`],
  ...extra,
});
const terminal = (id: string, extra: Partial<NavZone> = {}): NavZone => ({
  id,
  name: `Terminal ${id}`,
  gates: letters(id),
  terminals: [`Terminal ${id}`],
  checkpoint: `Terminal ${id} security`,
  ...extra,
});
const chain = (ids: string[], mode: LinkMode, minutes: number, via?: string): NavLink[] =>
  ids.slice(1).map((id, i) => ({ a: ids[i], b: id, mode, minutes, via }));
const allPairs = (ids: string[], mode: LinkMode, minutes: number, via?: string): NavLink[] =>
  ids.flatMap((a, i) => ids.slice(i + 1).map((b) => ({ a, b, mode, minutes, via })));

const LISA_BACK = "This train runs outside the gates' security check, so allow time to clear security again on your way back.";
const T5_TRANSIT_BACK = "Travelers report that the transit train back to the main building lets you off in arrivals, so walk.";
const ORD_TRANSFER_BUS_RULES = "Only for connecting passengers with a same-day flight from the terminal you're going to, from 11:30 a.m. to 9:30 p.m. Otherwise take the ATS train and clear security again.";
const ARN_TRANSFER_BUS_RULES = "Only for flights within the Schengen area, about 5:30am to 10pm: press the button at the stop and the bus comes within 20 minutes.";
const MCO_NEW_TRAINS = "These trains are being replaced: one runs by day, and shuttle buses run day and night.";
const SIN_T4_SHUTTLE_RULES = "Only if your flight leaves in 3 hours or more. Connecting passengers must already be checked in through to their final destination. Staff check documents, and Terminal 4 passengers clear security again on the way back.";

export const airportNav: Record<string, AirportNav> = {
  ATL: {
    zones: [
      concourse("T", { aliases: ["Domestic Terminal"], checkpoint: "Domestic Terminal security (North or South)" }),
      concourse("A"),
      concourse("B"),
      concourse("C"),
      concourse("D"),
      concourse("E"),
      concourse("F", { aliases: ["International Terminal", "Maynard H. Jackson"], checkpoint: "International Terminal security" }),
    ],
    links: chain(["T", "A", "B", "C", "D", "E", "F"], "train", 2, "Plane Train"),
    landside: { how: "Everything at ATL is connected after security", minutes: 0 },
    note: "The Transportation Mall walkway runs alongside the Plane Train if you'd rather walk (about 4 minutes between concourses).",
  },
  DFW: {
    zones: ["A", "B", "C", "D", "E"].map((t) => terminal(t, { stations: 2, aliases: t === "D" ? ["International Terminal"] : undefined })),
    links: allPairs(["A", "B", "C", "D", "E"], "train", 5, "Skylink"),
    landside: { how: "Terminal Link bus between terminals", minutes: 10 },
    note: "Skylink trains run both directions every couple of minutes; rides take about 2–9 minutes.",
  },
  JFK: {
    zones: [
      { id: "1", name: "Terminal 1", gates: numbers([1, 11]), terminals: ["Terminal 1"], checkpoint: "Terminal 1 security" },
      { id: "4A", name: "Terminal 4, Concourse A", gates: letters("A"), terminals: ["Terminal 4, Concourse A"] },
      { id: "4", name: "Terminal 4 (main hall)", terminals: ["Terminal 4"], checkpoint: "Terminal 4 security" },
      { id: "4B", name: "Terminal 4, Concourse B", gates: letters("B"), terminals: ["Terminal 4, Concourse B"] },
      { id: "5", name: "Terminal 5", gates: numbers([501, 530]), terminals: ["Terminal 5"], checkpoint: "Terminal 5 security" },
      { id: "6", name: "Terminal 6", gates: numbers([601, 610]), terminals: ["Terminal 6"], checkpoint: "Terminal 6 security" },
      { id: "8", name: "Terminal 8", gates: numbers([1, 20], [31, 47]), minutesBetweenPiers: 7, terminals: ["Terminal 8"], checkpoint: "Terminal 8 security" },
    ],
    links: [
      { a: "4", b: "4A", mode: "walk", minutes: 5 },
      { a: "4", b: "4B", mode: "walk", minutes: 7 },
      { a: "5", b: "6", mode: "walk", minutes: 5 },
    ],
    landside: { how: "AirTrain JFK between terminals (free)", minutes: 10 },
    note: "JFK's terminals aren't connected after security, except Terminals 5 and 6, and Terminal 4's A and B concourses. Terminal 6 opened and Terminal 7 closed in December 2026, and the New Terminal One is due in early 2027, so check where your airline flies.",
  },
  ORD: {
    zones: [
      { id: "B", name: "Terminal 1, Concourse B", gates: letters("B"), terminals: ["Terminal 1, Concourse B"], checkpoint: "Terminal 1 security" },
      { id: "C", name: "Terminal 1, Concourse C", gates: letters("C"), terminals: ["Terminal 1, Concourse C"] },
      { id: "EF", name: "Terminal 2", gates: letters("E", "F"), terminals: ["Terminal 2"], checkpoint: "Terminal 2 security" },
      { id: "HK", name: "Terminal 3, Concourse H/K", gates: letters("H", "K"), terminals: ["Terminal 3, Concourse H/K"], checkpoint: "Terminal 3 security" },
      { id: "G", name: "Terminal 3, Concourse G", gates: letters("G"), terminals: ["Terminal 3, Concourse G"] },
      { id: "L", name: "Terminal 3, Concourse L", gates: letters("L"), terminals: ["Terminal 3, Concourse L"] },
      { id: "M", name: "Terminal 5", aliases: ["International Terminal"], gates: letters("M"), terminals: ["Terminal 5", "Terminal 5, Concourse M"], checkpoint: "Terminal 5 security" },
    ],
    links: [
      { a: "B", b: "C", mode: "walk", minutes: 6, via: "the underground walkway" },
      { a: "B", b: "EF", mode: "walk", minutes: 8 },
      { a: "EF", b: "HK", mode: "walk", minutes: 8 },
      { a: "HK", b: "G", mode: "walk", minutes: 5 },
      { a: "HK", b: "L", mode: "walk", minutes: 6 },
      ...Object.entries({ C: "C18B", HK: "K20", G: "G17" }).map(
        ([zone, gate]): NavLink => ({
          a: zone,
          b: "M",
          mode: "bus",
          minutes: 15,
          via: "airside Terminal Transfer Bus",
          connectingOnly: true,
          caution: ORD_TRANSFER_BUS_RULES,
          stopsAtGate: { [zone]: gate, M: "M13" },
        }),
      ),
    ],
    landside: { how: "ATS train between terminals (free)", minutes: 8 },
  },
  DEN: {
    zones: [
      { id: "J", name: "Jeppesen Terminal", aliases: ["Main Terminal", "Great Hall"], checkpoint: "Jeppesen Terminal security", checkInOnly: true },
      concourse("A"),
      concourse("B"),
      concourse("C"),
    ],
    links: [
      { a: "J", b: "A", mode: "train", minutes: 2, via: "Concourse train" },
      { a: "A", b: "B", mode: "train", minutes: 2, via: "Concourse train" },
      { a: "B", b: "C", mode: "train", minutes: 2, via: "Concourse train" },
    ],
    landside: { how: "Everything at DEN is connected after security", minutes: 0 },
    note: "You can also walk from Jeppesen Terminal to Concourse A over the A Bridge.",
  },
  IAD: {
    zones: [
      { id: "Z", name: "Z gates", gates: letters("Z") },
      { id: "Main", name: "Main Terminal", terminals: ["Main Terminal"], checkpoint: "Main Terminal security" },
      concourse("A"),
      concourse("B"),
      concourse("C"),
      concourse("D"),
      concourse("E"),
    ],
    links: [
      { a: "Main", b: "Z", mode: "walk", minutes: 3 },
      { a: "Main", b: "A", mode: "train", minutes: 4, via: "AeroTrain" },
      { a: "Main", b: "B", mode: "train", minutes: 4, via: "AeroTrain" },
      { a: "A", b: "B", mode: "walk", minutes: 5 },
      { a: "Main", b: "C", mode: "train", minutes: 5, via: "AeroTrain" },
      { a: "C", b: "D", mode: "walk", minutes: 3 },
      { a: "Main", b: "E", mode: "train", minutes: 5, via: "AeroTrain" },
      { a: "C", b: "E", mode: "walk", minutes: 4, via: "the underground walkway" },
    ],
    landside: { how: "Everything at IAD is connected after security", minutes: 0 },
    note: "There's also an underground walkway between the main terminal and Concourse A if you'd rather walk than take the AeroTrain.",
  },
  LAX: {
    zones: [
      { id: "1", name: "Terminal 1", gates: numbers([1, 18]), terminals: ["Terminal 1"], checkpoint: "Terminal 1 security" },
      { id: "2", name: "Terminal 2", gates: numbers([20, 29]), terminals: ["Terminal 2"], checkpoint: "Terminal 2 security" },
      { id: "3", name: "Terminal 3", gates: numbers([30, 39]), terminals: ["Terminal 3"], checkpoint: "Terminal 3 security" },
      {
        id: "B",
        name: "Tom Bradley International Terminal",
        aliases: ["TBIT", "International Terminal", "Terminal B", "Midfield Satellite", "West Gates"],
        gates: numbers([130, 160], [200, 235]),
        minutesBetweenPiers: 10,
        terminals: ["Tom Bradley International Terminal"],
        checkpoint: "Tom Bradley security",
      },
      { id: "4", name: "Terminal 4", gates: numbers([40, 49]), terminals: ["Terminal 4"], checkpoint: "Terminal 4 security" },
      { id: "5", name: "Terminal 5 (closed until 2028)", aliases: ["Terminal 5"], terminals: ["Terminal 5"] },
      { id: "5E", name: "American Eagle Terminal", aliases: ["Regional Terminal", "Eagle terminal"], gates: numbers([52, 52]), terminals: ["American Eagle Terminal"] },
      { id: "6", name: "Terminal 6", gates: numbers([60, 69]), terminals: ["Terminal 6"], checkpoint: "Terminal 6 security" },
      { id: "7", name: "Terminal 7", gates: numbers([70, 79]), terminals: ["Terminal 7"], checkpoint: "Terminal 7 security" },
      { id: "8", name: "Terminal 8", gates: numbers([80, 89]), terminals: ["Terminal 8"], checkpoint: "Terminal 8 security" },
    ],
    links: [
      { a: "1", b: "2", mode: "walk", minutes: 6, via: "the Terminal 1.5 connector" },
      { a: "2", b: "3", mode: "walk", minutes: 5 },
      { a: "3", b: "B", mode: "walk", minutes: 8, via: "the Delta Sky Way connector" },
      { a: "B", b: "4", mode: "walk", minutes: 6 },
      {
        a: "4",
        b: "6",
        mode: "bus",
        minutes: 10,
        via: "airside shuttle bus",
        caution: "The T4–T5–T6 tunnels are closed while Terminal 5 is rebuilt; follow signs for the airside shuttle. Travelers report that it runs between gate 47A and gate 64C.",
        stopsAtGate: { "4": "47A", "6": "64C" },
      },
      { a: "4", b: "5", mode: "walk", minutes: 5, caution: "Terminal 5 is closed while it's rebuilt, so this way may be too." },
      { a: "4", b: "5E", mode: "bus", minutes: 10, via: "American Eagle shuttle bus", stopsAtGate: { "4": "47A" } },
      { a: "6", b: "7", mode: "walk", minutes: 5 },
      { a: "7", b: "8", mode: "walk", minutes: 5 },
    ],
    landside: { how: "LAX shuttle between terminals", minutes: 15 },
    note: "All open LAX terminals are connected after security, but the walks are long (Terminal 1 to 8 is about 2 miles). Terminal 5 is closed for a rebuild until 2028.",
  },
  SEA: {
    zones: [
      { id: "S", name: "South Satellite", gates: letters("S"), terminals: ["South Satellite (S gates)"] },
      concourse("A", { checkpoint: "Main terminal security" }),
      concourse("B", { checkpoint: "Main terminal security" }),
      concourse("C", { checkpoint: "Main terminal security" }),
      concourse("D", { checkpoint: "Main terminal security" }),
      { id: "N", name: "North Satellite", gates: letters("N"), terminals: ["North Satellite (N gates)"] },
    ],
    links: [
      { a: "A", b: "B", mode: "walk", minutes: 5 },
      { a: "B", b: "C", mode: "walk", minutes: 4 },
      { a: "C", b: "D", mode: "walk", minutes: 4 },
      { a: "B", b: "S", mode: "train", minutes: 4, via: "SEA Underground train (South loop)" },
      { a: "C", b: "N", mode: "train", minutes: 4, via: "SEA Underground train (North loop)" },
    ],
    landside: { how: "Everything at SEA is connected after security", minutes: 0 },
  },
  SFO: {
    zones: [
      { id: "G", name: "International Terminal G", gates: letters("G"), terminals: ["International Terminal", "International Terminal G", "International Boarding Area G"], checkpoint: "International Terminal G security" },
      { id: "3", name: "Terminal 3", gates: letters("E", "F"), minutesBetweenPiers: 7, terminals: ["Terminal 3"], checkpoint: "Terminal 3 security" },
      { id: "2", name: "Terminal 2", gates: letters("D"), terminals: ["Terminal 2", "Terminal 2, Concourse D"], checkpoint: "Terminal 2 security" },
      { id: "1", name: "Harvey Milk Terminal 1", aliases: ["Terminal 1"], gates: letters("B", "C"), minutesBetweenPiers: 6, terminals: ["Harvey Milk Terminal 1"], checkpoint: "Terminal 1 security" },
      { id: "A", name: "International Terminal A", aliases: ["International Terminal"], gates: letters("A"), terminals: ["International Terminal A", "International Boarding Area A"], checkpoint: "International Terminal A security" },
    ],
    links: [
      { a: "G", b: "3", mode: "walk", minutes: 10 },
      { a: "3", b: "2", mode: "walk", minutes: 8 },
      { a: "2", b: "1", mode: "walk", minutes: 10 },
      { a: "1", b: "A", mode: "walk", minutes: 10 },
    ],
    landside: { how: "Walk landside through the International Terminal (or take AirTrain)", minutes: 8 },
    note: "All SFO terminals are connected after security, but the A and G gates only connect the long way round. Between them, it's often quicker to exit and re-clear security.",
  },
  CLT: {
    zones: [
      concourse("A"),
      concourse("B"),
      { id: "Atrium", name: "Atrium", aliases: ["Main Terminal", "Food Court"], terminals: ["Atrium"], checkpoint: "Main terminal security" },
      concourse("C"),
      concourse("D", { terminals: ["Concourse D", "Concourses D/E"] }),
      concourse("E"),
    ],
    links: [
      { a: "Atrium", b: "A", mode: "walk", minutes: 4 },
      { a: "Atrium", b: "B", mode: "walk", minutes: 3 },
      { a: "Atrium", b: "C", mode: "walk", minutes: 3 },
      { a: "Atrium", b: "D", mode: "walk", minutes: 3 },
      { a: "D", b: "E", mode: "walk", minutes: 4 },
    ],
    landside: { how: "Everything at CLT is connected after security", minutes: 0 },
  },
  IAH: {
    zones: [terminal("A"), terminal("B"), terminal("C"), terminal("D", { aliases: ["International Terminal"] }), terminal("E")],
    links: [
      { a: "A", b: "B", mode: "train", minutes: 3, via: "Skyway train" },
      { a: "B", b: "C", mode: "train", minutes: 3, via: "Skyway train" },
      { a: "C", b: "D", mode: "train", minutes: 3, via: "Skyway train" },
      { a: "C", b: "D", mode: "walk", minutes: 5 },
      { a: "C", b: "E", mode: "walk", minutes: 5 },
      { a: "D", b: "E", mode: "walk", minutes: 5 },
    ],
    landside: { how: "Subway train between terminals (before security)", minutes: 8 },
    note: "After security you can also walk between Terminals B, C, D and E, but the Skyway is usually faster.",
  },
  LAS: {
    zones: [
      { id: "A", name: "Concourse A", gates: letters("A"), terminals: ["Terminal 1, Concourse A"], checkpoint: "Terminal 1 A/B security" },
      { id: "B", name: "Concourse B", gates: letters("B"), terminals: ["Terminal 1, Concourse B"], checkpoint: "Terminal 1 A/B security" },
      { id: "C", name: "Concourse C", gates: letters("C"), terminals: ["Terminal 1, Concourse C"], checkpoint: "Terminal 1 C security" },
      { id: "D", name: "Concourse D", gates: letters("D"), terminals: ["Concourse D", "Terminal 1, Concourse D"] },
      { id: "E", name: "Terminal 3 (E gates)", gates: letters("E"), terminals: ["Terminal 3"], checkpoint: "Terminal 3 security" },
    ],
    links: [
      { a: "A", b: "B", mode: "walk", minutes: 3 },
      { a: "B", b: "C", mode: "walk", minutes: 6 },
      { a: "C", b: "D", mode: "train", minutes: 3, via: "tram" },
      { a: "D", b: "E", mode: "train", minutes: 3, via: "tram" },
    ],
    landside: { how: "Shuttle between Terminals 1 and 3", minutes: 15 },
  },
  MIA: {
    zones: [
      { id: "D", name: "Concourse D", aliases: ["North Terminal"], gates: letters("D"), terminals: ["Concourse D", "North Terminal, Concourse D"], checkpoint: "North Terminal security" },
      concourse("E", { aliases: ["Central Terminal"], gates: [{ prefix: "E", from: 1, to: 19 }], checkpoint: "Concourse E security" }),
      { id: "ES", name: "Concourse E satellite", gates: [{ prefix: "E", from: 20, to: 39 }] },
      concourse("F", { aliases: ["Central Terminal"], checkpoint: "Concourse F security" }),
      concourse("G", { aliases: ["Central Terminal"], checkpoint: "Concourse G security" }),
      concourse("H", { aliases: ["South Terminal"], terminals: ["Concourse H", "Concourse H/J"], checkpoint: "Concourse H security" }),
      concourse("J", { aliases: ["South Terminal"], checkpoint: "South Terminal security" }),
    ],
    links: [
      { a: "D", b: "E", mode: "walk", minutes: 6 },
      { a: "E", b: "ES", mode: "train", minutes: 3, via: "MIA e Train" },
      { a: "H", b: "J", mode: "walk", minutes: 5 },
    ],
    landside: { how: "Walk the landside corridor between concourses", minutes: 10, indoors: true },
    note: "Only D–E and H–J are connected after security at MIA.",
  },
  LHR: {
    zones: [
      terminal("2", { aliases: ["Terminal 2A"], gates: [{ prefix: "A", from: 1, to: 26 }] }),
      { id: "2B", name: "Terminal 2, B gates", gates: [{ prefix: "B", from: 31, to: 49 }], terminals: ["Terminal 2B"] },
      terminal("3", { gates: numbers([1, 42]) }),
      terminal("4", { gates: numbers([1, 25]) }),
      terminal("5", { aliases: ["Terminal 5A"], gates: [{ prefix: "A", from: 1, to: 23 }] }),
      { id: "5B", name: "Terminal 5, B gates", gates: [{ prefix: "B", from: 32, to: 48 }], terminals: ["Terminal 5B"] },
      { id: "5C", name: "Terminal 5, C gates", gates: [{ prefix: "C", from: 52, to: 66 }], terminals: ["Terminal 5C"] },
    ],
    links: [
      { a: "2", b: "2B", mode: "walk", minutes: 12, via: "the underground walkway" },
      { a: "5", b: "5B", mode: "walk", minutes: 8, via: "the underground walkway", caution: T5_TRANSIT_BACK },
      { a: "5B", b: "5C", mode: "walk", minutes: 7, via: "the underground walkway", caution: T5_TRANSIT_BACK },
    ],
    landside: { how: "Free train between terminals (Elizabeth line or Heathrow Express; Terminals 2 and 3 share a station)", minutes: 15 },
    ownTerminalOnly: "security",
    note: "Heathrow's terminals aren't connected after security for departing passengers: use a lounge in your departure terminal.",
  },
  LGA: {
    zones: [
      { id: "B", name: "Terminal B", gates: numbers([11, 31], [40, 59]), minutesBetweenPiers: 8, terminals: ["Terminal B", "Eastern Concourse", "Western Concourse"], checkpoint: "Terminal B security" },
      { id: "C", name: "Terminal C", gates: numbers([60, 98]), terminals: ["Terminal C"], checkpoint: "Terminal C security" },
    ],
    links: [],
    landside: { how: "Free shuttle bus between Terminals B and C", minutes: 10 },
    note: "LaGuardia's terminals aren't connected after security.",
  },
  PHL: {
    zones: [
      { id: "AW", name: "Terminal A-West", aliases: ["International Terminal"], gates: [{ prefix: "A", from: 14, to: 30 }], terminals: ["Terminal A-West"], checkpoint: "Terminal A-West security" },
      { id: "AE", name: "Terminal A-East", gates: [{ prefix: "A", from: 1, to: 13 }], terminals: ["Terminal A-East", "Terminals A/B"], checkpoint: "Terminal A-East security" },
      terminal("B", { terminals: ["Terminal B", "Terminals B/C"], checkpoint: "Terminal B/C security" }),
      terminal("C", { terminals: ["Terminal C", "Terminals C/D"], checkpoint: "Terminal B/C security" }),
      terminal("D", { terminals: ["Terminal D", "Terminals D/E"], checkpoint: "Terminal D/E security" }),
      terminal("E", { checkpoint: "Terminal D/E security" }),
      terminal("F"),
    ],
    links: [
      ...chain(["AW", "AE", "B", "C", "D", "E"], "walk", 4),
      { a: "E", b: "F", mode: "walk", minutes: 8 },
    ],
    landside: { how: "Everything at PHL is connected after security", minutes: 0 },
  },
  PHX: {
    zones: [
      { id: "3", name: "Terminal 3", gates: letters("E", "F"), minutesBetweenPiers: 7, terminals: ["Terminal 3"], checkpoint: "Terminal 3 security" },
      { id: "4", name: "Terminal 4", gates: letters("A", "B", "C", "D"), minutesBetweenPiers: 11, terminals: ["Terminal 4"], checkpoint: "Terminal 4 security" },
    ],
    links: [],
    landside: { how: "PHX Sky Train between terminals (free)", minutes: 5 },
    note: "Terminals 3 and 4 aren't connected after security.",
  },

  AUS: {
    zones: [
      { id: "BJ", name: "Barbara Jordan Terminal", aliases: ["Main terminal", "Barbara Jordan"], gates: numbers([1, 37]), terminals: ["Barbara Jordan Terminal"], checkpoint: "Barbara Jordan Terminal security" },
    ],
    links: [],
    landside: { how: "Everything at AUS is connected after security", minutes: 0 },
    note: "Every checkpoint leads to every gate; Checkpoint 4, at the west end, is closest to gates 22 and up.",
  },
  ANC: {
    zones: [
      { id: "A", name: "Concourse A", aliases: ["South Terminal", "A gates", "L gates"], gates: letters("A", "L") },
      { id: "B", name: "Concourse B", aliases: ["South Terminal", "B gates"], gates: letters("B"), checkpoint: "South Terminal security" },
      { id: "C", name: "Concourse C", aliases: ["South Terminal", "C gates"], gates: letters("C"), terminals: ["Concourse C"], checkpoint: "South Terminal security" },
      { id: "N", name: "North Terminal", aliases: ["N gates", "International Terminal"], gates: letters("N"), checkpoint: "North Terminal security" },
    ],
    links: [
      { a: "B", b: "C", mode: "walk", minutes: 2 },
    ],
    landside: { how: "Walk inside the South Terminal, or take the free shuttle or covered walkway to and from the North Terminal", minutes: 10 },
    note: "Flights from the A and L gates don't go through TSA security, so allow time to clear it if you want to use the lounge in Concourse C.",
  },
  BDL: {
    zones: [
      { id: "E", name: "East concourse", aliases: ["Terminal A, East concourse"], gates: numbers([1, 12]), terminals: ["Terminal A"], checkpoint: "Terminal A security" },
      { id: "W", name: "West concourse", aliases: ["Terminal A", "Terminal A, West concourse"], gates: numbers([18, 30]), checkpoint: "Terminal A security" },
    ],
    links: [
      { a: "E", b: "W", mode: "walk", minutes: 3 },
    ],
    landside: { how: "Everything at BDL is connected after security", minutes: 0 },
  },
  BOS: {
    zones: [
      { id: "AS", name: "Terminal A satellite", aliases: ["Satellite", "Satellite concourse"], gates: [{ prefix: "A", from: 13, to: 22 }] },
      { id: "A", name: "Terminal A", gates: [{ prefix: "A", from: 1, to: 12 }], terminals: ["Terminal A"], checkpoint: "Terminal A security" },
      { id: "B", name: "Terminal B", gates: letters("B"), terminals: ["Terminals B/C", "Terminal B"], checkpoint: "Terminal B security" },
      { id: "C", name: "Terminal C", gates: letters("C"), terminals: ["Terminal C"], checkpoint: "Terminal C security" },
      { id: "E", name: "Terminal E", aliases: ["International Terminal"], gates: letters("E"), terminals: ["Terminal E"], checkpoint: "Terminal E security" },
    ],
    links: [
      { a: "AS", b: "A", mode: "walk", minutes: 5, via: "the underground walkway" },
      { a: "B", b: "C", mode: "walk", minutes: 6, via: "the B–C connector" },
      { a: "C", b: "E", mode: "walk", minutes: 6, via: "the C–E connector" },
      {
        a: "AS",
        b: "E",
        mode: "bus",
        minutes: 15,
        via: "Delta shuttle bus",
        connectingOnly: true,
        caution: "For Delta customers with a connecting flight, about 4:30 a.m.–10:30 p.m. It runs between gates A13–A22 and gate E13; staff check boarding passes, and waits can be long.",
        stopsAtGate: { E: "E13" },
      },
    ],
    landside: { how: "Free shuttle bus between terminals", minutes: 10 },
    note: "Terminals B, C and E are connected after security, but Terminal A isn't, except by Delta's shuttle bus to Terminal E.",
  },
  BWI: {
    zones: [
      { id: "A", name: "Concourse A", gates: letters("A"), checkpoint: "Concourse A security" },
      { id: "B", name: "Concourse B", gates: letters("B"), checkpoint: "Concourse B security" },
      { id: "C", name: "Concourse C", gates: letters("C"), terminals: ["Concourse C"], checkpoint: "Concourse C security" },
      { id: "D", name: "Concourse D", gates: letters("D"), terminals: ["Concourse D"], checkpoint: "D/E security" },
      { id: "E", name: "Concourse E", aliases: ["International Terminal"], gates: letters("E"), checkpoint: "D/E security" },
    ],
    links: [
      { a: "A", b: "B", mode: "walk", minutes: 6, via: "the A/B connector" },
      { a: "B", b: "C", mode: "walk", minutes: 4 },
      { a: "D", b: "E", mode: "walk", minutes: 5, via: "the D/E connector" },
    ],
    landside: { how: "Walk through the main terminal to the other security checkpoint", minutes: 6, indoors: true },
    note: "Concourses A, B and C are connected after security, and so are D and E, but between C and D you have to go out and clear security again.",
  },
  CVG: {
    zones: [
      { id: "M", name: "Main Terminal", checkpoint: "Main Terminal security", checkInOnly: true },
      { id: "A", name: "Concourse A", gates: letters("A"), terminals: ["Concourse A"] },
      { id: "B", name: "Concourse B", gates: letters("B"), terminals: ["Concourse B"] },
    ],
    links: chain(["M", "A", "B"], "train", 2, "underground train"),
    landside: { how: "Everything at CVG is connected after security", minutes: 0 },
    note: "A train and a walkway run underground from security to Concourse A and on to Concourse B, about 6 minutes on foot all the way.",
  },
  DCA: {
    zones: [
      { id: "1", name: "Terminal 1", aliases: ["Terminal A", "Concourse A"], gates: letters("A"), checkpoint: "Terminal 1 security" },
      { id: "B", name: "Concourse B", gates: letters("B"), terminals: ["Terminal 2, Concourse B"] },
      { id: "C", name: "Concourse C", aliases: ["Terminal 2, Concourse C"], gates: letters("C") },
      { id: "NH", name: "National Hall", aliases: ["Terminal 2, National Hall"], terminals: ["Terminal 2"], checkpoint: "Terminal 2 security (North or South)" },
      { id: "D", name: "Concourse D", aliases: ["Terminal 2, Concourse D"], gates: letters("D") },
      { id: "E", name: "Concourse E", aliases: ["Terminal 2, Concourse E"], gates: letters("E") },
    ],
    links: [
      { a: "NH", b: "B", mode: "walk", minutes: 5 },
      { a: "NH", b: "C", mode: "walk", minutes: 2 },
      { a: "NH", b: "D", mode: "walk", minutes: 2 },
      { a: "NH", b: "E", mode: "walk", minutes: 5 },
    ],
    landside: { how: "Covered walkway or free shuttle bus between Terminals 1 and 2", minutes: 10 },
    note: "Concourses B, C, D and E are connected after security, but Terminal 1 (gates A1–A9) isn't.",
  },
  DTW: {
    zones: [
      { id: "A", name: "Concourse A", aliases: ["McNamara Terminal"], gates: letters("A"), terminals: ["McNamara Terminal, Concourse A"], checkpoint: "McNamara Terminal security" },
      { id: "B", name: "Concourse B", aliases: ["McNamara Terminal", "McNamara Terminal, Concourse B"], gates: letters("B") },
      { id: "C", name: "Concourse C", aliases: ["McNamara Terminal", "McNamara Terminal, Concourse C"], gates: letters("C"), terminals: ["McNamara Terminal, Concourse C"] },
      { id: "D", name: "Evans Terminal", aliases: ["North Terminal", "Concourse D", "Warren Cleage Evans Terminal"], gates: letters("D"), terminals: ["Concourse D", "Evans Terminal"], checkpoint: "Evans Terminal security" },
    ],
    links: [
      { a: "A", b: "B", mode: "walk", minutes: 5, via: "the light tunnel" },
      { a: "A", b: "C", mode: "walk", minutes: 5, via: "the light tunnel" },
      { a: "B", b: "C", mode: "walk", minutes: 3 },
    ],
    landside: { how: "Free shuttle bus between the McNamara and Evans terminals", minutes: 15 },
    note: "ExpressTram runs the length of Concourse A, with stops for gates A1–A28, A29–A55 (and the tunnel to B and C) and A56–A78.",
  },
  EWR: {
    zones: [
      { id: "A", name: "Terminal A", gates: letters("A"), terminals: ["Terminal A"], checkpoint: "Terminal A security" },
      { id: "B1", name: "Terminal B, gates B40–B49", aliases: ["Terminal B, Concourse B1"], gates: [{ prefix: "B", from: 40, to: 49 }], checkpoint: "Terminal B security for gates B40–B49" },
      { id: "B2", name: "Terminal B, gates B51–B57", aliases: ["Terminal B, Concourse B2"], gates: [{ prefix: "B", from: 50, to: 59 }], checkpoint: "Terminal B security for gates B51–B57" },
      { id: "B3", name: "Terminal B, gates B60–B68", aliases: ["Terminal B, Concourse B3"], gates: [{ prefix: "B", from: 60, to: 69 }], checkpoint: "Terminal B security for gates B60–B68" },
      { id: "C1", name: "Terminal C, Concourse C1", gates: [{ prefix: "C", from: 70, to: 99 }], terminals: ["Terminal C"], checkpoint: "Terminal C security" },
      { id: "C2", name: "Terminal C, Concourse C2", aliases: ["Terminal C"], gates: [{ prefix: "C", from: 101, to: 115 }] },
      { id: "C3", name: "Terminal C, Concourse C3", aliases: ["Terminal C"], gates: [{ prefix: "C", from: 120, to: 139 }] },
    ],
    links: [
      {
        a: "A",
        b: "C1",
        mode: "bus",
        minutes: 15,
        via: "United shuttle bus",
        connectingOnly: true,
        caution: "For United customers with a connecting flight, about 4 a.m.–11 p.m. It runs between gate A28 and gate C71; have your boarding pass ready.",
        stopsAtGate: { A: "A28", C1: "C71" },
      },
      { a: "C1", b: "C2", mode: "walk", minutes: 4 },
      { a: "C2", b: "C3", mode: "walk", minutes: 4 },
    ],
    landside: { how: "AirTrain Newark between terminals (free), plus a short bus ride or walk at Terminal A", minutes: 15 },
    note: "After security only United's shuttle bus connects Terminals A and C, and Terminal B isn't connected to either.",
  },
  HNL: {
    zones: [
      { id: "A", name: "Terminal 1, A gates", aliases: ["Concourse A", "Mauka Concourse", "Interisland Terminal"], gates: letters("A"), terminals: ["Terminal 1"], checkpoint: "Terminal 1 security" },
      { id: "B", name: "Terminal 1, B gates", aliases: ["Terminal 1", "Concourse B"], gates: letters("B"), checkpoint: "Terminal 1 security" },
      { id: "C", name: "Terminal 2, C gates", aliases: ["Terminal 2", "Concourse C", "Ewa Concourse"], gates: letters("C"), checkpoint: "Terminal 2 security" },
      { id: "E", name: "Terminal 2, D–F gates", aliases: ["Terminal 2", "Concourse D", "Concourse E", "Concourse F", "Central Concourse"], gates: letters("D", "E", "F"), terminals: ["Terminal 2"], checkpoint: "Terminal 2 security" },
      { id: "G", name: "Terminal 2, G gates", aliases: ["Terminal 2", "Concourse G", "Diamond Head Concourse"], gates: letters("G"), checkpoint: "Terminal 2 security" },
    ],
    links: [
      { a: "A", b: "B", mode: "walk", minutes: 2 },
      {
        a: "B",
        b: "C",
        mode: "walk",
        minutes: 3,
        via: "the walkway between Terminals 1 and 2",
        caution: "If you're flying to the mainland, your bags may go through an agricultural inspection on the way from Terminal 1 to Terminal 2.",
      },
      { a: "C", b: "E", mode: "walk", minutes: 5 },
      { a: "E", b: "G", mode: "walk", minutes: 5 },
    ],
    landside: { how: "Everything at HNL is connected after security", minutes: 0 },
    note: "If you'd rather not walk, free Wiki Wiki buses, trams and carts run from the third level of Terminal 1 to the C and G gates.",
  },
  MCO: {
    zones: [
      { id: "W", name: "Main Terminal, gates 1–59", aliases: ["Terminal A", "Terminal B", "West Hall"], alsoInBuildings: ["Terminal A", "Terminal B"], checkpoint: "security for gates 1–59", checkInOnly: true },
      { id: "1", name: "Airside 1", aliases: ["Terminal A", "Terminal B"], gates: numbers([1, 29]), terminals: ["Terminal A/B, Airside 1"] },
      { id: "3", name: "Airside 3", aliases: ["Terminal A", "Terminal B"], gates: numbers([30, 59]), terminals: ["Terminal A/B, Airside 3"] },
      { id: "E", name: "Main Terminal, gates 70–129", aliases: ["Terminal A", "Terminal B", "East Hall"], alsoInBuildings: ["Terminal A", "Terminal B"], checkpoint: "security for gates 70–129", checkInOnly: true },
      { id: "2", name: "Airside 2", aliases: ["Terminal A", "Terminal B"], gates: numbers([100, 129]) },
      { id: "4", name: "Airside 4", aliases: ["Terminal A", "Terminal B"], gates: numbers([70, 99]), terminals: ["Terminal A/B, Airside 4"] },
      { id: "C", name: "Terminal C", aliases: ["South Terminal"], gates: [{ prefix: "", from: 230, to: 254 }, { prefix: "C", from: 230, to: 254 }], terminals: ["Terminal C"], checkpoint: "Terminal C security" },
    ],
    links: [
      { a: "W", b: "1", mode: "train", minutes: 3, via: "Gate Link train" },
      { a: "W", b: "3", mode: "train", minutes: 3, via: "Gate Link train" },
      { a: "E", b: "2", mode: "train", minutes: 3, via: "Gate Link train", caution: MCO_NEW_TRAINS },
      { a: "E", b: "4", mode: "train", minutes: 3, via: "Gate Link train", caution: MCO_NEW_TRAINS },
      {
        a: "1",
        b: "3",
        mode: "train",
        minutes: 5,
        via: "Gate Link trains",
        caution: "Change trains in the main terminal without leaving security. While international flights are arriving this can be closed, and you'd have to go out and clear security again.",
      },
      {
        a: "2",
        b: "4",
        mode: "train",
        minutes: 5,
        via: "Gate Link trains",
        caution: `Change trains in the main terminal without leaving security. ${MCO_NEW_TRAINS} While international flights are arriving this can be closed, and you'd have to go out and clear security again.`,
      },
    ],
    landside: { how: "Walk across the main terminal to the other security checkpoint", minutes: 5, exceptFor: [{ zone: "C", how: "Terminal Link train", minutes: 10 }] },
    ownTerminalOnly: "security",
    note: "Gates 1–59, gates 70–129 and Terminal C are three separate security areas, and you can only go through security for the gates you're leaving from.",
  },
  MSP: {
    zones: [
      { id: "A", name: "Concourse A", aliases: ["Terminal 1, Concourse A"], gates: letters("A") },
      { id: "B", name: "Concourse B", aliases: ["Terminal 1, Concourse B"], gates: letters("B") },
      { id: "C", name: "Concourse C", gates: letters("C"), terminals: ["Terminal 1, Concourse C"] },
      { id: "D", name: "Concourse D", aliases: ["Terminal 1, Concourse D"], gates: letters("D") },
      { id: "Mall", name: "Airport Mall", aliases: ["Lindbergh Terminal"], terminals: ["Terminal 1"], checkpoint: "Terminal 1 security (North or South)" },
      { id: "E", name: "Concourse E", aliases: ["Terminal 1, Concourse E"], gates: letters("E") },
      { id: "F", name: "Concourse F", gates: letters("F"), terminals: ["Terminal 1, Concourse F"] },
      { id: "G", name: "Concourse G", gates: letters("G"), terminals: ["Terminal 1, Concourse G"] },
      { id: "H", name: "Terminal 2", aliases: ["Humphrey Terminal", "Concourse H"], gates: letters("H"), checkpoint: "Terminal 2 security" },
    ],
    links: [
      { a: "A", b: "B", mode: "walk", minutes: 3, via: "the underground walkway" },
      { a: "A", b: "C", mode: "walk", minutes: 8 },
      { a: "B", b: "C", mode: "walk", minutes: 7, via: "the underground walkway" },
      { a: "Mall", b: "C", mode: "walk", minutes: 7 },
      { a: "Mall", b: "D", mode: "walk", minutes: 2 },
      { a: "Mall", b: "E", mode: "walk", minutes: 2 },
      { a: "Mall", b: "F", mode: "walk", minutes: 3 },
      { a: "Mall", b: "G", mode: "walk", minutes: 5 },
      { a: "C", b: "G", mode: "walk", minutes: 6, via: "the C–G skyway" },
    ],
    landside: { how: "Free light rail (METRO Blue Line) between Terminals 1 and 2", minutes: 15 },
    note: "All of Terminal 1 is connected after security, but Terminal 2 is a separate building with its own security.",
  },
  PDX: {
    zones: [
      { id: "B", name: "Concourse B", aliases: ["Main Terminal", "B gates"], gates: letters("B"), checkpoint: "B/C security" },
      { id: "C", name: "Concourse C", aliases: ["C gates", "South Hall"], gates: letters("C"), terminals: ["Main Terminal"], checkpoint: "B/C security" },
      { id: "D", name: "Concourse D", aliases: ["Main Terminal", "D gates"], gates: letters("D"), terminals: ["Concourse D"], checkpoint: "D/E security" },
      { id: "E", name: "Concourse E", aliases: ["Main Terminal", "E gates"], gates: letters("E"), terminals: ["Concourse E"], checkpoint: "D/E security" },
    ],
    links: [
      { a: "B", b: "C", mode: "walk", minutes: 2 },
      { a: "C", b: "D", mode: "walk", minutes: 6, via: "the concourse connector" },
      { a: "D", b: "E", mode: "walk", minutes: 3 },
    ],
    landside: { how: "Everything at PDX is connected after security", minutes: 0 },
    note: "You can reach every gate from either checkpoint, but the one for your concourse is quicker.",
  },
  SAN: {
    zones: [
      { id: "1", name: "Terminal 1", aliases: ["T1", "New Terminal 1"], gates: numbers([101, 122]), checkpoint: "Terminal 1 security" },
      { id: "2E", name: "Terminal 2 East", aliases: ["T2 East", "Terminal 2E"], gates: numbers([20, 32]), terminals: ["Terminal 2"], checkpoint: "Terminal 2 East security" },
      { id: "2W", name: "Terminal 2 West", aliases: ["Terminal 2", "T2 West", "Terminal 2W"], gates: numbers([33, 51]), terminals: ["Terminal 2 West"], checkpoint: "Terminal 2 West security" },
    ],
    links: [
      { a: "2E", b: "2W", mode: "walk", minutes: 4, via: "the corridor between gates 23 and 33" },
    ],
    landside: { how: "Free Inter-Terminal Shuttle between Terminals 1 and 2", minutes: 10 },
    note: "The sidewalk between Terminals 1 and 2 is closed for construction, so take the free shuttle.",
  },
  SJC: {
    zones: [
      { id: "A", name: "Terminal A", aliases: ["A gates"], gates: [{ prefix: "", from: 1, to: 16 }, { prefix: "A", from: 1, to: 16 }], terminals: ["Terminal A"], checkpoint: "Terminal A security" },
      { id: "B", name: "Terminal B", aliases: ["B gates"], gates: [{ prefix: "", from: 17, to: 36 }, { prefix: "B", from: 17, to: 36 }], checkpoint: "Terminal B security" },
    ],
    links: [
      { a: "A", b: "B", mode: "walk", minutes: 3, via: "the walkway between gates 16 and 17" },
    ],
    landside: { how: "Everything at SJC is connected after security", minutes: 0 },
    note: "You can use either checkpoint: Terminals A and B are connected after security.",
  },
  SLC: {
    zones: [
      { id: "A", name: "Concourse A", aliases: ["A gates"], gates: letters("A"), terminals: ["Concourse A"], checkpoint: "Main terminal security" },
      { id: "B", name: "Concourse B", aliases: ["B gates"], gates: letters("B"), terminals: ["Concourse B"] },
    ],
    links: [
      { a: "A", b: "B", mode: "walk", minutes: 5, via: "the River Tunnel" },
    ],
    landside: { how: "Everything at SLC is connected after security", minutes: 0 },
    note: "Two tunnels link the concourses: the River Tunnel in the middle, with moving walkways, and an older one between gates A13 and A15.",
  },
  SMF: {
    zones: [
      { id: "A", name: "Terminal A", aliases: ["Concourse A", "A gates"], gates: letters("A"), terminals: ["Terminal A"], checkpoint: "Terminal A security" },
      { id: "B", name: "Terminal B", aliases: ["Concourse B", "B gates"], gates: letters("B"), terminals: ["Terminal B"], checkpoint: "Terminal B security" },
    ],
    links: [],
    landside: { how: "Walk through the parking garage between Terminals A and B, or take the free shuttle", minutes: 10 },
    note: "In Terminal B, security is in Concourse B, a short people mover ride from the main building.",
  },

  YYZ: {
    zones: [
      { id: "3A", name: "Terminal 3, A gates", aliases: ["Terminal 3", "Terminal 3 U.S. departures", "Terminal 3 transborder", "Pier A"], gates: letters("A"), checkpoint: "Terminal 3 security and U.S. customs (A gates)" },
      { id: "3BC", name: "Terminal 3, B and C gates", aliases: ["Terminal 3 domestic", "Terminal 3 international", "Pier B", "Pier C"], gates: letters("B", "C"), minutesBetweenPiers: 8, terminals: ["Terminal 3"], checkpoint: "Terminal 3 security for B and C gates" },
      { id: "1D", name: "Terminal 1, D gates", aliases: ["Terminal 1 domestic", "Pier D", "Concourse D"], gates: letters("D"), terminals: ["Terminal 1"], checkpoint: "Terminal 1 security for D gates" },
      { id: "1E", name: "Terminal 1, E gates", aliases: ["Terminal 1", "Terminal 1 international", "Pier E", "Concourse E"], gates: letters("E"), terminals: ["Terminal 1, E gates"], checkpoint: "Terminal 1 security for E gates" },
      { id: "1F", name: "Terminal 1, F gates", aliases: ["Terminal 1", "Terminal 1 U.S. departures", "Terminal 1 transborder", "Pier F", "Concourse F"], gates: letters("F"), checkpoint: "Terminal 1 security and U.S. customs (F gates)" },
    ],
    links: [
      {
        a: "1D",
        b: "1E",
        mode: "walk",
        minutes: 10,
        via: "the connector near gate D20",
        caution: "Only with a boarding pass for an international flight (not to the U.S.): it's checked on the way to the E gates.",
      },
    ],
    landside: { how: "Walk inside the terminal, or take the free Terminal Link train between Terminals 1 and 3", minutes: 10 },
    ownTerminalOnly: "lounges",
    note: "Plaza Premium lounges here only take passengers flying from the same terminal, usually on the same kind of flight (domestic, international or U.S.), and the U.S. gates (F in Terminal 1, A in Terminal 3) aren't connected to the others after security. The Infield Concourse, a one-way bus ride after security, isn't on this map.",
  },
  CUN: {
    zones: [
      { id: "2", name: "Terminal 2", gates: letters("A", "B"), terminals: ["Terminal 2"], checkpoint: "Terminal 2 security" },
      { id: "3", name: "Terminal 3", gates: letters("C"), terminals: ["Terminal 3"], checkpoint: "Terminal 3 security" },
      { id: "4", name: "Terminal 4", gates: letters("G"), terminals: ["Terminal 4"], checkpoint: "Terminal 4 security" },
    ],
    links: [],
    landside: { how: "Free shuttle bus between terminals", minutes: 25 },
    ownTerminalOnly: "lounges",
    note: "Cancún's terminals aren't connected after security: use a lounge in the terminal you fly from.",
  },
  MEX: {
    zones: [
      { id: "1D", name: "Terminal 1, gates 1–18 (domestic)", aliases: ["Terminal 1", "Terminal 1 domestic"], gates: numbers([1, 18]), checkpoint: "Terminal 1 domestic security" },
      { id: "1N", name: "Terminal 1, gates 19–36 (international)", aliases: ["Terminal 1 international", "Waiting area H"], gates: numbers([19, 36]), terminals: ["Terminal 1"], checkpoint: "Terminal 1 international security (checkpoints G and J)" },
      { id: "2", name: "Terminal 2", gates: numbers([52, 81]), terminals: ["Terminal 2"], checkpoint: "Terminal 2 security" },
    ],
    links: [],
    landside: { how: "Aerotrén (free with a boarding pass, 5am–11pm) or a bus between Terminals 1 and 2; walk within Terminal 1", minutes: 15 },
    ownTerminalOnly: "security",
    note: "Terminals 1 and 2 aren't connected after security and you can only clear security in the one you fly from; Terminal 1 also has separate security for domestic and international flights.",
  },
  MTY: {
    zones: [
      { id: "A", name: "Terminal A", gates: numbers([1, 14]), terminals: ["Terminal A"], checkpoint: "Terminal A security" },
      { id: "C", name: "Terminal C", gates: numbers([21, 33]), terminals: ["Terminal C"], checkpoint: "Terminal C security" },
      { id: "B", name: "Terminal B", gates: letters("B", "R"), terminals: ["Terminal B"], checkpoint: "Terminal B security" },
    ],
    links: [],
    landside: { how: "Free shuttle bus between terminals (about every 10 minutes, 5am–midnight)", minutes: 15 },
    note: "Monterrey's terminals aren't connected after security. Sources disagree on whether Terminal B's Centurion Lounge is before or after it, so ask before you go through.",
  },
  EZE: {
    zones: [
      { id: "I", name: "International departures (gates 1–23)", aliases: ["Terminal A", "Terminal B", "New Departures Terminal"], gates: numbers([1, 23]), terminals: ["Terminal B", "Preembarque A", "Preembarque B", "Preembarque C"], checkpoint: "New Departures Terminal security and passport control" },
      { id: "C", name: "Domestic departures (Terminal C)", aliases: ["Cabotaje"], gates: numbers([24, 31]), terminals: ["Terminal C"], checkpoint: "Terminal C domestic security" },
    ],
    links: [],
    landside: { how: "Covered walk between the New Departures Terminal and Terminal C", minutes: 7 },
    ownTerminalOnly: "lounges",
    note: "The lounges in Terminal B are past passport control, so they're only for international flights; domestic flights leave from Terminal C, which has its own security.",
  },

  AMS: {
    zones: [
      { id: "B", name: "Pier B", aliases: ["B gates"], gates: letters("B"), flights: "schengen" },
      { id: "C", name: "Pier C", aliases: ["C gates"], gates: letters("C"), flights: "schengen" },
      { id: "L1", name: "Lounge 1 (Schengen)", aliases: ["Departures 1", "Departure Hall 1"], terminals: ["Main terminal (Schengen)"], checkpoint: "Departures 1 security", flights: "schengen" },
      { id: "DS", name: "Pier D (Schengen)", aliases: ["Schengen D gates"], gates: [{ prefix: "D", from: 59, to: 87 }], flights: "schengen" },
      { id: "D", name: "Pier D (non-Schengen)", aliases: ["Non-Schengen D gates"], gates: [{ prefix: "D", from: 1, to: 57 }], flights: "non-schengen" },
      { id: "L2", name: "Lounge 2 (non-Schengen)", aliases: ["Departures 2", "Departure Hall 2"], terminals: ["Main terminal (non-Schengen)"], checkpoint: "Departures 2 security and passport control", flights: "non-schengen" },
      { id: "E", name: "Pier E", aliases: ["E gates"], gates: letters("E"), flights: "non-schengen" },
      { id: "L3", name: "Lounge 3 (non-Schengen)", aliases: ["Departures 3", "Departure Hall 3", "Holland Boulevard"], terminals: ["Main terminal"], checkpoint: "Departures 3 security and passport control", flights: "non-schengen" },
      { id: "F", name: "Pier F", aliases: ["F gates"], gates: letters("F"), flights: "non-schengen" },
      { id: "G", name: "Pier G", aliases: ["G gates"], gates: letters("G"), flights: "non-schengen" },
      { id: "H", name: "Pier H", aliases: ["H gates"], gates: letters("H"), flights: "non-schengen" },
      { id: "M", name: "Pier M", aliases: ["M gates", "Lounge 4"], gates: letters("M"), checkpoint: "Departures 3 security filter 4 (M gates)" },
    ],
    links: [
      { a: "B", b: "C", mode: "walk", minutes: 5, via: "the BC Link" },
      { a: "C", b: "L1", mode: "walk", minutes: 3 },
      { a: "L1", b: "DS", mode: "walk", minutes: 3 },
      {
        a: "L1",
        b: "L2",
        mode: "walk",
        minutes: 3,
        caution: "Passport control is between Lounge 1 (Schengen) and Lounge 2 (non-Schengen): carry your passport and allow time for the line.",
      },
      { a: "L2", b: "D", mode: "walk", minutes: 3 },
      { a: "L2", b: "E", mode: "walk", minutes: 2 },
      { a: "L2", b: "L3", mode: "walk", minutes: 5, via: "Holland Boulevard" },
      { a: "L3", b: "F", mode: "walk", minutes: 2 },
      { a: "L3", b: "G", mode: "walk", minutes: 4 },
      { a: "L3", b: "H", mode: "walk", minutes: 6 },
    ],
    landside: { how: "Walk between the departure halls, all in one building", minutes: 7 },
    ownTerminalOnly: "lounges",
    note: "On Schiphol's signs, Lounges 1, 2 and 3 are the big halls after security: Aspire Lounge 26 only takes flights within the Schengen area, Aspire Lounge 41 only flights leaving it, the Centurion Lounge is past passport control, and no lounge here can be reached from the M gates.",
  },
  ARN: {
    zones: [
      { id: "2", name: "Terminal 2", aliases: ["Terminal 3"], gates: numbers([51, 87]), terminals: ["Terminal 2"], checkpoint: "Terminal 2 security" },
      { id: "C", name: "Terminal 5, C gates", aliases: ["Pier C"], gates: letters("C"), terminals: ["Terminal 4"] },
      { id: "D", name: "Terminal 5, D gates", aliases: ["Pier D"], gates: letters("D") },
      { id: "E", name: "Terminal 5, E gates", aliases: ["Pier E"], gates: letters("E"), flights: "schengen" },
      { id: "5", name: "Terminal 5 Marketplace", aliases: ["Marketplace"], terminals: ["Terminal 5"], checkpoint: "Terminal 5 security (5F)" },
      { id: "F", name: "Terminal 5, gates F26–F57", aliases: ["Pier F", "Terminal 5, F gates"], gates: [{ prefix: "F", from: 1, to: 57 }], flights: "schengen" },
      { id: "FN", name: "Terminal 5, gates F58–F69", aliases: ["Pier F", "Terminal 5, F gates", "Non-Schengen F gates"], gates: [{ prefix: "F", from: 58, to: 69 }], terminals: ["Terminal 5, F gates"], flights: "non-schengen" },
    ],
    links: [
      { a: "C", b: "D", mode: "walk", minutes: 7, via: "the connecting walkway" },
      {
        a: "D",
        b: "E",
        mode: "walk",
        minutes: 3,
        caution: "Travelers report that gates D17–D20 are past passport control.",
      },
      { a: "E", b: "5", mode: "walk", minutes: 2 },
      {
        a: "5",
        b: "F",
        mode: "walk",
        minutes: 3,
      },
      {
        a: "F",
        b: "FN",
        mode: "walk",
        minutes: 3,
        caution: "Passport control is on the way: travelers report that it's before gates F58–F69.",
      },
      {
        a: "2",
        b: "F",
        mode: "bus",
        minutes: 20,
        via: "transfer bus between gate 61C and gate F5",
        caution: ARN_TRANSFER_BUS_RULES,
        stopsAtGate: { "2": "61C", F: "F5" },
      },
      {
        a: "2",
        b: "C",
        mode: "bus",
        minutes: 20,
        via: "transfer bus between gate 61C and transfer gate T11",
        caution: ARN_TRANSFER_BUS_RULES,
        stopsAtGate: { "2": "61C" },
      },
    ],
    landside: { how: "Walk through SkyCity, or ride the Arlanda Express one stop (free between terminals)", minutes: 12 },
    ownTerminalOnly: "security",
    note: "Terminal 4 is now the C gates of Terminal 5, and Terminal 3 is now part of Terminal 2.",
  },
  CDG: {
    zones: [
      { id: "1", name: "Terminal 1, gates 10–38", aliases: ["Terminal 1 non-Schengen"], gates: numbers([10, 38]), terminals: ["Terminal 1", "Satellite T", "Satellite U", "Satellite V"], checkpoint: "Terminal 1 passport control and security for gates 10–38" },
      { id: "1S", name: "Terminal 1, gates 40–78", aliases: ["Terminal 1", "Terminal 1 Schengen"], gates: numbers([40, 78]), terminals: ["Satellite W", "Satellite X", "Satellite Y", "Satellite Z"], checkpoint: "Terminal 1 security for gates 40–78" },
      { id: "3", name: "Terminal 3", gates: numbers([1, 12]), checkpoint: "Terminal 3 security" },
      { id: "2A", name: "Terminal 2A", aliases: ["Terminal 2"], gates: letters("A"), terminals: ["Terminal 2A"], checkpoint: "Terminal 2A/2C security" },
      { id: "2C", name: "Terminal 2C", aliases: ["Terminal 2"], gates: letters("C"), checkpoint: "Terminal 2A/2C security" },
      { id: "2B", name: "Terminal 2B", aliases: ["Terminal 2"], gates: letters("B"), checkpoint: "Terminal 2B/2D security" },
      { id: "2D", name: "Terminal 2D", aliases: ["Terminal 2"], gates: letters("D"), checkpoint: "Terminal 2B/2D security" },
      { id: "2F", name: "Terminal 2F", aliases: ["Terminal 2"], gates: letters("F"), checkpoint: "Terminal 2F security" },
      { id: "2EK", name: "Terminal 2E, K gates", aliases: ["Terminal 2", "Terminal 2E", "Hall K"], gates: letters("K"), checkpoint: "Terminal 2E passport control and security for the K gates" },
      { id: "2EL", name: "Terminal 2E, L gates", aliases: ["Terminal 2", "Terminal 2E", "Hall L"], gates: letters("L"), terminals: ["Terminal 2E, L gates"], checkpoint: "Terminal 2E passport control and security for the L gates" },
      { id: "2EM", name: "Terminal 2E, M gates", aliases: ["Terminal 2", "Terminal 2E", "Hall M"], gates: letters("M"), checkpoint: "Terminal 2E passport control and security for the M gates" },
      { id: "2G", name: "Terminal 2G", aliases: ["Terminal 2"], gates: letters("G"), checkpoint: "Terminal 2G security" },
    ],
    links: [
      { a: "2A", b: "2C", mode: "walk", minutes: 5 },
      { a: "2B", b: "2D", mode: "walk", minutes: 5 },
      { a: "2EK", b: "2EL", mode: "train", minutes: 6, via: "LISA shuttle train", caution: LISA_BACK },
      { a: "2EL", b: "2EM", mode: "train", minutes: 6, via: "LISA shuttle train", caution: LISA_BACK },
    ],
    landside: { how: "CDGVAL train between Terminals 1, 2 and 3 (free); walk or take a shuttle bus within Terminal 2", minutes: 20 },
    ownTerminalOnly: "security",
    note: "You can only clear security in the terminal you fly from, and on March 16, 2027 every terminal except Terminal 1 gets a new number and gates get new letters. Terminal 2G, a separate building, isn't on this map.",
  },
  DXB: {
    zones: [
      { id: "F", name: "Terminal 2 (F gates)", gates: letters("F"), terminals: ["Terminal 2"], checkpoint: "Terminal 2 security" },
      { id: "D", name: "Terminal 1, Concourse D", aliases: ["D gates"], gates: letters("D"), terminals: ["Terminal 1"], checkpoint: "Terminal 1 passport control and security (then a train to the D gates)" },
      { id: "C", name: "Terminal 3, Concourse C", aliases: ["C gates"], gates: letters("C"), terminals: ["Terminal 3, Concourse C"] },
      { id: "B", name: "Terminal 3, Concourse B", aliases: ["Terminal 3", "B gates"], gates: letters("B"), terminals: ["Terminal 3, Concourse B"], checkpoint: "Terminal 3 passport control and security" },
      { id: "A", name: "Terminal 3, Concourse A", aliases: ["A gates"], gates: letters("A"), terminals: ["Terminal 3, Concourse A"] },
    ],
    links: [
      { a: "B", b: "C", mode: "walk", minutes: 13 },
      { a: "A", b: "B", mode: "train", minutes: 5, via: "airport train" },
    ],
    landside: { how: "Dubai Metro or free shuttle bus between Terminals 1 and 3; shuttle bus to Terminal 2", minutes: 20 },
    ownTerminalOnly: "lounges",
    note: "Dubai's terminals aren't connected after security, so use a lounge in yours: the D gates are Terminal 1, the F gates Terminal 2, and the A, B and C gates Terminal 3.",
  },
  FRA: {
    zones: [
      { id: "A", name: "Terminal 1, Concourse A", aliases: ["Pier A"], gates: letters("A"), checkpoint: "Terminal 1 security in Hall A", flights: "schengen" },
      { id: "Z", name: "Terminal 1, Concourse Z", aliases: ["Pier Z"], gates: letters("Z"), checkpoint: "Terminal 1 passport control and security in Hall A", flights: "non-schengen" },
      { id: "B", name: "Terminal 1, Concourse B (Schengen)", aliases: ["Pier B"], gates: [{ prefix: "B", from: 1, to: 19 }], terminals: ["Terminal 1, Hall B"], checkpoint: "Terminal 1 security in Hall B", flights: "schengen" },
      { id: "BN", name: "Terminal 1, Concourse B (non-Schengen)", aliases: ["Pier B"], gates: [{ prefix: "B", from: 20, to: 63 }], terminals: ["Terminal 1, Concourse B"], checkpoint: "Terminal 1 passport control and security in Hall B", flights: "non-schengen" },
      { id: "C", name: "Terminal 1, Concourse C", aliases: ["Pier C"], gates: letters("C"), checkpoint: "Terminal 1 security in Hall C" },
      { id: "H", name: "Terminal 3, Concourse H", aliases: ["Terminal 3", "Pier H"], gates: letters("H"), terminals: ["Terminal 3, Concourse H"], checkpoint: "Terminal 3 security", flights: "schengen" },
      { id: "J", name: "Terminal 3, Concourse J", aliases: ["Pier J", "Non-Schengen Marketplace"], gates: letters("J"), terminals: ["Terminal 3"], checkpoint: "Terminal 3 security and passport control", flights: "non-schengen" },
    ],
    links: [
      {
        a: "A",
        b: "B",
        mode: "walk",
        minutes: 7,
        via: "the tunnel between gates A15 and B19",
      },
      {
        a: "A",
        b: "Z",
        mode: "walk",
        minutes: 4,
        caution: "Passport control is between the A gates (Schengen) and the Z gates (non-Schengen), one level up.",
      },
      {
        a: "B",
        b: "BN",
        mode: "walk",
        minutes: 4,
        caution: "Passport control is between gates B1–B19 (Schengen) and gates B20–B63 (non-Schengen).",
      },
      {
        a: "H",
        b: "J",
        mode: "walk",
        minutes: 7,
        caution: "Passport control is between the H gates (Schengen) and the J gates (non-Schengen).",
      },
    ],
    landside: { how: "SkyLine train between Terminals 1 and 3 (free), or walk between the halls of Terminal 1", minutes: 12 },
    ownTerminalOnly: "lounges",
    note: "Terminals 1 and 3 aren't connected after security. The Maple Leaf Lounge in Terminal 1 and the Priority and SkyTeam lounges in Terminal 3 are past passport control, for flights that leave the Schengen area.",
  },

  BOM: {
    zones: [
      { id: "1", name: "Terminal 1", aliases: ["Terminal 1B", "Terminal 1C"], gates: numbers([1, 30]), checkpoint: "Terminal 1 security" },
      { id: "2D", name: "Terminal 2 domestic departures", aliases: ["Terminal 2 Level 3"], gates: numbers([40, 90]), terminals: ["Terminal 2"], checkpoint: "Terminal 2 domestic security" },
      { id: "2I", name: "Terminal 2 international departures", aliases: ["Terminal 2", "Terminal 2 Level 4"], gates: numbers([40, 90]), checkpoint: "Terminal 2 international security" },
    ],
    links: [],
    landside: { how: "Free 24-hour coach between Terminals 1 and 2, every 10 to 30 minutes (inside Terminal 2, domestic flights leave from Level 3 and international from Level 4)", minutes: 30 },
    ownTerminalOnly: "lounges",
    note: "Terminal 2's domestic and international departures aren't connected after security. The Centurion Lounge, on the domestic side, has been closed since July 1, 2026.",
  },
  DEL: {
    zones: [
      { id: "1", name: "Terminal 1", aliases: ["Terminal 1D", "T1D"], gates: [{ prefix: "", from: 1, to: 33 }, { prefix: "D" }], terminals: ["Terminal 1"], checkpoint: "Terminal 1 security" },
      { id: "2", name: "Terminal 2", gates: [{ prefix: "T", from: 4 }], terminals: ["Terminal 2"], checkpoint: "Terminal 2 security" },
      { id: "3D", name: "Terminal 3 domestic departures", aliases: ["Terminal 3"], gates: numbers([27, 62]), terminals: ["Terminal 3, domestic departures"], checkpoint: "Terminal 3 domestic security" },
      { id: "3I", name: "Terminal 3 international departures", aliases: ["Terminal 3", "International Terminal"], gates: numbers([1, 41]), terminals: ["Terminal 3, international departures"], alsoInBuildings: ["Terminal 3 Domestic"], checkpoint: "Terminal 3 international security" },
    ],
    links: [],
    landside: { how: "Shuttle bus every 20 minutes, free with a connecting ticket (20 to 25 minutes between Terminal 1 and Terminals 2 and 3). Terminals 2 and 3 are next to each other", minutes: 35 },
    ownTerminalOnly: "lounges",
    note: "Delhi's terminals aren't connected after security, and Terminal 3's domestic and international sides aren't either. Some of its gates switched from domestic to international flights in September 2026, so go by your boarding pass.",
  },
  PEK: {
    zones: [
      { id: "2W", name: "West Satellite", aliases: ["Terminal 2 West Satellite", "T2 West Satellite"], gates: [{ prefix: "A", from: 1, to: 16 }], terminals: ["West Satellite"] },
      { id: "2D", name: "Terminal 2 domestic departures", aliases: ["Terminal 2"], gates: numbers([19, 60]), terminals: ["Terminal 2, domestic departures"], checkpoint: "Terminal 2 domestic security" },
      { id: "2I", name: "Terminal 2 international departures", aliases: ["Terminal 2"], gates: numbers([1, 19]), terminals: ["Terminal 2, international departures"], checkpoint: "Terminal 2 international security" },
      { id: "3C", name: "Terminal 3C", aliases: ["Terminal 3", "Terminal 3 domestic departures"], gates: letters("C"), terminals: ["Terminal 3C"], checkpoint: "Terminal 3 domestic security" },
      { id: "3D", name: "Terminal 3D", aliases: ["Terminal 3"], gates: letters("D"), terminals: ["Terminal 3D"] },
      { id: "3E", name: "Terminal 3E", aliases: ["Terminal 3", "Terminal 3 international departures", "International Terminal"], gates: letters("E"), terminals: ["Terminal 3E"], checkpoint: "Terminal 3E passport control and security" },
    ],
    links: [
      { a: "2D", b: "2W", mode: "walk", minutes: 15, via: "the moving walkways", caution: "The satellite is 600 meters from Terminal 2." },
      {
        a: "3C",
        b: "3D",
        mode: "bus",
        minutes: 15,
        via: "free shuttle bus",
        caution: "Runs every 5 minutes from the elevator beside gate C28, because the train hasn't stopped at Terminal 3D since July 2026. The airport says to allow 30 minutes from security.",
      },
    ],
    landside: {
      how: "Free shuttle bus between Terminals 2 and 3, every 10 minutes from 6am to 11pm",
      minutes: 30,
      exceptFor: [
        { zone: "2D", how: "Free shuttle bus between Terminals 2 and 3, every 10 minutes from 6am to 11pm", minutes: 30 },
        { zone: "2I", how: "Free shuttle bus between Terminals 2 and 3, every 10 minutes from 6am to 11pm", minutes: 30 },
        { zone: "3E", how: "Free train between Terminals 3C and 3E", minutes: 10 },
      ],
    },
    ownTerminalOnly: "lounges",
    note: "Terminals 2 and 3 aren't connected after security, and neither are domestic and international departures. In Terminal 3 everyone checks in at 3C: international passengers then take the train to 3E, where all the E gates are. Terminal 1 closed, and its gates are now Terminal 2's West Satellite.",
  },

  PKX: {
    zones: [
      { id: "D", name: "Main Terminal domestic departures", aliases: ["Main Terminal"], gates: [{ prefix: "A" }, { prefix: "B" }, { prefix: "C" }, { prefix: "D" }], minutesBetweenPiers: 13, terminals: ["Main Terminal, domestic departures"], checkpoint: "domestic security" },
      { id: "I", name: "Main Terminal international departures", aliases: ["Main Terminal", "International Terminal"], gates: letters("E"), terminals: ["Main Terminal, international departures"], checkpoint: "international security and passport control" },
    ],
    links: [],
    landside: { how: "Walk across the departures hall", minutes: 8, indoors: true },
    ownTerminalOnly: "lounges",
    note: "Everything is in one terminal, about 8 minutes on foot from its center to the end of each concourse. Domestic and international departures aren't connected after security. Gates 36, 37 and 40–43 serve both: B or C on a domestic boarding pass, E on an international one.",
  },

  PVG: {
    zones: [
      { id: "1D", name: "Terminal 1 domestic departures", aliases: ["Terminal 1"], gates: numbers([1, 15], [200, 203], [251, 258]), terminals: ["Terminal 1, domestic departures"], checkpoint: "Terminal 1 domestic security" },
      { id: "1I", name: "Terminal 1 international departures", aliases: ["Terminal 1"], gates: numbers([16, 32], [208, 216]), terminals: ["Terminal 1, international departures"], checkpoint: "Terminal 1 international security" },
      { id: "S1D", name: "Satellite S1 domestic departures", aliases: ["Satellite S1", "S1"], gates: [{ prefix: "H", from: 101, to: 147 }], terminals: ["Satellite S1, domestic departures"] },
      { id: "S1I", name: "Satellite S1 international departures", aliases: ["Satellite S1", "S1"], gates: [{ prefix: "G", from: 101, to: 147 }], terminals: ["Satellite S1, international departures"] },
      { id: "S2D", name: "Satellite S2 domestic departures", aliases: ["Satellite S2", "S2"], gates: [{ prefix: "H", from: 148, to: 190 }], terminals: ["Satellite S2, domestic departures"] },
      { id: "S2I", name: "Satellite S2 international departures", aliases: ["Satellite S2", "S2"], gates: [{ prefix: "G", from: 148, to: 190 }], terminals: ["Satellite S2, international departures"] },
      { id: "2D", name: "Terminal 2 domestic departures", aliases: ["Terminal 2"], gates: letters("C"), terminals: ["Terminal 2, domestic departures"], checkpoint: "Terminal 2 domestic security" },
      { id: "2I", name: "Terminal 2 international departures", aliases: ["Terminal 2"], gates: letters("D"), terminals: ["Terminal 2, international departures"], checkpoint: "Terminal 2 international security" },
    ],
    links: [
      { a: "1D", b: "S1D", mode: "train", minutes: 6, via: "satellite train" },
      { a: "1I", b: "S1I", mode: "train", minutes: 6, via: "satellite train" },
      { a: "2D", b: "S2D", mode: "train", minutes: 6, via: "satellite train" },
      { a: "2I", b: "S2I", mode: "train", minutes: 6, via: "satellite train" },
    ],
    landside: { how: "Walk between Terminals 1 and 2, or take the free 24-hour shuttle bus", minutes: 12 },
    ownTerminalOnly: "lounges",
    note: "Terminal 1 connects only to Satellite S1 after security, and Terminal 2 only to Satellite S2. Domestic and international departures aren't connected after security. A gate's number is the same on both sides and its letter tells you which: C and H are domestic, D and G international.",
  },

  SHA: {
    zones: [
      { id: "1I", name: "Terminal 1 international departures", aliases: ["Terminal 1", "Terminal 1 Building A", "International Terminal"], gates: [{ prefix: "T", from: 1, to: 15 }], terminals: ["Terminal 1, international departures"], checkpoint: "Terminal 1 international security" },
      { id: "1D", name: "Terminal 1 domestic departures", aliases: ["Terminal 1", "Terminal 1 Building B"], gates: [{ prefix: "T", from: 16, to: 27 }], terminals: ["Terminal 1, domestic departures"], checkpoint: "Terminal 1 domestic security" },
      { id: "2", name: "Terminal 2", gates: numbers([21, 75]), terminals: ["Terminal 2"], checkpoint: "Terminal 2 security" },
    ],
    links: [],
    landside: { how: "Metro Line 10, one stop, or the free shuttle bus between Terminals 1 and 2", minutes: 25 },
    ownTerminalOnly: "lounges",
    note: "Terminals 1 and 2 are on opposite sides of the runways, so allow plenty of time to change. All flights from Terminal 2 are domestic. Terminal 1's gates have been renumbered (T01–T27) and aren't on the map yet.",
  },

  HKG: {
    zones: [
      { id: "T2", name: "Terminal 2", gates: [], terminals: ["Terminal 2"], checkpoint: "Terminal 2 security", checkInOnly: true },
      { id: "East", name: "East Hall", aliases: ["Terminal 1", "Terminal 1 East Hall"], gates: numbers([1, 12], [511, 530]), checkpoint: "Terminal 1 security" },
      { id: "Sat", name: "T1 Satellite Concourse", aliases: ["Satellite", "North Satellite Concourse"], gates: numbers([13, 21]) },
      { id: "Central", name: "Central Concourse", aliases: ["Terminal 1"], gates: numbers([23, 36]) },
      { id: "West", name: "West Hall", aliases: ["Northwest Concourse", "Southwest Concourse"], gates: numbers([40, 50], [60, 71]), minutesBetweenPiers: 6, terminals: ["Terminal 1"] },
      { id: "Mid", name: "T1 Midfield Concourse", aliases: ["Midfield", "T1M"], gates: numbers([201, 230]) },
    ],
    links: [
      { a: "T2", b: "East", mode: "train", minutes: 5, via: "Automated People Mover" },
      { a: "East", b: "Central", mode: "walk", minutes: 5 },
      { a: "Central", b: "West", mode: "walk", minutes: 5 },
      {
        a: "East",
        b: "West",
        mode: "train",
        minutes: 5,
        via: "Automated People Mover",
        caution: "Runs 5:30am–12:30am. Departing passengers can only ride toward the West Hall. To come back, walk through the Central Concourse (10 to 20 minutes).",
      },
      { a: "East", b: "Sat", mode: "walk", minutes: 8, via: "the Sky Bridge" },
      { a: "Central", b: "Sat", mode: "walk", minutes: 8, via: "the Sky Bridge" },
      {
        a: "West",
        b: "Mid",
        mode: "train",
        minutes: 6,
        via: "Automated People Mover",
        caution: "Runs 5:30am–12:30am; overnight a shuttle bus leaves from gates 520–524 instead. Trains back from the Midfield Concourse leave from a separate platform and stop only at the West Hall.",
      },
    ],
    landside: { how: "Walk past the Airport Express platforms between the terminals", minutes: 8 },
    note: "All gates are in Terminal 1. If you check in at Terminal 2, you clear security there and ride the Automated People Mover over: first stop East Hall, then the West Hall and the Midfield Concourse. From the East Hall you can ride it to gates 40–71 instead of walking; it doesn't bring you back.",
  },
  HND: {
    zones: [
      { id: "1N", name: "Terminal 1 North Satellite", aliases: ["Satellite", "North Satellite"], gates: numbers([24, 29]) },
      { id: "1", name: "Terminal 1", gates: numbers([1, 23], [30, 40], [84, 91]), terminals: ["Terminal 1"], checkpoint: "Terminal 1 security" },
      { id: "2", name: "Terminal 2 domestic departures", aliases: ["Terminal 2"], gates: numbers([50, 65], [500, 513]), terminals: ["Terminal 2"], checkpoint: "Terminal 2 domestic security" },
      { id: "2I", name: "Terminal 2 international departures", aliases: ["Terminal 2"], gates: numbers([66, 73], [700, 702]), terminals: ["Terminal 2, international departures"], checkpoint: "Terminal 2 international security" },
      { id: "2S", name: "Terminal 2 Satellite", aliases: ["Satellite"], gates: numbers([47, 49]) },
      { id: "3", name: "Terminal 3", aliases: ["International Terminal"], gates: numbers([105, 114], [131, 149]), terminals: ["Terminal 3"], checkpoint: "Terminal 3 security" },
      { id: "3G", name: "Haneda Airport Garden", aliases: ["Airport Garden"], terminals: ["Terminal 3, Haneda Airport Garden"], landsideOf: "3" },
    ],
    links: [
      { a: "1", b: "1N", mode: "walk", minutes: 15 },
      { a: "2", b: "2S", mode: "walk", minutes: 13 },
    ],
    landside: { how: "Free shuttle bus between Terminals 1, 2 and 3 (Terminals 1 and 2 are also joined by an underground walkway)", minutes: 12 },
    ownTerminalOnly: "lounges",
    note: "Haneda's terminals aren't connected after security, and neither are Terminal 2's domestic and international sides. The Centurion Lounge, the Delta Sky Club and the others past passport control in Terminal 3 are only for international flights from there.",
  },
  MEL: {
    zones: [
      { id: "1", name: "Terminal 1", aliases: ["Qantas domestic terminal"], gates: numbers([1, 12], [21, 30]), checkpoint: "Terminal 1 security" },
      { id: "2", name: "Terminal 2", aliases: ["International Terminal"], gates: numbers([2, 12], [14, 16], [18, 18], [20, 20]), terminals: ["Terminal 2 (International)"], checkpoint: "Terminal 2 security" },
      { id: "3", name: "Terminal 3", aliases: ["Virgin Australia terminal"], gates: numbers([1, 10]), terminals: ["Terminal 3 (Domestic)"], checkpoint: "Terminal 4 security" },
      { id: "4", name: "Terminal 4", aliases: ["Jetstar terminal"], gates: numbers([11, 20], [41, 52]), terminals: ["Terminal 4 (Domestic)"], checkpoint: "Terminal 4 security" },
    ],
    links: [
      { a: "3", b: "4", mode: "walk", minutes: 7, via: "the walkway past the Virgin Australia lounge" },
    ],
    landside: { how: "Walk between terminals: all four are under one roof, 10 to 15 minutes from Terminal 1 to Terminal 4", minutes: 10 },
    ownTerminalOnly: "lounges",
    note: "The lounges in Terminal 2 are past passport control, so only passengers on international flights can use them.",
  },
  NRT: {
    zones: [
      { id: "1", name: "Terminal 1", aliases: ["Satellite 4", "Satellite 5"], gates: numbers([11, 59]), terminals: ["Terminal 1"], checkpoint: "Terminal 1 security" },
      { id: "2", name: "Terminal 2", aliases: ["Terminal 2 main building"], gates: numbers([61, 75]), terminals: ["Terminal 2"], checkpoint: "Terminal 2 security" },
      { id: "2S", name: "Terminal 2 Satellite", aliases: ["Satellite"], gates: numbers([80, 99]) },
      { id: "3", name: "Terminal 3", gates: numbers([150, 175]), checkpoint: "Terminal 3 security" },
    ],
    links: [
      { a: "2", b: "2S", mode: "walk", minutes: 5, via: "the connecting corridor" },
    ],
    landside: { how: "Free shuttle bus between the terminals (Terminals 2 and 3 are also about 13 minutes apart on foot)", minutes: 15 },
    ownTerminalOnly: "lounges",
    note: "You can't change terminals after passport control at Narita, so use a lounge in the terminal you fly from; only passengers connecting between international flights can ride the bus between terminals inside security.",
  },
  SIN: {
    zones: [
      { id: "3A", name: "Terminal 3, A gates", gates: [{ prefix: "A", from: 1, to: 21 }], terminals: ["Terminal 3"], checkpoint: "Terminal 3 immigration" },
      { id: "3B", name: "Terminal 3, B gates", aliases: ["Terminal 3"], gates: [{ prefix: "B", from: 1, to: 10 }], terminals: ["Terminal 3, B gates"], checkpoint: "Terminal 3 immigration" },
      { id: "1C", name: "Terminal 1, C gates", gates: [{ prefix: "C", from: 1, to: 26 }], terminals: ["Terminal 1"], checkpoint: "Terminal 1 immigration" },
      { id: "1D", name: "Terminal 1, D gates", aliases: ["Terminal 1"], gates: [{ prefix: "D", from: 30, to: 49 }], terminals: ["Terminal 1, D gates"], checkpoint: "Terminal 1 immigration" },
      { id: "2E", name: "Terminal 2, E gates", gates: [{ prefix: "E", from: 1, to: 28 }], terminals: ["Terminal 2"], checkpoint: "Terminal 2 immigration" },
      { id: "2F", name: "Terminal 2, F gates", aliases: ["Terminal 2"], gates: [{ prefix: "F", from: 30, to: 60 }], terminals: ["Terminal 2, F gates"], checkpoint: "Terminal 2 immigration" },
      { id: "4", name: "Terminal 4", gates: [{ prefix: "G", from: 1, to: 21 }, { prefix: "H", from: 1, to: 8 }], terminals: ["Terminal 4"], checkpoint: "Terminal 4 immigration and security" },
      { id: "J", name: "Jewel", aliases: ["Jewel Changi Airport"], terminals: ["Jewel"], landsideOf: "1D" },
    ],
    links: [
      { a: "3A", b: "3B", mode: "walk", minutes: 7 },
      { a: "3B", b: "1C", mode: "train", minutes: 5, via: "Skytrain (or the moving walkways)" },
      { a: "1C", b: "1D", mode: "walk", minutes: 5 },
      { a: "1D", b: "2E", mode: "train", minutes: 7, via: "Skytrain (or the moving walkways)" },
      { a: "2E", b: "2F", mode: "walk", minutes: 6 },
      { a: "2F", b: "3A", mode: "train", minutes: 5, via: "Skytrain (or the moving walkways)" },
      {
        a: "4",
        b: "1C",
        mode: "bus",
        minutes: 23,
        via: "free transit shuttle bus",
        caution: SIN_T4_SHUTTLE_RULES,
        stopsAtGate: { "1C": "C21" },
      },
      {
        a: "4",
        b: "2F",
        mode: "bus",
        minutes: 16,
        via: "free transit shuttle bus",
        caution: SIN_T4_SHUTTLE_RULES,
      },
      {
        a: "4",
        b: "3A",
        mode: "bus",
        minutes: 16,
        via: "free transit shuttle bus",
        caution: SIN_T4_SHUTTLE_RULES,
      },
    ],
    landside: {
      how: "Free Skytrain between Terminals 1, 2 and 3, before immigration",
      minutes: 12,
      exceptFor: [
        { zone: "4", how: "Free shuttle bus between Terminal 4 and the other terminals, before immigration", minutes: 15, ownCheckpointOnly: true },
        { zone: "J", how: "Walk over the link bridge between Jewel and the departure hall", minutes: 8 },
      ],
    },
    note: "In Terminals 1, 2 and 3 security is at your gate, so leave the lounge early enough to clear it there. Most lounges in those terminals only take their passengers, and Terminal 4's only takes Terminal 4's.",
  },
  SYD: {
    zones: [
      { id: "1B", name: "Terminal 1, gates 8–37", aliases: ["Pier B", "International Terminal"], gates: numbers([8, 10], [24, 37]), checkpoint: "Terminal 1 security" },
      { id: "1C", name: "Terminal 1, gates 50–63", aliases: ["Pier C", "International Terminal"], gates: numbers([50, 63]), terminals: ["Terminal 1 (International)"], checkpoint: "Terminal 1 security" },
      { id: "2", name: "Terminal 2", aliases: ["Virgin Australia and Jetstar domestic terminal"], gates: [{ prefix: "", from: 31, to: 49 }, { prefix: "", from: 52, to: 59 }, { prefix: "G", from: 1, to: 7 }], terminals: ["Terminal 2 (Domestic)"], checkpoint: "Terminal 2 security" },
      { id: "3", name: "Terminal 3", aliases: ["Qantas domestic terminal"], gates: numbers([1, 19]), checkpoint: "Terminal 3 security" },
    ],
    links: [
      { a: "1B", b: "1C", mode: "walk", minutes: 8 },
    ],
    landside: { how: "Free T-Bus between Terminal 1 and Terminals 2 and 3 (about 10 minutes, every 15 minutes from 5:30am to 10:30pm). Terminals 2 and 3 are a 5-minute walk apart", minutes: 20 },
    ownTerminalOnly: "lounges",
    note: "The lounges in Terminal 1 are past passport control, so only passengers on international flights can use them.",
  },
};
