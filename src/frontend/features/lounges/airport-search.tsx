"use client";

import { useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Armchair, DoorOpen, MapPin, Plane, Search } from "lucide-react";
import { airports } from "@/shared/data/lounges";
import type * as AirportPlaces from "@/shared/lib/airport-places";
import { searchResults, type AirportResult } from "@/shared/lib/airport-query";
import { loungeCountByAirport } from "@/shared/lib/lounge-directory";
import { cn } from "@/shared/lib/format";

const KIND_ICON = { gate: Plane, zone: MapPin, landside: DoorOpen, lounge: Armchair } as const;
const ours = airports.filter((a) => loungeCountByAirport[a.code]);

/**
 * One box for the airport and where you are in it: "JFK" opens the airport, "JFK T4" or "Denver B32" opens it with the
 * lounges closest to there. The terminals load the first time the box is used.
 */
export function AirportSearch({ carry = "", size = "md", className }: { carry?: string; size?: "md" | "lg"; className?: string }) {
  const id = useId();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [terminals, setTerminals] = useState<typeof AirportPlaces | null>(null);
  const load = () => {
    if (!terminals) import("@/shared/lib/airport-places").then(setTerminals).catch(() => {});
  };

  const results = useMemo(() => searchResults(query, ours, terminals), [query, terminals]);

  const shown = open && query.trim().length > 0;
  const at = Math.min(active, results.length - 1);
  const go = (r: AirportResult | undefined) => {
    if (r) router.push(`/lounges/${r.airport.code}${r.from ? `${carry ? `${carry}&` : "?"}from=${encodeURIComponent(r.from)}` : carry}`);
  };

  return (
    <div
      className={cn("relative", className)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <label htmlFor={`${id}-box`} className="sr-only">
        Airport, and your terminal or gate
      </label>
      <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <input
        id={`${id}-box`}
        className={cn("input truncate pl-10 text-ink", size === "lg" ? "h-14 text-lg" : "h-12 text-base")}
        placeholder="Airport and terminal, like JFK T4"
        value={query}
        onFocus={() => {
          load();
          setOpen(true);
        }}
        onChange={(e) => {
          load();
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") go(results[at]);
          else if (e.key === "Escape") setOpen(false);
          else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && results.length) {
            e.preventDefault();
            if (!open) return setOpen(true);
            const next = (at + (e.key === "ArrowDown" ? 1 : results.length - 1)) % results.length;
            setActive(next);
            // Past the end of what shows, the list scrolls along.
            document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
          }
        }}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        maxLength={80}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={`${id}-results`}
        aria-activedescendant={shown && results[at] ? `${id}-${at}` : undefined}
      />
      {shown && (
        <ul
          id={`${id}-results`}
          role="listbox"
          aria-label="Airports and places"
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-[min(26rem,60dvh)] overflow-y-auto rounded-md border border-line bg-white text-left text-ink shadow-[var(--shadow-lift)]"
        >
          {results.map((r, i) => {
            const Icon = r.place ? KIND_ICON[r.place.kind] : null;
            return (
              <li
                key={`${r.airport.code} ${r.place?.kind} ${r.place?.title} ${r.from}`}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === at}
                className={cn("flex cursor-pointer items-center gap-3 px-4 py-3", i === at ? "bg-sky" : "hover:bg-sky/60")}
                // Keep the focus in the box, so this isn't taken for leaving it.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => go(r)}
              >
                <span className="w-12 shrink-0 font-semibold text-navy">{r.airport.code}</span>
                {r.place && Icon ? (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{r.place.title}</span>
                      {r.place.detail && <span className="block truncate text-xs text-ink-2">{r.place.detail}</span>}
                    </span>
                    <Icon className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                  </>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {r.airport.name} <span className="text-ink-3">· {r.airport.city}</span>
                    </span>
                    <span className="shrink-0 text-xs text-ink-3">{loungeCountByAirport[r.airport.code]} {loungeCountByAirport[r.airport.code] === 1 ? "lounge" : "lounges"}</span>
                  </>
                )}
              </li>
            );
          })}
          {!results.length && (
            <li role="presentation" className="px-4 py-3 text-sm text-ink-2">
              No airport like that here. Start with its code or city: “JFK T4”, “Denver B32”.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
