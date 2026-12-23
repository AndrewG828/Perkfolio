"use client";

import { useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { airports } from "@/shared/data/lounges";
import type * as AirportPlaces from "@/shared/lib/airport-places";
import { searchResults, type AirportResult } from "@/shared/lib/airport-query";
import { loungeCountByAirport } from "@/shared/lib/lounge-directory";
import { cn } from "@/shared/lib/format";
import { FindMyAirport } from "./find-my-airport";
import { keepFocusInBox, PLACE_ICON } from "./suggestions";

const airportsWithLounges = airports.filter((a) => loungeCountByAirport[a.code]);

export function AirportSearch({ carry = "", size = "md", className }: { carry?: string; size?: "md" | "lg"; className?: string }) {
  const id = useId();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [terminals, setTerminals] = useState<typeof AirportPlaces | null>(null);
  const loadTerminals = () => {
    if (!terminals) import("@/shared/lib/airport-places").then(setTerminals).catch(() => {});
  };

  const results = useMemo(() => searchResults(query, airportsWithLounges, terminals), [query, terminals]);

  const shown = open && query.trim().length > 0;
  const highlighted = Math.min(active, results.length - 1);
  const go = (r: AirportResult | undefined) => {
    if (!r) return;
    const from = r.from ? `${carry ? "&" : "?"}from=${encodeURIComponent(r.from)}` : "";
    router.push(`/lounges/${r.airport.code}${carry}${from}`);
  };

  return (
    <div className={className}>
      <div
        className="relative"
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
            loadTerminals();
            setOpen(true);
          }}
          onChange={(e) => {
            loadTerminals();
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") go(results[highlighted]);
            else if (e.key === "Escape") setOpen(false);
            else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && results.length) {
              e.preventDefault();
              if (!open) return setOpen(true);
              const next = (highlighted + (e.key === "ArrowDown" ? 1 : results.length - 1)) % results.length;
              setActive(next);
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
          aria-activedescendant={shown && results[highlighted] ? `${id}-${highlighted}` : undefined}
        />
        {shown && (
          <ul
            id={`${id}-results`}
            role="listbox"
            aria-label="Airports and places"
            className="absolute inset-x-0 top-full z-30 mt-1 max-h-[min(26rem,60dvh)] overflow-y-auto rounded-md border border-line bg-white text-left text-ink shadow-[var(--shadow-lift)]"
          >
            {results.map((r, i) => {
              const Icon = r.place ? PLACE_ICON[r.place.kind] : null;
              return (
                <li
                  key={`${r.airport.code} ${r.place?.kind} ${r.place?.title} ${r.from}`}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === highlighted}
                  className={cn("flex cursor-pointer items-center gap-3 px-4 py-3", i === highlighted ? "bg-sky" : "hover:bg-sky/60")}
                  onMouseDown={keepFocusInBox}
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
                        {r.airport.name} <span className="text-ink-2">· {r.airport.city}</span>
                      </span>
                      <span className="shrink-0 text-xs text-ink-2">{loungeCountByAirport[r.airport.code]} {loungeCountByAirport[r.airport.code] === 1 ? "lounge" : "lounges"}</span>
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
      <FindMyAirport airports={airportsWithLounges} carry={carry} onNavy={size === "lg"} />
    </div>
  );
}
