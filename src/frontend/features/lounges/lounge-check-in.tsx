import { ExternalLink, QrCode, Zap } from "lucide-react";
import { cn } from "@/shared/lib/format";
import type { AmexCheckIn, CheckIn } from "@/shared/lib/lounge-check-in";

const NEW_TAB = { target: "_blank", rel: "noopener noreferrer" };

export const AmexAppButton = ({ appUrl, className }: { appUrl: string; className?: string }) => (
  <a href={appUrl} className={cn("btn-primary hidden w-full pointer-coarse:inline-flex", className)}>
    <QrCode className="h-4 w-4 shrink-0" aria-hidden /> Check in with the Amex app
  </a>
);

export function LoungeCheckIn({ checkIn, cardsChecked, className }: { checkIn: CheckIn; cardsChecked: boolean; className?: string }) {
  if (checkIn.by === "delta") return <SkyClubTip appUrl={checkIn.appUrl} className={className} />;
  const { appUrl, webUrl, opens, cards } = checkIn;
  return (
    <div className={cn(!webUrl && "hidden pointer-coarse:block", className)}>
      <AmexAppButton appUrl={appUrl} />
      {webUrl && (
        <a href={webUrl} {...NEW_TAB} className="btn-primary w-full pointer-coarse:hidden">
          <QrCode className="h-4 w-4 shrink-0" aria-hidden /> Check in on the Amex website <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </a>
      )}
      <p className="mt-1.5 text-xs leading-snug text-ink-2">
        {!cardsChecked && `For ${cards}. `}
        {opens && `Opens ${opens}. `}
        {webUrl ? (
          <>
            Your entry code lasts 10 minutes, so wait until you&apos;re past security and close by. If it&apos;s full, you join the waitlist instead.
            <span className="hidden pointer-coarse:inline">
              {" "}
              No app?{" "}
              <a href={webUrl} {...NEW_TAB} className="link">
                Check in on the web
              </a>
            </span>
          </>
        ) : (
          "You get a code to show at the desk. No app? Show your card there instead."
        )}
      </p>
    </div>
  );
}

const SkyClubTip = ({ appUrl, className }: { appUrl: string; className?: string }) => (
  <p className={cn("flex items-start gap-1.5 text-[13px] leading-snug text-ink-2", className)}>
    <Zap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" aria-hidden />
    <span>
      Get in faster: save your card in the{" "}
      <a href={appUrl} {...NEW_TAB} className="link">
        Fly Delta app
      </a>
      , under My Wallet, then Saved Payment Methods. It also shows how busy each Sky Club is.
    </span>
  </p>
);

export function CheckInLinks({ checkIn, place, className }: { checkIn: AmexCheckIn; place: string; className?: string }) {
  const { appUrl, webUrl } = checkIn;
  const at = <span className="sr-only"> at {place}</span>;
  return (
    <>
      <a href={appUrl} className={cn("hidden pointer-coarse:inline-flex", className)}>
        <QrCode className="h-3.5 w-3.5" aria-hidden /> Check in with the Amex app{at}
      </a>
      {webUrl && (
        <a href={webUrl} {...NEW_TAB} className={cn("inline-flex", className)}>
          <QrCode className="h-3.5 w-3.5 pointer-coarse:hidden" aria-hidden /> Check in<span className="hidden pointer-coarse:inline"> on the web</span>{at}
        </a>
      )}
    </>
  );
}
