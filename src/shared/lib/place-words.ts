/**
 * Reads what a traveler types about where they are ("T4", "gate b 22", "haven't cleared security at terminal 4") into
 * the names, gates and words in it, and which side of security it puts them on. place-search.ts finds those at an
 * airport. What a word means depends on the airport ("C1" is a concourse in Newark and a gate in Denver), so the reader
 * is told what things are called there.
 */

export type TypeWord = "terminal" | "concourse" | "pier" | "satellite" | "airside";

/** "Terminal 4", "concourse B", or a bare "B" or "5" (no type). */
export interface Name {
  kind: "name";
  type: TypeWord | null;
  des: string;
  /** The gate it could be as well: a bare "5" is Terminal 5 or gate 5, and "5b" Terminal 5 or gate B5. */
  gate?: string;
}
export interface Gate {
  kind: "gate";
  label: string;
  /** Only a number, which may be something else's: "delta 456". */
  bare?: boolean;
}
/** A word that may be in a place's name: "bradley", "satellite", "centurion". */
export interface Word {
  kind: "word";
  word: string;
  /** It's the last one, so it may be half typed ("brad"). */
  last?: boolean;
}
export type Thing = Name | Gate | Word;

export interface Query {
  /** In the order typed: people say where they are first, then what it's near. */
  things: Thing[];
  /** They haven't gone through security. */
  landside: boolean;
  /** They mean a lounge: "delta lounge", not only "delta". */
  lounge: boolean;
}

/** What the places at one airport are called. */
export interface Here {
  /** The letters and numbers of its terminals and concourses: "4", "b", "2e", "c1". */
  names: ReadonlySet<string>;
  /** A terminal's number with its concourse's letter: "4b" for Terminal 4, Concourse B. */
  halls: ReadonlySet<string>;
  /** The letters its gates start with. Where one is T (Atlanta), "T4" is a gate. */
  prefixes: ReadonlySet<string>;
  /** Whether a gate here has this number, with or without a letter. */
  hasGate: (number: string) => boolean;
  /** The other words in its places' names: "bradley", "satellite". */
  words: ReadonlySet<string>;
  /** The words after a lone A in them ("Terminal A-West"), so "a west" is the letter and "a Starbucks" isn't. */
  afterA: ReadonlySet<string>;
  /** The words and numbers in its lounges' names: "capital", "one", "no1", "41". */
  lounges: ReadonlySet<string>;
  /** Its own code ("jfk"), which says nothing about where in it they are. */
  code?: string;
}

/** A lookup by word, written the other way round: what it means, then the words for it. */
const table = <T extends string>(groups: Record<T, string>): ReadonlyMap<string, T> =>
  new Map((Object.entries(groups) as [T, string][]).flatMap(([meaning, words]) => words.split(" ").map((w): [string, T] => [w, meaning])));
const list = (...lines: string[]) => new Set(lines.join(" ").split(" "));

const TYPE_WORDS = table({
  terminal: "terminal terminals term tml trml terminale aerogare",
  concourse: "concourse concourses conc con",
  pier: "pier piers",
  satellite: "satellite satellites sat",
  gate: "gate gates gt puerta puertas porte portes",
  // Orlando's concourses are Airside 1 to 4.
  airside: "airside airsides",
});
const NUMBER_WORDS = table({ 1: "one uno", 2: "two ii dos deux", 3: "three iii tres trois", 4: "four iv cuatro quatre", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten", 11: "eleven", 12: "twelve" });
/** Short forms, and the Spanish and French of some airports here. */
const SAME_AS = table({
  through: "thru",
  international: "intl internacional internacionales internationale internationaux",
  baggage: "luggage",
  domestic: "nacional nacionales",
  security: "seguridad securite",
  arrivals: "llegadas arrivees",
  departures: "salidas partidas departs",
  before: "antes avant",
  after: "despues apres",
});
/** Words that say nothing about which place it is. */
const SMALL = list(
  "i im ive ill am is are was be been we were our my me you it its this that there here where what which who how so please hi hello",
  "at in on to from of off by for with or and the no not yet still just now currently right already have havent has hasnt had",
  "go going gone got get getting headed heading want need find looking close closest nearest next near nearby beside between",
  "around across opposite front behind inside located standing sitting waiting arriving arrived arrival landing landed boarding",
  "departing departure departures leaving flying connecting connection transfer transit layover stopover delayed stuck",
  "after past passed through cleared clear beyond post side area wing",
);
/** The same, but things: "a flight" is any flight, where "a side" is Concourse A's. */
const PLAIN_THINGS = list("airport flight flights lounge lounges plane");
/** Other things there's one of everywhere: "a bar near gate 12" isn't in Concourse A, where "A restrooms" is. */
const THINGS = list("bar pub restaurant cafe coffee shop store kiosk restroom bathroom toilet seat table bench window desk counter bus shuttle train quiet smoking");
/** What follows the letter of a concourse for a part of it: "A west", "the A north end". */
const PARTS = list("north south east west northern southern eastern western center central main end middle");
/** Words that mean the lounge itself. An airline's name alone ("delta") may as well be its gates. */
const LOUNGE_WORDS = list("lounge lounges club clubs theclub clubhouse suites amex centurion sapphire capital admirals aspire escape plaza");
/** Words worth knowing when they're misspelled, besides the airport's own names. */
const OFTEN_MISSPELLED = list("terminal concourse satellite security checkpoint arrivals baggage parking outside before through international domestic");

/** Times, waits and who's with them, whose numbers aren't gates. */
const COUNTS = new RegExp(
  [
    /\b\d{1,2}[:.]\d{2}(?:\s*[ap]\.?m)?\b/, // "5:30", "5.30 pm"
    /\b\d{1,2}\s*(?:[ap]\.?m|o\W?clock)\b/, // "5pm", "5 o'clock"
    /\b\d\d?h\d\d\b/, // "2h30"
    /\b\d+(?:\.\d+)?[\s-]*(?:more )?(?:min(?:ute)?s?|h(?:ou)?rs?|days?)\b(?! suites)/, // "20 min", "2 more hours", but not "gate 16 Minute Suites"
    /\bwith \d+ [a-z]+/, // "with 3 friends"
    /\b\d+ of us\b/,
  ]
    .map((r) => r.source)
    .join("|"),
  "gi",
);
/** What else is counted: "5 gates from B22", "2 adults". */
const COUNTED = list("gates people adults kids children passengers bags friends stops");
/** Other things that go by a number or a letter: "door 3", "row F". */
const NUMBERED = /\b(door|exit|desk|counter|belt|carousel|claim|lane|zone|platform|station|seat|row|aisle|group|lot|flight) \d{1,4}[a-z]?\b|\b(row|aisle|group|lot|seat) [a-z]\b/g;
/** Airlines' codes, as a flight's number has them: "UA 123". */
const AIRLINE_CODES = list("aa ac af ai as av ay az ba br ca cm cx cz dl ei ek ey ha ib jl ke kl lh lx mu nh nk nz os oz qf qr sk sn sq sv tk tp ua va vn vs vy wn ws");
/** Those that may be a gate as well: B6 is JetBlue only with a long number after it. */
const CODES_LIKE_GATES = list("b6 f9 g4");
/** "Gate number 14", "my gate is b 14". */
const LINKED = new RegExp(`\\b(gates?|terminal|concourse|pier) (?:(?:is|at|number|no|nr) )+(?=[a-z]{0,2} ?\\d|[b-z]\\b|(?:${[...NUMBER_WORDS.keys()].join("|")})\\b)`, "g");

const CHECKPOINT = "(?:security|tsa|check ?point|pre ?check|clear lane|screening|passport control|immigration|customs)";
/** A few words between two that belong together ("past the south security checkpoint"), none of them starting something new. */
const BETWEEN = "(?: (?!(?:by|near|at|to|for|from|before|and|or|not|check|in)\\b)\\w+){0,4}";
const NOT_DONE = "(?:not|never|havent|hasnt|didnt|cant|cannot|couldnt|yet to|about to|before|going to|gonna|need to|needs to|have to|has to|trying to|waiting to|ready to)";
/** What may come between those and "through": "haven't (yet been) through", "about to (go) through". */
const GOING = "(?: (?:i|we|yet|been|be|gone|going|go|got|gotten|get|getting|make it|made it|even|quite|fully|to))*";
/** Not before "customs": coming from abroad, you're outside again after it. (Before a flight to the U.S. it's "U.S. customs".) */
const NO_CUSTOMS = "(?!(?: the| going| clearing| passing| through| immigration and)* customs\\b)";
const ALWAYS_BEFORE = [
  ...["landside", "public side", "check ?in", "checking in", "(?:check|drop)(?:p?ing)?(?: off)? (?:my |our )?(?:bags?|baggage)", "curb(?:side)?", "kerb(?:side)?", "drop ?off", "pick ?up"],
  ...["ticketing", "ticket counters?", "ticket hall", "front doors?", "bags? (?:claim|drop|check)", "baggage (?:claim|reclaim|drop|hall|area|belt|carousel)"],
  ...["arrivals", "arrival (?:hall|level|area)", "parking", "car park", "garage"],
  ...["rental cars?", "car rental", "taxi", "uber", "lyft", "rideshare", "airtrain", "presecurity", `(?:before|pre|outside)${BETWEEN} ${CHECKPOINT}`],
];
/** Unless there's a gate or a lounge with it: those are past security, whatever they're near. */
const MOSTLY_BEFORE = [CHECKPOINT, "before", "pre", "outside", "entrance", "lobby", "subway", "in front of(?= (?:terminal \\w+|t ?(?:\\d\\w?|[a-g]))$)"];
const any = (parts: readonly string[], flags = "") => new RegExp(`\\b(?:${parts.join("|")})\\b`, flags);

/** Which side of security the words put you on. The first that fits counts: "not through yet" has "through" in it too. */
const SIDES: readonly [RegExp, "before" | "past"][] = [
  // "After going through security", which has "going through" in it.
  [new RegExp(`\\bafter (?:i |we )?(?:go|going|went|get|getting|got|clearing|passing)\\b${NO_CUSTOMS}`), "past"],
  // "Not through yet", "haven't cleared TSA", but not "just before gate 12, past the food court".
  [new RegExp(`\\b${NOT_DONE}${GOING} (?:through|clear|cleared|clearing|airside|checked in)\\b(?! (?:the )?(?:gate|[a-z]{0,2} ?\\d))`), "before"],
  // "Not past security", "going through the checkpoint".
  [new RegExp(`\\b(?:${NOT_DONE}${GOING} (?:past|pass|passed|in|inside)|go(?:ing)? through)${BETWEEN} ${CHECKPOINT}\\b`), "before"],
  // "Past security", "inside security", "the other side of passport control".
  [new RegExp(`\\b(?:after|past|passed|through|cleared|beyond|behind|inside|post|done with|other side of)${NO_CUSTOMS}${BETWEEN} ${CHECKPOINT}\\b`), "past"],
  [/\bpostsecurity\b|\bairside\b(?! \d)/, "past"],
  [any(ALWAYS_BEFORE), "before"],
];
const MOSTLY = any(MOSTLY_BEFORE);
const STATIONS = ["(?:train|tube|metro|rail|railway) station"];
const STATION = any(STATIONS);
const SIDE_WORDS = any([...ALWAYS_BEFORE, ...MOSTLY_BEFORE, ...STATIONS], "g");
/** "At a security checkpoint": any one, where "A security" is Concourse A's. */
const A_CHECKPOINT = new RegExp(`\\b(at|by|near|in|to|through|past|outside) a (?=${CHECKPOINT})`, "g");
/** "Checkpoint 2": its own number, unless a terminal has it too ("security 4"). */
const CHECKPOINT_NUMBER = /\b(security|checkpoint|check point|tsa) (\d{1,2})\b/g;
/** "Before my flight" and "before boarding" are times, not a side of security. */
const BEFORE_FLYING = /\bbefore (?=(?:(?:my|our|the|a|i|we) )?(?:next )?(?:flight|board|boarding|departure|takeoff|take off|flying|leaving)\b)/g;

/** Lowercase words and numbers, without accents, punctuation, times or counts. */
export const clean = (s: string) =>
  s
    .replace(COUNTS, " ")
    // French "à 2E" is "at 2E", not a gate A2.
    .replace(/(^|\s)à(?=\s)/gi, "$1at")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    // "T4's" is T4, and "haven’t" is one word.
    .replace(/[’'`´]s\b|[’'`´]/g, "")
    // "U.S." is one word, 1.5 has no gate 5 in it, and "T04" is T4.
    .replace(/\b([a-z])\.(?=[a-z]\b)/g, "$1")
    .replace(/(\d)\.\d\b/g, "$1")
    .replace(/(^|\D)0+(?=\d)/g, "$1")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Puts together what's one name in several words: "non-Schengen", "Level 3" or "3rd floor", "No. 1", "The Club". */
const joined = (s: string) =>
  s
    .replace(/\bthe club\b/g, "theclub")
    .replace(/\bamerican express\b/g, "amex")
    // Atlanta's Plane Train has all its stations past security, unlike the train to the city.
    .replace(/\bplane train\b/g, "planetrain")
    .replace(/\bnon (?=\w)|\bn[on] (?=schengen)/g, "non")
    .replace(/\b(?:level|floor) (\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th) (?:level|floor)\b/g, (_, after, before) => `level${after ?? before}`)
    .replace(/\bno (?=\d\b)/g, "no");

/** The words of a name in our data, as the reader would read them. */
export const nameWords = (text: string) => joined(clean(text)).split(" ").filter(Boolean);
export const isSmall = (word: string) => SMALL.has(word) || PLAIN_THINGS.has(word);
export const isType = (word: string) => TYPE_WORDS.has(word);

const LETTER = /^[a-z]$/;
const NUMBER = /^\d{1,3}[a-z]?$/;
/** "B22"; a letter after the number is on some gates' signs ("D18B"). */
const LETTERED = /^[a-z]{1,2}\d{1,3}[a-z]?$/;

/** How many slips of the finger two words are apart: a letter missing, extra or wrong, or two swapped. */
function slips(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i || j));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

/**
 * The word a misspelled one is meant to be, or null. Words under `shortest` letters are left alone: a slip away, they're
 * another word.
 */
export function respell(typed: string, known: Iterable<string>, shortest = 6): string | null {
  let [best, least]: [string | null, number] = [null, Infinity];
  for (const w of known) {
    const most = w.length < shortest ? 0 : w.length < 8 ? 1 : 2;
    if (Math.abs(w.length - typed.length) > most) continue;
    const n = slips(typed, w);
    if (n <= most && n < least) [best, least] = [w, n];
  }
  return best;
}

/** Puts back the spaces people leave out: "terminal4", "gateb22", "T4B22", "TD22", "skyclub". */
function unglued(t: string): string[] {
  const [, front, back] = /^(t?\d)([a-z]\d{1,3}[a-z]?)$/.exec(t) ?? /^(t[a-g])(\d{1,3}[a-z]?)$/.exec(t) ?? /^([a-z]{3,})(club|lounge|court)$/.exec(t) ?? [];
  if (front) return [front, back];
  const [, word, rest] = /^([a-z]{3,})(\d\w*)$/.exec(t) ?? [];
  if (!word) return [t];
  // "Terminald22" ends in the gate's letter.
  if (TYPE_WORDS.has(word.slice(0, -1)) && !TYPE_WORDS.has(word)) return [word.slice(0, -1), word.slice(-1) + rest];
  return [word, ...unglued(rest)];
}

/** A typed word as it was meant: "secuirty" is security, "gaet 5" is gate 5, "concourseb" is concourse b. */
function meant(t: string, next: string | undefined, here: Here): string {
  const w = SAME_AS.get(t) ?? t;
  const [names, lounges] = [here.words, here.lounges].map((words) => [...words].filter((k) => !/\d/.test(k)));
  const known = [...OFTEN_MISSPELLED, ...names, ...lounges];
  if (w.length < 3 || /\d/.test(w) || isSmall(w) || TYPE_WORDS.has(w) || known.includes(w)) return w;
  if (next === undefined) {
    // The last word may only be half typed yet.
    if (known.some((k) => k.startsWith(w))) return w;
    const [, type, letter] = /^(terminal|concourse|pier|gate)([a-h])$/.exec(w) ?? [];
    if (type) return `${type} ${letter}`;
  } else if (LETTERED.test(next) || NUMBER.test(next) || /^[b-hj-z]$/.test(next)) {
    // "Gate" and "pier" are one slip away from many words ("late"), so only with a gate or a letter after them.
    const short = ["gate", "pier"].find((s) => slips(w, s) === 1);
    if (short) return short;
  }
  // "Noth" is north where a place is called that; as short a word of a lounge's name is too close to others ("train").
  return respell(w, names, 5) ?? respell(w, known) ?? w;
}

/** Reads one kind of thing at `i`, adds it to `said`, and returns how many words it took (0 when it isn't that kind). */
type Rule = (typed: readonly string[], i: number, said: Thing[], here: Here) => number;

const name = (type: TypeWord | null, des: string): Name => ({ kind: "name", type, des });

/** What "B22" is: a gate, unless a concourse here has that name (Newark's C1) or only the letter is a place's. */
function gateNamed(label: string, here: Here): Thing[] {
  if (/[a-z]/.test(label) && here.names.has(label)) return [name(null, label)];
  const [, letter, number] = /^([a-z])(\d{1,3}[a-z]?)$/.exec(label) ?? [];
  if (letter && !here.prefixes.has(letter)) {
    // "Gate T4", where no gate starts with T, is Terminal 4's; "B42" at LaGuardia is Terminal B's gate 42.
    if (letter === "t") return [name("terminal", number)];
    if (here.names.has(letter)) return [name(null, letter), { kind: "gate", label: number }];
  }
  return [{ kind: "gate", label }];
}

/** The type a word stands for, also when it's cut short ("termi 4", or "conco" while typing). */
const typeOf = (t: string) => TYPE_WORDS.get(t) ?? (t.length >= 3 ? (["terminal", "concourse", "satellite", "gate"] as const).find((w) => w.startsWith(t)) : undefined);

const isThing = (word: string) => PLAIN_THINGS.has(word) || THINGS.has(word);

/** Whether "a" is only a word ("at a gate", "by a Starbucks") and not the letter ("I'm in A", "A gates", "a west"). */
function isArticle(typed: readonly string[], i: number, said: readonly Thing[], here: Here): boolean {
  const next = typed[i + 1];
  // Nothing after it takes an article: "A", "A or B", "A 12", "A level 3", "A west", "A near the food court".
  if (next === undefined || LETTER.test(next) || /^(?:level)?\d/.test(next)) return false;
  if (here.afterA.has(next) || PARTS.has(next) || SMALL.has(next)) return false;
  // "Boarding Area A".
  if (/^(?:area|hall|wing|zone|section|building)$/.test(typed[i - 1] ?? "")) return false;
  const type = TYPE_WORDS.get(next);
  // One of a thing has an article, and several don't: "A gates", "A lounges".
  if (next.endsWith("s") && (type || isThing(next.slice(0, -1)))) return false;
  const after = typed.slice(i + 2);
  // "A gate" and "A concourse" are Concourse A's when that's all they say, and "A gate 12" is gate A12.
  if (type === "gate") return !NUMBER.test(after[0] ?? "") && (i > 0 || after.length > 0);
  if (type) return i > 0 && (said.length > 0 || after.some((t) => !isSmall(t)));
  // "A Starbucks" starts with where they are, unless that comes later: "a Starbucks in T4". "At a Starbucks" is any one.
  return i > 0 || isThing(next) || after.some((t) => /\d/.test(t) || LETTER.test(t) || TYPE_WORDS.has(t));
}

/** "3h" is a wait, except in Chicago's Terminal 3, Concourse H. */
const isWait = (t: string, here: Here) => /^\d\d?h$/.test(t) && !here.names.has(t) && !here.halls.has(t);

/**
 * A terminal's number at `i`, with its hall's letter where the airport has those: "4", "2E", "2 e", or "4B" for Terminal
 * 4, Concourse B. Any other letter after it is left over (`suffix`).
 */
function terminalAt(typed: readonly string[], i: number, said: readonly Thing[], here: Here): { names: string[]; used: number; suffix: string } | null {
  const [, digit, letter] = /^(\d)([a-z]?)$/.exec(typed[i] ?? "") ?? [];
  if (!digit || isWait(typed[i], here)) return null;
  const next = typed[i + 1] ?? "";
  const isApart = !letter && LETTER.test(next) && here.names.has(digit + next) && !(next === "a" && isArticle(typed, i + 1, said, here));
  if (isApart) return { names: [digit + next], used: 2, suffix: "" };
  if (!letter || here.names.has(digit + letter)) return { names: [digit + letter], used: 1, suffix: "" };
  if (here.halls.has(digit + letter)) return { names: [digit, letter], used: 1, suffix: "" };
  return { names: [digit], used: 1, suffix: letter };
}

/** "B22"; two letters only where gates have them, as "UA12" is a flight and "No1" a lounge. */
const isLettered = (t: string, here: Here) => LETTERED.test(t) && (!/^[a-z]{2}/.test(t) || here.prefixes.has(t.slice(0, 2)));

/** 1 for a letter at `i` that's the end of the gate before it ("B22 A"), and not a place of its own ("B22, C gates"). */
function suffixAt(typed: readonly string[], i: number): number {
  const [t = "", next = ""] = typed.slice(i);
  return LETTER.test(t) && !TYPE_WORDS.has(next) && !NUMBER.test(next) ? 1 : 0;
}

/** "B22", "b 22", "a 22". */
const readLettered: Rule = (typed, i, said, here) => {
  const [t = "", next = ""] = typed.slice(i);
  const apart = /^[a-z]{1,2}$/.test(t) && t !== "i" && NUMBER.test(next) && !isWait(next, here);
  const label = apart ? t + next : t;
  if (!isLettered(label, here)) return 0;
  said.push(...gateNamed(label, here));
  const used = apart ? 2 : 1;
  return used + suffixAt(typed, i + used);
};

/** "Gate b22", "gate b 22", "gate 22", or "gate B". "Gate" alone says nothing. */
const readGate: Rule = (typed, i, said, here) => {
  if (typeOf(typed[i]) !== "gate") return 0;
  const next = typed[i + 1] ?? "";
  if (NUMBER.test(next)) {
    said.push({ kind: "gate", label: next });
    return 2;
  }
  const lettered = readLettered(typed, i + 1, said, here);
  if (lettered) return 1 + lettered;
  if (!LETTER.test(next) || next === "i") return 1;
  said.push(name(null, next));
  return 2;
};

/**
 * "Terminal 4", "concourse b", "terminal 2 e", "B concourse", or only "terminal". What follows a type word may be a gate:
 * "terminal D22", "terminal 48" (terminals have one digit here), or "south satellite 5" where no place is called 5.
 */
const readType: Rule = (typed, i, said, here) => {
  const type = typeOf(typed[i]);
  if (!type || type === "gate") return 0;
  const next = typed[i + 1] ?? "";
  // "Terminal A satellite, I think".
  if (LETTER.test(next) && (next !== "i" || here.names.has("i"))) {
    said.push(name(type, next));
    return 2;
  }
  const number = terminalAt(typed, i + 1, said, here);
  const isNamed = here.words.has(type === "satellite" ? type : (typed[i - 1] ?? ""));
  if (number && (here.names.has(number.names[0]) || !isNamed)) {
    const [first, ...hall] = number.names;
    said.push(name(type, first), ...hall.map((h) => name(null, h)));
    return 1 + number.used;
  }
  const before = said[said.length - 1];
  if (before?.kind === "name" && before.type === null && before.des === typed[i - 1]) said[said.length - 1] = name(type, before.des);
  else said.push({ kind: "word", word: type });
  return 1;
};

/** "T4", "t 4", "T2E", "TD": a terminal, except where gates start with T (Atlanta). */
const readShort: Rule = (typed, i, said, here) => {
  const t = typed[i];
  if (/^t[a-g]$/.test(t)) {
    said.push(name("terminal", t[1]));
    return 1;
  }
  if (t[0] !== "t") return 0;
  // "T4" is read as "t 4".
  const apart = t === "t";
  const after = typed.slice(i + 1);
  const number = terminalAt(apart ? after : [t.slice(1), ...after], 0, said, here);
  if (!number) return 0;
  const [first, ...hall] = number.names;
  const gate = here.prefixes.has("t") ? `t${first}` : undefined;
  if (gate && !here.names.has(first)) said.push({ kind: "gate", label: gate });
  else said.push({ ...name("terminal", first), gate }, ...hall.map((h) => name(null, h)));
  return number.used + (apart ? 1 : 0);
};

/** "UA 123": a flight, whose number is no gate. */
const readFlight: Rule = (typed, i) => {
  const [code, number = ""] = typed.slice(i);
  if (!/^\d{1,4}$/.test(number)) return 0;
  return AIRLINE_CODES.has(code) || (CODES_LIKE_GATES.has(code) && number.length > 2) ? 2 : 0;
};

/** A number on its own: a terminal's (or a gate's) where one has it, else a gate's. */
const readNumber: Rule = (typed, i, said, here) => {
  const t = typed[i];
  const before = typed[i - 1] ?? "";
  if (!NUMBER.test(t)) return 0;
  if (COUNTED.has(typed[i + 1] ?? "")) return 2;
  if (isWait(t, here)) return 1;
  const number = terminalAt(typed, i, said, here);
  const isPlace = number !== null && number.names.every((n) => here.names.has(n));
  // "Aspire Lounge 41", and "Speedbird 178 T5": what's no gate here is something else's number.
  const isLounge = here.lounges.has(t) && (LOUNGE_WORDS.has(before) || here.lounges.has(before));
  if (isLounge || (!isPlace && (before === "lounge" || !here.hasGate(t)))) {
    said.push({ kind: "word", word: t });
    return 1;
  }
  const last = said.findLast((s) => s.kind !== "word");
  // Right after a place, a plain number is a gate there ("T5 10"), but "terminal 4 or 5" and "2A/2C" are two places.
  const another = last?.kind === "name" && /^\d/.test(last.des) && /^(?:and|or|to)$/.test(before);
  if (!isPlace || (last && !another && number.names.join("").length === 1)) {
    // "Gates 1–59", "B22 or 24": right after a gate, it's another.
    const isListed = said.at(-1) === last && last?.kind === "gate" && !last.bare && /^(?:and|or|to)$|\d/.test(before);
    said.push({ kind: "gate", label: t, bare: !isListed });
    return 1;
  }
  // "5", and "5B" where Terminal 5 has no B.
  const gate = !last && (/^\d$/.test(t) || number.suffix) ? t : undefined;
  said.push(...number.names.map((n) => ({ ...name(null, n), gate })));
  return number.used;
};

/** A letter on its own: "B", "I'm in A". */
const readLetter: Rule = (typed, i, said, here) => {
  const t = typed[i];
  if (!LETTER.test(t)) return 0;
  // "I am at Terminal 4". "I" is a place only alone, or before a type word ("I gates").
  const isWord = t === "i" ? typed.length > 1 && !TYPE_WORDS.has(typed[i + 1] ?? "") : t === "a" && isArticle(typed, i, said, here);
  if (!isWord && (here.names.has(t) || here.prefixes.has(t))) said.push(name(null, t));
  return 1;
};

const readWord: Rule = (typed, i, said, here) => {
  if (!isSmall(typed[i]) && typed[i] !== here.code) said.push({ kind: "word", word: typed[i], last: i === typed.length - 1 });
  return 1;
};

const RULES: readonly Rule[] = [readGate, readType, readShort, readFlight, readLettered, readNumber, readLetter, readWord];

/** Splits text into the things a place is named by, at an airport where they're called what `here` says. */
export function readPlace(text: string, here: Here): Query {
  const raw = clean(text).replace(/\bi m\b/g, "im").split(" ").filter(Boolean).flatMap(unglued);
  const said = raw.map((t, i) => meant(t, raw[i + 1], here)).join(" ");
  const s = joined(said.replace(LINKED, "$1 "))
    .replace(NUMBERED, "$1$2")
    .replace(CHECKPOINT_NUMBER, (all, checkpoint, number) => (here.names.has(number) ? all : checkpoint))
    .replace(A_CHECKPOINT, "$1 ")
    .replace(BEFORE_FLYING, "");

  const typed = s
    .replace(SIDE_WORDS, " ")
    .split(" ")
    .filter(Boolean)
    // "Terminal four", but not "Capital One".
    .map((t, i, all) => (all.length === 1 || typeOf(all[i - 1] ?? "") ? (NUMBER_WORDS.get(t) ?? t) : t));
  let things: Thing[] = [];
  for (let i = 0; i < typed.length; ) {
    let used = 0;
    for (const rule of RULES) if ((used = rule(typed, i, things, here))) break;
    i += used;
  }
  // "Delta 456, gate B22": with a gate said in full, a number on its own is something else's.
  if (things.some((t) => t.kind === "gate" && !t.bare)) things = things.filter((t) => t.kind !== "gate" || !t.bare);

  const lounge = typed.some((t) => LOUNGE_WORDS.has(t));
  const pastSecurity = things.some((t) => t.kind === "gate" || (lounge && t.kind === "word" && here.lounges.has(t.word)));
  // A concourse's train station is past security too (Atlanta's Plane Train); a terminal's isn't.
  const inConcourse = things.some((t) => t.kind === "name" && t.type !== "terminal" && LETTER.test(t.des));
  const mostly = !pastSecurity && (MOSTLY.test(s) || (STATION.test(s) && !inConcourse));
  const side = SIDES.find(([words]) => words.test(s))?.[1] ?? (mostly ? "before" : "past");
  return { things, landside: side === "before", lounge };
}

/** A name without the gates it lists ("Terminal 1, gates 10–38"): 38 isn't what the place is called. */
export const withoutGates = (text: string) => text.replace(/\bgates [A-Z]?\d+\s*[–-]\s*[A-Z]?\d+/i, " ");

/** What a place in our data is called: "Terminal 4, Concourse B", "North Satellite (N gates)". */
export function readName(text: string): { names: Name[]; words: string[] } {
  // Without the middle letter of a person's name too ("Maynard H. Jackson").
  const typed = nameWords(withoutGates(text).replace(/ [A-Z]\. /g, " "));
  const isDes = (t: string | undefined) => t !== undefined && /^(?:[a-z]|\d[a-z]?|[a-z]\d)$/.test(t);
  const names: Name[] = [];
  const words: string[] = [];
  for (let i = 0; i < typed.length; i++) {
    const t = typed[i];
    const type = TYPE_WORDS.get(t);
    const short = /^t(\d[a-z]?)$/.exec(t);
    if (short) names.push(name("terminal", short[1]));
    else if (type && type !== "gate" && isDes(typed[i + 1])) names.push(name(type, typed[++i]));
    else if (isDes(t)) names.push(name(null, t));
    else if (type !== "gate" && !isSmall(t)) words.push(type ?? t);
  }
  return { names, words };
}
