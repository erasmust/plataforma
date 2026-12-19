import {
  countPhoneDigits,
  PDF_MAILBOX,
  phonePatterns,
  wrappedPdfContacts,
} from "./pdf-contacts.ts";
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
  const contacts =
    document.format === "pdf" && rules?.pdfWrappedContacts
      ? wrappedPdfContacts(document.sections, isPiiSection)
      : undefined;

  if (contacts) {
    breakdown.emails += contacts.emails;
    breakdown.phones += contacts.phones;
    breakdown.inlineZones += contacts.withdrawnPrefixes;
  }

  for (const { pdfRoleEnds, ...section } of document.sections) {
    const repeatedHeading =
      (name?.afterRow || name?.incompleteAssignment) &&
      section.heading &&
      (rules?.pdfAnonymousAssignment?.section.test(section.heading) ||
        rules?.pdfAnonymousAssignment?.cover.test(section.heading));
    if (name && section.headingOnPage && !repeatedHeading) {
      name.active = false;
      name.afterRow = false;
      name.incompleteAssignment = false;
    }
    if (isPiiSection(section)) {
      pendingPersonalValue = false;
      if (name) name.active = false;
      breakdown.sections++;
      continue;
    }

    const cleanHeading =
      section.heading !== null
        ? scrubPiiText(section.heading, rules)
        : { text: "", breakdown: emptyPiiBreakdown() };
    addPiiBreakdown(breakdown, cleanHeading.breakdown);

    const rawTextAnchors = htmlTextAnchors?.get(section.id);
    const assignment =
      document.format === "pdf" &&
      section.heading &&
      rules?.pdfAnonymousAssignment?.section.test(section.heading)
        ? rules.pdfAnonymousAssignment
        : undefined;
    const contactLines = contacts?.maskedLines.get(section.id);
    const trackPdf =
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
    const { kept, removed, count, awaitingValue } = stripInlinePiiLines(
      contactLines
        ? section.lines.map((line, index) => contactLines.get(index) ?? line)
        : section.lines,
      rules?.inlineLabelPatterns,
      rules?.inlineLinePatterns,
      pendingPersonalValue && !section.headingOnPage,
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
    const cleanLines: string[] = [];
    const ranges: TextRange[] = [];
    let previousEndLine = -2;
    const cleanSourceLines = new Map<string, CleanLine>();
    let cleanOffset = 0;
    for (const [index, line] of kept.entries()) {
      const scrubbed = scrubPiiText(line, rules);
      addPiiBreakdown(breakdown, scrubbed.breakdown);
      if (scrubbed.text.length > 0) {
        const origin = anchors?.[index];
        if (trackPdf && origin) {
          // A redacted line, or even punctuation removed at a line break,
          // prevents a single literal citation spanning both sides.
          const sourceLine = section.lines[origin.lineIndex];
          const column =
            sourceLine?.indexOf(scrubbed.text, origin.column) ?? -1;
          if (sourceLine && column >= 0) {
            const endOffset = cleanOffset + scrubbed.text.length;
            const previous = ranges.at(-1);
            if (
              previous &&
              column === 0 &&
              previousEndLine + 1 === origin.lineIndex
            )
              previous.endOffset = endOffset;
            else ranges.push({ startOffset: cleanOffset, endOffset });
            previousEndLine =
              column + scrubbed.text.length === sourceLine.length
                ? origin.lineIndex
                : -2;
          } else previousEndLine = -2;
        } else if (origin) {
          cleanSourceLines.set(`${origin.lineIndex}:${origin.column}`, {
            text: scrubbed.text,
            offset: cleanOffset,
          });
        }
        cleanLines.push(scrubbed.text);
        cleanOffset += scrubbed.text.length + 1;
      }
    }

    // PDF pairs trim the label and value independently of the source line.
    const removedPairLines = new Set(
      [...removed].map((line) => line.replace(/\s*:\s*/, ": ")),
    );
    const cleanPairs: KeyValuePair[] = [];
    const text = cleanLines.join("\n");
    for (const { htmlValueAnchor, ...pair } of section.pairs) {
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
      const safeLabel = scrubPiiText(label, rules).text;
      const safeValueLines = stripInlinePiiLines(
        pair.value.split("\n"),
        rules?.inlineLabelPatterns,
        rules?.inlineLinePatterns,
      ).kept;
      const scrubbedVal = scrubPiiText(safeValueLines.join("\n"), rules);
      // Avoid double-counting pattern removals that were already counted in `section.lines`.
      if (safeLabel && scrubbedVal.text) {
        const offset =
          htmlValueAnchor &&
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
      cleanHeading.text ||
      text.length > 0 ||
      rawTextAnchors?.hasSectionLabel
    ) {
      const cleanSection = {
        ...section,
        heading: cleanHeading.text || null,
        path: section.path
          .map((h) => scrubPiiText(h, rules).text)
          .filter(Boolean),
        lines: cleanLines,
        text,
        pairs: cleanPairs,
      };
      if (cleanHeading.text || text.length > 0)
        cleanSections.push(cleanSection);
      if (trackPdf) pdfTextRanges.set(cleanSection, ranges);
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
