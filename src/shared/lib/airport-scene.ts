import type { Pt } from "./map-geometry";

export type FlatXY = number[];
type WidthThenCenterLine = FlatXY;
type HeightThenOutline = FlatXY;
type OutlineThenIslands = FlatXY[];
type JetBridge = FlatXY;

export interface AirportScene {
  code: string;
  aprons: FlatXY[];
  taxiways: FlatXY[];
  roads: WidthThenCenterLine[];
  rail: FlatXY[];
  water: OutlineThenIslands[];
  bridges: JetBridge[];
  blocks: HeightThenOutline[];
  planes: [noseX: number, noseY: number, headingDegrees: number, lengthMeters: number][];
  attribution: string;
}

export const unflat = (f: FlatXY, from = 0): Pt[] => {
  const pts: Pt[] = [];
  for (let i = from; i + 1 < f.length; i += 2) pts.push([f[i], f[i + 1]]);
  return pts;
};
