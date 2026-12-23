"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Armchair, DoorOpen, LoaderCircle, LocateFixed, MapPin, Plane, Search, X } from "lucide-react";
import type { Airport, Lounge } from "@/shared/data/types";
import type { AirportNav } from "@/shared/data/airport-nav";
import { cn } from "@/shared/lib/format";
import { allPlaces, clearWinner, findPlaces, placeValue, type PlaceMatch } from "@/shared/lib/place-search";
import { checkpointWord, nearestNeedsOrigin, type OriginResult } from "@/shared/lib/wayfinding";

const KIND_ICON = { gate: Plane, zone: MapPin, landside: DoorOpen, lounge: Armchair } as const;

/** How long to wait after a keystroke before showing the lounges near what's typed so far. */
const PAUSE = 450;

/** The most places offered at once: Paris's Terminal 2 has nine halls. */
const MOST_PLACES = 9;

export interface Locating {
  /** The browser can say where it is. */
  available: boolean;
  busy: boolean;
  /** Why the last try didn't work. */
  problem: string | null;
  start: () => void;
}

/**
 * "Where are you?": type a terminal, a gate or any place in your own words, and the lounges and the map follow as you
 * type. Suggestions say which terminal each match is in; one tap on a terminal works too, or the phone's location.
 */
export function PlacePicker({
  nav,
  airport,
  lounges,
  value,
  label,
  note,
  result,
  notYet,
  onPick,
  locating,
}: {
  nav: AirportNav;
  airport: Airport;
  lounges: readonly Lounge[];
  /** What's in the address bar: a place's value, or words that didn't settle on one. */
  value: string;
  /** Where they are, when that's known ("Gate B22 · Terminal 4, Concourse B"). */
  label: string | null;
  /** Something to know about it: a gate that isn't on the map. */
  note: string | null;
  result: OriginResult;
  notYet: { past: string; value: string } | null;
  onPick: (value: string) => void;
  locating: Locating;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  /** What's being typed; null when the box shows where they are. */
  const [text, showText] = useState<string | null>(null);
  /** The same, for leaving the box: picking a place leaves it before React has rendered the pick. */
  const typed = useRef<string | null>(null);
  const setText = (t: string | null) => {
    typed.current = t;
    showText(t);
  };
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // Everywhere there is until something is typed, then the best few.
  const places = useMemo(() => (text?.trim() ? findPlaces(nav, text, lounges).slice(0, MOST_PLACES) : allPlaces(nav)), [nav, text, lounges]);
  const shown = text ?? label ?? value;
  // While typing, the first suggestion is what Enter picks.
  const at = active >= 0 ? active : text?.trim() ? 0 : -1;

  // The map and the list follow the typing, once it settles on one place.
  const latest = useRef({ onPick, value });
  useEffect(() => {
    latest.current = { onPick, value };
  });
  useEffect(() => {
    if (!text?.trim()) return;
    const t = window.setTimeout(() => {
      const best = clearWinner(findPlaces(nav, text, lounges));
      if (best && best.value !== latest.current.value) latest.current.onPick(best.value);
    }, PAUSE);
    return () => window.clearTimeout(t);
  }, [nav, text, lounges]);

  /** Where you are is replaced as a whole when you type; what's being typed can be edited. (The browser puts its caret after the click.) */
  const selectPlace = () => window.requestAnimationFrame(() => typed.current === null && input.current === document.activeElement && input.current?.select());
  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const pick = (p: PlaceMatch) => {
    setText(null);
    close();
    onPick(p.value);
    input.current?.blur();
  };
  /** Leaving the box keeps what was typed: the place it clearly means, else the words, so we can ask which. */
  const settle = () => {
    const t = typed.current;
    close();
    if (t === null) return;
    setText(null);
    const next = placeValue(nav, t, lounges);
    // An emptied box takes away an exact spot too, which has no value of its own.
    if (next !== value || !next) onPick(next);
  };

  // "Before security" is only half an answer where each terminal has its own.
  const whichSecurity = text === null && result.ok && result.origin.kind === "landside" && !result.origin.zone && nearestNeedsOrigin(nav);
  const asking = text === null && (whichSecurity || (!result.ok && result.reason !== "empty"));
  // What it could be, one tap each: gates by their terminals when it's one gate in several.
  const could = !asking ? [] : whichSecurity ? findPlaces(nav, "before security", lounges).filter((p) => p.zone) : findPlaces(nav, value, lounges).slice(0, MOST_PLACES);
  const oneGate = could.length > 1 && could.every((p) => p.kind === "gate" && p.title === could[0].title);
  const chipText = (p: PlaceMatch) => {
    if (oneGate || whichSecurity) return p.detail;
    if (p.kind === "gate") return `${p.title} · ${p.detail}`;
    if (p.kind !== "lounge") return p.title;
    const gate = p.value.split(":")[1];
    return [p.title, nav.zones.find((z) => z.id === p.zone)?.name, p.value.startsWith("@") && gate && `gate ${gate}`].filter(Boolean).join(" · ");
  };
  const chips = could.length ? could.map((p) => ({ ...p, text: chipText(p) })) : allPlaces(nav).map((p) => ({ ...p, text: p.title }));
  const listId = `${id}-places`;

  // The arrow keys can go past the end of what shows. (Not for the first one while typing: the page would jump on a phone.)
  useEffect(() => {
    if (open && active >= 0) document.getElementById(`${id}-place-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, id]);
  // A page that's left is kept as it was: come back to it with the list closed.
  useLayoutEffect(() => () => setOpen(false), []);

  return (
    <div ref={box}>
      <label htmlFor={`${id}-where`} className="text-base font-semibold text-navy">
        Where are you?
      </label>
      <div
        className="relative mt-2"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) settle();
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
            setActive(-1);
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
              if (n) setActive(e.key === "ArrowDown" ? (at + 1) % n : (at <= 0 ? n : at) - 1);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (open && places[at]) pick(places[at]);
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
          aria-activedescendant={open && places[at] ? `${id}-place-${at}` : undefined}
          aria-describedby={`${id}-hint`}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          maxLength={60}
        />
        <div className="absolute inset-y-0 right-1.5 flex items-center">
          {(label || value || text) && (
            <button
              type="button"
              className="grid h-9 w-9 place-items-center rounded-md text-ink-3 hover:bg-canvas hover:text-ink"
              aria-label="Clear where you are"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setText(null);
                close();
                onPick("");
              }}
            >
              <X className="h-[18px] w-[18px]" />
            </button>
          )}
          {locating.available && !label && !value && !text && (
            <button
              type="button"
              className="grid h-9 w-9 place-items-center rounded-md text-brand hover:bg-sky"
              aria-label="Use my location"
              title="Use my location"
              onMouseDown={(e) => e.preventDefault()}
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
              const Icon = KIND_ICON[p.kind];
              return (
                <li
                  key={`${p.kind}${p.value}${p.title}`}
                  id={`${id}-place-${i}`}
                  role="option"
                  aria-selected={i === at}
                  className={cn("flex cursor-pointer items-center gap-3 px-3.5 py-2.5", i === at ? "bg-sky" : "hover:bg-sky/60")}
                  // Keep the focus in the box, so this isn't taken for leaving it.
                  onMouseDown={(e) => e.preventDefault()}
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
        {note && text === null && <p className="mt-2 text-[13px] leading-snug text-ink-2">{note}</p>}
        {notYet && text === null && (
          <p className="mt-2 text-[13px] leading-snug text-ink-2">
            Times start past {notYet.past}.{" "}
            <button type="button" className="link cursor-pointer font-semibold" onClick={() => onPick(notYet.value)}>
              Not through yet?
            </button>
          </p>
        )}
        {asking && (
          <p className="mt-2 text-sm text-warn">
            {whichSecurity
              ? `${airport.code} has more than one ${checkpointWord(nav)}. Which one will you go through?`
              : oneGate
              ? `${could[0].title} is in more than one terminal at ${airport.code}. Which one?`
              : could.length
                ? "That could be more than one place. Which one?"
                : `We don't know “${value}” at ${airport.code}. Pick where you are:`}
          </p>
        )}
      </div>
      {/* One tap, without the keyboard, until we know where you are. */}
      {(asking || (!result.ok && !label)) && (
        // One row that scrolls, so the lounges below keep their room; it fades out at the end while there's more.
        <div
          className="-mx-1 mt-2.5 flex gap-1.5 overflow-x-auto py-1 pr-8 pl-1 [mask-image:linear-gradient(90deg,#000_calc(100%-2rem),transparent)] [scrollbar-color:var(--color-line)_transparent] [scrollbar-width:none] pointer-fine:[scrollbar-width:thin]"
          role="group"
          aria-label="Pick where you are"
        >
          {chips.map((c) => (
            <button
              key={`${c.kind}${c.value}${c.title}`}
              type="button"
              onClick={() => onPick(c.value)}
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
