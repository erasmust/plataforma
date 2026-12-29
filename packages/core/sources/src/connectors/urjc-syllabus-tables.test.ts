import { describe, expect, it } from "vitest";
import { extractDocument } from "../extraction/extractor.ts";
import {
  buildSyntheticPdf,
  type SyntheticPdfInput,
} from "../extraction/test-pdf.ts";
import type { ExtractionOutput } from "../extraction/types.ts";
import { urjcExtractionProfile, urjcPdfNormalizer } from "./urjc.ts";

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

function expectLiteralQuotes(result: ExtractionOutput, pages: number[]) {
  const quotes = result.fragments.filter(({ field }) => field === "contents");
  expect([...new Set(quotes.map(({ locator }) => locator.page))]).toEqual(
    pages,
  );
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
}

describe("URJC syllabus tables", () => {
  it("reads each topic next to its own description", async () => {
    const result = await extract([[...before, ...cells, ...after]], [boxes]);
    expect(topics(result.fields.contents)).toEqual(byCell);
    expectLiteralQuotes(result, [3]);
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
    expectLiteralQuotes(result, [3, 4]);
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

  const table = (left: string[], right: string[]): Item[] => [
    ...left.map((text, row) => ({ text, x: 48, y: 693 - row * 14 })),
    ...right.map((text, row) => ({ text, x: 210, y: 693 - row * 14 })),
    ...cells.slice(3),
  ];
  // Each of these changed the clean text or another field when read by cell.
  it.each<[string, Item[], RegExp | null]>([
    [
      "a named role",
      table(["Profesora: Alba Ficticia"], ["Trazado"]),
      /Alba|Ficticia\b/,
    ],
    [
      "a phone split between columns",
      table(["Teléfono: 91 488", "Notas"], ["00 12", "x"]),
      /91 488|00 12/,
    ],
    [
      "an email split between columns",
      table(
        ["alba.ficticia@example", "Notas del tema"],
        [".org", "Otro texto"],
      ),
      /alba\.ficticia/,
    ],
    [
      "a name after a title in another cell",
      [
        { text: "Zulema Quirogax", x: 48, y: 693 },
        { text: "Seminario a cargo de la Dra.", x: 210, y: 700 },
        { text: "Trazado", x: 210, y: 686 },
        ...cells.slice(3),
      ],
      /Zulema|Quirogax/,
    ],
    [
      "a personal label right above the table",
      [
        { text: "Nombre y apellidos:", x: 48, y: 726 },
        { text: "Zulema Quirogax", x: 48, y: 693 },
        { text: "Trazado", x: 210, y: 700 },
        ...cells.slice(3),
      ],
      /Zulema|Quirogax/,
    ],
    [
      "a numbered cell like a later heading",
      table(["Bloque 5"], ["V.- Vectores"]),
      null,
    ],
    [
      "a cell like a declaration",
      table(["Tema 1"], ["Periodo: Semanas 1 a 3"]),
      null,
    ],
    [
      "text across the edge of a cell",
      [
        ...cells.slice(0, 3),
        { text: "Tema 2", x: 48, y: 621 },
        { text: "Bases", x: 210, y: 618.5 },
      ],
      null,
    ],
  ])("changes nothing with %s", async (_, items, personal) => {
    const page = [...before, ...items, ...after];
    const { pdfCellTables: _tables, ...visual } = urjcExtractionProfile;
    const [now, previous] = await Promise.all([
      extract([page], [boxes]),
      extract([page], [boxes], visual),
    ]);
    expect(now).toEqual(previous);
    if (personal) expect(JSON.stringify(now)).not.toMatch(personal);
  });

  it("keeps the visual order when the syllabus takes too many pages", async () => {
    const filler = Array.from({ length: 9 }, (_, page) => [
      { text: `Repaso de trazado ${page + 1}.`, x: 48, y: 700 },
    ]);
    const result = await extract(
      [[...before, ...cells], ...filler, after],
      [boxes],
    );
    expect(topics(result.fields.contents).slice(0, 6)).toEqual(byRow);
  });

  it.each<[string, number, string[]]>([
    [
      "between two lines",
      686,
      ["Triángulos y sus", "propiedades.\nTema 2. Círculos"],
    ],
    ["at the end", 674, ["Triángulos y sus\npropiedades.", "Tema 2. Círculos"]],
  ])("breaks the quote at a row excluded %s of a cell", async (_, y, parts) => {
    const items: Item[] = [
      { text: "Tema 1. Áreas", x: 48, y: 712 },
      { text: "Triángulos y sus", x: 210, y: 700 },
      { text: "propiedades.", x: 210, y: y === 686 ? 674 : 688 },
      { text: "Hash: abcdef123456", x: 210, y },
      ...cells.slice(3),
    ];
    const result = await extract([[...before, ...items, ...after]], [boxes]);
    expect(topics(result.fields.contents)).toEqual(byCell);
    const quotes = result.fragments
      .filter(({ field }) => field === "contents")
      .map(({ text }) => text);
    expect(quotes).toHaveLength(2);
    expect(quotes[0]?.endsWith(parts[0] ?? "")).toBe(true);
    expect(quotes[1]?.startsWith(parts[1] ?? "")).toBe(true);
  });

  it.each([5, 6, 12])(
    "keeps the visual order when a row is %i points out of line",
    async (offset) => {
      const uneven = boxes.map(
        ([x, y, width, height]): Box =>
          x === 40 ? [x, y, width, height - offset] : [x, y, width, height],
      );
      const result = await extract([[...before, ...cells, ...after]], [uneven]);
      expect(topics(result.fields.contents)).toEqual(byRow);
    },
  );

  it("gives a line at a border to its own cell in any drawing order", async () => {
    const low = cells.map((item) =>
      item.text === "propiedades." ? { ...item, y: 671 } : item,
    );
    for (const drawn of [boxes, boxes.toReversed()]) {
      const result = await extract([[...before, ...low, ...after]], [drawn]);
      expect(topics(result.fields.contents)).toEqual(byCell);
    }
  });

  it("does not let an empty cell move a topic after its description", async () => {
    const drawn: Box[] = [
      [40, 716, 160, 8],
      [40, 670, 160, 46],
      [200, 670, 300, 50],
      [40, 620, 160, 50],
      [200, 620, 300, 50],
    ];
    const result = await extract([[...before, ...cells, ...after]], [drawn]);
    expect(topics(result.fields.contents)).toEqual(byCell);
  });

  it("keeps the visual order when three cells do not make a clear row", async () => {
    const drawn: Box[] = [
      [40, 670, 160, 46],
      [200, 670, 200, 50],
      [400, 670, 100, 54],
      [40, 620, 160, 50],
      [200, 620, 200, 50],
      [400, 620, 100, 50],
    ];
    const hours = [
      { text: "2 h", x: 410, y: 690 },
      { text: "3 h", x: 410, y: 640 },
    ];
    const result = await extract(
      [[...before, ...cells, ...hours, ...after]],
      [drawn],
    );
    const [first, second] = topics(result.fields.contents);
    expect(first).toMatch(/^Triángulos y sus/);
    expect(second).toMatch(/^Tema 1\. Áreas/);
  });

  it("reads a group shared by several topics before them", async () => {
    const result = await extract(
      [
        [
          ...before,
          { text: "Bloque I", x: 48, y: 668 },
          { text: "Tema 1. Áreas", x: 130, y: 693 },
          { text: "Triángulos.", x: 260, y: 700 },
          { text: "Cuadrados.", x: 260, y: 686 },
          { text: "Tema 2. Círculos", x: 130, y: 643 },
          { text: "Compás.", x: 260, y: 643 },
          ...after,
        ],
      ],
      [
        [
          [40, 620, 80, 100],
          [120, 670, 130, 50],
          [250, 670, 250, 50],
          [120, 620, 130, 50],
          [250, 620, 250, 50],
        ],
      ],
    );
    expect(topics(result.fields.contents)).toEqual([
      "Bloque I",
      "Tema 1. Áreas",
      "Triángulos.",
      "Cuadrados.",
      "Tema 2. Círculos",
      "Compás.",
    ]);
  });

  it("keeps the visual order when topics share one description", async () => {
    const drawn: Box[] = [
      [40, 670, 160, 50],
      [40, 620, 160, 50],
      [200, 620, 300, 100],
    ];
    const result = await extract([[...before, ...cells, ...after]], [drawn]);
    expect(topics(result.fields.contents)).toEqual(byRow);
  });

  it("puts the topic first when the tops of a row differ slightly", async () => {
    const uneven = boxes.map(
      ([x, y, width, height]): Box =>
        x === 40 ? [x, y, width, height - 3] : [x, y, width, height],
    );
    const result = await extract([[...before, ...cells, ...after]], [uneven]);
    expect(topics(result.fields.contents)).toEqual(byCell);
  });

  it("keeps the same fingerprint with and without borders", async () => {
    const pages = [cover, identification, [...before, ...cells, ...after]];
    const [drawn, plain] = await Promise.all(
      [{ pages, boxes: [[], [], boxes] }, { pages }].map((pdf) =>
        urjcPdfNormalizer.normalize({
          bytes: buildSyntheticPdf(pdf),
          url: "https://example.test/guide.pdf",
          contentType: "application/pdf",
        }),
      ),
    );
    expect(drawn).toBeTruthy();
    expect(drawn).toBe(plain);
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
