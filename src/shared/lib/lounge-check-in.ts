import { loungeCheckIn } from "@/shared/data/travel/lounge-check-in";
import type { Lounge } from "@/shared/data/types";
import type { LoungeAccessGrant } from "./lounge-access";

export interface AmexCheckIn {
  by: "amex";
  appUrl: string;
  webUrl: string | null;
  minutesBeforeFlight: number | null;
}

export interface SkyClubCheckIn {
  by: "delta";
  appUrl: string;
}

export type CheckIn = AmexCheckIn | SkyClubCheckIn;

const FLY_DELTA_APP = "https://www.delta.com/app";

function amexCheckIn(lounge: Lounge): AmexCheckIn | null {
  const amex = loungeCheckIn.amex[lounge.id];
  if (!amex) return null;
  return {
    by: "amex",
    appUrl: `amexapp://loungeFinder?${new URLSearchParams({ airport: lounge.airportCode, loungeId: amex.appId })}`,
    webUrl: amex.webPage ? `https://queue.americanexpress.com/web/${amex.webPage}` : null,
    minutesBeforeFlight: amex.minutesBeforeFlight ?? null,
  };
}

export function checkInFor(lounge: Lounge, grants: LoungeAccessGrant[] | "any card"): CheckIn | null {
  const entersWithItsOwnCard = grants === "any card" || grants.some((g) => g.via === lounge.network);
  if (!entersWithItsOwnCard) return null;
  return lounge.network === "delta-sky-club" ? { by: "delta", appUrl: FLY_DELTA_APP } : amexCheckIn(lounge);
}
