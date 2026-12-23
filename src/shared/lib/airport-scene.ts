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
