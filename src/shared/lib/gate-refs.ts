import type { ParsedGate } from "./wayfinding";

/**
 * Gate labels on the maps. OpenStreetMap writes them every which way, and one label can stand for several gates: "C15 /
 * C16", "10 - 11", "A1A-D", "D32/F32" (a door for domestic and U.S. flights). The maps keep them as "C15/C16", "10-11"
 * and "A1A-D".
 */
const PART = /^([A-Z]{0,2})(\d{1,3})[A-Z]{0,2}(?:-(?:[A-Z]|([A-Z]{0,2})(\d{1,3})[A-Z]?))?$/;

/** A gate's label as the maps keep it, or null for one that isn't a gate's number ("Lounge B11", "TC"). */
export function gateRef(raw: string): string | null {
  const ref = raw
    .normalize("NFKC")
    .toUpperCase()
    .replace(/^\s*GATES?\b/, "")
    .replace(/\s+/g, "")
    .replace(/[;,+&]/g, "/")
    .replace(/[~–—]/g, "-")
    // "A-13" and "34-A" are one gate each.
    .replace(/(^|\/)([A-Z]{1,2})-(?=\d)/g, "$1$2")
    .replace(/(\d)-([A-Z])(?=\/|$)/g, "$1$2")
    // Runs in maps built before the hyphen was kept: "A1AD", "G11G12".
    .replace(/^([A-Z]{0,2}\d{1,3}[A-Z])([A-Z])$/, "$1-$2")
    .replace(/^([A-Z]{1,2}\d{1,3})([A-Z]{1,2}\d{1,3})$/, "$1-$2")
    // "C15/C15A/C15B" is C15; "A41A/A41B" is "A41A/B".
    .replace(/(^|\/)([A-Z]{0,2}\d{1,3})(?:\/\2[A-Z])+(?=\/|$)/g, "$1$2")
    .replace(/(^|\/)([A-Z]{0,2}\d{1,3})([A-Z])\/\2([A-Z])(?=\/|$)/g, "$1$2$3/$4");
  return gatesNamed(ref).length ? ref : null;
}

const named = new Map<string, ParsedGate[]>();

/** The gates a label stands for: C15 and C16 for "C15/C16", 10 and 11 for "10-11", A1 for "A1A-D". */
export function gatesNamed(ref: string): ParsedGate[] {
  const hit = named.get(ref);
  if (hit) return hit;
  let out: ParsedGate[] = [];
  let prefix = "";
  for (const part of ref.split(/[/,;]/)) {
    const m = PART.exec(part);
    if (!m) {
      // Another door of the gate before it ("10A/B"); anything else isn't a gate.
      if (out.length && /^[A-Z]$/.test(part)) continue;
      out = [];
      break;
    }
    prefix = m[1] || prefix;
    const from = Number(m[2]);
    const to = m[4] && (!m[3] || m[3] === prefix) ? Math.min(Number(m[4]), from + 30) : from;
    for (let number = from; number <= Math.max(from, to); number++) {
      const label = `${prefix}${number}`;
      if (!out.some((g) => g.label === label)) out.push({ prefix, number, label });
    }
  }
  named.set(ref, out);
  return out;
}

/** The (first) gate a label names, as signs write it: "B22" for "B22A", "C15" for "C15/C16". */
export const gateName = (ref: string): string => gatesNamed(ref)[0]?.label ?? ref;

/** True if a label covers this gate ("C15/C16" covers C16, "E38A" covers E38, "10-11" covers 11). */
export const refCovers = (ref: string, label: string): boolean => ref === label || gatesNamed(ref).some((g) => g.label === label);

/** A label to show: runs with a dash ("A1A–D"). */
export const gateText = (ref: string): string => ref.replace(/-/g, "–");
