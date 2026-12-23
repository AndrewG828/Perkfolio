"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { LoaderCircle, LocateFixed } from "lucide-react";
import type { Airport } from "@/shared/data/types";
import { cn } from "@/shared/lib/format";
import { airportFor, howFar, usesMiles, type AirportAway } from "@/shared/lib/nearest-airport";
import { askPhone, handOver, LONGEST_KEPT_MS, onLeavingApp } from "./phone-location";

export function FindMyAirport({ airports, carry, onNavy }: { airports: readonly Airport[]; carry: string; onNavy: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [near, setNear] = useState<AirportAway[]>([]);
  const latestRequest = useRef(0);

  useLayoutEffect(() => {
    const requests = latestRequest;
    const forgetWhenPageIsHidden = () => {
      requests.current++;
      setBusy(false);
      setProblem(null);
      setNear([]);
    };
    return forgetWhenPageIsHidden;
  }, []);

  const holdsLocation = busy || near.length > 0;
  useEffect(() => {
    if (!holdsLocation) return;
    const forget = () => {
      latestRequest.current++;
      setBusy(false);
      setNear([]);
      setProblem("Your location was cleared. Tap the button to use it again.");
    };
    const stopListening = onLeavingApp(() => flushSync(forget));
    const timer = window.setTimeout(forget, LONGEST_KEPT_MS);
    return () => {
      stopListening();
      window.clearTimeout(timer);
    };
  }, [holdsLocation]);

  const start = () => {
    if (busy) return;
    const request = ++latestRequest.current;
    setBusy(true);
    setProblem(null);
    setNear([]);
    askPhone(
      (fix) => {
        if (request !== latestRequest.current) return;
        const found = airportFor(fix, airports);
        if ("at" in found) {
          handOver(found.at.code, fix);
          router.push(`/lounges/${found.at.code}${carry}`);
          return;
        }
        setBusy(false);
        setNear(found.near);
      },
      (why) => {
        if (request !== latestRequest.current) return;
        setBusy(false);
        setProblem(`${why} Type your airport instead.`);
      },
    );
  };

  const Icon = busy ? LoaderCircle : LocateFixed;
  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={start}
        aria-busy={busy}
        className={cn(
          "inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-md border px-4 text-base font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 sm:w-auto",
          onNavy ? "border-white/40 bg-white/10 text-white hover:bg-white/20 focus-visible:outline-white" : "border-brand bg-white text-brand hover:bg-sky focus-visible:outline-brand",
        )}
      >
        <Icon className={cn("h-[18px] w-[18px]", busy && "animate-spin")} aria-hidden />
        {busy ? "Finding your airport…" : "Use my location"}
      </button>
      <div aria-live="polite" className={cn("text-sm", onNavy ? "text-white" : "text-ink-2")}>
        {problem && <p className="mt-2">{problem}</p>}
        {near.length > 0 && (
          <>
            <p className="mt-3">{near.length > 1 ? "Which airport? These are closest to you:" : "The closest airport with lounges:"}</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {near.map(({ airport, km }) => (
                <li key={airport.code}>
                  <Link
                    href={`/lounges/${airport.code}${carry}`}
                    prefetch={false}
                    className="inline-flex min-h-11 items-center gap-2 rounded-md border border-line bg-white px-3 text-sm text-ink-2 hover:bg-sky"
                  >
                    <strong className="text-navy">{airport.code}</strong> {howFar(km, usesMiles(airport))}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
