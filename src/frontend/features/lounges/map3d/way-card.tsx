import { useLayoutEffect, useRef, type Ref } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, ListOrdered, MapPin, X } from "lucide-react";
import { cn } from "@/shared/lib/format";
import { distanceAndTime, formatWalk } from "@/shared/lib/measured-route";
import { AmexAppButton } from "../lounge-check-in";
import type { LoungeWay } from "../lounge-ways";
import { StepIcon } from "../step-icon";

const PAGER = "grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-md text-navy hover:bg-sky focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand";

const Caution = ({ text, className }: { text: string; className?: string }) => (
  <p className="flex items-start gap-1 text-xs leading-snug text-warn">
    <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
    <span className={className}>{text}</span>
  </p>
);

export function WayCard({ ref, way, step, onStep, playing, miles, full }: { ref: Ref<HTMLDivElement>; way: LoungeWay; step: number | null; onStep: (i: number | null) => void; playing: boolean; miles: boolean; full: boolean }) {
  const { steps, lounge } = way;
  const now = step !== null ? (steps[step] ?? null) : null;
  const onward = useRef<HTMLButtonElement>(null);
  const paged = useRef(false);
  useLayoutEffect(() => {
    const lostFocus = paged.current && document.activeElement === document.body;
    if (lostFocus) onward.current?.focus({ preventScroll: true });
    paged.current = false;
  }, [step]);
  const onlyStepsCaution = full && steps.length === 1 ? steps[0].caution : undefined;
  const page = (by: 1 | -1) => {
    const i = step === null ? 0 : step + by;
    paged.current = true;
    onStep(i >= 0 && i < steps.length ? i : null);
  };
  const [first, last] = [step === 0, step === steps.length - 1];
  const arriving = last || steps.length === 1;
  const inShort = !full && (playing || !last);
  const inFullOnSmallMap = !full && !inShort;
  return (
    <div ref={ref} className="absolute top-3 left-3 z-10 max-w-[calc(100%-4.75rem)] sm:max-w-[360px]" aria-live="polite">
      {now ? (
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-xl bg-white/95 p-2 shadow-[var(--shadow-lift)] backdrop-blur-sm [grid-template-areas:'icon_text_text'_'icon_time_pager'_'icon_more_more'] sm:[grid-template-areas:'icon_text_pager'_'icon_time_pager'_'icon_more_pager']">
          <span className={cn("grid h-10 w-10 place-items-center self-start rounded-lg bg-brand text-white [grid-area:icon] sm:self-center", inFullOnSmallMap && "max-sm:hidden")}>
            <StepIcon step={now} className="h-5 w-5" />
          </span>
          <p className={cn("text-[13px] leading-snug font-semibold text-ink [grid-area:text] sm:text-sm", inShort && "max-sm:line-clamp-3", inFullOnSmallMap && "max-[359px]:line-clamp-5")}>{now.text}</p>
          <p className="text-xs text-ink-2 [grid-area:time] sm:mt-0.5">{distanceAndTime(now, miles)}</p>
          {(now.note || now.caution) && (
            <div className="space-y-0.5 text-xs leading-snug [grid-area:more] sm:mt-0.5">
              {now.note && <p className={cn("text-ink-2", inShort && (now.caution ? "max-sm:line-clamp-1" : "max-sm:line-clamp-2"))}>{now.note}</p>}
              {now.caution && <Caution text={now.caution} className={cn(inShort ? "max-sm:line-clamp-2" : !full && "max-[359px]:line-clamp-2")} />}
            </div>
          )}
          {!playing && steps.length > 1 && (
            <div className="flex [grid-area:pager]">
              <button type="button" className={PAGER} onClick={() => page(-1)} aria-label={first ? "Show the whole way" : "Previous step"} title={first ? "Show the whole way" : "Previous step"}>
                {first ? <X className="h-[18px] w-[18px]" /> : <ChevronLeft className="h-5 w-5" />}
              </button>
              <button ref={onward} type="button" className={PAGER} onClick={() => page(1)} aria-label={last ? "Show the whole way" : "Next step"} title={last ? "Show the whole way" : "Next step"}>
                {last ? <X className="h-[18px] w-[18px]" /> : <ChevronRight className="h-5 w-5" />}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-2.5 rounded-xl bg-white/95 p-2 shadow-[var(--shadow-lift)] backdrop-blur-sm">
          <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-lg text-white max-[359px]:hidden", way.minutes === null ? "bg-ink-2" : "bg-brand")}>
            {way.minutes === null ? <MapPin className="h-5 w-5" aria-hidden /> : <StepIcon step={{ kind: "walk" }} className="h-5 w-5" />}
          </span>
          <div className="min-w-0 flex-1 sm:pr-2">
            {way.minutes === null ? (
              <>
                <p className="line-clamp-2 text-sm leading-tight font-bold text-navy">{lounge.name}</p>
                <p className="text-[13px] text-ink-2">{way.offLimits ? "You can't get to it from where you are" : "This is where it is"}</p>
              </>
            ) : (
              <>
                <p className="text-base leading-tight font-bold whitespace-nowrap text-navy">
                  {way.minutes} min
                  {way.meters !== null && way.meters > 0 && <span className="ml-1.5 text-sm font-medium text-ink-2">{formatWalk(way.meters, miles)} walk</span>}
                </p>
                <p className="truncate text-[13px] text-ink-2">to {lounge.name}</p>
                {way.approx && <p className="text-xs text-ink-2">Exact spot not known</p>}
                {onlyStepsCaution && <Caution text={onlyStepsCaution} />}
              </>
            )}
          </div>
          {!playing && steps.length > 1 && (
            <button ref={onward} type="button" className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2.5 text-[13px] font-semibold text-brand hover:bg-sky focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand" onClick={() => page(1)}>
              <ListOrdered className="hidden h-4 w-4 sm:block" aria-hidden /> Steps
            </button>
          )}
        </div>
      )}
      {full && arriving && !playing && way.checkIn?.by === "amex" && <AmexAppButton appUrl={way.checkIn.appUrl} className="mt-2 rounded-xl shadow-[var(--shadow-lift)]" />}
    </div>
  );
}
