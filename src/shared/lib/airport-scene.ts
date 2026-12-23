/**
 * What surrounds the terminals on the 3D airport map: aprons, taxiways, roads, trains, water, jet bridges and nearby
 * buildings, plus parked planes for scale. One file per airport, public/airport-scenes/<CODE>.json, in the same
 * projected meters as AirportMapData (x east, y south). It's scenery: directions never depend on it, and the map works
 * without it. Built by scripts/build-airport-maps.ts from Overture Maps: OpenStreetMap data, with some buildings and a
 * few roads from the other sources the About page credits.
 */

/** Meters, flattened: [x0, y0, x1, y1, …]. */
export type Flat = number[];

export interface AirportScene {
  code: string;
  /** Paved areas where planes park and move (closed rings, last point left out). */
  aprons: Flat[];
  /** Taxiway center lines. */
  taxiways: Flat[];
  /** Public roads: the width in meters, then the center line. */
  roads: Flat[];
  /** Tracks above ground (airport trains, light rail). */
  rail: Flat[];
  /** Water, one entry per area: its outline, then the islands in it, which stay land. */
  water: Flat[][];
  /** Jet bridges, from the terminal out to the plane. */
  bridges: Flat[];
  /** Buildings around the terminals: the height in meters, then the outline. */
  blocks: Flat[];
  /** Parked planes, for scale (not live): nose x, nose y, heading in degrees clockwise from north, length in meters. */
  planes: [number, number, number, number][];
  attribution: string;
}
