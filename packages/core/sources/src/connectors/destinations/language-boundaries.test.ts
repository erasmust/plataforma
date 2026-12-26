import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { computeFingerprints } from "../../normalizer.ts";
import {
  aghConnector,
  brnoFitConnector,
  brnoFitExtractionProfile,
  lodzConnector,
  polimiConnector,
} from "./index.ts";

const row = (label: string, value: string) =>
  `<tr><th>${label}</th><td>${value}</td></tr>`;
const english = row("Teaching language", "English");
const heading = "<h2>Language of instruction</h2>";
const international =
  "<h2>Information in English to support internationalization</h2>";
const card = (milan: boolean, rows: string, extra = "") => {
  const identity = milan
    ? row("Course", "012345 - Synthetic proof course") + row("Cfu", "5.00")
    : row("Course code", "SYN-ABC") + row("ECTS credits", "5");
  const table = `<table class="BoxInfoCard"><tbody>${identity}${rows}</tbody></table>`;
  const content = milan
    ? `${table}<h2>Topics</h2><p>Graph invariants.</p><h2>Learning outcomes</h2><p>Explain a graph invariant.</p>${extra}`
    : `<h1>Synthetic proof course</h1><h2>Basic information</h2>${table}${extra}<h2>Course contents</h2><p>Graph invariants and synthetic examples.</p>`;
  return {
    bytes: Buffer.from(
      `<!doctype html><html><body><main>${content}</main></body></html>`,
    ),
    contentType: "text/html; charset=utf-8",
    url: "https://fixture.invalid/",
  };
};

function evidence(result: Awaited<ReturnType<typeof extractDocument>>) {
  return result.fragments
    .filter((f) => f.field === "languages")
    .map(({ text, locator }) => {
      expect(locator.selector).toBeTruthy();
      expect(
        result.document.sections.some((section) => {
          const source =
            locator.section === null &&
            section.selector === locator.selector &&
            section.heading === text
              ? section.heading
              : section.heading === locator.section
                ? section.text
                : null;
          return source?.slice(locator.startOffset, locator.endOffset) === text;
        }),
      ).toBe(true);
      return text;
    });
}

describe.each([
  [brnoFitConnector, "Czech"],
  [polimiConnector, "Italian"],
  [lodzConnector, "Polish"],
] as const)("%s language boundaries", (connector, other) => {
  const { extractionProfile, normalizer } = connector;
  const input = (rows: string, extra: string) =>
    card(connector === polimiConnector, rows, extra);
  const probe = async (rows: string, extra: string) => {
    const source = input(rows, extra);
    const result = await extractDocument(source, extractionProfile);
    const fingerprint = await computeFingerprints(source, normalizer);
    expect(fingerprint.normalizerVersion).toBe(normalizer.version);
    return {
      result,
      hash: fingerprint.normalizedTextSha256,
      citations: evidence(result),
    };
  };

  it.each(["Note: on request", "if approved", "only upon request"])(
    "distinguishes a wrapped %s from an independent paragraph in AR-13",
    async (note) => {
      const wrapped = await probe(
        "",
        `<p>Teaching language: English<br>${note}</p>`,
      );
      const separate = await probe(
        "",
        `<div><p>Teaching language: English</p><p>${note}</p></div>`,
      );
      expect(wrapped.result.fields.languages).toEqual([]);
      expect(wrapped.result.qualityReport.needsReview).toBe(true);
      expect(wrapped.citations).toEqual([`English\n${note}`]);
      expect(separate.result.fields.languages).toEqual(["English"]);
      expect(separate.result.qualityReport.needsReview).toBe(false);
      expect(separate.citations).toEqual(["English"]);
      expect(wrapped.hash).not.toBe(separate.hash);
      const styled = await probe(
        "",
        `<p>Teaching language: <b>English</b><br>${note}</p>`,
      );
      expect(styled.hash).toBe(wrapped.hash);
    },
  );

  it.each([
    ["<p>English</p>", "On request", "Classes require prior approval."],
    ["", "Only on request", other],
    ["<p>English</p>", "Details", "Only if approved."],
    ["<p>English</p>", "Details", `${other} only on request.`],
  ])(
    "retains the child heading %s %s and its scope",
    async (initial, title, body) => {
      const prefix = heading + initial;
      const suffix = `<p>${body}</p>`;
      const nested = await probe(
        english,
        `${prefix}<h3>${title}</h3>${suffix}`,
      );
      const peer = await probe(english, `${prefix}<h2>${title}</h2>${suffix}`);
      expect(nested.result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(nested.result.fields.languages).toEqual([]);
      expect(nested.result.qualityReport.needsReview).toBe(true);
      const direct = initial ? ["English", "English"] : ["English"];
      expect(nested.citations.sort()).toEqual([...direct, title, body].sort());
      expect(peer.citations).toEqual(direct);
      expect(peer.result.fields.languages).toEqual(["English"]);
      expect(peer.result.qualityReport.needsReview).toBe(false);
      expect(nested.hash).not.toBe(peer.hash);
    },
  );

  it("keeps a deep reservation even with an empty body and ends at the next peer", async () => {
    const { result, citations } = await probe(
      english,
      heading +
        "<h3>Details</h3><h4>On request</h4><h2>Other</h2><p>Separate note.</p>",
    );
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(citations.sort()).toEqual(["Details", "English", "On request"]);
  });

  const offer =
    connector === polimiConnector
      ? `${international}<p>Course offered in English.</p>`
      : `${heading}<p>English</p>`;
  it.each([
    "<div>OFFER</div>CONDITION",
    "<div><div>OFFER</div></div><div>CONDITION</div>",
    "<div>OFFER</div><div><h3>Details</h3></div><div>CONDITION</div>",
    "<div>OFFER</div><div><div>CONDITION</div></div>",
  ])("keeps reservations through editorial wrappers %s", async (layout) => {
    const render = (layout: string, condition: string) =>
      `<section>${layout.replace("OFFER", offer).replace("CONDITION", condition)}</section>`;
    const tag = layout.includes("Details") ? "h4" : "h3";
    const condition = `<${tag}>On request</${tag}><p>Only on request.</p>`;
    const flat = await probe(
      english,
      render(layout.replaceAll(/<\/?div>/g, ""), condition),
    );
    const wrapped = await probe(english, render(layout, condition));
    expect(wrapped.result.fields.languages).toEqual([]);
    expect(wrapped.result.qualityReport.needsReview).toBe(true);
    expect(wrapped.result.qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    expect(wrapped.citations).toEqual(flat.citations);
    expect(wrapped.citations).toContain("On request");
    expect(wrapped.citations).toContain("Only on request.");
    expect(wrapped.hash).toBe(flat.hash);
    const changed = await probe(
      english,
      render(
        layout,
        condition.replace("Only on request.", "Only if approved."),
      ),
    );
    expect(changed.hash).not.toBe(wrapped.hash);
  });

  it("separates a materials block without detaching later reservations", async () => {
    const source = input(
      english,
      `<section><div>${offer}</div>
       <div><h3>Course materials</h3><p>Materials are available in English.</p></div>
       <div><h3>On request</h3><p>Only on request.</p></div></section>`,
    );
    const result = await extractDocument(source, extractionProfile);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    expect(evidence(result)).toEqual([
      "English",
      connector === polimiConnector ? "Course offered in English." : "English",
      "On request",
      "Only on request.",
    ]);
  });

  it("withholds unverified continuations across editorial wrappers", async () => {
    const sample = (name: string) =>
      input(
        english,
        `<section><div>${offer}</div><div><h3>Unknown</h3><p>${name} Fictitious</p></div></section>`,
      );
    const source = sample("StaffMarkerA");
    const result = await extractDocument(source, extractionProfile);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:unlocatable_evidence",
    );
    expect(
      JSON.stringify([result, await normalizer.normalize(source)]),
    ).not.toContain("StaffMarker");
    const a = await computeFingerprints(source, normalizer);
    const b = await computeFingerprints(sample("StaffMarkerB"), normalizer);
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
  });

  it.each(["section", "article", "div"])(
    "ends the language declaration at its %s boundary",
    async (tag) => {
      const peer =
        "<h3>Course materials</h3><p>Materials are available in English.</p>";
      const source = input(
        english,
        `<${tag}>${offer}</${tag}><${tag}>${peer}</${tag}>`,
      );
      const result = await extractDocument(source, extractionProfile);
      expect(result.fields.languages).toEqual(["English"]);
      expect(result.qualityReport.needsReview).toBe(false);
      expect(evidence(result)).toEqual([
        "English",
        connector === polimiConnector
          ? "Course offered in English."
          : "English",
      ]);
      expect(await normalizer.normalize(source)).toContain(
        "Materials are available in English.",
      );
    },
  );
  it.each([
    "<section>OFFER<section><h3>Course Lecturer(s)</h3><div>MARKER</div></section></section>",
    "<section>OFFER<div><h3>Study period</h3></div><div>MARKER</div></section>",
    "<section>OFFER</section><section><h3>Course Lecturer(s)</h3><p>MARKER</p></section>",
    "<section>OFFER</section><section><h3>Unknown</h3><p>MARKER</p></section>",
    "<section>OFFER</section><section><h3>Study period</h3><p>Semester: MARKER</p></section>",
    "<section>OFFER</section><section><h3>Teaching language MARKER</h3><p>English</p></section>",
    "<section>OFFER</section><section><h3>Only if approved by MARKER</h3></section>",
    "<section>OFFER</section><section><table><tr><td><h3>Unknown</h3></td></tr><tr><td>MARKER</td></tr></table></section>",
    "<section>OFFER<div><h3>Unknown</h3><p>Initial</p></div><p>MARKER</p></section>",
    "<section>OFFER<section><h3>Unknown</h3></section><section><p>MARKER</p></section></section>",
    "<section>OFFER<h3>Unknown</h3><p>Initial</p></section><section><p>MARKER</p></section>",
    "<section>OFFER<div><h3>Details</h3><p>Only if approved by MARKER.</p></div></section>",
  ])(
    "keeps doubtful staff headings private across containers %s",
    async (html) => {
      const sample = (name: string) =>
        input(english, html.replace("OFFER", offer).replace("MARKER", name));
      const source = sample("StaffMarkerA Fictitious");
      const result = await extractDocument(source, extractionProfile);
      expect(
        JSON.stringify([result, await normalizer.normalize(source)]),
      ).not.toContain("StaffMarker");
      const a = await computeFingerprints(source, normalizer);
      const b = await computeFingerprints(
        sample("StaffMarkerB Fictitious"),
        normalizer,
      );
      expect(a.fileSha256).not.toBe(b.fileSha256);
      expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
    },
  );
  it.each([
    "<h3>Course Lecturer(s)</h3><p>MARKER</p>",
    "<h3>Course Lecturer(s)</h3><table><tr><td><h3>Name</h3></td></tr><tr><td>MARKER</td></tr></table>",
    "<table><tr><td><h3>Unknown</h3></td></tr><tr><td>MARKER</td></tr></table>",
    "<table><tr><td><h2>Unrelated</h2></td></tr></table><h3>Unknown</h3><p>MARKER</p>",
    "<h3>Unknown</h3><table><tr><td><h2>Name</h2></td></tr></table><p>MARKER</p>",
    "<h3>Unknown subdivision</h3><div><h4>Other</h4><p>MARKER</p></div>",
    "<h3>Details</h3><p>Only on request from MARKER.</p>",
    "<h3>On request</h3><p>MARKER</p>",
    "<h3>Only if approved by MARKER</h3><p>English</p>",
    "<h3>Unknown division</h3><p>Teaching language: MARKER</p>",
    "<h3>Teaching language contact</h3><p>MARKER</p>",
    '<h3>Unverified</h3><p class="course-code b-detail__abstract">MARKER</p>',
    "<h3>Unknown</h3><h4>On request</h4><p>MARKER</p>",
  ])("withholds unverified subsection %s from all evidence", async (html) => {
    const sample = (name: string) =>
      input(english, offer + html.replace("MARKER", name));
    const first = sample("StaffMarkerA Fictitious");
    const second = sample("StaffMarkerB Fictitious");
    const result = await extractDocument(first, extractionProfile);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:unlocatable_evidence",
    );
    expect(JSON.stringify(result.fragments)).not.toContain("StaffMarker");
    expect(JSON.stringify(result.document)).not.toContain("StaffMarker");
    const projection = await normalizer.normalize(first);
    expect(projection).not.toContain("StaffMarker");
    expect(projection).toContain("unlocatable_evidence");
    const a = await computeFingerprints(first, normalizer);
    const b = await computeFingerprints(second, normalizer);
    const clean = await computeFingerprints(input(english, offer), normalizer);
    expect(a.fileSha256).not.toBe(b.fileSha256);
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
    expect(a.normalizedTextSha256).not.toBe(clean.normalizedTextSha256);
  });

  const knownRole =
    connector === brnoFitConnector
      ? "Course Guarantor"
      : connector === polimiConnector
        ? "Titolare (Co-titolari)"
        : "Chair of the Programme Board";
  it("compares a sibling language chapter instead of dropping a contradictory offer", async () => {
    const source = input(
      english,
      `<section>${offer}</section>
      <section><h3>Teaching language</h3><p>${other}</p></section>`,
    );
    const result = await extractDocument(source, extractionProfile);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:conflicting_values",
    );
    expect(evidence(result)).toContain(other);
  });
  it.each(["Lecturers", knownRole])(
    "still excludes %s without losing the offer",
    async (role) => {
      const source = input(
        english,
        `${offer}<h3>${role}</h3><p>StaffMarkerA Fictitious</p>`,
      );
      const result = await extractDocument(source, extractionProfile);
      expect(result.fields.languages).toEqual(["English"]);
      expect(
        JSON.stringify([result, await normalizer.normalize(source)]),
      ).not.toContain("StaffMarker");
    },
  );

  it("retains a separate reservation after a withheld range", async () => {
    const source = input(
      english,
      `${offer}<h3>Unknown</h3><p>StaffMarkerA Fictitious</p>
        <h3>On request</h3><p>Classes require prior approval.</p>`,
    );
    const result = await extractDocument(source, extractionProfile);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(evidence(result)).toEqual([
      "English",
      connector === polimiConnector ? "Course offered in English." : "English",
      "On request",
      "Classes require prior approval.",
    ]);
    expect(
      JSON.stringify([result, await normalizer.normalize(source)]),
    ).not.toContain("StaffMarker");
  });

  it("protects the language scope revealed by text redaction", async () => {
    const source = input(
      english,
      "<h2>tag@example.invalid Language of instruction</h2><p>English</p><h3>Unknown</h3><p>StaffMarkerA Fictitious</p>",
    );
    const result = await extractDocument(source, extractionProfile);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(
      JSON.stringify([result, await normalizer.normalize(source)]),
    ).not.toContain("StaffMarker");
  });
});

it("preserves the independent AGH syllabus contract for a nested heading", async () => {
  const source = card(
    false,
    english,
    `${heading}<p>English</p><h3>Details</h3><p>Only on request.</p>`,
  );
  const result = await extractDocument(source, aghConnector.extractionProfile);
  expect(result.extractorVersion).toBe("rules@1.0.0+agh-sylabus-html@1.4.2");
  expect(result.fields.languages).toEqual(["English"]);
  expect(result.qualityReport.needsReview).toBe(false);
  expect(evidence(result)).toEqual(["English"]);
  expect(
    await computeFingerprints(source, aghConnector.normalizer),
  ).toMatchObject({
    normalizerVersion: "agh-sylabus-html-norm@1.3.1",
    normalizedTextSha256:
      "0faf52a4367cf59ca25a0f4f1ffd9ea605e5a60d657a1914e60513511481e67e",
  });
});

it("keeps conflicting labelled periods distinct from the same words in a heading in FU-10", async () => {
  const { extractionProfile, normalizer } = lodzConnector;
  const rows = english + row("Period", "Semester 3");
  const second = "Semester: Semester 4";
  const labelled = card(false, rows, `<p>${second}</p>`);
  const title = card(false, rows, `<h2>${second}</h2>`);
  const conflict = await extractDocument(labelled, extractionProfile);
  expect(conflict.fields.languages).toEqual(["English"]);
  expect(conflict.fields.period).toBeNull();
  expect(conflict.qualityReport.reasons).toContain(
    "doubtful:period:conflicting_values",
  );
  expect(
    conflict.fragments.filter((f) => f.field === "period").map((f) => f.text),
  ).toEqual(["Semester 3", "Semester 4"]);
  const original = await computeFingerprints(title, normalizer);
  const changed = await computeFingerprints(labelled, normalizer);
  expect(original.normalizerVersion).toBe(normalizer.version);
  expect(changed.normalizerVersion).toBe(normalizer.version);
  expect(changed.normalizedTextSha256).not.toBe(original.normalizedTextSha256);
});

const independentBlocks = [
  ["language first", "<section>OFFER</section><section>OTHER</section>"],
  ["language last", "<section>OTHER</section><section>OFFER</section>"],
  [
    "nested siblings",
    "<article><section><div>OFFER</div></section><section><div>OTHER</div></section></article>",
  ],
  ["nested language", "<section><article>OFFER</article>OTHER</section>"],
  ["sibling blocks", "<div>OFFER</div><div>OTHER</div>"],
] as const;

describe("FU-10 period coverage across language boundaries", () => {
  const { extractionProfile, normalizer } = lodzConnector;
  const rows = english + row("Period", "Semester 3");
  const offer = `${heading}<p>English</p>`;
  it.each([
    "<p>Semester: Semester 4</p>",
    "<div>Semester: Semester 4<h3>Unknown</h3><p>StaffMarkerB Fictitious</p></div>",
  ])(
    "retains an anonymous period without releasing a later subsection %s",
    async (peer) => {
      const source = card(
        false,
        rows,
        `<section>${offer}<h3>Unknown</h3><p>StaffMarkerA Fictitious</p></section><section>${peer}</section>`,
      );
      const result = await extractDocument(source, extractionProfile);
      expect(result.fields.period).toBeNull();
      expect(result.qualityReport.reasons).toContain(
        "doubtful:period:conflicting_values",
      );
      expect(
        result.fragments.filter((f) => f.field === "period").map((f) => f.text),
      ).toEqual(["Semester 3", "Semester 4"]);
      expect(
        JSON.stringify([result, await normalizer.normalize(source)]),
      ).not.toContain("StaffMarker");
    },
  );
  it.each(independentBlocks)(
    "compares both declarations with %s",
    async (_, layout) => {
      const sample = (n: number) =>
        card(
          false,
          rows,
          layout
            .replace("OFFER", offer)
            .replace(
              "OTHER",
              `<h3>Study period</h3><p>Semester: Semester ${n}</p>`,
            ),
        );
      const source = sample(4);
      const result = await extractDocument(source, extractionProfile);
      expect(result.fields.period).toBeNull();
      expect(result.fields.languages).toEqual(["English"]);
      expect(result.qualityReport.reasons).toEqual([
        "doubtful:period:conflicting_values",
      ]);
      const quotes = result.fragments.filter((f) => f.field === "period");
      expect(quotes.map((f) => f.text)).toEqual(["Semester 3", "Semester 4"]);
      for (const { locator, text } of quotes) {
        expect(locator.selector).toBeTruthy();
        expect(
          result.document.sections
            .find((s) => s.heading === locator.section)
            ?.text.slice(locator.startOffset, locator.endOffset),
        ).toBe(text);
      }
      const same = sample(3);
      expect(
        (await extractDocument(same, extractionProfile)).fields.period,
      ).toBe("Semester 3");
      const a = await computeFingerprints(source, normalizer);
      const b = await computeFingerprints(sample(5), normalizer);
      expect(a.normalizerVersion).toBe(normalizer.version);
      expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
    },
  );

  it.each([
    `<table>${row("Period", "Semester 4")}</table>`,
    "<dl><dt>Semester</dt><dd>Semester 4</dd></dl>",
  ])(
    "separates a structured period from the preceding free heading %s",
    async (block) => {
      const source = card(
        false,
        rows,
        `<section>${offer}</section>
      <section><h4>StaffMarkerA Fictitious</h4>${block}</section>`,
      );
      const result = await extractDocument(source, extractionProfile);
      expect(result.fields.period).toBeNull();
      expect(result.qualityReport.reasons).toEqual([
        "doubtful:period:conflicting_values",
      ]);
      expect(
        result.fragments.filter((f) => f.field === "period").map((f) => f.text),
      ).toEqual(["Semester 3", "Semester 4"]);
      expect(
        JSON.stringify([result, await normalizer.normalize(source)]),
      ).not.toContain("StaffMarker");
    },
  );
  it.each([
    "<h3>Study period</h3><p>Semester: MARKER</p>",
    `<section><h3>Course Lecturer(s)</h3><table>${row("Period", "MARKER")}</table></section>`,
    "<h3>Unknown</h3><div><h4>Study period</h4><dl><dt>Semester</dt><dd>MARKER</dd></dl></div>",
  ])(
    "withholds the period if redaction interrupted comparison %s",
    async (html) => {
      const sample = (value: string) =>
        card(
          false,
          rows,
          `<section>${offer}${html.replace("MARKER", value)}</section>`,
        );
      const source = sample("Semester 4");
      const result = await extractDocument(source, extractionProfile);
      expect(result.fields.period).toBeNull();
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:period:unlocatable_evidence",
      );
      expect(
        result.fragments.filter((f) => f.field === "period").map((f) => f.text),
      ).toEqual(["Semester 3"]);
      const other = sample("StaffMarkerA Fictitious");
      expect(
        JSON.stringify([
          result,
          await normalizer.normalize(source),
          await extractDocument(other, extractionProfile),
          await normalizer.normalize(other),
        ]),
      ).not.toMatch(/Semester 4|StaffMarker/);
      const a = await computeFingerprints(source, normalizer);
      const b = await computeFingerprints(other, normalizer);
      expect(a.normalizerVersion).toBe(`${normalizer.version}+partial`);
      expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
    },
  );
  it("does not confirm the surviving period after a known staff section is removed", async () => {
    const source = card(
      false,
      rows,
      `<section>${offer}<h3>Lecturers</h3><p>Semester: StaffMarkerA Fictitious</p></section>`,
    );
    const result = await extractDocument(source, extractionProfile);
    expect(result.fields.period).toBeNull();
    expect(result.qualityReport.reasons).toContain(
      "doubtful:period:unlocatable_evidence",
    );
    expect(
      JSON.stringify([result, await normalizer.normalize(source)]),
    ).not.toContain("StaffMarker");
  });
});

describe("FU-09 language evidence", () => {
  const { extractionProfile, normalizer } = polimiConnector;
  const acrossColumns = (value: string) =>
    `<tr><td colspan="2">${value}</td></tr>`;
  it("keeps an entirely withheld programme independent of the file hash", async () => {
    const sample = (name: string) =>
      computeFingerprints(
        {
          ...card(true, ""),
          bytes: Buffer.from(`<main><table>
          <tr><th>Programme</th><th>Course</th><th>Unknown</th></tr>
          <tr><td>Programme A</td><td>045678 - Other</td><td>${name}</td></tr>
        </table></main>`),
        },
        normalizer,
      );
    const a = await sample("StaffMarkerA Fictitious");
    const b = await sample("StaffMarkerB Fictitious");
    expect(a.fileSha256).not.toBe(b.fileSha256);
    expect(a.normalizerVersion).toBe(`${normalizer.version}+partial`);
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
  });
  const programmeHeader = "<tr><th>Programme</th><th>Course</th></tr>";
  const resumedProgramme =
    programmeHeader +
    "<tr><td>Programme X</td><td>045678 - Synthetic Logic</td></tr>";
  const staffBlocks = [
    acrossColumns("<h3>Course staff</h3>") + acrossColumns("MARKER"),
    acrossColumns("<div><h4><span>Faculty contacts</span></h4></div>") +
      row("Label", "MARKER"),
  ];
  const probeProgramme = async (rows: string) => {
    const plan = `<section><div><table><tbody>${programmeHeader}
        ${rows}</tbody></table></div></section>`;
    const declaration = `<section>${international}<p>Course offered in English.</p>
        <h3>Course Lecturer(s)</h3><p>StaffMarkerA Fictitious</p></section>`;
    const source = card(true, english, declaration + plan);
    const result = await extractDocument(source, extractionProfile);
    const text = await normalizer.normalize(source);
    expect(JSON.stringify([result, text])).not.toMatch(
      /StaffMarker|example.invalid/,
    );
    expect(evidence(result)).toEqual(["English", "Course offered in English."]);
    const fp = await computeFingerprints(source, normalizer);
    expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
    return { result, text, fp };
  };
  it.each(staffBlocks)(
    "withholds a note while the staff block remains open %s",
    async (block) => {
      const checkScope = async (previous: string) => {
        const sample = async (note: string, marker: string) => {
          const rows = block.replace("MARKER", marker) + row("Note", note);
          const { result, text, fp } = await probeProgramme(previous + rows);
          expect(JSON.stringify(result)).not.toMatch(
            /Initial plan|Alpha plan|Beta plan/,
          );
          expect(text).not.toContain(note);
          if (previous) expect(text).toContain("Note: Initial plan");
          return { text, ...fp };
        };
        const a = await sample("Alpha plan", "StaffMarkerB");
        const renamed = await sample("Alpha plan", "StaffMarkerC");
        const changed = await sample("Beta plan", "StaffMarkerB");
        for (const other of [renamed, changed]) {
          expect(other.fileSha256).not.toBe(a.fileSha256);
          expect(other.normalizedTextSha256).toBe(a.normalizedTextSha256);
          expect(other.text).toBe(a.text);
        }
        return a.normalizedTextSha256;
      };
      const original = await checkScope("");
      expect(await checkScope(row("Note", "Initial plan"))).not.toBe(original);
    },
  );
  it.each([
    ...staffBlocks,
    acrossColumns("<span>Unknown</span>") +
      acrossColumns("<span>MARKER</span>"),
    acrossColumns("Unknown") + row("Note", "MARKER"),
    `<tr><th colspan="2">Unknown</th></tr>${row("Note", "MARKER")}`,
    `<tr><td><h3>Unknown</h3></td><td></td></tr>${row("Note", "MARKER")}`,
    row("Note", '<a href="mailto:synthetic@example.invalid">MARKER</a>'),
    acrossColumns("<h3>Unknown</h3>") + row("Note", "MARKER"),
    row("Teaching language contact", "MARKER"),
    row("Note", "<span>Undetermined</span><span>MARKER</span>"),
    acrossColumns("<span>Unverified</span>") +
      "<tr><td>First</td><td>MARKER</td></tr>",
    row("<span>Unverified</span>", "MARKER"),
    row("Note", "<div><h3>Unknown</h3><span>MARKER</span></div>"),
    row("Note", "<table><tr><th>Unknown</th><td>MARKER</td></tr></table>"),
    '<tr><th rowspan="2">Unknown</th><td>First</td></tr><tr><td>MARKER</td></tr>',
    "<tr><td><h3>Unknown</h3></td><td>MARKER</td></tr>",
    acrossColumns("<h3>Unknown</h3><p>MARKER</p>"),
    acrossColumns("<h3>Unknown</h3>") + acrossColumns("MARKER@example.invalid"),
  ])("isolates unverified records within a programme %s", async (block) => {
    const probe = async (before: boolean, note: string, marker: string) => {
      const clean = row("Note", note);
      const privateRows = block.replace("MARKER", marker);
      const resume = staffBlocks.includes(block) ? resumedProgramme : "";
      const { result, text, fp } = await probeProgramme(
        before ? clean + privateRows : privateRows + resume + clean,
      );
      if (!before && resume) expect(text).toContain("045678 - Synthetic Logic");
      expect(JSON.stringify(result)).not.toContain(note);
      expect(text).toContain(`Note: ${note}`);
      expect(text?.split("\n").at(-1)).not.toContain(note);
      return fp;
    };
    for (const before of [true, false]) {
      const a = await probe(before, "Alpha plan", "StaffMarkerB");
      const b = await probe(before, "Alpha plan", "StaffMarkerC");
      const c = await probe(before, "Beta plan", "StaffMarkerB");
      expect(a.fileSha256).not.toBe(b.fileSha256);
      expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
      expect(a.normalizedTextSha256).not.toBe(c.normalizedTextSha256);
    }
  });
  it.each([true, false])(
    "keeps a numbered record separate from a continuation after the plan (reversed: %s)",
    async (reversed) => {
      const sample = async (name: string, course: string) => {
        const cells = (programme: string, course: string, tag: string) => {
          const columns = reversed ? [course, programme] : [programme, course];
          return `<tr>${columns.map((text) => `<${tag}>${text}</${tag}>`).join("")}</tr>`;
        };
        const plan = `<table><tbody>${cells("Programme", "Course", "th")}
          ${cells("Plan A", `<span>045678 - ${course}</span>`, "td")}
          ${acrossColumns("<div><h3>Unknown</h3></div>")}</tbody></table>`;
        const source = card(
          true,
          english,
          `<section>${plan}</section><div>${name} Fictitious</div>`,
        );
        const projection = await normalizer.normalize(source);
        const result = await extractDocument(source, extractionProfile);
        expect(projection).toContain(course);
        expect(JSON.stringify([result, projection])).not.toContain(
          "StaffMarker",
        );
        expect(JSON.stringify(result)).not.toContain(course);
        const fp = await computeFingerprints(source, normalizer);
        expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
        return fp.normalizedTextSha256;
      };
      const alpha = await sample("StaffMarkerA", "Synthetic alpha");
      expect(await sample("StaffMarkerB", "Synthetic alpha")).toBe(alpha);
      expect(await sample("StaffMarkerA", "Synthetic beta")).not.toBe(alpha);
    },
  );
  it("does not choose between repeated labels after a private continuation", async () => {
    const sample = async (value: string) => {
      const source = card(
        true,
        english,
        `<table><tr><th>Programme</th><th>Course</th></tr>
          ${row("Note", "Initial plan")}
          ${acrossColumns("<h3>Unverified</h3>")}${acrossColumns("<p>More</p>")}
          ${row("Note", value)}${row("Note", "Second value")}
         </table>`,
      );
      const projection = await normalizer.normalize(source);
      expect(projection).toContain("Initial plan");
      expect(projection).not.toContain("StaffMarker");
      const fp = await computeFingerprints(source, normalizer);
      expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
      return fp.normalizedTextSha256;
    };
    expect(await sample("StaffMarkerA Fictitious")).toBe(
      await sample("StaffMarkerB Fictitious"),
    );
  });
  it("does not restore a programme inside the private range", async () => {
    const sample = (value: string) =>
      card(
        true,
        english,
        `<section>${international}<p>Course offered in English.</p>
        <h3>Unverified</h3><table><tr><th>Programme</th><th>Course</th></tr>
        ${row("Note", value)}</table></section>`,
      );
    const source = sample("StaffMarkerA Fictitious");
    const projection = await normalizer.normalize(source);
    expect(projection).not.toContain("StaffMarker");
    const a = await computeFingerprints(source, normalizer);
    const b = await computeFingerprints(
      sample("StaffMarkerB Fictitious"),
      normalizer,
    );
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
    expect(a.normalizerVersion).toBe(`${normalizer.version}+partial`);
  });
  it.each([
    ...independentBlocks,
    [
      "headed plan",
      "<section>OFFER</section><section><h3>Plans</h3>OTHER</section>",
    ] as const,
  ])(
    "retains only clean programme text in AR-13 with %s",
    async (_, layout) => {
      const sample = (plan: string, marker: string) =>
        card(
          true,
          english,
          layout
            .replace(
              "OFFER",
              `${international}<p>Course offered in English.</p><h3>Course Lecturer(s)</h3><p>${marker} Fictitious</p>`,
            )
            .replace(
              "OTHER",
              `<table><tbody><tr><th>Programme</th><th>Course</th></tr>${row("Note", plan)}${row("Contact", "staff@example.invalid")}</tbody></table>`,
            ),
        );
      const source = sample("Alpha plan", "StaffMarkerA");
      const result = await extractDocument(source, extractionProfile);
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:unlocatable_evidence",
      );
      expect(JSON.stringify(result)).not.toMatch(
        /Alpha plan|Programme|StaffMarker|example.invalid/,
      );
      const projection = await normalizer.normalize(source);
      expect(projection).toContain("Note: Alpha plan");
      expect(projection).not.toMatch(/StaffMarker|example.invalid/);
      const a = await computeFingerprints(source, normalizer);
      const b = await computeFingerprints(
        sample("Beta plan", "StaffMarkerA"),
        normalizer,
      );
      const c = await computeFingerprints(
        sample("Alpha plan", "StaffMarkerB"),
        normalizer,
      );
      expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
      expect(a.normalizedTextSha256).toBe(c.normalizedTextSha256);
    },
  );
  it.each([true, false])(
    "keeps a programme in a sibling of a nested staff block (staff first: %s)",
    async (first) => {
      const sample = (value: string) => {
        const staff =
          "<section><h3>Course Lecturer(s)</h3><p>StaffMarkerA Fictitious</p></section>";
        const continuation = first ? "<p>StaffMarkerB Fictitious</p>" : "";
        const plan = `<section>${continuation}<table><tr><th>Programme</th><th>Course</th></tr>${row("Note", value)}</table></section>`;
        return card(
          true,
          english,
          `<section>${international}<p>Course offered in English.</p>${first ? staff + plan : plan + staff}</section>`,
        );
      };
      const source = sample("Alpha plan");
      const result = await extractDocument(source, extractionProfile);
      const projection = await normalizer.normalize(source);
      expect(projection).toContain("Note: Alpha plan");
      expect(JSON.stringify(result)).not.toContain("Alpha plan");
      expect(JSON.stringify([result, projection])).not.toContain("StaffMarker");
      const a = await computeFingerprints(source, normalizer);
      const b = await computeFingerprints(sample("Beta plan"), normalizer);
      expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
    },
  );
  it.each([
    [heading, "English"],
    [international, "Course offered in English."],
  ])(
    "distinguishes plan text from a condition under %s",
    async (title, language) => {
      const prefix = `${title}<p>${language}</p>`;
      const plan = (note: string) =>
        card(
          true,
          english,
          prefix +
            `<table><tbody><tr><th>Programme</th><th>Course</th></tr>${row("Note", note)}</tbody></table>`,
        );
      const table = plan("Only on request");
      const paragraphs = card(
        true,
        english,
        `${prefix}<p>Programme: Course</p><p>Note: Only on request</p>`,
      );
      const confirmed = await extractDocument(table, extractionProfile);
      const conditional = await extractDocument(paragraphs, extractionProfile);
      expect(confirmed.fields.languages).toEqual(["English"]);
      expect(confirmed.qualityReport.needsReview).toBe(false);
      expect(evidence(confirmed)).toEqual(["English", language]);
      expect(conditional.fields.languages).toEqual([]);
      expect(conditional.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(evidence(conditional)).toEqual([
        "English",
        `${language}\nProgramme: Course\nNote: Only on request`,
      ]);
      const a = await computeFingerprints(table, normalizer);
      const b = await computeFingerprints(paragraphs, normalizer);
      expect(a.fileSha256).not.toBe(b.fileSha256);
      expect(a.normalizerVersion).toBe(normalizer.version);
      expect(b.normalizerVersion).toBe(normalizer.version);
      expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
      const text = await normalizer.normalize(table);
      expect(text).toContain("Programme: Course\nNote: Only on request");
      expect(text).toContain(
        JSON.stringify({
          field: "languages",
          value: "English",
          reasons: [],
          citations: evidence(confirmed),
        }),
      );
      const changed = await computeFingerprints(
        plan("Changed plan"),
        normalizer,
      );
      expect(changed.normalizedTextSha256).not.toBe(a.normalizedTextSha256);
    },
  );
  it("keeps dynamic print dates out of both the text and the declaration evidence", async () => {
    const dated = (day: string) =>
      card(
        true,
        english,
        `<h2>Information in English to support internationalization</h2>
        <p>Course offered in English. Print date: ${day}/12/2026</p>`,
      );
    const first = await computeFingerprints(dated("01"), normalizer);
    const second = await computeFingerprints(dated("02"), normalizer);
    expect(first.fileSha256).not.toBe(second.fileSha256);
    expect(first.normalizedTextSha256).toBe(second.normalizedTextSha256);
    const plain = card(
      true,
      english,
      `${international}<p>Course offered in English.</p>`,
    );
    expect(first.normalizedTextSha256).toBe(
      (await computeFingerprints(plain, normalizer)).normalizedTextSha256,
    );
    const result = await extractDocument(dated("01"), extractionProfile);
    expect(result.fields.languages).toEqual(["English"]);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(await normalizer.normalize(dated("01"))).not.toContain("01/12/2026");
  });
  it.each([
    heading,
    '<table><tr><td class="TitleInfoCard">Information in English to support internationalization</td></tr></table>',
  ])("detects removal of a value row under %s", async (title) => {
    const source = card(
      true,
      english,
      title +
        "<table><tr><td>Course offered in Italian on request: staff@example.invalid</td></tr></table>",
    );
    const result = await extractDocument(source, extractionProfile);
    expect(result.fields.languages).toEqual([]);
    expect(evidence(result)).toEqual(["English"]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:unlocatable_evidence",
    );
    const projection = await normalizer.normalizeForCapture?.(source);
    expect(projection?.partial).toBe(true);
    expect(JSON.stringify([result, projection])).not.toMatch(
      /Italian|example\.invalid/,
    );
  });
  it("keeps a completely withdrawn language row out of the normalized hash", async () => {
    const fingerprints = await Promise.all(
      ["first", "second"].map((marker) =>
        computeFingerprints(
          {
            ...card(true, ""),
            bytes: Buffer.from(
              `<table>${row("Teaching language", `English: ${marker}@example.invalid`)}</table>`,
            ),
          },
          normalizer,
        ),
      ),
    );
    const [first, second] = fingerprints;
    expect(first?.fileSha256).not.toBe(second?.fileSha256);
    expect(first?.normalizedTextSha256).toBe(second?.normalizedTextSha256);
    for (const fp of fingerprints)
      expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
  });
  it.each(["same", "separate", "alternating"])(
    "marks a loss in a %s table without fingerprinting the withdrawn value",
    async (kind) => {
      const input = (value: string) => {
        const second =
          kind === "alternating"
            ? `<tr><td>Period</td><td>Autumn</td><td>Teaching language</td><td>${value}</td></tr>`
            : row("Language of instruction", value);
        return kind === "separate"
          ? card(true, english, `<table>${second}</table>`)
          : card(true, english + second);
      };
      const intact = await extractDocument(
        input("Italian only on request"),
        extractionProfile,
      );
      expect(intact.fields.languages).toEqual([]);
      expect(evidence(intact)).toEqual(["English", "Italian only on request"]);
      const control = await computeFingerprints(
        card(true, english),
        normalizer,
      );
      expect(control.normalizerVersion).toBe(normalizer.version);
      for (const value of [
        "Italian only on request: staff@example.invalid",
        "WITHHELD: another@example.invalid",
      ]) {
        const source = input(value);
        const result = await extractDocument(source, extractionProfile);
        const projection = await normalizer.normalize(source);
        const fp = await computeFingerprints(source, normalizer);
        expect(JSON.stringify([result, projection])).not.toMatch(
          /Italian|WITHHELD|example\.invalid/,
        );
        expect(evidence(result)).toEqual(["English"]);
        expect(result.fields.languages).toEqual([]);
        expect(result.qualityReport.needsReview).toBe(true);
        expect(result.qualityReport.reasons).toContain(
          "doubtful:languages:unlocatable_evidence",
        );
        expect(fp.normalizedTextSha256).toBe(control.normalizedTextSha256);
        expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
      }
    },
  );
  it("does not mistake an unrelated contact for a language declaration", async () => {
    const source = card(
      true,
      english + row("Contact", "staff@example.invalid"),
    );
    const result = await extractDocument(source, extractionProfile);
    expect(result.fields.languages).toEqual(["English"]);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(
      (await computeFingerprints(source, normalizer)).normalizerVersion,
    ).toBe(normalizer.version);
  });
});

describe("FU-03 · Brno FIT conditional language", () => {
  it.each([
    "English if requested",
    "English on request",
    "English upon request",
    "English if required",
    "English, if necessary",
    "English at request",
  ])(
    "flags conditional language declaration %j for review without asserting it",
    async (rawLanguage) => {
      const html = `<html><body><main>
        <h1>Synthetic Algorithms</h1>
        <table>
          <tr><th>Abbreviation</th><td>IALe</td></tr>
          <tr><th>Credits</th><td>5 credits</td></tr>
          <tr><th>Semester</th><td>Winter</td></tr>
          <tr><th>Language of instruction</th><td>${rawLanguage}</td></tr>
        </table>
        <h2>Syllabus</h2>
        <p>Graph algorithms and shortest paths.</p>
      </main></body></html>`;

      const extracted = await extractDocument(
        { bytes: Buffer.from(html), contentType: "text/html; charset=utf-8" },
        brnoFitExtractionProfile,
      );

      expect(extracted.extractorVersion).toBe(
        "rules@1.0.0+brno-fit-html@1.1.18",
      );
      expect(brnoFitConnector.normalizer.version).toBe(
        "brno-fit-html-norm@1.1.18",
      );
      expect(extracted.fields.languages).toEqual([]);
      expect(extracted.qualityReport.needsReview).toBe(true);
      expect(extracted.qualityReport.doubtfulFields).toContainEqual({
        field: "languages",
        reason: "conditional_language",
      });
      expect(extracted.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      const languageFragments = extracted.fragments.filter(
        (fragment) => fragment.field === "languages",
      );
      expect(languageFragments).toHaveLength(1);
      expect(languageFragments[0]?.text).toBe(rawLanguage);
    },
  );
});
