import { loungeSpots } from "../src/shared/data/lounge-spots";
import { lounges } from "../src/shared/data/lounges";
import type { Lounge } from "../src/shared/data/types";

/**
 * Runs `check` as if these lounges' data said something else about where they are (and gave no coordinates), so a test of
 * how a wording is read doesn't depend on which lounges the data words that way today. Lounges are placed once per map:
 * `check` needs a copy of the map that nothing has been placed on yet.
 */
export function withLounges(says: Record<string, Pick<Lounge, "location"> & Partial<Pick<Lounge, "terminal">>>, check: () => void): void {
  const changed = lounges.filter((l) => says[l.id]).map((l) => ({ l, was: { terminal: l.terminal, location: l.location } }));
  const spots = loungeSpots as Record<string, readonly [number, number]>;
  const without = Object.entries(spots).filter(([id]) => says[id]);
  try {
    for (const { l } of changed) Object.assign(l, says[l.id]);
    for (const [id] of without) delete spots[id];
    check();
  } finally {
    for (const { l, was } of changed) Object.assign(l, was);
    Object.assign(spots, Object.fromEntries(without));
  }
}
