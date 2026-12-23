"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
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

const NoMap = ({ tryAgain }: { tryAgain?: () => void }) => (
  <div className="grid h-full w-full place-items-center rounded-xl border border-line bg-canvas p-6 text-center">
    <div className="max-w-xs text-sm text-ink-2">
      <MapPinOff className="mx-auto mb-2 h-5 w-5 text-ink-3" aria-hidden />
      <p role="status">The map couldn&apos;t load. The times and steps still work{tryAgain ? ", from our estimates." : ". Reload the page to try again."}</p>
      {tryAgain && (
        <button type="button" className="btn-secondary mt-3" onClick={tryAgain}>
          Try again
        </button>
      )}
    </div>
  </div>
);

const NoFlat = () => <NoMap />;
function FallBackToFlat({ onUnsupported }: AirportMap3DProps) {
  useEffect(() => {
    onUnsupported();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <Loading />;
}

const load3D = () => import("./map3d/airport-map-3d");
const preload3D = () => {
  load3D().catch(() => {});
};
const AirportMap3D = dynamic<AirportMap3DProps>(() => load3D().then((m) => m.default, () => FallBackToFlat), { ssr: false, loading: Loading });
const AirportMap = dynamic<AirportMapProps>(() => import("./airport-map").then((m) => m.default, () => NoFlat), { ssr: false, loading: Loading });

export function LoungeMap({
  map,
  route,
  grants,
  checking,
  flat,
  onFlat,
  ...props
}: Omit<AirportMap3DProps, "data" | "scene" | "onUnsupported"> & {
  map: AirportMapState;
  route: Route | null;
  grants: Map<string, LoungeAccessGrant[]>;
  checking: boolean;
  flat: boolean;
  onFlat: () => void;
}) {
  useEffect(preload3D, []);

  if (map.data === undefined) return <Loading />;
  if (map.data === null) return <NoMap tryAgain={map.tryAgain} />;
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
  return <AirportMap3D data={map.data} scene={map.scene} onUnsupported={onFlat} {...props} />;
}
