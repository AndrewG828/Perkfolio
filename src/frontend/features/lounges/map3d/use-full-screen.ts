import { useEffect, useRef, type RefObject } from "react";

const STOPS = 'a[href], button:not(:disabled), [tabindex="0"]';

/**
 * While the map covers the page (`on`): the page behind it stays put, Tab goes round inside it, and Escape leaves it.
 * Afterwards the focus is on the button that opened it.
 */
export function useFullScreen(on: boolean, box: RefObject<HTMLElement | null>, button: RefObject<HTMLElement | null>, leave: () => void) {
  const onLeave = useRef(leave);
  useEffect(() => {
    onLeave.current = leave;
  });
  useEffect(() => {
    if (!on) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const opener = button.current;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onLeave.current();
      if (e.key !== "Tab" || !box.current) return;
      const stops = [...box.current.querySelectorAll<HTMLElement>(STOPS)].filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden");
      const at = stops.indexOf(document.activeElement as HTMLElement);
      const end = e.shiftKey ? at <= 0 : at < 0 || at === stops.length - 1;
      if (!end) return;
      e.preventDefault();
      stops[e.shiftKey ? stops.length - 1 : 0]?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = before;
      window.removeEventListener("keydown", onKey);
      opener?.focus({ preventScroll: true });
    };
  }, [on, box, button]);
}
