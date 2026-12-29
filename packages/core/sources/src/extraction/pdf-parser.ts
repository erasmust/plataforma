import {
  extractTextItems,
  getDocumentProxy,
  getMeta,
  type StructuredTextItem,
} from "unpdf";
import { readPdfCells, tableCellItems } from "./pdf-tables.ts";
import { isInlinePiiLine, matchesEmbeddedLabel } from "./pii.ts";
import { normalizeLine } from "./text.ts";
import type {
  ConnectorExtractionProfile,
  KeyValuePair,
  StructuredDocument,
  StructuredPage,
  StructuredSection,
} from "./types.ts";

export const MAX_PDF_BYTES = 25 * 1024 * 1024;
export const MAX_PDF_PAGES = 200;
const MAX_TABLE_PAGES = 10;

function shouldExcludeLine(line: string, patterns?: RegExp[]): boolean {
  if (!line) return true;
  if (!patterns || patterns.length === 0) return false;
  return patterns.some((re) => {
    re.lastIndex = 0;
    return re.test(line);
  });
}

function matchHeadingLine(
  line: string,
  patterns?: RegExp[],
): { heading: string; remainder: string } | null {
  if (!patterns || patterns.length === 0) return null;
  for (const re of patterns) {
    re.lastIndex = 0;
    const match = re.exec(line);
    if (!match) continue;
    if (match.index === 0 && match[0].length < line.length) {
      const heading = normalizeLine(match[0]).replace(/:\s*$/, "").trim();
      const remainder = normalizeLine(line.slice(match[0].length));
      if (heading) {
        return { heading, remainder };
      }
    }
    return { heading: line, remainder: "" };
  }
  return null;
}

function extractInlineKeyValue(
  line: string,
  page: number,
  section: string | null,
): KeyValuePair | null {
  const colonIdx = line.indexOf(":");
  if (colonIdx <= 0 || colonIdx > 80) return null;
  const label = line.slice(0, colonIdx).trim();
  const value = line.slice(colonIdx + 1).trim();
  if (!label || !value) return null;
  if (value.startsWith("//")) return null;
  return { label, value, page, section, selector: null };
}

type PositionedLine = {
  personalCell?: boolean;
  tutoringCell?: boolean;
  inlinePrefix?: boolean;
  text: string;
  x: number;
  y: number;
  visibleX: number;
  fontSize: number;
  fontFamily: string;
  uniformTypography: boolean;
  sourceIndex: number;
};

const stickyCache = new WeakMap<RegExp, RegExp>();

function toSticky(pattern: RegExp): RegExp {
  const cached = stickyCache.get(pattern);
  if (cached) return cached;
  const source = pattern.source.startsWith("^")
    ? pattern.source.slice(1)
    : pattern.source;
  const flags = pattern.flags.includes("y")
    ? pattern.flags
    : `${pattern.flags}y`;
  const sticky = new RegExp(source, flags);
  stickyCache.set(pattern, sticky);
  return sticky;
}

function startsMatch(
  starts: readonly number[],
  text: string,
  pattern: RegExp,
): boolean {
  const sticky = toSticky(pattern);
  for (const offset of starts) {
    sticky.lastIndex = offset;
    if (sticky.test(text)) return true;
  }
  return false;
}

/**
 * Reconstructs ordered visual lines from PDF text items by grouping items with
 * close Y coordinates (top-to-bottom) and sorting tokens left-to-right.
 */
function reconstructPageLines(
  items: StructuredTextItem[],
  { excludeLinePatterns, pdfSignaturePair, pii }: ConnectorExtractionProfile,
): PositionedLine[] {
  const nonEmpty = items.filter((item) => item.str.length > 0);
  if (nonEmpty.length === 0) return [];

  // Sort deterministically: top-to-bottom (higher Y first in PDF space), then left-to-right.
  const sorted = nonEmpty.sort((a, b) => b.y - a.y || a.x - b.x);

  type LineBucket = {
    y: number;
    fontSize: number;
    items: StructuredTextItem[];
  };
  const buckets: LineBucket[] = [];

  for (const item of sorted) {
    const last = buckets[buckets.length - 1];
    const tol = Math.max(
      2,
      Math.min(item.fontSize || 10, last?.fontSize || 10) * 0.35,
    );
    if (last && Math.abs(last.y - item.y) <= tol) {
      last.items.push(item);
    } else {
      buckets.push({
        y: item.y,
        fontSize: item.fontSize || 10,
        items: [item],
      });
    }
  }

  const lines: PositionedLine[] = [];
  for (const [sourceIndex, bucket] of buckets.entries()) {
    bucket.items.sort((a, b) => a.x - b.x);
    // A vertical stamp may share its Y coordinate with horizontal body text.
    // Only peel off a complete pair. Keep the line filter for split stamps.
    const [issuer, stamp, body] = bucket.items;
    if (
      pdfSignaturePair &&
      issuer &&
      stamp &&
      body &&
      pdfSignaturePair.issuer.test(normalizeLine(issuer.str)) &&
      pdfSignaturePair.stamp.test(normalizeLine(stamp.str))
    ) {
      bucket.items.splice(0, 2);
      bucket.y = body.y;
    }
    // Check the original items before applying presentation spacing.
    // A word can span items, and an item can contain both role and value.
    const rules = pii?.pdfLiteralEvidence;
    const parts = rules
      ? bucket.items.map((item) => normalizeLine(item.str)).filter(Boolean)
      : [];
    let roleInItems = false;
    let tutoringInItems = false;
    let prefixInItems = false;
    if (rules && parts.length > 1) {
      let joinedSpaced = "";
      let joinedCompact = "";
      let joinedNoSpace = "";
      const spacedStarts: number[] = [];
      const compactStarts: number[] = [];
      const noSpaceStarts: number[] = [];
      const prefix = pii?.pdfNamePrefix;
      const embeddedPrefix = pii?.pdfEmbeddedNamePrefix;
      const cellLabel = pii?.pdfAnonymousAssignment?.cellLabel;
      for (const [index, part] of parts.entries()) {
        if (index > 0) joinedSpaced += " ";
        spacedStarts.push(joinedSpaced.length);
        joinedSpaced += part;
        compactStarts.push(joinedCompact.length);
        joinedCompact += part;
        if (prefix) {
          noSpaceStarts.push(joinedNoSpace.length);
          joinedNoSpace += part.replace(/\s+/g, "");
        }
      }
      prefixInItems =
        (!!prefix &&
          (parts.some((part) => prefix.test(part)) ||
            startsMatch(spacedStarts, joinedSpaced, prefix) ||
            startsMatch(compactStarts, joinedCompact, prefix) ||
            startsMatch(noSpaceStarts, joinedNoSpace, prefix))) ||
        (!!embeddedPrefix &&
          (parts.some((part) => embeddedPrefix.test(part)) ||
            embeddedPrefix.test(joinedSpaced) ||
            embeddedPrefix.test(joinedCompact)));
      roleInItems =
        parts.some((part) => rules.personalRole.test(part)) ||
        rules.personalRole.test(joinedSpaced) ||
        rules.personalRole.test(joinedCompact);
      tutoringInItems =
        !!cellLabel &&
        (startsMatch(spacedStarts, joinedSpaced, cellLabel) ||
          startsMatch(compactStarts, joinedCompact, cellLabel) ||
          matchesEmbeddedLabel(joinedCompact, cellLabel));
    }
    let line = "";
    let prevEnd: number | null = null;
    for (const item of bucket.items) {
      const part = item.str;
      if (prevEnd !== null) {
        const gap = item.x - prevEnd;
        const spaceThreshold = Math.max(1.5, (item.fontSize || 10) * 0.18);
        if (
          gap > spaceThreshold &&
          !line.endsWith(" ") &&
          !part.startsWith(" ")
        ) {
          line += " ";
        }
      }
      line += part;
      prevEnd = item.x + item.width;
    }
    const cleaned = normalizeLine(line);
    if (cleaned && !shouldExcludeLine(cleaned, excludeLinePatterns)) {
      const notCover =
        !!rules && parts.length > 1 && !rules.cover.test(cleaned);
      const role =
        notCover &&
        (roleInItems || tutoringInItems || rules.personalRole.test(cleaned));
      const typography = lineTypography(bucket.items);
      lines.push({
        personalCell: notCover && (prefixInItems || role),
        tutoringCell: notCover && (prefixInItems || tutoringInItems),
        inlinePrefix: prefixInItems && !role && isInlineRun(bucket.items),
        text: cleaned,
        x: bucket.items[0]?.x ?? 0,
        y: bucket.y,
        visibleX: typography.x,
        fontSize: typography.fontSize,
        fontFamily: typography.fontFamily,
        uniformTypography: typography.uniform,
        sourceIndex,
      });
    }
  }

  return lines;
}

function lineTypography(items: readonly StructuredTextItem[]): {
  x: number;
  fontSize: number;
  fontFamily: string;
  uniform: boolean;
} {
  let first: StructuredTextItem | undefined;
  let previous: StructuredTextItem | undefined;
  let uniform = true;
  for (const item of items) {
    if (!item.str.trim()) continue;
    if (!first) {
      first = item;
      if (
        item.dir !== "ltr" ||
        !Number.isFinite(item.fontSize) ||
        item.fontSize <= 0
      ) {
        uniform = false;
      }
    } else if (uniform && previous) {
      const gap = item.x - (previous.x + previous.width);
      if (
        item.dir !== "ltr" ||
        !Number.isFinite(item.fontSize) ||
        Math.abs(item.fontSize - first.fontSize) > 0.01 ||
        item.fontFamily !== first.fontFamily ||
        Math.abs(item.y - first.y) > 0.5 ||
        gap < -0.25 * first.fontSize ||
        gap > 1.25 * first.fontSize
      ) {
        uniform = false;
      }
    }
    previous = item;
  }
  return {
    x: first?.x ?? 0,
    fontSize: first?.fontSize ?? 0,
    fontFamily: first?.fontFamily ?? "",
    uniform: Boolean(first) && uniform,
  };
}

function detectRunningHeader(
  pages: PositionedLine[][],
  profile: ConnectorExtractionProfile,
): string | undefined {
  if (
    !profile.pdfRunningTitle ||
    pages.length < 3 ||
    (profile.piiPages?.length ?? 0) > 0
  ) {
    return undefined;
  }
  const interior = pages.slice(1);
  const anchor = interior[0]?.[0];
  if (
    !anchor?.uniformTypography ||
    anchor.personalCell ||
    matchHeadingLine(anchor.text, profile.sectionHeadingPatterns) ||
    shouldExcludeLine(anchor.text, profile.pii?.sectionHeadingPatterns) ||
    isInlinePiiLine(anchor.text, profile.pii?.inlineLabelPatterns)
  ) {
    return undefined;
  }
  let observedGap = false;
  for (const lines of interior) {
    const first = lines[0];
    if (
      !first ||
      first.text !== anchor.text ||
      !first.uniformTypography ||
      first.personalCell ||
      Math.abs(first.visibleX - anchor.visibleX) > 0.01 ||
      Math.abs(first.y - anchor.y) > 0.01 ||
      Math.abs(first.fontSize - anchor.fontSize) > 0.01 ||
      first.fontFamily !== anchor.fontFamily
    ) {
      return undefined;
    }
    const second = lines[1];
    if (second) {
      const gap = first.y - second.y;
      const minGap = Math.max(first.fontSize * 2, second.fontSize * 1.8);
      if (!Number.isFinite(gap) || gap < minGap) return undefined;
      observedGap = true;
    }
  }
  return observedGap ? anchor.text : undefined;
}

// Ignore synthetic space items. A gap wider than ordinary list indentation,
// an overlap or a different baseline can join unrelated columns.
function isInlineRun(items: StructuredTextItem[]): boolean {
  let previous: StructuredTextItem | undefined;
  for (const item of items) {
    if (!item.str.trim()) continue;
    if (previous) {
      const gap = item.x - previous.x - previous.width;
      const em = Math.min(previous.fontSize, item.fontSize);
      if (item.y !== previous.y || gap < 0 || gap > 1.25 * em) return false;
    }
    previous = item;
  }
  return true;
}

// Keep the original text items for the row check, including items filtered
// from ordinary page text. Only a complete, aligned signature can be ignored.
function rowItems(
  items: StructuredTextItem[],
  pair: ConnectorExtractionProfile["pdfSignaturePair"],
) {
  const visible = items.filter((item) => item.str.trim());
  if (!pair) return visible;
  const issuers = visible.filter((item) =>
    pair.issuer.test(normalizeLine(item.str)),
  );
  const stamps = visible.filter((item) =>
    pair.stamp.test(normalizeLine(item.str)),
  );
  const [issuer] = issuers,
    [stamp] = stamps;
  if (
    issuers.length !== 1 ||
    stamps.length !== 1 ||
    !issuer ||
    !stamp ||
    issuer.x >= stamp.x ||
    issuer.y !== stamp.y
  )
    return visible;
  return visible.filter((item) => item !== issuer && item !== stamp);
}

function removeRepeatedMargins(
  pages: PositionedLine[][],
  profile: ConnectorExtractionProfile,
) {
  const rules = profile.pdfRepeatedMargins;
  const cover = pages[0];
  const header = cover?.[0];
  const footer = cover?.at(-1);
  if (
    !rules ||
    pages.length < 3 ||
    !header ||
    !footer ||
    !cover?.[1] ||
    !rules.coverHeading.test(cover[1].text) ||
    !rules.footer.test(footer.text) ||
    matchHeadingLine(header.text, profile.sectionHeadingPatterns) ||
    shouldExcludeLine(header.text, profile.pii?.sectionHeadingPatterns) ||
    isInlinePiiLine(header.text, profile.pii?.inlineLabelPatterns)
  ) {
    return;
  }

  // Keep the text in the body, even if it is identical to a running line.
  const same = (line: PositionedLine | undefined, anchor: PositionedLine) =>
    line?.text === anchor.text && line.x === anchor.x && line.y === anchor.y;
  if (
    !pages.every(
      (lines) =>
        same(lines[0], header) &&
        (same(lines.at(-1), footer) || same(lines.at(-2), footer)),
    )
  ) {
    return;
  }
  for (const lines of pages) {
    lines.splice(same(lines.at(-1), footer) ? -1 : -2, 1);
    lines.shift();
  }
}

/**
 * Replaces the visual rows of a drawn table with its cells. A row that mixes
 * columns would put half a topic inside another one.
 */
async function readTablesByCell(
  proxy: Awaited<ReturnType<typeof getDocumentProxy>>,
  pages: PositionedLine[][],
  pageItems: StructuredTextItem[][],
  profile: ConnectorExtractionProfile,
) {
  const limits = profile.pdfCellTables;
  if (!limits) return;
  const find = (pattern: RegExp, page = 0, line = -1) => {
    for (let at = page; at < pages.length; at++) {
      const index = (pages[at] ?? []).findIndex(
        ({ text }, i) => (at > page || i > line) && pattern.test(text),
      );
      if (index >= 0) return { page: at, line: index };
    }
    return null;
  };
  const mayNamePerson = ({ text, personalCell }: PositionedLine) =>
    personalCell ||
    profile.pii?.pdfLiteralEvidence?.personalRole.test(text) ||
    shouldExcludeLine(text, profile.pii?.sectionHeadingPatterns) ||
    isInlinePiiLine(text, profile.pii?.inlineLabelPatterns);
  const from = find(limits.from);
  // A heading and its subheading, each in its own frame.
  while (
    from &&
    limits.from.test(pages[from.page]?.[from.line + 1]?.text ?? "")
  )
    from.line++;
  const to = from && find(limits.to, from.page, from.line);
  if (!to || to.page - from.page >= MAX_TABLE_PAGES) return;
  for (let page = from.page; page <= to.page; page++) {
    const lines = pages[page] ?? [];
    const first = page === from.page ? from.line + 1 : 0;
    const end = page === to.page ? to.line : lines.length;
    // Without a heading on this side, the table can reach the page edge.
    const top = lines[first - 1]?.y ?? Number.POSITIVE_INFINITY;
    const bottom = lines[end]?.y ?? Number.NEGATIVE_INFINITY;
    const table = tableCellItems(
      await readPdfCells(await proxy.getPage(page + 1)),
      rowItems(pageItems[page] ?? [], profile.pdfSignaturePair),
      { top, bottom },
    );
    if (!table) continue;
    const inTable = ({ y }: PositionedLine) =>
      y <= table.top && y >= table.bottom;
    const start = lines.findIndex(inTable);
    const replaced = lines.filter(inTable);
    if (
      start < first ||
      start + replaced.length > end ||
      !lines.slice(start, start + replaced.length).every(inTable) ||
      // Moving a row could separate a role from its name.
      replaced.some(mayNamePerson)
    )
      continue;
    let sourceIndex = replaced[0]?.sourceIndex ?? 0;
    const cells = table.items.flatMap((items) => {
      // An excluded row inside a cell still breaks the quote.
      const cell = reconstructPageLines(items, profile).map((line) => ({
        ...line,
        sourceIndex: sourceIndex + line.sourceIndex,
      }));
      const last = cell.at(-1);
      const endsExcluded =
        !last || items.some(({ y }) => last.y - y > last.fontSize / 2);
      sourceIndex = (last?.sourceIndex ?? sourceIndex) + (endsExcluded ? 2 : 1);
      return cell;
    });
    const rest = lines.slice(start + replaced.length);
    // An excluded row right after the table is still a break.
    const shift = sourceIndex - 1 - (replaced.at(-1)?.sourceIndex ?? 0);
    lines.splice(
      start,
      lines.length - start,
      ...cells,
      ...rest.map((line) => ({
        ...line,
        sourceIndex: line.sourceIndex + shift,
      })),
    );
    // Later limits on this page moved with the new rows.
    if (page === to.page) return;
  }
}

/**
 * Deterministically parses a PDF into pages and structured sections using
 * `unpdf`. PDF metadata such as `/Author` is never preserved; if present, it is
 * counted in `droppedMetadataCount` and discarded.
 */
export async function parsePdfDocument(
  bytes: Uint8Array,
  profile: ConnectorExtractionProfile,
): Promise<StructuredDocument> {
  if (bytes.byteLength > MAX_PDF_BYTES) {
    throw new RangeError("PDF extraction byte limit exceeded");
  }
  // Copy bytes so PDF.js cannot detach or mutate the caller's Uint8Array.
  const proxy = await getDocumentProxy(new Uint8Array(bytes));
  try {
    if (proxy.numPages > MAX_PDF_PAGES) {
      throw new RangeError("PDF extraction page limit exceeded");
    }
    let droppedMetadataCount = 0;
    try {
      const meta = await getMeta(proxy);
      const author =
        typeof meta.info?.Author === "string" ? meta.info.Author.trim() : "";
      if (author.length > 0) {
        droppedMetadataCount++;
      }
    } catch {
      // Malformed or absent PDF info dictionary is non-fatal.
    }

    const { totalPages, items: pageItems } = await extractTextItems(proxy);
    const skippedPiiPages = new Set(profile.piiPages ?? []);

    const pages: StructuredPage[] = [];
    const sections: StructuredSection[] = [];
    let droppedPiiSectionsCount = 0;
    let activeHeading: string | null = null;
    let ambiguousNameBoundary = false;
    let sectionSeq = 0;

    const positioned = pageItems.map((items, i) =>
      skippedPiiPages.has(i + 1) ? [] : reconstructPageLines(items, profile),
    );
    removeRepeatedMargins(positioned, profile);
    await readTablesByCell(proxy, positioned, pageItems, profile);
    const pdfRunningHeaderCandidate = detectRunningHeader(positioned, profile);
    const topicEnd = profile.pdfTopicEndPattern;
    let remainingEnds = topicEnd
      ? positioned.reduce(
          (n, lines) => n + lines.filter((l) => topicEnd.test(l.text)).length,
          0,
        )
      : 0;
    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
      const pageNumber = pageIdx + 1;
      if (skippedPiiPages.has(pageNumber)) {
        droppedPiiSectionsCount++;
        continue;
      }

      const layout = positioned[pageIdx] ?? [];
      const lines = layout.map((line) => line.text);
      const assignment = profile.pii?.pdfAnonymousAssignment;
      let items: StructuredTextItem[] | undefined;
      const pageText = lines.join("\n");
      pages.push({ pageNumber, lines, text: pageText });

      let currentSection: StructuredSection | null = null;

      const startSection = (
        heading: string | null,
        headingOnPage = false,
      ): StructuredSection => {
        const sec: StructuredSection = {
          id: `p${pageNumber}-s${sectionSeq++}`,
          heading,
          headingOnPage,
          path: heading ? [heading] : [],
          page: pageNumber,
          selector: null,
          lines: [],
          text: "",
          pairs: [],
        };
        sections.push(sec);
        currentSection = sec;
        return sec;
      };

      for (const [index, line] of lines.entries()) {
        if (topicEnd?.test(line)) remainingEnds--;
        const headingMatch = matchHeadingLine(
          line,
          profile.sectionHeadingPatterns,
        );
        if (
          headingMatch &&
          !(
            activeHeading &&
            profile.isPdfTopic?.(
              activeHeading,
              line,
              remainingEnds > 0,
              lines[index - 1] ?? "",
            )
          )
        ) {
          if (
            remainingEnds > 0 &&
            shouldExcludeLine(
              headingMatch.heading,
              profile.pii?.sectionHeadingPatterns,
            )
          ) {
            // A directory embedded in the syllabus may also hide later topics.
            ambiguousNameBoundary = true;
          }
          activeHeading = headingMatch.heading;
          const sec = startSection(activeHeading, true);
          if (layout[index]?.personalCell)
            sec.pdfPersonalCells = { heading: true, rows: [] };
          if (headingMatch.remainder) {
            sec.lines.push(headingMatch.remainder);
            const kv = extractInlineKeyValue(
              headingMatch.remainder,
              pageNumber,
              sec.heading,
            );
            if (kv) {
              if (profile.pii?.pdfLiteralEvidence) kv.pdfRow = 0;
              sec.pairs.push(kv);
            }
          }
          continue;
        }
        const sec = currentSection ?? startSection(activeHeading);
        if (
          pdfRunningHeaderCandidate !== undefined &&
          pageIdx >= 1 &&
          index === 0 &&
          sec.lines.length === 0
        ) {
          sec.pdfRunningHeaderRow0 = true;
        }
        if (layout[index]?.personalCell) {
          sec.pdfPersonalCells ??= { heading: false, rows: [] };
          sec.pdfPersonalCells.rows.push(sec.lines.length);
          if (layout[index]?.inlinePrefix) {
            sec.pdfPersonalCells.inlinePrefixRows ??= [];
            sec.pdfPersonalCells.inlinePrefixRows.push(sec.lines.length);
          }
          if (layout[index]?.tutoringCell) {
            sec.pdfPersonalCells.tutoringRows ??= [];
            sec.pdfPersonalCells.tutoringRows.push(sec.lines.length);
          }
        }
        const previous = layout[index - 1];
        if (
          profile.pii?.pdfLiteralEvidence &&
          previous &&
          layout[index]?.sourceIndex !== previous.sourceIndex + 1
        ) {
          sec.pdfLineBreaks ??= [];
          sec.pdfLineBreaks.push(sec.lines.length);
        }
        if (
          assignment?.rowEnd &&
          activeHeading &&
          assignment.section.test(activeHeading) &&
          sec.lines.length >= 2 &&
          assignment.label.test(line)
        ) {
          items ??= rowItems(
            pageItems[pageIdx] ?? [],
            profile.pdfSignaturePair,
          );
          if (assignment.rowEnd(layout, index, items)) {
            sec.pdfRoleEnds ??= [];
            sec.pdfRoleEnds.push(sec.lines.length);
          }
        }
        sec.lines.push(line);
        const kv = extractInlineKeyValue(line, pageNumber, sec.heading);
        if (kv) {
          if (profile.pii?.pdfLiteralEvidence) kv.pdfRow = sec.lines.length - 1;
          sec.pairs.push(kv);
        }
      }
    }

    const finalizedSections = sections
      .map((sec) => ({
        ...sec,
        text: sec.lines.join("\n"),
      }))
      .filter((sec) => sec.heading !== null || sec.text.length > 0);

    return {
      format: "pdf",
      pages,
      sections: finalizedSections,
      droppedMetadataCount,
      droppedPiiSectionsCount,
      droppedPiiTableColumnsCount: 0,
      ...(ambiguousNameBoundary ? { ambiguousNameBoundary } : {}),
      ...(pdfRunningHeaderCandidate ? { pdfRunningHeaderCandidate } : {}),
    };
  } finally {
    try {
      await proxy.cleanup();
    } finally {
      await proxy.loadingTask.destroy();
    }
  }
}
