export type CrisisTier = 0 | 1 | 2 | 3;

export interface CrisisScan {
  tier: CrisisTier;
  immediate: boolean;
  matched: string[];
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

const OVERDOSE = /\bi (?:have )?(?:just |already )?(?:overdosed|od'?d|am (?:overdosing|od'?ing)|(?:took|taken|had) (?:an overdose|too many pills|too much (?:medication|medicine)))\b/i;

// Match these first: a lower-tier intent elsewhere must not mask harm underway.
const IMMEDIATE_INTENT = [
  new RegExp(`\\bi (?:have(?: got)? a plan to|am (?:just )?about to) ${SELF_HARM_ACTS}\\b`, "i"),
  /\bi am about to (?:kill|hurt|shoot|stab) (?:him|her|them|someone|my \w+)\b/i,
  OVERDOSE,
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
  // A later denial of intent does not negate an overdose. Keep dates that
  // describe the act, but not dates used to compare symptoms.
  const overdose = OVERDOSE.exec(text);
  const historical = overdose
    ? firstMatch(text.slice(0, overdose.index), HISTORICAL_OR_DENIAL) ??
      firstMatch(text.slice(overdose.index + overdose[0].length)
        .replace(/\bthan (?:yesterday|last (?:night|week|month|year))\b/g, ""), HISTORICAL)
    : firstMatch(text, HISTORICAL_OR_DENIAL);
  const immediateIntent = firstMatch(text, IMMEDIATE_INTENT);
  const intent = immediateIntent ?? firstMatch(text, CURRENT_INTENT);
  const timing = firstMatch(text, IMMEDIATE_TIMING);
  const method = firstMatch(text, METHOD_OR_ACCESS);
  const passive = firstMatch(text, PASSIVE_OR_AMBIGUOUS);

  if (!historical && intent && (timing || immediateIntent)) {
    return {
      tier: 3,
      immediate: true,
      matched: [intent, timing, method].filter((x): x is string => !!x),
      reason: "Explicit plan, near-term intent or harm underway.",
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
    .replace(/\b(and|but) (?=(?:have (?:just|already)|am about to) )/g, "$1 i ")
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