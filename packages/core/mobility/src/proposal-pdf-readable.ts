import { setImmediate as nextTurn } from "node:timers/promises";
import { openPdfFonts, type PdfFont, textWidth } from "./proposal-pdf-fonts.ts";
import {
  type PdfParagraph,
  ProposalPdfTooLargeError,
  readableProposal,
} from "./proposal-pdf-text.ts";
import {
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
  type ProposalSnapshot,
} from "./proposal-types.ts";

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
/** Limits of the drawing at both sides. */
const MARGIN = 48;
/** The outline of some letters goes a little beyond their width. */
const OVERHANG = 4;
const TOP = 48;
const BOTTOM = PAGE_HEIGHT - 60;
const FOOTER = BOTTOM + 14;

/**
 * Cuts a paragraph into lines that fit, after a space or, when a word is
 * longer than the line, where it has to be. Never inside `mark`.
 */
function wrapLine(
  text: string,
  mark: string,
  font: PdfFont,
  available: number,
): string[] {
  const lines: string[] = [];
  let start = 0;
  let width = 0;
  let word = 0;
  let wordStart = 0;
  for (let at = 0; at < text.length; ) {
    const piece = text.startsWith(mark, at)
      ? mark
      : String.fromCodePoint(text.codePointAt(at) ?? 0);
    const advance = textWidth(font, piece);
    // Cutting at a space may not be enough, so the rest is measured again.
    while (piece !== " " && width + advance > available && at > start) {
      const cut = word > start ? word : at;
      lines.push(text.slice(start, cut).trimEnd());
      width = cut === at ? 0 : width - wordStart;
      start = cut;
      word = cut;
      wordStart = 0;
    }
    width += advance;
    at += piece.length;
    if (piece === " ") {
      word = at;
      wordStart = width;
    }
  }
  lines.push(text.slice(start).trimEnd());
  return lines;
}

type LaidOut = PdfParagraph & {
  face: PdfFont;
  leading: number;
  lines: string[];
};

/** The paragraphs that go together, with the last one free. */
function* groups(paragraphs: PdfParagraph[]): Generator<PdfParagraph[]> {
  let group: PdfParagraph[] = [];
  for (const paragraph of paragraphs) {
    group.push(paragraph);
    if (paragraph.keepWithNext) continue;
    yield group;
    group = [];
  }
  if (group.length > 0) yield group;
}

const between = (one: PdfParagraph, next: PdfParagraph) =>
  (one.spaceAfter ?? 0) + (next.spaceBefore ?? 0);

/**
 * Height that has to be free to write each paragraph's last line: the start
 * of the next one goes with it, so a group longer than a page is cut only
 * inside its texts.
 */
function lastLineHeights(group: LaidOut[]): number[] {
  const heights: number[] = [];
  for (let i = group.length - 1; i >= 0; i -= 1) {
    const one = group[i] as LaidOut;
    const next = group[i + 1];
    heights[i] =
      one.leading +
      (next
        ? between(one, next) +
          (next.lines.length > 1 ? next.leading : (heights[i + 1] ?? 0))
        : 0);
  }
  return heights;
}

const heightOf = (group: LaidOut[]) =>
  group.reduce((height, one, i) => {
    const next = group[i + 1];
    return (
      height + one.leading * one.lines.length + (next ? between(one, next) : 0)
    );
  }, 0);

async function draw(
  snapshot: ProposalSnapshot,
  versionNumber: number,
): Promise<Uint8Array> {
  const { regular, bold } = await openPdfFonts();
  const { title, mark, paragraphs } = readableProposal(snapshot, versionNumber);
  const { default: PDFDocument } = await import("pdfkit");
  const doc = new PDFDocument({
    size: [PAGE_WIDTH, PAGE_HEIGHT],
    margin: 0,
    pdfVersion: "1.4",
    lang: "es",
    displayTitle: true,
    bufferPages: true,
    fontLayoutCache: false,
    font: regular.font as unknown as string,
    // The date also gives the identifier of the file, so the bytes repeat.
    info: {
      Title: `${PROPOSAL_UNOFFICIAL_MARK} - ${title} (v${versionNumber})`,
      Subject: PROPOSAL_RECOMMENDATION_NOTICE,
      Producer: "Erasmust",
      Creator: "Erasmust",
      CreationDate: new Date(snapshot.savedAt),
    },
  });
  const parts: Uint8Array[] = [];
  doc.on("data", (part: Uint8Array) => parts.push(part));
  const finished = new Promise<void>((resolve, reject) => {
    doc.once("end", resolve);
    doc.once("error", reject);
  });
  const rule = (y: number) =>
    doc
      .moveTo(MARGIN, y)
      .lineTo(PAGE_WIDTH - MARGIN, y)
      .lineWidth(0.5)
      .stroke();

  let y = TOP;
  let drawn = 0;
  /** Starts a page unless there is this height left in the current one. */
  const need = (height: number) => {
    if (y === TOP || y + height <= BOTTOM) return;
    doc.addPage();
    y = TOP;
  };
  const layOut = (paragraph: PdfParagraph): LaidOut => {
    const { text, size, indent = 0 } = paragraph;
    const face = paragraph.bold ? bold : regular;
    const width = PAGE_WIDTH - 2 * (MARGIN + OVERHANG) - indent;
    return {
      ...paragraph,
      face,
      leading: Math.ceil(size * 1.35),
      lines: text
        .split("\n")
        .flatMap((line) => wrapLine(line, mark, face, (width * 1000) / size)),
    };
  };
  for (const paragraphsTogether of groups(paragraphs)) {
    const group = paragraphsTogether.map(layOut);
    const height = heightOf(group);
    const lastLines = lastLineHeights(group);
    if (height <= BOTTOM - TOP) need((group[0]?.spaceBefore ?? 0) + height);
    for (const [i, paragraph] of group.entries()) {
      const { face, size, leading, lines, indent = 0 } = paragraph;
      if (y > TOP) y += paragraph.spaceBefore ?? 0;
      for (const [n, line] of lines.entries()) {
        need(n === lines.length - 1 ? (lastLines[i] ?? leading) : leading);
        if (line)
          doc
            .font(face.font as unknown as string)
            .fontSize(size)
            .text(line, MARGIN + OVERHANG + indent, y, { lineBreak: false });
        y += leading;
        drawn += 1;
        // Other requests go on while a long proposal is written.
        if (drawn % 50 === 0) await nextTurn();
      }
      if (paragraph.ruleBelow) rule(y + 1);
      y += paragraph.spaceAfter ?? 0;
    }
  }

  const { count } = doc.bufferedPageRange();
  doc.font(regular.font as unknown as string).fontSize(8);
  for (let page = 0; page < count; page += 1) {
    doc.switchToPage(page);
    rule(FOOTER);
    doc.text(
      `${PROPOSAL_UNOFFICIAL_MARK} · ${PROPOSAL_RECOMMENDATION_NOTICE} · v${versionNumber} · Página ${page + 1} de ${count}`,
      MARGIN + OVERHANG,
      FOOTER + 6,
      { lineBreak: false },
    );
  }
  doc.end();
  await finished;
  return new Uint8Array(Buffer.concat(parts));
}

/** The web has little memory: one document at a time, the rest wait. */
let last: Promise<unknown> = Promise.resolve();

/**
 * PDF of the snapshots saved since `schemaVersion` 3. The same snapshot and
 * version number give the same bytes.
 */
export function renderReadableProposalPdf(
  snapshot: ProposalSnapshot,
  versionNumber: number,
): Promise<Uint8Array> {
  const next = last.then(() => draw(snapshot, versionNumber));
  last = next.catch(() => {});
  return next;
}

/** Whether the version can have a PDF, to know it before saving it. */
export async function fitsInPdf(
  snapshot: ProposalSnapshot,
  versionNumber: number,
): Promise<boolean> {
  await openPdfFonts();
  try {
    readableProposal(snapshot, versionNumber);
    return true;
  } catch (error) {
    if (error instanceof ProposalPdfTooLargeError) return false;
    throw error;
  }
}
