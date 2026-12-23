import type { ParsedGate } from "./wayfinding";

const PART = /^([A-Z]{0,2})(\d{1,3})[A-Z]{0,2}(?:-(?:[A-Z]|([A-Z]{0,2})(\d{1,3})[A-Z]?))?$/;

export function gateRef(raw: string): string | null {
  const ref = raw
    .normalize("NFKC")
    .toUpperCase()
    .replace(/^\s*GATES?\b/, "")
    .replace(/\s+/g, "")
    .replace(/[;,+&]/g, "/")
    .replace(/[~–—]/g, "-")
    .replace(/(^|\/)([A-Z]{1,2})-(?=\d)/g, "$1$2")
    .replace(/(\d)-([A-Z])(?=\/|$)/g, "$1$2")
    .replace(/^([A-Z]{0,2}\d{1,3}[A-Z])([A-Z])$/, "$1-$2")
    .replace(/^([A-Z]{1,2}\d{1,3})([A-Z]{1,2}\d{1,3})$/, "$1-$2")
    .replace(/(^|\/)([A-Z]{0,2}\d{1,3})(?:\/\2[A-Z])+(?=\/|$)/g, "$1$2")
    .replace(/(^|\/)([A-Z]{0,2}\d{1,3})([A-Z])\/\2([A-Z])(?=\/|$)/g, "$1$2$3/$4");
  return gatesNamed(ref).length ? ref : null;
}

const named = new Map<string, ParsedGate[]>();

export function gatesNamed(ref: string): ParsedGate[] {
  const hit = named.get(ref);
  if (hit) return hit;
  let out: ParsedGate[] = [];
  let prefix = "";
  for (const part of ref.split(/[/,;]/)) {
    const m = PART.exec(part);
    if (!m) {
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

export const gateName = (ref: string): string => gatesNamed(ref)[0]?.label ?? ref;

export const refCovers = (ref: string, label: string): boolean => ref === label || gatesNamed(ref).some((g) => g.label === label);

export const gateText = (ref: string): string => ref.replace(/-/g, "–");
