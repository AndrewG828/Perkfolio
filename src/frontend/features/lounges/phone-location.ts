import type { Fix } from "@/shared/lib/nearest-airport";

const HANDED_OVER_FOR_MS = 60_000;

export function askPhone(onFix: (fix: Fix) => void, onProblem: (why: string) => void) {
  if (!("geolocation" in navigator)) return onProblem("Your browser can't share your location.");
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => onFix({ lat: coords.latitude, lon: coords.longitude, accuracyMeters: coords.accuracy }),
    (e) => onProblem(e.code === e.PERMISSION_DENIED ? "Location is turned off for this site." : "Your location isn't available right now."),
    { enableHighAccuracy: true, timeout: 12_000, maximumAge: 20_000 },
  );
}

let handedOver: { code: string; fix: Fix; until: number } | null = null;

export function handOver(code: string, fix: Fix) {
  handedOver = { code, fix, until: Date.now() + HANDED_OVER_FOR_MS };
}

export function takeHandedOver(code: string): Fix | null {
  const taken = handedOver;
  handedOver = null;
  return taken?.code === code && Date.now() < taken.until ? taken.fix : null;
}
