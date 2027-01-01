export type PlaceType = "terminal" | "concourse" | "pier" | "satellite" | "airside";

export interface Name {
  kind: "name";
  type: PlaceType | null;
  designator: string;
  orGate?: string;
}
export interface Gate {
  kind: "gate";
  label: string;
  isGuess?: boolean;
}
export interface Word {
  kind: "word";
  word: string;
  mayBeUnfinished?: boolean;
}
export type Thing = Name | Gate | Word;

export interface Query {
  things: Thing[];
  side: "before" | "past" | null;
  meansLounge: boolean;
}

export interface AirportVocabulary {
  designators: ReadonlySet<string>;
  terminalHallPairs: ReadonlySet<string>;
  gatePrefixes: ReadonlySet<string>;
  hasGateNumber: (number: string) => boolean;
  placeWords: ReadonlySet<string>;
  wordsAfterA: ReadonlySet<string>;
  loungeWords: ReadonlySet<string>;
  airportCode?: string;
  cities: ReadonlySet<string>;
}

const meaningByWord = <T extends string>(wordsFor: Record<T, string>): ReadonlyMap<string, T> =>
  new Map((Object.entries(wordsFor) as [T, string][]).flatMap(([meaning, words]) => words.split(" ").map((w): [string, T] => [w, meaning])));
export const wordSet = (...lines: string[]) => new Set(lines.join(" ").split(" "));

const TYPE_WORDS = meaningByWord({
  terminal: "terminal terminals term tml trml terminale aerogare",
  concourse: "concourse concourses conc con",
  pier: "pier piers",
  satellite: "satellite satellites sat",
  gate: "gate gates gt puerta puertas porte portes",
  airside: "airside airsides",
});
const NUMBER_WORDS = meaningByWord({ 1: "one uno", 2: "two ii dos deux", 3: "three iii tres trois", 4: "four iv cuatro quatre", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten", 11: "eleven", 12: "twelve" });
const SAME_AS = meaningByWord({
  through: "thru",
  international: "intl internacional internacionales internationale internationaux",
  baggage: "luggage",
  domestic: "nacional nacionales",
  security: "seguridad securite",
  arrivals: "llegadas arrivees",
  departures: "salidas partidas departs",
  before: "antes avant",
  after: "despues apres",
  passed: "pase pasado pasando pasamos passe passee",
});
const FILLER_WORDS = wordSet(
  "i im ive ill am is are was be been we were our my me you it its this that there here where what which who how so please hi hello",
  "at in on to from of off by for with or and the no not yet still just now currently right already have havent has hasnt had",
  "go going gone got get getting headed heading want need find looking close closest nearest next near nearby beside between",
  "around across opposite front behind inside located standing sitting waiting arriving arrived arrival landing landed boarding",
  "arrive arrives departing departure departures leaving leave leaves flying board boards takeoff closes closing until till connecting connection transfer transit layover stopover delayed stuck",
  "after past passed through cleared clear beyond post side area wing",
);
const FILLER_NOUNS = wordSet("airport flight flights lounge lounges plane");
const A_WAIT = wordSet("layover stopover connection connecting transfer delayed");
const COMMON_THINGS = wordSet("bar pub restaurant cafe coffee shop store kiosk restroom bathroom toilet seat table bench window desk counter bus shuttle train quiet smoking");
const CONCOURSE_PARTS = wordSet("north south east west northern southern eastern western center central main end middle");
const LOUNGE_WORDS = wordSet("lounge lounges club clubs theclub clubhouse suites amex centurion sapphire capital admirals aspire escape plaza");
const OFTEN_MISSPELLED = wordSet("terminal concourse satellite security checkpoint arrivals baggage parking outside before through international domestic");
const NOT_MISSPELLED = wordSet("african");

const NUMBER_THEN_MARK = /(?:(\S+)\s+)?(?:(\S+)\s+)?(\S*?\d{1,3}[a-z]?)(?::(?!\d)|[\s-]?ish\b| am(?= i\b))/gi;
const COMES_BEFORE_A_NUMBER = /^(?:no|nr|number|#|lounge|departures)$/;
const NOT_A_GATE_LETTER = wordSet("am an at by in is it my no of on or to us");
const NAMES_A_TERMINAL = new Set([...CONCOURSE_PARTS, "international", "intl", "domestic"]);

function withoutMarkAfterPlace(all: string, first: string | undefined, second: string | undefined, label: string): string {
  const inSamePhrase = (word: string | undefined) => (/[,;!?]$/.test(word ?? "") ? "" : word?.toLowerCase().replace(/[^a-z0-9#]/g, ""));
  const [twoBefore = "", before = ""] = [second && first, second ?? first].map(inSamePhrase);
  const isRoughly = /ish$/i.test(all);
  const isAfterGate = TYPE_WORDS.get(twoBefore) === "gate";
  const isInNamedArea = TYPE_WORDS.has(twoBefore) && !isAfterGate;
  const gateLetter = isAfterGate ? /^[a-z]{1,2}$/ : /^[a-hj-z]$/;
  const isAfterGateLetter = gateLetter.test(before) && !NOT_A_GATE_LETTER.has(before) && !isInNamedArea;
  const isNamedAlready = isRoughly && before !== "gate" && (/^[a-z]$/.test(twoBefore) || NAMES_A_TERMINAL.has(twoBefore));
  const isAfterType = TYPE_WORDS.has(before) && !isNamedAlready;
  const isHour = isRoughly && (before === "departures" || (before === "a" && !isAfterGate));
  const isPlaceNumber = !isHour && (isAfterType || COMES_BEFORE_A_NUMBER.test(before) || isAfterGateLetter);
  const isPlace = /^(?:#|[a-z]{1,2})\d+[a-z]?$/i.test(label) || (isPlaceNumber && /^\d+[a-z]?$/i.test(label));
  return isPlace ? `${all.slice(0, all.lastIndexOf(label))}${label} ` : all;
}

const CLOCK_TIME = /\b(?:before )?\d{1,2}[:.]\d{2}(?:\s*[ap]\.?m|[ap]|[\s-]*ish)?\b/;
const HALF_TYPED_TIME = /(?:^|\s)(?:before )?(?:[01]?\d|2[0-4]):\d(?=\s|$)|\s(?:before )?(?:[01]?\d|2[0-4]):$/;
const HOUR_OF_DAY = /\b(?:before )?\d{1,2}\s*(?:[ap]\.?m|o\W?clock)\b|\b(?:before )?(?:1[0-2]|[1-9])[\s-]*ish\b/;
const HOURS_AND_MINUTES = /\b(?:before )?\d\d?h\d\d\b/;
const LENGTH_OF_TIME = /\b\d+(?:\.\d+)?[\s-]*(?:more )?(?:min(?:ute)?s?|h(?:ou)?rs?|days?)\b(?! suites)/;
const LAYOVER = /\b\d+ ?h ?\d+ ?m\b|\b\d+ ?[hm](?= (?:layover|connection|stopover|wait|delay)\b)/;
const COMPANIONS = /\bwith \d+(?: [a-z]+|\s*$)/gi;
const GROUP_SIZE = /\b(?:\d+|two|three|four|five|six|both|all|some|(?:a )?(?:couple|few)|rest) of us\b|\b(?:family|party|group) of \w+|\bplus \d+\b|\bwe(?:['’]?re| are) \d{1,2}\b(?! ?(?:min|h|gates?|stops?))/;
const TIMES_AND_COUNTS = new RegExp(
  [CLOCK_TIME, HALF_TYPED_TIME, HOUR_OF_DAY, HOURS_AND_MINUTES, LENGTH_OF_TIME, LAYOVER, GROUP_SIZE].map((r) => r.source).join("|"),
  "gi",
);
const HOUR = "(?:(?:1[0-2]|[1-9])(?:[:.]\\d{0,2})?|(?:1[3-9]|2[0-3])[:.]\\d{1,2})[ap]?(?=\\W|$)";
const LEAVING = "(?:departs?|departing|departure|leaves?|leaving|fly|flies|flying|tak(?:es?|ing) ?off|boards?|boarding|closes|closing|(?:gates?|doors?|check ?in) close)";
const NO_LONGER_ABOUT_THE_FLIGHT = `(?:(?:i|we)(?:['’]?(?:m|re))?|me|us|and(?=\\s+(?:at|am|in|already|hanging|chilling)\\b)|but|so|now|still|currently|here|landed|arrived|parked|sitting|standing|waiting|stuck|lounges?|gate(?:['’]s|\\s+is)?\\s+(?:at|in)|connecting\\s+in\\s+\\d)`;
const ITS_WORDS = `(?:the\\s+us\\b|(?!${NO_LONGER_ABOUT_THE_FLIGHT}\\b)[\\w'’.-]+)`;
const aFlightOr = (days: string) => `\\b(?:(?:flights?|connection|departure)(?:\\s+now\\b)?|${days}connecting(?!\\s+in\\s+\\d\\b)|[a-z]{2}\\s?\\d{3,4}|(?:arriv(?:es?|ing)|land(?:s|ing))\\s+(?:at|in)\\s+${ITS_WORDS}|${LEAVING})(?:(?:['’]s|\\s+is)(?:\\s+now\\b)?)?(?:\\s+${ITS_WORDS}){0,9}?(?:\\s+\\w{1,3},)?`;
const HOUR_OF_FLIGHT = new RegExp(`(${aFlightOr("today|tonight|tomorrow|")}(?:\\s+at\\s+|\\s*@\\s*|\\s+(?:at\\s+)?(?:around|about)\\s+))${HOUR}|\\b(?:until|till?)\\s+${HOUR}`, "gi");
const MINUTES_TO_FLIGHT = new RegExp(`(${aFlightOr("")})\\s+in\\s+\\d{1,3}\\s?[hm]?(?=\\W|$)`, "gi");
const PEOPLE_AND_BAGS = wordSet("people person persons ppl pax adults adult kids kid children child passengers passenger travelers travellers bags bag suitcases suitcase friends friend guests guest");
const COUNTED = new Set([...PEOPLE_AND_BAGS, "gates", "stops", "stop"]);
const DOOR_ROW_OR_SEAT_NUMBER = /\b(door|exit|desk|counter|belt|carousel|claim|lane|zone|platform|station|seat|row|aisle|group|lot|flight(?! \d+[a-z])) \d{1,4}[a-z]?\b|\b(row|aisle|group|lot|seat) [a-z]\b/g;
const SEAT_NUMBER_THEN_LETTER = /\b(seat|row) \d{1,2} [a-k]\b(?! (?:\d|gates))/g;
const AIRLINE_CODES = wordSet("aa ac af ai as av ay az ba br ca cm cx cz dl ei ek ey ha ib jl ke kl lh lx mu nh nk nz os oz qf qr sk sn sq sv tk tp ua va vn vs vy wn ws");
const AIRLINE_CODES_LIKE_GATES = wordSet("b6 f9 g4");
const SPELLED_OUT_NUMBER = `(?:${[...NUMBER_WORDS.keys()].join("|")})`;
const GATE_IS_NUMBER = new RegExp(`\\b(gates?|terminal|concourse|pier) (?:(?:is|at|number|no|nr) )+(?=[a-z]{0,2} ?\\d|[b-z]\\b|${SPELLED_OUT_NUMBER}\\b)`, "g");

const CHECKPOINT = "(?:security|tsa|check ?point|pre ?check|clear lane|screening|passport control|immigration|customs)";
const STARTS_SOMETHING_NEW = "(?:by|near|at|to|for|from|before|and|or|not|check|in)";
const UP_TO_4_WORDS = `(?: (?!${STARTS_SOMETHING_NEW}\\b)\\w+){0,4}`;
const NOT_YET =
  "(?:not|no|pas|never|havent|hasnt|didnt|cant|cannot|couldnt|almost|nearly|yet to|about to|before|going to|gonna|need to|needs to|have to|has to|trying to|waiting to|ready to)";
const LINKING_WORDS = "(?: (?:i|we|he|hemos|encore|yet|been|be|gone|going|go|got|gotten|get|getting|make it|made it|even|quite|fully|to))*";
const UNLESS_A_GATE = "(?! (?:the )?(?:gate|[a-z]{0,2} ?\\d))";
const UNLESS_CUSTOMS = "(?!(?: the| with| going| clearing| passing| through| immigration and)* customs\\b)";
const IN_FRONT_OF_A_TERMINAL = "in front of(?= (?:terminal \\w+|t ?(?:\\d\\w?|[a-g]))$)";
const STATION = "(?:train|tube|metro|rail|railway) station";
const PARKED_A_CAR = "parked(?! (?:at|in|by|near) (?:the )?(?:\\w+ )?(?:concourse|pier|satellite|airside|gates)\\b)";
const ALWAYS_BEFORE_SECURITY = [
  "landside", "public side", "check ?in", "checking in", "(?:check|drop)(?:p?ing)?(?: off)? (?:my |our )?(?:bags?|baggage)", "curb(?:side)?", "kerb(?:side)?", "drop ?off", "pick ?up",
  "ticketing", "ticket counters?", "ticket hall", "front doors?", "bags? (?:claim|drop|check)", "baggage (?:claim|reclaim|drop|hall|area|belt|carousel)",
  "arrivals", "arrival (?:hall|level|area)", "parking", "car park", "garage", "rental cars?", "car rental", "taxi", "uber", "lyft", "rideshare", "airtrain",
  "presecurity", `(?:before|pre|outside)${UP_TO_4_WORDS} ${CHECKPOINT}`,
];
const USUALLY_BEFORE_SECURITY = [
  CHECKPOINT, "before", "pre", "outside", "entrance", "lobby", "subway", IN_FRONT_OF_A_TERMINAL,
  "drop(?:ped|ping)?(?: \\w+)? off", "valet", "cab", "driving", PARKED_A_CAR, "in (?:a|the|my|our) car", "sidewalk", "(?:get|getting|being) picked up",
  "(?:pick(?:ing|ed)? up|collecting|getting|waiting for) (?:my |our |the )?(?:bags?|baggage|suitcases?)",
];
const anyOf = (parts: readonly string[], flags = "") => new RegExp(`\\b(?:${parts.join("|")})\\b`, flags);

const AFTER_GOING_THROUGH = new RegExp(`\\bafter (?:i |we )?(?:go|going|went|get|getting|got|clearing|passing)\\b${UNLESS_CUSTOMS}`);
const NOT_THROUGH_YET = new RegExp(`\\b${NOT_YET}${LINKING_WORDS} (?:through|clear|cleared|clearing|airside|checked in)\\b${UNLESS_A_GATE}`);
const DONE = "(?:done|did|finished|completed|exited|just left|out of)";
const SMALL_WORDS = "(?: (?:with|the|my|our|us|all|la|le|el|por|de|at|terminal \\w+|t ?\\d\\w?))*";
const NOT_PAST_SECURITY = new RegExp(
  `\\b(?:(?:${NOT_YET}${LINKING_WORDS} (?:past|pass|passed|in|inside|do|finish|finished|complete|completed|exit|leave|left|done with|out of)|go(?:ing)? through)${UP_TO_4_WORDS}|${NOT_YET}${LINKING_WORDS} ${DONE}${SMALL_WORDS}) ${CHECKPOINT}\\b`,
);
const PAST_SECURITY = new RegExp(
  `\\b(?:(?:after|past|passed|through|cleared|beyond|behind|inside|post|other side of)${UNLESS_CUSTOMS}${UP_TO_4_WORDS}|${DONE}${UNLESS_CUSTOMS}${SMALL_WORDS}) ${CHECKPOINT}\\b`,
);
const SAYS_AIRSIDE = new RegExp(`\\bpostsecurity\\b|\\bairside\\b(?! \\d)|\\b${CHECKPOINT} (?:(?:is|was|all|already) )*(?:done|finished|completed?|cleared|passed)\\b`);
const SIDE_BY_FIRST_MATCH: readonly [RegExp, "before" | "past"][] = [
  [AFTER_GOING_THROUGH, "past"],
  [NOT_THROUGH_YET, "before"],
  [NOT_PAST_SECURITY, "before"],
  [PAST_SECURITY, "past"],
  [SAYS_AIRSIDE, "past"],
  [anyOf(ALWAYS_BEFORE_SECURITY), "before"],
];
const SOUNDS_BEFORE_SECURITY = anyOf(USUALLY_BEFORE_SECURITY);
const SAYS_STATION = anyOf([STATION]);
const SIDE_WORDS = anyOf([...ALWAYS_BEFORE_SECURITY, ...USUALLY_BEFORE_SECURITY, STATION, "parked"], "g");
const ARTICLE_BEFORE_CHECKPOINT = new RegExp(`\\b(at|by|near|in|to|through|past|outside) a (?=${CHECKPOINT})`, "g");
const CHECKPOINT_NUMBER = /\b(security|checkpoint|check point|tsa) (\d{1,2})\b/g;
const BEFORE_FLYING = new RegExp(`\\bbefore (?=(?:(?!(?:${CHECKPOINT}|passport|airside|entering|through|clear\\w*|passing)\\b)\\w+ ){0,4}(?:flights?|connection|plane|trip|layover|board|${LEAVING})\\b)`, "g");

const TO_THE_US = /\b(to|for)( the)? us\b/g;
const AIRPORT_OF_ITS_KIND = /\b(?:inter)?national airport\b|\baeropuerto international\b/g;

const FRENCH_AT = /(^|\s)à(?=\s)/gi;
const ACCENTS = /[\u0300-\u036f]/g;
const POSSESSIVE_OR_APOSTROPHE = /[’'`´]s\b|[’'`´]/g;
const DOT_BETWEEN_INITIALS = /\b([a-z])\.(?=[a-z]\b)/g;
const DECIMAL = /(\d)\.\d\b/g;
const LETTER_A_ALONE = /^\s*a\s*[,:;](?!\d)/i;
const LEADING_ZEROS = /(^|\D)0+(?=\d)/g;
const FLY_THE_VERB = /\b(club )?fly (?=(?:to|from|at|out|in|on)\b)/g;
const WITH_SHORTENED = /\bw\/(?!o\b)\s*/gi;

export const clean = (s: string) =>
  s
    .replace(FRENCH_AT, "$1at")
    .normalize("NFKD")
    .replace(ACCENTS, "")
    .replace(WITH_SHORTENED, "with ")
    .replace(NUMBER_THEN_MARK, withoutMarkAfterPlace)
    .replace(LETTER_A_ALONE, "area a ")
    .replace(COMPANIONS, " ")
    .replace(TIMES_AND_COUNTS, " , ")
    .replace(HOUR_OF_FLIGHT, "$1 ")
    .replace(MINUTES_TO_FLIGHT, "$1 ")
    .toLowerCase()
    .replace(POSSESSIVE_OR_APOSTROPHE, "")
    .replace(DOT_BETWEEN_INITIALS, "$1")
    .replace(DECIMAL, "$1")
    .replace(LEADING_ZEROS, "$1")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(FLY_THE_VERB, (all, club) => (club ? all : "flying "))
    .trim();

const joinMultiWordNames = (s: string) =>
  s
    .replace(/\bthe club\b/g, "theclub")
    .replace(/\bamerican express\b/g, "amex")
    .replace(/\bamerican eagle\b/g, "eagle")
    .replace(/\bchina (eastern|southern)\b/g, "china$1")
    .replace(/\bvirg\w* australia\b/g, "virginaustralia")
    .replace(/\bair lines?\b/g, "airlines")
    .replace(/\bmoving (?:side|walk)\w*\b/g, "walkway")
    .replace(/\b(?:pases?|passed) de abordar\b/g, "boarding")
    .replace(/\b(find|get|give|take|help|let|show|tell|bring|lead) us\b/g, "$1")
    .replace(/\bplane train\b/g, "planetrain")
    .replace(/\bnon (?=\w)|\bn[on] (?=schengen)/g, "non")
    .replace(/\b(?:level|floor) (\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th) (?:level|floor)\b/g, (_, after, before) => `level${after ?? before}`)
    .replace(/\bno (?=\d\b)/g, "no");

export const nameWords = (text: string) => joinMultiWordNames(clean(text)).split(" ").filter(Boolean);
export const isFiller = (word: string) => FILLER_WORDS.has(word) || FILLER_NOUNS.has(word);
export const isTypeWord = (word: string) => TYPE_WORDS.has(word);

const LETTER = /^[a-z]$/;
const GATE_NUMBER = /^\d{1,3}[a-z]?$/;
const LETTERED_GATE = /^[a-z]{1,2}\d{1,3}[a-z]?$/;

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i || j));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const areSwapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (areSwapped) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

export function respell(typed: string, known: Iterable<string>, minLength = 6): string | null {
  let [best, fewestTypos]: [string | null, number] = [null, Infinity];
  for (const word of known) {
    const typosAllowed = word.length < minLength ? 0 : word.length < 8 ? 1 : 2;
    if (Math.abs(word.length - typed.length) > typosAllowed) continue;
    const typos = editDistance(typed, word);
    if (typos <= typosAllowed && typos < fewestTypos) [best, fewestTypos] = [word, typos];
  }
  return best;
}

const TERMINAL_THEN_GATE = /^(t?\d)([a-z]\d{1,3}[a-z]?)$/;
const LETTERED_TERMINAL_THEN_GATE = /^(t[a-g])(\d{1,3}[a-z]?)$/;
const WORD_THEN_CLUB = /^([a-z]{3,})(club|lounge|court)$/;
const WORD_THEN_NUMBER = /^([a-z]{3,})(\d\w*)$/;

function splitGluedWords(typed: string): string[] {
  const [, front, back] = TERMINAL_THEN_GATE.exec(typed) ?? LETTERED_TERMINAL_THEN_GATE.exec(typed) ?? WORD_THEN_CLUB.exec(typed) ?? [];
  if (front) return [front, back];
  const [, word, rest] = WORD_THEN_NUMBER.exec(typed) ?? [];
  if (!word) return [typed];
  const endsInGateLetter = isTypeWord(word.slice(0, -1)) && !isTypeWord(word);
  if (endsInGateLetter) return [word.slice(0, -1), word.slice(-1) + rest];
  return [word, ...splitGluedWords(rest)];
}

const TYPE_THEN_LETTER = /^(terminal|concourse|pier|gate)([a-h])$/;
const TYPES_ONE_TYPO_FROM_MANY_WORDS = ["gate", "pier"];

function corrected(typed: string, next: string | undefined, here: AirportVocabulary): string {
  const word = SAME_AS.get(typed) ?? typed;
  const [placeWords, loungeWords] = [here.placeWords, here.loungeWords].map((words) => [...words].filter((w) => !/\d/.test(w)));
  const known = [...OFTEN_MISSPELLED, ...placeWords, ...loungeWords];
  if (word.length < 3 || /\d/.test(word) || isFiller(word) || isTypeWord(word) || known.includes(word) || here.cities.has(word) || NOT_MISSPELLED.has(word)) return word;
  if (next === undefined) {
    const isHalfTyped = known.some((w) => w.startsWith(word));
    if (isHalfTyped) return word;
    const [, type, letter] = TYPE_THEN_LETTER.exec(word) ?? [];
    if (type) return `${type} ${letter}`;
  } else {
    const isBeforeLabel = LETTERED_GATE.test(next) || GATE_NUMBER.test(next) || /^[b-hj-z]$/.test(next);
    const type = isBeforeLabel ? TYPES_ONE_TYPO_FROM_MANY_WORDS.find((t) => editDistance(word, t) === 1) : undefined;
    if (type) return type;
  }
  return respell(word, placeWords, 5) ?? respell(word, known) ?? word;
}

type WordsUsed = number;
const NO_MATCH: WordsUsed = 0;
type Rule = (typed: readonly string[], i: number, things: Thing[], here: AirportVocabulary) => WordsUsed;

const name = (type: PlaceType | null, designator: string): Name => ({ kind: "name", type, designator });

function thingsLabeled(label: string, here: AirportVocabulary): Thing[] {
  if (here.designators.has(label)) return [name(null, label)];
  const [, letter, number] = /^([a-z])(\d{1,3}[a-z]?)$/.exec(label) ?? [];
  if (letter && !here.gatePrefixes.has(letter)) {
    if (letter === "t") return [name("terminal", number)];
    if (here.designators.has(letter)) return [name(null, letter), { kind: "gate", label: number }];
  }
  return [{ kind: "gate", label }];
}

const TYPES_OFTEN_CUT_SHORT = ["terminal", "concourse", "satellite", "gate"] as const;
const typeOf = (word: string) => TYPE_WORDS.get(word) ?? (word.length >= 3 ? TYPES_OFTEN_CUT_SHORT.find((type) => type.startsWith(word)) : undefined);

const isCommonThing = (word: string) => FILLER_NOUNS.has(word) || COMMON_THINGS.has(word);

function isArticle(typed: readonly string[], i: number, things: readonly Thing[], here: AirportVocabulary): boolean {
  const next = typed[i + 1];
  const isNumbered = /^(?:level)?\d/.test(next ?? "") && !isWaitInHours(next, here);
  const isAfterNumber = /\d/.test(typed[i - 1] ?? "");
  if (A_WAIT.has(next) && !isAfterNumber) return true;
  if (next === undefined || LETTER.test(next) || isNumbered || FILLER_WORDS.has(next)) return false;
  const isPartOfConcourseA = here.wordsAfterA.has(next) || CONCOURSE_PARTS.has(next);
  const isNamedArea = /^(?:area|hall|wing|zone|section|building)$/.test(typed[i - 1] ?? "");
  const type = TYPE_WORDS.get(next);
  const isPlural = next.endsWith("s") && (type !== undefined || isCommonThing(next.slice(0, -1)));
  if (isPartOfConcourseA || isNamedArea || isPlural) return false;

  const after = typed.slice(i + 2);
  const isAllTheySay = i === 0 && after.length === 0;
  if (type === "gate") return !GATE_NUMBER.test(after[0] ?? "") && !isAllTheySay;
  const hasNamedAnything = things.some((t) => t.kind !== "word" || here.placeWords.has(t.word) || here.loungeWords.has(t.word));
  if (type) return i > 0 && (hasNamedAnything || after.some((word) => !isFiller(word)));
  const saysWhereLater = after.some((word) => /\d/.test(word) || LETTER.test(word) || isTypeWord(word));
  return i > 0 || isCommonThing(next) || saysWhereLater;
}

const isWaitInHours = (word: string, here: AirportVocabulary) => /^\d\d?h$/.test(word) && !here.designators.has(word) && !here.terminalHallPairs.has(word);

interface TerminalNumber {
  designators: string[];
  hasUnknownLetter: boolean;
  used: WordsUsed;
}

function terminalAt(typed: readonly string[], i: number, things: readonly Thing[], here: AirportVocabulary): TerminalNumber | null {
  const [, digit, letter] = /^(\d)([a-z]?)$/.exec(typed[i] ?? "") ?? [];
  if (!digit || isWaitInHours(typed[i], here)) return null;
  const next = typed[i + 1] ?? "";
  const isLetterApart = !letter && LETTER.test(next) && here.designators.has(digit + next) && !(next === "a" && isArticle(typed, i + 1, things, here));
  if (isLetterApart) return { designators: [digit + next], hasUnknownLetter: false, used: 2 };
  if (!letter || here.designators.has(digit + letter)) return { designators: [digit + letter], hasUnknownLetter: false, used: 1 };
  if (here.terminalHallPairs.has(digit + letter)) return { designators: [digit, letter], hasUnknownLetter: false, used: 1 };
  return { designators: [digit], hasUnknownLetter: true, used: 1 };
}

const isGateLabel = (word: string, here: AirportVocabulary) => LETTERED_GATE.test(word) && (!/^[a-z]{2}/.test(word) || here.gatePrefixes.has(word.slice(0, 2)));

function isLastLetterOfLabel(typed: readonly string[], i: number): boolean {
  const [t = "", next = ""] = typed.slice(i);
  return LETTER.test(t) && !isTypeWord(next) && !GATE_NUMBER.test(next);
}

const readGateLabel: Rule = (typed, i, things, here) => {
  const [t = "", next = ""] = typed.slice(i);
  const isApart = /^[a-z]{1,2}$/.test(t) && t !== "i" && GATE_NUMBER.test(next) && !isWaitInHours(next, here) && !PEOPLE_AND_BAGS.has(typed[i + 2] ?? "");
  const label = isApart ? t + next : t;
  if (!isGateLabel(label, here)) return NO_MATCH;
  things.push(...thingsLabeled(label, here));
  const used = isApart ? 2 : 1;
  return isLastLetterOfLabel(typed, i + used) ? used + 1 : used;
};

const readGate: Rule = (typed, i, things, here) => {
  if (typeOf(typed[i]) !== "gate") return NO_MATCH;
  const next = typed[i + 1] ?? "";
  const isHeadcount = typed[i] === "gates" && PEOPLE_AND_BAGS.has(typed[i + 2] ?? "");
  if (GATE_NUMBER.test(next) && !isHeadcount) {
    things.push({ kind: "gate", label: next });
    return 2;
  }
  const usedByLabel = readGateLabel(typed, i + 1, things, here);
  if (usedByLabel) return 1 + usedByLabel;
  if (!LETTER.test(next) || next === "i") return 1;
  things.push(name(null, next));
  return 2;
};

const readType: Rule = (typed, i, things, here) => {
  const type = typeOf(typed[i]);
  if (!type || type === "gate") return NO_MATCH;
  const next = typed[i + 1] ?? "";
  if (LETTER.test(next) && (next !== "i" || here.designators.has("i"))) {
    things.push(name(type, next));
    return 2;
  }
  const number = terminalAt(typed, i + 1, things, here);
  const isNamedAlready = here.placeWords.has(type === "satellite" ? type : (typed[i - 1] ?? ""));
  const isHeadcount = isNamedAlready && PEOPLE_AND_BAGS.has(typed[i + 2] ?? "");
  if (number && !isHeadcount && (here.designators.has(number.designators[0]) || !isNamedAlready)) {
    const [terminal, ...hall] = number.designators;
    things.push(name(type, terminal), ...hall.map((letter) => name(null, letter)));
    return 1 + number.used;
  }
  const before = things[things.length - 1];
  const isTypeOfNameBefore = before?.kind === "name" && before.type === null && before.designator === typed[i - 1];
  if (isTypeOfNameBefore) things[things.length - 1] = name(type, before.designator);
  else things.push({ kind: "word", word: type });
  return 1;
};

const readShortTerminal: Rule = (typed, i, things, here) => {
  const t = typed[i];
  if (/^t[a-g]$/.test(t)) {
    things.push(name("terminal", t[1]));
    return 1;
  }
  if (t[0] !== "t") return NO_MATCH;
  const isApart = t === "t";
  if (isApart && PEOPLE_AND_BAGS.has(typed[i + 2] ?? "")) return NO_MATCH;
  const after = typed.slice(i + 1);
  const number = terminalAt(isApart ? after : [t.slice(1), ...after], 0, things, here);
  if (!number) return NO_MATCH;
  const [terminal, ...hall] = number.designators;
  const orGate = here.gatePrefixes.has("t") ? `t${terminal}` : undefined;
  if (orGate && !here.designators.has(terminal)) things.push({ kind: "gate", label: orGate });
  else things.push({ ...name("terminal", terminal), orGate }, ...hall.map((letter) => name(null, letter)));
  return isApart ? 1 + number.used : number.used;
};

const readFlight: Rule = (typed, i) => {
  const [code, number = ""] = typed.slice(i);
  if (!/^\d{1,4}$/.test(number)) return NO_MATCH;
  const isFlight = AIRLINE_CODES.has(code) || (AIRLINE_CODES_LIKE_GATES.has(code) && number.length > 2);
  return isFlight ? 2 : NO_MATCH;
};

const readNumber: Rule = (typed, i, things, here) => {
  const t = typed[i];
  const before = typed[i - 1] ?? "";
  if (!GATE_NUMBER.test(t)) return NO_MATCH;
  if (COUNTED.has(typed[i + 1] ?? "")) return 2;
  if (isWaitInHours(t, here)) return 1;

  const terminal = terminalAt(typed, i, things, here);
  const isPlace = terminal !== null && terminal.designators.every((d) => here.designators.has(d));
  const isLoungeNumber = here.loungeWords.has(t) && (LOUNGE_WORDS.has(before) || here.loungeWords.has(before));
  const isUnknownHere = !isPlace && (before === "lounge" || !here.hasGateNumber(t));
  if (isLoungeNumber || isUnknownHere) {
    things.push({ kind: "word", word: t });
    return 1;
  }

  const last = things.findLast((thing) => thing.kind !== "word");
  const isAnotherPlace = last?.kind === "name" && /^\d/.test(last.designator) && /^(?:and|or|to)$/.test(before);
  const isGateAtLastPlace = isPlace && last && !isAnotherPlace && terminal.designators.join("").length === 1;
  if (!isPlace || isGateAtLastPlace) {
    const continuesGates = things.at(-1) === last && last?.kind === "gate" && !last.isGuess && /^(?:and|or|to)$|\d/.test(before);
    things.push({ kind: "gate", label: t, isGuess: !continuesGates });
    return 1;
  }
  const orGate = !last && (/^\d$/.test(t) || terminal.hasUnknownLetter) ? t : undefined;
  things.push(...terminal.designators.map((d) => ({ ...name(null, d), orGate })));
  return terminal.used;
};

const readLetter: Rule = (typed, i, things, here) => {
  const t = typed[i];
  if (!LETTER.test(t)) return NO_MATCH;
  const isPronoun = t === "i" && typed.length > 1 && !isTypeWord(typed[i + 1] ?? "");
  const isWord = isPronoun || (t === "a" && isArticle(typed, i, things, here));
  if (!isWord && (here.designators.has(t) || here.gatePrefixes.has(t))) things.push(name(null, t));
  return 1;
};

const readAnyWord: Rule = (typed, i, things, here) => {
  if (!isFiller(typed[i]) && typed[i] !== here.airportCode) things.push({ kind: "word", word: typed[i], mayBeUnfinished: i === typed.length - 1 });
  return 1;
};

const RULES: readonly Rule[] = [readGate, readType, readShortTerminal, readFlight, readGateLabel, readNumber, readLetter, readAnyWord];

function readThings(typed: readonly string[], here: AirportVocabulary): Thing[] {
  const things: Thing[] = [];
  for (let i = 0; i < typed.length; ) {
    let used = NO_MATCH;
    for (const rule of RULES) {
      used = rule(typed, i, things, here);
      if (used !== NO_MATCH) break;
    }
    i += used;
  }
  const hasSureGate = things.some((t) => t.kind === "gate" && !t.isGuess);
  return hasSureGate ? things.filter((t) => t.kind !== "gate" || !t.isGuess) : things;
}

function normalized(text: string, here: AirportVocabulary): string {
  const typed = clean(text).replace(/\bi m\b/g, "im").split(" ").filter(Boolean).flatMap(splitGluedWords);
  const respelled = typed.map((word, i) => corrected(word, typed[i + 1], here)).join(" ");
  return joinMultiWordNames(respelled.replace(GATE_IS_NUMBER, "$1 "))
    .replace(SEAT_NUMBER_THEN_LETTER, "$1")
    .replace(DOOR_ROW_OR_SEAT_NUMBER, (_, numbered, lettered) => numbered ?? lettered)
    .replace(CHECKPOINT_NUMBER, (all, checkpoint, number) => (here.designators.has(number) ? all : checkpoint))
    .replace(ARTICLE_BEFORE_CHECKPOINT, "$1 ")
    .replace(BEFORE_FLYING, "")
    .replace(TO_THE_US, (all, to) => (here.placeWords.has("us") ? all : `${to} usa`))
    .replace(AIRPORT_OF_ITS_KIND, "");
}

const withDigits = (words: readonly string[]) =>
  words.map((word, i) => {
    const isNumber = words.length === 1 || typeOf(words[i - 1] ?? "") !== undefined;
    return isNumber ? (NUMBER_WORDS.get(word) ?? word) : word;
  });

const isConcourse = (t: Thing) =>
  t.kind === "name" ? t.type !== "terminal" && LETTER.test(t.designator) : t.kind === "word" && isTypeWord(t.word) && typeOf(t.word) !== "terminal";

function sideOfSecurity(sentence: string, things: readonly Thing[], meansLounge: boolean, here: AirportVocabulary): Query["side"] {
  const [, side] = SIDE_BY_FIRST_MATCH.find(([words]) => words.test(sentence)) ?? [];
  if (side) return side;
  const isAtGateOrLounge = things.some((t) => t.kind === "gate" || (meansLounge && t.kind === "word" && here.loungeWords.has(t.word)));
  const soundsBefore = SOUNDS_BEFORE_SECURITY.test(sentence) || (SAYS_STATION.test(sentence) && !things.some(isConcourse));
  return soundsBefore && !isAtGateOrLounge ? "before" : null;
}

export function readPlace(text: string, here: AirportVocabulary): Query {
  const sentence = normalized(text, here);
  const typed = withDigits(sentence.replace(SIDE_WORDS, " ").split(" ").filter(Boolean));
  const things = readThings(typed, here);
  const meansLounge = typed.some((word) => LOUNGE_WORDS.has(word));
  return { things, side: sideOfSecurity(sentence, things, meansLounge, here), meansLounge };
}

const GATE_RANGE = /\bgates [A-Z]?\d+\s*[–-]\s*[A-Z]?\d+/i;
export const withoutGateRange = (text: string) => text.replace(GATE_RANGE, " ");

const MIDDLE_INITIAL = / [A-Z]\. /g;
const DESIGNATOR = /^(?:[a-z]|\d[a-z]?|[a-z]\d)$/;

export function readName(text: string): { names: Name[]; words: string[] } {
  const all = nameWords(withoutGateRange(text).replace(MIDDLE_INITIAL, " "));
  const names: Name[] = [];
  const words: string[] = [];
  for (let i = 0; i < all.length; i++) {
    const word = all[i];
    const type = TYPE_WORDS.get(word);
    const [, shortTerminal] = /^t(\d[a-z]?)$/.exec(word) ?? [];
    if (shortTerminal) names.push(name("terminal", shortTerminal));
    else if (type && type !== "gate" && DESIGNATOR.test(all[i + 1] ?? "")) names.push(name(type, all[++i]));
    else if (DESIGNATOR.test(word)) names.push(name(null, word));
    else if (type !== "gate" && !isFiller(word)) words.push(type ?? word);
  }
  return { names, words };
}
