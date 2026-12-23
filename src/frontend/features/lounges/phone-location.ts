import type { Fix } from "@/shared/lib/nearest-airport";

const HANDED_OVER_FOR_MS = 60_000;
export const LONGEST_KEPT_MS = 15 * 60_000;

export function onLeavingApp(forget: () => void): () => void {
  const whenHidden = () => {
    if (document.visibilityState === "hidden") forget();
  };
  document.addEventListener("visibilitychange", whenHidden);
  window.addEventListener("pagehide", forget);
  return () => {
    document.removeEventListener("visibilitychange", whenHidden);
    window.removeEventListener("pagehide", forget);
  };
}

export function askPhone(onFix: (fix: Fix) => void, onProblem: (why: string) => void) {
  if (!("geolocation" in navigator)) return onProblem("Your browser can't share your location.");
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => onFix({ lat: coords.latitude, lon: coords.longitude, accuracyMeters: coords.accuracy }),
    (e) => onProblem(e.code === e.PERMISSION_DENIED ? "Location is turned off for this site." : "Your location isn't available right now."),
    { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 },
  );
}

let handedOver: { code: string; fix: Fix; until: number; stopWaiting: () => void } | null = null;

function dropHandedOver() {
  handedOver?.stopWaiting();
  handedOver = null;
}

export function handOver(code: string, fix: Fix) {
  dropHandedOver();
  const timer = setTimeout(dropHandedOver, HANDED_OVER_FOR_MS);
  const stopListening = onLeavingApp(dropHandedOver);
  const stopWaiting = () => {
    clearTimeout(timer);
    stopListening();
  };
  handedOver = { code, fix, until: Date.now() + HANDED_OVER_FOR_MS, stopWaiting };
}

export function takeHandedOver(code: string): Fix | null {
  const taken = handedOver;
  dropHandedOver();
  return taken?.code === code && Date.now() < taken.until ? taken.fix : null;
}
