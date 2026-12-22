import { Bus, DoorOpen, Flag, Footprints, ShieldCheck, TrainFront } from "lucide-react";
import type { LinkMode } from "@/shared/data/airport-nav";
import type { StepKind } from "@/shared/lib/wayfinding";

const ICON: Record<Exclude<StepKind, "landside">, typeof Footprints> = {
  walk: Footprints,
  train: TrainFront,
  bus: Bus,
  security: ShieldCheck,
  exit: DoorOpen,
  arrive: Flag,
};

/** The icon for a step, on the map and in the list of steps: a trip outside security has the one for how it's made. */
export function StepIcon({ step, className }: { step: { kind: StepKind; by?: LinkMode }; className?: string }) {
  const Icon = ICON[step.kind === "landside" ? (step.by ?? "walk") : step.kind];
  return <Icon className={className} aria-hidden />;
}
