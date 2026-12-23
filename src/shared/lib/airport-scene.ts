export type Flat = number[];

export interface AirportScene {
  code: string;
  aprons: Flat[];
  taxiways: Flat[];
  roads: Flat[];
  rail: Flat[];
  water: Flat[][];
  bridges: Flat[];
  blocks: Flat[];
  planes: [number, number, number, number][];
  attribution: string;
}
