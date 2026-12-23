import { useEffect, useRef, type RefObject } from "react";

const TAB_STOPS = 'a[href], button:not(:disabled), [tabindex="0"]';

export function useFullScreen(on: boolean, box: RefObject<HTMLElement | null>, openedBy: RefObject<HTMLElement | null>, leave: () => void) {
  const onLeave = useRef(leave);
  useEffect(() => {
    onLeave.current = leave;
  });
  useEffect(() => {
    if (!on) return;
    const pageOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const opener = openedBy.current;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onLeave.current();
      if (e.key !== "Tab" || !box.current) return;
      const stops = [...box.current.querySelectorAll<HTMLElement>(TAB_STOPS)].filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden");
      const at = stops.findIndex((el) => el === document.activeElement);
      const leavesTheMap = e.shiftKey ? at <= 0 : at < 0 || at === stops.length - 1;
      if (!leavesTheMap) return;
      e.preventDefault();
      stops[e.shiftKey ? stops.length - 1 : 0]?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = pageOverflow;
      window.removeEventListener("keydown", onKey);
      opener?.focus({ preventScroll: true });
    };
  }, [on, box, openedBy]);
}
