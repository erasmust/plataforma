import { parse } from "node-html-parser";
import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { computeFingerprints } from "../../normalizer.ts";
import { brnoFitConnector, brnoFitExtractionProfile } from "./brno-fit.ts";

const { normalizer } = brnoFitConnector;
const row = (label: string, value: string) =>
  `<table><tbody><tr><th>${label}</th><td>${value}</td></tr></tbody></table>`;
const heading = "<h2>Language of instruction</h2>";
const gap = '<span class="course-staff">FictitiousMarker</span>';
const title = "Synthetic Algebra";
const privateLink = (text: string) => `<a href="/person/42">${text}</a>`;
const interruptedLabels = [
  "Language of instruction",
  "Teaching language",
].flatMap((label) => [
  privateLink(label),
  ...label
    .split(" ")
    .flatMap((word) => [
      label.replace(word, privateLink(word)),
      label.replace(word, privateLink(word.slice(0, -1)) + word.slice(-1)),
    ]),
]);

async function readCard(body: string, name = title) {
  const input = {
    bytes: Buffer.from(`<html><body><main><h1>${name}</h1>
      ${row("Abbr.", "SYN_Q")}${row("Credits", "6,25 credits")}${body}
      <h2>Syllabus</h2><p>Symbolic maps.</p></main></body></html>`),
    contentType: "text/html; charset=utf-8",
    url: "https://fixture.invalid/",
  };
  const result = await extractDocument(input, brnoFitExtractionProfile);
  const projection = await normalizer.normalizeForCapture?.(input);
  const fp = await computeFingerprints(input, normalizer);
  expect(result.fields).toMatchObject({
    code: "SYN_Q",
    credits: { raw: "6,25 credits", value: "6.25", system: "ECTS" },
    contents: "Symbolic maps.",
  });
  const original = parse(input.bytes.toString());
  for (const [field, literal] of [
    ["code", "SYN_Q"],
    ["credits", "6,25 credits"],
  ] as const) {
    const quotes = result.fragments.filter((f) => f.field === field);
    expect(quotes.map((q) => q.text)).toEqual([literal]);
    for (const { locator } of quotes) {
      const { selector, section, startOffset, endOffset } = locator;
      expect(
        original.querySelectorAll(selector ?? "").map((n) => n.text),
      ).toEqual([literal]);
      const cited = result.document.sections.find((s) => s.heading === section);
      expect(cited?.text.slice(startOffset, endOffset)).toBe(literal);
    }
  }
  expect(JSON.stringify([result, projection])).not.toContain("Fictitious");
  return { ...result, projection, fp, original };
}

async function check(body: string, name = title) {
  const result = await readCard(body, name);
  const { fp, projection } = result;
  expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
  expect(projection?.partial).toBe(true);
  return result;
}

describe.each([
  { staff: "Instructor: FictitiousMarker", partial: false },
  { staff: "<strong>Instructor: FictitiousMarker</strong>", partial: false },
  {
    staff: "Study maps. <small>Lecturer: FictitiousMarker</small>",
    partial: true,
  },
])("FU-03 · language after $staff", ({ staff, partial }) => {
  const clean = "<p>Teaching language: English</p>";
  const qualified = "Teaching language (only upon request)";
  const contact = privateLink("FictitiousContact");
  const card = (line: string, first: boolean) => {
    const block = `<p>${staff}<br>${line}<br>Semester: Winter</p>`;
    return first ? block + clean : clean + block;
  };
  const citations = (result: Awaited<ReturnType<typeof readCard>>) => {
    expect(result.fields).toMatchObject({ title, period: "Winter" });
    expect(result.fragments.filter((f) => f.field === "period")).toHaveLength(
      1,
    );
    const texts: string[] = [];
    for (const { field, text, locator } of result.fragments) {
      if (field !== "languages" && field !== "period") continue;
      const { section, selector, startOffset, endOffset } = locator;
      const cited = result.document.sections.find((s) => s.heading === section);
      expect(cited?.text.slice(startOffset, endOffset)).toBe(text);
      const nodes = result.original.querySelectorAll(selector ?? "");
      expect(nodes).toHaveLength(1);
      expect(nodes[0]?.text).toContain(text);
      if (field === "languages") texts.push(text);
      else expect(text).toBe("Winter");
    }
    return texts;
  };

  it.each([true, false])(
    "keeps the qualified label and its value (first=%s)",
    async (first) => {
      const line = `${qualified}: English`;
      const result = await readCard(card(line, first));
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(citations(result)).toEqual(["English", "English", qualified]);
      expect(result.projection?.text).toContain(line);
      expect(result.projection?.partial).toBe(partial);
      const absent = await readCard(card("", first));
      expect(result.fp.normalizedTextSha256).not.toBe(
        absent.fp.normalizedTextSha256,
      );
    },
  );

  it.each([true, false])(
    "keeps both offers in source order with a conflicting condition (first=%s)",
    async (first) => {
      const label = "Language of instruction (if approved)";
      const result = await readCard(card(`${label}: Czech`, first));
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toEqual(
        expect.arrayContaining([
          "doubtful:languages:conditional_language",
          "doubtful:languages:conflicting_values",
        ]),
      );
      expect(citations(result)).toEqual(
        first ? ["Czech", "English", label] : ["English", "Czech", label],
      );
    },
  );

  it.each([
    `Teaching language: English ${contact}`,
    `Teaching language: English ${contact}<br>FictitiousTail`,
    `${qualified}: English ${contact}<br>FictitiousTail`,
    `Language of instr${contact}uction: Czech`,
    ...interruptedLabels.map((label) => `${label} (if approved): Czech`),
    `${qualified}: ${contact}`,
    "Teaching language (FictitiousCondition): English",
  ])("withholds a possible lost condition #%#", async (line) => {
    for (const first of [true, false]) {
      const body = card(line, first);
      const result = await check(body);
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:unlocatable_evidence",
      );
      expect(citations(result)).toEqual(["English"]);
      expect(JSON.stringify([result.document, result.projection])).not.toMatch(
        /Czech|if approved|\/person\//,
      );
      const other = await check(
        body.replaceAll("Fictitious", "FictitiousOther").replace("/42", "/43"),
      );
      expect(other.fp.fileSha256).not.toBe(result.fp.fileSha256);
      expect(other.fp.normalizedTextSha256).toBe(
        result.fp.normalizedTextSha256,
      );
    }
  });

  it.each([
    "Name: FictitiousName",
    "Teaching language contact: FictitiousLabel",
    `Teaching language contact: ${contact}`,
    `Teaching ${privateLink("language")} contact: FictitiousLabel`,
    `Language of ${privateLink("instruction")} contacts: FictitiousLabel`,
    `Office ${privateLink("hours")} (if approved): FictitiousLabel`,
  ])("ignores a staff sublabel #%#", async (line) => {
    const result = await readCard(card(`${line}<br>FictitiousTail`, false));
    expect(result.fields.languages).toEqual(["English"]);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(citations(result)).toEqual(["English"]);
  });
});

describe("I1-11 · Brno FIT original declaration boundaries", () => {
  const offer = `${heading}<p>English</p>`;
  it.each([
    [`Te${privateLink("aching lang")}uage`, true],
    [`${privateLink("Language of")} instruction`, true],
    [`Language of ${privateLink("assessment")}`, false],
    [`Teaching ${privateLink("methods")}`, false],
  ] as const)(
    "checks the original label without a staff role #%#",
    async (label, language) => {
      const damaged = `<p>${label} (if approved): Czech</p>`;
      const clean = "<p>Teaching language: English</p>";
      for (const body of [clean + damaged, damaged + clean]) {
        const result = await check(body);
        expect(result.fields.languages).toEqual(language ? [] : ["English"]);
        expect(result.qualityReport.needsReview).toBe(language);
        expect(
          result.fragments
            .filter((f) => f.field === "languages")
            .map((f) => f.text),
        ).toEqual(["English"]);
        expect(result.projection?.text).not.toMatch(/Czech|if approved/);
      }
    },
  );
  it.each([
    `${offer}<p><a href="mailto:test@fixture.invalid">only if requested</a></p>`,
    `${offer}<p class="course-staff">only if requested</p>`,
    `${offer}<div><p><a href="tel:+0000000000">only if requested</a></p></div><h2>Course materials</h2><p>Read notes.</p>`,
    `${offer}<p><span class="course-staff">only if requested</span></p>`,
    "<p>Teaching language: English <small>Teacher: FictitiousMarker</small></p>",
    `${heading}<p>English <small>Teacher: FictitiousMarker</small></p>`,
    `${heading}<p class="course-staff">only if requested</p><p>English</p>`,
    '<div class="b-detail__subtitle">Teaching language</div><p>English</p><p class="course-staff">only if requested</p>',
  ])("keeps a damaged language declaration under review #%#", async (body) => {
    const result = await check(body);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:unlocatable_evidence",
    );
    expect(result.fragments.some((f) => f.field === "languages")).toBe(false);
    expect(result.projection?.text).not.toMatch(/English|only if requested/);
  });

  it.each([
    ["<p>only if requested</p>", "English\nonly if requested"],
    [
      '<p>Teacher: <a href="mailto:test@fixture.invalid">FictitiousMarker</a></p>',
      "English",
    ],
    ['<p class="course-staff">Teacher: FictitiousMarker</p>', "English"],
    [
      '<h2>Course materials</h2><p class="course-staff">FictitiousMarker</p>',
      "English",
    ],
  ])("retains the intact language declaration #%#", async (body, literal) => {
    const input = {
      bytes: Buffer.from(`<html><body><main><h1>${title}</h1>
        ${row("Abbr.", "SYN_Q")}${row("Credits", "6,25 credits")}
        ${heading}<p>English</p>${body}
        <h2>Syllabus</h2><p>Symbolic maps.</p></main></body></html>`),
      contentType: "text/html",
      url: "https://fixture.invalid/",
    };
    const result = await extractDocument(input, brnoFitExtractionProfile);
    const conditional = literal !== "English";
    expect(result.fields.languages).toEqual(conditional ? [] : ["English"]);
    expect(result.qualityReport.needsReview).toBe(conditional);
    if (conditional)
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
    const quotes = result.fragments.filter((f) => f.field === "languages");
    expect(quotes.map((f) => f.text)).toEqual([literal]);
    for (const { locator } of quotes) {
      const { section, selector, startOffset, endOffset } = locator;
      const cited = result.document.sections.find((s) => s.heading === section);
      expect(cited?.text.slice(startOffset, endOffset)).toBe(literal);
      expect(
        parse(input.bytes.toString())
          .querySelectorAll(selector ?? "")
          .map((node) => node.text),
      ).toEqual(["Language of instruction"]);
    }
    const projection = await normalizer.normalizeForCapture?.(input);
    expect(projection?.partial).toBe(false);
    expect(JSON.stringify([result, projection])).not.toContain("Fictitious");
  });

  it("keeps an independent language line before an explicitly labelled contact", async () => {
    const input = {
      bytes: Buffer.from(`<main><h1>${title}</h1>
        ${row("Abbr.", "SYN_Q")}${row("Credits", "6,25 credits")}
        <p>Teaching language: English<br>Teacher: <a href="person/901/">FictitiousMarker</a></p>
        <h2>Syllabus</h2><p>Symbolic maps.</p></main>`),
      contentType: "text/html",
      url: "https://fixture.invalid/",
    };
    const result = await extractDocument(input, brnoFitExtractionProfile);
    expect(result.fields.languages).toEqual(["English"]);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(
      result.fragments
        .filter((f) => f.field === "languages")
        .map((f) => f.text),
    ).toEqual(["English"]);
    expect(
      JSON.stringify([result, await normalizer.normalize(input)]),
    ).not.toContain("Fictitious");
  });

  it.each([
    (value: string) => row("Language of instruction", value),
    (value: string) => `<dl><dt>Teaching language</dt><dd>${value}</dd></dl>`,
    (value: string) => `<p>Teaching language: ${value}</p>`,
    (value: string) => `${heading}<p>${value}</p>`,
    (value: string) =>
      `${heading}<p>${value.replace("English ", "English<br>")}</p>`,
    (value: string) =>
      `<p>Teaching language: ${value.replace("English ", "English<br>")}</p>`,
  ])("never promotes a truncated language declaration #%#", async (wrap) => {
    const hashes = new Set<string>();
    for (const href of [
      "mailto:test@fixture.invalid",
      "tel:+0000000000",
      "person/901/.en",
    ]) {
      const link = `<a href="${href}">only if requested (FictitiousMarker)</a>`;
      const result = await check(wrap(`English ${link}`));
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.fragments.some((f) => f.field === "languages")).toBe(false);
      expect(result.projection?.text).not.toContain("English");
      hashes.add(result.fp.normalizedTextSha256);
    }
    expect(hashes.size).toBe(1);
  });

  it.each([
    row(`Language of instr${gap}uction`, "English"),
    `<h2>Language of instr${gap}uction</h2><p>English</p>`,
    `<div class="b-detail__subtitle">Teaching${gap} language</div><p>English</p>`,
    `<dl><dt>Teaching language${gap}</dt><dd>English</dd></dl>`,
    `<p>Teaching lang${gap}uage: English</p>`,
    `${heading}<p>${gap}English</p>`,
  ])(
    "withholds a damaged language label or leading qualifier #%#",
    async (body) => {
      const result = await check(body);
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.fragments.some((f) => f.field === "languages")).toBe(false);
    },
  );

  it.each([
    row(`Seme${gap}ster`, "Winter"),
    row('Seme<span class="course-staff"></span>ster', "Winter"),
    row("Semester", `Winter${gap}`),
    `<p>Seme${gap}ster: Winter</p>`,
    `<dl><dt>Seme${gap}ster</dt><dd>Winter</dd></dl>`,
    `<p data-field="semester">Win<template>FictitiousMarker</template>ter</p>`,
  ])(
    "does not recover a period from a damaged label or value #%#",
    async (body) => {
      const result = await check(body);
      expect(result.fields.period).toBeNull();
      expect(result.fragments.some((f) => f.field === "period")).toBe(false);
      expect(result.projection?.text).not.toContain("Winter");
    },
  );

  it.each(["Synthetic Al{}gebra", "Synthetic Algebra{}"])(
    "keeps a damaged title out of AR-13 for %s",
    async (text) => {
      const link = '<a href="/person/901/.en">FictitiousMarker</a>';
      const result = await check("", text.replace("{}", link));
      expect(result.fields.title).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.projection?.text).not.toContain(title);
    },
  );

  it.each([
    `<h2>Learning ob${gap}jectives</h2><p>Study symbolic maps.</p>`,
    "<h2>Learning objectives</h2><p>Study sym<span>Teacher: FictitiousMarker</span>bolic maps.</p>",
    "<h2>Learning objectives</h2><p>Study sym<template>FictitiousMarker</template>bolic maps.</p>",
  ])("does not reconstruct a learning outcome #%#", async (body) => {
    const result = await check(body);
    expect(result.fields.learningOutcomes).toBeNull();
    expect(result.fragments.some((f) => f.field === "learningOutcomes")).toBe(
      false,
    );
  });

  it.each([
    "Study sym<small>Teacher: NAME</small>bolic maps.",
    "Study symbolic maps. <small>Teacher: NAME</small>",
    "Study sym<small><span>Teacher:</span> NAME</small>bolic maps.",
    "<span>Study sym Teacher: NAME</span>bolic maps.",
    "<span>Study symbolic maps. Teacher: NAME</span>",
    "Study symbolic maps. <mark>Course Coordinator： NAME</mark>",
    "Study symbolic maps. <span>Lecturer:</span> <b>NAME</b>",
    "Study symbolic maps. Instr<em>uctor</em>: NAME",
    "Study symbolic maps. Course Guarantor: NAME",
    "Study symbolic maps. <small>Instructor:</small><br><span>NAME</span>",
    "Study symbolic maps. <small>Instructor: NAME</small><br><span>NAME Tail</span>",
    "Study symbolic maps. <strong>Lecturer: NAME</strong><br><br><i>NAME</i> Tail<br>NAME",
    "Study symbolic maps. <span>Co<em>urse</em> Co<mark>ordinator</mark>：</span><br><br>NAME<br><b>NAME</b>",
    "Study symbolic maps. <small>Tea<b>chers</b>:<br>NAME</small><br><i>NAME</i>",
    "Study symbolic maps. <small>Instructor:</small><br><a href='person/901/'>NAME</a><br>NAME",
    "Study symbolic maps. <span>Instructor:<br><b>NAME</b></span><br>NAME",
    "Study symbolic maps. <small>Instructor</small><br><br>：<br>NAME",
    "Study symbolic maps. <small>In<br>str<em>u</em><br>ctor:</small><br>NAME",
    "Study sym<small>Ins<em>tru</em><br>ctor:</small><br>NAME",
    "Study sym<small>In<em>structor</em>:</small><br>NAME<br>NAME",
    "Study symbolic maps. Course<br>Coordinator:<br>NAME",
  ])("excludes embedded staff across inline wrappers #%#", async (text) => {
    const hashes = new Set<string>();
    const files = new Set<string>();
    for (const name of ["FictitiousAlpha", "FictitiousBeta"]) {
      const result = await check(
        `${heading}<p>English</p><h2>Learning objectives</h2><p>${text.replaceAll("NAME", name)}</p>`,
      );
      expect(result.fields.languages).toEqual(["English"]);
      expect(result.fields.learningOutcomes).toBeNull();
      expect(result.fragments.some((f) => f.field === "learningOutcomes")).toBe(
        false,
      );
      expect(
        JSON.stringify([result.document, result.projection]),
      ).not.toContain("Study sym");
      hashes.add(result.fp.normalizedTextSha256);
      files.add(result.fp.fileSha256);
    }
    expect(hashes.size).toBe(1);
    expect(files.size).toBe(2);
  });

  it.each([
    "Study maps.<br>Explain graphs. Instructor:<br>FictitiousMarker",
    "Study maps. Instructor:<br>FictitiousMarker<br>Semester: Winter",
    "Study maps.</p><p>Explain graphs. Instructor:<br>FictitiousMarker</p><p>Compare maps.",
  ])("does not cite the remnants of a damaged objective #%#", async (text) => {
    const result = await check(
      `${offer}<h2>Learning objectives</h2><p>${text}</p>`,
    );
    expect(result.fields.learningOutcomes).toBeNull();
    expect(result.fragments.some((f) => f.field === "learningOutcomes")).toBe(
      false,
    );
    expect(result.fields.languages).toEqual(["English"]);
    if (text.includes("Semester")) expect(result.fields.period).toBe("Winter");
  });

  it.each([
    "Name",
    "Name: <em>FictitiousName</em>",
    "<b>Na</b>me： FictitiousName",
    "Title: FictitiousTitle",
    "Short name: FictitiousAlias",
    "Semester",
    "Semester: &nbsp;",
    "Semester: —",
    "Teaching language contact: FictitiousLabel",
  ])("keeps %s inside a wrapped staff attribution", async (label) => {
    const hashes = new Set<string>();
    const files = new Set<string>();
    for (const suffix of ["Alpha", "Beta"]) {
      const result = await check(
        `${offer}<h2>Learning objectives</h2><p>Study maps. <small>Lecturer: FictitiousFirst</small><br>${label}<br><small>FictitiousTail</small><br>Semester: Winter</p>`.replaceAll(
          "Fictitious",
          `Fictitious${suffix}`,
        ),
      );
      expect(result.fields).toMatchObject({
        title,
        languages: ["English"],
        learningOutcomes: null,
        period: "Winter",
      });
      for (const [field, quotes] of [
        ["title", [title]],
        ["languages", ["English"]],
        ["learningOutcomes", []],
        ["period", ["Winter"]],
        ["contents", ["Symbolic maps."]],
      ] as const) {
        expect(
          result.fragments.filter((f) => f.field === field).map((f) => f.text),
        ).toEqual(quotes);
      }
      hashes.add(result.fp.normalizedTextSha256);
      files.add(result.fp.fileSha256);
    }
    expect(hashes.size).toBe(1);
    expect(files.size).toBe(2);
  });

  it.each(["Name", "Title", "Course name"])(
    "keeps the academic %s label in a separate block",
    async (label) => {
      const result = await check(
        `<p>Study maps. Instructor:<br>FictitiousMarker</p><p>${label}: Synthetic Graphs</p>`,
      );
      expect(result.fields.title).toBe("Synthetic Graphs");
      expect(
        result.fragments.filter((f) => f.field === "title").map((f) => f.text),
      ).toEqual(["Synthetic Graphs"]);
    },
  );

  it("resumes at an explicit course name in the same paragraph", async () => {
    const result = await check(
      "<p>Study maps. Instructor:<br>Name: FictitiousMarker<br>Course name: Synthetic Graphs</p>",
    );
    expect(result.fields.title).toBe("Synthetic Graphs");
    expect(
      result.fragments.filter((f) => f.field === "title").map((f) => f.text),
    ).toEqual(["Synthetic Graphs"]);
  });

  it("keeps the next independently labelled field after wrapped staff", async () => {
    const result = await check(
      "<p>Learning objectives: Study maps. Instructor:<br>FictitiousMarker<br><br>FictitiousTail<br>Semester: Winter</p>",
    );
    expect(result.fields.learningOutcomes).toBeNull();
    expect(result.fields.period).toBe("Winter");
    expect(
      result.fragments.filter((f) => f.field === "period").map((f) => f.text),
    ).toEqual(["Winter"]);
    expect(result.fragments.some((f) => f.field === "learningOutcomes")).toBe(
      false,
    );
  });

  it.each([
    "<small>Instructor:</small><br><br><span>FictitiousMarker</span>",
    "<strong>Instructor: FictitiousMarker</strong>",
    "<strong>Instructor: FictitiousMarker</strong><br>Name: FictitiousName",
    "Instructor: FictitiousMarker<br>Name: FictitiousName",
    "Instructor<br>Name",
    "<small>Instructor:</small><br>FictitiousMarker<br>Name",
  ])(
    "preserves the literal objective before a standalone wrapped role #%#",
    async (staff) => {
      const input = {
        bytes: Buffer.from(`<main><h1>${title}</h1>
      ${row("Abbr.", "SYN_Q")}${row("Credits", "6,25 credits")}
      <h2>Learning objectives</h2><p>Study symbolic maps.<br>${staff}<br>FictitiousTail</p>
      <h2>Syllabus</h2><p>Symbolic maps.</p></main>`),
        contentType: "text/html",
        url: "https://fixture.invalid/",
      };
      const result = await extractDocument(input, brnoFitExtractionProfile);
      const projection = await normalizer.normalizeForCapture?.(input);
      expect(JSON.stringify([result, projection])).not.toContain("Fictitious");
      expect(projection?.partial).toBe(false);
      expect(result.fields.learningOutcomes).toBe("Study symbolic maps.");
      expect(
        result.fragments
          .filter((f) => f.field === "learningOutcomes")
          .map((f) => f.text),
      ).toEqual(["Study symbolic maps."]);
    },
  );

  it("ends a standalone staff value before the next academic paragraph", async () => {
    const input = {
      bytes: Buffer.from(`<main><h1>${title}</h1>
        ${row("Abbr.", "SYN_Q")}${row("Credits", "6,25 credits")}
        <h2>Learning objectives</h2><p>Study maps.<br>Instructor:<br>Name: FictitiousMarker</p>
        <p>Compare graphs.</p><h2>Syllabus</h2><p>Symbolic maps.</p></main>`),
      contentType: "text/html",
      url: "https://fixture.invalid/",
    };
    const result = await extractDocument(input, brnoFitExtractionProfile);
    const projection = await normalizer.normalizeForCapture?.(input);
    expect(JSON.stringify([result, projection])).not.toContain("Fictitious");
    expect(projection?.partial).toBe(false);
    expect(result.fields.title).toBe(title);
    const objective = "Study maps.\nCompare graphs.";
    expect(result.fields.learningOutcomes).toBe(objective);
    expect(
      result.fragments
        .filter((f) => f.field === "learningOutcomes")
        .map((f) => f.text),
    ).toEqual([objective]);
  });

  it("keeps a separately labelled language after a wrapped contact", async () => {
    const result = await check(
      "<p>Study maps. Instructor:<br>FictitiousMarker<br>Teaching language: English</p>",
    );
    expect(result.fields.languages).toEqual(["English"]);
    expect(
      result.fragments
        .filter((f) => f.field === "languages")
        .map((f) => f.text),
    ).toEqual(["English"]);
  });

  it("preserves academic inline markup and literal objectives", async () => {
    const input = {
      bytes: Buffer.from(`<html><body><main><h1>${title}</h1>
      ${row("Abbr.", "SYN_Q")}${row("Credits", "6,25 credits")}
      <h2>Learning objectives</h2><p>Study <small>teacher training</small> and <span>instructor feedback</span>.</p>
      <h2>Syllabus</h2><p>Symbolic maps.</p></main></body></html>`),
      contentType: "text/html",
      url: "https://fixture.invalid/",
    };
    const result = await extractDocument(input, brnoFitExtractionProfile);
    const literal = "Study teacher training and instructor feedback.";
    expect(result.fields.learningOutcomes).toBe(literal);
    expect(
      result.fragments
        .filter((f) => f.field === "learningOutcomes")
        .map((f) => f.text),
    ).toEqual([literal]);
    expect(
      (await computeFingerprints(input, normalizer)).normalizerVersion,
    ).toBe(normalizer.version);
  });
});
