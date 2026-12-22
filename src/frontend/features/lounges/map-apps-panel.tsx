"use client";

import { MapPinned, Navigation } from "lucide-react";
import type { Airport, Lounge } from "@/shared/data/types";
import { appleMapsUrl, googleMapsUrl } from "@/shared/lib/wayfinding";

/** Where we have no terminal map of our own: hand the chosen lounge to Apple or Google Maps, which walk you there. */
export function MapAppsPanel({
  airport,
  lounges,
  closed,
  target,
  onPick,
}: {
  airport: Airport;
  lounges: Lounge[];
  closed: (l: Lounge) => boolean;
  target: Lounge | null;
  onPick: (l: Lounge) => void;
}) {
  return (
    <section className="panel p-5" aria-labelledby="directions-title">
      <h2 id="directions-title" className="flex items-center gap-2 text-lg font-semibold text-navy">
        <Navigation className="h-5 w-5 text-brand" aria-hidden /> Directions
      </h2>
      <p className="mt-2 text-sm text-ink-2">
        We don&apos;t have a walking map of {airport.code}&apos;s terminals yet. Pick a lounge and open it in Apple or Google Maps, which show
        indoor walking maps at many large airports.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <label htmlFor="to-lounge" className="text-sm font-medium text-ink-2">
          Going to
        </label>
        <select
          id="to-lounge"
          className="input h-11 max-w-full min-w-0 flex-1 text-sm"
          value={target?.id ?? ""}
          onChange={(e) => {
            const l = lounges.find((x) => x.id === e.target.value);
            if (l) onPick(l);
          }}
        >
          {!target && <option value="">Pick a lounge</option>}
          {lounges.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} — {l.terminal}
              {l.location ? `, ${l.location}` : ""}
              {closed(l) ? " (closed)" : ""}
            </option>
          ))}
        </select>
      </div>
      {target && (
        <div className="mt-4 flex flex-wrap gap-2">
          <a className="btn-primary px-4" href={appleMapsUrl(target, airport.name)} target="_blank" rel="noopener noreferrer">
            <MapPinned className="h-4 w-4" aria-hidden /> Apple Maps
          </a>
          <a className="btn-secondary px-4" href={googleMapsUrl(target, airport.name)} target="_blank" rel="noopener noreferrer">
            <MapPinned className="h-4 w-4" aria-hidden /> Google Maps
          </a>
        </div>
      )}
    </section>
  );
}
