import { describe, expect, it } from "vitest";
import { extractDocument } from "../extraction/extractor.ts";
import {
  buildSyntheticPdf,
  type SyntheticPdfInput,
} from "../extraction/test-pdf.ts";
import type { ExtractionOutput } from "../extraction/types.ts";
import {
  computeFingerprints,
  RAW_BYTES_NORMALIZER_VERSION,
} from "../normalizer.ts";
import { urjcExtractionProfile, urjcPdfNormalizer } from "./urjc.ts";

// A digit distinguishes this body line from a possible wrapped name after a label.
const title = "Geometría de prueba 2";
const cover = ["GUÍA DOCENTE", title, "GRADO EN TRAZADOS FICTICIOS"];
const header = { text: title, x: 275, y: 806 };
const identification = [
  "I.-Identificación de la asignatura",
  "Código: 98000071",
  "Créditos: 6",
  "Idioma: Español",
  "Semestre: primero",
];
const outcomes = "III.-Resultados de aprendizaje";
const contents = "IV.-Contenidos";
const stop = "V.-Tiempo de trabajo";
const goal = "Comparar superficies.";
const topic = "Áreas de triángulos.";
const continuation = "Trazado de círculos.";

type Page = SyntheticPdfInput["pages"][number];

async function extract(...pages: Page[]) {
  const bytes = buildSyntheticPdf({ pages });
  return extractDocument({ bytes }, urjcExtractionProfile);
}

function quotes(
  result: ExtractionOutput,
  field: "title" | "contents" | "learningOutcomes",
) {
  return result.fragments
    .filter((fragment) => fragment.field === field)
    .map(({ text, locator }) => {
      const { page, section, startOffset, endOffset } = locator;
      const source = result.document.sections.find(
        (part) =>
          part.page === page &&
          part.heading === section &&
          part.text.slice(startOffset, endOffset) === text,
      );
      expect(source).toBeDefined();
      expect(startOffset).toBeGreaterThanOrEqual(0);
      expect(endOffset).toBe(startOffset + text.length);
      return { text, page, section, startOffset };
    });
}

// Populate the other field so any missing-field review is attributable to this one.
const cases = [
  {
    field: "contents",
    heading: contents,
    before: [outcomes, goal],
    lead: topic,
    after: [stop],
  },
  {
    field: "learningOutcomes",
    heading: outcomes,
    before: [],
    lead: goal,
    after: [contents, topic, stop],
  },
] as const;

describe.each(cases)(
  "FU-01 running titles in $field (I1-17)",
  ({ field, heading, before, lead, after }) => {
    const start = [...identification, ...before, heading];

    it("keeps the identical body line and cites its position after the margin", async () => {
      const result = await extract(
        cover,
        [header, ...start, lead],
        [header, title, continuation, ...after],
      );
      expect(result.fields.title).toBe(title);
      expect(quotes(result, "title")).toEqual([
        { text: title, page: 1, section: "GUÍA DOCENTE", startOffset: 0 },
      ]);
      expect(result.qualityReport.needsReview).toBe(false);
      const body = `${title}\n${continuation}`;
      expect.soft(result.fields[field]).toBe(`${lead}\n\n${body}`);
      expect(quotes(result, field)).toEqual([
        { text: lead, page: 2, section: heading, startOffset: 0 },
        {
          text: body,
          page: 3,
          section: heading,
          startOffset: title.length + 1,
        },
      ]);
    });

    it("leaves a margin-only field empty and requests review", async () => {
      const result = await extract(
        cover,
        [header, ...start],
        [header, ...after],
      );
      expect.soft(result.fields[field]).toBeNull();
      expect.soft(quotes(result, field)).toEqual([]);
      expect.soft(result.qualityReport.needsReview).toBe(true);
      expect(
        result.qualityReport.reasons.some((reason) => reason.includes(field)),
      ).toBe(true);
    });

    async function capture(first: typeof header, last: typeof header) {
      const bytes = buildSyntheticPdf({
        pages: [cover, [first, ...start, lead], [last, continuation, ...after]],
      });
      const result = await extractDocument({ bytes }, urjcExtractionProfile);
      const fingerprints = await computeFingerprints(
        {
          bytes,
          contentType: "application/pdf",
          url: "https://example.test/guide.pdf",
        },
        urjcPdfNormalizer,
      );
      expect(fingerprints.normalizerVersion).not.toBe(
        RAW_BYTES_NORMALIZER_VERSION,
      );
      return { ...fingerprints, fields: result.fields };
    }

    it("distinguishes the same characters when only one title moves into the body (AR-13)", async () => {
      const regular = await capture(header, header);
      const displaced = await capture(header, { ...header, x: 48, y: 760 });
      expect(displaced.fileSha256).not.toBe(regular.fileSha256);
      expect(displaced.fields[field]).toBe(
        `${lead}\n\n${title}\n${continuation}`,
      );
      expect.soft(regular.fields[field]).toBe(`${lead}\n\n${continuation}`);
      expect(displaced.normalizedTextSha256).not.toBe(
        regular.normalizedTextSha256,
      );
    });

    it("ignores a uniform margin shift with no academic change (AR-13)", async () => {
      const regular = await capture(header, header);
      const shifted = { ...header, x: header.x + 30 };
      const moved = await capture(shifted, shifted);
      expect(moved.fileSha256).not.toBe(regular.fileSha256);
      expect(moved.fields).toEqual(regular.fields);
      expect(moved.normalizedTextSha256).toBe(regular.normalizedTextSha256);
    });
  },
);

describe("FU-01 repeated margins and literal evidence", () => {
  const start = [...identification, contents, topic];

  it("keeps separate citations on either side of a removed line below the margin", async () => {
    const last = "Ejes de simetría.";
    const result = await extract(
      cover,
      [header, ...start],
      [header, continuation, "Nombre y apellidos: Fictivento", last, stop],
    );
    expect(JSON.stringify(result)).not.toContain("Fictivento");
    expect
      .soft(result.fields.contents)
      .toBe(`${topic}\n\n${continuation}\n${last}`);
    expect(quotes(result, "contents")).toEqual([
      { text: topic, page: 2, section: contents, startOffset: 0 },
      {
        text: continuation,
        page: 3,
        section: contents,
        startOffset: title.length + 1,
      },
      {
        text: last,
        page: 3,
        section: contents,
        startOffset: title.length + continuation.length + 2,
      },
    ]);
  });

  it("uses a wrapped cover title and keeps the text after a repeated heading", async () => {
    const result = await extract(
      [
        "GUÍA DOCENTE",
        "Geometría",
        "de prueba 2",
        "GRADO EN TRAZADOS FICTICIOS",
      ],
      [header, ...start],
      [header, contents, continuation, stop],
    );
    expect(result.fields.title).toBe(title);
    expect(quotes(result, "title")).toEqual([
      {
        text: "Geometría\nde prueba 2",
        page: 1,
        section: "GUÍA DOCENTE",
        startOffset: 0,
      },
    ]);
    expect.soft(result.fields.contents).toBe(`${topic}\n\n${continuation}`);
    expect(quotes(result, "contents")).toEqual([
      { text: topic, page: 2, section: contents, startOffset: 0 },
      { text: continuation, page: 3, section: contents, startOffset: 0 },
    ]);
  });

  it("keeps a body occurrence when the line above it has been removed", async () => {
    const result = await extract(
      cover,
      [header, ...start],
      [header, "Nombre y apellidos: Fictivento", title, continuation, stop],
    );
    expect(JSON.stringify(result)).not.toContain("Fictivento");
    const body = `${title}\n${continuation}`;
    expect.soft(result.fields.contents).toBe(`${topic}\n\n${body}`);
    expect(quotes(result, "contents")).toEqual([
      { text: topic, page: 2, section: contents, startOffset: 0 },
      { text: body, page: 3, section: contents, startOffset: title.length + 1 },
    ]);
  });

  it("does not promote a body line after a pending label consumed the header", async () => {
    const result = await extract(
      cover,
      [header, ...start, "Nombre y apellidos"],
      [header, title, continuation, stop],
    );
    const body = `${title}\n${continuation}`;
    expect(result.fields.contents).toBe(`${topic}\n\n${body}`);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(quotes(result, "contents")).toEqual([
      { text: topic, page: 2, section: contents, startOffset: 0 },
      { text: body, page: 3, section: contents, startOffset: 0 },
    ]);
  });

  it.each([
    { reason: "a missing first header", first: [] },
    {
      reason: "normal body spacing and position",
      first: [title],
      last: { text: title, x: 48, y: 760 },
    },
    {
      reason: "no gap below the title",
      next: { text: continuation, x: header.x, y: header.y - 12 },
    },
    {
      reason: "a different height",
      last: { ...header, y: 780 },
    },
    {
      reason: "a different column",
      last: { ...header, x: 48 },
    },
    {
      reason: "a competing cover title",
      front: [...cover, "Asignatura: Otra materia ficticia"],
    },
    {
      reason: "a gap in the cover evidence",
      front: [
        "GUÍA DOCENTE",
        "Geometría",
        "Nombre y apellidos: Fictivento",
        "de prueba 2",
        "GRADO EN TRAZADOS FICTICIOS",
      ],
    },
    {
      reason: "a repeated but unrelated line",
      first: [{ ...header, text: topic }],
      last: { ...header, text: topic },
    },
  ])(
    "retains the first line with $reason",
    async ({
      first = [header],
      last = header,
      front = cover,
      next = continuation,
    }) => {
      const result = await extract(
        front,
        [...first, ...start],
        [last, next, stop],
      );
      const body = `${last.text}\n${continuation}`;
      expect(JSON.stringify(result)).not.toContain("Fictivento");
      expect(result.fields.contents).toBe(`${topic}\n\n${body}`);
      expect(quotes(result, "contents")).toEqual([
        { text: topic, page: 2, section: contents, startOffset: 0 },
        { text: body, page: 3, section: contents, startOffset: 0 },
      ]);
    },
  );

  it.each([
    {
      reason: "a different font size",
      first: [{ ...header, fontSize: 9 }],
      last: { ...header, fontSize: 11 },
    },
    {
      reason: "a different font family",
      first: [{ ...header, font: "Helvetica" as const }],
      last: { ...header, font: "Times-Roman" as const },
    },
    {
      reason: "mixed typography within the header line",
      first: [
        { text: "Geometría ", x: header.x, y: header.y, fontSize: 9 },
        { text: "de prueba 2", x: header.x + 48, y: header.y, fontSize: 11 },
      ],
      last: header,
    },
  ])("retains the first line with $reason", async ({ first, last }) => {
    const result = await extract(
      cover,
      [...first, ...start],
      [last, continuation, stop],
    );
    const body = `${title}\n${continuation}`;
    expect(result.fields.contents).toBe(`${topic}\n\n${body}`);
    expect(quotes(result, "contents")).toEqual([
      { text: topic, page: 2, section: contents, startOffset: 0 },
      { text: body, page: 3, section: contents, startOffset: 0 },
    ]);
  });

  it("excludes a repeated header sharing uniform custom typography without leaking internal markers", async () => {
    const styled = { ...header, fontSize: 9, font: "Times-Roman" as const };
    const result = await extract(
      cover,
      [styled, ...start],
      [styled, title, continuation, stop],
    );
    expect(JSON.stringify(result)).not.toMatch(
      /pdfRunningHeaderCandidate|pdfRunningHeaderRow0|pdfRunningHeaderOffsets/u,
    );
    const body = `${title}\n${continuation}`;
    expect(result.fields.contents).toBe(`${topic}\n\n${body}`);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(quotes(result, "contents")).toEqual([
      { text: topic, page: 2, section: contents, startOffset: 0 },
      { text: body, page: 3, section: contents, startOffset: title.length + 1 },
    ]);
  });

  it("does not re-emit an excluded running header as a supplementary section fragment", async () => {
    const bytes = buildSyntheticPdf({
      pages: [cover, [header, ...start], [header, continuation, stop]],
    });
    const result = await extractDocument(
      { bytes },
      { ...urjcExtractionProfile, includeSectionFragments: true },
    );
    expect(result.fields.contents).toBe(`${topic}\n\n${continuation}`);
    expect(
      result.fragments.filter(
        (fragment) =>
          fragment.locator.page === 3 &&
          fragment.locator.section === contents &&
          fragment.text.includes(title),
      ),
    ).toEqual([]);
  });

  it("distinguishes a margin-only field from a displaced body line in AR-13 fingerprints", async () => {
    const regularBytes = buildSyntheticPdf({
      pages: [
        cover,
        [header, ...identification, outcomes, goal, contents],
        [header, stop],
      ],
    });
    const displacedBytes = buildSyntheticPdf({
      pages: [
        cover,
        [header, ...identification, outcomes, goal, contents],
        [{ ...header, x: 48, y: 760 }, stop],
      ],
    });
    const regularFp = await computeFingerprints(
      {
        bytes: regularBytes,
        contentType: "application/pdf",
        url: "https://example.test/guide.pdf",
      },
      urjcPdfNormalizer,
    );
    const displacedFp = await computeFingerprints(
      {
        bytes: displacedBytes,
        contentType: "application/pdf",
        url: "https://example.test/guide.pdf",
      },
      urjcPdfNormalizer,
    );
    expect(regularFp.normalizerVersion).toBe(urjcPdfNormalizer.version);
    expect(displacedFp.normalizerVersion).toBe(urjcPdfNormalizer.version);
    expect(regularFp.normalizedTextSha256).not.toBe(
      displacedFp.normalizedTextSha256,
    );
  });
});
