import { describe, expect, it } from "vitest";
import { extractDocument } from "../extraction/extractor.ts";
import {
  buildSyntheticPdf,
  type SyntheticPdfInput,
} from "../extraction/test-pdf.ts";
import {
  computeFingerprints,
  isPartialNormalizer,
  sha256Hex,
} from "../normalizer.ts";
import { tuDresdenExtractionProfile } from "./destinations/tu-dresden.ts";
import { urjcExtractionProfile, urjcPdfNormalizer } from "./urjc.ts";

const heading = "IV.-Contenidos";
const activity = "Se documentarán las medidas.";
const evaluation = "Se evaluará el informe final.";
const nextSection = ["V.-Evaluación", evaluation];
const opening =
  "Durante el período de prácticas, al alumno se le asignará un tutor docente y un";
const closing = "apoyo para sus ejercicios.";
const personal = "Dra. Fictiluna";

const cell = (text: string, x: number, y: number) => ({ text, x, y });
const introduction = [
  cell("Asignatura: Proyecto sintético", 30, 822),
  cell("Código: 990001", 30, 806),
  cell("Créditos: 6 ECTS", 30, 790),
  cell(heading, 30, 774),
  cell(activity, 30, 752),
];

// Labels are vertically centred. Only the last one shares a baseline
// with its description, so the PDF reading order interleaves the cells.
const sessions = [
  cell("Se revisará el proyecto mediante", 240, 720),
  cell("Sesiones individuales", 30, 712),
  cell("tutoría", 240, 704),
];
const exercises = [
  cell("Se propondrá una serie de ejercicios", 240, 680),
  cell("Ejercicios", 30, 672),
  cell("para repasar los temas vistos en el curso", 240, 664),
];
const workshops = [
  cell("Se plantea organizar talleres", 240, 640),
  cell("Actividades prácticas", 30, 624),
  cell("con especialistas externos", 240, 624),
  cell("sobre temas de interés para la materia", 240, 608),
];
const table = [...sessions, ...exercises, ...workshops];
const tableText = [
  activity,
  ...sessions.map(({ text }) => text),
  ...exercises.map(({ text }) => text),
  "Se plantea organizar talleres",
  "Actividades prácticas con especialistas externos",
  "sobre temas de interés para la materia",
].join("\n");

type Page = SyntheticPdfInput["pages"][number];

async function read(first: Page, ...rest: Page[]) {
  return readSection(heading, first, ...rest);
}

async function readSection(title: string, first: Page, ...rest: Page[]) {
  const start = introduction.with(3, cell(title, 30, 774));
  const input = {
    bytes: buildSyntheticPdf({ pages: [[...start, ...first], ...rest] }),
    url: "https://example.invalid/guide",
    contentType: "application/pdf",
  };
  const extraction = await extractDocument(input, urjcExtractionProfile);
  const normalized = await urjcPdfNormalizer.normalize(input);
  const fingerprints = await computeFingerprints(input, urjcPdfNormalizer);
  const privateText =
    /fictiluna|fictivento|fictimonte|fictivalle|buzonficticio|@example\.test/iu;
  expect.assert(normalized);
  expect({
    extraction: privateText.test(JSON.stringify(extraction)),
    normalized: privateText.test(normalized),
  }).toEqual({ extraction: false, normalized: false });
  expect(fingerprints.normalizedTextSha256).toBe(sha256Hex(normalized));
  return { extraction, normalized, fingerprints };
}

type Guide = Awaited<ReturnType<typeof read>>;

function expectAmbiguous({ extraction, fingerprints }: Guide) {
  expect({
    ...extraction.qualityReport,
    partial: isPartialNormalizer(fingerprints.normalizerVersion),
  }).toMatchObject({
    reasons: expect.arrayContaining(["ambiguous_name_boundary"]),
    needsReview: true,
    partial: true,
  });
}

// Each page supplies its uninterrupted source spans. Compute positions from
// those spans, not indexOf, so a repeated sentence cannot cite its first copy.
function expectContents(
  { extraction, normalized }: Guide,
  ...pages: string[][]
) {
  const expected = pages.map((spans) => spans.join("\n"));
  expect(extraction.fields.contents).toBe(expected.join("\n\n"));
  const quotes = extraction.fragments.filter(
    ({ field }) => field === "contents",
  );
  expect(quotes).toMatchObject(
    pages.flatMap((spans, index) => {
      const page = index + 1;
      const section = extraction.document.sections.find(
        (part) => part.page === page && part.heading === heading,
      );
      const clean = spans.join("\n");
      expect(section?.text).toBe(clean);
      expect(extraction.document.pages[index]?.text).toContain(clean);
      expect(normalized).toContain(clean);
      let startOffset = 0;
      return spans.map((text) => {
        const endOffset = startOffset + text.length;
        const locator = { page, section: heading, startOffset, endOffset };
        startOffset = endOffset + 1;
        return { text, locator };
      });
    }),
  );
}

describe("FU-01 tutoring boundaries (I1-17)", () => {
  describe.each([
    "IV.-Contenidos de la asignatura",
    "IV.-Contents of the course",
    "IV.-Temario práctico",
    "II.-Programa y contenidos",
  ])("extended or fallback syllabus heading %s", (title) => {
    it("withholds the rest of a personal value on the inherited page", async () => {
      const guide = await readSection(
        title,
        ["Tutor:", "Fictiluna Fictivento"],
        ["Fictimonte.", "Tema siguiente.", ...nextSection],
      );
      expectAmbiguous(guide);
      expect(guide.extraction.fields.contents).toBe(
        `${activity}\n\nTema siguiente.`,
      );
      expect(
        guide.extraction.fragments.filter((f) => f.field === "contents"),
      ).toMatchObject([
        { text: activity, locator: { page: 1, section: title } },
        {
          text: "Tema siguiente.",
          locator: { page: 2, section: title, startOffset: 0 },
        },
      ]);
    });

    it("flags both equal projections when the hidden prose changes", async () => {
      const project = (count: string) =>
        readSection(title, [
          "Tutor:",
          `Topografía de ${count} zonas.`,
          "Tema siguiente.",
          ...nextSection,
        ]);
      const a = await project("tres");
      const b = await project("seis");
      expect(a.fingerprints.fileSha256).not.toBe(b.fingerprints.fileSha256);
      expect(a.fingerprints.normalizedTextSha256).toBe(
        b.fingerprints.normalizedTextSha256,
      );
      for (const guide of [a, b]) {
        expectAmbiguous(guide);
        expect(guide.extraction.fields.contents).toBe(
          `${activity}\nTema siguiente.`,
        );
        expect(JSON.stringify(guide)).not.toContain("Topografía");
      }
    });

    it("does not grant the anonymous assignment exception", async () => {
      const guide = await readSection(title, [
        "Tutoría",
        opening,
        closing,
        "Fictimonte.",
        ...nextSection,
      ]);
      expectAmbiguous(guide);
      expect(guide.extraction.fields.contents).toBe(activity);
      expect(guide.normalized).not.toContain(opening);
      expect(guide.normalized).toContain(evaluation);
    });
  });

  it.each(["revisión", "tutoría"])(
    "quotes all three activities when the first cell ends in %s",
    async (word) => {
      const rows = table.with(2, cell(word, 240, 704));
      const guide = await read([...rows, ...nextSection]);
      expectContents(guide, [tableText.replace("tutoría", word)]);
      expect(guide.normalized).toContain(evaluation);
      expect(guide.extraction.qualityReport.needsReview).toBe(false);
      expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
        false,
      );
    },
  );

  it("keeps a complete anonymous assignment and the following topic", async () => {
    const body = ["Tutoría", opening, closing, "Tema 2. Mediciones."];
    const guide = await read(body);
    expectContents(guide, [[activity, ...body].join("\n")]);
    expect(guide.extraction.qualityReport.needsReview).toBe(false);
    expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
      false,
    );
  });

  it.each([
    [
      "En cada periodo de prácticas al estudiante le será asignado un tutor académico y un",
      "seguimiento para sus proyectos individuales.",
      "Unidad 4: Pruebas experimentales.",
    ],
    [
      "Durante el período de prácticas, al estudiante se le asignará un tutor docente y un",
      "apoyo para las actividades grupales.",
      "Se resolverán varios problemas técnicos.",
    ],
  ])(
    "recognizes complete alternative assignments and exercises (%#)",
    async (...lines) => {
      const body = ["Tutorías", ...lines];
      const guide = await read([...body]);
      expectContents(guide, [[activity, ...body].join("\n")]);
      expect(guide.extraction.qualityReport.needsReview).toBe(false);
      expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
        false,
      );
    },
  );

  it.each([
    [720, 22, -2, "Dra."],
    [712, 400, 2, "Lic."],
    [712, 240, 0, "Dr."],
    [720, 240, 0, "Profesora responsable:"],
    [712, 135, 2, "Tutoría:"],
  ] as const)(
    "holds a nominal cell beside the label or its lead (%#)",
    async (y, x, offset, title) => {
      const guide = await read([
        ...table,
        cell(`${title} Fictiluna`, x, y + offset),
        ...nextSection,
      ]);
      expectAmbiguous(guide);
      expect(guide.normalized).not.toContain("tutoría");
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it("does not infer a person from an unlabelled word before the row", async () => {
    const guide = await read([
      ...table,
      cell("Topografía", 30, 720),
      ...nextSection,
    ]);
    expect(guide.extraction.fields.contents).toContain("Topografía");
    expectAmbiguous(guide);
  });

  it("keeps a second verified layout with a tutoring label and different exercises", async () => {
    const rows = table
      .with(0, cell("Se evaluará la práctica con", 240, 720))
      .with(1, cell("Tutorías grupales", 30, 712))
      .with(3, cell("Se ofrecerá una lista de lecturas", 240, 680))
      .with(4, cell("Lecturas", 30, 672));
    const guide = await read(rows);
    const expected = tableText
      .replace(
        "Se revisará el proyecto mediante",
        "Se evaluará la práctica con",
      )
      .replace("Sesiones individuales", "Tutorías grupales")
      .replace(
        "Se propondrá una serie de ejercicios\nEjercicios",
        "Se ofrecerá una lista de lecturas\nLecturas",
      );
    expectContents(guide, [expected]);
    expect(guide.extraction.qualityReport.needsReview).toBe(false);
    expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
      false,
    );
  });

  it.each([
    ["Tutoría", "buzonficticio@example.test", "Fictiluna."],
    ["Tutorías: buzonficticio@example.test", "F. Fictiluna"],
    ["Tutorías Fictiluna.", "Fictivento."],
    ["Tutoría.", "Fictiluna."],
    ["Profesor/a responsable: Fictivento", "Fictiluna."],
  ])(
    "holds a personal continuation even when the label is partly masked (%#)",
    async (...lines) => {
      const guide = await read([...lines, ...nextSection]);
      expectAmbiguous(guide);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it.each(["Página 1 de 2", "Fecha firma: 01-01-2026", "Dra. Fictiluna"])(
    "does not join an assignment across a missing original line (%#)",
    async (removed) => {
      const guide = await read([
        "Tutoría",
        opening,
        removed,
        closing,
        ...nextSection,
      ]);
      expectAmbiguous(guide);
      expect(JSON.stringify(guide)).not.toContain(opening);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it("rejects a role divided into original PDF items even if the reconstructed text matches", async () => {
    const guide = await read([
      cell("Tu", 30, 720),
      cell("toría", 39, 720),
      opening,
      closing,
      personal,
      ...nextSection,
    ]);
    expectAmbiguous(guide);
    expect(JSON.stringify(guide)).not.toContain(opening);
  });

  it.each([
    "IV.—Contenidos:",
    "IV. Contenidos:",
    "IV - Temario",
    "IV.-Contenidos Fictimonte",
    "II.-Programa y contenidos Fictimonte",
    "V.-Talleres",
    "V.-Evaluación especial",
    "VII.-Fictiluna",
  ])(
    "keeps the guard through a heading and its inherited page (%s)",
    async (margin) => {
      const guide = await read(
        [...table, margin],
        ["F. Fictivento", ...nextSection],
      );
      expectAmbiguous(guide);
      expectContents(guide, [tableText]);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it.each([
    "F. V.",
    "Fictiluna.",
    "M. Fictivento",
    "Unidad 4: Fictiluna.",
    "Se resolverán varios problemas Fictiluna.",
    "Se documentarán las medidas. F.",
    "Método: Se estudiarán dos modelos fictivento.",
    "Semana 8. Ejercicios.",
  ])(
    "does not extend an anonymous assignment or exercise into a name or calendar (%#)",
    async (tail) => {
      const body = [
        "Tutoría",
        opening,
        closing,
        "Tareas: Se diseñarán tres modelos.",
      ];
      const guide = await read([...body, tail, ...nextSection]);
      expectAmbiguous(guide);
      expectContents(guide, [[activity, ...body].join("\n")]);
      expect(guide.normalized).not.toContain(tail);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it("leaves other PDF profiles' contents and directory rules intact", async () => {
    const lines = ["Tutoría", opening, closing, "Other academic text."];
    const bytes = buildSyntheticPdf({
      pages: [["Contents", ...lines, "Responsible lecturer", personal]],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.contents).toBe(lines.join("\n"));
    expect(JSON.stringify(result)).not.toContain("Fictiluna");
    expect(result.qualityReport.reasons).not.toContain(
      "ambiguous_name_boundary",
    );
  });

  it.each([
    { kind: "same words in free text", first: tableText.split("\n").slice(1) },
    {
      kind: "role in the wrong column",
      first: table.with(2, cell("tutoría", 30, 704)),
    },
    {
      kind: "personal next cell",
      first: table.with(3, cell(personal, 240, 680)),
    },
    { kind: "missing final cell", first: table.slice(0, -1) },
    {
      kind: "page break within the table",
      first: sessions,
      rest: [[...exercises, ...workshops]],
    },
    {
      kind: "a different section",
      first: [cell("III.-Competencias", 30, 736), ...table],
    },
    {
      kind: "a withheld lead",
      first: [cell("Tutor:", 30, 736), ...table],
    },
  ])("does not restore the role with $kind", async ({ first, rest = [] }) => {
    const guide = await read(first, ...rest, nextSection);
    expect(JSON.stringify(guide)).not.toContain("tutoría");
    expect(guide.normalized).toContain(evaluation);
    expectAmbiguous(guide);
  });

  it("keeps an ordinary tutor value private and resumes at a genuine section", async () => {
    const guide = await read(["Tutor:"], [personal, ...nextSection]);
    expectContents(guide, [activity]);
    expect(guide.normalized).toContain(evaluation);
  });

  it("does not join identical sentences across a removed tutoring contact", async () => {
    const guide = await read(["Tutoría", "Fictiluna", activity]);
    expectContents(guide, [activity, activity]);
    expectAmbiguous(guide);
  });

  it.each([
    ["Fictiluna"],
    ["Fictiluna Fictivento."],
    ["Intervención: Fictiluna", "Dra. Fictivento"],
    ["buzonficticio@example.test", personal],
    ["II.-Talleres", personal],
    ["Semana 8 Trabajo grupal", personal],
  ])(
    "does not extend the table to adjacent free text (%#)",
    async (...tail) => {
      const guide = await read([...table, ...tail, ...nextSection]);
      expectAmbiguous(guide);
      expectContents(guide, [tableText]);
      expect(guide.normalized).not.toContain("Semana 8");
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it.each([[], [heading], ["IV. Contenidos"], ["GUÍA DOCENTE"]])(
    "withholds a personal continuation across a page or a false section break (%#)",
    async (...margin) => {
      const guide = await read(table, [
        ...margin,
        "Dr. Fictiluna",
        ...nextSection,
      ]);
      expectAmbiguous(guide);
      expectContents(guide, [tableText]);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it("preserves a complete exercise after the table without a privacy warning", async () => {
    const guide = await read([...table, activity]);
    expectContents(guide, [`${tableText}\n${activity}`]);
    expect(guide.extraction.qualityReport.needsReview).toBe(false);
    expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
      false,
    );
  });

  it.each([false, true])(
    "separates citations at a private line and locates repeated text (page break %s)",
    async (split) => {
      const tail = [personal, "Fictivento.", activity, "fictiluna"];
      const guide = split
        ? await read(table, tail)
        : await read([...table, ...tail]);
      expectAmbiguous(guide);
      if (split) expectContents(guide, [tableText], [activity]);
      else expectContents(guide, [tableText, activity]);
    },
  );

  it.each([
    [[opening, `${closing} Fictiluna`]],
    [[opening, `${closing} buzonficticio@example.test`]],
    [[opening], [closing, personal]],
    [[opening], [heading, personal]],
    [["Otro", personal]],
    [[opening, "Con apoyo adicional.", "Método: Fictiluna"]],
  ])(
    "does not complete a doubtful description after sanitizing or turning a page (%#)",
    async (first, ...rest) => {
      const guide = await read(["Tutorías", ...first], ...rest, nextSection);
      expect(JSON.stringify(guide)).not.toContain(opening);
      expect(guide.normalized).toContain(evaluation);
      expectAmbiguous(guide);
    },
  );

  it.each([
    "Tutoría: Fictiluna",
    "Tutorías:",
    "Profesora responsable: Fictiluna",
  ])(
    "keeps a wrapped name private after an explicit label (%#)",
    async (label) => {
      const guide = await read([label, "Fictivento", personal, ...nextSection]);
      expectAmbiguous(guide);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it("flags equal projections when the withheld line is the only academic change", async () => {
    const guide = (count: string) =>
      read(["Tutoría", `Apoyo para ${count} proyectos.`, ...nextSection]);
    const first = await guide("tres");
    const second = await guide("seis");
    expect(first.fingerprints.fileSha256).not.toBe(
      second.fingerprints.fileSha256,
    );
    expect(first.fingerprints.normalizedTextSha256).toBe(
      second.fingerprints.normalizedTextSha256,
    );
    for (const result of [first, second]) {
      expectContents(result, [activity]);
      expect(result.normalized).toContain(evaluation);
      expectAmbiguous(result);
    }
  });

  it.each([false, true])(
    "marks hidden changes as partial and distinguishes visible changes (page break %s)",
    async (split) => {
      async function variant(hidden: string, visible: string) {
        const first = ["Tutorías", opening];
        const method = `Método: Se compararán ${visible} diseños geométricos.`;
        const tail = [`Con apoyo para ${hidden} proyectos.`, personal, method];
        const guide = split
          ? await read(first, tail)
          : await read([...first, ...tail]);
        expectAmbiguous(guide);
        if (split) expectContents(guide, [activity], [method]);
        else expectContents(guide, [activity, method]);
        return guide.fingerprints;
      }

      const original = await variant("tres", "dos");
      const hidden = await variant("seis", "dos");
      const visible = await variant("tres", "cinco");
      expect(hidden.fileSha256).not.toBe(original.fileSha256);
      expect(hidden.normalizedTextSha256).toBe(original.normalizedTextSha256);
      expect(visible.normalizedTextSha256).not.toBe(
        original.normalizedTextSha256,
      );
    },
  );

  it.each([
    [
      "split Dra at y=736",
      [cell("Dra", 30, 736), cell(".", 65, 736), cell("Fictiluna", 110, 736)],
    ],
    [
      "split Dra at y=720",
      [cell("Dra", 30, 720), cell(".", 50, 720), cell("Fictiluna", 70, 720)],
    ],
    [
      "split Dra at y=712 after left label",
      [cell("Dra", 240, 712), cell(".", 260, 712), cell("Fictiluna", 280, 712)],
    ],
    [
      "split letter prefix at y=736",
      [
        cell("D", 30, 736),
        cell("r", 42, 736),
        cell("a", 52, 736),
        cell(".", 65, 736),
        cell("Fictiluna", 110, 736),
      ],
    ],
    ["Profª. single item at y=736", [cell("Profª. Fictiluna", 30, 736)]],
    ["Dª. single item at y=736", [cell("Dª. Fictiluna", 30, 736)]],
    [
      "split Profª. at y=736",
      [
        cell("Prof", 30, 736),
        cell("ª", 55, 736),
        cell(".", 65, 736),
        cell("Fictiluna", 110, 736),
      ],
    ],
    [
      "split Dª. at y=736",
      [
        cell("D", 30, 736),
        cell("ª", 45, 736),
        cell(".", 55, 736),
        cell("Fictiluna", 110, 736),
      ],
    ],
  ] as const)(
    "detects split and ordinal honorifics without marking the guide complete (%s)",
    async (_label, prefixCells) => {
      const guide = await read([...table, ...prefixCells, ...nextSection]);
      expectAmbiguous(guide);
      expect(guide.normalized).not.toContain("tutoría");
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it.each([
    [
      "compound surname on next line",
      [
        cell("Dra", 30, 736),
        cell(".", 65, 736),
        cell("Fictiluna", 110, 736),
        cell("Fictiluna Fictivento.", 30, 720),
        ...nextSection,
      ],
      [],
    ],
    [
      "initial with period on next line",
      [
        cell("Profª.", 30, 736),
        cell("Fictiluna", 110, 736),
        cell("F. Fictivento", 30, 720),
        ...nextSection,
      ],
      [],
    ],
    [
      "single-item ordinal prefix across page break",
      [cell("Dª. Fictiluna", 30, 736)],
      [["Fictivento.", ...nextSection]],
    ],
    [
      "split prefix across page break",
      [cell("Dra", 30, 736), cell(".", 65, 736), cell("Fictiluna", 110, 736)],
      [["F. Fictivento", "Fictivento.", ...nextSection]],
    ],
  ] as const)(
    "keeps continuation boundaries after split or ordinal honorifics (%s)",
    async (_label, first, rest) => {
      const guide = await read([...first], ...rest.map((page) => [...page]));
      expectAmbiguous(guide);
      expectContents(guide, [activity]);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it.each([
    [
      "right-column Tutoría: Fictiluna",
      [
        cell("Sesiones individuales", 30, 720),
        cell("Tutoría: Fictiluna", 240, 720),
        cell("Fictivento.", 240, 704),
        ...nextSection,
      ],
    ],
    [
      "right-column Profesora responsable: Fictiluna",
      [
        cell("Sesiones individuales", 30, 720),
        cell("Profesora responsable: Fictiluna", 240, 720),
        cell("Fictivento.", 240, 704),
        ...nextSection,
      ],
    ],
    [
      "right-column Tutora: Fictiluna",
      [
        cell("Sesiones individuales", 30, 720),
        cell("Tutora: Fictiluna", 240, 720),
        cell("Fictivento.", 240, 704),
        ...nextSection,
      ],
    ],
    [
      "right-column split Tutoría: Fictiluna",
      [
        cell("Sesiones individuales", 30, 720),
        cell("Tu", 240, 720),
        cell("toría: Fictiluna", 262, 720),
        cell("Fictivento", 240, 704),
        cell("Fictiluna.", 240, 688),
        ...nextSection,
      ],
    ],
    [
      "right-column bare Tutor:",
      [
        cell("Sesiones individuales", 30, 720),
        cell("Tutor:", 240, 720),
        cell("Fictiluna", 240, 704),
        cell("Fictivento.", 240, 688),
        ...nextSection,
      ],
    ],
    [
      "single-column Tutora: Fictiluna",
      ["Tutora: Fictiluna", "Fictivento.", ...nextSection],
    ],
    [
      "single-column Tutor: Fictiluna",
      ["Tutor: Fictiluna", "Fictivento.", ...nextSection],
    ],
    [
      "single-column Tutor/a: Fictiluna",
      ["Tutor/a: Fictiluna", "Fictivento.", ...nextSection],
    ],
    [
      "single-item line with preceding text before Tutoría: Fictiluna",
      [
        "Sesiones individuales Tutoría: Fictiluna",
        "Fictivento.",
        ...nextSection,
      ],
    ],
    [
      "single-column Tutora: without trailing line stays partial",
      ["Tutora: Fictiluna", ...nextSection],
    ],
  ] as const)(
    "guards personal continuations from role labels in cells or single column (%s)",
    async (_label, body) => {
      const guide = await read([...body]);
      expectAmbiguous(guide);
      expectContents(guide, [activity]);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it.each([
    ["hyphen", ["-Tutor: Fictiluna"]],
    ["parentheses", ["(Tutor: Fictiluna)"]],
    ["bullet", ["•Tutoría: Fictiluna"]],
    ["dash", ["Módulo 1—Tutora: Fictiluna"]],
    ["brackets", ["[Tutor/a: Fictiluna]"]],
    ["bare label", ["-Tutor:", "Fictiluna"]],
    ["hyphenated label", ["-Tu-", "tor: Fictiluna"]],
    [
      "role spanning text items",
      [
        cell("Módulo 1-Tu", 30, 720),
        cell("tor: Fictiluna", 140, 720),
        cell("Fictimonte", 30, 704),
      ],
    ],
    [
      "embedded label in the second cell",
      [
        cell("Sesiones prácticas", 30, 720),
        cell("Módulo 1-Tutor: Fictiluna", 240, 720),
      ],
    ],
  ] as const)(
    "guards a continuation after a role touching punctuation (%s)",
    async (_label, body) => {
      const guide = await read([...body, "Fictivento.", ...nextSection]);
      expectAmbiguous(guide);
      expectContents(guide, [activity]);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it.each([[], [heading]])(
    "keeps a punctuated role private across a page break (%#)",
    async (...headers) => {
      const variant = (tail: string) =>
        read(["•Tutor:"], [...headers, "Fictiluna", tail, ...nextSection]);
      const a = await variant("Fictivento.");
      const b = await variant("Fictimonte.");
      expect(a.fingerprints.fileSha256).not.toBe(b.fingerprints.fileSha256);
      expect(a.fingerprints.normalizedTextSha256).toBe(
        b.fingerprints.normalizedTextSha256,
      );
      for (const guide of [a, b]) {
        expectAmbiguous(guide);
        expectContents(guide, [activity]);
        expect(guide.normalized).toContain(evaluation);
      }
    },
  );

  it("handles lines with many individual text items without truncation or false positives", async () => {
    const words = Array.from({ length: 120 }, (_, i) =>
      cell(`tema${i}`, 30 + i * 4, 736),
    );
    const clean = await read(words, nextSection);
    expect(clean.extraction.fields.contents).toContain("tema0");
    expect(clean.extraction.qualityReport.needsReview).toBe(false);
    expect(isPartialNormalizer(clean.fingerprints.normalizerVersion)).toBe(
      false,
    );

    const trailing = [
      ...words,
      cell("Dra", 520, 736),
      cell(".", 542, 736),
      cell("Fictiluna", 554, 736),
      cell("Fictivento.", 30, 720),
    ];
    const guarded = await read(trailing, nextSection);
    expectAmbiguous(guarded);
    expectContents(guarded, [activity]);
    expect(guarded.normalized).toContain(evaluation);
  });

  it("applies the tutoring guard under an equivalent IV.-CONTENIDOS . heading", async () => {
    const input = {
      bytes: buildSyntheticPdf({
        pages: [
          [
            "Asignatura: Proyecto sintético",
            "Código: 990001",
            "Créditos: 6 ECTS",
            "IV.-CONTENIDOS .",
            activity,
            "Tutoría",
            "Fictiluna",
            "Fictivento.",
            ...nextSection,
          ],
        ],
      }),
      url: "https://example.invalid/guide",
      contentType: "application/pdf",
    };
    const extraction = await extractDocument(input, urjcExtractionProfile);
    const normalized = await urjcPdfNormalizer.normalize(input);
    const fingerprints = await computeFingerprints(input, urjcPdfNormalizer);
    expect.assert(normalized);
    expect(JSON.stringify({ extraction, normalized })).not.toMatch(
      /fictiluna|fictivento/iu,
    );
    expect(extraction.fields.contents).toBe(activity);
    expect(normalized).toContain(evaluation);
    expect({
      ...extraction.qualityReport,
      partial: isPartialNormalizer(fingerprints.normalizerVersion),
    }).toMatchObject({
      reasons: expect.arrayContaining(["ambiguous_name_boundary"]),
      needsReview: true,
      partial: true,
    });
  });

  it("preserves a valid exercise after an equivalent reprinted heading while hiding a trailing name", async () => {
    const exercise = "Se resolverán dos problemas.";
    const guide = await read(table, [
      "IV.-CONTENIDOS .",
      exercise,
      "Fictivento.",
      ...nextSection,
    ]);
    expectAmbiguous(guide);
    expect(guide.extraction.fields.contents).toBe(
      `${tableText}\n\n${exercise}`,
    );
    expect(
      guide.extraction.fragments.filter(({ field }) => field === "contents"),
    ).toMatchObject([
      {
        text: tableText,
        locator: { page: 1, section: heading, startOffset: 0 },
      },
      {
        text: exercise,
        locator: {
          page: 2,
          section: "IV.-CONTENIDOS .",
          startOffset: 0,
          endOffset: exercise.length,
        },
      },
    ]);
    expect(guide.normalized).toContain(exercise);
    expect(guide.normalized).toContain(evaluation);
  });

  it("keeps a clean exercise after an equivalent reprinted heading without marking it partial", async () => {
    const exercise = "Se resolverán dos problemas.";
    const guide = await read(table, [
      "IV.-CONTENIDOS .",
      exercise,
      ...nextSection,
    ]);
    expect(guide.extraction.fields.contents).toBe(
      `${tableText}\n\n${exercise}`,
    );
    expect(guide.extraction.qualityReport.needsReview).toBe(false);
    expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
      false,
    );
    expect(guide.normalized).toContain(exercise);
    expect(guide.normalized).toContain(evaluation);
  });

  it.each([
    ["V.-Student workload", "Hours."],
    ["V.-Tiempo de trabajo del estudiante", "Horas."],
    ["V. Evaluación", evaluation],
    ["VI. Metodología", "Se aplicarán seminarios prácticos."],
  ])(
    "closes the tutoring guard at unambiguous subsequent section %s",
    async (sectionHeading, bodyLine) => {
      const guide = await read(table, [sectionHeading, bodyLine]);
      expectContents(guide, [tableText]);
      expect(guide.normalized).toContain(sectionHeading);
      expect(guide.normalized).toContain(bodyLine);
      expect(guide.extraction.qualityReport.needsReview).toBe(false);
      expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
        false,
      );
    },
  );

  it.each([
    [
      "single cell standalone before table",
      [cell("Módulo práctico - Dra. Fictiluna", 30, 736)],
    ],
    [
      "multi-cell beside preceding activity",
      [cell("Módulo práctico - Dra. Fictiluna", 240, 752)],
    ],
    [
      "multi-cell beside table label",
      [cell("Módulo práctico - Dra. Fictiluna", 240, 712)],
    ],
    [
      "multi-cell split embedded honorific",
      [
        cell("Módulo práctico - Dra", 240, 712),
        cell(".", 370, 712),
        cell("Fictiluna", 385, 712),
      ],
    ],
    [
      "single cell embedded ordinal honorific",
      [cell("Módulo práctico - Profª. Fictiluna", 30, 736)],
    ],
    [
      "single cell embedded D. with capitalized name",
      [cell("Módulo práctico - D. Fictiluna", 30, 736)],
    ],
  ] as const)(
    "redacts an honorific embedded after academic text (%s)",
    async (_label, injected) => {
      const guide = await read([...table, ...injected, ...nextSection]);
      expectAmbiguous(guide);
      expect(guide.normalized).not.toContain("tutoría");
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it.each([
    "Topografía aplicada.",
    "Doctrina y jurisprudencia.",
    "Dragado de cauces.",
    "Profundidad de campo.",
    "Proyectos I+D. Modelos 3D.",
  ])(
    "keeps legitimate academic phrases with similar prefixes (%s)",
    async (phrase) => {
      const guide = await read([
        cell(phrase, 30, 736),
        ...table,
        ...nextSection,
      ]);
      expect(guide.extraction.fields.contents).toContain(phrase);
      expect(guide.extraction.qualityReport.needsReview).toBe(false);
      expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
        false,
      );
    },
  );

  it.each([
    ["c. Diseño", "d. Análisis de datos", "e. Validación"],
    ["C. Medición", "D. Clasificación de muestras", "E. Interpretación"],
  ])(
    "quotes the whole sequence including %s and the next topic",
    async (...items) => {
      const body = [...items, "Tema 2. Álgebra lineal."];
      const guide = await read([...body, ...nextSection]);
      expectContents(guide, [[activity, ...body].join("\n")]);
      expect(guide.extraction.qualityReport.needsReview).toBe(false);
      expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
        false,
      );
    },
  );

  describe.each(["single", "split"])(
    "corroborated lists with %s rows",
    (layout) => {
      function item(body: string) {
        return layout === "split"
          ? [cell("d.", 30, 700), cell(body, 50, 700)]
          : [cell(`d. ${body}`, 30, 700)];
      }

      it.each([
        "Diseñar sistemas distribuidos.",
        "Analizar señales digitales.",
      ])(
        "preserves the complete learning outcomes and their citation for %s",
        async (body) => {
          const section = "III.-Resultados de aprendizaje";
          const previous = "c. Analizar requisitos.";
          const next = "e. Evaluar modelos.";
          const guide = await read([
            cell(section, 30, 736),
            cell(previous, 30, 720),
            ...item(body),
            cell(next, 30, 680),
            ...nextSection,
          ]);
          const text = `${previous}\nd. ${body}\n${next}`;
          expect(guide.extraction.fields.learningOutcomes).toBe(text);
          expect(
            guide.extraction.fragments.filter(
              (f) => f.field === "learningOutcomes",
            ),
          ).toMatchObject([
            {
              text,
              locator: {
                page: 1,
                section,
                startOffset: 0,
                endOffset: text.length,
              },
            },
          ]);
          expect(guide.normalized).toContain(text);
          expect(guide.extraction.qualityReport.needsReview).toBe(false);
          expect(
            isPartialNormalizer(guide.fingerprints.normalizerVersion),
          ).toBe(false);
        },
      );

      it.each([
        "Diseño de algoritmos",
        "Estudio de modelos",
        "Ensayo de materiales",
      ])("preserves the whole syllabus after %s", async (body) => {
        const guide = await read([
          cell("c. Diseño", 30, 720),
          ...item(body),
          cell("e. Validación", 30, 680),
          cell("Tema 2. Álgebra lineal.", 30, 660),
          ...nextSection,
        ]);
        expectContents(guide, [
          `${activity}\nc. Diseño\nd. ${body}\ne. Validación\nTema 2. Álgebra lineal.`,
        ]);
        expect(guide.extraction.qualityReport.needsReview).toBe(false);
        expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
          false,
        );
      });

      it.each([
        "Diseño de Fictivento",
        "Diseñar sistemas Fictiluna.",
        "Fictiluna de modelos",
        "Diseño de algoritmos Fictiluna",
      ])(
        "does not release an ambiguous name between list items (%s)",
        async (body) => {
          const guide = await read([
            cell("c. Diseño", 30, 720),
            ...item(body),
            cell("e. Validación", 30, 680),
            cell("Fictimonte.", 30, 660),
            ...nextSection,
          ]);
          expectAmbiguous(guide);
          expectContents(guide, [`${activity}\nc. Diseño`]);
        },
      );
    },
  );

  it.each([
    ["D. Diseño de algoritmos", "e. Validación"],
    ["D. Diseñar sistemas distribuidos.", "F. Validación"],
  ])(
    "requires consecutive markers of matching case around %s",
    async (row, next) => {
      const guide = await read([
        "C. Diseño",
        row,
        next,
        "Fictimonte.",
        ...nextSection,
      ]);
      expectAmbiguous(guide);
      expectContents(guide, [`${activity}\nC. Diseño`]);
    },
  );

  it.each(["Resolver problemas complejos.", "Diseñar pruebas automatizadas."])(
    "keeps the split objective %s and its successor in III",
    async (objective) => {
      const section = "III.-Resultados de aprendizaje";
      const next = "e. Interpretar resultados.";
      const guide = await read([
        cell(section, 30, 736),
        cell("d.", 30, 700),
        cell(objective, 50, 700),
        cell(next, 30, 680),
        ...nextSection,
      ]);
      const text = `d. ${objective}\n${next}`;
      expect(guide.extraction.fields.learningOutcomes).toBe(text);
      expect(
        guide.extraction.fragments.filter(
          (f) => f.field === "learningOutcomes",
        ),
      ).toMatchObject([
        {
          text,
          locator: { page: 1, section, startOffset: 0, endOffset: text.length },
        },
      ]);
      expect(guide.normalized).toContain(text);
      expect(guide.extraction.qualityReport.needsReview).toBe(false);
      expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
        false,
      );
    },
  );

  it.each(["Modelos 3D.", "Diseños 2D."])(
    "keeps dimensional notation after a split research abbreviation (%s)",
    async (description) => {
      const next = "Tema 2. Álgebra lineal.";
      const guide = await read([
        cell("Proyectos I+", 30, 700),
        cell(`D. ${description}`, 95, 700),
        cell(next, 30, 680),
        ...nextSection,
      ]);
      expectContents(guide, [
        `${activity}\nProyectos I+ D. ${description}\n${next}`,
      ]);
      expect(guide.extraction.qualityReport.needsReview).toBe(false);
      expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
        false,
      );
    },
  );

  it.each(["abcde", "ABCDE"])(
    "keeps consecutive lettered topics complete (%s)",
    async (letters) => {
      const topics = [
        "Introducción",
        "Requisitos",
        "Diseño",
        "Pruebas y mantenimiento",
        "Gestión de la configuración",
      ].map((text, i) => `${letters[i]}. ${text}`);
      const guide = await read([...topics, ...nextSection]);
      expectContents(guide, [[activity, ...topics].join("\n")]);
      expect(guide.extraction.qualityReport.needsReview).toBe(false);
      expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
        false,
      );
    },
  );

  describe.each([
    "I.-Identificación de la asignatura",
    "III.-Resultados de aprendizaje",
    heading,
  ])("split academic rows in %s", (section) => {
    it.each([
      ["d.", "Aplicar principios.", 50],
      ["d.", "Diseñar modelos.", 50],
      ["D.", "Comparar resultados experimentales.", 50],
      ["Proyectos I+", "D.", 95],
      ["Proyectos I+", "D.", 101],
    ] as const)("keeps %s %s at x=%i", async (left, right, x) => {
      const guide = await read([
        ...(section === heading ? [] : [cell(section, 30, 736)]),
        cell(left, 30, 700),
        cell(right, x, 700),
        ...nextSection,
      ]);
      const row = `${left} ${right}`;
      expect(guide.normalized).toContain(row);
      expect(guide.extraction.document.pages[0]?.lines).toContain(row);
      if (section === heading) expectContents(guide, [`${activity}\n${row}`]);
      if (section.startsWith("III")) {
        expect(guide.extraction.fields.learningOutcomes).toBe(row);
        expect(guide.extraction.fragments).toContainEqual(
          expect.objectContaining({ field: "learningOutcomes", text: row }),
        );
      }
      expect(guide.extraction.qualityReport.needsReview).toBe(false);
      expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
        false,
      );
    });
  });

  it.each([
    [cell("D. Fictiluna Fictivento.", 30, 700)],
    [cell("D. Fictiluna y Fictivento", 30, 700)],
    [cell("D. Fictilus de fictivento", 30, 700)],
    [cell("D. Fictimar fictiventos.", 30, 700)],
    [cell("D. Fictiluna de fictiventos", 30, 700)],
    [cell("D. Fictidad de fictiventos", 30, 700)],
    [cell("D. Fictisis de fictiventos", 30, 700)],
    [cell("D. Análisis de Fictivento", 30, 700)],
    [cell("D. Análisis de datos Fictiluna", 30, 700)],
    [cell("D.", 30, 700), cell("Diseño de algoritmos", 240, 700)],
    [cell("D.", 30, 700), cell("Diseñar sistemas distribuidos.", 240, 700)],
    [cell("d.", 30, 700), cell("Resolver problemas Fictiluna.", 50, 700)],
    [
      cell("d.", 30, 700),
      cell("Resolver problemas complejos. Fictiluna", 50, 700),
    ],
    [cell("Proyectos I+", 30, 700), cell("D. Fictiluna 3D.", 95, 700)],
    [cell("Proyectos I+", 30, 700), cell("D. Modelos 3D. Fictiluna", 95, 700)],
    [cell("Proyectos I+", 30, 700), cell("D. Modelos 3D.", 240, 700)],
    [cell("Dª. Fictiluna", 30, 700)],
    [cell("D.", 30, 700), cell("Fictiluna", 50, 700)],
    [cell("d.", 30, 700), cell("Fictiluna Fictivento.", 50, 700)],
    [cell("d.", 30, 700), cell("Aplicar Fictiluna.", 50, 700)],
    [cell("d.", 30, 700), cell("Aplicar principios.", 240, 700)],
    [cell("Dª.", 30, 700), cell("Aplicar principios.", 55, 700)],
    [cell("Proyectos I+", 30, 700), cell("D. Fictiluna", 95, 700)],
    [cell("Proyectos I+", 30, 700), cell("D.", 240, 700)],
  ])(
    "guards possible honorifics even between list items (%#)",
    async (...row) => {
      const guide = await read([
        cell("C. Diseño", 30, 720),
        ...row,
        cell("E. Gestión", 30, 680),
        cell("Fictimonte.", 30, 660),
        ...nextSection,
      ]);
      expectAmbiguous(guide);
      expectContents(guide, [`${activity}\nC. Diseño`]);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it("does not use a list marker to release a pending personal value", async () => {
    const guide = await read([
      "Tutor:",
      "d. Aplicar principios.",
      "Fictiluna Fictivento.",
      ...nextSection,
    ]);
    expectAmbiguous(guide);
    expectContents(guide, [activity]);
    expect(guide.normalized).toContain(evaluation);
  });

  it("keeps a second coordinated list topic across nearby PDF items", async () => {
    const guide = await read([
      cell("c. Investigaciones", 30, 720),
      cell("d.", 30, 700),
      cell("Modelos de evaluación", 50, 700),
      cell("e. Síntesis", 30, 680),
      ...nextSection,
    ]);
    expectContents(guide, [
      `${activity}\nc. Investigaciones\nd. Modelos de evaluación\ne. Síntesis`,
    ]);
    expect(guide.extraction.qualityReport.needsReview).toBe(false);
    expect(isPartialNormalizer(guide.fingerprints.normalizerVersion)).toBe(
      false,
    );
  });

  it.each(["V. Talleres", "V. Evaluación especial", "V. Fictiluna"])(
    "does not close the tutoring guard at a false dot-space heading (%s)",
    async (falseHeading) => {
      const guide = await read(
        [...table, falseHeading],
        ["F. Fictivento", ...nextSection],
      );
      expectAmbiguous(guide);
      expectContents(guide, [tableText]);
      expect(guide.normalized).not.toContain(falseHeading);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it("closes the tutoring guard at V. Evaluación after a withheld personal line", async () => {
    const guide = await read([
      ...table,
      "Fictivento",
      "V. Evaluación",
      evaluation,
    ]);
    expectAmbiguous(guide);
    expectContents(guide, [tableText]);
    expect(guide.normalized).toContain("V. Evaluación");
    expect(guide.normalized).toContain(evaluation);
  });

  it.each(["Profesor:", "Docente:"])(
    "marks hidden dubious academic text after %s in section IV as partial",
    async (label) => {
      const first = await read([
        label,
        "Topografía de tres zonas.",
        ...nextSection,
      ]);
      const second = await read([
        label,
        "Topografía de seis zonas.",
        ...nextSection,
      ]);
      expect(first.fingerprints.fileSha256).not.toBe(
        second.fingerprints.fileSha256,
      );
      expect(first.fingerprints.normalizedTextSha256).toBe(
        second.fingerprints.normalizedTextSha256,
      );
      for (const guide of [first, second]) {
        expectAmbiguous(guide);
        expectContents(guide, [activity]);
        expect(guide.normalized).not.toContain("Topografía");
        expect(guide.normalized).toContain(evaluation);
      }
    },
  );

  it.each([
    {
      name: "single bare word before section end",
      pages: (term: string) => [["Tutor:", term, ...nextSection]],
      first: "Topografía",
      second: "Cartografía",
      expectedContents: [[activity]],
    },
    {
      name: "single bare word before another topic",
      pages: (term: string) => [
        ["Tutor:", term, "Tema siguiente.", ...nextSection],
      ],
      first: "Topografía",
      second: "Cartografía",
      expectedContents: [[activity, "Tema siguiente."]],
    },
    {
      name: "single bare word across a page break before another topic",
      pages: (term: string) => [["Tutor:"], [term, "Tema siguiente."]],
      first: "Topografía",
      second: "Cartografía",
      expectedContents: [[activity], ["Tema siguiente."]],
    },
    {
      name: "multi-word text reaching section end",
      pages: (term: string) => [["Tutor:", term, ...nextSection]],
      first: "Topografía de tres zonas.",
      second: "Topografía de seis zonas.",
      expectedContents: [[activity]],
    },
    {
      name: "multi-word text across a page break reaching section end",
      pages: (term: string) => [["Tutor:"], [term, ...nextSection]],
      first: "Topografía de tres zonas.",
      second: "Topografía de seis zonas.",
      expectedContents: [[activity]],
    },
    {
      name: "multi-word text reaching end of document",
      pages: (term: string) => [["Tutor:", term]],
      first: "Topografía de tres zonas.",
      second: "Topografía de seis zonas.",
      expectedContents: [[activity]],
    },
  ])(
    "marks hidden uncorroborated text after Tutor: as partial ($name)",
    async ({ pages, first, second, expectedContents }) => {
      const aPages = pages(first);
      const bPages = pages(second);
      const a = await read(aPages[0] ?? [], ...aPages.slice(1));
      const b = await read(bPages[0] ?? [], ...bPages.slice(1));
      expect(a.fingerprints.fileSha256).not.toBe(b.fingerprints.fileSha256);
      expect(a.fingerprints.normalizedTextSha256).toBe(
        b.fingerprints.normalizedTextSha256,
      );
      for (const guide of [a, b]) {
        expectAmbiguous(guide);
        expectContents(guide, ...expectedContents);
        expect(guide.normalized).not.toContain("Topografía");
        expect(guide.normalized).not.toContain("Cartografía");
      }
    },
  );

  it.each([
    {
      name: "single-word first line plus punctuated second line on same page",
      pages: [["Tutor:", "Fictiluna", "Fictivento.", ...nextSection]],
      expectedContents: [[activity]],
    },
    {
      name: "compound first line plus punctuated second line on same page",
      pages: [
        ["Tutor:", "Fictiluna Fictivento", "Fictimonte.", ...nextSection],
      ],
      expectedContents: [[activity]],
    },
    {
      name: "compound first line plus two-word punctuated second line",
      pages: [
        [
          "Tutor:",
          "Fictiluna Fictivento",
          "Fictimonte Fictivalle.",
          ...nextSection,
        ],
      ],
      expectedContents: [[activity]],
    },
    {
      name: "compound first line plus particle second line",
      pages: [
        ["Tutor:", "Fictiluna Fictivento", "de la Fictimonte.", ...nextSection],
      ],
      expectedContents: [[activity]],
    },
    {
      name: "compound first line plus initialled second line",
      pages: [
        ["Tutor:", "Fictiluna Fictivento", "F. Fictimonte.", ...nextSection],
      ],
      expectedContents: [[activity]],
    },
    {
      name: "two-line value after page break following bare Tutor:",
      pages: [
        ["Tutor:"],
        ["Fictiluna Fictivento", "Fictimonte.", ...nextSection],
      ],
      expectedContents: [[activity]],
    },
    {
      name: "page break between first and second line of compound value",
      pages: [
        ["Tutor:", "Fictiluna Fictivento"],
        ["Fictimonte.", ...nextSection],
      ],
      expectedContents: [[activity]],
    },
    {
      name: "reprinted section heading between first and second line",
      pages: [
        ["Tutor:", "Fictiluna Fictivento"],
        ["IV.-CONTENIDOS .", "Fictimonte.", ...nextSection],
      ],
      expectedContents: [[activity]],
    },
    {
      name: "explicit Nombre: line followed by second personal line before topic",
      pages: [
        [
          "Tutor:",
          "Nombre: Fictiluna Fictivento",
          "Fictimonte.",
          "Tema siguiente.",
          ...nextSection,
        ],
      ],
      expectedContents: [[activity, "Tema siguiente."]],
    },
    {
      name: "explicit Nombre: line split from second personal line across page break",
      pages: [
        ["Tutor:", "Nombre: Fictiluna Fictivento"],
        ["Fictimonte.", "Tema siguiente.", ...nextSection],
      ],
      expectedContents: [[activity], ["Tema siguiente."]],
    },
    {
      name: "two-line value followed by explicit topic heading on same page",
      pages: [
        [
          "Tutor:",
          "Fictiluna Fictivento",
          "Fictimonte.",
          "Tema siguiente.",
          ...nextSection,
        ],
      ],
      expectedContents: [[activity, "Tema siguiente."]],
    },
    {
      name: "two-line value across page break followed by explicit topic heading",
      pages: [
        ["Tutor:", "Fictiluna Fictivento"],
        ["Fictimonte.", "Tema siguiente.", ...nextSection],
      ],
      expectedContents: [[activity], ["Tema siguiente."]],
    },
    {
      name: "two-line value followed by numbered academic topic on same page",
      pages: [
        [
          "Tutor:",
          "Fictiluna Fictivento",
          "Fictimonte.",
          "Tema 2. Mediciones.",
          ...nextSection,
        ],
      ],
      expectedContents: [[activity, "Tema 2. Mediciones."]],
    },
    {
      name: "two-line value followed by independent exercise on same page",
      pages: [
        [
          "Tutor:",
          "Fictiluna Fictivento",
          "Fictimonte.",
          "Se resolverán dos problemas.",
          ...nextSection,
        ],
      ],
      expectedContents: [[activity, "Se resolverán dos problemas."]],
    },
    {
      name: "two-line value across page break followed by independent exercise",
      pages: [
        ["Tutor:", "Fictiluna Fictivento"],
        ["Fictimonte.", "Se resolverán dos problemas.", ...nextSection],
      ],
      expectedContents: [[activity], ["Se resolverán dos problemas."]],
    },
  ])(
    "withholds two-line fictitious values after single-column Tutor: ($name)",
    async ({ pages, expectedContents }) => {
      const guide = await read(pages[0] ?? [], ...pages.slice(1));
      expectAmbiguous(guide);
      expectContents(guide, ...expectedContents);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it.each([
    "Tema.",
    "Tema Fictimonte.",
    "Unidad 4: Fictimonte.",
    "Fictimonte siguiente.",
    "Semana 8. Ejercicios.",
  ])(
    "does not treat %s as an independent topic boundary after bare Tutor:",
    async (line) => {
      const guide = await read([
        "Tutor:",
        "Fictiluna Fictivento",
        line,
        ...nextSection,
      ]);
      expectAmbiguous(guide);
      expectContents(guide, [activity]);
      expect(guide.normalized).not.toContain(line);
      expect(guide.normalized).toContain(evaluation);
    },
  );

  it.each([
    {
      name: "complete Nombre: reaching section end without following topic",
      pages: [["Tutor:", "Nombre: Fictiluna Fictivento", ...nextSection]],
      expectedContents: [[activity]],
    },
    {
      name: "complete Nombre: reaching document end without following topic",
      pages: [["Tutor:", "Nombre: Fictiluna Fictivento"]],
      expectedContents: [[activity]],
    },
    {
      name: "single-word Nombre: before explicit topic",
      pages: [
        ["Tutor:", "Nombre: Fictiluna", "Tema siguiente.", ...nextSection],
      ],
      expectedContents: [[activity, "Tema siguiente."]],
    },
    {
      name: "sentence-like Nombre: before explicit topic",
      pages: [
        [
          "Tutor:",
          "Nombre: Topografía de tres zonas.",
          "Tema siguiente.",
          ...nextSection,
        ],
      ],
      expectedContents: [[activity, "Tema siguiente."]],
    },
  ])(
    "marks uncorroborated or trailing Nombre: after Tutor: as partial ($name)",
    async ({ pages, expectedContents }) => {
      const guide = await read(pages[0] ?? [], ...pages.slice(1));
      expectAmbiguous(guide);
      expectContents(guide, ...expectedContents);
      expect(guide.normalized).not.toContain("Topografía");
    },
  );

  it.each([
    {
      name: "multi-word prose before explicit topic on same page",
      pages: (term: string) => [
        ["Tutor:", term, "Tema siguiente.", ...nextSection],
      ],
      first: "Topografía de tres zonas.",
      second: "Topografía de seis zonas.",
      expectedContents: [[activity, "Tema siguiente."]],
      forbidden: /Topografía/u,
    },
    {
      name: "multi-word prose across page break before explicit topic",
      pages: (term: string) => [
        ["Tutor:"],
        [term, "Tema siguiente.", ...nextSection],
      ],
      first: "Topografía de tres zonas.",
      second: "Topografía de seis zonas.",
      expectedContents: [[activity], ["Tema siguiente."]],
      forbidden: /Topografía/u,
    },
    {
      name: "uppercase academic phrase before explicit topic on same page",
      pages: (term: string) => [
        ["Tutor:", term, "Tema siguiente.", ...nextSection],
      ],
      first: "TOPOGRAFIA DE CAMPO",
      second: "CARTOGRAFIA DE CAMPO",
      expectedContents: [[activity, "Tema siguiente."]],
      forbidden: /TOPOGRAFIA|CARTOGRAFIA/u,
    },
    {
      name: "uppercase academic phrase across page break before explicit topic",
      pages: (term: string) => [
        ["Tutor:"],
        [term, "Tema siguiente.", ...nextSection],
      ],
      first: "TOPOGRAFIA DE CAMPO",
      second: "CARTOGRAFIA DE CAMPO",
      expectedContents: [[activity], ["Tema siguiente."]],
      forbidden: /TOPOGRAFIA|CARTOGRAFIA/u,
    },
    {
      name: "second synthetic uppercase passage across page break before explicit topic",
      pages: (term: string) => [
        ["Tutor:"],
        [term, "Tema siguiente.", ...nextSection],
      ],
      first: "GEOMETRIA DESCRIPTIVA BASICA",
      second: "ANALISIS NUMERICO APLICADO",
      expectedContents: [[activity], ["Tema siguiente."]],
      forbidden: /GEOMETRIA|ANALISIS/u,
    },
    {
      name: "multi-word prose before independent exercise on same page",
      pages: (term: string) => [
        ["Tutor:", term, "Se resolverán dos problemas.", ...nextSection],
      ],
      first: "Topografía de tres zonas.",
      second: "Topografía de seis zonas.",
      expectedContents: [[activity, "Se resolverán dos problemas."]],
      forbidden: /Topografía/u,
    },
  ])(
    "flags equal sanitized projections as partial when multi-word text after Tutor: changes before a surviving topic ($name)",
    async ({ pages, first, second, expectedContents, forbidden }) => {
      const aPages = pages(first);
      const bPages = pages(second);
      const a = await read(aPages[0] ?? [], ...aPages.slice(1));
      const b = await read(bPages[0] ?? [], ...bPages.slice(1));
      expect(a.fingerprints.fileSha256).not.toBe(b.fingerprints.fileSha256);
      expect(a.fingerprints.normalizedTextSha256).toBe(
        b.fingerprints.normalizedTextSha256,
      );
      for (const guide of [a, b]) {
        expectAmbiguous(guide);
        expectContents(guide, ...expectedContents);
        expect(guide.normalized).not.toMatch(forbidden);
        expect(guide.normalized).toContain(evaluation);
      }
    },
  );
});
