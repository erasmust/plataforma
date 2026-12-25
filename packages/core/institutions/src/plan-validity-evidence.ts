// Matches literal study-plan code and academic-year mentions inside an
// official source quote without mutating or normalizing the stored quote.
// An academic year mention proves only that single academic year; it never
// implies a civil start date, continuity, or a cohort.

const canonicalAcademicYearPattern = /^[1-9]\d{3}-\d{2}$/;
const academicYearMentionPattern = /^([1-9]\d{3})([/-])(\d{2}|\d{4})$/;

const nonAsciiSpacePattern = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/;
const invisibleFormatPattern =
  /\p{Cf}|\u034F|[\u115F\u1160\u17B4\u17B5\u180E\u2028\u2029\u2800\u3164\uFFA0]/u;
const visibleCharacterPattern =
  /[^\s\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\uFEFF]/;

// An em dash may introduce prose, but it cannot split a numeric range.
const compoundConnector =
  "(?:[-/.+\\\\\\u2010-\\u2013\\u2015\\u2044\\u2212\\u2215\\uFE63\\uFF0D\\uFF0F\\uFF3C]|\\u2014(?!\\p{L}))";
const isolatedLeftBoundary = `(?<![\\p{L}\\p{N}\\p{M}_]|[\\p{L}\\p{N}\\p{M}_]${compoundConnector}+)`;
const isolatedRightBoundary = `(?![\\p{L}\\p{N}\\p{M}_]|${compoundConnector}+[\\p{L}\\p{N}\\p{M}_])`;

const isolatedAcademicYearMentionPattern = new RegExp(
  `${isolatedLeftBoundary}([1-9]\\d{3}[/-](?:\\d{2}|\\d{4}))${isolatedRightBoundary}`,
  "gu",
);

function hasDisallowedControlChar(value: string, allowTextWhitespace: boolean) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      allowTextWhitespace &&
      (code === 0x09 || code === 0x0a || code === 0x0d)
    ) {
      continue;
    }
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

export type InvisibleCharacterOptions = {
  allowTextWhitespace?: boolean;
  allowNonAsciiSpaces?: boolean;
};

/**
 * Returns true when `value` contains invisible Unicode format/filler
 * characters, disallowed control characters, or (unless opted in) non-ASCII
 * whitespace characters. Run before `.trim()` so BOM and invisible characters
 * are rejected rather than stripped silently.
 */
export function hasInvisibleTextCharacters(
  value: string,
  options: InvisibleCharacterOptions = {},
): boolean {
  const { allowTextWhitespace = false, allowNonAsciiSpaces = false } = options;
  if (hasDisallowedControlChar(value, allowTextWhitespace)) return true;
  if (invisibleFormatPattern.test(value)) return true;
  if (!allowNonAsciiSpaces && nonAsciiSpacePattern.test(value)) return true;
  return false;
}

export function hasVisibleTextCharacter(value: string): boolean {
  return visibleCharacterPattern.test(value);
}

/**
 * Checks whether `value` is a strict canonical consecutive academic year in
 * `AAAA-AA` format (e.g. `2026-27`, `2099-00`), rejecting invisibles, padding
 * whitespace, non-consecutive years, and `0000-01`.
 */
export function isCanonicalAcademicYear(value: string): boolean {
  if (hasInvisibleTextCharacters(value)) return false;
  if (!canonicalAcademicYearPattern.test(value)) return false;
  const startYear = Number(value.slice(0, 4));
  const endShort = Number(value.slice(5, 7));
  return (startYear + 1) % 100 === endShort;
}

/**
 * Normalizes a single official academic-year mention (`AAAA-AA`, `AAAA/AA`,
 * `AAAA-AAAA`, or `AAAA/AAAA`) to canonical `AAAA-AA` for comparison only.
 * Rejects non-consecutive years, four-digit end years from another century
 * (e.g. `2099-2000` or `1999-1900`), extra digits, spaces, and invisibles.
 */
export function normalizeAcademicYearMention(mention: string): string | null {
  if (hasInvisibleTextCharacters(mention)) return null;
  const match = academicYearMentionPattern.exec(mention);
  if (!match) return null;
  const [, startText, , endText] = match;
  if (!startText || !endText) return null;
  const startYear = Number(startText);
  if (endText.length === 2) {
    const endShort = Number(endText);
    if ((startYear + 1) % 100 !== endShort) return null;
    return `${startText}-${endText}`;
  }
  const endFull = Number(endText);
  if (endFull !== startYear + 1) return null;
  return `${startText}-${String(endFull % 100).padStart(2, "0")}`;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildAsciiCaseInsensitivePattern(literal: string): string {
  let pattern = "";
  for (const ch of literal) {
    if (ch >= "A" && ch <= "Z") {
      pattern += `[${ch}${ch.toLowerCase()}]`;
    } else if (ch >= "a" && ch <= "z") {
      pattern += `[${ch.toUpperCase()}${ch}]`;
    } else {
      pattern += escapeRegExp(ch);
    }
  }
  return pattern;
}

type TextSpan = {
  literal: string;
  start: number;
  end: number;
};

function findIsolatedCodeMentions(
  code: string,
  sourceQuote: string,
): TextSpan[] {
  const pattern = new RegExp(
    `${isolatedLeftBoundary}(${buildAsciiCaseInsensitivePattern(code)})${isolatedRightBoundary}`,
    "gu",
  );
  const spans: TextSpan[] = [];
  for (const match of sourceQuote.matchAll(pattern)) {
    const literal = match[1];
    if (!literal || match.index === undefined) continue;
    spans.push({
      literal,
      start: match.index,
      end: match.index + literal.length,
    });
  }
  return spans;
}

function findIsolatedAcademicYearMentions(
  canonicalAcademicYear: string,
  sourceQuote: string,
): TextSpan[] {
  const spans: TextSpan[] = [];
  for (const match of sourceQuote.matchAll(
    isolatedAcademicYearMentionPattern,
  )) {
    const literal = match[1];
    if (!literal || match.index === undefined) continue;
    if (normalizeAcademicYearMention(literal) === canonicalAcademicYear) {
      spans.push({
        literal,
        start: match.index,
        end: match.index + literal.length,
      });
    }
  }
  return spans;
}

function findDisjointMentionPair(
  codeMentions: readonly TextSpan[],
  yearMentions: readonly TextSpan[],
): { code: TextSpan; year: TextSpan } | null {
  for (const codeMention of codeMentions) {
    for (const yearMention of yearMentions) {
      if (
        codeMention.end <= yearMention.start ||
        yearMention.end <= codeMention.start
      ) {
        return { code: codeMention, year: yearMention };
      }
    }
  }
  return null;
}

export type StudyPlanAcademicYearQuoteMatchInput = {
  code: string;
  academicYear: string;
  sourceQuote: string;
};

export type StudyPlanAcademicYearQuoteMatchResult =
  | {
      ok: true;
      matchedCode: string;
      matchedAcademicYear: string;
      normalizedAcademicYear: string;
    }
  | {
      ok: false;
      reason:
        | "invalid_code"
        | "invalid_academic_year"
        | "invalid_quote"
        | "missing_code"
        | "missing_academic_year"
        | "missing_code_and_academic_year"
        | "overlapping_code_and_academic_year";
    };

/**
 * Verifies that `sourceQuote` literally mentions the isolated study-plan
 * version `code` and the exact canonical `academicYear` (in any of the four
 * official forms with `/` or `-` and a 2- or 4-digit end year) as two
 * distinct, non-overlapping spans. Normalization is used strictly during
 * matching; callers must keep `sourceQuote` literal.
 */
export function matchStudyPlanAcademicYearQuote(
  input: StudyPlanAcademicYearQuoteMatchInput,
): StudyPlanAcademicYearQuoteMatchResult {
  if (
    hasInvisibleTextCharacters(input.code) ||
    !hasVisibleTextCharacter(input.code)
  ) {
    return { ok: false, reason: "invalid_code" };
  }
  const trimmedCode = input.code.trim();
  if (trimmedCode.length === 0 || trimmedCode.length > 80) {
    return { ok: false, reason: "invalid_code" };
  }

  if (!isCanonicalAcademicYear(input.academicYear)) {
    return { ok: false, reason: "invalid_academic_year" };
  }

  if (
    hasInvisibleTextCharacters(input.sourceQuote, {
      allowTextWhitespace: true,
      allowNonAsciiSpaces: true,
    }) ||
    !hasVisibleTextCharacter(input.sourceQuote)
  ) {
    return { ok: false, reason: "invalid_quote" };
  }

  const codeMentions = findIsolatedCodeMentions(trimmedCode, input.sourceQuote);
  const yearMentions = findIsolatedAcademicYearMentions(
    input.academicYear,
    input.sourceQuote,
  );

  if (codeMentions.length === 0 && yearMentions.length === 0) {
    return { ok: false, reason: "missing_code_and_academic_year" };
  }
  if (codeMentions.length === 0) {
    return { ok: false, reason: "missing_code" };
  }
  if (yearMentions.length === 0) {
    return { ok: false, reason: "missing_academic_year" };
  }

  const pair = findDisjointMentionPair(codeMentions, yearMentions);
  if (!pair) {
    return { ok: false, reason: "overlapping_code_and_academic_year" };
  }

  return {
    ok: true,
    matchedCode: pair.code.literal,
    matchedAcademicYear: pair.year.literal,
    normalizedAcademicYear: input.academicYear,
  };
}
