"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, LocateFixed, Search, X } from "lucide-react";
import type { Airport, Lounge } from "@/shared/data/types";
import type { AirportNav } from "@/shared/data/airport-nav";
import { cn } from "@/shared/lib/format";
import { allPlaces, clearWinner, findPlaces, placeValue, type PlaceMatch } from "@/shared/lib/place-search";
import { clean } from "@/shared/lib/place-words";
import { checkpointWord, nearestNeedsOrigin, type OriginResult } from "@/shared/lib/wayfinding";
import { keepFocusInBox, PLACE_ICON } from "./suggestions";
import type { Spot } from "./use-location";

const TYPING_PAUSE_MS = 450;
export const MOST_PLACES = 9;

export interface Locating {
  available: boolean;
  busy: boolean;
  problem: string | null;
  couldBeAt: readonly Spot[];
  start: () => void;
  pick: (spot: Spot) => void;
}

export function PlacePicker({
  nav,
  airport,
  lounges,
  value,
  label,
  missingGateNote,
  result,
  notThroughYet,
  onPick,
  locating,
}: {
  nav: AirportNav;
  airport: Airport;
  lounges: readonly Lounge[];
  value: string;
  label: string | null;
  missingGateNote: string | null;
  result: OriginResult;
  notThroughYet: { past: string; value: string } | null;
  onPick: (value: string, isStillTyping?: boolean) => void;
  locating: Locating;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, showText] = useState<string | null>(null);
  const latestText = useRef<string | null>(null);
  const setText = (t: string | null) => {
    latestText.current = t;
    showText(t);
  };
  const [open, setOpen] = useState(false);
  const [arrowedTo, setArrowedTo] = useState(-1);
  const places = useMemo(() => (text?.trim() ? findPlaces(nav, text, lounges).slice(0, MOST_PLACES) : allPlaces(nav)), [nav, text, lounges]);
  const isTyping = text !== null;
  const isLocationUnclear = !isTyping && !label && !value && locating.couldBeAt.length > 0;
  const isBlank = !label && !value && !text && !isLocationUnclear;
  const shown = text ?? label ?? (isLocationUnclear ? "Your location" : value);
  const highlighted = arrowedTo >= 0 ? arrowedTo : text && clean(text) ? 0 : -1;

  const latest = useRef({ onPick, value });
  useEffect(() => {
    latest.current = { onPick, value };
  });
  useEffect(() => {
    if (!text?.trim()) return;
    const t = window.setTimeout(() => {
      const best = clearWinner(findPlaces(nav, text, lounges));
      if (best && best.value !== latest.current.value) latest.current.onPick(best.value, true);
    }, TYPING_PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [nav, text, lounges]);

  // The browser places its caret after the click, so the selection waits for the next frame.
  const selectPlace = () => window.requestAnimationFrame(() => latestText.current === null && input.current === document.activeElement && input.current?.select());
  const close = () => {
    setOpen(false);
    setArrowedTo(-1);
  };
  const pick = (p: PlaceMatch) => {
    setText(null);
    close();
    onPick(p.value);
    input.current?.blur();
  };
  const commitText = () => {
    const typed = latestText.current;
    close();
    if (typed === null) return;
    setText(null);
    onPick(placeValue(nav, typed, lounges));
  };

  const needsCheckpoint = !isTyping && result.ok && result.origin.kind === "landside" && !result.origin.zone && nearestNeedsOrigin(nav);
  const asking = isLocationUnclear || needsCheckpoint || (!isTyping && !result.ok && result.reason !== "empty");
  const candidates = !asking || isLocationUnclear ? [] : needsCheckpoint ? findPlaces(nav, "before security", lounges).filter((p) => p.zone) : findPlaces(nav, value, lounges).slice(0, MOST_PLACES);
  const isGateInSeveralTerminals = candidates.length > 1 && candidates.every((p) => p.kind === "gate" && p.title === candidates[0].title);
  const zoneName = (zone: string | undefined) => nav.zones.find((z) => z.id === zone)?.name;
  const chipText = (p: PlaceMatch) => {
    if (isGateInSeveralTerminals || needsCheckpoint) return p.detail;
    if (p.kind === "gate") return `${p.title} · ${p.detail}`;
    if (p.kind !== "lounge") return p.title;
    const gate = p.value.split(":")[1];
    return [p.title, zoneName(p.zone), p.value.startsWith("@") && gate && `gate ${gate}`].filter(Boolean).join(" · ");
  };
  const placeChip = (p: PlaceMatch, chip: string) => ({ key: `${p.kind}${p.value}${p.title}`, text: chip, pick: () => onPick(p.value) });
  const chips = isLocationUnclear
    ? locating.couldBeAt.map((spot) => ({ key: spot.zone, text: zoneName(spot.zone) ?? spot.zone, pick: () => locating.pick(spot) }))
    : candidates.length
      ? candidates.map((p) => placeChip(p, chipText(p)))
      : allPlaces(nav).map((p) => placeChip(p, p.title));
  const question = () => {
    if (isLocationUnclear) return "You could be in more than one area. Which one?";
    if (needsCheckpoint) return `${airport.code} has more than one ${checkpointWord(nav)}. Which one will you go through?`;
    if (isGateInSeveralTerminals) return `${candidates[0].title} is in more than one terminal at ${airport.code}. Which one?`;
    return candidates.length ? "That could be more than one place. Which one?" : `We don't know “${value}” at ${airport.code}. Pick where you are:`;
  };
  const listId = `${id}-places`;

  useEffect(() => {
    if (open && arrowedTo >= 0) document.getElementById(`${id}-place-${arrowedTo}`)?.scrollIntoView({ block: "nearest" });
  }, [open, arrowedTo, id]);
  useLayoutEffect(() => {
    const closeWhenPageIsHidden = () => setOpen(false);
    return closeWhenPageIsHidden;
  }, []);

  return (
    <div>
      <label htmlFor={`${id}-where`} className="text-base font-semibold text-navy">
        Where are you?
      </label>
      <div
        className="relative mt-2"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commitText();
        }}
      >
        <Search className="pointer-events-none absolute top-1/2 left-3.5 h-[18px] w-[18px] -translate-y-1/2 text-brand" aria-hidden />
        <input
          ref={input}
          id={`${id}-where`}
          className="input h-12 truncate rounded-lg pr-12 pl-10 text-base font-medium placeholder:font-normal"
          placeholder="Terminal or gate, like T4 or B22"
          value={shown}
          onChange={(e) => {
            setText(e.target.value);
            setArrowedTo(-1);
            setOpen(true);
          }}
          onFocus={() => {
            selectPlace();
            setOpen(true);
          }}
          onClick={() => {
            selectPlace();
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (!open) return setOpen(true);
              const n = places.length;
              if (n) setArrowedTo(e.key === "ArrowDown" ? (highlighted + 1) % n : (highlighted <= 0 ? n : highlighted) - 1);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (open && places[highlighted]) pick(places[highlighted]);
              else input.current?.blur();
            } else if (e.key === "Escape" && open) {
              e.preventDefault();
              setText(null);
              close();
              selectPlace();
            }
          }}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && places[highlighted] ? `${id}-place-${highlighted}` : undefined}
          aria-describedby={`${id}-hint`}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          maxLength={60}
        />
        <div className="absolute inset-y-0 right-1.5 flex items-center">
          {!isBlank && (
            <button
              type="button"
              className="grid h-9 w-9 place-items-center rounded-md text-ink-3 hover:bg-canvas hover:text-ink"
              aria-label="Clear where you are"
              onMouseDown={keepFocusInBox}
              onClick={() => {
                setText(null);
                close();
                onPick("");
              }}
            >
              <X className="h-[18px] w-[18px]" />
            </button>
          )}
          {locating.available && isBlank && (
            <button
              type="button"
              className="grid h-9 w-9 place-items-center rounded-md text-brand hover:bg-sky"
              aria-label="Use my location"
              title="Use my location"
              onMouseDown={keepFocusInBox}
              onClick={() => {
                setText(null);
                close();
                input.current?.blur();
                locating.start();
              }}
            >
              {locating.busy ? <LoaderCircle className="h-[18px] w-[18px] animate-spin" /> : <LocateFixed className="h-[18px] w-[18px]" />}
            </button>
          )}
        </div>
        {open && (
          <ul
            id={listId}
            role="listbox"
            aria-label="Places"
            className="absolute inset-x-0 top-full z-30 mt-1.5 max-h-[min(22rem,50dvh)] overflow-y-auto rounded-lg border border-line bg-white py-1 shadow-[var(--shadow-lift)]"
          >
            {places.map((p, i) => {
              const Icon = PLACE_ICON[p.kind];
              return (
                <li
                  key={`${p.kind}${p.value}${p.title}`}
                  id={`${id}-place-${i}`}
                  role="option"
                  aria-selected={i === highlighted}
                  className={cn("flex cursor-pointer items-center gap-3 px-3.5 py-2.5", i === highlighted ? "bg-sky" : "hover:bg-sky/60")}
                  onMouseDown={keepFocusInBox}
                  onClick={() => pick(p)}
                >
                  <Icon className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-ink">{p.title}</span>
                    {p.detail && <span className="block truncate text-xs text-ink-2">{p.detail}</span>}
                  </span>
                </li>
              );
            })}
            {!places.length && (
              <li className="px-3.5 py-2.5 text-sm text-ink-2" role="presentation">
                No terminal or gate like that at {airport.code}.
              </li>
            )}
          </ul>
        )}
      </div>

      <div id={`${id}-hint`} aria-live="polite">
        {locating.problem && <p className="mt-2 text-sm text-warn">{locating.problem}</p>}
        {missingGateNote && !isTyping && <p className="mt-2 text-[13px] leading-snug text-ink-2">{missingGateNote}</p>}
        {notThroughYet && !isTyping && (
          <p className="mt-2 text-[13px] leading-snug text-ink-2">
            Times start past {notThroughYet.past}.{" "}
            <button type="button" className="link cursor-pointer font-semibold" onClick={() => onPick(notThroughYet.value)}>
              Not through yet?
            </button>
          </p>
        )}
        {asking && <p className="mt-2 text-sm text-warn">{question()}</p>}
      </div>
      {(asking || (!result.ok && !label)) && (
        <div
          className="-mx-1 mt-2.5 flex gap-1.5 overflow-x-auto py-1 pr-8 pl-1 [mask-image:linear-gradient(90deg,#000_calc(100%-2rem),transparent)] [scrollbar-color:var(--color-line)_transparent] [scrollbar-width:none] pointer-fine:[scrollbar-width:thin]"
          role="group"
          aria-label="Pick where you are"
        >
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={c.pick}
              className="max-w-[18rem] shrink-0 cursor-pointer truncate rounded-full border border-line bg-white px-3 py-1.5 text-[13px] font-medium whitespace-nowrap text-ink-2 hover:border-brand hover:text-brand"
            >
              {c.text.replace("International", "Intl")}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
