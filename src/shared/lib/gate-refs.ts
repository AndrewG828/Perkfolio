import type { ParsedGate } from "./wayfinding";

const LETTER_HYPHEN_NUMBER = /(^|\/)([A-Z]{1,2})-(?=\d)/g;
const NUMBER_HYPHEN_LETTER = /(\d)-([A-Z])(?=\/|$)/g;
const DOORS_WITHOUT_HYPHEN = /^([A-Z]{0,2}\d{1,3}[A-Z])([A-Z])$/;
const GATES_WITHOUT_HYPHEN = /^([A-Z]{1,2}\d{1,3})([A-Z]{1,2}\d{1,3})$/;
const GATE_THEN_ITS_DOORS = /(^|\/)([A-Z]{0,2}\d{1,3})(?:\/\2[A-Z])+(?=\/|$)/g;
const TWO_DOORS_OF_ONE_GATE = /(^|\/)([A-Z]{0,2}\d{1,3})([A-Z])\/\2([A-Z])(?=\/|$)/g;

export function gateRef(raw: string): string | null {
  const ref = raw
    .normalize("NFKC")
    .toUpperCase()
    .replace(/^\s*GATES?\b/, "")
    .replace(/\s+/g, "")
    .replace(/[;,+&]/g, "/")
    .replace(/[~–—]/g, "-")
    .replace(LETTER_HYPHEN_NUMBER, "$1$2")
    .replace(NUMBER_HYPHEN_LETTER, "$1$2")
    .replace(DOORS_WITHOUT_HYPHEN, "$1-$2")
    .replace(GATES_WITHOUT_HYPHEN, "$1-$2")
    .replace(GATE_THEN_ITS_DOORS, "$1$2")
    .replace(TWO_DOORS_OF_ONE_GATE, "$1$2$3/$4");
  return gatesNamed(ref).length ? ref : null;
}

const GATE_OR_RUN = /^([A-Z]{0,2})(\d{1,3})[A-Z]{0,2}(?:-(?:[A-Z]|([A-Z]{0,2})(\d{1,3})[A-Z]?))?$/;
const MAX_RUN_SPAN = 30;
const cache = new Map<string, ParsedGate[]>();

export function gatesNamed(ref: string): ParsedGate[] {
  const cached = cache.get(ref);
  if (cached) return cached;
  let gates: ParsedGate[] = [];
  let prefix = "";
  for (const part of ref.split(/[/,;]/)) {
    const isAnotherDoor = gates.length > 0 && /^[A-Z]$/.test(part);
    if (isAnotherDoor) continue;
    const [isGate, ownPrefix, first, lastPrefix, last] = GATE_OR_RUN.exec(part) ?? [];
    if (!isGate) {
      gates = [];
      break;
    }
    prefix = ownPrefix || prefix;
    const from = Number(first);
    const isRun = last && (!lastPrefix || lastPrefix === prefix);
    const to = isRun ? Math.min(Number(last), from + MAX_RUN_SPAN) : from;
    for (let number = from; number <= Math.max(from, to); number++) {
      const label = `${prefix}${number}`;
      if (!gates.some((g) => g.label === label)) gates.push({ prefix, number, label });
    }
  }
  cache.set(ref, gates);
  return gates;
}

export const gateName = (ref: string): string => gatesNamed(ref)[0]?.label ?? ref;

export const refCovers = (ref: string, label: string): boolean => ref === label || gatesNamed(ref).some((g) => g.label === label);

export const gateText = (ref: string): string => ref.replace(/-/g, "–");
