import { Bus, DoorOpen, Flag, Footprints, ShieldCheck, TrainFront } from "lucide-react";
import type { StepKind } from "@/shared/lib/wayfinding";

/** The icon for each kind of step, on the map and in the list of steps. */
export const STEP_ICON: Record<StepKind, typeof Footprints> = {
  walk: Footprints,
  train: TrainFront,
  bus: Bus,
  security: ShieldCheck,
  exit: DoorOpen,
  landside: TrainFront,
  arrive: Flag,
};
