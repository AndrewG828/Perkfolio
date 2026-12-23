import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lounges } from "../src/shared/data/lounges";
import type { Lounge } from "../src/shared/data/types";
import type { AirportMapData } from "../src/shared/lib/airport-map";

const mapWithNothingPlaced = (code: string): AirportMapData =>
  JSON.parse(readFileSync(join(__dirname, "..", "public", "airport-maps", `${code}.json`), "utf8"));

export function withLounges(
  says: Record<string, Pick<Lounge, "location"> & Partial<Pick<Lounge, "terminal">>>,
  check: (freshMap: typeof mapWithNothingPlaced) => void,
): void {
  const changed = lounges.filter((l) => says[l.id]).map((l) => ({ l, was: { terminal: l.terminal, location: l.location, spot: l.spot } }));
  try {
    for (const { l } of changed) Object.assign(l, { spot: undefined }, says[l.id]);
    check(mapWithNothingPlaced);
  } finally {
    for (const { l, was } of changed) Object.assign(l, was);
  }
}
