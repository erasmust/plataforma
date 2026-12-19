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
  const input = {
    bytes: buildSyntheticPdf({ pages: [[...introduction, ...first], ...rest] }),
    url: "https://example.invalid/guide",
    contentType: "application/pdf",
  };
  const extraction = await extractDocument(input, urjcExtractionProfile);
  const normalized = await urjcPdfNormalizer.normalize(input);
  const fingerprints = await computeFingerprints(input, urjcPdfNormalizer);
  const privateText = /fictiluna|fictivento|buzonficticio|@example\.test/iu;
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
});
