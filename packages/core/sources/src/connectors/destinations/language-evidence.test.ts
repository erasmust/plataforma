import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { buildSyntheticPdf } from "../../extraction/test-pdf.ts";
import { computeFingerprints } from "../../normalizer.ts";
import { uamExtractionProfile, uamHtmlNormalizer } from "../uam.ts";
import { urjcExtractionProfile } from "../urjc.ts";
import {
  aghExtractionProfile,
  bergenExtractionProfile,
  brnoFitConnector,
  brnoFitExtractionProfile,
  jonkopingExtractionProfile,
  lodzConnector,
  lodzExtractionProfile,
  pazmanyExtractionProfile,
  polimiExtractionProfile,
  polimiHtmlNormalizer,
} from "./index.ts";

const html = (body: string) => ({
  bytes: Buffer.from(`<!doctype html><html><body>${body}</body></html>`),
  contentType: "text/html; charset=utf-8",
  url: "https://fixture.invalid/",
});
const row = (label: string, value: string) =>
  `<tr><th>${label}</th><td>${value}</td></tr>`;
const guide = (rows: string, sections = "") =>
  html(`<main><h1>Synthetic proof course</h1><h2>Basic information</h2>
    <table>${row("Course code", "SYN-ABC")}${row("ECTS credits", "5")}${rows}</table>
    ${sections}<h2>Course contents</h2><p>Graph invariants and synthetic examples.</p></main>`);
const pdf = (...lines: string[]) => ({
  bytes: buildSyntheticPdf({ pages: [lines] }),
  contentType: "application/pdf",
});

// These profiles have independent versioned contracts. Changing their
// interpretation of a literal requires its own migration of extraction rules.
describe("language extraction outside FU-03, FU-09 and FU-10", () => {
  const language = "English at request";
  it.each([
    [
      aghExtractionProfile,
      guide(row("Teaching language", language)),
      [language],
    ],
    [
      bergenExtractionProfile,
      html(`<main><h1>Synthetic proof course</h1>
      <dl><dt>Course code</dt><dd>SYN123</dd><dt>ECTS credits</dt><dd>5</dd>
      <dt>Teaching language</dt><dd>${language}</dd></dl>
      <h2>Objectives and Content</h2><p>Graph invariants.</p></main>`),
      [language],
    ],
    [
      jonkopingExtractionProfile,
      html(`<main><h1>Synthetic proof course</h1>
      <table>${row("Course code", "SYN123")}${row("Credits", "5")}${row("Teaching language", "English, optionally")}</table>
      <h2>Content</h2><p>Graph invariants.</p></main>`),
      ["English", "optionally"],
    ],
    [
      pazmanyExtractionProfile,
      pdf(
        "SUBJECT NAME: Taller ficticio",
        "SEMESTER: SPRING",
        "SUBJECT CODE: X-SYN-A",
        "ECTS CREDIT VALUE: 3",
        `TEACHING LANGUAGE: ${language}`,
        "COURSE DESCRIPTION: Evidencia alfa.",
      ),
      [language],
    ],
    [
      urjcExtractionProfile,
      pdf(
        "GUÍA DOCENTE",
        "Asignatura: Trazado experimental",
        "GRADO FICTICIO",
        "Código: 101001",
        "Créditos ECTS: 6",
        `Idioma: ${language}`,
        "IV.-Contenidos",
        "Objetos.",
      ),
      [language],
    ],
  ])("preserves previous extraction #%#", async (profile, input, expected) => {
    const result = await extractDocument(input, profile);
    expect(result.fields.languages).toEqual(expected);
    expect(result.qualityReport.needsReview).toBe(false);
  });

  it("preserves the UAM declaration and its AR-13 signature", async () => {
    const input = html(
      `<main id="pilles"><h2>FICT9 - Asignatura inventada</h2><h3>1.5. Semestre</h3><p>Primer semestre</p><h3>1.6. Número de créditos ECTS</h3><p>6</p><h3>1.7. Idioma</h3><p>${language}</p><h3>1.13. Contenidos</h3><p>Ejercicios con diagramas inventados.</p></main>`,
    );
    const result = await extractDocument(input, uamExtractionProfile);
    expect.soft(result.fields.languages).toEqual([language]);
    expect.soft(result.qualityReport.needsReview).toBe(false);
    expect(await computeFingerprints(input, uamHtmlNormalizer)).toMatchObject({
      normalizerVersion: "uam-sigma-html-norm@1.4.2",
      normalizedTextSha256:
        "150190d9b212af3732f0e12f125dccb569badc9ad4bbcfb61698e652213bbc71",
    });
  });
});

const info = "Information in English to support internationalization";
const milan = (rows: string, sections = "") =>
  html(`<table class="BoxInfoCard">${row("Course", "012345 - Synthetic proof course")}${row("Cfu", "5.00")}${rows}</table>
    <h2>Topics</h2><p>Graph invariants.</p><h2>Learning outcomes</h2><p>Explain a graph invariant.</p>${sections}`);
const informationSection = (literal: string) =>
  `<table class="BodyInfoCard"><tr><td class="TitleInfoCard">${info}</td></tr></table>
  <table class="BoxInfoCard"><tr><td>${literal}</td></tr></table>`;

function checkEvidence(
  result: Awaited<ReturnType<typeof extractDocument>>,
  literals: string[],
) {
  const citations = result.fragments.filter((f) => f.field === "languages");
  expect(citations.map((f) => f.text)).toEqual(literals);
  for (const { text, locator } of citations) {
    expect(locator.selector).toBeTruthy();
    expect(
      result.document.sections.some(
        (section) =>
          section.heading === locator.section &&
          section.text.slice(locator.startOffset, locator.endOffset) === text,
      ),
    ).toBe(true);
  }
}

describe.each([
  {
    profile: brnoFitExtractionProfile,
    other: "Czech",
    card: guide,
    normalizer: brnoFitConnector.normalizer,
  },
  {
    profile: lodzExtractionProfile,
    other: "Polish",
    card: guide,
    normalizer: lodzConnector.normalizer,
  },
  {
    profile: polimiExtractionProfile,
    other: "Italian",
    card: milan,
    normalizer: polimiHtmlNormalizer,
  },
])(
  "$profile.profileId teaching language evidence",
  ({ profile, other, card, normalizer }) => {
    const direct = (value: string) => row("Teaching language", value);
    it.each([
      "English if approved",
      "English when available",
      "English, not Italian",
      "Not English",
      `English or ${other}`,
      "English, maybe",
      "English and",
      "English /",
      "English,",
      "English?",
      "English unless authorised",
      "English subject to demand",
      "English (minimum 10 students)",
    ])("withholds %j with the entire citation", async (text) => {
      const result = await extractDocument(card(direct(text)), profile);
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(result.qualityReport.needsReview).toBe(true);
      checkEvidence(result, [text]);
    });
    it("keeps conditions across inline breaks in the same paragraph", async () => {
      const result = await extractDocument(
        card("", "<p>Teaching language: English<br>if approved</p>"),
        profile,
      );
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      checkEvidence(result, ["English\nif approved"]);
    });
    it("does not mistake punctuation within a wrapped reservation for a separate academic field", async () => {
      const result = await extractDocument(
        card("", "<p>Teaching language: English<br>Note: on request</p>"),
        profile,
      );
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      checkEvidence(result, ["English\nNote: on request"]);
    });
    it("stops at the next labeled field and preserves a sentence-final period in the citation", async () => {
      const result = await extractDocument(
        card("", "<p>Teaching language: English.<br>Period: Winter</p>"),
        profile,
      );
      expect(result.fields.languages).toEqual(["English"]);
      expect(result.fields.period).toBe("Winter");
      expect(result.qualityReport.needsReview).toBe(false);
      checkEvidence(result, ["English."]);
    });
    it("excludes adjacent staff lines from the citation and projection", async () => {
      const input = card(
        "",
        "<p>Teaching language: English<br>if approved<br>Lecturer<br>SYNTHETICSTAFF</p>",
      );
      const result = await extractDocument(input, profile);
      expect(JSON.stringify(result)).not.toContain("SYNTHETICSTAFF");
      expect(await normalizer.normalize(input)).not.toContain("SYNTHETICSTAFF");
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      checkEvidence(result, ["English\nif approved"]);
    });
    it("keeps a dangling separator distinct in AR-13", async () => {
      const complete = await computeFingerprints(
        card(direct("English")),
        normalizer,
      );
      const truncated = await computeFingerprints(
        card(direct("English,")),
        normalizer,
      );
      expect(truncated.normalizerVersion).toBe(normalizer.version);
      expect(truncated.normalizedTextSha256).not.toBe(
        complete.normalizedTextSha256,
      );
    });
    it("compares a row with an independent language section", async () => {
      const result = await extractDocument(
        card(
          direct("English"),
          `<h2>Language of instruction</h2><p>${other}</p>`,
        ),
        profile,
      );
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conflicting_values",
      );
      checkEvidence(result, ["English", other]);
    });
    it.each(["row", "heading"])(
      "keeps a reservation in the %s label",
      async (kind) => {
        const label = "Language of instruction (on request)";
        const input =
          kind === "row"
            ? card(direct("English") + row(label, other))
            : card(direct("English"), `<h2>${label}</h2><p>${other}</p>`);
        const result = await extractDocument(input, profile);
        expect(result.fields.languages).toEqual([]);
        expect(result.qualityReport.reasons).toContain(
          "doubtful:languages:conditional_language",
        );
        expect(
          result.fragments
            .filter((f) => f.field === "languages")
            .map((f) => f.text),
        ).toEqual(["English", other, label]);
      },
    );
    it("compares separate rows instead of merging them into a bilingual list", async () => {
      const result = await extractDocument(
        card(direct("English") + row("Language of instruction", other)),
        profile,
      );
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conflicting_values",
      );
      expect(result.qualityReport.needsReview).toBe(true);
      checkEvidence(result, ["English", other]);
    });
    it("accepts equivalent lists and cites both declarations", async () => {
      const first = `English and ${other}`;
      const second = `${other}, english`;
      const result = await extractDocument(
        card(direct(first) + row("Language of instruction", second)),
        profile,
      );
      expect(result.fields.languages).toEqual(["English", other]);
      expect(result.qualityReport.needsReview).toBe(false);
      checkEvidence(result, [first, second]);
    });
  },
);

describe.each(["row", "section"])("PoliMi information %s", (kind) => {
  const extract = (literal: string) =>
    extractDocument(
      kind === "row"
        ? milan(row(info, literal))
        : milan("", informationSection(literal)),
      polimiExtractionProfile,
    );
  it.each([
    "Course offered in.",
    "Course offered in English, maybe.",
    "Course offered in English (minimum 10 students).",
    "Course offered in English. No classes in this language.",
    "Course offered in English (not available).",
    "Course offered in English. Materials are available online. Classes in Italian.",
    "Course offered in English or Italian.",
    "Course offered in English and.",
    "Course offered in English?",
    "Course offered in English...",
  ])("keeps all of %j for review", async (text) => {
    const result = await extract(text);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    checkEvidence(result, [text]);
  });
  it.each([
    "Course offered in English. Materials are available in English.",
    "Course offered in English (see the English syllabus).",
    "Course offered in English. Students may consult the syllabus.",
    "Students may consult the syllabus. Course offered in English.",
    "Course offered in English. Materials are available online.",
    "Course offered in English (see syllabus).",
  ])("keeps the teaching language in %j", async (text) => {
    const result = await extract(text);
    expect(result.fields.languages).toEqual(["English"]);
    expect(result.qualityReport.needsReview).toBe(false);
    checkEvidence(result, [text]);
  });
});

it.each([
  "Course offered in English upon request.",
  "Course offered in Italian instead.",
  "Course offered in Italian.",
])("compares a PoliMi row with %j", async (text) => {
  const result = await extractDocument(
    milan(row("Teaching language", "English"), informationSection(text)),
    polimiExtractionProfile,
  );
  expect(result.fields.languages).toEqual([]);
  expect(result.qualityReport.needsReview).toBe(true);
  checkEvidence(result, ["English", text]);
});

it("accepts matching PoliMi row and statement with separate literal evidence", async () => {
  const text = "Course offered in English.";
  const result = await extractDocument(
    milan(row("Teaching language", "English"), informationSection(text)),
    polimiExtractionProfile,
  );
  expect(result.fields.languages).toEqual(["English"]);
  expect(result.qualityReport.needsReview).toBe(false);
  checkEvidence(result, ["English", text]);
});
