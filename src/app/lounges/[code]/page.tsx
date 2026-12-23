import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { airportNav } from "@/shared/data/airport-nav";
import { airports } from "@/shared/data/lounges";
import { airportPhoto } from "@/shared/data/points";
import { airportByCode, loungeCountByAirport } from "@/shared/lib/lounge-directory";
import { AirportView } from "@/frontend/features/lounges/airport-view";
import { AirportPhoto } from "@/frontend/features/lounges/airport-photo";

// An unknown id must answer 404 on its first request too: wait for the complete static page (which calls notFound())
// instead of streaming the route's shell with a 200 first (ISR with Cache Components serves unlisted params that way).
export const ensureStatic = "navigation";

export function generateStaticParams() {
  return airports.filter((a) => loungeCountByAirport[a.code]).map((a) => ({ code: a.code }));
}

export async function generateMetadata({ params }: PageProps<"/lounges/[code]">): Promise<Metadata> {
  const { code } = await params;
  const a = airportByCode.get(code.toUpperCase());
  if (!a || !loungeCountByAirport[a.code]) return { title: "Page not found" };
  return {
    title: `${a.code} lounges`,
    description: `${loungeCountByAirport[a.code] === 1 ? "The lounge" : `The ${loungeCountByAirport[a.code]} lounges`} at ${a.name} on a 3D map: the closest to your gate, the way there, and which ones your cards get you into.`,
  };
}

export default async function AirportPage({ params }: PageProps<"/lounges/[code]">) {
  const { code: raw } = await params;
  const code = raw.toUpperCase();
  const airport = airportByCode.get(code);
  if (!airport || !loungeCountByAirport[code]) notFound();
  const photo = airportPhoto(code);

  return (
    <>
      <section className="relative overflow-hidden bg-navy text-white">
        <div className="absolute inset-0" style={{ background: "radial-gradient(60% 180% at 92% 0%, #0a5fc2 0%, transparent 62%)" }} />
        <div className="relative mx-auto flex w-full max-w-[1440px] items-start gap-1.5 px-3 py-3.5 sm:px-5 lg:px-7 lg:py-6 lg:[@media(max-height:800px)]:py-2.5">
          <Link href="/lounges" className="grid h-9 w-7 shrink-0 place-items-center rounded-md text-white/80 hover:bg-white/10 hover:text-white lg:h-11" aria-label="All airports" title="All airports">
            <ChevronLeft className="h-5 w-5" aria-hidden />
          </Link>
          <div className="min-w-0 lg:flex lg:flex-wrap lg:items-baseline lg:gap-x-4">
            <h1 className="text-[26px] leading-9 font-semibold tracking-tight lg:text-[34px] lg:leading-11">
              {airport.code} lounges <span className="font-normal text-white/70">· {loungeCountByAirport[code]}</span>
            </h1>
            <p className="truncate text-sm text-white/80 lg:text-lg">
              {airport.name}, {airport.city}
            </p>
          </div>
        </div>
      </section>
      <Suspense fallback={<div className="container-page min-h-svh py-16"><div className="panel h-96 animate-pulse bg-canvas" /></div>}>
        <AirportView code={code} nav={airportNav[code] ?? null} photo={photo && <AirportPhoto photo={photo} />} />
      </Suspense>
    </>
  );
}
