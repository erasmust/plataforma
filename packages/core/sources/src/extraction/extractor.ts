import type { ContentNormalizer, NormalizeInput } from "../normalizer.ts";
import {
  type CreditParseFailureReason,
  detectExplicitCreditSystem,
  findUnitBoundCreditMatches,
  parseBareCreditValue,
  parseExactCredits,
  type UnitBoundCreditParseResult,
} from "./credits.ts";
import {
  type HtmlCreditRule,
  htmlCreditRules,
  resolveHtmlCreditDeclarations,
} from "./html-credit-declarations.ts";
import {
  isConditionalOrUnstructuredLanguage,
  parseLanguagesList,
  resolveHtmlDeclarations,
  resolveSelectedHtmlLanguages,
} from "./html-declarations.ts";
import { type ParsedHtmlResult, parseHtmlDocument } from "./html-parser.ts";
import { displayPdfTitle, pdfLocatorCheck } from "./pdf-evidence.ts";
import { resolvePdfLanguages } from "./pdf-language-evidence.ts";
import { parsePdfDocument } from "./pdf-parser.ts";
import {
  pdfNoticeRows,
  sanitizeDocumentPii,
  scrubPiiText,
  stripInlinePiiLines,
  sumPiiBreakdown,
} from "./pii.ts";
import { normalizeLine } from "./text.ts";
import type {
  ConnectorExtractionProfile,
  ExtractedCredits,
  ExtractedFieldName,
  ExtractedFields,
  ExtractedFragment,
  ExtractionInput,
  ExtractionOutput,
  FieldExtractionRule,
  FragmentLocator,
  KeyValuePair,
  PdfRowEvidence,
  PdfRows,
  PiiRemovalBreakdown,
  QualityIssue,
  QualityReport,
  StructuredDocument,
  StructuredSection,
  SubsectionRules,
} from "./types.ts";
import { parseXlsxDocument } from "./xlsx-parser.ts";

export const EXTRACTOR_ENGINE_VERSION = "rules@1.0.0";

const ALL_FIELDS: readonly ExtractedFieldName[] = [
  "code",
  "title",
  "credits",
  "period",
  "languages",
  "contents",
  "learningOutcomes",
];

export const DEFAULT_CRITICAL_FIELDS: readonly ExtractedFieldName[] = [
  "code",
  "title",
  "credits",
  "contents",
];

const DEFAULT_PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /^(?:n\/?a\.?|none|null|tbd|tba|n\.?\s*d\.?|-+|—+|\.+)$/i,
];

type CandidateMatch = {
  text: string;
  locator: FragmentLocator;
  section?: StructuredSection;
  lineStart?: number;
  incompleteCreditRow?: boolean;
};

function matchesRegex(value: string, pattern: RegExp): boolean {
  pattern.lastIndex = 0;
  return pattern.test(value);
}

// Keep the verified relative path local to DEF-04. Identity, other fields and
// the returned document still see the original (uncertain) absolute selector.
function resolveHtmlCredits(
  document: StructuredDocument,
  rules: readonly HtmlCreditRule[],
  parsed: ParsedHtmlResult,
  issue: QualityIssue | null | undefined,
  isPlaceholder: (text: string) => boolean,
) {
  const standard = () =>
    resolveHtmlCreditDeclarations(document, rules, parsed, isPlaceholder);
  const anchor = parsed.courseCreditAnchor;
  if (
    !anchor ||
    issue?.field !== "code" ||
    issue.reason !== "unlocatable_evidence"
  )
    return standard();
  const onlyCredit = (doc: StructuredDocument) => {
    const matches = doc.sections.flatMap((section) =>
      section.pairs
        .filter((pair) =>
          rules.some((rule) => rule.labelPattern?.test(pair.label)),
        )
        .map((pair) => ({ section, pair })),
    );
    return matches.length === 1 ? matches[0] : undefined;
  };
  const original = onlyCredit(parsed.document);
  const clean = onlyCredit(document);
  const { pair, selector } = anchor;
  const position = pair.htmlValueAnchor;
  const offset = clean?.pair.valueOffset;
  const line = `${pair.label}: ${pair.value}`;
  if (
    original?.pair !== pair ||
    !position ||
    !clean ||
    original.section.id !== clean.section.id ||
    original.section.lines[position.lineIndex] !== line ||
    position.column !== pair.label.length + 2 ||
    clean.pair.selector !== null ||
    clean.pair.labelSelector !== null ||
    clean.pair.label !== pair.label ||
    clean.pair.value !== pair.value ||
    offset === undefined ||
    offset < position.column ||
    !clean.section.text.startsWith(line, offset - position.column) ||
    (offset > position.column &&
      clean.section.text[offset - position.column - 1] !== "\n") ||
    (offset + pair.value.length !== clean.section.text.length &&
      clean.section.text[offset + pair.value.length] !== "\n") ||
    parsed.querySelectorAll("a[href]").some(({ text }) => /\d/.test(text))
  )
    return standard();

  const anchored = (doc: StructuredDocument, target: KeyValuePair) => ({
    ...doc,
    sections: doc.sections.map((section) =>
      section.id !== clean.section.id
        ? section
        : {
            ...section,
            pairs: section.pairs.map((item) =>
              item === target ? { ...item, selector } : item,
            ),
          },
    ),
  });
  const result = resolveHtmlCreditDeclarations(
    anchored(document, clean.pair),
    rules,
    { ...parsed, document: anchored(parsed.document, pair) },
    isPlaceholder,
  );
  const [citation] = result.citations;
  if (
    result.citations.length !== 1 ||
    !citation ||
    citation.text !== pair.value ||
    citation.locator.selector !== selector ||
    citation.locator.startOffset !== offset ||
    citation.locator.endOffset !== offset + pair.value.length
  )
    return standard();
  return {
    ...result,
    citations: [
      { ...citation, locator: { ...citation.locator, selector: null } },
    ],
  };
}

function applyValuePattern(text: string, pattern?: RegExp): string | null {
  if (!pattern) return text.trim() || null;
  pattern.lastIndex = 0;
  const match = pattern.exec(text);
  if (!match) return null;
  const captured = match[1] ?? match[0];
  return captured.trim() || null;
}

export function isPlaceholder(
  value: string,
  extraPatterns?: RegExp[],
): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  const patterns = [...DEFAULT_PLACEHOLDER_PATTERNS, ...(extraPatterns ?? [])];
  return patterns.some((re) => matchesRegex(trimmed, re));
}

function computeLocator(
  section: StructuredSection | null,
  matchedText: string,
  overrideSelector?: string | null,
  from = 0,
): FragmentLocator {
  const haystack = section?.text ?? matchedText;
  const idx = haystack.indexOf(matchedText, from);
  const startOffset = Math.max(idx, 0);
  const endOffset = startOffset + matchedText.length;
  return {
    page: section?.page ?? null,
    section: section?.heading ?? null,
    selector:
      overrideSelector === undefined
        ? (section?.selector ?? null)
        : overrideSelector,
    startOffset,
    endOffset,
  };
}

function decodeFormComponent(raw: string): string | null {
  try {
    return decodeURIComponent(raw.replaceAll("+", " "));
  } catch {
    return null;
  }
}

/**
 * Resolves a single `sourceUrl` query parameter exclusively from the raw query
 * string so locator offsets never point into the URL path or another key.
 *
 * Offset semantics:
 * - `startOffset`/`endOffset` always span characters inside the matched
 *   parameter's raw value in `sourceUrl` (never the path, another key, or `0`
 *   on mismatch).
 * - When the extracted value appears literally in that raw value, offsets
 *   point to that exact literal substring inside the raw value.
 * - When percent-encoding prevents a literal substring match (for example
 *   `%32%30%33%34`), offsets span the full raw encoded value in `sourceUrl`,
 *   which decodes via `application/x-www-form-urlencoded` to the extracted
 *   value.
 * - Duplicate occurrences with conflicting or invalid values fail closed and
 *   leave the field unasserted.
 */
function findSourceUrlParamMatches(
  sourceUrl: string,
  paramName: string,
  valuePattern: RegExp | undefined,
  profile: ConnectorExtractionProfile,
): CandidateMatch[] {
  try {
    const parsed = new URL(sourceUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return [];
    }
  } catch {
    return [];
  }

  const hashIdx = sourceUrl.indexOf("#");
  const beforeHash = hashIdx >= 0 ? sourceUrl.slice(0, hashIdx) : sourceUrl;
  const queryIdx = beforeHash.indexOf("?");
  if (queryIdx < 0) return [];

  const rawQuery = beforeHash.slice(queryIdx + 1);
  if (!rawQuery) return [];

  type ParamHit = {
    extracted: string;
    startOffset: number;
    endOffset: number;
  };
  const hits: ParamHit[] = [];

  let cursor = 0;
  while (cursor <= rawQuery.length) {
    const ampIdx = rawQuery.indexOf("&", cursor);
    const segEnd = ampIdx >= 0 ? ampIdx : rawQuery.length;
    if (segEnd > cursor) {
      const segStartInUrl = queryIdx + 1 + cursor;
      const seg = rawQuery.slice(cursor, segEnd);
      const eqIdx = seg.indexOf("=");
      const rawKey = eqIdx >= 0 ? seg.slice(0, eqIdx) : seg;
      const decodedKey = decodeFormComponent(rawKey);
      if (decodedKey === paramName) {
        if (eqIdx < 0) return [];
        const rawValue = seg.slice(eqIdx + 1);
        const rawValueStart = segStartInUrl + eqIdx + 1;
        const rawValueEnd = segStartInUrl + seg.length;
        const decodedValue = decodeFormComponent(rawValue);
        if (decodedValue === null) return [];
        const scrubbed = scrubPiiText(normalizeLine(decodedValue), profile.pii);
        if (!scrubbed.text) return [];
        const extracted = applyValuePattern(scrubbed.text, valuePattern);
        if (!extracted) return [];

        const literalIdx = rawValue.indexOf(extracted);
        const startOffset =
          literalIdx >= 0 ? rawValueStart + literalIdx : rawValueStart;
        const endOffset =
          literalIdx >= 0 ? startOffset + extracted.length : rawValueEnd;

        hits.push({ extracted, startOffset, endOffset });
      }
    }
    if (ampIdx < 0) break;
    cursor = ampIdx + 1;
  }

  if (hits.length === 0) return [];

  const first = hits[0] as ParamHit;
  if (hits.some((hit) => hit.extracted !== first.extracted)) {
    return [];
  }

  return [
    {
      text: first.extracted,
      locator: {
        page: null,
        section: "source_url",
        selector: `query:${paramName}`,
        startOffset: first.startOffset,
        endOffset: first.endOffset,
      },
    },
  ];
}

function matchPdfCreditRow(
  section: StructuredSection,
  line: string,
  lineStart: number,
  row: PdfRowEvidence | undefined,
  rule: FieldExtractionRule,
): CandidateMatch | undefined {
  const label = rule.labelPattern?.exec(line)?.[0];
  if (!label) return;
  // The label may itself contain the captured value. Only a verified
  // group span can support a quote, including one retained for review.
  const span = rule.valuePattern?.exec(line)?.indices?.[1];
  const [start, end] = span ?? [0, line.length];
  const text = line.slice(start, end);
  const startOffset = lineStart + start;
  return {
    text,
    incompleteCreditRow:
      !row?.intact ||
      row.continued ||
      !span ||
      !/[^:\s]/.test(line.slice(label.length)) ||
      !section.text.startsWith(text, startOffset),
    locator: {
      page: section.page,
      section: section.heading,
      selector: section.selector,
      startOffset,
      endOffset: lineStart + end,
    },
  };
}

type CalendarRange = { start: number; end: number };

// Each independent part gets its own literal locator. Never quote a span
// across an intervening calendar clause, even within a single physical row.
function academicParts(
  section: StructuredSection,
  locator: FragmentLocator,
  cuts: readonly CalendarRange[],
) {
  const parts: CandidateMatch[] = [];
  let start = locator.startOffset;
  const append = (end: number) => {
    if (end <= start) return;
    const text = section.text.slice(start, end).trim();
    if (text)
      parts.push({
        text,
        locator: computeLocator(section, text, undefined, start),
        section,
      });
  };
  for (const cut of cuts) {
    if (cut.start >= locator.endOffset) break;
    append(cut.start);
    start = Math.max(start, cut.end);
  }
  append(locator.endOffset);
  return parts;
}

/**
 * A section followed by the ones nested under it, as they read in the page.
 *
 * No list of words finds every name. The reading stops where sanitizing removed
 * something (`original` differs) or a heading or line looks unsafe, and any
 * pasted heading sends the field to a person (`needsReview`).
 */
function sectionWithSubsections(
  document: StructuredDocument,
  originalSections: () => readonly StructuredSection[],
  index: number,
  profile: ConnectorExtractionProfile,
  subsections: SubsectionRules,
): { parts: CandidateMatch[]; needsReview: boolean } {
  const parent = document.sections[index];
  const parts: CandidateMatch[] = [];
  if (!parent) return { parts, needsReview: false };
  const fieldHeadings = Object.values(profile.fields).flatMap((rules) =>
    rules.flatMap(({ sectionHeadingPattern }) =>
      sectionHeadingPattern ? [sectionHeadingPattern] : [],
    ),
  );
  const append = (section: StructuredSection) => {
    const text = section.text.trim();
    if (text)
      parts.push({ text, locator: computeLocator(section, text), section });
  };
  append(parent);
  const nested = document.sections.slice(index + 1);
  const end = nested.findIndex(
    ({ heading, path }) =>
      path.length <= parent.path.length ||
      parent.path.some((title, depth) => path[depth] !== title) ||
      // A heading that declares a field is read by its own rule.
      (heading && matchesAnyRegex(heading, fieldHeadings)),
  );
  if (end >= 0) nested.length = end;
  if (!nested.length) return { parts, needsReview: false };

  const sameHeading = (section: StructuredSection) =>
    section.heading === parent.heading;
  const original = originalSections();
  const twins = original.filter(sameHeading);
  const occurrence = document.sections.slice(0, index).filter(sameHeading);
  const twin = twins[occurrence.length];
  if (
    !twin ||
    twins.length !== document.sections.filter(sameHeading).length ||
    twin.text !== parent.text
  )
    return { parts, needsReview: true };
  const start = original.indexOf(twin) + 1;
  for (const [offset, section] of nested.entries()) {
    const { heading } = section;
    const source = original[start + offset];
    if (
      !heading ||
      source?.heading !== heading ||
      source.text !== section.text ||
      subsections.unsafeHeading(heading) ||
      section.lines.some((line) =>
        line.split("\n").some((part) => subsections.unsafeLine(part)),
      )
    )
      break;
    parts.push({
      text: heading,
      locator: {
        page: section.page,
        section: parent.heading,
        selector: section.selector,
        startOffset: 0,
        endOffset: heading.length,
      },
    });
    append(section);
  }
  return { parts, needsReview: true };
}

function matchesAnyRegex(text: string, patterns: readonly RegExp[]) {
  return patterns.some((pattern) => matchesRegex(text, pattern));
}

function findRuleMatches(
  rule: FieldExtractionRule,
  cleanDoc: StructuredDocument,
  htmlResult: ParsedHtmlResult | null,
  profile: ConnectorExtractionProfile,
  sourceUrl: string | null,
  pdfPeriod?: ConnectorExtractionProfile["pdfPeriodEvidence"],
  titleRows?: ReadonlyMap<StructuredSection, Set<number>>,
  runningHeaderOffsets?: ReadonlyMap<StructuredSection, number>,
  onRunningHeaderOnly?: () => void,
  creditRows?: PdfRows,
  periodClauses?: ReadonlyMap<string, CalendarRange[]>,
  onPastedHeadings?: () => void,
  unsanitizedSections?: () => readonly StructuredSection[],
): CandidateMatch[] {
  const candidates: CandidateMatch[] = [];

  if (rule.selector && htmlResult) {
    for (const hit of htmlResult.querySelectorAll(rule.selector)) {
      // Defense in depth: filter inline PII lines and scrub patterns even on direct
      // selector hits (counts were already recorded during document sanitization).
      const safeLines = stripInlinePiiLines(
        hit.text.split("\n"),
        profile.pii?.inlineLabelPatterns,
        profile.pii?.inlineLinePatterns,
      ).kept;
      const scrubbed = scrubPiiText(safeLines.join("\n"), profile.pii);
      if (!scrubbed.text) continue;
      const extracted = applyValuePattern(scrubbed.text, rule.valuePattern);
      if (!extracted) continue;
      const startOffset = scrubbed.text.indexOf(extracted);
      const safeStart = Math.max(startOffset, 0);
      candidates.push({
        text: extracted,
        locator: {
          page: null,
          section: hit.section,
          selector: hit.selector,
          startOffset: safeStart,
          endOffset: safeStart + extracted.length,
        },
      });
    }
    if (candidates.length > 0) return candidates;
  }

  if (rule.sectionHeadingPattern) {
    for (const [index, section] of cleanDoc.sections.entries()) {
      if (
        rule.includeSubsections &&
        section.heading &&
        matchesRegex(section.heading, rule.sectionHeadingPattern)
      ) {
        const { parts, needsReview } = sectionWithSubsections(
          cleanDoc,
          unsanitizedSections ?? (() => []),
          index,
          profile,
          rule.includeSubsections,
        );
        candidates.push(...parts);
        if (needsReview) onPastedHeadings?.();
        continue;
      }
      if (
        section.heading &&
        matchesRegex(section.heading, rule.sectionHeadingPattern) &&
        section.text.length > 0
      ) {
        // An opening calendar clause remains section evidence, but the
        // academic field starts after it and still respects identity rows.
        const header = runningHeaderOffsets?.get(section) ?? 0;
        const cuts = periodClauses?.get(section.id);
        const first = cuts?.[0];
        const startFrom = Math.max(header, first?.start === 0 ? first.end : 0);
        let bodyText =
          cleanDoc.format === "pdf" &&
          profile.pii?.pdfTitleHeading?.test(section.heading)
            ? pdfTitleText(section, profile)
            : section.text.slice(startFrom);
        // A trailing public notice is supplementary evidence, never
        // part of the frequency. An interior cut was vetoed earlier.
        if (pdfPeriod && profile.pii?.pdfStaffNotice) {
          const firstNotice = pdfNoticeRows(
            section.lines,
            profile.pii.pdfStaffNotice,
          )
            .keys()
            .next().value;
          if (firstNotice !== undefined)
            bodyText = section.lines.slice(0, firstNotice).join("\n");
        }
        if (bodyText.length === 0) {
          if (header > 0 && startFrom === header) onRunningHeaderOnly?.();
          continue;
        }
        const literal =
          pdfPeriod && matchesRegex(section.heading, pdfPeriod.splitHeading)
            ? applyValuePattern(bodyText, pdfPeriod.valuePattern)
            : null;
        const extracted =
          literal ?? applyValuePattern(bodyText, rule.valuePattern);
        if (!extracted) continue;
        const locator = computeLocator(
          section,
          extracted,
          undefined,
          startFrom,
        );
        if (cuts) candidates.push(...academicParts(section, locator, cuts));
        else candidates.push({ text: extracted, locator, section });
      }
    }
    if (candidates.length > 0) return candidates;
  }

  if (rule.labelPattern) {
    const pairCandidates: CandidateMatch[] = [];
    for (const section of cleanDoc.sections) {
      for (const pair of section.pairs) {
        if (
          !rule.matchWholeLine &&
          matchesRegex(pair.label, rule.labelPattern)
        ) {
          const extracted = applyValuePattern(pair.value, rule.valuePattern);
          if (!extracted) continue;
          pairCandidates.push({
            text: extracted,
            locator: computeLocator(
              section,
              extracted,
              pair.selector ?? (profile.originalHtmlAnchors ? null : undefined),
              pair.valueOffset,
            ),
          });
        }
      }
    }
    if (pairCandidates.length > 0) return pairCandidates;

    for (const section of cleanDoc.sections) {
      let nextOffset = 0;
      const reserved = titleRows?.get(section);
      for (const [index, line] of section.lines.entries()) {
        const lineStart = nextOffset;
        nextOffset += line.length + 1;
        if (reserved?.has(index)) continue;
        if (creditRows && rule.matchWholeLine) {
          const match = matchPdfCreditRow(
            section,
            line,
            lineStart,
            creditRows.get(section)?.[index],
            rule,
          );
          if (match) candidates.push(match);
          continue;
        }
        if (matchesRegex(line, rule.labelPattern)) {
          const colonIdx = line.indexOf(":");
          let rawVal: string | null = null;
          if (colonIdx > 0 && !rule.matchWholeLine) {
            rawVal = line.slice(colonIdx + 1).trim();
          } else if (rule.valuePattern) {
            rawVal = line.trim();
          }
          if (!rawVal) continue;
          const extracted = applyValuePattern(rawVal, rule.valuePattern);
          if (!extracted) continue;
          // FU-01 captures a suffix. The same words can also occur in
          // the label itself or in an earlier, unrelated declaration.
          const literal = profile.pii?.pdfLiteralEvidence;
          const row = creditRows?.get(section)?.[index];
          candidates.push({
            text: extracted,
            ...(creditRows && (!row?.intact || row.continued)
              ? { incompleteCreditRow: true }
              : {}),
            ...(literal ? { section, lineStart } : {}),
            locator: computeLocator(
              section,
              extracted,
              undefined,
              literal && line.endsWith(extracted)
                ? lineStart + line.length - extracted.length
                : literal || rule.matchWholeLine
                  ? lineStart
                  : 0,
            ),
          });
        }
      }
    }
    if (candidates.length > 0) return candidates;
  }

  // Document text rules always take priority over sourceUrlParam fallback.
  if (rule.sourceUrlParam && sourceUrl) {
    return findSourceUrlParamMatches(
      sourceUrl,
      rule.sourceUrlParam,
      rule.valuePattern,
      profile,
    );
  }

  return candidates;
}

function pdfFieldLabels(profile: ConnectorExtractionProfile) {
  return Object.values(profile.fields).flatMap((rules) =>
    rules.flatMap((rule) => (rule.labelPattern ? [rule.labelPattern] : [])),
  );
}

// A PDF heading can contain several key/value rows. A title ends at
// the first independently labelled cell, not at an arbitrary line break
// or a colon in a subtitle. Keep the whole section for all other fields.
function pdfTitleText(
  section: StructuredSection,
  profile: ConnectorExtractionProfile,
) {
  if (!section.pairs.length) return section.text;
  const labels = pdfFieldLabels(profile);
  const fields = new Set(
    section.pairs
      .filter(
        ({ label }) =>
          labels.some((pattern) => matchesRegex(label, pattern)) ||
          profile.pii?.pdfStaffCell?.test(label) ||
          profile.pii?.pdfLanguageLine?.(null, `${label}:`),
      )
      .map(({ label }) => label),
  );
  let offset = 0;
  for (const line of section.lines) {
    const colon = line.indexOf(":");
    if (
      colon > 0 &&
      line.slice(colon + 1).trim() &&
      fields.has(line.slice(0, colon).trim())
    )
      return section.text.slice(0, offset).trimEnd();
    offset += line.length + 1;
  }
  return section.text;
}

// A carried heading is context, not a second declaration. Only a
// physically empty heading can give its first value to the following
// page. Select by the original section id so removing a private row
// cannot promote a later row. Read every independent label separately.
function pdfCodeCells(
  parsed: StructuredDocument,
  clean: StructuredDocument,
  heading: RegExp,
  inline: RegExp,
  profile: ConnectorExtractionProfile,
) {
  const labels = pdfFieldLabels(profile);
  // Original declarations can veto a record, never supply its citation.
  // Keep the distinction between an unrelated label, a damaged value and
  // a complete repeat that was withheld inside a private continuation.
  const firstRows = new Map<string, string>();
  const declared = new Set<string>();
  let interrupted = 0;
  const remember = (value: string) => {
    if (!value || /[:：]/.test(value)) {
      interrupted++;
      return false;
    }
    if (!isPlaceholder(value, profile.placeholderPatterns))
      declared.add(normalizeLine(value).toUpperCase());
    return true;
  };
  for (const [index, section] of parsed.sections.entries()) {
    for (const line of section.lines) {
      const pair = inline.exec(line);
      if (pair) remember(pair[1]?.trim() ?? "");
    }
    if (
      !section.headingOnPage ||
      !section.heading ||
      !matchesRegex(section.heading, heading)
    )
      continue;
    const next = parsed.sections[index + 1];
    const cell =
      section.lines.length === 0 &&
      next &&
      !next.headingOnPage &&
      next.heading === section.heading &&
      section.page !== null &&
      next.page === section.page + 1
        ? next
        : section;
    const first = cell.lines[0];
    if (!first) {
      interrupted++;
      continue;
    }
    const label = first.split(/[:：]/, 1)[0]?.trim() ?? "";
    if (
      inline.test(first) ||
      labels.some((pattern) => matchesRegex(label, pattern))
    )
      continue;
    if (remember(first)) firstRows.set(cell.id, first);
  }
  const sections = clean.sections.flatMap((section) => {
    const first = section.lines[0];
    if (!first || first !== firstRows.get(section.id)) return [];
    return [{ ...section, lines: [first], text: first }];
  });
  return { sections, declared, interrupted };
}

function multipleCourseCodes(
  matches: readonly CandidateMatch[],
  profile: ConnectorExtractionProfile,
) {
  const valid = matches.filter(
    (m) => !isPlaceholder(m.text, profile.placeholderPatterns),
  );
  return (
    new Set(valid.map((m) => normalizeLine(m.text).toUpperCase())).size > 1
  );
}

/** Reuse the extractor's document matches for HTML identity projections. */
export function hasMultipleHtmlCourseCodes(
  document: StructuredDocument,
  profile: ConnectorExtractionProfile,
  parsed: ParsedHtmlResult,
) {
  const matches = profile.fields.code?.flatMap((rule) =>
    findRuleMatches(rule, document, parsed, profile, null),
  );
  return multipleCourseCodes(matches ?? [], profile);
}

function normalizedCreditNumber(value: string): string {
  const [whole, fraction = ""] = value.split(".");
  return [whole?.replace(/^0+(?=\d)/, ""), fraction.replace(/0+$/, "")].join(
    ".",
  );
}

function creditKey({ value, system }: ExtractedCredits) {
  return `${system}.${normalizedCreditNumber(value)}`;
}

type CreditCandidateSource = "section" | "label" | "selector";

type CreditEvidenceCandidate = CandidateMatch & {
  parsed: UnitBoundCreditParseResult;
  source: CreditCandidateSource;
  explicitSystem: boolean;
};

function creditSourceSpecificity(source: CreditCandidateSource): number {
  return source === "section" ? 1 : 2;
}

function parsedResultKey(parsed: UnitBoundCreditParseResult): string {
  return parsed.ok ? `ok:${creditKey(parsed.credits)}` : `err:${parsed.reason}`;
}

function creditSpanKey(candidate: CreditEvidenceCandidate): string {
  const { page, startOffset, endOffset } = candidate.locator;
  return JSON.stringify([
    page,
    candidate.section?.id ?? null,
    startOffset,
    endOffset,
  ]);
}

function resolveSpanCandidates(
  group: readonly CreditEvidenceCandidate[],
): CreditEvidenceCandidate {
  const first = group[0] as CreditEvidenceCandidate;
  if (group.length === 1) return first;

  const maxSpecificity = Math.max(
    ...group.map((candidate) => creditSourceSpecificity(candidate.source)),
  );
  const primary = group.filter(
    (candidate) => creditSourceSpecificity(candidate.source) === maxSpecificity,
  );
  const secondary = group.filter(
    (candidate) => creditSourceSpecificity(candidate.source) < maxSpecificity,
  );

  const chosen = primary[0] as CreditEvidenceCandidate;
  const chosenKey = parsedResultKey(chosen.parsed);
  const primaryKeys = new Set(
    primary.map((candidate) => parsedResultKey(candidate.parsed)),
  );
  if (primaryKeys.size > 1) {
    return {
      ...chosen,
      parsed: { ok: false, reason: "conflicting_values" },
    };
  }

  for (const fallback of secondary) {
    if (parsedResultKey(fallback.parsed) === chosenKey) continue;
    const refinedSectionDefault =
      chosen.parsed.ok &&
      fallback.parsed.ok &&
      !fallback.explicitSystem &&
      normalizedCreditNumber(chosen.parsed.credits.value) ===
        normalizedCreditNumber(fallback.parsed.credits.value);
    if (!refinedSectionDefault) {
      return {
        ...chosen,
        parsed: { ok: false, reason: "conflicting_values" },
      };
    }
  }

  return chosen;
}

function findPairValueOffset(
  section: StructuredSection,
  label: string,
  value: string,
  valueOffset: number | undefined,
  usedOffsets: Set<number>,
): number {
  if (valueOffset !== undefined) return valueOffset;
  let lineOffset = 0;
  for (const line of section.lines) {
    const colonIdx = line.indexOf(":");
    if (colonIdx > 0 && line.slice(0, colonIdx).trim() === label) {
      const afterColon = line.slice(colonIdx + 1);
      const valIdx = afterColon.indexOf(value);
      if (valIdx >= 0) {
        const candidate = lineOffset + colonIdx + 1 + valIdx;
        if (!usedOffsets.has(candidate)) {
          usedOffsets.add(candidate);
          return candidate;
        }
      }
    }
    lineOffset += line.length + 1;
  }
  return Math.max(section.text.indexOf(value), 0);
}

function resolveCreditEvidence(
  rules: readonly FieldExtractionRule[],
  cleanDoc: StructuredDocument,
  htmlResult: ParsedHtmlResult | null,
  profile: ConnectorExtractionProfile,
  interrupted: boolean,
  titleRows?: ReadonlyMap<StructuredSection, Set<number>>,
): {
  credits: ExtractedCredits | null;
  citation: CandidateMatch | null;
  reason: CreditParseFailureReason | "placeholder" | null;
} {
  const candidatesBySpan = new Map<string, CreditEvidenceCandidate[]>();
  let sawDeclaration = false;
  let sawPlaceholder = false;

  const addCandidate = (candidate: CreditEvidenceCandidate) => {
    const key = creditSpanKey(candidate);
    const existing = candidatesBySpan.get(key);
    if (existing) {
      existing.push(candidate);
    } else {
      candidatesBySpan.set(key, [candidate]);
    }
  };

  const inspectTarget = (
    rule: FieldExtractionRule,
    rawText: string,
    section: StructuredSection | null,
    selector: string | null | undefined,
    baseOffset: number,
    source: CreditCandidateSource,
    lineStart?: number,
    labelSystem?: string | null,
  ) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    sawDeclaration = true;
    if (isPlaceholder(trimmed, profile.placeholderPatterns)) {
      sawPlaceholder = true;
      return;
    }

    const leadingTrim = rawText.indexOf(trimmed);
    const trimmedOffset = baseOffset + Math.max(leadingTrim, 0);

    if (rule.creditEvidence === "unit_bound_or_bare_number") {
      const bare = parseBareCreditValue(trimmed, rule.defaultCreditSystem);
      if (bare) {
        addCandidate({
          text: trimmed,
          ...(section ? { section } : {}),
          ...(lineStart !== undefined ? { lineStart } : {}),
          locator: {
            page: section?.page ?? null,
            section: section?.heading ?? null,
            selector:
              selector === undefined ? (section?.selector ?? null) : selector,
            startOffset: trimmedOffset,
            endOffset: trimmedOffset + trimmed.length,
          },
          parsed: bare,
          source,
          explicitSystem: detectExplicitCreditSystem(trimmed) !== null,
        });
        return;
      }
    }

    const hits = findUnitBoundCreditMatches(rawText, rule.defaultCreditSystem);
    for (const hit of hits) {
      const startOffset = baseOffset + hit.startOffset;
      const endOffset = baseOffset + hit.endOffset;
      addCandidate({
        text: hit.text,
        ...(section ? { section } : {}),
        ...(lineStart !== undefined ? { lineStart } : {}),
        locator: {
          page: section?.page ?? null,
          section: section?.heading ?? null,
          selector:
            selector === undefined ? (section?.selector ?? null) : selector,
          startOffset,
          endOffset,
        },
        // An explicit unit in a label is evidence, unlike a section default.
        parsed:
          hit.parsed.ok &&
          labelSystem &&
          labelSystem !== hit.parsed.credits.system
            ? { ok: false, reason: "conflicting_values" }
            : hit.parsed,
        source,
        explicitSystem: detectExplicitCreditSystem(hit.text) !== null,
      });
    }
  };

  for (const [ruleIndex, rule] of rules.entries()) {
    if (interrupted && !rule.sectionHeadingPattern) continue;

    if (rule.selector && htmlResult) {
      let selectorHitIndex = 0;
      for (const hit of htmlResult.querySelectorAll(rule.selector)) {
        const hitIndex = selectorHitIndex++;
        const safeLines = stripInlinePiiLines(
          hit.text.split("\n"),
          profile.pii?.inlineLabelPatterns,
          profile.pii?.inlineLinePatterns,
        ).kept;
        const scrubbed = scrubPiiText(safeLines.join("\n"), profile.pii);
        if (!scrubbed.text) continue;
        inspectTarget(
          rule,
          scrubbed.text,
          {
            id: hit.selector
              ? `html-selector:${hit.selector}`
              : `html-selector:${ruleIndex}:${hitIndex}`,
            heading: hit.section,
            path: hit.section ? [hit.section] : [],
            page: null,
            selector: hit.selector,
            lines: scrubbed.text.split("\n"),
            text: scrubbed.text,
            pairs: [],
          },
          hit.selector,
          0,
          "selector",
        );
      }
    }

    if (rule.sectionHeadingPattern) {
      for (const section of cleanDoc.sections) {
        if (
          section.heading &&
          matchesRegex(section.heading, rule.sectionHeadingPattern) &&
          section.text.length > 0
        ) {
          inspectTarget(rule, section.text, section, undefined, 0, "section");
        }
      }
    }

    if (rule.labelPattern) {
      let matchedPairs = false;
      for (const section of cleanDoc.sections) {
        const usedOffsets = new Set<number>();
        for (const pair of section.pairs) {
          if (
            !rule.matchWholeLine &&
            matchesRegex(pair.label, rule.labelPattern)
          ) {
            matchedPairs = true;
            const offset = findPairValueOffset(
              section,
              pair.label,
              pair.value,
              pair.valueOffset,
              usedOffsets,
            );
            inspectTarget(
              rule,
              pair.value,
              section,
              pair.selector ?? (profile.originalHtmlAnchors ? null : undefined),
              offset,
              "label",
              undefined,
              detectExplicitCreditSystem(pair.label),
            );
          }
        }
      }
      if (!matchedPairs) {
        for (const section of cleanDoc.sections) {
          let nextOffset = 0;
          const reserved = titleRows?.get(section);
          for (const [index, line] of section.lines.entries()) {
            const lineStart = nextOffset;
            nextOffset += line.length + 1;
            if (reserved?.has(index)) continue;
            if (!matchesRegex(line, rule.labelPattern)) continue;
            const colonIdx = line.indexOf(":");
            if (colonIdx > 0 && !rule.matchWholeLine) {
              const rawVal = line.slice(colonIdx + 1);
              if (!rawVal.trim()) continue;
              inspectTarget(
                rule,
                rawVal,
                section,
                undefined,
                lineStart + colonIdx + 1,
                "label",
                profile.pii?.pdfLiteralEvidence ? lineStart : undefined,
              );
            } else if (rule.valuePattern) {
              const extracted = applyValuePattern(
                line.trim(),
                rule.valuePattern,
              );
              if (!extracted) continue;
              const offset = line.indexOf(extracted);
              inspectTarget(
                rule,
                extracted,
                section,
                undefined,
                lineStart + Math.max(offset, 0),
                "label",
                profile.pii?.pdfLiteralEvidence ? lineStart : undefined,
              );
            }
          }
        }
      }
    }
  }

  const candidates = [...candidatesBySpan.values()].map(resolveSpanCandidates);
  if (candidates.length === 0) {
    if (sawPlaceholder) {
      return { credits: null, citation: null, reason: "placeholder" };
    }
    if (sawDeclaration) {
      return { credits: null, citation: null, reason: "unparseable_credits" };
    }
    return { credits: null, citation: null, reason: null };
  }

  if (candidates.length === 1) {
    const only = candidates[0] as CreditEvidenceCandidate;
    if (sawPlaceholder) {
      return { credits: null, citation: null, reason: "conflicting_values" };
    }
    if (!only.parsed.ok) {
      return { credits: null, citation: null, reason: only.parsed.reason };
    }
    return {
      credits: only.parsed.credits,
      citation: only,
      reason: null,
    };
  }

  const failureReasons = new Set(
    candidates.map((c) => (c.parsed.ok ? null : c.parsed.reason)),
  );
  const singleFailure =
    failureReasons.size === 1 ? [...failureReasons][0] : null;
  return {
    credits: null,
    citation: null,
    reason: singleFailure ?? "conflicting_values",
  };
}

function isMultiPartField(
  field: ExtractedFieldName,
): field is "contents" | "learningOutcomes" {
  return field === "contents" || field === "learningOutcomes";
}

/** Repeated headings can share both page and text. Compare by parser id
 * and only return references to sanitized sections. */
export function checkPdfPeriodEvidence(
  parsed: StructuredDocument,
  clean: StructuredDocument,
  profile: ConnectorExtractionProfile,
  // Grouping identical coordinates for citation does not remove a section.
  sourceSections: readonly StructuredSection[] = clean.sections,
) {
  const pattern = profile.pdfPeriodEvidence?.heading;
  if (!pattern || parsed.format !== "pdf") return;
  const retained = new Map(sourceSections.map((s) => [s.id, s]));
  const interrupted = new Set<StructuredSection>();
  const qualifier = profile.pdfPeriodEvidence?.continuation;
  const creditContinuations = new Set<string>();
  let continued = false;
  const clauses = new Map<string, CalendarRange[]>();
  type ClauseRow = { section: StructuredSection; line: string; start: number };
  let pending: ClauseRow[] | null = null;
  // Defer all cuts until the complete logical clause has been read. The
  // combined text only locates clauses. Each cut still belongs to
  // its own sanitized section, including a reprint on the next page.
  function finishClause() {
    const rows = pending;
    pending = null;
    if (!qualifier || !rows?.length) return;
    const reading = rows.map(({ line }) => line).join("\n");
    if (!matchesRegex(reading, qualifier.opening)) return;
    continued = true;
    // Sweep both sets of ordered intervals once. Whitespace in the
    // classifier occupies one position per row, regardless of page breaks.
    const cuts = qualifier.calendarRanges(reading).values();
    let cut = cuts.next().value;
    let offset = 0;
    for (const { section, line, start } of rows) {
      const limit = offset + line.length;
      while (cut && cut.start < limit) {
        const spans = clauses.get(section.id) ?? [];
        const from = start + Math.max(0, cut.start - offset);
        let end = start + Math.min(line.length, cut.end - offset);
        while (
          end < section.text.length &&
          /\s/u.test(section.text.charAt(end))
        )
          end++;
        const last = spans.at(-1);
        if (last && (cut.start < offset || last.end >= from)) last.end = end;
        else
          spans.push({
            start: cut.start === 0 || cut.start < offset ? 0 : from,
            end,
          });
        clauses.set(section.id, spans);
        if (cut.end > limit) break;
        cut = cuts.next().value;
      }
      offset = limit + 1;
    }
  }
  for (const [index, original] of parsed.sections.entries()) {
    const section = retained.get(original.id);
    // Both labelled pairs and whole frequency sections can be qualified
    // across a heading. Wait for the first substantive sanitized row,
    // skipping empty page continuations, removed contacts and notices.
    // Lookahead is for withholding only. Never join these rows in a quote.
    const previous = pending?.at(-1);
    // Do not close a possible two-row opener just because a heading
    // intervenes. Once confirmed, only its own heading can be repeated.
    if (
      previous &&
      qualifier &&
      original.headingOnPage &&
      previous.section.heading?.toLowerCase() !==
        original.heading?.toLowerCase() &&
      (pending?.length !== 1 || matchesRegex(previous.line, qualifier.opening))
    )
      finishClause();
    if (pending && qualifier && section) {
      const publicRows = pdfNoticeRows(
        section.lines,
        profile.pii?.pdfStaffNotice,
        section.pdfLineBreaks,
      );
      let offset = 0;
      for (const [i, line] of section.lines.entries()) {
        const start = offset;
        offset += line.length + 1;
        if (!line.trim() || publicRows.has(i)) continue;
        // A standalone credit pair is not the next substantive clause.
        if (profile.pii?.pdfStaffPair?.(line) === "credits") continue;
        // A label left without a value after scrubbing a contact is
        // not an intervening statement. An exception label still counts.
        if (
          /^[^:：]+[:：]$/u.test(line) &&
          !matchesRegex(line, qualifier.opening)
        )
          continue;
        pending.push({ section, line, start });
        // Only a two-word opening can need a second row to resolve it.
        if (
          pending.length === 2 &&
          !matchesRegex(`${pending[0]?.line}\n${line}`, qualifier.opening)
        ) {
          pending = null;
          break;
        }
      }
    }
    const next = parsed.sections[index + 1];
    const notices = pdfNoticeRows(
      original.lines,
      profile.pii?.pdfStaffNotice,
      original.pdfLineBreaks,
    );
    // The parser builds pairs from individual rows. Check the original
    // block before redaction so a missing row cannot close a period.
    const periodLabels = new Set(
      original.pairs
        .filter(({ label }) =>
          profile.fields.period?.some(
            (rule) =>
              rule.labelPattern && matchesRegex(label, rule.labelPattern),
          ),
        )
        .map(({ label }) => label),
    );
    const separateCredit =
      next &&
      !next.headingOnPage &&
      next.lines.length === 1 &&
      next.text === retained.get(next.id)?.text &&
      profile.pii?.pdfStaffPair?.(next.text) === "credits" &&
      (!parsed.sections[index + 2] ||
        parsed.sections[index + 2]?.headingOnPage);
    if (periodLabels.size) {
      // An unknown label can itself be a condition ("Except: ...").
      const labels = new Set(
        original.pairs
          .filter(({ label }) =>
            Object.values(profile.fields).some((rules) =>
              rules?.some(
                (rule) =>
                  rule.labelPattern && matchesRegex(label, rule.labelPattern),
              ),
            ),
          )
          .map(({ label }) => label),
      );
      let open = false;
      for (const [row, line] of original.lines.entries()) {
        const colon = line.indexOf(":");
        const label = colon > 0 ? line.slice(0, colon).trim() : "";
        // A credit pair has its own citation, not authority to terminate
        // a period. Check the following clause on this page as well.
        if (open && profile.pii?.pdfStaffPair?.(line) === "credits") continue;
        if (labels.has(label)) open = periodLabels.has(label);
        else if (open && !notices.has(row)) continued = true;
      }
      if (open && next) {
        // A sole, intact credit pair can close the preceding pair on
        // either page. The next clause still has to pass the qualifier
        // check. No row from that page becomes part of the period quote.
        if ((!next.headingOnPage && !separateCredit) || !retained.has(next.id))
          continued = true;
        finishClause();
        pending = [];
      }
    }
    if (!original.heading || !matchesRegex(original.heading, pattern)) continue;
    if (!section || creditContinuations.has(original.id)) continue;
    // The parser repeats the heading when a page opens with a credit
    // pair. Keep that pair available to credits, not as another frequency.
    if (separateCredit && original.headingOnPage && next)
      creditContinuations.add(next.id);
    finishClause();
    pending = [];
    // A discarded section can swallow the rest of the value even when
    // sanitization did not change a single character of its visible prefix.
    const firstNotice = notices.keys().next().value;
    if (
      original.text !== section.text ||
      (next && !retained.has(next.id)) ||
      firstNotice === 0 ||
      (firstNotice !== undefined &&
        original.lines.length - firstNotice !== notices.size)
    ) {
      interrupted.add(section);
    }
    // An inherited heading can carry a condition on the next page. Keep
    // clean per-page fragments, but no single locator covers the value.
    if (!section.headingOnPage) continued = true;
  }
  finishClause();
  return {
    interrupted,
    creditContinuations,
    clauses,
    partial: continued || interrupted.size > 0,
  };
}

// A null event records a removed declaration, never its text or row number.
// Physical continuations have already been checked when this pass starts.
type PdfCreditEvent = { row: PdfRowEvidence; declaration: boolean } | null;

type PdfEvidence = {
  rows: PdfRows;
  courses?: (PdfRowEvidence | null)[][];
};

function groupPdfDeclarations(
  events: PdfCreditEvent[],
  breaks: ReadonlySet<PdfRowEvidence>,
) {
  let course: (PdfRowEvidence | null)[] = [];
  const courses = [course];
  for (const event of events) {
    if (!event) {
      course.push(null);
      continue;
    }
    if (breaks.has(event.row)) {
      course = [];
      courses.push(course);
    }
    if (event.declaration) course.push(event.row);
  }
  return courses;
}

// Both readers require intact evidence. If a declaration was lost, none of
// the course's remaining figures can stand alone. Keep the physical flags
// untouched for normalization and withhold only the affected credit rows.
function creditRowsForExtraction(evidence: PdfEvidence | undefined) {
  if (!evidence?.courses) return evidence?.rows;
  const withheld = new Set(
    evidence.courses.filter((course) => course.includes(null)).flat(),
  );
  const rows = new Map<StructuredSection, PdfRowEvidence[]>();
  for (const [section, lines] of evidence.rows) {
    rows.set(
      section,
      lines.map((row) => (withheld.has(row) ? { ...row, intact: false } : row)),
    );
  }
  return rows;
}

/** Replay only the simple inline PDF filters used by this opt-in profile.
 * Match the complete ordered projection before trusting any occurrence.
 * Neither removed text nor its positions leave this function. */
function pdfRowEvidence(
  parsed: StructuredDocument,
  clean: StructuredDocument,
  profile: ConnectorExtractionProfile,
): PdfEvidence | undefined {
  const rules = profile.pdfCreditRows;
  if (!rules || parsed.format !== "pdf") return;
  const rows = new Map<StructuredSection, PdfRowEvidence[]>();
  const sections = new Map(clean.sections.map((s) => [s.id, s]));
  const events: PdfCreditEvent[] = [];
  // A staff row can start in a later column. Only the part preceding
  // the first role can signal lost evidence, never the role's value.
  const beforeRole = (line: string) => {
    let end = line.length;
    for (const pattern of profile.pii?.inlineLinePatterns ?? []) {
      const start = line.search(pattern);
      if (start >= 0) end = Math.min(end, start);
    }
    return line.slice(0, end).trimEnd();
  };
  // Only delimiters matter inside a removed note. Its outer opener must
  // precede the role. Nested aliases cannot close it, and prose after the
  // outer closer means the note was not terminal. A missing closer is
  // possible on an interrupted PDF line.
  const terminalNoteStart = (line: string, role: number) => {
    const closers: string[] = [];
    let start: number | undefined;
    for (const { index, 0: token } of line.matchAll(/[()[\]]/g)) {
      if (token === "(" || token === "[") {
        if (!closers.length) {
          if (index >= role) return;
          start = index;
        }
        closers.push(token === "(" ? ")" : "]");
      } else if (token === closers.at(-1)) {
        closers.pop();
        if (!closers.length) {
          if (index >= role)
            return index === line.length - 1 ||
              (index === line.length - 2 && line.endsWith("."))
              ? start
              : undefined;
          start = undefined;
        }
      }
    }
    return start;
  };
  // Keep edge operators during contact cleanup. The guarded views can
  // only invalidate evidence, never supply a row or a citation.
  const keepOperators = (value: string) =>
    scrubPiiText(`# ${value} #`, profile.pii).text.slice(2, -2);
  let pending = false;
  let adjacent: { row: PdfRowEvidence; page: number } | undefined;
  for (const section of parsed.sections) {
    const target = sections.get(section.id);
    // The parser omits private pages. Only the declaration's own page
    // and its immediate physical successor can contain a continuation.
    const page = section.page;
    if (
      section.headingOnPage ||
      (adjacent && page !== adjacent.page && page !== adjacent.page + 1)
    )
      adjacent = undefined;
    const heading = section.heading;
    if (
      heading &&
      profile.pii?.sectionHeadingPatterns?.some((pattern) =>
        matchesRegex(heading, pattern),
      )
    ) {
      pending = false;
      continue;
    }
    pending = pending && !section.headingOnPage;
    const evidence: PdfRowEvidence[] = [];
    // Replay by occurrence, including suppressed rows in their physical order.
    for (const line of section.text.split("\n")) {
      const { kept, count, awaitingValue } = stripInlinePiiLines(
        [line],
        profile.pii?.inlineLabelPatterns,
        profile.pii?.inlineLinePatterns,
        pending,
      );
      pending = awaitingValue;
      const removed = kept.length === 0;
      const prefix = removed ? beforeRole(line) : line;
      if (!prefix) continue;
      const { text, breakdown } = scrubPiiText(prefix, profile.pii);
      // Wrapped staff names or initials may themselves spell a unit.
      if (removed && !count && /^[\p{L}\p{M}. ]+$/u.test(text)) continue;
      const beforeStaff = removed && prefix !== line;
      const redacted = sumPiiBreakdown(breakdown) > 0;
      const untrimmed =
        redacted && (beforeStaff || adjacent) ? keepOperators(prefix) : prefix;
      const declaration = matchesRegex(text, rules.declaration);
      const alternatives = text === untrimmed ? [] : [untrimmed];
      // Test a neutral note alongside the original prefix, which may
      // itself contain an explicit operand. Neither view is citable.
      if (beforeStaff) {
        const start = terminalNoteStart(line, prefix.length);
        if (start !== undefined) {
          const annotated = `${prefix.slice(0, start)}[...]`;
          alternatives.push(keepOperators(annotated));
        }
      }
      if (
        (removed && declaration) ||
        (beforeStaff &&
          alternatives.some((value) => matchesRegex(value, rules.declaration)))
      ) {
        events.push(null);
        adjacent = undefined;
        continue;
      }
      if (adjacent) {
        if (
          (!removed && redacted && !text) ||
          rules.continuations.some(
            (pattern) =>
              matchesRegex(text, pattern) ||
              alternatives.some((value) => matchesRegex(value, pattern)),
          )
        )
          adjacent.row.continued = true;
      }
      if (removed || !text) continue;
      if (!target || target.lines[evidence.length] !== text)
        return { rows: new Map() };
      const row = { intact: text === line, continued: false };
      evidence.push(row);
      events.push({ row, declaration });
      adjacent = declaration && page !== null ? { row, page } : undefined;
    }
    pending = !!profile.pii?.continueInlineAcrossPages && pending;
    if (target) {
      if (target.lines.length !== evidence.length) return { rows: new Map() };
      rows.set(target, evidence);
    }
  }
  if (!events.includes(null)) return { rows };
  const courses = groupPdfDeclarations(events, rules.courseBreaks(clean, rows));
  return { rows, courses };
}

// A table can be read with the value before its label, across the boundary.
const TAIL_BOUNDARY_ROWS = 3;

function sectionRows(
  section: StructuredSection,
  kept: readonly number[],
): StructuredSection {
  const move = (rows: readonly number[]) =>
    rows.flatMap((row) => {
      const index = kept.indexOf(row);
      return index < 0 ? [] : [index];
    });
  const lines = kept.flatMap((row) => section.lines[row] ?? []);
  const { pdfRoleEnds, pdfLineBreaks, pdfPersonalCells: cells } = section;
  return {
    ...section,
    lines,
    text: lines.join("\n"),
    pairs: [],
    ...(pdfRoleEnds ? { pdfRoleEnds: move(pdfRoleEnds) } : {}),
    ...(pdfLineBreaks ? { pdfLineBreaks: move(pdfLineBreaks) } : {}),
    ...(cells
      ? {
          pdfPersonalCells: {
            heading: cells.heading,
            rows: move(cells.rows),
            ...(cells.tutoringRows
              ? { tutoringRows: move(cells.tutoringRows) }
              : {}),
            ...(cells.inlinePrefixRows
              ? { inlinePrefixRows: move(cells.inlinePrefixRows) }
              : {}),
          },
        }
      : {}),
  };
}

/**
 * Whether the doubt about a name comes only from closing sections that no field
 * reads. They must follow the syllabus with the exact headings of the template,
 * once and in order: a topic may look like one of them and cut the syllabus.
 * The sections before them are sanitized again with the rows at the boundary,
 * so a doubt there still counts.
 */
function ambiguousOnlyInUnreadTail(
  document: StructuredDocument,
  fragments: readonly ExtractedFragment[],
  profile: ConnectorExtractionProfile,
) {
  const tail = profile.pdfUnreadTail;
  if (!tail || document.format !== "pdf") return false;
  const { sections } = document;
  const position = ({ heading }: { heading: string | null }) =>
    heading
      ? tail.headings.findIndex((pattern) => matchesRegex(heading, pattern))
      : -1;
  const start = sections.findIndex((section) => position(section) === 0);
  const syllabus = sections[start - 1]?.heading;
  if (
    !syllabus ||
    !profile.fields.contents?.some(
      ({ sectionHeadingPattern }) =>
        sectionHeadingPattern && matchesRegex(syllabus, sectionHeadingPattern),
    ) ||
    sections.slice(0, start).some((section) => position(section) >= 0)
  )
    return false;
  let last = 0;
  let page = sections[start]?.page;
  for (const section of sections.slice(start + 1)) {
    const next = position(section);
    // A heading repeats only when its section continues on another page.
    const follows = next === last ? section.page !== page : next === last + 1;
    if (!follows) return false;
    last = next;
    page = section.page;
  }
  if (last < tail.headings.length - 2) return false;
  if (
    fragments.some(({ locator }) => position({ heading: locator.section }) >= 0)
  )
    return false;

  // The boundary can span several pages, or a section without rows.
  const boundary: StructuredSection[] = [];
  let pending = TAIL_BOUNDARY_ROWS;
  for (const section of sections.slice(start)) {
    if (!pending) break;
    const kept = [...section.lines.keys()]
      .filter((row) => !matchesRegex(section.lines[row] ?? "", tail.unnamedRow))
      .slice(0, pending);
    pending -= kept.length;
    boundary.push(sectionRows(section, kept));
  }
  const read = sanitizeDocumentPii(
    { ...document, sections: [...sections.slice(0, start), ...boundary] },
    profile.pii,
    undefined,
    profile.pdfPeriodEvidence?.heading,
    profile.pdfRunningTitle,
  );
  return !read.document.ambiguousNameBoundary;
}

/**
 * Pure, deterministic document extraction pipeline (I1-06):
 * 1. Parses HTML or PDF into structured pages and sections.
 * 2. Strips all PII (metadata, declared sections/columns/inline zones, emails,
 *    phones and personal URLs) before creating any fields or fragments.
 * 3. Extracts structured academic fields using the connector profile rules,
 *    preserving exact decimal credit strings (never float).
 * 4. Emits immutable PII-free fragments with page/section/offset locators and
 *    a quality report determining whether the capture must go to `in_review`.
 */
export async function extractDocument(
  input: ExtractionInput,
  profile: ConnectorExtractionProfile,
): Promise<ExtractionOutput> {
  if (!profile.pdfCellTables) return extractInOrder(input, profile);
  const visual = await extractInOrder(input, {
    ...profile,
    pdfCellTables: undefined,
  });
  if (!visual.fields.contents) return visual;
  try {
    const byCell = await extractInOrder(input, profile);
    return onlyReordersContents(visual, byCell) ? byCell : visual;
  } catch {
    // The second reading is optional. The first one is already valid.
    return visual;
  }
}

/**
 * Privacy rules read neighbouring rows, and a cell can look like a heading or a
 * declaration. Moving text must not reveal, lose or reinterpret any of it.
 */
function onlyReordersContents(
  visual: ExtractionOutput,
  byCell: ExtractionOutput,
): boolean {
  const words = (text: string) => text.split(/\s+/).filter(Boolean).sort();
  const summary = ({
    document,
    fields,
    fragments,
    ...rest
  }: ExtractionOutput) => {
    const { pages, sections, ...flags } = document;
    return JSON.stringify([
      rest.qualityReport,
      flags,
      { ...fields, contents: words(fields.contents ?? "") },
      fragments
        .filter(({ field }) => field !== "contents" && field !== "section")
        .map(({ field, text }) => [field, text]),
      pages.map(({ text }) => words(text)),
      sections.map(({ heading, page, text }) => [heading, page, words(text)]),
    ]);
  };
  return summary(visual) === summary(byCell);
}

async function extractInOrder(
  input: ExtractionInput,
  profile: ConnectorExtractionProfile,
): Promise<ExtractionOutput> {
  let htmlResult: ParsedHtmlResult | null = null;
  let parsedDoc: StructuredDocument;

  if (profile.format === "html") {
    htmlResult = parseHtmlDocument(
      input.bytes,
      profile,
      input.contentType,
      !!profile.selectHtmlLanguageDeclarations,
    );
    parsedDoc = htmlResult.document;
  } else if (profile.format === "pdf") {
    parsedDoc = await parsePdfDocument(input.bytes, profile);
  } else {
    parsedDoc = parseXlsxDocument(input.bytes, profile);
  }

  // Only compared with the clean sections, never cited or stored.
  let unsanitized: readonly StructuredSection[] | undefined;
  const unsanitizedSections = () => {
    unsanitized ??= parseHtmlDocument(
      input.bytes,
      { ...profile, pii: undefined },
      input.contentType,
    ).document.sections;
    return unsanitized;
  };

  const sanitized = sanitizeDocumentPii(
    parsedDoc,
    profile.pii,
    htmlResult?.textAnchors,
    profile.pdfPeriodEvidence?.heading,
    profile.pdfRunningTitle,
  );
  const cleanDoc = sanitized.document;
  const pdfPeriods = checkPdfPeriodEvidence(
    parsedDoc,
    cleanDoc,
    profile,
    sanitized.pdfLanguageSources?.sections,
  );
  const breakdown: PiiRemovalBreakdown = { ...sanitized.breakdown };

  const fields: ExtractedFields = {
    code: null,
    title: null,
    credits: null,
    period: null,
    languages: [],
    contents: null,
    learningOutcomes: null,
  };

  const fragments: ExtractedFragment[] = [];
  const doubtfulFields: QualityIssue[] = [];
  const canCite =
    (sanitized.pdfTitles || profile.pii?.pdfTrackContactSpans) &&
    sanitized.pdfTextRanges
      ? pdfLocatorCheck(sanitized.pdfTextRanges)
      : undefined;
  const declarations = sanitized.pdfDeclarations;
  const unlocatable = new Set<ExtractedFieldName>(declarations?.damaged);
  let reviewUnstructuredLanguage = false;
  let orderIndex = 0;

  const pushFragment = (
    field: ExtractedFragment["field"],
    text: string,
    locator: FragmentLocator,
  ) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (canCite && !canCite(locator, trimmed)) {
      if (field !== "section") unlocatable.add(field);
      return;
    }
    fragments.push({
      field,
      text: trimmed,
      locator,
      orderIndex: orderIndex++,
    });
  };

  const pushDeclaration = (
    field: ExtractedFieldName,
    match: CandidateMatch,
  ) => {
    const { section, lineStart, locator, text } = match;
    if (
      declarations &&
      lineStart !== undefined &&
      (!section || !declarations.intact.get(section)?.has(lineStart))
    ) {
      unlocatable.add(field);
      return;
    }
    pushFragment(field, text, locator);
  };

  const pdfRows = creditRowsForExtraction(
    pdfRowEvidence(parsedDoc, cleanDoc, profile),
  );
  const cards =
    profile.privateCourseCards?.(cleanDoc, pdfRows ?? new Map()) ?? null;
  const courseIssue = htmlResult?.checkCourseRows?.(cleanDoc);
  const courseSections = htmlResult?.checkCourseSections?.(cleanDoc);
  let hasMultipleCourseCodes =
    cards !== null ||
    courseIssue?.reason === "multiple_course_codes" ||
    !!(declarations?.damaged.has("code") && declarations.codeRows > 1);
  if (hasMultipleCourseCodes) {
    doubtfulFields.push({ field: "code", reason: "multiple_course_codes" });
  } else if (courseIssue && courseIssue.reason !== "missing") {
    // Absent declarations already enter the report through missingFields.
    doubtfulFields.push(courseIssue);
  }

  for (const field of ALL_FIELDS) {
    if (hasMultipleCourseCodes || declarations?.withheldIdentification) break;
    if (
      courseIssue &&
      (field === "title" ||
        (field === "credits" && courseIssue.field === "credits"))
    )
      continue;
    if (field === "title" && sanitized.pdfTitles) {
      const { citations, incomplete } = sanitized.pdfTitles;
      const values = new Set(
        citations.map(({ text }) => displayPdfTitle(text)),
      );
      const source = citations.find(({ locator, text }) =>
        canCite?.(locator, text),
      );
      if (values.size > 1) {
        doubtfulFields.push({ field, reason: "conflicting_values" });
      } else if (source) {
        const title = displayPdfTitle(source.text);
        if (isPlaceholder(title, profile.placeholderPatterns))
          doubtfulFields.push({ field, reason: "placeholder" });
        else {
          fields.title = title;
          pushFragment(field, source.text, source.locator);
        }
      } else if (incomplete || citations.length) unlocatable.add(field);
      continue;
    }
    if (
      field === "languages" &&
      cleanDoc.format === "pdf" &&
      profile.selectPdfLanguageDeclarations
    ) {
      const result = resolvePdfLanguages(
        parsedDoc,
        sanitized,
        profile.selectPdfLanguageDeclarations,
      );
      for (const { text, locator } of result.citations) {
        // A notice between two parts of a declaration interrupts it, but
        // belongs only in the supplementary section evidence below.
        if (profile.pii?.pdfStaffNotice?.test(text)) continue;
        pushFragment(field, text, locator);
      }
      for (const reason of result.reasons)
        doubtfulFields.push({ field, reason });
      fields.languages = result.languages;
      continue;
    }
    const rules = profile.fields[field];
    if (!rules || rules.length === 0) continue;

    const interrupted = courseSections?.fields.has(field);
    if (interrupted)
      doubtfulFields.push({ field, reason: "unlocatable_evidence" });

    if (field === "credits" && htmlResult) {
      const creditRules = htmlCreditRules(profile);
      if (creditRules) {
        if (interrupted) continue;
        const resolved = resolveHtmlCredits(
          cleanDoc,
          creditRules,
          htmlResult,
          courseIssue,
          (text) => isPlaceholder(text, profile.placeholderPatterns),
        );
        fields.credits = resolved.credits;
        if (resolved.reason)
          doubtfulFields.push({ field, reason: resolved.reason });
        for (const citation of resolved.citations)
          pushDeclaration(field, citation);
        continue;
      }
    }

    if (
      field === "credits" &&
      rules.some((rule) => rule.creditEvidence !== undefined)
    ) {
      const resolved = resolveCreditEvidence(
        rules,
        cleanDoc,
        htmlResult,
        profile,
        Boolean(interrupted),
        sanitized.pdfTitles?.rows,
      );
      if (resolved.reason) {
        doubtfulFields.push({ field: "credits", reason: resolved.reason });
      } else if (resolved.credits && resolved.citation) {
        fields.credits = resolved.credits;
        pushDeclaration("credits", resolved.citation);
      }
      continue;
    }

    if (field === "period" && pdfPeriods?.partial) {
      doubtfulFields.push({ field, reason: "unlocatable_evidence" });
      continue;
    }

    const periodEvidence =
      field === "period" ? profile.periodEvidence : undefined;
    const languageEvidence =
      field === "languages" && profile.collectLanguageEvidence;
    const selectLanguages =
      field === "languages"
        ? profile.selectHtmlLanguageDeclarations
        : undefined;
    if (
      htmlResult &&
      ((field === "period" && periodEvidence) ||
        (field === "languages" && (languageEvidence || selectLanguages)))
    ) {
      const placeholder = (value: string) =>
        isPlaceholder(value, profile.placeholderPatterns);
      const result = selectLanguages
        ? resolveSelectedHtmlLanguages(
            selectLanguages(
              cleanDoc,
              sanitized.htmlTextAnchors ?? new Map(),
              placeholder,
            ),
            placeholder,
          )
        : resolveHtmlDeclarations(cleanDoc, rules, {
            field,
            comparisonKey: periodEvidence?.comparisonKey,
            parseLanguage:
              typeof languageEvidence === "function"
                ? languageEvidence
                : undefined,
            conditionalPattern: languageEvidence
              ? profile.conditionalLanguagePattern
              : periodEvidence?.conditionalPattern,
            isPlaceholder: placeholder,
          });
      for (const { text, locator } of result.citations) {
        if (locator) pushFragment(field, text, locator);
      }
      for (const reason of result.reasons)
        doubtfulFields.push({ field, reason });
      if (selectLanguages)
        reviewUnstructuredLanguage =
          "reviewUnstructured" in result && result.reviewUnstructured === true;
      if (field === "period") fields.period = result.value;
      else if (!interrupted && result.value)
        fields.languages = parseLanguagesList(result.value);
      continue;
    }
    let matchedRule: FieldExtractionRule | null = null;
    let matches: CandidateMatch[] = [];
    let hadRunningHeaderOnly = false;
    let pastedHeadings = false;
    let detachedTitle = false;
    let codeCells: ReturnType<typeof pdfCodeCells> | undefined;
    for (const rule of rules) {
      // Only a separate, intact heading can still supply direct evidence.
      if (interrupted && !rule.sectionHeadingPattern) continue;
      const isDocumentRule = Boolean(
        rule.selector || rule.sectionHeadingPattern || rule.labelPattern,
      );
      if (!isDocumentRule && (matchedRule || declarations?.damaged.has(field)))
        continue;
      let evidence =
        field === "code" || field === "title" || field === "credits"
          ? cleanDoc
          : (courseSections?.evidence ?? cleanDoc);
      if (
        field === "code" &&
        rule.pdfInlineCode &&
        rule.sectionHeadingPattern &&
        parsedDoc.format === "pdf"
      ) {
        codeCells = pdfCodeCells(
          parsedDoc,
          cleanDoc,
          rule.sectionHeadingPattern,
          rule.pdfInlineCode,
          profile,
        );
        evidence = { ...cleanDoc, sections: codeCells.sections };
      }
      if (field === "period" && pdfPeriods?.creditContinuations.size) {
        evidence = {
          ...evidence,
          sections: evidence.sections.filter(
            (section) => !pdfPeriods.creditContinuations.has(section.id),
          ),
        };
      }
      const titles = sanitized.pdfTitleStarts;
      if (field === "title" && rule.sectionHeadingPattern && titles) {
        // Read a repeated title once, against its first literal interval.
        // A later intact title can still supply an independent declaration.
        evidence = {
          ...cleanDoc,
          sections: cleanDoc.sections.flatMap((section) => {
            const start = titles.get(section);
            if (start !== null) return [start ?? section];
            detachedTitle = true;
            return [];
          }),
        };
      }
      const found = findRuleMatches(
        rule,
        evidence,
        htmlResult,
        profile,
        input.sourceUrl ?? null,
        field === "period" ? profile.pdfPeriodEvidence : undefined,
        sanitized.pdfTitles?.rows,
        isMultiPartField(field) ? sanitized.pdfRunningHeaderOffsets : undefined,
        isMultiPartField(field)
          ? () => {
              hadRunningHeaderOnly = true;
            }
          : undefined,
        field === "credits" ? pdfRows : undefined,
        isMultiPartField(field) ? pdfPeriods?.clauses : undefined,
        () => {
          pastedHeadings = true;
        },
        unsanitizedSections,
      );
      if (found.length > 0) {
        // A repeated heading inside the opening identity block should
        // not displace its first intact title pair. A different section
        // (including the syllabus) ends that block and restores ordinary
        // precedence for later, independently attested titles.
        const firstTitle = field === "title" && found[0]?.section;
        const pairKind = profile.pii?.pdfStaffPair;
        if (
          firstTitle &&
          pairKind &&
          cleanDoc.ambiguousNameBoundary &&
          !interrupted
        ) {
          const earlier = cleanDoc.sections.findIndex(
            (s) => s.id === firstTitle.id,
          );
          const prefix = cleanDoc.sections.slice(0, Math.max(0, earlier));
          if (
            prefix.some((s) =>
              s.pairs.some(({ label }) =>
                rules.some(
                  ({ labelPattern }) =>
                    labelPattern && matchesRegex(label, labelPattern),
                ),
              ),
            ) &&
            prefix.every(
              (s) =>
                s.lines.length &&
                s.lines.every((line) => {
                  const kind = pairKind(line, s.heading ?? undefined);
                  return kind === "code" || kind === "title";
                }),
            )
          )
            continue;
        }
        if (!matchedRule) {
          matchedRule = rule;
          matches = found;
        } else {
          matches = [...matches, ...found];
        }
        if (field !== "code" && !(field === "period" && pdfPeriods)) break;
      }
    }

    if (codeCells) {
      const { declared, interrupted } = codeCells;
      // Do not attribute neighboring credits to the only code that
      // happened to survive sanitization or a field boundary.
      if (declared.size + interrupted > 1) {
        hasMultipleCourseCodes = true;
        doubtfulFields.push({ field: "code", reason: "multiple_course_codes" });
        break;
      }
      if (
        interrupted ||
        (declared.size &&
          !matches.some((match) =>
            declared.has(normalizeLine(match.text).toUpperCase()),
          ))
      ) {
        unlocatable.add("code");
        continue;
      }
    }
    if (pastedHeadings)
      doubtfulFields.push({ field, reason: "pasted_headings" });
    if (matches.length === 0 || !matchedRule) {
      if (detachedTitle) unlocatable.add("title");
      if (hadRunningHeaderOnly) {
        doubtfulFields.push({ field, reason: "repeated_header_only" });
      }
      continue;
    }

    if (field === "code") {
      // Fail closed when a single capture contains multiple distinct course
      // codes (e.g. a multi-course catalogue PDF): never expose mixed fields or
      // mixed field fragments as if the capture were a single course guide.
      if (multipleCourseCodes(matches, profile)) {
        hasMultipleCourseCodes = true;
        doubtfulFields.push({ field: "code", reason: "multiple_course_codes" });
        break;
      }
      if (courseIssue && courseIssue.field !== "title") continue;
    }

    if (field === "credits") {
      if (matchedRule.exactCreditPattern) {
        let agreed: ExtractedCredits | undefined;
        let reason: string | null = null;
        for (const match of matches) {
          if (match.incompleteCreditRow) {
            reason = "unparseable_credits";
            continue;
          }
          pushDeclaration(field, match);
          if (isPlaceholder(match.text, profile.placeholderPatterns)) {
            reason = "placeholder";
            continue;
          }
          const parsed = parseExactCredits(
            match.text,
            matchedRule.defaultCreditSystem,
          );
          if (!parsed.ok) reason = parsed.reason;
          else if (!matchesRegex(match.text, matchedRule.exactCreditPattern))
            reason = "unparseable_credits";
          else if (agreed && creditKey(agreed) !== creditKey(parsed.credits))
            reason = "conflicting_values";
          else agreed ??= parsed.credits;
        }
        if (reason) doubtfulFields.push({ field, reason });
        else if (agreed) fields.credits = agreed;
        continue;
      }
      const first = matches[0] as CandidateMatch;
      if (isPlaceholder(first.text, profile.placeholderPatterns)) {
        doubtfulFields.push({ field: "credits", reason: "placeholder" });
        continue;
      }
      const parsed = parseExactCredits(
        first.text,
        matchedRule.defaultCreditSystem,
      );
      if (!parsed.ok) {
        doubtfulFields.push({ field: "credits", reason: parsed.reason });
        continue;
      }
      fields.credits = parsed.credits;
      pushDeclaration("credits", first);
      continue;
    }

    if (field === "languages") {
      const key = matchedRule.languageComparisonKey;
      if (
        key &&
        matches.length > 1 &&
        new Set(
          matches.map((m) =>
            JSON.stringify(
              [...new Set(parseLanguagesList(m.text).map(key))].sort(),
            ),
          ),
        ).size > 1
      ) {
        doubtfulFields.push({ field, reason: "conflicting_values" });
        for (const match of matches) {
          pushDeclaration(field, match);
        }
        continue;
      }
      const combined = key
        ? (matches[0] as CandidateMatch).text
        : matches.map((m) => m.text).join(", ");
      if (isPlaceholder(combined, profile.placeholderPatterns)) {
        doubtfulFields.push({ field: "languages", reason: "placeholder" });
        continue;
      }
      const langs = parseLanguagesList(combined);
      if (
        isConditionalOrUnstructuredLanguage(combined, langs) ||
        (profile.conditionalLanguagePattern &&
          matchesRegex(combined, profile.conditionalLanguagePattern))
      ) {
        doubtfulFields.push({
          field: "languages",
          reason: "conditional_language",
        });
        for (const match of matches) {
          pushDeclaration("languages", match);
        }
        continue;
      }
      if (langs.length > 0) {
        fields.languages = langs;
        for (const match of matches) {
          pushDeclaration("languages", match);
        }
      }
      continue;
    }

    if (isMultiPartField(field)) {
      const validMatches = matches.filter(
        (m) => !isPlaceholder(m.text, profile.placeholderPatterns),
      );
      if (validMatches.length === 0) {
        doubtfulFields.push({ field, reason: "placeholder" });
        continue;
      }
      fields[field] = validMatches.map((m) => m.text).join("\n\n");
      let separateNotice = false;
      for (const match of validMatches) {
        const { section, locator } = match;
        const ranges = section && sanitized.pdfTextRanges?.get(section);
        if (!section || !ranges) {
          pushFragment(field, match.text, locator);
          continue;
        }
        let next = locator.startOffset;
        let incomplete = false;
        for (const range of ranges) {
          const startOffset = Math.max(range.startOffset, locator.startOffset);
          const endOffset = Math.min(range.endOffset, locator.endOffset);
          if (endOffset <= startOffset) continue;
          if (section.text.slice(next, startOffset).trim()) incomplete = true;
          const text = section.text.slice(startOffset, endOffset);
          if (profile.pii?.pdfStaffNotice?.test(text)) separateNotice = true;
          else
            pushFragment(field, text, { ...locator, startOffset, endOffset });
          next = endOffset;
        }
        if (incomplete || section.text.slice(next, locator.endOffset).trim()) {
          if (canCite) unlocatable.add(field);
          else doubtfulFields.push({ field, reason: "unlocatable_evidence" });
        }
      }
      if (separateNotice)
        fields[field] =
          fragments
            .filter((f) => f.field === field)
            .map((f) => f.text)
            .join("\n\n") || null;
      continue;
    }

    // Compare every explicit frequency heading before selecting a single
    // value. A second language or layout must not mask a disagreement.
    if (
      field === "period" &&
      pdfPeriods &&
      new Set(matches.map((m) => m.text)).size > 1
    ) {
      doubtfulFields.push({ field, reason: "conflicting_values" });
      for (const match of matches) pushDeclaration(field, match);
      continue;
    }

    // Single-value string fields: code, title, period.
    const first = matches[0] as CandidateMatch;
    if (isPlaceholder(first.text, profile.placeholderPatterns)) {
      doubtfulFields.push({ field, reason: "placeholder" });
      continue;
    }
    fields[field] = matchedRule.collapseWhitespace
      ? normalizeLine(first.text.replace(/\s+/g, " "))
      : first.text;
    pushDeclaration(field, first);
  }

  // FU-09 can veto the whole card before visiting any fields. Preserve
  // independent losses recorded during redaction without reading candidates.
  if (hasMultipleCourseCodes && courseSections) {
    for (const field of courseSections.fields) unlocatable.add(field);
    if (cleanDoc.withheldLanguageSubdivision) unlocatable.add("languages");
  }

  // Keep all candidates for contradiction checks, but only publish
  // evidence that passed both the source-row and locator checks.
  for (const field of unlocatable) {
    if (isMultiPartField(field))
      fields[field] =
        fragments
          .filter((f) => f.field === field)
          .map((f) => f.text)
          .join("\n\n") || null;
    else if (field === "languages") fields.languages = [];
    else fields[field] = null;
    doubtfulFields.push({ field, reason: "unlocatable_evidence" });
  }

  if (
    profile.includeSectionFragments &&
    !hasMultipleCourseCodes &&
    !declarations?.withheldIdentification
  ) {
    const existingKeys = new Map<string, Set<number>>();
    for (const { locator, text } of fragments) {
      const key = `${locator.page ?? ""}|${locator.section ?? ""}|${text}`;
      const offsets = existingKeys.get(key) ?? new Set<number>();
      offsets.add(locator.startOffset);
      existingKeys.set(key, offsets);
    }
    for (const section of cleanDoc.sections) {
      if (!section.text || courseSections?.interrupted.has(section.id))
        continue;
      // Supplementary evidence must respect the same redaction boundaries
      // as the academic fields, even when no field uses this section.
      const literalSpans = sanitized.pdfTextRanges?.get(section);
      const interrupted = pdfPeriods?.interrupted.has(section);
      if (interrupted && !literalSpans) continue;
      const minimum = interrupted
        ? (profile.pdfPeriodEvidence?.supplementaryStart(section) ??
          section.text.length)
        : 0;
      const ranges = literalSpans ?? [
        { startOffset: 0, endOffset: section.text.length },
      ];
      for (const { startOffset: start, endOffset } of ranges) {
        // The cutoff protects an interrupted value. An independent public
        // notice may precede the first full stop or even contain it.
        const notice =
          literalSpans &&
          profile.pii?.pdfStaffNotice?.test(
            section.text.slice(start, endOffset),
          );
        const startOffset = notice ? start : Math.max(start, minimum);
        if (startOffset >= endOffset) continue;
        const text = section.text.slice(startOffset, endOffset);
        const key = `${section.page ?? ""}|${section.heading ?? ""}|${text}`;
        const offsets = existingKeys.get(key);
        if (offsets && (!literalSpans || offsets.has(startOffset))) continue;
        pushFragment(
          "section",
          text,
          computeLocator(section, text, undefined, startOffset),
        );
      }
    }
  }

  if (profile.originalHtmlAnchors) {
    const unlocatableFields = new Set(
      fragments
        .filter(({ locator }) => locator.selector === null)
        .map(({ field }) => field),
    );
    for (const field of unlocatableFields) {
      if (field === "section") continue;
      if (
        doubtfulFields.some(
          (issue) =>
            issue.field === field && issue.reason === "unlocatable_evidence",
        )
      )
        continue;
      doubtfulFields.push({ field, reason: "unlocatable_evidence" });
    }
  }

  const missingFields = ALL_FIELDS.filter((field) => {
    if (field === "languages") return fields.languages.length === 0;
    return fields[field] === null;
  });

  const criticalSet = new Set(
    profile.criticalFields ?? DEFAULT_CRITICAL_FIELDS,
  );
  const reasons: string[] = [];
  if (
    cleanDoc.ambiguousNameBoundary &&
    !ambiguousOnlyInUnreadTail(parsedDoc, fragments, profile)
  )
    reasons.push("ambiguous_name_boundary");

  const isEmptyDocument =
    cleanDoc.sections.length === 0 ||
    cleanDoc.sections.every((s) => s.text.length === 0 && !s.heading);
  if (isEmptyDocument) {
    reasons.push("empty_document");
  }

  for (const field of missingFields) {
    if (criticalSet.has(field)) {
      reasons.push(`missing:${field}`);
    }
  }

  for (const issue of doubtfulFields) {
    if (
      criticalSet.has(issue.field) ||
      issue.reason === "multiple_course_codes" ||
      issue.reason === "conditional_language" ||
      (issue.field === "languages" &&
        issue.reason === "unstructured_language" &&
        reviewUnstructuredLanguage) ||
      issue.reason === "conditional_period" ||
      issue.reason === "unlocatable_evidence" ||
      issue.reason === "conflicting_values" ||
      issue.reason === "repeated_header_only" ||
      issue.reason === "pasted_headings"
    ) {
      reasons.push(`doubtful:${issue.field}:${issue.reason}`);
    }
  }

  const qualityReport: QualityReport = {
    missingFields,
    doubtfulFields,
    needsReview: reasons.length > 0,
    reasons,
    ...(hasMultipleCourseCodes && profile.privateCourseCards
      ? { privateCourseCatalogue: true as const }
      : {}),
  };

  return {
    extractorVersion: `${EXTRACTOR_ENGINE_VERSION}+${profile.profileId}@${profile.version}`,
    profileId: profile.profileId,
    document: cleanDoc,
    fields,
    fragments,
    pii: {
      totalRemoved: sumPiiBreakdown(breakdown),
      breakdown,
    },
    qualityReport,
    ...(cards ? { privateCourseCards: cards } : {}),
  };
}

// Flat lines cannot distinguish a wrapped condition from a separate paragraph,
// or a subheading from a peer. Project the same sanitized declarations used by
// extraction, without DOM paths that shift when unrelated markup changes.
export function withDeclarationEvidence(
  text: string,
  document: StructuredDocument,
  profile: ConnectorExtractionProfile,
  normalizeLiteral: (literal: string) => string = (literal) => literal,
): string {
  const parseLanguage = profile.collectLanguageEvidence;
  if (!text || typeof parseLanguage !== "function") return text;
  const evidence = [];
  for (const field of ["languages", "period"] as const) {
    const rules = profile.fields[field];
    if (!rules || (field === "period" && !profile.periodEvidence)) continue;
    const { citations, reasons, value } = resolveHtmlDeclarations(
      document,
      rules,
      {
        field,
        parseLanguage: field === "languages" ? parseLanguage : undefined,
        comparisonKey: profile.periodEvidence?.comparisonKey,
        conditionalPattern:
          field === "languages"
            ? profile.conditionalLanguagePattern
            : profile.periodEvidence?.conditionalPattern,
        isPlaceholder: (literal) =>
          isPlaceholder(literal, profile.placeholderPatterns),
      },
    );
    if (citations.length || reasons.length)
      evidence.push({
        field,
        value,
        reasons,
        citations: citations.map((c) => normalizeLiteral(c.text)),
      });
  }
  return evidence.length ? `${text}\n${JSON.stringify(evidence)}` : text;
}

// Keep the plain projection when one complete labelled value already
// expresses the decision. Otherwise flat text can hide a selector, a title
// boundary, a conflict or even the absence of an actual declaration.
export function projectHtmlEvidence(
  text: string,
  document: StructuredDocument,
  profile: ConnectorExtractionProfile,
  parsed: ParsedHtmlResult,
  normalizeLiteral?: (literal: string) => string,
) {
  const projection = withDeclarationEvidence(
    text,
    document,
    profile,
    normalizeLiteral,
  );
  const rules = htmlCreditRules(profile);
  if (!rules) return { text: projection, partial: false };
  const issue = parsed.checkCourseRows?.(document);
  if (issue?.field === "credits" || issue?.reason === "multiple_course_codes")
    return { text: projection, partial: true };
  const { credits, reason, citations } = resolveHtmlCredits(
    document,
    rules,
    parsed,
    issue,
    (value) => isPlaceholder(value, profile.placeholderPatterns),
  );
  if (reason === "unlocatable_evidence")
    return { text: projection, partial: true };
  const labels = text.split("\n").flatMap((line) => {
    const colon = line.indexOf(": ");
    if (
      colon < 1 ||
      !rules.some(({ labelPattern }) =>
        labelPattern?.test(line.slice(0, colon)),
      )
    )
      return [];
    return [line.slice(colon + 2)];
  });
  if (
    !reason &&
    (credits
      ? citations.length === 1 &&
        labels.length === 1 &&
        labels[0] === credits.raw
      : !labels.length)
  )
    return { text: projection, partial: Boolean(issue) };
  const evidence = JSON.stringify({
    field: "credits",
    credits,
    reason,
    citations: citations.map(({ text }) => text),
  });
  return { text: `${projection}\n${evidence}`, partial: Boolean(issue) };
}

function projectPdfEvidence(
  document: StructuredDocument,
  evidence: PdfEvidence,
): string {
  // AR-13 must distinguish equal clean strings with different citable
  // occurrences. Frame page/section boundaries and clean row flags only.
  const sections = document.sections
    .map((section) =>
      JSON.stringify([
        section.page,
        section.headingOnPage,
        section.heading,
        section.lines,
        evidence.rows
          .get(section)
          ?.map(({ intact, continued }) => [intact, continued]),
      ]),
    )
    .join("\n");
  if (!evidence.courses) return sections;
  // A presence bit per declaration, in course order. No removed text,
  // original positions or staff-only lines enter the fingerprint.
  const declarations = evidence.courses.map((course) =>
    course.map((row) => row !== null),
  );
  return `${sections}\n${JSON.stringify({ declarations })}`;
}

/**
 * Builds a `ContentNormalizer` (AR-13) backed by a connector's deterministic
 * parser and dynamic-noise filters (`excludeLinePatterns`), so per-download
 * footers (e.g. signature timestamps or print dates) do not create duplicate
 * captures in `fetchSource`.
 */
export function createExtractionNormalizer(
  profile: ConnectorExtractionProfile,
): ContentNormalizer {
  const project = async ({ bytes, contentType }: NormalizeInput) => {
    const html =
      profile.format === "html"
        ? parseHtmlDocument(bytes, profile, contentType, false, "normalize")
        : null;
    const parsed =
      html?.document ??
      (profile.format === "pdf"
        ? await parsePdfDocument(bytes, profile)
        : parseXlsxDocument(bytes, profile));
    const { document } = sanitizeDocumentPii(
      parsed,
      profile.pii,
      undefined,
      undefined,
      profile.pdfRunningTitle,
    );
    const evidence = html
      ? undefined
      : pdfRowEvidence(parsed, document, profile);
    if (evidence)
      return { text: projectPdfEvidence(document, evidence), partial: false };
    const text = document.sections
      .map((s) => (s.heading ? `${s.heading}\n${s.text}` : s.text))
      .filter((part) => part.length > 0)
      .join("\n\n");
    return html
      ? projectHtmlEvidence(text, document, profile, html)
      : {
          text: withDeclarationEvidence(text, document, profile),
          partial: false,
        };
  };
  return {
    version: `extract-norm:${profile.profileId}@${profile.version}`,
    normalize: async (input) => (await project(input)).text,
    ...(htmlCreditRules(profile) ? { normalizeForCapture: project } : {}),
  };
}
