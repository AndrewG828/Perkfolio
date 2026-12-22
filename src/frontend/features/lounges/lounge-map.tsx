"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { LoaderCircle, MapPinOff } from "lucide-react";
import type { LoungeAccessGrant } from "@/shared/lib/lounge-access";
import type { Route } from "@/shared/lib/wayfinding";
import type { AirportMapProps } from "./airport-map";
import type { AirportMapState } from "./use-airport-map";
import type { AirportMap3DProps } from "./map3d/airport-map-3d";

const Loading = () => (
  <div className="grid h-full w-full place-items-center rounded-xl border border-line bg-[#dfe7ea]" role="status">
    <span className="inline-flex items-center gap-2 text-sm font-medium text-ink-2">
      <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Drawing the terminals…
    </span>
  </div>
);

/** `says`: where the times come from then. */
const NoMap = ({ says = "" }: { says?: string }) => (
  <div className="grid h-full w-full place-items-center rounded-xl border border-line bg-canvas p-6 text-center" role="status">
    <p className="max-w-xs text-sm text-ink-2">
      <MapPinOff className="mx-auto mb-2 h-5 w-5 text-ink-3" aria-hidden />
      The map couldn&apos;t load. The times and steps still work{says}.
    </p>
  </div>
);

/** In place of the flat map when its code doesn't load either. */
const NoFlat = () => <NoMap />;
/** In place of the 3D map when its code doesn't load (a lost connection, or a page from before an update): the flat one. */
function No3D({ onUnsupported }: AirportMap3DProps) {
  useEffect(() => {
    onUnsupported();
    // Once, not each time the page renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <Loading />;
}

const load3D = () => import("./map3d/airport-map-3d");
const AirportMap3D = dynamic<AirportMap3DProps>(() => load3D().then((m) => m.default, () => No3D), { ssr: false, loading: Loading });
const AirportMap = dynamic<AirportMapProps>(() => import("./airport-map").then((m) => m.default, () => NoFlat), { ssr: false, loading: Loading });

/** The airport map: in 3D where the browser can draw it, else flat; and a word when the airport's map won't load. */
export function LoungeMap({
  map,
  route,
  grants,
  checking,
  ...props
}: Omit<AirportMap3DProps, "data" | "scene" | "onUnsupported"> & {
  map: AirportMapState;
  /** For the flat map. */
  route: Route | null;
  grants: Map<string, LoungeAccessGrant[]>;
  checking: boolean;
}) {
  const [flat, setFlat] = useState(false);
  // Fetch the 3D code while the airport's map loads, not after it.
  useEffect(() => {
    load3D().catch(() => {});
  }, []);

  if (map.data === undefined) return <Loading />;
  if (map.data === null) return <NoMap says=", from our estimates" />;
  if (flat) {
    const shut = new Set(props.ways.filter((w) => w.state === "closed").map((w) => w.lounge.id));
    return (
      <AirportMap
        data={map.data}
        nav={props.nav}
        lounges={props.ways.map((w) => w.lounge)}
        grants={grants}
        closed={(l) => shut.has(l.id)}
        checking={checking}
        origin={props.origin}
        route={props.selected ? route : null}
        target={props.selected?.lounge ?? null}
        onPick={props.onPick}
      />
    );
  }
  return <AirportMap3D data={map.data} scene={map.scene} onUnsupported={() => setFlat(true)} {...props} />;
}
