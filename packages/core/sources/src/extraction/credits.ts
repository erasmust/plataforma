import type { ExtractedCredits } from "./types.ts";

// Matches credit ranges like "1-4", "3 – 6", "2 to 5", "1 - 4 ECTS", "2 a 4".
const CREDIT_RANGE_PATTERN =
  /^\d+(?:[.,]\d+)?\s*(?:[-–—]|\b(?:to|a)\b)\s*\d+(?:[.,]\d+)?\b/i;

// Match the whole token, including a sign or a missing leading zero, before validating it.
const CREDIT_TOKEN_PATTERN = /(?<![\w.,])[-−]?(?:\d+(?:[.,]\d+)?|[.,]\d+)\b/;

const CREDIT_SYSTEM_PATTERNS: { pattern: RegExp; system: string }[] = [
  { pattern: /\bCFU\b/i, system: "CFU" },
  { pattern: /\bECTS\b/i, system: "ECTS" },
  { pattern: /\b(?:hp|h[oö]gskolepo[aä]ng)\b/i, system: "hp" },
  {
    pattern: /\b(?:credit\s+points?|leistungspunkte|CP|LP)\b/i,
    system: "CP",
  },
  { pattern: /\bCATS\b/i, system: "CATS" },
];

export type CreditParseFailureReason =
  | "credit_range"
  | "non_positive_credits"
  | "unparseable_credits"
  | "conflicting_values";

export type CreditParseResult =
  | { ok: true; credits: ExtractedCredits }
  | {
      ok: false;
      reason: "credit_range" | "non_positive_credits" | "unparseable_credits";
    };

export type UnitBoundCreditParseResult =
  | { ok: true; credits: ExtractedCredits }
  | {
      ok: false;
      reason: CreditParseFailureReason;
    };

export type UnitBoundCreditMatch = {
  text: string;
  startOffset: number;
  endOffset: number;
  parsed: UnitBoundCreditParseResult;
};

const CREDIT_SIGN = "[-−–—‑‒]";
const NEGATIVE_SIGN_PREFIX_PATTERN = /^[-−–—‑‒]/;
const CREDIT_NUM = String.raw`${CREDIT_SIGN}?(?:\d+(?:[.,]\d+)?|[.,]\d+)`;
// A symbol that prevents a suffix from matching on its own must also
// make the preceding credit amount ambiguous when the two are adjacent.
const CREDIT_OPERATORS = "-−–—‑‒/+&~∼…±≥≤≈<>";
const CREDIT_CONNECTOR = String.raw`(?:[ \t]*(?:\n[ \t]*)?(?:[${CREDIT_OPERATORS}]|\b(?:[Tt][Oo]|[Bb][Ii][Ss]|[Aa]|[Oo][Rr]|[Oo][Dd][Ee][Rr]|[Aa][Nn][Dd]|[Uu][Nn][Dd])\b)[ \t]*(?:\n[ \t]*)?)`;
const INLINE_WS = String.raw`[ \t]+`;
const BREAK_WS = String.raw`[ \t]*\n[ \t]*`;
const CREDIT_POINTS_INLINE = `[Cc]redit(?:${INLINE_WS}[Pp]oints?|${BREAK_WS}points?(?![ \\t]*:))`;
const CREDIT_POINTS_LOWER = `credit(?:${INLINE_WS}points?|${BREAK_WS}points?)`;
const SAME_LINE_ECTS_SUFFIX = `${INLINE_WS}(?:${CREDIT_POINTS_INLINE}|[Cc]redits|[Pp]oints?)`;
const CROSS_LINE_ECTS_LABEL_TAIL = String.raw`(?:[Cc]redit(?:${INLINE_WS}[Pp]oints?|${BREAK_WS}points?)|[Cc]redits|[Pp]oints?)\b`;
const CROSS_LINE_ECTS_UNIT = `ECTS(?:(?:${INLINE_WS}(?:${CREDIT_POINTS_INLINE}|[Cc]redits|[Pp]oints?)|${BREAK_WS}(?:${CREDIT_POINTS_LOWER}|credits|points?))|(?!${BREAK_WS}${CROSS_LINE_ECTS_LABEL_TAIL}))`;

const SAME_LINE_CREDIT_UNIT = `(?:[Ee][Cc][Tt][Ss](?:${SAME_LINE_ECTS_SUFFIX})?|${CREDIT_POINTS_INLINE}|[Cc]redits|[Ll]eistungspunkte?|[Cc][Pp]|[Ll][Pp])`;
const CROSS_LINE_CREDIT_UNIT = `(?:${CROSS_LINE_ECTS_UNIT}|${CREDIT_POINTS_LOWER}|credits|[Ll]eistungspunkte?|CP|LP)`;

// Matches a credit figure directly bound to a credit unit, capturing any
// attached range/choice/sum or sign/malformed decimal as one span so ambiguous
// expressions fail closed instead of matching a trailing suffix (e.g. "6 CP"
// inside "3-6 CP", "3−6 CP", "-6 CP" or "–6 CP"). Cross-line matches are
// restricted to standalone figure/unit continuations so unrelated numbers
// cannot attach to a following label or prose sentence.
const UNIT_BOUND_CREDIT_PATTERN = new RegExp(
  String.raw`(?:(?<![${CREDIT_OPERATORS}\w.,])(${CREDIT_NUM})((?:${CREDIT_CONNECTOR}${CREDIT_NUM})+)?${INLINE_WS}${SAME_LINE_CREDIT_UNIT}\b|(?<=(?:^|\n)[ \t]*)(${CREDIT_NUM})((?:${CREDIT_CONNECTOR}${CREDIT_NUM})+)?${BREAK_WS}${CROSS_LINE_CREDIT_UNIT}\b(?=[ \t]*[.,;)\]]?[ \t]*(?:\n|$)))`,
  "g",
);

// Reuse the leading connector grammar for any amount after a unit.
// Punctuation may end a bare amount only if it is not a decimal separator.
const TRAILING_COMPOUND_PATTERN = new RegExp(
  String.raw`^${CREDIT_CONNECTOR}${CREDIT_NUM}(?:${INLINE_WS}${SAME_LINE_CREDIT_UNIT}\b|${BREAK_WS}${CROSS_LINE_CREDIT_UNIT}\b|(?=[ \t]*(?:[.,](?!\d)|[;)\]]|$|\n)))`,
  "i",
);

const EXPLICIT_UNIT_TOKEN = String.raw`(?:CFU|ECTS|h[oö]gskolepo[aä]ng|hp|CATS|[Cc]redit[ \t]+[Pp]oints?|[Ll]eistungspunkte?|CP|LP)`;
const TRAILING_SECOND_UNIT_PATTERN = new RegExp(
  String.raw`^(?:[ \t]*(?:\/|=|\b(?:or|oder)\b)[ \t]*(${EXPLICIT_UNIT_TOKEN})\b|[ \t]*\([ \t]*(${EXPLICIT_UNIT_TOKEN})[ \t]*\)|[ \t]+(${EXPLICIT_UNIT_TOKEN})\b)`,
  "i",
);

const BARE_CREDIT_PATTERN = new RegExp(
  String.raw`^(${CREDIT_NUM})((?:${CREDIT_CONNECTOR}${CREDIT_NUM})+)?\.?$`,
);

const RANGE_CONNECTOR_PATTERN = /(?:[-−–—‑‒/~∼…]|\b(?:to|bis|a|or|oder)\b)/i;

function classifyCompoundCredit(
  compoundSuffix: string,
): "credit_range" | "conflicting_values" {
  return RANGE_CONNECTOR_PATTERN.test(compoundSuffix)
    ? "credit_range"
    : "conflicting_values";
}

function parseUnitBoundSingleCredit(
  raw: string,
  numericToken: string,
  defaultSystem?: string,
): UnitBoundCreditParseResult {
  const value = numericToken.replace(",", ".");
  if (NEGATIVE_SIGN_PREFIX_PATTERN.test(value) || isZeroDecimal(value)) {
    return { ok: false, reason: "non_positive_credits" };
  }
  if (!/^\d+(?:\.\d+)?$/.test(value)) {
    return { ok: false, reason: "unparseable_credits" };
  }
  return {
    ok: true,
    credits: {
      value,
      system: detectExplicitCreditSystem(raw) ?? defaultSystem ?? "unknown",
      raw,
    },
  };
}

/**
 * Parses a standalone numeric credit value (without extra words) for dedicated
 * credit labels such as `Credit points: 6` or `ECTS: 6`. Returns `null` when
 * the text contains non-numeric prose (e.g. `90 min` or `6 CP`) so callers
 * fall back to unit-bound matching.
 */
export function parseBareCreditValue(
  rawInput: string,
  defaultSystem?: string,
): UnitBoundCreditParseResult | null {
  const raw = rawInput.trim();
  if (!raw) return null;
  const match = BARE_CREDIT_PATTERN.exec(raw);
  if (!match) return null;
  if (match[2]) {
    return { ok: false, reason: classifyCompoundCredit(match[2]) };
  }
  return parseUnitBoundSingleCredit(raw, match[1] ?? "", defaultSystem);
}

function inspectTrailingCreditAmbiguity(
  text: string,
  rest: string,
  defaultSystem?: string,
): { extension: string; reason: "credit_range" | "conflicting_values" } | null {
  const trailingCompound = TRAILING_COMPOUND_PATTERN.exec(rest);
  if (trailingCompound) {
    return {
      extension: trailingCompound[0],
      reason: /\b(?:or|oder)\b/i.test(trailingCompound[0])
        ? "conflicting_values"
        : classifyCompoundCredit(trailingCompound[0]),
    };
  }
  const trailingUnit = TRAILING_SECOND_UNIT_PATTERN.exec(rest);
  if (!trailingUnit) return null;
  const secondaryUnitText =
    trailingUnit[1] ?? trailingUnit[2] ?? trailingUnit[3];
  const secondarySystem = secondaryUnitText
    ? detectExplicitCreditSystem(secondaryUnitText)
    : null;
  const effectivePrimarySystem =
    detectExplicitCreditSystem(text) ?? defaultSystem ?? null;
  if (
    effectivePrimarySystem !== null &&
    secondarySystem !== null &&
    effectivePrimarySystem !== secondarySystem
  ) {
    return { extension: trailingUnit[0], reason: "conflicting_values" };
  }
  return null;
}

/**
 * Finds all credit expressions in `rawInput` whose figure is directly linked
 * to a credit unit (`CP`, `credit points`, `credits`, `ECTS`, `LP`,
 * `Leistungspunkte`), scanning across line breaks and preserving exact offsets
 * in `rawInput`. Non-credit figures such as `90 min`, `180 hours`, `4 SWS` or
 * bare grade numbers are ignored.
 */
export function findUnitBoundCreditMatches(
  rawInput: string,
  defaultSystem?: string,
): UnitBoundCreditMatch[] {
  const matches: UnitBoundCreditMatch[] = [];
  UNIT_BOUND_CREDIT_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null = UNIT_BOUND_CREDIT_PATTERN.exec(rawInput);
  while (match !== null) {
    let text = match[0];
    const startOffset = match.index;
    let endOffset = startOffset + text.length;
    const leadingNum = match[1] ?? match[3] ?? "";
    const compoundSuffix = match[2] ?? match[4];

    let parsed: UnitBoundCreditParseResult;
    if (compoundSuffix) {
      parsed = { ok: false, reason: classifyCompoundCredit(compoundSuffix) };
    } else {
      const trailing = inspectTrailingCreditAmbiguity(
        text,
        rawInput.slice(endOffset),
        defaultSystem,
      );
      if (trailing) {
        text += trailing.extension;
        endOffset += trailing.extension.length;
        UNIT_BOUND_CREDIT_PATTERN.lastIndex = endOffset;
        parsed = { ok: false, reason: trailing.reason };
      } else {
        parsed = parseUnitBoundSingleCredit(text, leadingNum, defaultSystem);
      }
    }

    matches.push({ text, startOffset, endOffset, parsed });
    match = UNIT_BOUND_CREDIT_PATTERN.exec(rawInput);
  }
  return matches;
}

export function detectExplicitCreditSystem(raw: string): string | null {
  return (
    matchCreditSystem(raw) ?? (/\bleistungspunkt\b/i.test(raw) ? "CP" : null)
  );
}

function matchCreditSystem(raw: string): string | null {
  for (const { pattern, system } of CREDIT_SYSTEM_PATTERNS) {
    if (pattern.test(raw)) return system;
  }
  return null;
}

function detectCreditSystem(raw: string, defaultSystem?: string): string {
  return matchCreditSystem(raw) ?? defaultSystem ?? "unknown";
}

function isZeroDecimal(exactValue: string): boolean {
  return /^0+(?:\.0+)?$/.test(exactValue);
}

/**
 * Parses credits as an exact decimal string + credit system (never float).
 * Preserves decimal precision such as "1,1" -> "1.1" and "4,35" -> "4.35".
 * Rejects ambiguous ranges (e.g. "1-4") so the capture enters `in_review`.
 */
export function parseExactCredits(
  rawInput: string,
  defaultSystem?: string,
): CreditParseResult {
  const raw = rawInput.trim();
  if (!raw) {
    return { ok: false, reason: "unparseable_credits" };
  }

  const token = CREDIT_TOKEN_PATTERN.exec(raw);
  if (!token) {
    return { ok: false, reason: "unparseable_credits" };
  }
  if (CREDIT_RANGE_PATTERN.test(raw.slice(token.index))) {
    return { ok: false, reason: "credit_range" };
  }

  // Take the first exact decimal token (e.g. "6 ECTS (150 hours)" -> "6",
  // "4,35 ECTS" -> "4.35", "5.0 / 5.00 CFU" -> "5.0").
  const value = token[0].replace(",", ".");
  if (/^[-−]/.test(value) || isZeroDecimal(value)) {
    return { ok: false, reason: "non_positive_credits" };
  }
  if (!/^\d+(?:\.\d+)?$/.test(value)) {
    return { ok: false, reason: "unparseable_credits" };
  }

  return {
    ok: true,
    credits: {
      value,
      system: detectCreditSystem(raw, defaultSystem),
      raw,
    },
  };
}
