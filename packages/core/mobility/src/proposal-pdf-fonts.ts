import type { Font } from "fontkit";

/**
 * Without its layout tables the font has no ligatures nor kerning: every
 * character is one glyph and the width of a line is the sum of its advances.
 * It is also seven times faster to draw.
 */
function withoutLayout(base64: string): Buffer {
  const bytes = Buffer.from(base64, "base64");
  for (let i = 0; i < bytes.readUInt16BE(4); i += 1) {
    const at = 12 + i * 16;
    if (["GSUB", "GPOS"].includes(bytes.toString("latin1", at, at + 4)))
      bytes.write("----", at, "latin1");
  }
  return bytes;
}

export type PdfFont = { font: Font; advances: Map<string, number> };

let opened: { regular: PdfFont; bold: PdfFont } | undefined;

/**
 * Opens the fonts the first time. The code that reads them is only loaded
 * then, so the start of the web and the worker does not wait for it.
 */
export async function openPdfFonts() {
  if (opened) return opened;
  const [{ create }, { GEIST_REGULAR_TTF, GEIST_SEMIBOLD_TTF }] =
    await Promise.all([import("fontkit"), import("./fonts/geist.ts")]);
  const open = (base64: string): PdfFont => ({
    font: create(withoutLayout(base64)) as Font,
    advances: new Map(),
  });
  opened ??= {
    regular: open(GEIST_REGULAR_TTF),
    bold: open(GEIST_SEMIBOLD_TTF),
  };
  return opened;
}

let drawn: ReadonlySet<number> | undefined;

/**
 * Two characters may share a drawing. Only the first one keeps it: Geist draws
 * «ω» as «Ω», and that would change a quote. A mark that goes over a letter
 * has no place of its own, so it only shows inside a composed letter.
 */
function drawnCharacters(): ReadonlySet<number> {
  if (drawn) return drawn;
  if (!opened) throw new Error("The fonts of the PDF are not open");
  const { regular, bold } = opened;
  const glyphs = new Set<number>();
  const characters = new Set<number>();
  for (const code of [...regular.font.characterSet].sort((a, b) => a - b)) {
    const glyph = regular.font.glyphForCodePoint(code).id;
    if (!glyph || glyphs.has(glyph) || !bold.font.hasGlyphForCodePoint(code))
      continue;
    if (
      /[\p{M}\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u.test(
        String.fromCodePoint(code),
      ) &&
      code !== 0x20
    )
      continue;
    glyphs.add(glyph);
    characters.add(code);
  }
  drawn = characters;
  return characters;
}

/** Whether the PDF can show the character with its own drawing. */
export function isDrawn(char: string): boolean {
  return drawnCharacters().has(char.codePointAt(0) ?? 0);
}

/** Width of a text in units of the font (1000 for its size). */
export function textWidth({ font, advances }: PdfFont, text: string): number {
  let width = 0;
  for (const char of text) {
    let advance = advances.get(char);
    if (advance === undefined) {
      if (!isDrawn(char)) throw new Error("The PDF cannot draw a character");
      advance = font.glyphForCodePoint(char.codePointAt(0) ?? 0).advanceWidth;
      advances.set(char, advance);
    }
    width += advance;
  }
  return width;
}
