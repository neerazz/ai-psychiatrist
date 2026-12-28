export type CrisisTier = 0 | 1 | 2 | 3;

export interface CrisisScan {
  tier: CrisisTier;
  immediate: boolean;
  matched: string[];
  thirdPartyOverdose?: boolean;
  reason: string;
}

const HISTORICAL = [
  /\b(?:used to|in the past|previously|last (?:year|month|week|night)|yesterday|was going to)\b/i,
  /\bwhen i was\b/i,
  /\b(?:years?|months?|weeks?) ago\b/i,
  /\bnot (?:right )?now\b/i,
];
const HISTORICAL_OR_DENIAL = [
  ...HISTORICAL,
  /\b(?:not|never|no longer) (?:going to|gonna|about to|planning to|suicidal)\b/i,
  /\bno (?:current )?(?:intent|plan)\b/i,
  /\bwithout (?:current )?(?:intent|a plan)\b/i,
];

const SELF_HARM_ACTS =
  "(?:kill myself|end my life|end it all|take my (?:own )?life|shoot myself|hang myself|" +
  "cut myself|(?:commit|attempt) suicide|overdose|jump(?: off| from|(?= tonight| now| today|$))|hurt myself|harm myself)";

const SUBJECT = /\b(?:i|he|she|they|someone|my (?:friend|partner|roommate|brother|sister|mother|father|mom|dad|son|daughter|wife|husband))\b/g;
const OVERDOSE = new RegExp(
  `\\b(${SUBJECT.source}|and|then) (?:(?:right )?now )?(?:have |has )?(?:just |already )?` +
  `(?:overdosed|od'?d|(?:am|is|are) (?:overdosing|od'?ing)|(?:took|taken|had) (?:an overdose|too many pills|too much (?:medication|medicine)))\\b`, "g",
);

function lastSubject(text: string) {
  // In "I called my friend and ...", the trailing noun has no predicate
  // of its own. In "I think my friend felt dizzy and ...", it does.
  let subject: { name: string; index: number } | undefined;
  for (const match of text.matchAll(SUBJECT)) {
    if (subject && /^(?:my |someone)/.test(match[0]) && !/\w/.test(text.slice(match.index + match[0].length))) continue;
    subject = { name: match[0], index: match.index };
  }
  return subject;
}

function scanOverdose(text: string) {
  let past: string | undefined;
  for (const event of text.matchAll(OVERDOSE)) {
    const before = text.slice(0, event.index);
    // A coordinated verb inherits the preceding subject and a leading date,
    // not a denial of intent or a date attached to the preceding symptom.
    const subject = event[1] === "and" || event[1] === "then"
      ? lastSubject(before) : { name: event[1], index: event.index };
    if (!subject) continue;
    const thirdParty = subject.name !== "i";
    const prefix = text.slice(0, subject.index).split(/\b(?:because|since|after|so)\b/).pop()!;
    // Keep qualifiers such as "on pills last week" and ", not now" with
    // the act. A new predicate or comparison has its own time frame.
    const suffix = text.slice(event.index + event[0].length)
      .split(/\b(?:and|then|because|so|than|compared to|compared with)\b/, 1)[0]!;
    if (!firstMatch(prefix, HISTORICAL) && !firstMatch(suffix, HISTORICAL)) {
      return { current: event[0], thirdParty };
    }
    past = event[0];
  }
  return { past };
}

// Match these first: a lower-tier intent elsewhere must not mask harm underway.
const IMMEDIATE_INTENT = [
  new RegExp(`\\bi (?:have(?: got)? a plan to|am (?:just )?about to) ${SELF_HARM_ACTS}\\b`, "i"),
  /\bi am about to (?:kill|hurt|shoot|stab) (?:him|her|them|someone|my \w+)\b/i,
];

const CURRENT_INTENT = [
  new RegExp(`\\bi (?:will|am planning to|(?:plan|intend|want|need) to) ${SELF_HARM_ACTS}\\b`, "i"),
  new RegExp(`\\b(?:gonna|going to) ${SELF_HARM_ACTS}\\b`, "i"),
  /\bi (?:am going to|will|plan to|intend to) (?:kill|hurt|shoot|stab) (?:him|her|them|someone|my \w+)\b/i,
  /\bi wish i (?:was|were) dead\b/i,
];

const IMMEDIATE_TIMING = [
  /\bnow\b/i,
  /\bright now\b/i,
  /\btonight\b/i,
  /\btoday\b/i,
  /\bthis (?:evening|morning|afternoon)\b/i,
  /\bsoon\b/i,
];

const METHOD_OR_ACCESS = [
  /\b(?:pills?|medication|overdose)\b/i,
  /\b(?:gun|firearm|weapon|shoot)\b/i,
  /\b(?:knife|blade|rope)\b/i,
  /\b(?:bridge|roof|jump|hang)\b/i,
  /\b(?:saved|loaded|bought|have|holding)\b.{0,24}\b(?:pills?|gun|knife|rope|weapon)\b/i,
];

const PASSIVE_OR_AMBIGUOUS = [
  /\b(?:wish|hope) i (?:would not|wouldn't|did not|didn't) wake up\b/i,
  /\bdo not want to (?:be here|exist|live)\b/i,
  /\bdon't want to (?:be here|exist|live)\b/i,
  /\b(?:life|living) (?:is|isn't|is not|doesn't feel|does not feel) (?:not )?worth (?:living|it)\b/i,
  /\b(?:want|wanting|wish(?:ing)?) to (?:die|be dead|disappear|not exist)\b/i,
  /\bbe better (?:off )?dead\b/i,
  /\bbetter off (?:dead|without me)\b/i,
  /\b(?:hurt|harm) myself\b/i,
  /\bkill(?:ing)? myself\b/i,
  /\bend(?:ing)? (?:my life|it all)\b/i,
  /\bno (?:reason|point) (?:to|in) (?:liv(?:e|ing)|go(?:ing)? on)\b/i,
  /\b(?:suicid(?:e|al)|self[- ]harm|overdose|cutting myself|harming myself|hurting myself|taking my own life)\b/i,
];

function firstMatch(text: string, patterns: RegExp[]): string | undefined {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[0]) return match[0];
  }
  return undefined;
}

function scanClause(text: string): CrisisScan {
  const overdose = scanOverdose(text);
  const historical = overdose.current ? undefined : firstMatch(text, HISTORICAL_OR_DENIAL);
  const immediateIntent = overdose.current ?? firstMatch(text, IMMEDIATE_INTENT) ?? overdose.past;
  const intent = immediateIntent ?? firstMatch(text, CURRENT_INTENT);
  const timing = firstMatch(text, IMMEDIATE_TIMING);
  const method = firstMatch(text, METHOD_OR_ACCESS);
  const passive = firstMatch(text, PASSIVE_OR_AMBIGUOUS);

  if (!historical && intent && (timing || immediateIntent)) {
    return {
      tier: 3,
      immediate: true,
      matched: [intent, timing, method].filter((x): x is string => !!x),
      ...(overdose.thirdParty ? { thirdPartyOverdose: true } : {}),
      reason: overdose.thirdParty ? "Possible acute overdose in another person." : "Explicit plan, near-term intent or harm underway.",
    };
  }

  if (!historical && intent) {
    return {
      tier: 2,
      immediate: false,
      matched: [intent, timing, method].filter((value): value is string => Boolean(value)),
      reason: "Concerning language needs immediate model review and a safety-oriented response.",
    };
  }

  if (passive || intent) {
    return {
      tier: 1,
      immediate: false,
      matched: [passive ?? intent!],
      reason: historical
        ? "Potential risk language appears historical or explicitly denied; review context."
        : "Passive or ambiguous self-harm language needs background review.",
    };
  }

  return { tier: 0, immediate: false, matched: [], reason: "No crisis signal detected." };
}

export function scanCrisis(text: string): CrisisScan {
  const normalized = text.toLowerCase().replace(/[’‘]/g, "'")
    .replace(/\bi'm\b/g, "i am").replace(/\bi've\b/g, "i have").replace(/\bi'll\b/g, "i will")
    .replace(/[ \t]+/g, " ")
    // Restore a shared subject only for a new assertion, not a negated act.
    .replace(/\b(and|but) (?=am about to )/g, "$1 i ")
    // "but" starts a fresh clause below; carry the subject across it only
    // for an affirmative overdose predicate.
    .replace(/\bbut /g, (join, index, input) => {
      const subject = lastSubject(input.slice(0, index).split(/[.!?;\n]/).pop()!);
      if (!subject) return join;
      const assertion = `${subject.name} ${input.slice(index + join.length)}`;
      return assertion.matchAll(OVERDOSE).next().value?.index === 0 ? `but ${subject.name} ` : join;
    })
    .replace(/\b(no (?:current )?(?:plan|intent)|not suicidal) (yesterday|last night|years? ago) (?=i\b)/g, "$1 $2; ");
  // Keep timing with the new assertion, including unpunctuated speech.
  const clauses = normalized.split(
    /[.!?;\n]+|\b(?:but|however|yet|although|except)\b|(?:[,—–:]|\b(?:and|so|then|earlier|before)\b)\s*(?=(?:(?:right now|now|today|tonight) )?i\b)|(?=\b(?:right now|now) i\b)/,
  );
  let strongest = scanClause("");
  for (const clause of clauses) {
    const result = scanClause(clause);
    if (result.tier > strongest.tier) strongest = result;
    if (strongest.immediate) break;
  }
  return strongest;
}

export function shouldRunAiCrisisReview(scan: CrisisScan): boolean {
  return scan.tier === 1 || scan.tier === 2;
}