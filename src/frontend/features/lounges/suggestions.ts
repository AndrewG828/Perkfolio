import type { MouseEvent } from "react";
import { Armchair, DoorOpen, MapPin, Plane } from "lucide-react";

export const PLACE_ICON = { gate: Plane, zone: MapPin, landside: DoorOpen, lounge: Armchair } as const;

export const keepFocusInBox = (e: MouseEvent) => e.preventDefault();
