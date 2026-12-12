import { extractTextItems, type StructuredTextItem } from "unpdf";
import { describe, expect, it } from "vitest";
import { buildSyntheticPdf } from "../extraction/test-pdf.ts";
import { isTutoringRowEnd } from "./urjc-tutoring-row.ts";

const role = 2;
const marker = "Fictiluna";

const part = (str: string, x: number, y: number): StructuredTextItem => ({
  str,
  x,
  y,
  width: str.length * 5,
  height: 10,
  fontSize: 10,
  fontFamily: "sans-serif",
  dir: "ltr",
  hasEOL: true,
});
function example() {
  return [
    part("Se revisará el proyecto mediante", 240, 720),
    part("Sesiones individuales", 30, 712),
    part("tutoría", 240, 704),
    part("Se propondrá una serie de ejercicios", 240, 680),
    part("Ejercicios", 30, 672),
    part("para repasar los temas vistos en el curso", 240, 664),
    part("Se plantea organizar talleres", 240, 640),
    part("Actividades prácticas", 30, 624),
    part("con especialistas externos", 240, 624),
    part("sobre temas de interés para la materia", 240, 608),
  ];
}

// The last label and its adjacent cell share a baseline in the reconstructed page.
function reconstruct(items: StructuredTextItem[]) {
  const lines: { text: string; x: number; y: number }[] = [];
  for (const { str, x, y } of [...items].sort(
    (a, b) => b.y - a.y || a.x - b.x,
  )) {
    const last = lines.at(-1);
    if (last && last.y === y) last.text += ` ${str}`;
    else lines.push({ text: str, x, y });
  }
  return lines;
}
const matches = (items: StructuredTextItem[]) =>
  isTutoringRowEnd(reconstruct(items), role, items);

describe("tutoring as the end of a table cell", () => {
  it("uses the original PDF items and accepts an interleaved two-column table", async () => {
    const bytes = buildSyntheticPdf({
      pages: [example().map(({ str: text, x, y }) => ({ text, x, y }))],
    });
    const { items } = await extractTextItems(bytes);
    const page = items[0]?.filter((item) => item.str.trim()) ?? [];
    expect(page.length).toBe(10);
    expect(matches(page)).toBe(true);
  });

  it("allows another scale, offset, item order, wording and line wraps", () => {
    const text = [
      "Se evaluará la práctica de forma individual con",
      "Tutorías grupales",
      "tutoría",
      "Se facilitará un bloque de actividades para",
      "Actividades",
      "ampliar los conceptos estudiados en la materia",
      "Se propone impartir seminarios prácticos",
      "Otras actividades",
      "con docentes externos sobre",
      "temas de interés para el curso",
    ];
    const items = example().map((part, i) => {
      const str = text[i] ?? "";
      return {
        ...part,
        str,
        x: part.x * 2 + 40,
        y: part.y * 1.5 + 100,
        width: str.length * 7,
        height: 15,
        fontSize: 15,
      };
    });
    const outside = part("IV.-Contenidos", 66, 1300);
    const lines = reconstruct([outside, ...items]);
    const input = Object.freeze([...items.reverse(), outside]);
    expect(isTutoringRowEnd(lines, role + 1, input)).toBe(true);
  });

  it("does not depend on the order of the next activities or the paragraph breaks", () => {
    const phrases = [
      "Se supervisará la práctica en forma de",
      "Tutorías individuales",
      "tutoría",
      "Se propone realizar talleres con",
      "Actividades complementarias",
      "docentes externos sobre temas de interés para la materia",
      "Se propondrá una lista de lecturas",
      "Lecturas",
      "para ampliar los temas",
      "vistos en la asignatura",
    ];
    const items = example().map(({ x, y }, i) =>
      part(phrases[i] ?? "", x > 100 ? 365 : x, y),
    );
    expect(matches(items)).toBe(true);
  });

  it("rejects nominal prefixes and suffixes in any cell even if the page agrees", () => {
    for (const [index, part] of example().entries()) {
      for (const str of [
        `${marker} ${part.str}`,
        `${part.str} ${marker.toLowerCase()}`,
        `${part.str} Dra.`,
      ]) {
        const items = example();
        items[index] = { ...part, str };
        expect(matches(items)).toBe(false);
      }
    }
  });

  it.each([
    [0, "Se revisará el proyecto"],
    [1, "Nombre y apellidos"],
    [2, "Tutoría"],
    [2, "tutoría:"],
    [2, "tutorías"],
    [2, "tutoría\n"],
    [3, `Se propondrá una serie de ${marker.toLowerCase()}`],
    [4, "Lecturas"],
    [5, "para repasar los temas vistos en"],
    [6, "V.-Calendario"],
    [7, "Profesorado"],
    [8, `con especialistas ${marker}`],
    [9, "sobre temas de interés para la"],
  ] as const)("rejects an incomplete or unrelated row (%#)", (index, str) => {
    const items = example().map((entry, i) =>
      i === index ? { ...entry, str } : entry,
    );
    expect(matches(items)).toBe(false);
  });

  it("checks raw content that may be absent from the reconstructed page", () => {
    const items = example(),
      lines = reconstruct(items);
    for (const [i, part] of items.entries()) {
      const changed = items.with(i, { ...part, str: `${part.str} ${marker}` });
      expect(isTutoringRowEnd(lines, role, changed)).toBe(false);
      expect(isTutoringRowEnd(lines, role, items.toSpliced(i, 1))).toBe(false);
      expect(isTutoringRowEnd(lines, role, [...items, part])).toBe(false);
    }
    const extra = part(marker, 31, 690);
    expect(isTutoringRowEnd(lines, role, [...items, extra])).toBe(false);
  });

  it("requires the whole window and the matching role on this page", () => {
    const items = example(),
      lines = reconstruct(items);
    for (const i of [-1, 0, 1, 2.1, 3, lines.length, Number.NaN]) {
      expect(isTutoringRowEnd(lines, i, items)).toBe(false);
    }
    for (const [i, line] of lines.entries()) {
      expect(isTutoringRowEnd(lines.toSpliced(i, 1), role, items)).toBe(false);
      expect(
        isTutoringRowEnd(
          lines.with(i, { ...line, x: line.x + 10 }),
          role,
          items,
        ),
      ).toBe(false);
      expect(
        isTutoringRowEnd(
          lines.with(i, { ...line, text: `${line.text} ${marker}` }),
          role,
          items,
        ),
      ).toBe(false);
    }
  });

  it("requires aligned centered labels, usable widths and consistent leading", () => {
    const items = example();
    for (const [index, patch] of [
      [1, { height: 0.01 }],
      [2, { x: Number.NaN }],
      [3, { width: 0.01 }],
      [4, { y: Number.POSITIVE_INFINITY }],
      [0, { width: 0 }],
      [1, { width: 215 }],
      [1, { width: Number.NaN }],
      [2, { width: -1 }],
      [2, { x: 30 }],
      [3, { x: 180 }],
      [4, { x: 90 }],
      [4, { y: 676 }],
      [5, { height: 0 }],
      [5, { dir: "rtl" }],
      [6, { width: 500 }],
      [6, { fontSize: 0 }],
      [7, { width: 210 }],
      [8, { x: 160 }],
      [9, { y: 560 }],
    ] as const) {
      const changed = items.map((entry, i) =>
        i === index ? { ...entry, ...patch } : entry,
      );
      expect(matches(changed)).toBe(false);
    }
    expect(matches(items.map((item) => ({ ...item, x: 40 })))).toBe(false);
  });
});
