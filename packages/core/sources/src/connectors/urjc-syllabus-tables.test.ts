import { describe, expect, it } from "vitest";
import { extractDocument } from "../extraction/extractor.ts";
import {
  buildSyntheticPdf,
  type SyntheticPdfInput,
} from "../extraction/test-pdf.ts";
import { urjcExtractionProfile } from "./urjc.ts";

type Box = [number, number, number, number];
type Item = { text: string; x: number; y: number };

const cover = [
  "GUÍA DOCENTE",
  "Geometría de prueba 2",
  "GRADO EN TRAZADOS FICTICIOS",
];
const identification = [
  "I.-Identificación de la asignatura",
  "Código: 98000071",
  "Créditos: 6",
  "Idioma: Español",
  "III.-Resultados de aprendizaje",
  "Comparar superficies.",
];
const before: Item[] = [
  { text: "IV.-Contenidos", x: 48, y: 760 },
  { text: "IV.A.-Temario de la asignatura", x: 48, y: 740 },
];
const after: Item[] = [
  { text: "IV.B.-Actividades formativas", x: 48, y: 560 },
  { text: "Clases de trazado.", x: 48, y: 540 },
];
// Two rows. The short cells are centred against the longer description.
const boxes: Box[] = [
  [40, 670, 160, 50],
  [200, 670, 300, 50],
  [40, 620, 160, 50],
  [200, 620, 300, 50],
];
const cells: Item[] = [
  { text: "Tema 1. Áreas", x: 48, y: 693 },
  { text: "Triángulos y sus", x: 210, y: 700 },
  { text: "propiedades.", x: 210, y: 686 },
  { text: "Tema 2. Círculos", x: 48, y: 643 },
  { text: "Trazado con", x: 210, y: 650 },
  { text: "compás.", x: 210, y: 636 },
];
const byCell = [
  "Tema 1. Áreas",
  "Triángulos y sus",
  "propiedades.",
  "Tema 2. Círculos",
  "Trazado con",
  "compás.",
];
const byRow = [
  "Triángulos y sus",
  "Tema 1. Áreas",
  "propiedades.",
  "Trazado con",
  "Tema 2. Círculos",
  "compás.",
];

function extract(
  pages: SyntheticPdfInput["pages"],
  drawn: Box[][],
  profile = urjcExtractionProfile,
) {
  return extractDocument(
    {
      bytes: buildSyntheticPdf({
        pages: [cover, identification, ...pages],
        boxes: [[], [], ...drawn],
      }),
    },
    profile,
  );
}

const topics = (contents: string | null) =>
  (contents ?? "").split("\n").filter((line) => line && !line.startsWith("IV"));

describe("URJC syllabus tables", () => {
  it("reads each topic next to its own description", async () => {
    const result = await extract([[...before, ...cells, ...after]], [boxes]);
    expect(topics(result.fields.contents)).toEqual(byCell);
    const quotes = result.fragments.filter(({ field }) => field === "contents");
    expect(quotes.length).toBeGreaterThan(0);
    for (const { text, locator } of quotes) {
      expect(
        result.document.sections.some(
          (section) =>
            section.page === locator.page &&
            section.heading === locator.section &&
            section.text.slice(locator.startOffset, locator.endOffset) === text,
        ),
      ).toBe(true);
    }
  });

  it("reads the same table inside an outer frame", async () => {
    const frame: Box = [30, 610, 480, 118];
    const result = await extract(
      [[...before, ...cells, ...after]],
      [[frame, ...boxes]],
    );
    expect(topics(result.fields.contents)).toEqual(byCell);
  });

  it("continues a table on the next page", async () => {
    const top = cells.slice(0, 3);
    const rest = cells.slice(3);
    const result = await extract(
      [
        [...before, ...top],
        [...rest, ...after],
      ],
      [boxes.slice(0, 2), boxes.slice(2)],
    );
    expect(topics(result.fields.contents)).toEqual(byCell);
  });

  it.each<[string, Box[], Item[]]>([
    ["there are no borders", [], cells],
    ["only a frame is drawn", [[40, 620, 460, 100]], cells],
    ["two cells overlap", [...boxes, [150, 640, 200, 60]], cells],
    ["a cell is missing", boxes.slice(0, 3), cells],
  ])("keeps the visual order when %s", async (_, drawn, items) => {
    const result = await extract([[...before, ...items, ...after]], [drawn]);
    expect(topics(result.fields.contents)).toEqual(byRow);
  });

  it("keeps the visual order when a row may name a person", async () => {
    const items = cells.map((item) =>
      item.text === "Tema 2. Círculos"
        ? { ...item, text: "Profesora: Alba Ficticia" }
        : item,
    );
    const page = [...before, ...items, ...after];
    const { pdfCellTables: _, ...visual } = urjcExtractionProfile;
    const [now, previous] = await Promise.all([
      extract([page], [boxes]),
      extract([page], [boxes], visual),
    ]);
    expect(now.fields.contents).toBe(previous.fields.contents);
    expect(JSON.stringify(now)).not.toMatch(/Alba|Ficticia\b/);
  });

  it("does not touch a table outside the syllabus", async () => {
    const page = [
      { text: "IV.-Contenidos", x: 48, y: 796 },
      { text: "IV.A.-Temario de la asignatura", x: 48, y: 780 },
      { text: "Áreas de triángulos y trazado de círculos.", x: 48, y: 764 },
      { text: "IV.B.-Actividades formativas", x: 48, y: 740 },
      ...cells,
    ];
    const result = await extract([page], [boxes]);
    expect(topics(result.fields.contents)).toEqual([
      "Áreas de triángulos y trazado de círculos.",
    ]);
    expect(result.document.pages[2]?.lines.slice(-6)).toEqual(byRow);
  });
});
