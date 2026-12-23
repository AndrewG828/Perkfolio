import type { Airport, Lounge, LoungeNetwork } from "./types";

/**
 * Lounge finder dataset. Researched November 2026; locations and closures outside the big airports checked again in
 * December 2026.
 * Openings and closures change often, so check the operator's site or app before you travel.
 * Lounges that are announced but not yet open (e.g. Centurion EWR/BOS, Capital One CLT,
 * Chase Sapphire LAX/SEA, Delta Sky Club LAS) are intentionally left out.
 */

const PP_NOTE = "Also accessible via Priority Pass";

function lounge(
  id: string,
  name: string,
  network: LoungeNetwork,
  airportCode: string,
  terminal: string,
  location?: string,
  notes?: string,
): Lounge {
  const l: Lounge = { id, name, network, airportCode, terminal };
  if (location) l.location = location;
  if (notes) l.notes = notes;
  return l;
}

/** A lounge that's closed for now (see `Lounge.closed`). */
const closedLounge = (l: Lounge, closed: NonNullable<Lounge["closed"]>): Lounge => ({ ...l, closed });

export const airports: Airport[] = [
  // United States
  { code: "ATL", name: "Hartsfield-Jackson Atlanta International Airport", city: "Atlanta", country: "United States" },
  { code: "AUS", name: "Austin-Bergstrom International Airport", city: "Austin", country: "United States" },
  { code: "ANC", name: "Ted Stevens Anchorage International Airport", city: "Anchorage", country: "United States" },
  { code: "BDL", name: "Bradley International Airport", city: "Hartford", country: "United States" },
  { code: "BOS", name: "Boston Logan International Airport", city: "Boston", country: "United States" },
  { code: "BWI", name: "Baltimore/Washington International Thurgood Marshall Airport", city: "Baltimore", country: "United States" },
  { code: "CLT", name: "Charlotte Douglas International Airport", city: "Charlotte", country: "United States" },
  { code: "CVG", name: "Cincinnati/Northern Kentucky International Airport", city: "Cincinnati", country: "United States" },
  { code: "DCA", name: "Ronald Reagan Washington National Airport", city: "Washington, D.C.", country: "United States" },
  { code: "DEN", name: "Denver International Airport", city: "Denver", country: "United States" },
  { code: "DFW", name: "Dallas Fort Worth International Airport", city: "Dallas-Fort Worth", country: "United States" },
  { code: "DTW", name: "Detroit Metropolitan Wayne County Airport", city: "Detroit", country: "United States" },
  { code: "EWR", name: "Newark Liberty International Airport", city: "Newark", country: "United States" },
  { code: "HNL", name: "Daniel K. Inouye International Airport", city: "Honolulu", country: "United States" },
  { code: "IAD", name: "Washington Dulles International Airport", city: "Washington, D.C.", country: "United States" },
  { code: "IAH", name: "George Bush Intercontinental Airport", city: "Houston", country: "United States" },
  { code: "JFK", name: "John F. Kennedy International Airport", city: "New York", country: "United States" },
  { code: "LAS", name: "Harry Reid International Airport", city: "Las Vegas", country: "United States" },
  { code: "LAX", name: "Los Angeles International Airport", city: "Los Angeles", country: "United States" },
  { code: "LGA", name: "LaGuardia Airport", city: "New York", country: "United States" },
  { code: "MCO", name: "Orlando International Airport", city: "Orlando", country: "United States" },
  { code: "MIA", name: "Miami International Airport", city: "Miami", country: "United States" },
  { code: "MSP", name: "Minneapolis-Saint Paul International Airport", city: "Minneapolis", country: "United States" },
  { code: "ORD", name: "O'Hare International Airport", city: "Chicago", country: "United States" },
  { code: "PDX", name: "Portland International Airport", city: "Portland", country: "United States" },
  { code: "PHL", name: "Philadelphia International Airport", city: "Philadelphia", country: "United States" },
  { code: "PHX", name: "Phoenix Sky Harbor International Airport", city: "Phoenix", country: "United States" },
  { code: "SAN", name: "San Diego International Airport", city: "San Diego", country: "United States" },
  { code: "SEA", name: "Seattle-Tacoma International Airport", city: "Seattle", country: "United States" },
  { code: "SFO", name: "San Francisco International Airport", city: "San Francisco", country: "United States" },
  { code: "SJC", name: "San José Mineta International Airport", city: "San Jose", country: "United States" },
  { code: "SLC", name: "Salt Lake City International Airport", city: "Salt Lake City", country: "United States" },
  { code: "SMF", name: "Sacramento International Airport", city: "Sacramento", country: "United States" },
  // Canada & Latin America
  { code: "YYZ", name: "Toronto Pearson International Airport", city: "Toronto", country: "Canada" },
  { code: "CUN", name: "Cancún International Airport", city: "Cancún", country: "Mexico" },
  { code: "MEX", name: "Mexico City International Airport", city: "Mexico City", country: "Mexico" },
  { code: "MTY", name: "Monterrey International Airport", city: "Monterrey", country: "Mexico" },
  { code: "EZE", name: "Ministro Pistarini International Airport (Ezeiza)", city: "Buenos Aires", country: "Argentina" },
  // Europe & Middle East
  { code: "LHR", name: "London Heathrow Airport", city: "London", country: "United Kingdom" },
  { code: "CDG", name: "Paris Charles de Gaulle Airport", city: "Paris", country: "France" },
  { code: "FRA", name: "Frankfurt Airport", city: "Frankfurt", country: "Germany" },
  { code: "AMS", name: "Amsterdam Airport Schiphol", city: "Amsterdam", country: "Netherlands" },
  { code: "ARN", name: "Stockholm Arlanda Airport", city: "Stockholm", country: "Sweden" },
  { code: "DXB", name: "Dubai International Airport", city: "Dubai", country: "United Arab Emirates" },
  // Asia-Pacific
  { code: "DEL", name: "Indira Gandhi International Airport", city: "New Delhi", country: "India" },
  { code: "BOM", name: "Chhatrapati Shivaji Maharaj International Airport", city: "Mumbai", country: "India" },
  { code: "HKG", name: "Hong Kong International Airport", city: "Hong Kong", country: "Hong Kong SAR" },
  { code: "HND", name: "Tokyo Haneda Airport", city: "Tokyo", country: "Japan" },
  { code: "NRT", name: "Narita International Airport", city: "Tokyo", country: "Japan" },
  { code: "SIN", name: "Singapore Changi Airport", city: "Singapore", country: "Singapore" },
  { code: "SYD", name: "Sydney Kingsford Smith Airport", city: "Sydney", country: "Australia" },
  { code: "MEL", name: "Melbourne Airport", city: "Melbourne", country: "Australia" },
];

export const lounges: Lounge[] = [
  // ---------------------------------------------------------------------------
  // American Express Centurion Lounges (US)
  // ---------------------------------------------------------------------------
  lounge("centurion-atl-e", "The Centurion Lounge", "centurion", "ATL", "Concourse E", "Near gate E11", "Largest Centurion Lounge (opened Feb 2024); outdoor terraces"),
  lounge("centurion-clt", "The Centurion Lounge", "centurion", "CLT", "Concourses D/E", "Mezzanine level between Concourses D and E, after security", "A Sidecar by The Centurion Lounge is planned for Concourse A in 2027"),
  lounge("centurion-dca-t2", "The Centurion Lounge", "centurion", "DCA", "Terminal 2, Concourse B", "Level 2, on the right after the South Security Checkpoint, just before the B gates", "Opened July 2024"),
  lounge("centurion-dfw-d", "The Centurion Lounge", "centurion", "DFW", "Terminal D", "Near gate D12", "Expanding by nearly 50% (new dining area, second bar, walk-up ice-cream window); expanded lounge expected in 2027. No closure announced"),
  lounge("centurion-den-c", "The Centurion Lounge", "centurion", "DEN", "Concourse C", "Between gates C46 and C48; take the escalators up to the mezzanine-level entrance"),
  lounge("centurion-iah-d", "The Centurion Lounge", "centurion", "IAH", "Terminal D", "Near gate D12, after security; take the elevator inside the Duty Free shop down to the lounge entrance", "Expansion under construction (expected to be fully updated by 2028): reduced seating and longer waits; may close for short periods"),
  lounge("centurion-las-d", "The Centurion Lounge", "centurion", "LAS", "Concourse D", "Across from gate D1"),
  lounge("centurion-sidecar-las-d", "Sidecar by The Centurion Lounge", "centurion", "LAS", "Concourse D", "Near gate D1, a short walk from The Centurion Lounge", "Opened March 2026; shorter-stay, dining-first concept"),
  lounge("centurion-lax-tbit", "The Centurion Lounge", "centurion", "LAX", "Tom Bradley International Terminal", "Near gate 148: right after TBIT security, first left before the bridge to the Great Hall; Amex elevator from Level 4 down to Level 2"),
  lounge("centurion-mia-d", "The Centurion Lounge", "centurion", "MIA", "Concourse D", "Near gate D12, 4th floor"),
  lounge("centurion-jfk-t4", "The Centurion Lounge", "centurion", "JFK", "Terminal 4", "Level 4, near gate A2: turn left after security; next to the Chase Sapphire Lounge"),
  lounge("centurion-lga-b", "The Centurion Lounge", "centurion", "LGA", "Terminal B", "Level 4, near the entrance to the Eastern Concourse pedestrian bridge, next to the Chase Sapphire Lounge"),
  closedLounge(
    lounge("centurion-phl-a", "The Centurion Lounge", "centurion", "PHL", "Terminal A-West", "Near gate A14", "Temporarily closed from Oct 16, 2026 for expansion to ~12,000 sq ft; reopening expected by end of 2027"),
    { from: "2026-10-16", until: "2028-01-01", untilLabel: "end of 2027 (expected)" },
  ),
  // American Express's PHX pages: both lounges are across from gate B22 on the upper level and share one entrance.
  lounge("centurion-phx-t4", "The Centurion Lounge", "centurion", "PHX", "Terminal 4", "Across from gate B22, level 3", "Shares its entrance with the Escape Lounge – The Centurion Studio Partner"),
  lounge("centurion-slc-b", "The Centurion Lounge", "centurion", "SLC", "Concourse B", "East wing, near gate B31 (2nd floor)", "Opened Oct 28, 2025; ~18,000 sq ft"),
  lounge("centurion-sea-b", "The Centurion Lounge", "centurion", "SEA", "Concourse B", "Mezzanine above the Central Terminal food court, near gate B3 (facing the food court windows, turn left and follow signs for the elevator)", "Expanded in 2024"),
  lounge("centurion-sfo-t2-temp", "The Centurion Lounge (Temporary Location)", "centurion", "SFO", "Terminal 2, Concourse D", "Right after the Terminal 2 security checkpoint, on the left, across from Compass Books and Napa Farms Market", "Temporary Terminal 2 space while the Terminal 3 lounge is closed for the T3 West modernization; offerings may be limited. Permanent T3 lounge expected to reopen in 2027"),

  // ---------------------------------------------------------------------------
  // American Express Centurion Lounges (International)
  // ---------------------------------------------------------------------------
  lounge("centurion-lhr-t3", "The Centurion Lounge", "centurion", "LHR", "Terminal 3", "Level 2, Area A: after security, take the elevator at the far right of the main shopping area", "A second London Centurion Lounge is planned for Terminal 5 (2028)"),
  lounge("centurion-ams", "The Centurion Lounge", "centurion", "AMS", "Main terminal", "Between Piers E and F", "Opened Sept 17, 2026; first Centurion Lounge in continental Europe; no showers. Check Schengen/non-Schengen access rules"),
  lounge("centurion-hkg-t1", "The Centurion Lounge", "centurion", "HKG", "Terminal 1", "Level 7, near gate 60"),
  lounge("centurion-hnd-t3", "The Centurion Lounge", "centurion", "HND", "Terminal 3", "4th floor, near gate 114", "Opened July 2025; first Centurion Lounge in Japan"),
  lounge("centurion-del-t1", "The Centurion Lounge", "centurion", "DEL", "Terminal 1", "Level 4, near gate 2 (security hold area)", "Opened March 30, 2026; open 24 hours; replaced the former Terminal 3 lounge"),
  closedLounge(
    lounge("centurion-bom-t2", "The Centurion Lounge", "centurion", "BOM", "Terminal 2", "Domestic departures, Level 3, near gate 65, across from Burger King", "Amex's lounge finder lists it as temporarily closed, with no reopening date"),
    {},
  ),
  lounge("centurion-syd-t1", "The Centurion Lounge", "centurion", "SYD", "Terminal 1 (International)", "Level 1, near gates 50–63"),
  lounge("centurion-mel-t2", "The Centurion Lounge", "centurion", "MEL", "Terminal 2 (International)", "Downstairs, near gate 9"),
  lounge("centurion-eze-a", "The Centurion Lounge", "centurion", "EZE", "Terminal B", "Level 2, near gate 15"),
  lounge("centurion-mex-t1-domestic", "The Centurion Lounge", "centurion", "MEX", "Terminal 1", "Domestic departures, between gates 17 and 18"),
  lounge("centurion-mex-t1-international", "The Centurion Lounge", "centurion", "MEX", "Terminal 1", "International departures, after duty free, by gate 23"),
  lounge("centurion-mex-t2", "The Centurion Lounge", "centurion", "MEX", "Terminal 2", "Mezzanine level, after security: down the hall and up the stairs", "Blue Roast, Amex's grab-and-go café, is next door: Platinum cards open one or the other on a visit"),
  lounge("centurion-mex-t1-b", "The Centurion Lounge", "centurion", "MEX", "Terminal 1", "Domestic departures, area B, near gate 10"),
  lounge("centurion-mty-a", "The Centurion Lounge", "centurion", "MTY", "Terminal A", "Near gate 4"),
  {
    ...lounge("centurion-mty-b", "The Centurion Lounge", "centurion", "MTY", "Terminal B", "Before security, near the food court", "American Express describes it as in front of gate 4"),
    beforeSecurity: true,
  },

  // Other American Express lounges outside the US
  lounge("amex-arn-t5", "American Express Lounge by Pontus Frithiof", "amex-international", "ARN", "Terminal 5", "Marketplace, between piers E and F", "Separate Centurion and Platinum rooms; reopened April 2024 after doubling in size"),

  // ---------------------------------------------------------------------------
  // Capital One Lounges & Landings
  // ---------------------------------------------------------------------------
  lounge("capital-one-dfw-d", "Capital One Lounge", "capital-one", "DFW", "Terminal D", "Near gate D22", "First Capital One Lounge (opened Nov 2021)"),
  lounge("capital-one-den-a", "Capital One Lounge", "capital-one", "DEN", "Concourse A", "Mezzanine level, near gate A34"),
  lounge("capital-one-iad", "Capital One Lounge", "capital-one", "IAD", "Main Terminal", "Ticketing level, just past TSA PreCheck and CLEAR; take the elevator up from the Z gates", "Not near the gates; allow time to reach your concourse"),
  lounge("capital-one-las-d", "Capital One Lounge", "capital-one", "LAS", "Terminal 1, Concourse D", "Concourse D atrium, 2nd level, near gate D50"),
  lounge("capital-one-jfk-t4", "Capital One Lounge", "capital-one", "JFK", "Terminal 4", "Level 3, south side of the retail hall, toward the B gates", "Flagship location; opened June 19, 2025; open 24 hours"),
  lounge("capital-one-landing-dca-t2", "Capital One Landing", "capital-one", "DCA", "Terminal 2", "In National Hall, just before Concourse D", "First Capital One Landing (opened Nov 2024); dining-focused concept with José Andrés Group"),
  lounge("capital-one-landing-lga-b", "Capital One Landing", "capital-one", "LGA", "Terminal B", "Level 4, at the start of the bridge to the Western Concourse", "Opened Feb 18, 2026; 12,500 sq ft flagship Landing with José Andrés Group. A Capital One Lounge at CLT is announced but not yet open"),

  // ---------------------------------------------------------------------------
  // Chase Sapphire Lounges by The Club
  // (Chase Sapphire Lounges left Priority Pass/LoungeKey on Aug 15, 2026)
  // ---------------------------------------------------------------------------
  lounge("chase-sapphire-bos", "Chase Sapphire Lounge by The Club", "chase-sapphire", "BOS", "Terminals B/C", "Between gates B39 and B40, on the B–C connector"),
  lounge("chase-sapphire-dfw-d", "Chase Sapphire Lounge by The Club", "chase-sapphire", "DFW", "Terminal D", "Near gate D25", "Opened July 16, 2026; 18,000 sq ft with a whiskey lounge"),
  lounge("chase-sapphire-jfk-t4", "Chase Sapphire Lounge by The Club with Etihad Airways", "chase-sapphire", "JFK", "Terminal 4", "Level 4, near gate A2, next to the Centurion Lounge", "Operated with Etihad. Reported temporarily closed in October and November 2026; December guides list it as open. Check Chase's page before you go"),
  lounge("chase-sapphire-las", "Chase Sapphire Lounge by The Club", "chase-sapphire", "LAS", "Terminal 1, Concourse C", "Near gate C23, after security"),
  lounge("chase-sapphire-lga-b", "Chase Sapphire Lounge by The Club", "chase-sapphire", "LGA", "Terminal B", "Entrance on Level 4 near the Eastern Concourse pedestrian bridge, next to the Centurion Lounge; take the elevator down"),
  lounge("chase-sapphire-phl-de", "Chase Sapphire Lounge by The Club", "chase-sapphire", "PHL", "Terminals D/E", "D/E connector, just past security"),
  lounge("chase-sapphire-phx-t4", "Chase Sapphire Lounge by The Club", "chase-sapphire", "PHX", "Terminal 4", "S1 concourse, on the left on the way to gates D11–D18 (past the first D gates)"),
  lounge("chase-sapphire-san-t2", "Chase Sapphire Lounge by The Club", "chase-sapphire", "SAN", "Terminal 2 West", "Level 3, near gate 47"),
  lounge("chase-sapphire-iad-etihad", "Etihad Lounge (Chase Sapphire partner)", "chase-sapphire", "IAD", "Concourse A", "Near gate A14", "Etihad-operated partner lounge open to Sapphire Reserve cardmembers; not a Chase-run lounge"),

  // ---------------------------------------------------------------------------
  // Delta Sky Clubs (representative set at hubs and major airports)
  // ---------------------------------------------------------------------------
  lounge("delta-sky-club-atl-t", "Delta Sky Club", "delta-sky-club", "ATL", "Concourse T", "Near gate T6"),
  lounge("delta-sky-club-atl-a-center", "Delta Sky Club", "delta-sky-club", "ATL", "Concourse A", "Center of concourse, 2nd level"),
  lounge("delta-sky-club-atl-a17", "Delta Sky Club", "delta-sky-club", "ATL", "Concourse A", "Near gate A17"),
  lounge("delta-sky-club-atl-b", "Delta Sky Club", "delta-sky-club", "ATL", "Concourse B", "Near gate B18"),
  lounge("delta-sky-club-atl-c", "Delta Sky Club", "delta-sky-club", "ATL", "Concourse C", "Near gate C37"),
  lounge("delta-sky-club-atl-d", "Delta Sky Club", "delta-sky-club", "ATL", "Concourse D", "Central core of the concourse", "Newer, larger club"),
  lounge("delta-sky-club-atl-e", "Delta Sky Club", "delta-sky-club", "ATL", "Concourse E", "Across from gate E15", "Showers available"),
  lounge("delta-sky-club-atl-f", "Delta Sky Club", "delta-sky-club", "ATL", "Concourse F", "Mezzanine level, near gate F10", "Sky Deck and showers"),
  lounge("delta-sky-club-dtw-a38", "Delta Sky Club", "delta-sky-club", "DTW", "McNamara Terminal, Concourse A", "Gate level at the link, across from gate A38", "Showers available"),
  lounge("delta-sky-club-dtw-a68", "Delta Sky Club", "delta-sky-club", "DTW", "McNamara Terminal, Concourse A", "Level 2 at Express Tram North Station, across from gate A68"),
  lounge("delta-sky-club-dtw-a18", "Delta Sky Club", "delta-sky-club", "DTW", "McNamara Terminal, Concourse A", "Level 2, by the ExpressTram's south station, across from gate A18"),
  lounge("delta-sky-club-dtw-a43", "Delta Sky Club", "delta-sky-club", "DTW", "McNamara Terminal, Concourse A", "Gate level, across from gate A43"),
  lounge("delta-sky-club-dtw-c", "Delta Sky Club", "delta-sky-club", "DTW", "McNamara Terminal, Concourse C", "Gate level, near gate C9, by the entrance to Concourse C"),
  lounge("delta-sky-club-msp-c", "Delta Sky Club", "delta-sky-club", "MSP", "Terminal 1, Concourse C", "Next to gate C12"),
  lounge("delta-sky-club-msp-f", "Delta Sky Club", "delta-sky-club", "MSP", "Terminal 1, Concourse F", "At the start of Concourse F"),
  lounge("delta-sky-club-msp-g", "Delta Sky Club", "delta-sky-club", "MSP", "Terminal 1, Concourse G", "Between gates G17 and G18", "Newest and largest MSP club"),
  lounge("delta-sky-club-jfk-t4-a", "Delta Sky Club", "delta-sky-club", "JFK", "Terminal 4, Concourse A", "Near gate A8"),
  lounge("delta-sky-club-jfk-t4-b", "Delta Sky Club", "delta-sky-club", "JFK", "Terminal 4, Concourse B", "Near gate B31", "Sky Deck"),
  lounge("delta-sky-club-lga-c", "Delta Sky Club", "delta-sky-club", "LGA", "Terminal C", "Just past security, to the left of the checkpoint exit, then one level up"),
  lounge("delta-sky-club-bos-a", "Delta Sky Club", "delta-sky-club", "BOS", "Terminal A", "Main terminal, across from gate A6", "BOS has multiple Delta clubs (Terminal A and its satellite); Delta One Lounge in Terminal E is separate"),
  lounge("delta-sky-club-bos-a18", "Delta Sky Club", "delta-sky-club", "BOS", "Terminal A", "Satellite concourse, near gate A18, by Starbucks"),
  lounge("delta-sky-club-bos-e", "Delta Sky Club", "delta-sky-club", "BOS", "Terminal E", "Near gate E13"),
  closedLounge(
    lounge("delta-sky-club-lax-t2", "Delta Sky Club", "delta-sky-club", "LAX", "Terminal 2", "Mezzanine level, near gate 23", "Closed since November 2024 for a rebuild; Delta plans to open a larger Sky Club in the same space in 2027"),
    { from: "2024-11-01", until: "2028-01-01", untilLabel: "late 2027 (expected)" },
  ),
  lounge("delta-sky-club-lax-t3", "Delta Sky Club", "delta-sky-club", "LAX", "Terminal 3", "In the Sky Way corridor connecting Terminals 2 and 3"),
  lounge("delta-sky-club-sea-a", "Delta Sky Club", "delta-sky-club", "SEA", "Concourse A", "Near gate A11"),
  lounge("delta-sky-club-sea-a1", "Delta Sky Club", "delta-sky-club", "SEA", "Concourse A", "Near gate A1"),
  lounge("delta-sky-club-slc-a", "Delta Sky Club", "delta-sky-club", "SLC", "Concourse A", "Level 2, just east of the Airport Plaza, around the corner from Starbucks"),
  lounge("delta-sky-club-slc-b", "Delta Sky Club", "delta-sky-club", "SLC", "Concourse B", "Near gate B26", "Opened Oct 28, 2025"),
  lounge("delta-sky-club-sfo-t1", "Delta Sky Club", "delta-sky-club", "SFO", "Harvey Milk Terminal 1", "Near gate C3, immediately to the left after security"),
  lounge("delta-sky-club-ord-t5", "Delta Sky Club", "delta-sky-club", "ORD", "Terminal 5, Concourse M", "Between gates M11 and M14", "Showers available"),
  lounge("delta-sky-club-dca-b", "Delta Sky Club", "delta-sky-club", "DCA", "Terminal 2, Concourse B", "Above gate 15"),
  lounge("delta-sky-club-mco-4", "Delta Sky Club", "delta-sky-club", "MCO", "Terminal A/B, Airside 4", "Near gate 71"),
  lounge("delta-sky-club-mia-h", "Delta Sky Club", "delta-sky-club", "MIA", "Concourse H", "Airside in the H–J connector, left of the Concourse H security checkpoint"),
  lounge("delta-sky-club-aus", "Delta Sky Club", "delta-sky-club", "AUS", "Barbara Jordan Terminal", "Mezzanine level, near gate 4"),
  lounge("delta-sky-club-den-a", "Delta Sky Club", "delta-sky-club", "DEN", "Concourse A", "Center core of Concourse A, 4th floor; reached directly via the pedestrian bridge (A Bridge) from security", "Reopened March 4, 2026 at ~13,000 sq ft (nearly 3x larger)"),
  lounge("delta-sky-club-phl-de", "Delta Sky Club", "delta-sky-club", "PHL", "Terminals D/E", "D/E connector, level 2, near the Terminal D exit", "Renovated Feb 2026; capacity doubled to 140+ seats. Note: Delta has no airport Sky Club at LAS yet (planned ~2029)"),
  lounge("delta-sky-club-clt-a", "Delta Sky Club", "delta-sky-club", "CLT", "Concourse A", "Mezzanine level, near gate A32"),
  lounge("delta-sky-club-cvg-b", "Delta Sky Club", "delta-sky-club", "CVG", "Concourse B", "Level 3, near gate B14"),
  lounge("delta-sky-club-dfw-e", "Delta Sky Club", "delta-sky-club", "DFW", "Terminal E", "Between gates E10 and E11"),
  lounge("delta-sky-club-ewr-a", "Delta Sky Club", "delta-sky-club", "EWR", "Terminal A", "Near gate A8"),
  lounge("delta-sky-club-hnd-t3", "Delta Sky Club", "delta-sky-club", "HND", "Terminal 3", "5th floor, near gate 114: past the food court, go up at the \"Lounges\" sign"),
  lounge("delta-sky-club-hnl-f", "Delta Sky Club", "delta-sky-club", "HNL", "Terminal 2", "Main concourse, across from gate F1"),
  lounge("delta-sky-club-pdx-d", "Delta Sky Club", "delta-sky-club", "PDX", "Concourse D", "Between gates D5 and D7"),
  lounge("delta-sky-club-phx-t3", "Delta Sky Club", "delta-sky-club", "PHX", "Terminal 3", "After security, across from gate F8"),
  lounge("delta-sky-club-san-t2", "Delta Sky Club", "delta-sky-club", "SAN", "Terminal 2 West", "Mezzanine level above Sunset Cove, between gates 47 and 48"),

  // ---------------------------------------------------------------------------
  // United Clubs (representative set at hubs)
  // ---------------------------------------------------------------------------
  lounge("united-club-ord-b6", "United Club", "united-club", "ORD", "Terminal 1, Concourse B", "Near gate B6"),
  lounge("united-club-ord-b18", "United Club", "united-club", "ORD", "Terminal 1, Concourse B", "Near gate B18"),
  lounge("united-club-ord-c10", "United Club", "united-club", "ORD", "Terminal 1, Concourse C", "Near gate C10"),
  lounge("united-club-ord-t2", "United Club", "united-club", "ORD", "Terminal 2", "Near gate E7"),
  lounge("united-club-ord-f9", "United Club", "united-club", "ORD", "Terminal 2", "Concourse F, across from gate F9"),
  lounge("united-club-ewr-c1", "United Club", "united-club", "EWR", "Terminal C", "Near gate C74"),
  lounge("united-club-ewr-c3", "United Club", "united-club", "EWR", "Terminal C", "Near gate C123"),
  lounge("united-club-ewr-a27", "United Club", "united-club", "EWR", "Terminal A", "Upper level, across from gate A27"),
  lounge("united-club-iah-e", "United Club", "united-club", "IAH", "Terminal E", "Between gates E11 and E12"),
  lounge("united-club-iah-c", "United Club", "united-club", "IAH", "Terminal C", "South Concourse, near gate C33"),
  lounge("united-club-fly-iah-b", "United Club Fly", "united-club", "IAH", "Terminal B", "South Concourse, level 2, near gate B57: past the food court from the Skyway", "Grab-and-go food and coffee; doesn't take one-time passes or members' guests"),
  lounge("united-club-iah-a", "United Club", "united-club", "IAH", "Terminal A", "North Concourse, level 2, across from gate A9"),
  lounge("united-club-iah-b", "United Club", "united-club", "IAH", "Terminal B", "North Concourse, mezzanine level, near gate B11", "Opened October 22, 2026; United's largest club, with an outdoor terrace"),
  lounge("united-club-iah-c1", "United Club", "united-club", "IAH", "Terminal C", "North Concourse, near gate C1"),
  lounge("united-club-den-a", "United Club", "united-club", "DEN", "Concourse A", "West side, mezzanine level, near gate A25", "One of three United Clubs at DEN, plus a grab-and-go United Club Fly"),
  lounge("united-club-den-b-east", "United Club", "united-club", "DEN", "Concourse B", "East side, mezzanine level, near gate B44"),
  lounge("united-club-den-b-west", "United Club", "united-club", "DEN", "Concourse B", "West side, mezzanine level, near gate B32"),
  lounge("united-club-fly-den-b", "United Club Fly", "united-club", "DEN", "Concourse B", "East side, near gate B60", "Grab-and-go food and coffee; doesn't take one-time passes or members' guests"),
  lounge("united-club-sfo-t3", "United Club", "united-club", "SFO", "Terminal 3", "Concourse F, in the rotunda near gate F11"),
  lounge("united-club-sfo-intl-g", "United Club", "united-club", "SFO", "International Terminal", "Concourse G, near gate G6"),
  lounge("united-club-sfo-t3-e", "United Club", "united-club", "SFO", "Terminal 3", "Concourse E, mezzanine level, near gate E4"),
  lounge("united-club-sfo-t2", "United Club", "united-club", "SFO", "Terminal 2, Concourse D", "Third floor by elevator, by the walkway to Terminal 3, one floor below the Maple Leaf Lounge", "Opened December 15, 2026, with an outdoor terrace"),
  lounge("united-club-iad-c", "United Club", "united-club", "IAD", "Concourse C", "Near gate C17"),
  lounge("united-club-iad-d", "United Club", "united-club", "IAD", "Concourse D", "Near gate D8"),
  lounge("united-club-iad-c7", "United Club", "united-club", "IAD", "Concourse C", "Near gate C7"),
  lounge("united-club-iad-e", "United Club", "united-club", "IAD", "Concourse E", "Upstairs, across from gates E14 and E16: on the right as you come up from the AeroTrain", "Opened November 10, 2026 with the new concourse"),
  lounge("united-club-lax-t7", "United Club", "united-club", "LAX", "Terminal 7", "Upstairs, near gate 71A"),
  lounge("united-club-atl-t", "United Club", "united-club", "ATL", "Concourse T", "Mezzanine level, between gates T11 and T12"),
  lounge("united-club-bos-b", "United Club", "united-club", "BOS", "Terminal B", "Level 3, near gate B24"),
  lounge("united-club-dca-b", "United Club", "united-club", "DCA", "Terminal 2, Concourse B", "Across from gate B11"),
  lounge("united-club-dfw-e", "United Club", "united-club", "DFW", "Terminal E", "Between gates E6 and E7"),
  lounge("united-club-hnl-g", "United Club", "united-club", "HNL", "Terminal 2", "Level 3, above gate G3"),
  lounge("united-club-las-d", "United Club", "united-club", "LAS", "Concourse D", "Third floor, by the elevator between gates D33 and D35"),
  lounge("united-club-lga-b", "United Club", "united-club", "LGA", "Terminal B", "Level 3, near gate 59, at the start of the Eastern Concourse"),
  lounge("united-club-mco-3", "United Club", "united-club", "MCO", "Terminal A/B, Airside 3", "Near gate 43"),
  lounge("united-club-phl-cd", "United Club", "united-club", "PHL", "Terminals C/D", "Level 2, in the connector between Terminals C and D"),
  lounge("united-club-phx-t3", "United Club", "united-club", "PHX", "Terminal 3", "Near gate E3"),
  lounge("united-club-pdx-e", "United Club", "united-club", "PDX", "Concourse E", "Across from gate E3"),
  lounge("united-club-san-t2", "United Club", "united-club", "SAN", "Terminal 2 West", "Mezzanine level above Sunset Cove, between gates 47 and 48"),
  lounge("united-club-sea-a", "United Club", "united-club", "SEA", "Concourse A", "Mezzanine level, near gate A9", "United's own gates are now in Concourse B, and the club is due to move there in 2027"),
  lounge("united-club-lhr-2b", "United Club", "united-club", "LHR", "Terminal 2B", "Level 2, opposite gate B46"),
  lounge("united-club-hkg", "United Club", "united-club", "HKG", "Terminal 1", "Level 7, near gate 60: up the elevator or escalator by gate 61"),
  lounge("united-club-nrt-t1", "United Club", "united-club", "NRT", "Terminal 1", "3rd floor, to the right of gate 31"),

  // ---------------------------------------------------------------------------
  // Admirals Clubs (representative set at hubs)
  // ---------------------------------------------------------------------------
  lounge("admirals-club-dfw-a", "Admirals Club", "admirals-club", "DFW", "Terminal A", "Across from gate A24"),
  lounge("admirals-club-dfw-b", "Admirals Club", "admirals-club", "DFW", "Terminal B", "Between gates B3 and B4"),
  lounge("admirals-club-dfw-c", "Admirals Club", "admirals-club", "DFW", "Terminal C", "Between gates C19 and C20"),
  lounge("admirals-club-dfw-d", "Admirals Club", "admirals-club", "DFW", "Terminal D", "Near gate D24"),
  lounge("admirals-club-dfw-e", "Admirals Club", "admirals-club", "DFW", "Terminal E", "E Satellite, mezzanine level, near gate E22"),
  lounge("admirals-club-clt-b", "Admirals Club", "admirals-club", "CLT", "Concourse B", "Between gates B3 and B5"),
  lounge("admirals-club-clt-d", "Admirals Club", "admirals-club", "CLT", "Concourse D", "Between Concourses C and D, at the start of Concourse D by the atrium"),
  lounge("admirals-provisions-clt-a", "Provisions by Admirals Club", "admirals-club", "CLT", "Concourse A", "Near gate A1", "Grab-and-go concept"),
  lounge("admirals-club-ord-g", "Admirals Club", "admirals-club", "ORD", "Terminal 3, Concourse G", "Across from gate G8"),
  lounge("admirals-club-ord-hk", "Admirals Club", "admirals-club", "ORD", "Terminal 3, Concourse H/K", "Between gates H6 and K6"),
  lounge("admirals-club-ord-l", "Admirals Club", "admirals-club", "ORD", "Terminal 3, Concourse L", "Before gate L1"),
  lounge("admirals-club-mia-d30", "Admirals Club", "admirals-club", "MIA", "North Terminal, Concourse D", "Across from gate D30"),
  lounge("admirals-club-mia-d15", "Admirals Club", "admirals-club", "MIA", "North Terminal, Concourse D", "3rd floor above gate D15", "The Concourse E club has been reported temporarily closed"),
  lounge("admirals-club-jfk-t8", "Admirals Club", "admirals-club", "JFK", "Terminal 8", "Concourse C, third floor, across from gate 42"),
  lounge("admirals-club-lax-t4", "Admirals Club", "admirals-club", "LAX", "Terminal 4", "Concourse level, near gate 41"),
  lounge("admirals-club-lax-tbit", "Admirals Club", "admirals-club", "LAX", "Tom Bradley International Terminal", "Level 4, between gates 151 and 153", "Stands in for the closed Terminal 5 club until the new Terminal 5 opens"),
  lounge("admirals-club-lax-eagle", "Admirals Club", "admirals-club", "LAX", "American Eagle Terminal", "Across from gates 52D and 52E", "The shuttle bus leaves from Terminal 4, near gate 42B; hours follow the flight schedule"),
  lounge("admirals-club-lga-b", "Admirals Club", "admirals-club", "LGA", "Terminal B", "Western Concourse, Level 3, near gate 31"),
  lounge("admirals-club-phl-bc", "Admirals Club", "admirals-club", "PHL", "Terminals B/C", "Third floor of the B/C connector, up the escalator from the food court"),
  lounge("admirals-club-phl-aw", "Admirals Club", "admirals-club", "PHL", "Terminal A-West", "Mezzanine level, between gates A15 and A16"),
  lounge("admirals-club-phl-f", "Admirals Club", "admirals-club", "PHL", "Terminal F", "Level 2, above the food court"),
  lounge("admirals-club-phx-t4", "Admirals Club", "admirals-club", "PHX", "Terminal 4", "Above gates A7 and A9", "Terminal 4 has two more Admirals Clubs: between gates A19 and A21, and above gates B5 and B7"),
  lounge("admirals-club-phx-a", "Admirals Club", "admirals-club", "PHX", "Terminal 4", "Concourse A, between gates A19 and A21"),
  lounge("admirals-club-phx-b", "Admirals Club", "admirals-club", "PHX", "Terminal 4", "Concourse B, above gates B5 and B7"),
  lounge("admirals-club-dca-t2", "Admirals Club", "admirals-club", "DCA", "Terminal 2", "Mezzanine level, near gate C24", "There's another Admirals Club near gate E46; the one in Concourse D is closed for renovation"),
  lounge("admirals-club-dca-e", "Admirals Club", "admirals-club", "DCA", "Terminal 2", "Mezzanine level, near gate E46"),
  lounge("admirals-club-atl-t", "Admirals Club", "admirals-club", "ATL", "Concourse T", "On the left after security, across from gate T11"),
  lounge("admirals-club-aus", "Admirals Club", "admirals-club", "AUS", "Barbara Jordan Terminal", "Mezzanine level, across from gate 22"),
  lounge("admirals-club-bos-b", "Admirals Club", "admirals-club", "BOS", "Terminal B", "Upper level, after security, near gate B4"),
  lounge("admirals-club-den-c", "Admirals Club", "admirals-club", "DEN", "Concourse C", "Mezzanine level above Great Divide, between gates C30 and C32"),
  lounge("admirals-club-ewr-a", "Admirals Club", "admirals-club", "EWR", "Terminal A", "Mezzanine level, across from gate A8"),
  lounge("admirals-club-hnl-t2", "Admirals Club", "admirals-club", "HNL", "Terminal 2", "Level 3, above The Local @HNL, across from Security Checkpoint 3", "Shared with Japan Airlines' Sakura Lounge"),
  lounge("admirals-club-iah-a", "Admirals Club", "admirals-club", "IAH", "Terminal A", "After security, near gate A25"),
  lounge("admirals-club-mco-3", "Admirals Club", "admirals-club", "MCO", "Terminal A/B, Airside 3", "Near gate 55"),
  lounge("admirals-club-sfo-t1", "Admirals Club", "admirals-club", "SFO", "Harvey Milk Terminal 1", "After security, near gate B13"),
  lounge("admirals-club-lhr-t3", "Admirals Club", "admirals-club", "LHR", "Terminal 3", "Departures level, after passport control, lounge area H"),
  lounge("admirals-club-yyz-t3", "Admirals Club", "admirals-club", "YYZ", "Terminal 3", "U.S. departures, near gate A10, by the duty-free shops", "Only for flights to the U.S."),

  // ---------------------------------------------------------------------------
  // Alaska Lounges
  // ---------------------------------------------------------------------------
  lounge("alaska-lounge-sea-c", "Alaska Lounge", "alaska-lounge", "SEA", "Concourse C", "Mezzanine level, near gate C16"),
  lounge("alaska-lounge-sea-d", "Alaska Lounge", "alaska-lounge", "SEA", "Concourse D", "Near gate D1"),
  lounge("alaska-lounge-sea-n", "Alaska Lounge", "alaska-lounge", "SEA", "North Satellite (N gates)", "Mezzanine level, near gate N15", "Largest Alaska Lounge; a new premium flagship at SEA is planned for 2027"),
  lounge("alaska-lounge-pdx", "Alaska Lounge", "alaska-lounge", "PDX", "Main Terminal", "Mezzanine level, near gate C4, just past B/C security", "Opened June 4, 2026 (~14,000 sq ft); replaced the former Concourse B and C lounges"),
  lounge("alaska-lounge-anc-c", "Alaska Lounge", "alaska-lounge", "ANC", "Concourse C", "Near gate C1"),
  lounge("alaska-lounge-sfo-t1", "Alaska Lounge", "alaska-lounge", "SFO", "Harvey Milk Terminal 1", "Across from gate B6", `${PP_NOTE} ($15 co-pay)`),
  lounge("alaska-lounge-lax-t6", "Alaska Lounge", "alaska-lounge", "LAX", "Terminal 6", "Mezzanine level near gate 64"),
  lounge("alaska-plumeria-lounge-hnl", "The Plumeria Lounge", "alaska-lounge", "HNL", "Terminal 1", "Third floor, near gate A18, by the Wiki Wiki stop", "Hawaiian Airlines lounge included with Alaska Lounge membership"),

  // ---------------------------------------------------------------------------
  // Air Canada Maple Leaf Lounges (a Chase Sapphire Reserve benefit)
  // ---------------------------------------------------------------------------
  lounge("maple-leaf-lax-t6", "Air Canada Maple Leaf Lounge", "air-canada-maple-leaf", "LAX", "Terminal 6", "Mezzanine level, by elevator after security, near gate 65A", "Card access needs a same-day flight on a Star Alliance airline"),
  lounge("maple-leaf-sfo-t2", "Air Canada Maple Leaf Lounge", "air-canada-maple-leaf", "SFO", "Terminal 2, Concourse D", "4th floor, by elevator at the start of the walkway to Terminal 3", "Card access needs a same-day flight on a Star Alliance airline"),
  lounge("maple-leaf-lga-b", "Air Canada Maple Leaf Lounge", "air-canada-maple-leaf", "LGA", "Terminal B", "Eastern Concourse, near gate 59: down the escalators to Level 3, across from the United Club", "Card access needs a same-day flight on a Star Alliance airline"),
  lounge("maple-leaf-fra-b", "Air Canada Maple Leaf Lounge", "air-canada-maple-leaf", "FRA", "Terminal 1, Concourse B", "Level 3, after passport control, near gate B43", "Card access needs a same-day flight on a Star Alliance airline"),
  lounge("maple-leaf-lhr-2b", "Air Canada Maple Leaf Lounge", "air-canada-maple-leaf", "LHR", "Terminal 2B", "Near gate B44", "Card access needs a same-day flight on a Star Alliance airline"),
  lounge("maple-leaf-yyz-t1-domestic", "Air Canada Maple Leaf Lounge (Domestic)", "air-canada-maple-leaf", "YYZ", "Terminal 1", "Level 4, near gate D53", "Card access needs a same-day flight on a Star Alliance airline"),
  lounge("maple-leaf-yyz-t1-intl", "Air Canada Maple Leaf Lounge (International)", "air-canada-maple-leaf", "YYZ", "Terminal 1, E gates", "Level 3, after security for international flights", "Card access needs a same-day flight on a Star Alliance airline"),
  lounge("maple-leaf-yyz-t1-transborder", "Air Canada Maple Leaf Lounge (Transborder)", "air-canada-maple-leaf", "YYZ", "Terminal 1", "Near gate F60, up the elevator after U.S. preclearance", "Only for flights to the U.S. Card access needs a same-day flight on a Star Alliance airline"),
  lounge("maple-leaf-yyz-t1-express", "Air Canada Maple Leaf Lounge Express", "air-canada-maple-leaf", "YYZ", "Terminal 1", "Level 1, near gate F84", "Smaller lounge, only for flights to the U.S. from gates F84 to F99. Card access needs a same-day flight on a Star Alliance airline"),
  lounge("air-canada-cafe-yyz-t1", "Air Canada Café", "air-canada-maple-leaf", "YYZ", "Terminal 1", "Facing gate D20", "Card access needs a same-day flight on a Star Alliance airline"),

  // ---------------------------------------------------------------------------
  // Plaza Premium Lounges
  // ---------------------------------------------------------------------------
  {
    ...lounge("plaza-premium-first-dfw-d", "Plaza Premium First", "plaza-premium", "DFW", "Terminal D", "Upper level, by the escalator opposite gate D15, next to the Plaza Premium Lounge", "Opened March 9, 2026; first Plaza Premium First in the US. Not in Priority Pass"),
    cardAccessUnconfirmed: "Card terms cover Plaza Premium Lounges and don't mention Plaza Premium First, so no card is counted as getting in. Visitors with a card for the lounge next door report paying $45 per adult here: ask at the desk.",
  },
  lounge("plaza-premium-dfw-d", "Plaza Premium Lounge", "plaza-premium", "DFW", "Terminal D", "Upper level, by the escalator opposite gate D15, next to Plaza Premium First", "Opened March 9, 2026; left Priority Pass on June 21, 2026"),
  lounge("plaza-premium-dfw-e", "Plaza Premium Lounge", "plaza-premium", "DFW", "Terminal E", "After security, near gate E31", PP_NOTE),
  lounge("plaza-premium-mco-c", "Plaza Premium Lounge", "plaza-premium", "MCO", "Terminal C", "Level 2, near gate 241", `${PP_NOTE}. Terminal C is not airside-connected to Terminals A/B`),
  lounge("plaza-premium-lhr-t2", "Plaza Premium Lounge", "plaza-premium", "LHR", "Terminal 2", "Level 4, after security: by the Terminal Transfers area, behind duty free and the airline desks", `${PP_NOTE} (listed by Priority Pass; some reports say PP entry is restricted)`),
  lounge("plaza-premium-lhr-t4", "Plaza Premium Lounge", "plaza-premium", "LHR", "Terminal 4", "Level 2, opposite gate 10 (10A/10B)", `${PP_NOTE} (listed by Priority Pass; check its app before you go)`),
  lounge("plaza-premium-lhr-t5", "Plaza Premium Lounge", "plaza-premium", "LHR", "Terminal 5", "Next to gate A7, level 2, after security", `${PP_NOTE} (listed by Priority Pass; check its app before you go)`),
  lounge("plaza-premium-lhr-t4-blush", "Blush Lounge by Plaza Premium", "plaza-premium", "LHR", "Terminal 4", "Level 2, near gate 2", `${PP_NOTE}. Can be limited when it's busy`),
  lounge("plaza-premium-hkg-gate1", "Plaza Premium Lounge (Gate 1)", "plaza-premium", "HKG", "Terminal 1", "Level 6, near gate 1", PP_NOTE),
  lounge("plaza-premium-hkg-gate35", "Plaza Premium Lounge (Gate 35)", "plaza-premium", "HKG", "Terminal 1", "Level 6, near gate 35", `${PP_NOTE}; open 6:00am–1:00am`),
  lounge("plaza-premium-hkg-gate60", "Plaza Premium Lounge (Gate 60)", "plaza-premium", "HKG", "Terminal 1", "Level 7, near gate 60", `${PP_NOTE}; open 24 hours`),
  {
    ...lounge("plaza-premium-hkg-t2-landside", "Plaza Premium Lounge – Rhythms Landside", "plaza-premium", "HKG", "Terminal 2", "Level 3 arrivals, before security, below the Airport Express platform", "Open 6:00am–midnight, for stays of up to 2 hours; from age 12"),
    beforeSecurity: true,
  },
  lounge("plaza-premium-sin-t1", "Plaza Premium Lounge", "plaza-premium", "SIN", "Terminal 1", "Level 3, near gate C1", PP_NOTE),
  lounge("plaza-premium-sin-t4", "Blossom – SATS & Plaza Premium Lounge", "plaza-premium", "SIN", "Terminal 4", "Mezzanine level after security, next to the Cathay Pacific Lounge", `${PP_NOTE}. Only for flights from Terminal 4; open 24 hours`),
  closedLounge(
    lounge("plaza-premium-yyz-t1-intl", "Plaza Premium Lounge (International)", "plaza-premium", "YYZ", "Terminal 1", "Level 3, opposite gate E77", "Closed since Dec 27, 2025, with no reopening date. The airport sends its guests to the domestic lounge near gate D20"),
    { from: "2025-12-27" },
  ),
  lounge("plaza-premium-yyz-t1-domestic", "Plaza Premium Lounge (Domestic)", "plaza-premium", "YYZ", "Terminal 1", "Level 3, near gate D20", PP_NOTE),
  lounge("plaza-premium-yyz-t3-intl", "Plaza Premium Lounge (International)", "plaza-premium", "YYZ", "Terminal 3", "Near gate C32, one level up by elevator", PP_NOTE),
  lounge("plaza-premium-yyz-t3-transborder", "Plaza Premium Lounge (Transborder)", "plaza-premium", "YYZ", "Terminal 3", "Near gate A10, past duty free", PP_NOTE),
  lounge("plaza-premium-yyz-t1-transborder", "Plaza Premium Lounge (Transborder)", "plaza-premium", "YYZ", "Terminal 1", "Between gates F53 and F55, down the escalators after security for U.S. flights", `${PP_NOTE}. Only for flights to the U.S.`),
  lounge("plaza-premium-yyz-t3-domestic", "Plaza Premium Lounge (Domestic)", "plaza-premium", "YYZ", "Terminal 3", "Domestic departures, between gates B22 and B24", `${PP_NOTE}. Only for domestic flights; open during a renovation`),
  lounge("plaza-premium-dxb-a", "Plaza Premium Lounge", "plaza-premium", "DXB", "Terminal 3, Concourse A", "Level 4, between gates A2 and A3: elevator from the duty-free shops", `${PP_NOTE}; open 24 hours`),
  lounge("plaza-premium-syd-t1", "Plaza Premium Lounge", "plaza-premium", "SYD", "Terminal 1 (International)", "After security, opposite gates 25 and 26", PP_NOTE),
  lounge("plaza-premium-syd-t2", "Plaza Premium Lounge", "plaza-premium", "SYD", "Terminal 2 (Domestic)", "After security, opposite gate 49", "Opened in December 2026"),
  lounge("plaza-premium-mel-t2", "Plaza Premium Lounge", "plaza-premium", "MEL", "Terminal 2 (International)", "One level down by the escalator near gate 9, next to The Centurion Lounge", `${PP_NOTE}. Only for international flights`),

  // ---------------------------------------------------------------------------
  // Escape Lounges (US)
  // ---------------------------------------------------------------------------
  lounge("escape-msp-t1", "Escape Lounge – The Centurion Studio Partner", "escape", "MSP", "Terminal 1", "Mezzanine level, above the entrance to Concourse E", "Amex Platinum access; most US Escape Lounges joined Priority Pass in 2024 (check the Priority Pass app for this one)"),
  lounge("escape-phx-t3", "Escape Lounge", "escape", "PHX", "Terminal 3", "Level 4, airside between the E and F gates", PP_NOTE),
  lounge("escape-phx-t4", "Escape Lounge – The Centurion Studio Partner", "escape", "PHX", "Terminal 4", "Concourse B, level 3, across from gate B22", "Shares its entrance with The Centurion Lounge. Not in Priority Pass"),
  lounge("escape-cvg-b", "Escape Lounge – The Centurion Studio Partner", "escape", "CVG", "Concourse B", "Mezzanine level, near gate B12", PP_NOTE),
  lounge("escape-bdl-a", "Escape Lounge – The Centurion Studio Partner", "escape", "BDL", "Terminal A", "Past security, near gate 1", PP_NOTE),
  lounge("escape-smf-a", "Escape Lounge", "escape", "SMF", "Terminal A", "Near gate A10", PP_NOTE),
  lounge("escape-smf-b", "Escape Lounge", "escape", "SMF", "Terminal B", "Just past security, on the left, near gate B12", PP_NOTE),
  lounge("escape-pdx-d", "Escape Lounge", "escape", "PDX", "Concourse D", "Between gates D8 and D10", PP_NOTE),

  // ---------------------------------------------------------------------------
  // Airspace
  // ---------------------------------------------------------------------------
  lounge("airspace-san-t2", "Airspace Lounge", "airspace", "SAN", "Terminal 2", "Between gates 23 and 33, in the corridor to Terminal 2 West", `${PP_NOTE}. Recent reports say it has been rebranded as an Aspire Lounge`),

  // ---------------------------------------------------------------------------
  // Priority Pass lounges — United States
  // (Chase Sapphire Lounges left Priority Pass on Aug 15, 2026)
  // ---------------------------------------------------------------------------
  lounge("pp-atl-the-club-f", "The Club ATL", "priority-pass", "ATL", "Concourse F", "Mezzanine level, next to the chapel, across the atrium from the Delta Sky Club", "Only traditional Priority Pass lounge at ATL"),
  lounge("pp-atl-poppin-f", "Poppin by The Club", "priority-pass", "ATL", "Concourse F", "Mezzanine level, beside The Club ATL", "Opened 2026; grab-and-go lounge, no showers"),
  lounge("pp-atl-minute-suites-b", "Minute Suites", "priority-pass", "ATL", "Concourse B", "Near gate B24", "Private suites; 1 hour via Priority Pass"),
  lounge("pp-atl-minute-suites-e", "Minute Suites", "priority-pass", "ATL", "Concourse E", "Center of the concourse, in the atrium at the top of the escalators, to the left", "Private suites; 1 hour via Priority Pass"),
  lounge("pp-atl-minute-suites-f", "Minute Suites", "priority-pass", "ATL", "Concourse F", "Near gate F6", "Private suites; 1 hour via Priority Pass"),
  lounge("pp-bos-air-france-e", "Air France Lounge", "priority-pass", "BOS", "Terminal E", "Near gate E4, up the lounge elevator or stairs", "Priority Pass participation has varied; verify in app"),
  lounge("pp-bwi-the-club-d", "The Club BWI", "priority-pass", "BWI", "Concourse D", "Near gate D10"),
  lounge("pp-clt-the-club-a", "The Club CLT", "priority-pass", "CLT", "Concourse A", "Just before gates A21 and A22, on the left as you walk toward gates A21–A29", "Showers no longer included with access from July 1, 2026"),
  lounge("pp-clt-minute-suites", "Minute Suites", "priority-pass", "CLT", "Atrium", "Main Atrium between Concourses B and C, next to the food court", "Private suites; 1 hour via Priority Pass"),
  lounge("pp-dfw-minute-suites-a", "Minute Suites", "priority-pass", "DFW", "Terminal A", "Near gate A38", "Private suites; 1 hour via Priority Pass"),
  lounge("pp-iad-air-france-a", "Air France-KLM Lounge", "priority-pass", "IAD", "Concourse A", "Near gate A20", "Priority Pass access mainly early in the day; may be restricted when busy"),
  lounge("pp-iad-virgin-atlantic-a", "Virgin Atlantic Clubhouse", "priority-pass", "IAD", "Concourse A", "Opposite gate A32", "Limited hours; most food and drink is paid for Priority Pass guests"),
  lounge("pp-iad-turkish-b", "Turkish Airlines Lounge", "priority-pass", "IAD", "Concourse B", "Next to gate B43, concourse level"),
  lounge("pp-iah-air-france-d", "Air France Lounge", "priority-pass", "IAH", "Terminal D", "Opposite gate D18 (D18B), after security", "Priority Pass entry only about 10–11am and 5–7pm (no entry 11am–5pm); 3-hour max stay"),
  lounge("pp-iah-klm-d", "KLM Crown Lounge", "priority-pass", "IAH", "Terminal D", "Near gate D16, after security", "Priority Pass hours approx. 10am–7pm (vary with flights); entry often restricted 11am–5pm when busy; 3-hour max stay"),
  lounge("pp-jfk-air-france-t1", "Air France Lounge", "priority-pass", "JFK", "Terminal 1", "Level 3, near gate 1", "Terminal 1 airlines are moving to the New Terminal One; verify status"),
  lounge("pp-jfk-primeclass-t1", "Primeclass Lounge", "priority-pass", "JFK", "Terminal 1", "Near gate 9, one floor below the concourse"),
  lounge("pp-jfk-air-india-t4", "Air India Maharaja Lounge", "priority-pass", "JFK", "Terminal 4, Concourse A", "Level 4, near gate A5, beside the Emirates Lounge", "Was closed for renovation in 2026; check that it's open before you go"),
  lounge("pp-las-the-club-t1", "The Club LAS", "priority-pass", "LAS", "Terminal 1", "Near gate D33"),
  lounge("pp-las-the-club-t3", "The Club LAS", "priority-pass", "LAS", "Terminal 3", "Across from gate E2"),
  lounge("pp-lax-virgin-atlantic-tbit", "Virgin Atlantic Clubhouse", "priority-pass", "LAX", "Tom Bradley International Terminal", "Level 6, next to the Star Alliance Lounge: after security, take the elevator near the clock tower in the main atrium", "Only Priority Pass lounge at LAX; $35 fee for Priority Pass members and frequent capacity limits"),
  lounge("pp-mco-the-club-4", "The Club MCO", "priority-pass", "MCO", "Terminal B, Airside 4", "Near gate 91", "Often crowded"),
  lounge("pp-mia-turkish-e", "Turkish Airlines Lounge", "priority-pass", "MIA", "Concourse E", "Level 2, past the Concourse E security checkpoint and the escalator, on the left"),
  lounge("pp-mia-turkish-hj", "Turkish Airlines Lounge", "priority-pass", "MIA", "Concourse H/J", "3rd floor of the H–J connector, after security (take the elevator midway between concourses H and J)", "Second Turkish lounge at MIA"),
  lounge("pp-ord-air-france-t5", "Air France Lounge", "priority-pass", "ORD", "Terminal 5", "After security and duty free, turn left; on the right near gate M17", "New lounge; the Swissport lounge in T5 closed permanently Oct 31, 2026"),
  lounge("pp-phl-minute-suites", "Minute Suites", "priority-pass", "PHL", "Terminals A/B", "A/B connector", "Private suites; 1 hour via Priority Pass"),
  lounge("pp-sea-the-club-a", "The Club SEA", "priority-pass", "SEA", "Concourse A", "Across from gate A11", "Open 5:00am–12:30am. Chase has sought this space (plus an adjoining area) for a future Sapphire Lounge; no date announced"),
  lounge("pp-sea-the-club-s", "The Club SEA", "priority-pass", "SEA", "South Satellite (S gates)", "Mezzanine level, above gate S9", "Showers available. S Concourse construction closure was postponed; open as of Nov 2026, check before visiting"),
  lounge("pp-sfo-the-club-t1", "The Club SFO", "priority-pass", "SFO", "Harvey Milk Terminal 1", "Just before gate B4, Boarding Area B, after security"),
  lounge("pp-sjc-the-club-a", "The Club SJC", "priority-pass", "SJC", "Terminal A", "Third floor, near gate A15"),

  // ---------------------------------------------------------------------------
  // Priority Pass lounges — International hubs
  // ---------------------------------------------------------------------------
  lounge("pp-lhr-no1-t3", "No1 Lounge", "priority-pass", "LHR", "Terminal 3", "Lounge F, one level up on the way to gates 13–22", "Pre-booking recommended"),
  closedLounge(
    lounge("pp-lhr-club-aspire-t3", "Club Aspire", "priority-pass", "LHR", "Terminal 5", "To the left of gate A18, main departure building (5A)", "Temporarily closed for refurbishment (reported Nov 2, 2026–Apr 16, 2027), due to reopen as a No1 Lounge. Terminal 3's Club Aspire became My Lounge in July 2025"),
    { from: "2026-11-02", until: "2027-04-16", untilLabel: "Apr 16, 2027 (reported)" },
  ),
  lounge("pp-fra-priority-lounge-t3", "Priority Lounge", "priority-pass", "FRA", "Terminal 3", "Level 5, past the Emirates Lounge: up from the non-Schengen Marketplace, just before the J gates", "Terminal 3 opened April 2026; open approx. 6:15am–9:15pm"),
  {
    ...lounge("pp-ams-aspire-26", "Aspire Lounge 26", "priority-pass", "AMS", "Main terminal (Schengen)", "Level 3, above Lounge 1: after Departures 1 security, follow the signs for the D gates, then go up", "Only for flights within the Schengen area"),
    flights: "schengen",
  },
  {
    ...lounge("pp-ams-aspire-41", "Aspire Lounge 41", "priority-pass", "AMS", "Main terminal (non-Schengen)", "Level 3 of Lounge 2 (Panorama Deck), by Pier E", "Only for flights leaving the Schengen area. Verify current Priority Pass participation"),
    flights: "non-schengen",
  },
  lounge("pp-dxb-marhaba-t1", "marhaba Lounge", "priority-pass", "DXB", "Terminal 1", "Concourse D, lounge level above the gates: elevator or stairs on the left after the train"),
  lounge("pp-dxb-ahlan-business-t1", "Ahlan Business Lounge", "priority-pass", "DXB", "Terminal 1", "Level 2 of Concourse D, above the departure gates, opposite the SkyTeam Lounge"),
  lounge("pp-nrt-kocoo-t2", "I.A.S.S Superior Lounge -KoCoo-", "priority-pass", "NRT", "Terminal 2", "Main building, 4th floor, next to the Emirates Lounge: elevator near the north passport control", "2-hour maximum stay; ANA and KAL lounges no longer in Priority Pass"),
  lounge("pp-sin-sats-premier-t1", "SATS Premier Lounge", "priority-pass", "SIN", "Terminal 1", "Level 3, next to the Qantas business lounge: turn left after immigration, then take the first escalator up"),
  lounge("pp-sin-marhaba-t1", "Marhaba Lounge", "priority-pass", "SIN", "Terminal 1", "Level 3, next to the Qantas First Lounge: turn right after immigration, then take the first escalator up"),
  lounge("pp-sin-sats-premier-t3", "SATS Premier Lounge", "priority-pass", "SIN", "Terminal 3", "Level 3, next to the KrisFlyer Gold Lounge: turn left after immigration, then take the first escalator up"),
  lounge("pp-cun-mera-t3", "Mera Business Lounge", "priority-pass", "CUN", "Terminal 3", "Upper floor, near gate C17", "Priority Pass participation reported inconsistently; verify in app"),
  lounge("pp-mex-grand-lounge-elite-t1", "The Grand Lounge Elite", "priority-pass", "MEX", "Terminal 1", "International departures, near gate 19, down the escalators in waiting area H"),
  lounge("pp-cdg-yotelair-t2e", "YotelAir", "priority-pass", "CDG", "Terminal 2E, L gates", "By the L gates, after security: follow the signs for Instant Paris/YOTEL", "Stays of up to 3 hours, with showers; only for flights leaving the Schengen area"),
  lounge("pp-hnl-premier-club", "Premier Club", "priority-pass", "HNL", "Terminal 1", "Level 2, near gate A18", "Hawaiian Airlines' lounge; Priority Pass members can come in up to 3 hours before departure, when there's room"),
  lounge("pp-hnl-iass", "IASS Hawaii Lounge", "priority-pass", "HNL", "Terminal 2", "Ground level of the Garden Court, down the stairs or elevator from the Central Concourse", "Drinks only, no food"),
];
