import {
  countPhoneDigits,
  PDF_MAILBOX,
  phonePatterns,
  samePdfHeading,
  wrappedPdfContacts,
} from "./pdf-contacts.ts";
import {
  collectPdfTitles,
  displayPdfTitle,
  hasPersonalTitle,
  type IntactRow,
  type PdfDeclarations,
  type PdfTitleEvidence,
  pdfTitleSpans,
  trackPdfDeclarations,
} from "./pdf-evidence.ts";
import { normalizeLine } from "./text.ts";
import type {
  HtmlSectionAnchors,
  HtmlTextAnchor,
  KeyValuePair,
  PiiProfileRules,
  PiiRemovalBreakdown,
  RawHtmlSectionAnchors,
  StructuredDocument,
  StructuredSection,
} from "./types.ts";

// Anchor at the start of a token and bound each component to avoid rescanning long words.
const EMAIL_PATTERN =
  /(?<![a-z0-9._%+-])(?:mailto:)?[a-z0-9._%+-]{1,64}(?:@|[ \t]{0,3}(?:\[(?:at|arroba)\]|\((?:at|arroba)\))[ \t]{0,3})[a-z0-9.-]{1,253}(?:\.|[ \t]{0,3}(?:\[dot\]|\(dot\))[ \t]{0,3})[a-z]{2,63}(?![a-z0-9-])/gi;

export function emptyPiiBreakdown(): PiiRemovalBreakdown {
  return {
    metadata: 0,
    sections: 0,
    tableColumns: 0,
    inlineZones: 0,
    emails: 0,
    phones: 0,
    personalUrls: 0,
  };
}

export function addPiiBreakdown(
  target: PiiRemovalBreakdown,
  delta: PiiRemovalBreakdown,
): void {
  target.metadata += delta.metadata;
  target.sections += delta.sections;
  target.tableColumns += delta.tableColumns;
  target.inlineZones += delta.inlineZones;
  target.emails += delta.emails;
  target.phones += delta.phones;
  target.personalUrls += delta.personalUrls;
}

export function sumPiiBreakdown(breakdown: PiiRemovalBreakdown): number {
  return (
    breakdown.metadata +
    breakdown.sections +
    breakdown.tableColumns +
    breakdown.inlineZones +
    breakdown.emails +
    breakdown.phones +
    breakdown.personalUrls
  );
}

function matchesAny(text: string, patterns?: RegExp[]): boolean {
  if (!patterns || patterns.length === 0) return false;
  return patterns.some((re) => {
    re.lastIndex = 0;
    return re.test(text);
  });
}

function ensureGlobal(re: RegExp): RegExp {
  const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
  return new RegExp(re.source, flags);
}

function tidyAfterScrub(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      normalizeLine(
        line
          .replace(/\([\s,;/|-]*\)|\[[\s,;/|-]*\]/g, " ")
          .replace(/[,;|](?:\s*[,;|])+/g, ", ")
          .replace(/^[\s,;|/-]+|(?<![\s,;|/-])[\s,;|/-]+$/g, ""),
      ),
    )
    .filter((line) => line.length > 0)
    .join("\n");
}

function preserveCleanPunctuation(
  input: string,
  scrubbed: ScrubTextResult,
): string {
  if (sumPiiBreakdown(scrubbed.breakdown) > 0) return scrubbed.text;
  const normalized = input
    .split("\n")
    .map((line) => normalizeLine(line))
    .filter((line) => line.length > 0)
    .join("\n");
  return tidyAfterScrub(normalized) === scrubbed.text
    ? normalized
    : scrubbed.text;
}

export type ScrubTextResult = {
  text: string;
  breakdown: PiiRemovalBreakdown;
};

/**
 * Pattern-based PII scrubbing applied to every text fragment and extracted
 * field before persistence: strips emails, phone numbers and configured
 * personal directory URLs while keeping course codes, dates and decimal
 * credits intact.
 */
export function scrubPiiText(
  input: string,
  rules?: PiiProfileRules,
): ScrubTextResult {
  const breakdown = emptyPiiBreakdown();
  if (!input) return { text: "", breakdown };

  let text = input;

  // 1. Personal URLs declared by the connector profile.
  for (const pattern of rules?.personalUrlPatterns ?? []) {
    const globalRe = ensureGlobal(pattern);
    text = text.replace(globalRe, () => {
      breakdown.personalUrls++;
      return " ";
    });
  }

  // 2. Plain addresses, mailto links and common text obfuscations.
  const removeEmail = () => {
    breakdown.emails++;
    return " ";
  };
  if (rules?.pdfWrappedContacts) text = text.replace(PDF_MAILBOX, removeEmail);
  text = text.replace(EMAIL_PATTERN, removeEmail);

  // 3. Phone numbers (labeled -> international -> grouped local).
  for (const { pattern, minimumDigits } of phonePatterns) {
    text = text.replace(pattern, (match) => {
      if (countPhoneDigits(match) < minimumDigits) return match;
      breakdown.phones++;
      return " ";
    });
  }

  return {
    text: tidyAfterScrub(text),
    breakdown,
  };
}

export function isInlinePiiLine(line: string, patterns?: RegExp[]): boolean {
  if (!patterns || patterns.length === 0) return false;
  if (matchesAny(line, patterns)) return true;
  const colonIdx = line.search(/[:：]/);
  if (colonIdx > 0 && colonIdx <= 80) {
    const label = line.slice(0, colonIdx).trim();
    if (matchesAny(label, patterns)) return true;
  }
  return false;
}

export function normalizePiiLabel(label: string): string {
  return label
    .trim()
    .replace(/[:：]\s*$/, "")
    .trim();
}

export function isBarePiiLabel(line: string, patterns?: RegExp[]): boolean {
  return matchesAny(normalizePiiLabel(line), patterns);
}

/** A continuation is only considered directly after an explicit name label. */
export function isWrappedNamePart(text: string): boolean {
  return /^(?:[\p{L}\p{M}'’-]+|[\p{L}]\.)(?:[ ,;]+(?:[\p{L}\p{M}'’-]+|[\p{L}]\.)){0,9}$/u.test(
    text.trim(),
  );
}

type NameBoundary = {
  /** Removed cells mapped to whether a value still follows on the next line. */
  cells?: ReadonlyMap<number, boolean>;
  labels: RegExp[];
  prefix?: RegExp;
  active: boolean;
  afterRow?: boolean;
  ambiguous: boolean;
  incompleteAssignment?: boolean;
};

/** Drops configured labels (and wrapped next-line values) plus single-line inline PII matches. */
export function stripInlinePiiLines(
  lines: string[],
  patterns?: RegExp[],
  linePatterns?: RegExp[],
  awaitingValue = false,
  name?: NameBoundary,
  keptOrigins?: { lineIndex: number; column: number }[],
  assignment?: PiiProfileRules["pdfAnonymousAssignment"],
  roleEnds?: ReadonlySet<number>,
  repeatedTitle?: string,
) {
  const kept: string[] = [];
  const removed = new Set<string>();
  let count = 0;
  let lastProvenLine = -1;
  for (const [lineIndex, rawLine] of lines.entries()) {
    const pending = name?.cells?.get(lineIndex);
    if (name && pending !== undefined) {
      awaitingValue = pending;
      name.active = true;
      count++;
      continue;
    }
    let nextColumn = 0;
    for (const line of rawLine.split("\n")) {
      const column = nextColumn;
      nextColumn += line.length + 1;
      if (!line.trim()) continue;
      if (name?.incompleteAssignment || name?.afterRow) {
        // A proven entry is independent of the private continuation. Do
        // not release the next line, even on an inherited page.
        const margin =
          name.afterRow && lineIndex === 0 && line === repeatedTitle;
        if (
          rawLine === line &&
          (margin || assignment?.independentActivity(line, !!name.afterRow))
        ) {
          kept.push(line);
          keptOrigins?.push({ lineIndex, column });
          continue;
        }
        name.ambiguous = true;
        removed.add(line);
        count++;
        continue;
      }
      if (matchesAny(line, linePatterns)) {
        awaitingValue = false;
        if (name) name.active = isInlinePiiLine(line, name.labels);
        removed.add(line);
        count++;
      } else if (isInlinePiiLine(line, patterns)) {
        if (assignment && name && assignment.label.test(line)) {
          // Both preceding lines must have survived (including the lead
          // from the same column). A previously withheld value cannot vouch
          // for a continuation, even if its raw geometry was convincing.
          const endOfCell =
            roleEnds?.has(lineIndex) &&
            lineIndex >= 2 &&
            kept.at(-2) === lines[lineIndex - 2] &&
            kept.at(-1) === lines[lineIndex - 1] &&
            !removed.has(lines[lineIndex - 2] ?? "") &&
            !removed.has(lines[lineIndex - 1] ?? "");
          // Check whole source lines before scrubbing. A suffix that is
          // removed later must not turn a directory into a proven sentence.
          const opening = assignment.opening.test(lines[lineIndex + 1] ?? "");
          if (
            !awaitingValue &&
            !name.active &&
            rawLine === line &&
            (endOfCell ||
              (opening && assignment.closing.test(lines[lineIndex + 2] ?? "")))
          ) {
            if (endOfCell)
              lastProvenLine = lineIndex + assignment.verifiedTailLines;
            kept.push(line);
            keptOrigins?.push({ lineIndex, column });
            continue;
          }
          name.ambiguous = true;
          name.incompleteAssignment = opening;
        }
        awaitingValue = isBarePiiLabel(line, patterns);
        if (name) {
          name.active = isInlinePiiLine(line, name.labels);
          // A bare role can also end a wrapped sentence. Keep the possible
          // name private and surface the loss even for a single removed line.
          if (name.active && awaitingValue && !/[:：]\s*$/.test(line)) {
            name.ambiguous = true;
          }
        }
        removed.add(line);
        count++;
      } else if (
        awaitingValue ||
        (name?.active && (isWrappedNamePart(line) || name.prefix?.test(line)))
      ) {
        if (!awaitingValue && name) name.ambiguous = true;
        removed.add(line);
        awaitingValue = false;
      } else {
        if (name) name.active = false;
        kept.push(line);
        keptOrigins?.push({ lineIndex, column });
      }
    }
    if (name && lineIndex === lastProvenLine) {
      // Validation stops at the last cell. Restore continuation checks
      // before processing any unverified text, including a page break.
      name.active = true;
      name.afterRow = true;
    }
  }
  return { kept, removed, count, awaitingValue };
}

type CleanLine = { text: string; offset: number };
type TextRange = { startOffset: number; endOffset: number };

// Inspect the row as it will be displayed *before* admitting any part of
// it to the clean document, including the pairs and the literal ranges.
function protectPdfRows(
  lines: string[],
  rows: readonly { sectionId: string; index: number }[],
  cells: Map<string, Map<number, boolean>>,
  cell: RegExp,
  rules: PiiProfileRules,
  name: NameBoundary,
  breakdown: PiiRemovalBreakdown,
) {
  const visible = lines.map((masked, index) => {
    if (
      !masked.includes("\n") &&
      !matchesAny(masked, rules.personalUrlPatterns)
    )
      return masked;
    const parts = masked.split("\n").map((part) => scrubPiiText(part, rules));
    const joined = parts
      .map((p) => p.text)
      .filter(Boolean)
      .join(" ");
    const combined = scrubPiiText(joined, rules);
    if (
      sumPiiBreakdown(combined.breakdown) ||
      parts.some(({ breakdown: b }) => b.personalUrls && (b.phones || b.emails))
    ) {
      name.ambiguous = true;
      for (const part of parts) addPiiBreakdown(breakdown, part.breakdown);
      addPiiBreakdown(breakdown, combined.breakdown);
      lines[index] = "";
    }
    return joined;
  });
  // Match across physical rows, including inherited pages. Forward only
  // the continuation state, never the private suffix or the academic prefix.
  const checkLabels = (unwrap: boolean) => {
    let text = "";
    const starts: number[] = [];
    for (const [i, line] of visible.entries()) {
      starts.push(text.length);
      text +=
        unwrap && /\p{L}-$/u.test(line) && /^\p{L}/u.test(visible[i + 1] ?? "")
          ? line.slice(0, -1)
          : `${line}\n`;
    }
    let first = 0;
    for (const match of text.matchAll(ensureGlobal(cell))) {
      const end = match.index + match[0].length;
      while ((starts[first + 1] ?? Infinity) <= match.index) first++;
      let last = first;
      while ((starts[last + 1] ?? Infinity) < end) last++;
      if (unwrap && first === last) continue;
      const current = lines[first];
      const next = lines[first + 1];
      if (
        first === last &&
        current &&
        next &&
        end === (starts[first] ?? 0) + current.length &&
        rows[first]?.sectionId === rows[first + 1]?.sectionId &&
        current === visible[first] &&
        next === visible[first + 1] &&
        rules.pdfLiteralEvidence?.roleInProse(current, next)
      )
        continue;
      if (
        first !== last ||
        match.index !== starts[first] ||
        lines[first] !== visible[first]
      )
        name.ambiguous = true;
      const row = rows[last];
      if (!row) continue;
      const suffix = text.slice(end);
      const pending = /^[ \t]*[:：]?[ \t]*(?:\n|$)/u.test(suffix);
      if (pending && !/[:：]$/.test(match[0]) && !/^[ \t]*[:：]/.test(suffix))
        name.ambiguous = true;
      const section = cells.get(row.sectionId) ?? new Map<number, boolean>();
      section.set(row.index, pending || !!section.get(row.index));
      cells.set(row.sectionId, section);
      lines.fill("", first, last + 1);
    }
  };
  checkLabels(false);
  if (visible.some((line) => line.endsWith("-"))) checkLabels(true);
}

// Directory URLs are scrubbed after inline names. Locate the surviving
// pieces independently, never searching inside a removed URL for a match.
function literalPieces(
  line: string,
  clean: ScrubTextResult,
  rules?: PiiProfileRules,
) {
  const { text, breakdown } = clean;
  if (!rules?.pdfLiteralEvidence || !breakdown.personalUrls) {
    const column = line.indexOf(text);
    return column < 0 ? [] : [{ column, text, offset: 0 }];
  }
  const pieces: { column: number; text: string; offset: number }[] = [];
  let start = 0;
  let offset = 0;
  const take = (end: number) => {
    const part = line.slice(start, end);
    const literal = part.trim();
    const value = text.startsWith(literal, offset)
      ? literal
      : tidyAfterScrub(part);
    const column = part.indexOf(value);
    if (value && column >= 0) {
      pieces.push({ column: start + column, text: value, offset });
      offset += value.length + 1;
    }
  };
  for (const pattern of rules.personalUrlPatterns ?? []) {
    for (const match of line.matchAll(ensureGlobal(pattern))) {
      take(match.index);
      start = match.index + match[0].length;
    }
  }
  take(line.length);
  return pieces.map((p) => p.text).join(" ") === text ? pieces : [];
}

function redactedValueOffset(
  anchor: NonNullable<KeyValuePair["htmlValueAnchor"]>,
  rawLine: string | undefined,
  cleanLines: Map<string, CleanLine>,
  rules?: PiiProfileRules,
): number | undefined {
  if (!rawLine || anchor.column < 0 || anchor.column >= rawLine.length)
    return undefined;
  const lineStart =
    anchor.column === 0 ? 0 : rawLine.lastIndexOf("\n", anchor.column - 1) + 1;
  const cleanLine = cleanLines.get(`${anchor.lineIndex}:${lineStart}`);
  if (!cleanLine) return undefined;
  const lineEnd = rawLine.indexOf("\n", anchor.column);
  const end = lineEnd < 0 ? rawLine.length : lineEnd;
  if (cleanLine.text === rawLine.slice(lineStart, end)) {
    return cleanLine.offset + anchor.column - lineStart;
  }
  const suffix = scrubPiiText(rawLine.slice(anchor.column, end), rules).text;
  if (!suffix || !cleanLine.text.endsWith(suffix)) return undefined;
  return cleanLine.offset + cleanLine.text.length - suffix.length;
}

export type SanitizedDocumentResult = {
  document: StructuredDocument;
  breakdown: PiiRemovalBreakdown;
  totalRemoved: number;
  htmlTextAnchors?: Map<StructuredSection, HtmlSectionAnchors>;
  /** Contiguous source runs, expressed entirely in clean section offsets. */
  pdfTextRanges?: Map<StructuredSection, TextRange[]>;
  /** Complete, sanitized PDF declarations and coverage of the original spans. */
  pdfTitles?: PdfTitleEvidence;
  pdfDeclarations?: PdfDeclarations;
};

/**
 * Applies Layer 2 (connector-declared PII sections and inline zones) and
 * Layer 3 (pattern scrubbing of emails, phones and personal URLs) over a
 * parsed StructuredDocument. Never returns or stores the removed PII values.
 */
export function sanitizeDocumentPii(
  document: StructuredDocument,
  rules?: PiiProfileRules,
  htmlTextAnchors?: ReadonlyMap<string, RawHtmlSectionAnchors>,
  literalPdfHeading?: RegExp,
): SanitizedDocumentResult {
  const breakdown = emptyPiiBreakdown();
  breakdown.metadata = document.droppedMetadataCount;
  breakdown.sections = document.droppedPiiSectionsCount;
  breakdown.tableColumns = document.droppedPiiTableColumnsCount;
  breakdown.inlineZones = document.droppedPiiInlineZonesCount ?? 0;

  const cleanSections: StructuredSection[] = [];
  const pdfTextRanges = new Map<StructuredSection, TextRange[]>();
  const cleanHtmlTextAnchors = htmlTextAnchors
    ? new Map<StructuredSection, HtmlSectionAnchors>()
    : undefined;
  let pendingPersonalValue = false;
  let repeatedTitle: string | undefined;
  const name: NameBoundary | undefined = rules?.pdfNameLabels
    ? {
        labels: rules.pdfNameLabels,
        prefix: rules.pdfNamePrefix,
        active: false,
        ambiguous: false,
      }
    : undefined;

  const isPiiSection = (section: StructuredSection) =>
    (section.heading !== null &&
      matchesAny(section.heading, rules?.sectionHeadingPatterns)) ||
    section.path.some((heading) =>
      matchesAny(heading, rules?.sectionHeadingPatterns),
    );
  const cleanPunctuation =
    document.format === "html"
      ? rules?.preserveCleanHtmlPunctuation
      : undefined;
  const literalRules =
    document.format === "pdf" ? rules?.pdfLiteralEvidence : undefined;
  const cells = new Map<string, Map<number, boolean>>();
  const privateHeadings = new Set<string>();
  const contacts =
    document.format === "pdf" && rules?.pdfWrappedContacts
      ? wrappedPdfContacts(
          document.sections,
          isPiiSection,
          literalRules && name
            ? (lines, rows) =>
                protectPdfRows(
                  lines,
                  rows,
                  cells,
                  literalRules.personalCell,
                  rules,
                  name,
                  breakdown,
                )
            : undefined,
          literalRules,
        )
      : undefined;

  if (contacts) {
    breakdown.emails += contacts.emails;
    breakdown.phones += contacts.phones;
    breakdown.inlineZones += contacts.withdrawnPrefixes;
  }

  const pdfTitles: PdfTitleEvidence | undefined = literalRules
    ? { citations: [], incomplete: false, rows: new Map() }
    : undefined;
  const pdfDeclarations: PdfDeclarations | undefined = literalRules
    ? { intact: new Map(), damaged: new Set(), codeRows: 0 }
    : undefined;
  for (const [
    sectionIndex,
    { pdfRoleEnds, pdfLineBreaks, pdfPersonalCells, ...section },
  ] of document.sections.entries()) {
    const previous = document.sections[sectionIndex - 1];
    const reprinted =
      literalRules &&
      previous &&
      samePdfHeading(previous.heading, section.heading, literalRules);
    const repeatedHeading =
      reprinted ||
      ((name?.afterRow || name?.incompleteAssignment) &&
        section.heading &&
        (rules?.pdfAnonymousAssignment?.section.test(section.heading) ||
          rules?.pdfAnonymousAssignment?.cover.test(section.heading)));
    if (name && section.headingOnPage && !repeatedHeading) {
      name.active = false;
      name.afterRow = false;
      name.incompleteAssignment = false;
    }
    const omitSection = () => {
      // Any private section can conceal a second course. Count label
      // hints without parsing or keeping the corresponding values.
      if (literalRules && pdfDeclarations) {
        const heading = section.heading ?? "";
        let hidden = Number(literalRules.codeHint.test(heading));
        for (const line of section.lines)
          if (literalRules.codeHint.test(line)) hidden++;
        if (hidden || literalRules.identification.test(heading)) {
          pdfDeclarations.codeRows += hidden;
          pdfDeclarations.withheldIdentification = true;
          pdfDeclarations.damaged.add("code");
        }
      }
      pendingPersonalValue = false;
      if (name) name.active = false;
      breakdown.sections++;
    };
    if (isPiiSection(section)) {
      omitSection();
      continue;
    }

    const preserveHeadingPunctuation = Boolean(
      cleanPunctuation &&
        section.heading !== null &&
        matchesAny(section.heading, cleanPunctuation.sectionHeadingPatterns),
    );
    const cleanHeading =
      section.heading !== null
        ? scrubPiiText(section.heading, rules)
        : { text: "", breakdown: emptyPiiBreakdown() };
    addPiiBreakdown(breakdown, cleanHeading.breakdown);
    if (preserveHeadingPunctuation && section.heading !== null) {
      cleanHeading.text = preserveCleanPunctuation(
        section.heading,
        cleanHeading,
      );
    }
    // A heading is also copied to locators, paths and inherited pages.
    // Check labels that start there and finish in the body before using it.
    if (
      literalRules &&
      cleanHeading.text &&
      !literalRules.cover.test(cleanHeading.text)
    ) {
      const edge = displayPdfTitle(
        [cleanHeading.text, scrubPiiText(section.text, rules).text].join("\n"),
      );
      const cell = literalRules.personalCell.exec(edge);
      if (
        literalRules.personalRole.test(cleanHeading.text) ||
        (cell && cell.index < cleanHeading.text.length)
      )
        privateHeadings.add(cleanHeading.text);
    }
    if (pdfPersonalCells?.heading) privateHeadings.add(cleanHeading.text);
    if (privateHeadings.has(cleanHeading.text)) {
      if (name) name.ambiguous = true;
      omitSection();
      continue;
    }

    const rawTextAnchors = htmlTextAnchors?.get(section.id);
    const assignment =
      document.format === "pdf" &&
      section.heading &&
      rules?.pdfAnonymousAssignment?.section.test(section.heading)
        ? rules.pdfAnonymousAssignment
        : undefined;
    const contactLines = contacts?.maskedLines.get(section.id);
    const breaks = pdfLineBreaks && new Set(pdfLineBreaks);
    const titles = literalRules ? pdfTitleSpans(section, literalRules) : [];
    const intactRows = new Map<number, IntactRow>();
    const trackPdf =
      literalRules ||
      contactLines ||
      (document.format === "pdf" &&
        literalPdfHeading &&
        section.heading &&
        matchesAny(section.heading, [literalPdfHeading])) ||
      (assignment &&
        (pdfRoleEnds ||
          name?.afterRow ||
          name?.incompleteAssignment ||
          section.lines.some((line) =>
            isInlinePiiLine(line.trim(), [assignment.label]),
          )));
    const anchors: NonNullable<KeyValuePair["htmlValueAnchor"]>[] | undefined =
      trackPdf ||
      rawTextAnchors ||
      section.pairs.some((pair) => pair.htmlValueAnchor)
        ? []
        : undefined;
    const lines = contactLines
      ? section.lines.map((line, index) => contactLines.get(index) ?? line)
      : section.lines;
    // Display joins (including dehyphenation) can produce a contact that
    // no individual row contained. Reject the declaration before building
    // clean rows, pairs or offsets, but still process pending name labels.
    const withheld = new Set<number>();
    const titleRows = new Set<number>();
    for (const { first, last, prefix } of titles) {
      if (!literalRules) continue;
      const raw = lines
        .slice(first, last + 1)
        .join("\n")
        .slice(prefix);
      const value = displayPdfTitle(raw);
      const privateRole = hasPersonalTitle(raw, value, literalRules);
      const check = scrubPiiText(value, rules);
      for (let row = first; row <= last; row++) titleRows.add(row);
      if (!privateRole && !sumPiiBreakdown(check.breakdown)) continue;
      if (privateRole) breakdown.inlineZones++;
      addPiiBreakdown(breakdown, check.breakdown);
      if (name) name.ambiguous = true;
      for (let row = first; row <= last; row++) withheld.add(row);
    }
    if (name) {
      const personal = cells.get(section.id) ?? new Map<number, boolean>();
      for (const row of pdfPersonalCells?.rows ?? []) {
        name.ambiguous = true;
        if (!personal.has(row)) personal.set(row, true);
      }
      if (literalRules) {
        for (const [row, line] of lines.entries()) {
          if (
            !personal.has(row) &&
            !titleRows.has(row) &&
            literalRules.standaloneRole.test(line)
          ) {
            name.ambiguous = true;
            personal.set(row, false);
          }
        }
      }
      name.cells = personal;
    }
    const { kept, removed, count, awaitingValue } = stripInlinePiiLines(
      lines,
      rules?.inlineLabelPatterns,
      rules?.inlineLinePatterns,
      pendingPersonalValue && (!section.headingOnPage || reprinted),
      name,
      anchors,
      assignment,
      document.format === "pdf" && pdfRoleEnds
        ? new Set(pdfRoleEnds)
        : undefined,
      !section.headingOnPage ? repeatedTitle : undefined,
    );
    pendingPersonalValue = !!rules?.continueInlineAcrossPages && awaitingValue;
    breakdown.inlineZones += count;
    for (const index of contactLines?.keys() ?? []) {
      const original = section.lines[index];
      if (original !== undefined) removed.add(original);
    }
    const preserveSectionLines =
      preserveHeadingPunctuation && count === 0 && removed.size === 0;
    const preservedPairLines =
      cleanPunctuation &&
      !preserveHeadingPunctuation &&
      count === 0 &&
      removed.size === 0
        ? new Set(
            section.pairs.flatMap((pair) =>
              pair.htmlValueAnchor &&
              matchesAny(
                normalizePiiLabel(pair.label),
                cleanPunctuation.labelPatterns,
              )
                ? [pair.htmlValueAnchor.lineIndex]
                : [],
            ),
          )
        : undefined;
    const cleanLines: string[] = [];
    const origins: number[] = [];
    const ranges: TextRange[] = [];
    let previousEndLine = -2;
    let previousRow = -1;
    const cleanSourceLines = new Map<string, CleanLine>();
    let cleanOffset = 0;
    for (const [index, line] of kept.entries()) {
      const origin = anchors?.[index];
      if (origin && withheld.has(origin.lineIndex)) continue;
      const scrubbed = scrubPiiText(line, rules);
      addPiiBreakdown(breakdown, scrubbed.breakdown);
      if (
        preserveSectionLines ||
        (origin && preservedPairLines?.has(origin.lineIndex))
      ) {
        scrubbed.text = preserveCleanPunctuation(line, scrubbed);
      }
      if (scrubbed.text.length > 0) {
        if (trackPdf && origin) {
          const row = origin.lineIndex;
          const sourceLine = section.lines[row];
          // A terminal comma or hyphen in a wrapped title is lexical.
          // Preserve only that punctuation on otherwise unmodified rows.
          if (
            sourceLine === line &&
            /[\p{L}\p{N}][,-]$/u.test(line) &&
            scrubbed.text === line.slice(0, -1) &&
            !sumPiiBreakdown(scrubbed.breakdown) &&
            titles.some((s) => s.first <= row && row < s.last) &&
            !breaks?.has(row + 1) &&
            anchors?.[index + 1]?.lineIndex === row + 1 &&
            kept[index + 1] === section.lines[row + 1]
          )
            scrubbed.text = line;
          if (
            literalRules &&
            sourceLine === scrubbed.text &&
            sourceLine === line
          ) {
            intactRows.set(row, {
              index: cleanLines.length,
              text: scrubbed.text,
              offset: cleanOffset,
            });
          }
          // A redacted line, or even punctuation removed at a line break,
          // prevents a single literal citation spanning both sides.
          const pieces = literalPieces(line, scrubbed, rules);
          for (const piece of pieces) {
            const column = origin.column + piece.column;
            if (!sourceLine?.startsWith(piece.text, column)) continue;
            const startOffset = cleanOffset + piece.offset;
            const endOffset = startOffset + piece.text.length;
            const previous = ranges.at(-1);
            if (
              previous &&
              column === 0 &&
              !breaks?.has(row) &&
              previousEndLine + 1 === origin.lineIndex
            )
              previous.endOffset = endOffset;
            else ranges.push({ startOffset, endOffset });
            previousEndLine =
              column + piece.text.length === sourceLine.length
                ? origin.lineIndex
                : -2;
          }
        } else if (origin) {
          cleanSourceLines.set(`${origin.lineIndex}:${origin.column}`, {
            text: scrubbed.text,
            offset: cleanOffset,
          });
        }
        // The mask splits a physical row to protect both sides separately.
        // Keep a single space for display, without merging the source runs.
        if (literalRules && origin && previousRow === origin.lineIndex)
          cleanLines[cleanLines.length - 1] += ` ${scrubbed.text}`;
        else {
          cleanLines.push(scrubbed.text);
          if (literalRules && origin) origins.push(origin.lineIndex);
        }
        previousRow = origin?.lineIndex ?? -1;
        cleanOffset += scrubbed.text.length + 1;
      }
    }

    // PDF pairs trim the label and value independently of the source line.
    const removedPairLines = new Set(
      [...removed].map((line) => line.replace(/\s*:\s*/, ": ")),
    );
    const cleanPairs: KeyValuePair[] = [];
    const text = cleanLines.join("\n");
    for (const { htmlValueAnchor, pdfRow, ...pair } of section.pairs) {
      const label = normalizePiiLabel(pair.label);
      const firstValueLine = pair.value.split("\n", 1)[0];
      const pairLine = `${label}: ${pair.value}`;
      if (
        matchesAny(pairLine, rules?.inlineLinePatterns) ||
        isInlinePiiLine(pairLine, rules?.inlineLabelPatterns) ||
        removedPairLines.has(`${label}: ${firstValueLine}`)
      ) {
        continue;
      }
      const preservePair = Boolean(
        cleanPunctuation &&
          count === 0 &&
          removed.size === 0 &&
          matchesAny(label, cleanPunctuation.labelPatterns),
      );
      const scrubbedLabel = scrubPiiText(label, rules);
      const safeLabel = preservePair
        ? preserveCleanPunctuation(label, scrubbedLabel)
        : scrubbedLabel.text;
      const strippedValue = stripInlinePiiLines(
        pair.value.split("\n"),
        rules?.inlineLabelPatterns,
        rules?.inlineLinePatterns,
      );
      const safeValueText = strippedValue.kept.join("\n");
      const scrubbedVal = scrubPiiText(safeValueText, rules);
      if (
        preservePair &&
        strippedValue.count === 0 &&
        strippedValue.removed.size === 0
      ) {
        scrubbedVal.text = preserveCleanPunctuation(safeValueText, scrubbedVal);
      }
      // Avoid double-counting pattern removals that were already counted in `section.lines`.
      if (safeLabel && scrubbedVal.text) {
        // A redacted row cannot regenerate a pair from its old value. An
        // earlier occurrence of the same words is not evidence for the label.
        const row = pdfRow === undefined ? undefined : intactRows.get(pdfRow);
        if (pdfRow !== undefined && !row?.text.endsWith(scrubbedVal.text))
          continue;
        const offset = row
          ? row.offset + row.text.length - scrubbedVal.text.length
          : htmlValueAnchor &&
            redactedValueOffset(
              htmlValueAnchor,
              section.lines[htmlValueAnchor.lineIndex],
              cleanSourceLines,
              rules,
            );
        const verified =
          offset !== undefined && text.startsWith(scrubbedVal.text, offset);
        cleanPairs.push({
          ...pair,
          label: safeLabel,
          section: cleanHeading.text || null,
          value: scrubbedVal.text,
          ...(verified ? { valueOffset: offset } : {}),
        });
      }
    }

    if (
      pdfDeclarations ||
      cleanHeading.text ||
      text.length > 0 ||
      rawTextAnchors?.hasSectionLabel
    ) {
      const cleanSection = {
        ...section,
        heading: cleanHeading.text || null,
        path: section.path
          .map((h) => {
            const scrubbedHeading = scrubPiiText(h, rules);
            return cleanPunctuation &&
              matchesAny(h, cleanPunctuation.sectionHeadingPatterns)
              ? preserveCleanPunctuation(h, scrubbedHeading)
              : scrubbedHeading.text;
          })
          .filter(Boolean),
        lines: cleanLines,
        text,
        pairs: cleanPairs,
      };
      if (cleanHeading.text || text.length > 0)
        cleanSections.push(cleanSection);
      if (trackPdf) pdfTextRanges.set(cleanSection, ranges);
      if (literalRules && pdfDeclarations)
        trackPdfDeclarations(
          pdfDeclarations,
          literalRules,
          section.lines,
          cleanSection,
          origins,
          intactRows,
        );
      if (literalRules && pdfTitles && titles.length) {
        // A page break cannot close a title in an inherited section.
        // Inspect the original edge before a removed row can expose a
        // later degree heading. We cannot cite across two pages.
        const next = document.sections[sectionIndex + 1];
        const first = next?.lines[0];
        const continues =
          next &&
          next.page !== section.page &&
          samePdfHeading(next.heading, section.heading, literalRules) &&
          (!first ||
            (!literalRules.titleBoundary(first, 0, next.lines) &&
              !literalRules.titleLabel.test(first)) ||
            contacts?.maskedLines.get(next.id)?.has(0) ||
            scrubPiiText(first, rules).text !== first);
        collectPdfTitles(
          pdfTitles,
          cleanSection,
          literalRules,
          titles,
          intactRows,
          breaks,
          continues ? section.lines.length - 1 : undefined,
        );
      }
      if (
        document.format === "pdf" &&
        section.id === document.sections[0]?.id &&
        section.page === 1 &&
        section.headingOnPage &&
        section.heading &&
        rules?.pdfAnonymousAssignment?.cover.test(section.heading) &&
        cleanLines[0] &&
        cleanLines[0] === section.lines[0] &&
        document.pages.length >= 3 &&
        document.pages.slice(1).every((page) => page.lines[0] === cleanLines[0])
      ) {
        repeatedTitle = cleanLines[0];
      }
      if (rawTextAnchors && cleanHtmlTextAnchors) {
        const offsets = new Map<number, HtmlTextAnchor>();
        for (const { lineIndex, column, ...anchor } of rawTextAnchors.blocks) {
          const offset = redactedValueOffset(
            { lineIndex, column },
            section.lines[lineIndex],
            cleanSourceLines,
            rules,
          );
          if (offset !== undefined) offsets.set(offset, anchor);
        }
        cleanHtmlTextAnchors.set(cleanSection, {
          blocks: offsets,
          hasSectionLabel: rawTextAnchors.hasSectionLabel,
          withinSection: rawTextAnchors.withinSection,
        });
      }
    }
  }

  // Also sanitize page texts for PDFs so no raw PII remains in the returned document.
  const cleanPages = document.pages.map((page) => {
    const pageSections = cleanSections.filter(
      (s) => s.page === page.pageNumber,
    );
    const lines = pageSections.flatMap((s) =>
      s.heading ? [s.heading, ...s.lines] : s.lines,
    );
    return {
      pageNumber: page.pageNumber,
      lines,
      text: lines.join("\n"),
    };
  });

  return {
    ...(pdfTitles ? { pdfTitles } : {}),
    ...(pdfDeclarations ? { pdfDeclarations } : {}),
    ...(cleanHtmlTextAnchors ? { htmlTextAnchors: cleanHtmlTextAnchors } : {}),
    ...(pdfTextRanges.size ? { pdfTextRanges } : {}),
    document: {
      ...document,
      ...(name?.ambiguous || contacts?.partial
        ? { ambiguousNameBoundary: true }
        : {}),
      pages: cleanPages,
      sections: cleanSections,
    },
    breakdown,
    totalRemoved: sumPiiBreakdown(breakdown),
  };
}
