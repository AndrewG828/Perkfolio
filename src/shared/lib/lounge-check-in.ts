import { loungeCheckIn } from "@/shared/data/travel/lounge-check-in";
import type { Lounge } from "@/shared/data/types";
import type { LoungeAccessGrant } from "./lounge-access";

export interface AmexCheckIn {
  by: "amex";
  appUrl: string;
  webUrl: string | null;
  opens: string | null;
  cards: string;
}

export interface SkyClubCheckIn {
  by: "delta";
  appUrl: string;
}

export type CheckIn = AmexCheckIn | SkyClubCheckIn;

const FLY_DELTA_APP = "https://www.delta.com/app";

function opensBeforeFlight(lounge: Lounge, minutes: number | undefined): string | null {
  if (minutes) return `${minutes} minutes before your flight`;
  return lounge.network === "centurion" ? "3 hours before your flight, or 5 before a connecting one" : null;
}

function amexCheckIn(lounge: Lounge, cardIds: string[] | "any card"): AmexCheckIn | null {
  const amex = loungeCheckIn.amex[lounge.id];
  const isPlatinumOnly = lounge.network === "escape";
  const hasPlatinum = cardIds === "any card" || cardIds.some((id) => loungeCheckIn.cardsAtEscapeLounges.includes(id));
  if (!amex || (isPlatinumOnly && !hasPlatinum)) return null;
  return {
    by: "amex",
    appUrl: `amexapp://loungeFinder?${new URLSearchParams({ airport: lounge.airportCode, loungeId: amex.appId })}`,
    webUrl: amex.webPage ? `https://queue.americanexpress.com/web/${amex.webPage}` : null,
    opens: opensBeforeFlight(lounge, amex.minutesBeforeFlight),
    cards: isPlatinumOnly ? "U.S. Platinum cards" : "U.S. Amex cards that get you in",
  };
}

export function checkInFor(lounge: Lounge, grants: LoungeAccessGrant[] | "any card"): CheckIn | null {
  const cardIds = grants === "any card" ? grants : grants.filter((g) => g.via === lounge.network).map((g) => g.card.id);
  if (!cardIds.length) return null;
  return lounge.network === "delta-sky-club" ? { by: "delta", appUrl: FLY_DELTA_APP } : amexCheckIn(lounge, cardIds);
}
