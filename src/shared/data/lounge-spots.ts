/**
 * Where a lounge is when its directions name no gate, or none that's on our map: latitude and longitude, read off the
 * terminal's own map or found from the operator's directions (above each). The map puts the lounge there instead of by a
 * gate. Check a spot again when the lounge's `location` changes in lounges.ts.
 */
export const loungeSpots: Readonly<Record<string, readonly [lat: number, lon: number]>> = {
  // ATL: on the mezzanine above Concourse F's atrium, next to the chapel.
  "pp-atl-the-club-f": [33.64056, -84.41939],
  // CDG: its own point, by the L gates as Amex says.
  "pp-cdg-yotelair-t2e": [49.00613, 2.58483],
  // DCA: the south end of National Hall, where the pier to the B gates begins.
  "centurion-dca-t2": [38.85233, -77.0428],
  // DXB: its own point, in the middle of Concourse D above the gates, by the SkyTeam Lounge.
  "pp-dxb-ahlan-business-t1": [25.25802, 55.34415],
  // FRA: the Emirates Lounge next to it: Level 5, between the Marketplace and the first J gates.
  "pp-fra-priority-lounge-t3": [50.02965, 8.57896],
  // HNL: its own point, above the Central Concourse's shops.
  "admirals-club-hnl-t2": [21.33115, -157.91994],
  // IAD: between the main terminal's checkpoints and the Z gates, just past TSA PreCheck.
  "capital-one-iad": [38.952, -77.44779],
  // JFK: south side of Terminal 4's retail hall; gate B23 isn't on our map.
  "capital-one-jfk-t4": [40.64372, -73.78221],
  // JFK: above the hall's west end, by the way to gate A2.
  "centurion-jfk-t4": [40.64352, -73.78115],
  // LAX: Level 6 of the Tom Bradley terminal's main hall, next to the Star Alliance Lounge.
  "pp-lax-virgin-atlantic-tbit": [33.944, -118.41034],
  // LGA: where the Western Concourse bridge leaves the hall.
  "capital-one-landing-lga-b": [40.77401, -73.8727],
  // LGA: just before the Eastern Concourse bridge.
  "centurion-lga-b": [40.77277, -73.87124],
  // LGA: above the hall past Terminal C's checkpoint, on its left.
  "delta-sky-club-lga-c": [40.76876, -73.86328],
  // LHR: american's lounges there, on the way from the shops to gates 13–22.
  "admirals-club-lhr-t3": [51.47026, -0.46053],
  // LHR: its own point, off the main shopping area.
  "centurion-lhr-t3": [51.471, -0.45859],
  // LHR: its own point, at the back of the departure lounge by the transfers area.
  "plaza-premium-lhr-t2": [51.47033, -0.44978],
  // MEX: its own point, on the mezzanine.
  "centurion-mex-t2": [19.42229, -99.07838],
  // MIA: just past Concourse E's checkpoint, on the left.
  "pp-mia-turkish-e": [25.79467, -80.27954],
  // MTY: its own points, in the terminal's hall.
  "centurion-mty-b": [25.77463, -100.11146],
  // NRT: the Emirates Lounge next to it, the only other lounge up there.
  "pp-nrt-kocoo-t2": [35.77407, 140.38857],
  // PHL: the middle of the B/C connector, above the food court.
  "admirals-club-phl-bc": [39.87595, -75.24342],
  // PHL: its own point, above the food court.
  "admirals-club-phl-f": [39.88062, -75.23732],
  // PHL: the D end of the D/E connector.
  "delta-sky-club-phl-de": [39.87716, -75.24053],
  // SFO: just past the Terminal 2 checkpoint, on the left: the former Alaska Lounge on the airport's own terminal map.
  "centurion-sfo-t2-temp": [37.61729, -122.38281],
  // SFO: one floor above the United Club, up the same elevator.
  "maple-leaf-sfo-t2": [37.61749, -122.3841],
  // SFO: Terminal 2's end of the walkway to Terminal 3, where the elevator up to it is.
  "united-club-sfo-t2": [37.61749, -122.3841],
  // SIN: the Cathay Pacific Lounge next to it.
  "plaza-premium-sin-t4": [1.33965, 103.98468],
  // SIN: its own point under its old name (dnata), next to the Qantas First Lounge.
  "pp-sin-marhaba-t1": [1.36237, 103.99079],
  // SIN: its own point, next to the Qantas business lounge.
  "pp-sin-sats-premier-t1": [1.36183, 103.98975],
  // SIN: the KrisFlyer Gold Lounge next to it.
  "pp-sin-sats-premier-t3": [1.35544, 103.98559],
  // SLC: where Concourse A's east half leaves the Plaza, around the corner from Starbucks on the airport's store map.
  "delta-sky-club-slc-a": [40.7857, -111.98461],
  // YYZ: its own points, by the E gates.
  "maple-leaf-yyz-t1-intl": [43.67668, -79.61175],
};
