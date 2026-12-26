import { parseExactCredits } from "../../extraction/credits.ts";
import type {
  ExtractedFieldName,
  FieldExtractionRule,
  PdfRowEvidence,
  PdfRows,
  PrivateCourseCard,
  QualityIssue,
  StructuredDocument,
} from "../../extraction/types.ts";

// PDF lines have normalized spaces. These units signal ambiguity, never a
// conversion to ECTS. Only exactCreditPattern can admit a value.
const otherUnit = /(?:CFU|CP|LP|hp|CATS|leistungspunkte?|h[oö]gskolepo[aä]ng)/
  .source;
const creditUnit = `(?:ECTS(?: credits?)?|credit points?|credits?|${otherUnit})`;
const operatorChar = /[-−‐‑‒–—/=~∼…±≥≤≈×÷*<>]/.source;
const symbol = `(?:[<>]=|${operatorChar})`;
const conjunction = /(?:[+&]|\b(?:or|and|to|bis|oder|und)\b)/.source;
const operand = String.raw`(?:\( ?)?(?:(?:[+−–—-] ?)?[.,]?\d|${creditUnit}\b)`;
const note = String.raw`(?:\([^()]+\)|\[[^\]]+\])`;
const trailingNote = String.raw`${note}\.?$`;
// A pending marker must finish the row, optionally with one note. Apply
// the same boundary after a label, an operator or a conjunction.
const missingMarker =
  /(?:(?:n[./]?a|not (?:applicable|available)|none|null|tbd|tba|tbc|n\.? ?d|variable|pending|unknown)\.?|[?.…-]+)/
    .source;
const pendingEnd = `(?:$| ?${trailingNote})`;
const missingValue = `(?:${missingMarker}|${symbol})${pendingEnd}`;

export const pazmanyStaffLine =
  /\b(?:LECTURERS?|COORDINATORS?)(?:\s*:\s*|\s+)\S/i;

// A conjunction can introduce a different noun phrase. Check the entire
// coordinated phrase, including ranges and alternatives. Consume one unit
// word at a time so multi-word units have a single reading.
const unitWord = String.raw`(?:ECTS|credits?|points?|${otherUnit})\b`;
const joinedExpression = String.raw`(?=${operand})(?:[\d.,():? ]|${unitWord}|${operatorChar}|${conjunction})+`;
const joinedValue = `${joinedExpression}(?:$|${trailingNote}|(?=[a-z])${missingValue})`;
// Only veto an exact value here. A later operand can carry its own unit
// even if the first one measures time. Stop at a sentence boundary and
// restart only at a coordinating operator, never at an arbitrary number.
const unitStart = String.raw`(?<![\p{L}\p{M}_])`;
const unitEnd = String.raw`(?![\p{L}\p{M}\p{N}_])`;
const signedStart = String.raw`(?:[(\[] ?)?(?:[+±−–—-] ?)?[.,]?\d`;
const initialOperand = String.raw`(?:${signedStart}|(?:\( ?)?${creditUnit}${unitEnd})`;
const timeUnit = `${unitStart}(?:hours?|hrs?|h)${unitEnd}`;
// Bind a number to a unit before the denominator ("4 ECTS per term").
// A slash after a word divides a rate, while "4 / local credits" still
// joins alternatives. A coordinated number starts its own search.
const rateWord = `${unitStart}(?:per|for)${unitEnd}`;
const denominator = String.raw`(?:${rateWord}|(?<=[\p{L}\p{M})\]] ?)/)`;
// A parenthetical rate can qualify the numerator: "4 (per term) credits".
// Cross its boundary only by consuming the whole note, never binding
// the number to a unit inside it ("4 sessions (per credit)").
const rateNote = String.raw`(?<=[(\[] ?)${rateWord} [\p{L}\p{M} ]+[)\]]`;
// Neither path crosses a digit, so attempts at later operands cannot
// repeatedly scan the rest of the sentence.
const qualifier = String.raw`(?:${rateNote}|(?!${timeUnit}|${denominator})(?:[\p{L}\p{M} ()\[\],:+&]|${operatorChar}))`;
const firstValue = String.raw`${initialOperand}(?:${qualifier}|\d|\.(?=\d))*`;
const earlierOperands = String.raw`(?=${initialOperand})(?:[^.;!?]|\.(?=\d))*(?:${conjunction}|${symbol}|[,:]) ?`;
const laterValue = String.raw`${earlierOperands}${signedStart}\d*(?:[.,]\d+)?${qualifier}*`;
const explicitAmount = `(?:${firstValue}|${laterValue})${unitStart}${creditUnit}`;
const annotatedAlternative = `${conjunction} ?(?:${explicitAmount}|ECTS|${otherUnit})${unitEnd}`;

function extensionAfter(operator: string, value: string) {
  return `${operator}(?:${pendingEnd}| ?(?:${value}|${missingValue}))`;
}
const symbolExtension = extensionAfter(symbol, operand);
const joinedExtension = extensionAfter(conjunction, joinedValue);
const extension = `(?:${symbolExtension}|${joinedExtension}|${annotatedAlternative})`;
const unitToken = String.raw`(?:${creditUnit}|\( ?${creditUnit} ?\))`;
const quantity = String.raw`\d+(?:[.,]\d+)?`;
const amount = `${quantity}(?: ?${unitToken})?`;
const valueEnd = String.raw` ?(?:\.?$|${extension})`;

// A detached unit or a second amount can invalidate the preceding line even
// without a visible separator. A new labelled declaration is compared separately.
export const pazmanyCreditContinuations = [
  new RegExp(`^${extension}`, "iu"),
  /^[.,]\s*(?:$|\d)/,
  new RegExp(String.raw`^${otherUnit} ?\d`, "i"),
  // An annotation after a second amount with its own unit cannot make
  // the preceding number conclusive, even if the annotation is scrubbed.
  new RegExp(String.raw`^${quantity} ?${unitToken} ?\(`, "i"),
  new RegExp(String.raw`^(?:${amount}|\( ?${amount} ?\))${valueEnd}`, "iu"),
  new RegExp(
    String.raw`^(?:ECTS|credit points?|${otherUnit}|\( ?${creditUnit} ?\))${valueEnd}`,
    "iu",
  ),
];

// A detached plus joins phrases. An attached sign still introduces a value.
const valueStart = `(?:[:=]|(?![+] )${operand}|${missingValue}|${symbolExtension}|${joinedExtension})`;
const fullLabelValue = `(?:${note} ?)?(?:${valueStart}|${annotatedAlternative})`;

// Read the sanitized line, not the separately trimmed pair ("-3" becomes
// "3" there). One rule compares colon and space declarations together.
// Without explicit ECTS, retain the label so the exact check rejects the
// entire declaration, even if a different row supplies a valid number.
export const pazmanyCreditRule = {
  // Keep VALUE and POINTS in the label even if cleanup trimmed a trailing dash.
  labelPattern: new RegExp(
    String.raw`^(?:ECTS CREDIT VALUE\b(?=$| ?${fullLabelValue})|(?:ECTS )?CREDITS?\b(?: (?:VALUE|POINTS?))?(?=$| ?${valueStart}))`,
    "iu",
  ),
  matchWholeLine: true,
  // Capture indices distinguish a repeated value from the same label token.
  valuePattern:
    /^(?:(?:ECTS (?:CREDIT VALUE|CREDITS?)|CREDITS?(?=.*\bECTS\b))(?:\s*:\s*|\s+))?(.+)$/di,
  exactCreditPattern:
    /^\d+(?:[.,]\d+)?(?:\s+(?:ECTS(?:\s+CREDITS?)?|CREDITS?)\.?)?$/i,
  defaultCreditSystem: "ECTS",
} satisfies FieldExtractionRule;

// Capture the original label/value on a physical line. An unlabelled title above
// SEMESTER cannot be distinguished reliably from the preceding description.
const labels: [ExtractedFieldName, RegExp][] = [
  ["title", /^(?:SUBJECT NAME|COURSE TITLE|COURSE NAME|TITLE)\b/i],
  ["period", /^SEMESTER\b/i],
  ["code", /^(?:SUBJECT|COURSE) CODE\b/i],
  ["credits", pazmanyCreditRule.labelPattern],
  ["languages", /^(?:LANGUAGE(?: OF INSTRUCTION)?|TEACHING LANGUAGE)\b/i],
  ["contents", /^COURSE DESCRIPTION\b/i],
  ["learningOutcomes", /^LEARNING OUTCOMES?\b/i],
];
const placeholder = /^(?:n\.?\/?a\.?|not applicable\.?|-+)$/i;
const quoteLimit = 200;

function identify(text: string, page: number, section: string | null) {
  for (const [field, pattern] of labels) {
    const match = pattern.exec(text);
    if (!match) continue;
    // The catalogue uses uppercase table labels even when it omits the colon.
    // Running prose in descriptions also starts with "Semester" and "Language".
    if (
      (field === "period" || field === "languages") &&
      match[0] !== match[0].toUpperCase() &&
      !/^\s*:/.test(text.slice(match[0].length))
    )
      continue;
    return {
      field,
      text,
      page,
      section,
      value: text
        .slice(match[0].length)
        .replace(/^\s*:\s*/, "")
        .trim(),
    };
  }
  return { field: null, text, page, section, value: "" };
}
type Line = ReturnType<typeof identify> & { row?: PdfRowEvidence };

function readCard(
  lines: Line[],
  labelledTitle: boolean,
): PrivateCourseCard | null {
  const quotes: PrivateCourseCard["quotes"] = [];
  const doubtfulFields: QualityIssue[] = [];
  const seen = new Set<ExtractedFieldName>();
  const supported = new Set<ExtractedFieldName>();
  let code = "";
  let title = null;
  for (const [index, line] of lines.entries()) {
    const previous = lines[index - 1];
    if (previous && line.page > previous.page + 1) return null;
    const { field } = line;
    if (!field) continue;
    if (seen.has(field)) return null;
    seen.add(field);
    let value = line.value;
    let evidence: Line = line;
    if (!value && (field === "contents" || field === "learningOutcomes")) {
      const next = lines[index + 1];
      // Quote at most the first body line. With bare course titles a stray line
      // could belong to the next card. Only an explicit placeholder is safe then.
      if (
        next &&
        !next.field &&
        next.section === line.text &&
        next.page <= line.page + 1 &&
        (labelledTitle || placeholder.test(next.text))
      ) {
        evidence = next;
        value = next.text;
      }
    }
    if (field === "credits" && (line.row?.continued || !line.row?.intact)) {
      doubtfulFields.push({ field, reason: "unparseable_credits" });
      continue;
    }
    if (!evidence.row?.intact) {
      if (field === "code") return null;
      continue;
    }
    if (field === "code") code = value;
    if (!value) continue;
    if (
      field !== "contents" &&
      field !== "learningOutcomes" &&
      evidence.text.length > quoteLimit
    )
      continue;
    // Keep an exact, bounded quotation and its physical page. These are solely
    // team consultation records, with no reusable sources.fragment identifier.
    quotes.push({
      field,
      page: evidence.page,
      text: evidence.text.slice(0, quoteLimit),
    });
    if (placeholder.test(value)) {
      doubtfulFields.push({ field, reason: "placeholder" });
      continue;
    }
    if (field === "credits") {
      const raw = pazmanyCreditRule.valuePattern.exec(line.text)?.[1] ?? "";
      const parsed = parseExactCredits(
        raw,
        pazmanyCreditRule.defaultCreditSystem,
      );
      if (!parsed.ok || !pazmanyCreditRule.exactCreditPattern.test(raw)) {
        doubtfulFields.push({
          field,
          reason: parsed.ok ? "unparseable_credits" : parsed.reason,
        });
        continue;
      }
    }
    if (field === "title") title = value;
    supported.add(field);
  }
  if (!code || !seen.has("period")) return null;
  const missingFields = labels
    .map(([field]) => field)
    .filter((field) => !supported.has(field));
  const critical = new Set(["code", "title", "credits", "contents"]);
  const reasons = [
    ...missingFields
      .filter((field) => critical.has(field))
      .map((field) => `missing:${field}`),
    ...doubtfulFields
      .filter(({ field }) => critical.has(field))
      .map(({ field, reason }) => `doubtful:${field}:${reason}`),
  ];
  return {
    code,
    title,
    quotes,
    quality: {
      missingFields,
      doubtfulFields,
      needsReview: reasons.length > 0,
      reasons,
    },
  };
}

/** Only repeated, delimited records can split a guide. A semester acts as
 * the boundary only when the catalogue has no labelled titles at all. */
function cardLayout(
  document: StructuredDocument,
  rows: PdfRows,
): Line[][] | null {
  const lines = document.sections.flatMap((section) => {
    const page = section.page;
    if (page === null) return [];
    const physical: Line[] = section.lines.map((text, index) => ({
      ...identify(text, page, section.heading),
      row: rows.get(section)?.[index],
    }));
    if (section.headingOnPage && section.heading)
      physical.unshift(identify(section.heading, page, section.heading));
    return physical;
  });
  const titles = lines.filter((line) => line.field === "title").length;
  const periods = lines.filter((line) => line.field === "period").length;
  const codes = lines.filter((line) => line.field === "code").length;
  // Two table cells flattened onto the same line cannot establish a boundary.
  if (
    lines.some((line) =>
      /\b(?:SUBJECT CODE|SUBJECT NAME|COURSE CODE|COURSE TITLE|COURSE NAME)\b/i.test(
        line.field ? line.value : line.text,
      ),
    )
  )
    return [];
  if (Math.max(titles, periods, codes) < 2) return null;
  const boundary = titles ? "title" : "period";
  const starts = lines.flatMap((line, index) =>
    line.field === boundary ? [index] : [],
  );
  const first = starts[0];
  if (
    first === undefined ||
    starts.length < 2 ||
    starts.length !== codes ||
    lines.slice(0, first).some((line) => line.field !== null)
  )
    return [];
  return starts.map((start, i) => lines.slice(start, starts[i + 1]));
}

export function pazmanyCourseBreaks(
  document: StructuredDocument,
  rows: PdfRows,
) {
  const breaks = new Set<PdfRowEvidence>();
  for (const lines of cardLayout(document, rows)?.slice(1) ?? []) {
    const row = lines[0]?.row;
    if (row) breaks.add(row);
  }
  return breaks;
}

/** null preserves the single-guide contract. An empty array keeps an ambiguous
 * catalogue blocked and exposes no potentially mixed evidence. */
export function readPazmanyCards(
  document: StructuredDocument,
  rows: PdfRows,
): PrivateCourseCard[] | null {
  const layout = cardLayout(document, rows);
  if (!layout) return null;
  const cards = new Map<string, PrivateCourseCard | null>();
  const truncatedPrefixes = new Set<string>();
  for (const lines of layout) {
    const card = readCard(lines, lines[0]?.field === "title");
    if (!card) return [];
    const key = card.code.toUpperCase();
    const truncated =
      /^([\p{L}\p{N}][\p{L}\p{N}._/-]{0,62}?)(?:…|\.{3})$/u.exec(key);
    if (truncated?.[1]) {
      truncatedPrefixes.add(truncated[1]);
      continue;
    }
    if (
      !/^[\p{L}\p{N}][\p{L}\p{N}._/-]{0,63}$/u.test(card.code) ||
      placeholder.test(card.code)
    )
      return [];
    // Both occurrences of a repeated code are ambiguous. A separate card
    // with an unambiguous boundary and a unique code still has an identity.
    cards.set(key, cards.has(key) ? null : card);
  }
  // An abbreviated identifier can also denote a fully printed sibling.
  const prefixes = [...truncatedPrefixes];
  return [...cards.values()].filter(
    (card): card is PrivateCourseCard =>
      card !== null &&
      !prefixes.some((prefix) => card.code.toUpperCase().startsWith(prefix)),
  );
}
