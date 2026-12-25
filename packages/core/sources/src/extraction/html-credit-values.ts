import {
  detectExplicitCreditSystem,
  parseBareCreditValue,
  type UnitBoundCreditParseResult,
} from "./credits.ts";

/**
 * Select by profile rule before parsing. A dedicated field can use "single"
 * (unit optional), while a mixed annotation requires "unit_required".
 * "with_workload" also permits parenthesized hours after a credit unit.
 * Reserve "equal_pair" for a dual label that explicitly warrants two
 * equivalent bare numbers. The slash alone never establishes equivalence.
 */
export type HtmlCreditFormat =
  "single" | "unit_required" | "with_workload" | "equal_pair";

// Keep everything through the last digit of the amount for parseBareCreditValue.
// In particular, never strip a sign, an operator or a preceding operand.
const SINGLE =
  /^(.*\d)(?:\s+([a-z]+|h[oö]gskolepo[aä]ng)(\s+\(\d+\s+hours?\))?)?$/is;
const PAIR = /^(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)$/;

function unparseable(): UnitBoundCreditParseResult {
  return { ok: false, reason: "unparseable_credits" };
}

function normalizedCreditNumber(value: string): string {
  const [whole = "", fraction = ""] = value.split(".");
  return [
    whole.replace(/^0+(?=\d)/, ""),
    fraction.replace(/(?<!0)0+$/, ""),
  ].join(".");
}

/** Compare all declarations in source order without changing their precision. */
export function agreeHtmlCreditValues(
  declarations: readonly UnitBoundCreditParseResult[],
): UnitBoundCreditParseResult {
  const [first, ...rest] = declarations;
  if (!first) return unparseable();
  if (!first.ok) return first;
  const value = normalizedCreditNumber(first.credits.value);
  for (const parsed of rest) {
    if (!parsed.ok) return parsed;
    if (
      parsed.credits.system !== first.credits.system ||
      normalizedCreditNumber(parsed.credits.value) !== value
    ) {
      return { ok: false, reason: "conflicting_values" };
    }
  }
  return first;
}

function parseSingle(
  text: string,
  system: string,
  format: Exclude<HtmlCreditFormat, "equal_pair">,
): UnitBoundCreditParseResult {
  const match = SINGLE.exec(text);
  if (!match) return unparseable();
  const [, amount, unit, workload] = match;
  if (format === "unit_required" && !unit) return unparseable();
  if (workload && format !== "with_workload") return unparseable();
  if (unit && !/^credits?$/i.test(unit)) {
    const explicit = detectExplicitCreditSystem(unit);
    if (!explicit) return unparseable();
    if (explicit !== system) return { ok: false, reason: "conflicting_values" };
  }
  return parseBareCreditValue(amount ?? "", system) ?? unparseable();
}

function parseEqualPair(
  text: string,
  system: string,
): UnitBoundCreditParseResult {
  const match = PAIR.exec(text);
  if (!match) return unparseable();
  return agreeHtmlCreditValues(
    match
      .slice(1)
      .map((amount) => parseBareCreditValue(amount, system) ?? unparseable()),
  );
}

/** Pass the entire sanitized declaration, including any continuation lines. */
export function parseHtmlCreditValue(
  raw: string,
  system: string | undefined,
  format: HtmlCreditFormat,
): UnitBoundCreditParseResult {
  if (!system?.trim() || system === "unknown") return unparseable();
  const text = raw.trim();
  const parsed =
    format === "equal_pair"
      ? parseEqualPair(text, system)
      : parseSingle(text, system, format);
  return parsed.ok ? { ok: true, credits: { ...parsed.credits, raw } } : parsed;
}
