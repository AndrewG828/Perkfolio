import { lounges } from "../src/shared/data/lounges";
import type { Lounge } from "../src/shared/data/types";

export function withLounges(says: Record<string, Pick<Lounge, "location"> & Partial<Pick<Lounge, "terminal">>>, check: () => void): void {
  const changed = lounges.filter((l) => says[l.id]).map((l) => ({ l, was: { terminal: l.terminal, location: l.location, spot: l.spot } }));
  try {
    for (const { l } of changed) Object.assign(l, { spot: undefined }, says[l.id]);
    check();
  } finally {
    for (const { l, was } of changed) Object.assign(l, was);
  }
}
