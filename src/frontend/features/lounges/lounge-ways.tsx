"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronDown, Clock, ExternalLink, Info, Lock } from "lucide-react";
import type { Airport, Lounge } from "@/shared/data/types";
import { loungeNetworks } from "@/shared/data/networks";
import { cn } from "@/shared/lib/format";
import { closedLabel } from "@/shared/lib/lounge-access";
import { formatWalk, stepTime, stretchOf, type MapStep } from "@/shared/lib/measured-route";
import { appleMapsUrl, googleMapsUrl, inSentence, type Route } from "@/shared/lib/wayfinding";
import { StepIcon } from "./step-icon";

/** Whether a lounge lets you in: `any` when no cards are being checked. */
export type WayState = "open" | "no" | "closed" | "any";

/** One lounge and the way to it from where the traveler is. */
export interface LoungeWay {
  lounge: Lounge;
  state: WayState;
  /** Its number on the map and in the list: 1 is the closest. Null when it isn't ranked. */
  n: number | null;
  minutes: number | null;
  meters: number | null;
  /** The map doesn't know where in its terminal it is: the line ends about there. */
  approx: boolean;
  /** What the way waits in line for: security, or immigration where security is at the gate (Singapore). */
  clears: Route["clears"];
  /** Why there's no way to it from where they are, if there isn't (Heathrow, where you can only use your own terminal's lounges). */
  offLimits: Route["offLimits"];
  /** It's across passport control from them, for other flights than theirs (Amsterdam). */
  otherSide: Route["otherSide"];
  steps: MapStep[];
  /** Cards that open it, by their short names. */
  cards: string[];
}

export interface WayGroup {
  /** Null for the main group, which is always open. */
  title: string | null;
  ways: LoungeWay[];
}

interface ListProps {
  airport: Airport;
  groups: WayGroup[];
  selected: LoungeWay | null;
  onPick: (l: Lounge) => void;
  step: number | null;
  onStep?: (i: number | null) => void;
  /** Distances and times are being worked out. */
  pending: boolean;
  /** So is which lounges are the closest: keep their places, rather than name one that may turn out not to be. */
  waiting: boolean;
  miles: boolean;
}

export const placeOf = (l: Lounge) => `${l.terminal}${l.location ? ` · ${inSentence(l.location)}` : ""}`;

/** The same round number as the lounge's pin on the map. */
function Badge({ way, chosen }: { way: LoungeWay; chosen: boolean }) {
  const muted = way.state === "no" || way.state === "closed";
  return (
    <span
      className={cn(
        "grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 text-xs font-bold tabular-nums",
        chosen ? "border-brand bg-brand text-white" : muted ? "border-[#a9b3c0] bg-white text-[#5f6d7f]" : "border-transparent text-white",
        way.state === "closed" && !chosen && "border-dashed border-warn text-warn",
      )}
      style={!chosen && !muted ? { background: loungeNetworks[way.lounge.network].color } : undefined}
      aria-hidden
    >
      {way.n ?? (way.state === "closed" ? <Clock className="h-3.5 w-3.5" /> : way.state === "no" ? <Lock className="h-3 w-3" /> : <span className="h-2 w-2 rounded-full bg-current" />)}
    </span>
  );
}

/** "within the Schengen area": the flights of a lounge across passport control. */
export const flightsOf = (side: NonNullable<Route["otherSide"]>) => `${side.flights === "schengen" ? "within" : "leaving"} the Schengen area`;

function Access({ way }: { way: LoungeWay }) {
  // Your card may well open it, but that's no use from here.
  if (way.offLimits) return <span className="mt-1 block text-xs font-medium text-warn">{way.offLimits === "lounges" ? "Only for flights from other gates" : "Can't be reached from where you are"}</span>;
  return (
    <>
      {way.otherSide && <span className="mt-1 block text-xs font-medium text-warn">{way.otherSide.only ? `Only for flights ${flightsOf(way.otherSide)}` : "Past passport control"}</span>}
      <Entry way={way} />
    </>
  );
}

/** Whether your cards get you in. */
function Entry({ way }: { way: LoungeWay }) {
  if (way.state === "closed")
    return (
      <span className="mt-1 flex items-center gap-1 text-xs font-semibold text-warn">
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden /> {closedLabel(way.lounge)}
      </span>
    );
  if (way.state === "no") return <span className="mt-1 block text-xs text-ink-3">{way.lounge.cardAccessUnconfirmed ? "Card access not confirmed" : "Not with your cards"}</span>;
  if (way.state === "any") return null;
  const names = way.cards.slice(0, 2).join(", ");
  return (
    <span className="mt-1 flex items-start gap-1 text-xs font-semibold text-success">
      <Check className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>
        {names}
        {way.cards.length > 2 ? ` +${way.cards.length - 2}` : ""}
      </span>
    </span>
  );
}

function Time({ way, pending, miles }: { way: LoungeWay; pending: boolean; miles: boolean }) {
  if (way.minutes === null) return null;
  if (pending) return <span className="mt-1 h-4 w-12 shrink-0 animate-pulse rounded bg-line" aria-hidden />;
  return (
    <span className="shrink-0 text-right">
      <span className="block text-base leading-tight font-bold text-navy tabular-nums">{way.minutes} min</span>
      {way.meters !== null && way.meters > 0 && <span className="block text-xs text-ink-2 tabular-nums">{formatWalk(way.meters, miles)}</span>}
      {way.clears && <span className="block text-xs font-medium text-warn">incl. {way.clears}</span>}
    </span>
  );
}

const Bar = ({ className }: { className: string }) => <span className={cn("block animate-pulse rounded bg-line", className)} />;
const Waiting = () => (
  <span className="sr-only" role="status">
    Finding the closest lounges…
  </span>
);

/** Lounges with the closest first. The chosen one opens to show the way, step by step. */
export function WayList(props: ListProps) {
  const { groups, selected, waiting } = props;
  if (waiting)
    return (
      <div className="divide-y divide-line">
        <Waiting />
        {[52, 40, 60, 46, 56].slice(0, groups.flatMap((g) => g.ways).length).map((w, i) => (
          <div key={i} className="flex items-start gap-3 px-4 py-3" aria-hidden>
            <Bar className="h-7 w-7 shrink-0 rounded-full" />
            <span className="flex-1 space-y-2 pt-1">
              <span className="block" style={{ width: `${w}%` }}>
                <Bar className="h-3.5" />
              </span>
              <Bar className="h-3 w-2/3" />
            </span>
            <Bar className="mt-1 h-4 w-12" />
          </div>
        ))}
      </div>
    );
  // With nothing in the main group, the others are all there is to see.
  const only = !groups.some((g) => g.title === null && g.ways.length);
  return (
    <div>
      {groups.map((g) => (
        <Group key={g.title ?? "main"} group={g} {...props} holds={only || g.ways.some((w) => w.lounge.id === selected?.lounge.id)} />
      ))}
    </div>
  );
}

function Group({ group, holds, ...props }: ListProps & { group: WayGroup; /** Open unless closed by hand. */ holds: boolean }) {
  const chosen = props.selected?.lounge.id;
  const [byHand, setByHand] = useState<{ open: boolean; chosen?: string } | null>(null);
  if (!group.ways.length) return null;
  const rows = (
    <ol className="divide-y divide-line">
      {group.ways.map((w) => (
        <Row key={w.lounge.id} way={w} {...props} />
      ))}
    </ol>
  );
  if (!group.title) return rows;
  const shown = byHand && (byHand.open || byHand.chosen === chosen) ? byHand.open : holds;
  return (
    <div className="border-t border-line">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-ink-2 hover:text-brand"
        aria-expanded={shown}
        onClick={() => setByHand({ open: !shown, chosen })}
      >
        {group.title} <span className="font-normal text-ink-3">{group.ways.length}</span>
        <ChevronDown className={cn("ml-auto h-4 w-4 transition-transform", shown && "rotate-180")} aria-hidden />
      </button>
      {shown && <div className="border-t border-line">{rows}</div>}
    </div>
  );
}

function Row({ way, selected, onPick, pending, miles, ...rest }: Omit<ListProps, "groups"> & { way: LoungeWay }) {
  const chosen = selected?.lounge.id === way.lounge.id;
  const row = useRef<HTMLLIElement>(null);
  // Chosen on the map: bring it into view in the list, without moving the page (again once the times are in, which put
  // the list in order and the steps in the row).
  useEffect(() => {
    const el = row.current;
    const list = el?.closest<HTMLElement>("[data-ways]");
    if (!chosen || !el || !list || list.scrollHeight <= list.clientHeight) return;
    const [a, b] = [el.getBoundingClientRect(), list.getBoundingClientRect()];
    if (a.top < b.top || a.top > b.bottom - 90) list.scrollTo({ top: list.scrollTop + a.top - b.top - 8, behavior: "smooth" });
  }, [chosen, pending, way.n]);
  return (
    <li ref={row} className={cn(chosen && "bg-sky/50")}>
      <button
        type="button"
        onClick={() => onPick(way.lounge)}
        aria-pressed={chosen}
        className={cn("flex w-full items-start gap-3 border-l-4 py-3 pr-4 pl-3 text-left", chosen ? "border-brand" : "border-transparent hover:bg-sky/40")}
      >
        <Badge way={way} chosen={chosen} />
        <span className="min-w-0 flex-1">
          <span className={cn("block text-[15px] leading-snug font-semibold", way.state === "no" && !chosen ? "text-ink-2" : "text-ink")}>{way.lounge.name}</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-ink-2">{placeOf(way.lounge)}</span>
          <Access way={way} />
        </span>
        <Time way={way} pending={pending} miles={miles} />
      </button>
      {chosen && <WayDetails way={way} pending={pending} miles={miles} {...rest} className="border-l-4 border-brand pr-4 pb-4 pl-3" />}
    </li>
  );
}

/** The way to the chosen lounge, step by step. A step brings out its stretch on the map. */
export function WayDetails({
  airport,
  way,
  step,
  onStep,
  pending,
  miles,
  className,
}: Pick<ListProps, "airport" | "step" | "onStep" | "pending" | "miles"> & { way: LoungeWay; className?: string }) {
  const { lounge, steps } = way;
  return (
    <div className={className}>
      {way.state === "closed" && (
        <p className="mb-2 flex items-start gap-1.5 rounded-md bg-warn/10 px-3 py-2 text-[13px] text-warn">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> Closed for now. This is where it is.
        </p>
      )}
      {way.offLimits && (
        <p className="mb-2 flex items-start gap-1.5 rounded-md bg-warn/10 px-3 py-2 text-[13px] leading-snug text-warn">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {way.offLimits === "lounges" ? "This one is for passengers flying from its own part of the airport, so you can't use it from yours." : "You can't get to this one from where you are: here you can only clear security for the gates you fly from."} This is where it is.
        </p>
      )}
      {/* First, since it may say to check before you go. */}
      {lounge.notes && (
        <p className="mb-2 flex items-start gap-1.5 text-[13px] leading-snug text-ink-2">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" aria-hidden /> {lounge.notes}
        </p>
      )}
      {!pending && steps.length > 0 && (
        <ol>
          {steps.map((s, i) => {
            const last = i === steps.length - 1;
            const on = step === i;
            const line = (
              <>
                {!last && <span className="absolute top-8 bottom-0 left-[13px] w-0.5 bg-brand/20" aria-hidden />}
                <span
                  className={cn(
                    "relative grid h-7 w-7 shrink-0 place-items-center rounded-full",
                    on || last ? "bg-brand text-white" : s.kind === "security" || s.kind === "exit" || s.kind === "landside" ? "bg-[#fbeedd] text-warn" : "bg-sky text-brand",
                  )}
                >
                  <StepIcon step={s} className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 pt-0.5">
                  <span className={cn("block text-sm leading-snug font-medium group-hover:text-brand", on ? "text-brand" : "text-ink")}>{s.text}</span>
                  <span className="mt-0.5 block text-xs text-ink-2">
                    {stepTime(s, miles)}
                    {s.note ? ` · ${s.note}` : ""}
                  </span>
                </span>
              </>
            );
            return (
              <li key={i} className="relative">
                {onStep && stretchOf(steps, i) ? (
                  <button type="button" onClick={() => onStep(on ? null : i)} aria-pressed={on} title="Show this part on the map" className="group relative flex w-full cursor-pointer gap-3 rounded-md pt-1 pb-2 text-left">
                    {line}
                  </button>
                ) : (
                  <div className="relative flex gap-3 pt-1 pb-2">{line}</div>
                )}
                {s.caution && (
                  <p className="-mt-1 mb-2 ml-10 flex items-start gap-1 text-xs leading-snug text-warn">
                    <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden /> {s.caution}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 pl-10 text-[13px]">
        <a className="link" href={`#lounge-${lounge.id}`}>
          Lounge details
        </a>
        <a className="link inline-flex items-center gap-1" href={appleMapsUrl(lounge, airport.name)} target="_blank" rel="noopener noreferrer">
          Apple Maps <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
        <a className="link inline-flex items-center gap-1" href={googleMapsUrl(lounge, airport.name)} target="_blank" rel="noopener noreferrer">
          Google Maps <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      </p>
    </div>
  );
}

/** The same lounges as cards to swipe through under the map, for phones. */
export function WayStrip({ groups, selected, onPick, pending, waiting, miles }: Pick<ListProps, "groups" | "selected" | "onPick" | "pending" | "waiting" | "miles">) {
  const strip = useRef<HTMLOListElement>(null);
  const id = selected?.lounge.id;
  const ways = groups.flatMap((g) => g.ways);
  // Its place in the row, which changes once the times are in (and there's no row before that).
  const at = ways.findIndex((w) => w.lounge.id === id);
  useEffect(() => {
    const el = strip.current;
    const card = id ? el?.querySelector<HTMLElement>(`[data-lounge="${CSS.escape(id)}"]`) : null;
    if (el && card) el.scrollTo({ left: card.offsetLeft - 16, behavior: "smooth" });
  }, [id, at, waiting]);
  if (!ways.length) return null;
  if (waiting)
    return (
      <div className="flex gap-2.5 overflow-hidden px-4 pb-2">
        <Waiting />
        {ways.slice(0, 2).map((w) => (
          <div key={w.lounge.id} className={cn("flex h-[86px] shrink-0 items-start gap-2.5 rounded-xl border-2 border-transparent bg-white p-3 shadow-[var(--shadow-card)]", ways.length === 1 ? "w-full" : "w-[82%] max-w-[330px]")} aria-hidden>
            <Bar className="h-7 w-7 shrink-0 rounded-full" />
            <span className="flex-1 space-y-2 pt-1">
              <Bar className="h-3.5 w-3/4" />
              <Bar className="h-3 w-1/2" />
            </span>
            <Bar className="mt-1 h-4 w-12" />
          </div>
        ))}
      </div>
    );
  return (
    <ol ref={strip} className="relative flex snap-x snap-mandatory scroll-px-4 gap-2.5 overflow-x-auto px-4 pb-2 [scrollbar-width:none]">
      {ways.map((w) => {
        const chosen = w.lounge.id === id;
        return (
          <li key={w.lounge.id} data-lounge={w.lounge.id} className={cn("flex shrink-0 snap-start", ways.length === 1 ? "w-full" : "w-[82%] max-w-[330px]")}>
            <button
              type="button"
              onClick={() => onPick(w.lounge)}
              aria-pressed={chosen}
              className={cn("flex w-full items-start gap-2.5 rounded-xl border-2 bg-white p-3 text-left shadow-[var(--shadow-card)]", chosen ? "border-brand" : "border-transparent")}
            >
              <Badge way={w} chosen={chosen} />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-sm leading-snug font-semibold text-ink">{w.lounge.name}</span>
                <span className="mt-0.5 line-clamp-2 text-xs leading-snug text-ink-2">{placeOf(w.lounge)}</span>
                <Access way={w} />
              </span>
              <Time way={w} pending={pending} miles={miles} />
            </button>
          </li>
        );
      })}
    </ol>
  );
}
