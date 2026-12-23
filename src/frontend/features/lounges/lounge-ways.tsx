"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronDown, Clock, ExternalLink, Info, Lock } from "lucide-react";
import type { Airport, Lounge } from "@/shared/data/types";
import { loungeNetworks } from "@/shared/data/networks";
import { cn } from "@/shared/lib/format";
import { closedLabel } from "@/shared/lib/lounge-access";
import type { CheckIn } from "@/shared/lib/lounge-check-in";
import { distanceAndTime, formatWalk, stretchOf, type MapStep } from "@/shared/lib/measured-route";
import { appleMapsUrl, googleMapsUrl, inSentence, type Route } from "@/shared/lib/wayfinding";
import { LoungeCheckIn } from "./lounge-check-in";
import { StepIcon } from "./step-icon";

export type LetsYouIn = "yes" | "no" | "closed" | "unchecked";

export interface LoungeWay {
  lounge: Lounge;
  state: LetsYouIn;
  pinNumber: number | null;
  minutes: number | null;
  meters: number | null;
  approx: boolean;
  clears: Route["clears"];
  clearsAfter: Route["clearsAfter"];
  leaves: Route["leaves"];
  offLimits: Route["offLimits"];
  otherSide: Route["otherSide"];
  steps: MapStep[];
  cardNames: string[];
  checkIn: CheckIn | null;
}

export interface WayGroup {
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
  timesPending: boolean;
  orderPending: boolean;
  miles: boolean;
}

const ROW_HEAD_PX = 90;
const GAP_ABOVE_ROW_PX = 8;
const STRIP_PADDING_PX = 16;
const PLACEHOLDER_NAME_WIDTHS = ["52%", "40%", "60%", "46%", "56%"];

const placeOf = (l: Lounge) => `${l.terminal}${l.location ? ` · ${inSentence(l.location)}` : ""}`;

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
      {way.pinNumber ?? (way.state === "closed" ? <Clock className="h-3.5 w-3.5" /> : way.state === "no" ? <Lock className="h-3 w-3" /> : <span className="h-2 w-2 rounded-full bg-current" />)}
    </span>
  );
}

export const flightsOf = (side: NonNullable<Route["otherSide"]>) => `${side.flights === "schengen" ? "within" : "leaving"} the Schengen area`;

function Access({ way }: { way: LoungeWay }) {
  if (way.offLimits) return <span className="mt-1 block text-xs font-medium text-warn">{way.offLimits === "lounges" ? "Only for flights from other gates" : "Can't be reached from where you are"}</span>;
  return (
    <>
      {way.otherSide && <span className="mt-1 block text-xs font-medium text-warn">{way.otherSide.only ? `Only for flights ${flightsOf(way.otherSide)}` : "Past passport control"}</span>}
      <Entry way={way} />
    </>
  );
}

function Entry({ way }: { way: LoungeWay }) {
  if (way.state === "closed")
    return (
      <span className="mt-1 flex items-center gap-1 text-xs font-semibold text-warn">
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden /> {closedLabel(way.lounge)}
      </span>
    );
  if (way.state === "no") return <span className="mt-1 block text-xs text-ink-2">{way.lounge.cardAccessUnconfirmed ? "Card access not confirmed" : "Not with your cards"}</span>;
  if (way.state === "unchecked") return null;
  const names = way.cardNames.slice(0, 2).join(", ");
  return (
    <span className="mt-1 flex items-start gap-1 text-xs font-semibold text-success">
      <Check className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>
        {names}
        {way.cardNames.length > 2 ? ` +${way.cardNames.length - 2}` : ""}
      </span>
    </span>
  );
}

function securityNote({ clears, clearsAfter, leaves, lounge }: LoungeWay) {
  if (clears) return `incl. ${clears}`;
  const itIsBefore = leaves ?? clearsAfter;
  if (!itIsBefore) return null;
  if (lounge.beforeSecurity === "likely") return `likely before ${itIsBefore}`;
  return leaves ? `before ${leaves}` : `${clearsAfter} after`;
}

function Time({ way, timesPending, miles }: { way: LoungeWay; timesPending: boolean; miles: boolean }) {
  if (way.minutes === null) return null;
  if (timesPending) return <span className="mt-1 h-4 w-12 shrink-0 animate-pulse rounded bg-line" aria-hidden />;
  const note = securityNote(way);
  return (
    <span className="shrink-0 text-right">
      <span className="block text-base leading-tight font-bold text-navy tabular-nums">{way.minutes} min</span>
      {way.meters !== null && way.meters > 0 && <span className="block text-xs text-ink-2 tabular-nums">{formatWalk(way.meters, miles)}</span>}
      {note && <span className="block text-xs font-medium text-warn">{note}</span>}
    </span>
  );
}

const Bar = ({ className }: { className: string }) => <span className={cn("block animate-pulse rounded bg-line", className)} />;
const Waiting = () => (
  <span className="sr-only" role="status">
    Finding the closest lounges…
  </span>
);

export function WayList(props: ListProps) {
  const { groups, selected, orderPending } = props;
  if (orderPending)
    return (
      <div className="divide-y divide-line">
        <Waiting />
        {PLACEHOLDER_NAME_WIDTHS.slice(0, groups.flatMap((g) => g.ways).length).map((width, i) => (
          <div key={i} className="flex items-start gap-3 px-4 py-3" aria-hidden>
            <Bar className="h-7 w-7 shrink-0 rounded-full" />
            <span className="flex-1 space-y-2 pt-1">
              <span className="block" style={{ width }}>
                <Bar className="h-3.5" />
              </span>
              <Bar className="h-3 w-2/3" />
            </span>
            <Bar className="mt-1 h-4 w-12" />
          </div>
        ))}
      </div>
    );
  const isMainGroupEmpty = !groups.some((g) => g.title === null && g.ways.length);
  return (
    <div>
      {groups.map((g) => (
        <Group key={g.title ?? "main"} group={g} {...props} openByDefault={isMainGroupEmpty || g.ways.some((w) => w.lounge.id === selected?.lounge.id)} />
      ))}
    </div>
  );
}

function Group({ group, openByDefault, ...props }: ListProps & { group: WayGroup; openByDefault: boolean }) {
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
  const openedByHand = byHand?.open === true;
  const closedByHand = byHand?.open === false && byHand.chosen === chosen;
  const shown = openedByHand || (openByDefault && !closedByHand);
  return (
    <div className="border-t border-line">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-ink-2 hover:text-brand"
        aria-expanded={shown}
        onClick={() => setByHand({ open: !shown, chosen })}
      >
        {group.title} <span className="font-normal text-ink-2">{group.ways.length}</span>
        <ChevronDown className={cn("ml-auto h-4 w-4 transition-transform", shown && "rotate-180")} aria-hidden />
      </button>
      {shown && <div className="border-t border-line">{rows}</div>}
    </div>
  );
}

function scrollListNotPage(row: HTMLElement) {
  const list = row.closest<HTMLElement>("[data-ways]");
  if (!list || list.scrollHeight <= list.clientHeight) return;
  const rowTop = row.getBoundingClientRect().top;
  const { top, bottom } = list.getBoundingClientRect();
  const isInView = rowTop >= top && rowTop <= bottom - ROW_HEAD_PX;
  if (!isInView) list.scrollTo({ top: list.scrollTop + rowTop - top - GAP_ABOVE_ROW_PX, behavior: "smooth" });
}

function Row({ way, selected, onPick, timesPending, miles, ...rest }: Omit<ListProps, "groups"> & { way: LoungeWay }) {
  const chosen = selected?.lounge.id === way.lounge.id;
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (chosen && row.current) scrollListNotPage(row.current);
  }, [chosen, timesPending, way.pinNumber]);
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
        <Time way={way} timesPending={timesPending} miles={miles} />
      </button>
      {chosen && <WayDetails way={way} timesPending={timesPending} miles={miles} {...rest} className="border-l-4 border-brand pr-4 pb-4 pl-3" />}
    </li>
  );
}

export function WayDetails({
  airport,
  way,
  step,
  onStep,
  timesPending,
  miles,
  className,
}: Pick<ListProps, "airport" | "step" | "onStep" | "timesPending" | "miles"> & { way: LoungeWay; className?: string }) {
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
      {lounge.notes && (
        <p className="mb-2 flex items-start gap-1.5 text-[13px] leading-snug text-ink-2">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" aria-hidden /> {lounge.notes}
        </p>
      )}
      {way.checkIn && <LoungeCheckIn checkIn={way.checkIn} cardsChecked={way.state !== "unchecked"} className="mt-3 mb-3 first:mt-0" />}
      {!timesPending && steps.length > 0 && (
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
                    {distanceAndTime(s, miles)}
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
      <p className="flex flex-wrap items-center gap-x-4 pl-10 text-[13px] *:py-1 pointer-coarse:*:py-2">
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

export function WayStrip({ groups, selected, onPick, timesPending, orderPending, miles }: Pick<ListProps, "groups" | "selected" | "onPick" | "timesPending" | "orderPending" | "miles">) {
  const strip = useRef<HTMLOListElement>(null);
  const id = selected?.lounge.id;
  const ways = groups.flatMap((g) => g.ways);
  const placeInStrip = ways.findIndex((w) => w.lounge.id === id);
  useEffect(() => {
    const el = strip.current;
    const card = id ? el?.querySelector<HTMLElement>(`[data-lounge="${CSS.escape(id)}"]`) : null;
    if (el && card) el.scrollTo({ left: card.offsetLeft - STRIP_PADDING_PX, behavior: "smooth" });
  }, [id, placeInStrip, orderPending]);
  if (!ways.length) return null;
  if (orderPending)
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
              <Time way={w} timesPending={timesPending} miles={miles} />
            </button>
          </li>
        );
      })}
    </ol>
  );
}
