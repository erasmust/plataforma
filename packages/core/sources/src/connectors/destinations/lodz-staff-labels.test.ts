import { parse } from "node-html-parser";
import { parse as parseHtml, serialize } from "parse5";
import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import type { ExtractionOutput } from "../../extraction/types.ts";
import { computeFingerprints } from "../../normalizer.ts";
import {
  AGH_CONNECTOR_ID,
  AGH_NORMALIZER_VERSION,
  aghConnector,
  aghExtractionProfile,
  LODZ_CONNECTOR_ID,
  LODZ_NORMALIZER_VERSION,
  lodzConnector,
  lodzExtractionProfile,
} from "./sylabus-pl.ts";

const utf8 = (html: string) => new TextEncoder().encode(html);

const lodzInput = (html: string) => ({
  bytes: utf8(html),
  contentType: "text/html; charset=utf-8",
  url: "https://sylabus.p.lodz.pl/en/document/synthetic-guide.html",
});

function allSerializedSections(output: ExtractionOutput): string {
  return output.document.sections
    .map((section) =>
      [
        section.heading ?? "",
        section.path.join(" > "),
        section.text,
        ...section.pairs.map((pair) => `${pair.label}: ${pair.value}`),
      ].join("\n"),
    )
    .join("\n\n");
}

function allFragmentText(output: ExtractionOutput): string {
  return output.fragments
    .map((fragment) => `${fragment.locator.section ?? ""}\n${fragment.text}`)
    .join("\n\n");
}

function assertStaffExcluded(
  extraction: ExtractionOutput,
  normalized: string | null,
  markers: readonly string[],
) {
  expect(normalized).not.toBeNull();
  const sectionsText = allSerializedSections(extraction);
  const fragmentsText = allFragmentText(extraction);
  const fullPayload = JSON.stringify(extraction);

  for (const marker of markers) {
    expect(sectionsText).not.toContain(marker);
    expect(fragmentsText).not.toContain(marker);
    expect(fullPayload).not.toContain(marker);
    expect(normalized).not.toContain(marker);
  }
}

describe("FU-10 · Lodz academic responsibility staff labels", () => {
  it("keeps an empty ambiguous projection partial and independent of withheld names", async () => {
    const capture = (name: string) =>
      computeFingerprints(
        lodzInput(
          `<html><body><main><p>Lecturer: 1. STAFF</p><p>2. ${name}</p></main></body></html>`,
        ),
        lodzConnector.normalizer,
      );
    const first = await capture("MARKER");
    const second = await capture("ANOTHER");
    expect(first.fileSha256).not.toBe(second.fileSha256);
    expect(first.normalizerVersion).toBe(`${LODZ_NORMALIZER_VERSION}+partial`);
    expect(second.normalizedTextSha256).toBe(first.normalizedTextSha256);
  });
  it("bumps only FU-10 extractor and normalizer versions while preserving FU-07 untouched", async () => {
    expect(lodzExtractionProfile.profileId).toBe(LODZ_CONNECTOR_ID);
    expect(lodzExtractionProfile.version).toBe("1.3.14");
    expect(LODZ_NORMALIZER_VERSION).toBe("lodz-sylabus-html-norm@1.3.14");
    expect(lodzConnector.normalizer.version).toBe(
      "lodz-sylabus-html-norm@1.3.14",
    );

    const sample = lodzInput(`<html><body><main>
      <div class="syllabus-name">Synthetic Distributed Storage</div>
      <dl>
        <dt>Course code</dt><dd>S02-CSC-1SO-00101-00</dd>
        <dt>Total ECTS points</dt><dd>5</dd>
        <dt>Period</dt><dd>Semester 4</dd>
        <dt>Language of instruction</dt><dd>English</dd>
      </dl>
      <h2>Course contents</h2>
      <p>Partitioning, replication protocols and failure detection.</p>
    </main></body></html>`);

    const lodzExtraction = await extractDocument(sample, lodzExtractionProfile);
    expect(lodzExtraction.extractorVersion).toBe(
      "rules@1.0.0+lodz-sylabus-html@1.3.14",
    );

    // FU-07 (AGH) must remain completely unchanged.
    expect(aghExtractionProfile.profileId).toBe(AGH_CONNECTOR_ID);
    expect(aghExtractionProfile.version).toBe("1.4.2");
    expect(AGH_NORMALIZER_VERSION).toBe("agh-sylabus-html-norm@1.3.1");
    expect(aghConnector.normalizer.version).toBe("agh-sylabus-html-norm@1.3.1");
    expect(aghExtractionProfile.pii?.inlineLinePatterns).toBeUndefined();
    expect(
      aghExtractionProfile.pii?.htmlStructuredInlineFields,
    ).toBeUndefined();
    expect(lodzExtractionProfile.pii?.htmlStructuredInlineFields).toBe(true);
    expect(aghExtractionProfile.pii?.htmlStaffLists).toBeUndefined();
    expect(lodzExtractionProfile.pii?.htmlStaffLists).toBe(true);

    const aghGuide = {
      bytes: utf8(`<html><body><main>
        <div class="syllabus-name">Synthetic AGH Systems</div>
        <dl>
          <dt>Course code</dt><dd>ECSCS.Ii1.09001.26</dd>
          <dt>Lecture languages</dt><dd>English</dd>
          <dt>Course coordinator</dt><dd>SYNTHETIC-AGH-STAFF</dd>
        </dl>
        <table><tr>
          <td><div class="row_header">Period</div><div>Semester 2</div></td>
          <td><div class="row_header">Number of ECTS credits</div><div>5</div></td>
        </tr></table>
        <h2>Program content</h2>
        <p>Memory models, scheduling and synchronization.</p>
      </main></body></html>`),
      contentType: "text/html; charset=utf-8",
      url: "https://sylabusy.agh.edu.pl/en/document/synthetic.html",
    };

    const aghExtraction = await extractDocument(aghGuide, aghExtractionProfile);
    expect(aghExtraction.extractorVersion).toBe(
      "rules@1.0.0+agh-sylabus-html@1.4.2",
    );
    expect(aghExtraction.fields.contents).toContain(
      "Memory models, scheduling and synchronization.",
    );
    expect(aghExtraction.fields.period).toBe("Semester 2");
    expect(JSON.stringify(aghExtraction)).not.toContain("SYNTHETIC-AGH-STAFF");
  });

  it.each([
    [
      "heading section adjacent to Contents - detailed selection",
      (marker: string) => `
        <div class="table-responsive">
          <span class="cc-table-header">Contents - detailed selection</span>
          <table>
            <tr><th>no.</th><th>Contents - detailed selection</th><th>Outcomes</th></tr>
            <tr><td>1.</td><td>Relational algebra and query plans.</td><td>U1</td></tr>
            <tr><td>2.</td><td>Transactions and MVCC isolation.</td><td>U2</td></tr>
          </table>
        </div>
        <h3>Chair of the Programme Board</h3>
        <p>${marker}</p>
        <div class="table-responsive">
          <span class="cc-table-header">Teaching methods and techniques, passing conditions</span>
          <table><tr><td>Laboratory</td><td>Written project report.</td></tr></table>
        </div>
      `,
      "sections" as const,
    ],
    [
      "cc-table-header custom heading block",
      (marker: string) => `
        <div class="table-responsive">
          <span class="cc-table-header">Contents - detailed selection</span>
          <table>
            <tr><td>1.</td><td>Relational algebra and query plans.</td></tr>
            <tr><td>2.</td><td>Transactions and MVCC isolation.</td></tr>
          </table>
        </div>
        <div class="table-responsive">
          <span class="cc-table-header">Chair of the Programme Board</span>
          <table><tr><td>${marker}</td></tr></table>
        </div>
      `,
      "sections" as const,
    ],
    [
      "definition list inside syllabus section",
      (marker: string) => `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <dl>
          <div>
            <dt>Chair of the Programme Board</dt>
            <dd>${marker}</dd>
          </div>
        </dl>
        <p>Transactions and MVCC isolation.</p>
      `,
      "inlineZones" as const,
    ],
    [
      "two-cell table row inside detailed contents table",
      (marker: string) => `
        <div class="table-responsive">
          <span class="cc-table-header">Contents - detailed selection</span>
          <p>Transactions and MVCC isolation.</p>
          <table>
            <tr><td>1.</td><td>Relational algebra and query plans.</td></tr>
            <tr><td>Chair of the Programme Board</td><td>${marker}</td></tr>
            <tr><td>2.</td><td>Transactions and MVCC isolation.</td></tr>
          </table>
        </div>
      `,
      "inlineZones" as const,
    ],
    [
      "summary row_header cell next to academic fields",
      (marker: string) => `
        <table><tr>
          <td><div class="row_header">Chair of the Programme Board</div><div>${marker}</div></td>
          <td><div class="row_header">Form of verification</div><div>Exam</div></td>
        </tr></table>
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <p>Transactions and MVCC isolation.</p>
      `,
      "inlineZones" as const,
    ],
    [
      "multi-column table header with trailing colon",
      (marker: string) => `
        <h2>Course contents</h2>
        <table>
          <thead>
            <tr><th>Topic</th><th>Chair of the Programme Board:</th><th>Hours</th></tr>
          </thead>
          <tbody>
            <tr><td>Relational algebra and query plans.</td><td>${marker}</td><td>15</td></tr>
            <tr><td>Transactions and MVCC isolation.</td><td>${marker}</td><td>15</td></tr>
          </tbody>
        </table>
      `,
      "tableColumns" as const,
    ],
    [
      "inline colon paragraph between syllabus paragraphs",
      (marker: string) => `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <p>Chair of the Programme Board: ${marker}</p>
        <p>Transactions and MVCC isolation.</p>
      `,
      "inlineZones" as const,
    ],
    [
      "bare label followed by value block between syllabus paragraphs",
      (marker: string) => `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <p>Chair of the Programme Board</p>
        <p>${marker}</p>
        <p>Transactions and MVCC isolation.</p>
      `,
      "inlineZones" as const,
    ],
    [
      "inline strong label and br value between syllabus paragraphs",
      (marker: string) => `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <div><strong>Chair of the Programme Board</strong><br/>${marker}</div>
        <p>Transactions and MVCC isolation.</p>
      `,
      "inlineZones" as const,
    ],
    [
      "trailing signature block after Contents - detailed selection without a new heading",
      (marker: string) => `
        <div class="table-responsive">
          <span class="cc-table-header">Contents - detailed selection</span>
          <table>
            <tr><th>no.</th><th>Contents - detailed selection</th><th>Outcomes</th></tr>
            <tr><td>1.</td><td>Relational algebra and query plans.</td><td>U1</td></tr>
            <tr><td>2.</td><td>Transactions and MVCC isolation.</td><td>U2</td></tr>
          </table>
        </div>
        <div class="syllabus-signature">
          <div>Chair of the Programme Board</div>
          <div>${marker}</div>
        </div>
      `,
      "inlineZones" as const,
    ],
    [
      "single-line space-separated spans without colon",
      (marker: string) => `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <div><span>Chair of the Programme Board</span> <span>${marker}</span></div>
        <p>Transactions and MVCC isolation.</p>
      `,
      "inlineZones" as const,
    ],
  ])(
    "excludes Chair of the Programme Board in %s from sections, syllabus fragments and AR-13",
    async (_caseName, renderBody, expectedCounter) => {
      const buildGuide = (marker: string) =>
        lodzInput(`<html><body><main>
          <div class="syllabus-name">Synthetic Relational Databases</div>
          <h2>Basic information</h2>
          <dl>
            <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
            <dt>Language of instruction</dt><dd>English</dd>
          </dl>
          <table><tr>
            <td><div class="row_header">Period</div><div>Semester 3</div></td>
            <td><div class="row_header">Total ECTS points</div><div>4</div></td>
          </tr></table>
          <h2>Learning outcomes</h2>
          <p>Design third normal form relational schemas.</p>
          ${renderBody(marker)}
        </main></body></html>`);

      const alpha = buildGuide("SYNTHETIC-BOARD-CHAIR-ALPHA");
      const beta = buildGuide("SYNTHETIC-BOARD-CHAIR-BETA");

      const extraction = await extractDocument(alpha, lodzExtractionProfile);
      const normalized = await lodzConnector.normalizer.normalize(alpha);

      assertStaffExcluded(extraction, normalized, [
        "Chair of the Programme Board",
        "SYNTHETIC-BOARD-CHAIR-ALPHA",
      ]);

      expect(extraction.pii.totalRemoved).toBeGreaterThan(0);
      expect(extraction.pii.breakdown[expectedCounter]).toBeGreaterThan(0);
      expect(extraction.qualityReport.needsReview).toBe(false);
      expect(extraction.fields).toMatchObject({
        code: "W02-CSC-1SO-04032-00",
        title: "Synthetic Relational Databases",
        credits: { value: "4", system: "ECTS", raw: "4" },
        period: "Semester 3",
        languages: ["English"],
      });
      expect(extraction.fields.contents).toContain(
        "Relational algebra and query plans.",
      );
      expect(extraction.fields.contents).toContain(
        "Transactions and MVCC isolation.",
      );
      expect(extraction.fields.learningOutcomes).toContain(
        "Design third normal form relational schemas.",
      );

      const contentFragments = extraction.fragments.filter(
        (fragment) => fragment.field === "contents",
      );
      expect(contentFragments.length).toBeGreaterThan(0);
      expect(
        contentFragments.map((fragment) => fragment.text).join("\n"),
      ).toContain("Relational algebra and query plans.");
      expect(
        contentFragments.map((fragment) => fragment.text).join("\n"),
      ).toContain("Transactions and MVCC isolation.");

      const firstFp = await computeFingerprints(
        alpha,
        lodzConnector.normalizer,
      );
      const secondFp = await computeFingerprints(
        beta,
        lodzConnector.normalizer,
      );
      expect(secondFp.fileSha256).not.toBe(firstFp.fileSha256);
      expect(secondFp.normalizedTextSha256).toBe(firstFp.normalizedTextSha256);
    },
  );

  it.each([
    "Chair of the Programme Board",
    "Chair of the Program Board",
    "Chairman of the Programme Board",
    "Chairperson of the Programme Board",
    "Chairwoman of the Program Board",
    "Chair of Programme Board",
    "Chair of the Study Programme Board",
    "Chair of the Programme Council",
    "Head of the Programme Board",
    "Programme Board Chair",
    "Przewodniczący Rady Programowej",
    "Przewodnicząca Rady Programowej",
    "Przewodniczący Rady Kierunku",
    "Przewodnicząca Rady Kierunku",
    "Przewodniczący/a Rady Kierunku",
    "Przewodniczący(a) Rady Programowej",
    "Przewodniczący / Przewodnicząca Rady Kierunku",
    "Przewodniczący Rady Programowej Kierunku",
    "Przewodniczący Rady Programowej Kierunku studiów",
    "Przewodniczący Rady Kierunku studiów",
    "Przewodniczacy Rady Programowej",
    "Chair of the Programme Board / Przewodniczący Rady Programowej",
    "Chair of the Programme Board / Przewodniczący Rady Kierunku",
    "Przewodniczący Rady Kierunku / Chair of the Programme Board",
    "Przewodnicząca Rady Programowej / Chair of the Programme Board",
    "Chair of the Programme Board (Przewodniczący Rady Programowej)",
    "Przewodniczący Rady Kierunku (Chair of the Programme Board)",
    "Chair of the Programme Board - Przewodniczący Rady Programowej",
    "Chair of the Programme Board – Przewodniczący Rady Kierunku",
    "Course coordinator / Koordynator przedmiotu",
    "Person responsible for the course / Osoba odpowiedzialna za przedmiot",
    "Academic teacher / Nauczyciel akademicki",
    "Course instructor(s) / Prowadzący zajęcia",
    "Course Lecturer(s)",
    "Course lecturers",
    "Course Lecturer / Wykładowca",
    "Lecturer(s)",
    "Instructor(s)",
    "Course coordinator(s)",
  ])(
    "strips English, Polish and bilingual label variant %j across heading, table, dl and inline forms",
    async (label) => {
      const markerOne = "SYNTHETIC-MARKER-ONE";
      const markerTwo = "SYNTHETIC-MARKER-TWO";
      const markerThree = "SYNTHETIC-MARKER-THREE";
      const markerFour = "SYNTHETIC-MARKER-FOUR";
      const markerFive = "SYNTHETIC-MARKER-FIVE";

      const buildVariant = (suffix: string) =>
        lodzInput(`<html><body><main>
          <div class="syllabus-name">Synthetic Operating Systems</div>
          <h2>Basic information</h2>
          <dl>
            <dt>Course code</dt><dd>S02-CSC-1SO-00210-00</dd>
            <dt>Language of instruction</dt><dd>English</dd>
            <dt>${label}</dt><dd>${markerOne}-${suffix}<br/>prof. uczelni</dd>
          </dl>
          <table>
            <tr><td>Period</td><td>Semester 2</td></tr>
            <tr><td>Total ECTS points</td><td>5</td></tr>
            <tr><td>${label}</td><td>${markerTwo}-${suffix}<br/>dr hab.</td></tr>
          </table>
          <h2>${label}</h2>
          <p>${markerThree}-${suffix}</p>
          <h2>Course contents</h2>
          <p>Process scheduling and virtual memory paging.</p>
          <p>${label}: ${markerFour}-${suffix}</p>
          <p>${label}</p>
          <p>${markerFive}-${suffix}</p>
          <p>File systems, journaling and I/O schedulers.</p>
          <h2>Learning outcomes</h2>
          <p>Analyze concurrency hazards and deadlock prevention.</p>
        </main></body></html>`);

      const first = buildVariant("A");
      const second = buildVariant("B");

      const extraction = await extractDocument(first, lodzExtractionProfile);
      const normalized = await lodzConnector.normalizer.normalize(first);

      assertStaffExcluded(extraction, normalized, [
        label,
        markerOne,
        markerTwo,
        markerThree,
        markerFour,
        markerFive,
        "prof. uczelni",
        "dr hab.",
      ]);

      expect(extraction.qualityReport.needsReview).toBe(false);
      expect(extraction.fields.code).toBe("S02-CSC-1SO-00210-00");
      expect(extraction.fields.credits).toEqual({
        value: "5",
        system: "ECTS",
        raw: "5",
      });
      expect(extraction.fields.period).toBe("Semester 2");
      expect(extraction.fields.languages).toEqual(["English"]);
      expect(extraction.fields.contents).toContain(
        "Process scheduling and virtual memory paging.",
      );
      expect(extraction.fields.contents).toContain(
        "File systems, journaling and I/O schedulers.",
      );
      expect(extraction.fields.learningOutcomes).toContain(
        "Analyze concurrency hazards and deadlock prevention.",
      );

      const fp1 = await computeFingerprints(first, lodzConnector.normalizer);
      const fp2 = await computeFingerprints(second, lodzConnector.normalizer);
      expect(fp2.fileSha256).not.toBe(fp1.fileSha256);
      expect(fp2.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
    },
  );

  it.each([
    "Chair of the Programme Board / Course coordinator",
    "Chair of the Programme Board (Course coordinator)",
    "Chair of the Programme Board -",
  ])(
    "treats bare label %j as awaiting a next-line value without leaking it or dropping neighboring syllabus text",
    async (label) => {
      const buildGuide = (suffix: string) =>
        lodzInput(`<html><body><main>
          <div class="syllabus-name">Synthetic Relational Databases</div>
          <h2>Basic information</h2>
          <dl>
            <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
            <dt>Language of instruction</dt><dd>English</dd>
          </dl>
          <table><tr>
            <td><div class="row_header">Period</div><div>Semester 3</div></td>
            <td><div class="row_header">Total ECTS points</div><div>4</div></td>
          </tr></table>
          <h2>Learning outcomes</h2>
          <p>Design third normal form relational schemas.</p>
          <h2>Course contents</h2>
          <p>Relational algebra and query plans.</p>
          <p>${label}</p>
          <p>SYNTHETIC-NEXT-LINE-P-${suffix}</p>
          <p>Index structures and join algorithms.</p>
          <div><strong>${label}</strong><br/>SYNTHETIC-NEXT-LINE-BR-${suffix}</div>
          <p>Transactions and MVCC isolation.</p>
        </main></body></html>`);

      const first = buildGuide("ALPHA");
      const second = buildGuide("BETA");

      const extraction = await extractDocument(first, lodzExtractionProfile);
      const normalized = await lodzConnector.normalizer.normalize(first);

      assertStaffExcluded(extraction, normalized, [
        label,
        "SYNTHETIC-NEXT-LINE-P-ALPHA",
        "SYNTHETIC-NEXT-LINE-BR-ALPHA",
      ]);

      expect(extraction.pii.breakdown.inlineZones).toBeGreaterThan(0);
      expect(extraction.qualityReport.needsReview).toBe(false);
      expect(extraction.fields).toMatchObject({
        code: "W02-CSC-1SO-04032-00",
        title: "Synthetic Relational Databases",
        credits: { value: "4", system: "ECTS", raw: "4" },
        period: "Semester 3",
        languages: ["English"],
      });
      expect(extraction.fields.contents).toContain(
        "Relational algebra and query plans.",
      );
      expect(extraction.fields.contents).toContain(
        "Index structures and join algorithms.",
      );
      expect(extraction.fields.contents).toContain(
        "Transactions and MVCC isolation.",
      );
      expect(normalized).toContain("Relational algebra and query plans.");
      expect(normalized).toContain("Index structures and join algorithms.");
      expect(normalized).toContain("Transactions and MVCC isolation.");

      const fp1 = await computeFingerprints(first, lodzConnector.normalizer);
      const fp2 = await computeFingerprints(second, lodzConnector.normalizer);
      expect(fp2.fileSha256).not.toBe(fp1.fileSha256);
      expect(fp2.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
    },
  );

  it.each([
    [
      "dash-separated inline value",
      (marker: string) => `<p>Chair of the Programme Board - ${marker}</p>`,
    ],
    [
      "slash-paired mixed roles with space-separated inline value",
      (marker: string) =>
        `<p>Chair of the Programme Board / Course coordinator ${marker}</p>`,
    ],
    [
      "parenthesized mixed roles with space-separated inline value",
      (marker: string) =>
        `<p>Chair of the Programme Board (Course coordinator) ${marker}</p>`,
    ],
    [
      "Polish Programme Board of the field of study with inline value",
      (marker: string) =>
        `<p>Przewodniczący Rady Programowej Kierunku studiów ${marker}</p>`,
    ],
  ])(
    "strips %s on a single line while preserving the immediately following syllabus paragraph",
    async (_caseName, renderLine) => {
      const buildGuide = (marker: string) =>
        lodzInput(`<html><body><main>
          <div class="syllabus-name">Synthetic Relational Databases</div>
          <h2>Basic information</h2>
          <dl>
            <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
            <dt>Language of instruction</dt><dd>English</dd>
          </dl>
          <table><tr>
            <td><div class="row_header">Period</div><div>Semester 3</div></td>
            <td><div class="row_header">Total ECTS points</div><div>4</div></td>
          </tr></table>
          <h2>Course contents</h2>
          <p>Relational algebra and query plans.</p>
          ${renderLine(marker)}
          <p>Transactions and MVCC isolation.</p>
        </main></body></html>`);

      const first = buildGuide("SYNTHETIC-INLINE-ALPHA");
      const second = buildGuide("SYNTHETIC-INLINE-BETA");

      const extraction = await extractDocument(first, lodzExtractionProfile);
      const normalized = await lodzConnector.normalizer.normalize(first);

      assertStaffExcluded(extraction, normalized, ["SYNTHETIC-INLINE-ALPHA"]);
      expect(extraction.qualityReport.needsReview).toBe(false);
      expect(extraction.fields.contents).toContain(
        "Relational algebra and query plans.",
      );
      expect(extraction.fields.contents).toContain(
        "Transactions and MVCC isolation.",
      );
      expect(normalized).toContain("Period");
      expect(normalized).toContain("Semester 3");
      expect(normalized).toContain("Relational algebra and query plans.");
      expect(normalized).toContain("Transactions and MVCC isolation.");

      const fp1 = await computeFingerprints(first, lodzConnector.normalizer);
      const fp2 = await computeFingerprints(second, lodzConnector.normalizer);
      expect(fp2.fileSha256).not.toBe(fp1.fileSha256);
      expect(fp2.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
    },
  );

  it("preserves representative Lodz syllabus content and lookalike academic phrases around staff fields", async () => {
    const buildRepresentative = (chairMarker: string, pubMarker: string) =>
      lodzInput(`<html><body><main>
        <div class="syllabus-name">Synthetic Computer Architecture and Boards</div>
        <h2>Basic information</h2>
        <dl>
          <dt>Study programme</dt><dd>Computer Science</dd>
          <dt>Organizational unit</dt><dd>Faculty of Electrical, Electronic, Computer and Control Engineering</dd>
          <dt>Course code</dt><dd>S02-CSC-1SO-00088-00</dd>
          <dt>Language of instruction</dt><dd>English</dd>
          <dt>Course coordinator</dt><dd>SYNTHETIC-COORDINATOR</dd>
          <dt>Chair of the Programme Board / Przewodniczący Rady Kierunku</dt><dd>${chairMarker}</dd>
        </dl>
        <table><tr>
          <td><div class="row_header">Period</div><div>Semester 1</div></td>
          <td><div class="row_header">Total ECTS points</div><div>6</div></td>
        </tr></table>
        <h2>Learning outcomes</h2>
        <p>W1: Explain instruction pipelining and embedded board interfacing.</p>
        <p>U1: Verify bus timing on synthetic evaluation boards.</p>
        <h2>Complementary information</h2>
        <div class="table-responsive">
          <span class="cc-table-header">Contents - detailed selection</span>
          <table>
            <tr><th>no.</th><th>Contents - detailed selection</th><th>Outcomes</th></tr>
            <tr><td>1.</td><td>Program content overview and instruction set encoding.</td><td>W1</td></tr>
            <tr><td>2.</td><td>Circuit board layout, memory hierarchy and cache coherence.</td><td>W1, U1</td></tr>
            <tr><td>3.</td><td>The Chair of the Programme Board approves annual curriculum updates (governance case study).</td><td>U1</td></tr>
          </table>
        </div>
        <div class="table-responsive">
          <span class="cc-table-header">Chair of the Programme Board</span>
          <table>
            <tr><td>${chairMarker}</td></tr>
          </table>
        </div>
        <div class="table-responsive">
          <span class="cc-table-header">Teaching methods and techniques, passing conditions</span>
          <table>
            <tr><td>Laboratory</td><td>Continuous grading of lab tasks.</td></tr>
          </table>
        </div>
        <h2>Research and publications</h2>
        <ol><li>Synthetic hardware monograph by ${pubMarker}.</li></ol>
      </main></body></html>`);

    const first = buildRepresentative(
      "SYNTHETIC-CHAIR-ONE",
      "SYNTHETIC-PUB-ONE",
    );
    const second = buildRepresentative(
      "SYNTHETIC-CHAIR-TWO",
      "SYNTHETIC-PUB-TWO",
    );

    const extraction = await extractDocument(first, lodzExtractionProfile);
    const normalized = await lodzConnector.normalizer.normalize(first);

    assertStaffExcluded(extraction, normalized, [
      "SYNTHETIC-COORDINATOR",
      "SYNTHETIC-CHAIR-ONE",
      "SYNTHETIC-PUB-ONE",
    ]);
    expect(
      extraction.document.sections.some((section) =>
        /chair of the programme board|przewodnicz/i.test(section.heading ?? ""),
      ),
    ).toBe(false);

    // All representative academic metadata and neighboring syllabus topics survive intact.
    expect(extraction.qualityReport.needsReview).toBe(false);
    expect(extraction.fields).toMatchObject({
      code: "S02-CSC-1SO-00088-00",
      title: "Synthetic Computer Architecture and Boards",
      credits: { value: "6", system: "ECTS", raw: "6" },
      period: "Semester 1",
      languages: ["English"],
    });
    expect(extraction.fields.learningOutcomes).toContain(
      "Explain instruction pipelining and embedded board interfacing.",
    );
    expect(extraction.fields.learningOutcomes).toContain(
      "Verify bus timing on synthetic evaluation boards.",
    );
    expect(extraction.fields.contents).toContain(
      "Program content overview and instruction set encoding.",
    );
    expect(extraction.fields.contents).toContain(
      "Circuit board layout, memory hierarchy and cache coherence.",
    );
    expect(extraction.fields.contents).toContain(
      "The Chair of the Programme Board approves annual curriculum updates (governance case study).",
    );
    expect(extraction.fields.contents).not.toContain(
      "Continuous grading of lab tasks.",
    );
    expect(normalized).toContain("Study programme: Computer Science");
    expect(normalized).toContain(
      "Organizational unit: Faculty of Electrical, Electronic, Computer and Control Engineering",
    );
    expect(normalized).toContain("Continuous grading of lab tasks.");

    expect(extraction.fragments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "contents",
          text: expect.stringContaining(
            "Circuit board layout, memory hierarchy and cache coherence.",
          ),
          locator: expect.objectContaining({
            section: "Contents - detailed selection",
          }),
        }),
      ]),
    );

    const fp1 = await computeFingerprints(first, lodzConnector.normalizer);
    const fp2 = await computeFingerprints(second, lodzConnector.normalizer);
    expect(fp2.fileSha256).not.toBe(fp1.fileSha256);
    expect(fp2.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
  });

  it("removes private rows from vertical th/td tables without dropping column 0 academic labels", async () => {
    const buildGuide = (chairValue: string) =>
      lodzInput(`<html><body><main>
        <div class="syllabus-name">Synthetic Relational Databases</div>
        <h2>Basic information</h2>
        <dl>
          <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
          <dt>Language of instruction</dt><dd>English</dd>
        </dl>
        <table>
          <tr><th>Chair of the Programme Board</th><td>${chairValue}</td></tr>
          <tr><th>Period</th><td>Semester 3</td></tr>
          <tr><th>Total ECTS points</th><td>4</td></tr>
        </table>
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <p>Transactions and MVCC isolation.</p>
      </main></body></html>`);

    const singleFirst = buildGuide("MARKER-ONE-ALPHA");
    const singleSecond = buildGuide("MARKER-ONE-BETA");
    const multiLine = buildGuide("MARKER-ONE-ALPHA<br/>MARKER-TWO-ALPHA");
    const emptyValue = buildGuide("");

    for (const [sample, forbidden] of [
      [singleFirst, ["Chair of the Programme Board", "MARKER-ONE-ALPHA"]],
      [
        multiLine,
        [
          "Chair of the Programme Board",
          "MARKER-ONE-ALPHA",
          "MARKER-TWO-ALPHA",
        ],
      ],
      [emptyValue, ["Chair of the Programme Board"]],
    ] as const) {
      const extraction = await extractDocument(sample, lodzExtractionProfile);
      const normalized = await lodzConnector.normalizer.normalize(sample);

      assertStaffExcluded(extraction, normalized, forbidden);
      expect(extraction.pii.breakdown.inlineZones).toBeGreaterThan(0);
      expect(extraction.qualityReport.needsReview).toBe(false);
      expect(extraction.fields).toMatchObject({
        code: "W02-CSC-1SO-04032-00",
        title: "Synthetic Relational Databases",
        credits: { value: "4", system: "ECTS", raw: "4" },
        period: "Semester 3",
        languages: ["English"],
      });
      expect(extraction.fields.contents).toContain(
        "Relational algebra and query plans.",
      );
      expect(extraction.fields.contents).toContain(
        "Transactions and MVCC isolation.",
      );
      expect(normalized).toContain("Period: Semester 3");
      expect(normalized).toContain("Total ECTS points: 4");
    }

    const fp1 = await computeFingerprints(
      singleFirst,
      lodzConnector.normalizer,
    );
    const fp2 = await computeFingerprints(
      singleSecond,
      lodzConnector.normalizer,
    );
    const fpEmpty = await computeFingerprints(
      emptyValue,
      lodzConnector.normalizer,
    );
    expect(fp2.fileSha256).not.toBe(fp1.fileSha256);
    expect(fp2.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
    expect(fpEmpty.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
  });

  it("preserves horizontal table column stripping without thead alongside vertical th/td tables", async () => {
    const buildGuide = (marker: string) =>
      lodzInput(`<html><body><main>
        <div class="syllabus-name">Synthetic Relational Databases</div>
        <dl>
          <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
          <dt>Language of instruction</dt><dd>English</dd>
        </dl>
        <table>
          <tr><th>Chair of the Programme Board</th><td>${marker}-VERTICAL</td></tr>
          <tr><th>Period</th><td>Semester 3</td></tr>
          <tr><th>Total ECTS points</th><td>4</td></tr>
        </table>
        <h2>Course contents</h2>
        <table>
          <tr><th>Topic</th><th>Chair of the Programme Board</th></tr>
          <tr><td>Relational algebra and query plans.</td><td>${marker}-HORIZONTAL-1</td></tr>
          <tr><td>Transactions and MVCC isolation.</td><td>${marker}-HORIZONTAL-2</td></tr>
        </table>
      </main></body></html>`);

    const first = buildGuide("MARKER-ALPHA");
    const second = buildGuide("MARKER-BETA");

    const extraction = await extractDocument(first, lodzExtractionProfile);
    const normalized = await lodzConnector.normalizer.normalize(first);

    assertStaffExcluded(extraction, normalized, [
      "Chair of the Programme Board",
      "MARKER-ALPHA-VERTICAL",
      "MARKER-ALPHA-HORIZONTAL-1",
      "MARKER-ALPHA-HORIZONTAL-2",
    ]);
    expect(extraction.pii.breakdown.tableColumns).toBeGreaterThan(0);
    expect(extraction.pii.breakdown.inlineZones).toBeGreaterThan(0);
    expect(extraction.qualityReport.needsReview).toBe(false);
    expect(extraction.fields).toMatchObject({
      code: "W02-CSC-1SO-04032-00",
      credits: { value: "4", system: "ECTS", raw: "4" },
      period: "Semester 3",
    });
    expect(extraction.fields.contents).toContain(
      "Relational algebra and query plans.",
    );
    expect(extraction.fields.contents).toContain(
      "Transactions and MVCC isolation.",
    );
    expect(normalized).toContain("Relational algebra and query plans.");
    expect(normalized).toContain("Transactions and MVCC isolation.");

    const fp1 = await computeFingerprints(first, lodzConnector.normalizer);
    const fp2 = await computeFingerprints(second, lodzConnector.normalizer);
    expect(fp2.fileSha256).not.toBe(fp1.fileSha256);
    expect(fp2.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
  });

  it.each([
    [
      "adjacent paragraph value split by br",
      (m1: string, m2: string) => `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <p>Chair of the Programme Board</p>
        <p>${m1}<br/>${m2}</p>
        <p>Transactions and MVCC isolation.</p>
      `,
    ],
    [
      "same div with strong label and br-split values",
      (m1: string, m2: string) => `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <div><strong>Chair of the Programme Board</strong><br/>${m1}<br/>${m2}</div>
        <p>Transactions and MVCC isolation.</p>
      `,
    ],
    [
      "same paragraph with colon inline value split by br",
      (m1: string, m2: string) => `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <p>Chair of the Programme Board: ${m1}<br/>${m2}</p>
        <p>Transactions and MVCC isolation.</p>
      `,
    ],
    [
      "same paragraph with space-separated inline value split by br",
      (m1: string, m2: string) => `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <p>Chair of the Programme Board ${m1}<br/>${m2}</p>
        <p>Transactions and MVCC isolation.</p>
      `,
    ],
    [
      "row_header table cell with br-split values next to academic cell",
      (m1: string, m2: string) => `
        <table><tr>
          <td><div class="row_header">Chair of the Programme Board</div><div>${m1}<br/>${m2}</div></td>
          <td><div class="row_header">Form of verification</div><div>Exam</div></td>
        </tr></table>
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <p>Transactions and MVCC isolation.</p>
      `,
    ],
  ])(
    "removes all br-split values in %s across extraction and normalization while preserving neighbors",
    async (_caseName, renderBody) => {
      const buildGuide = (m1: string, m2: string) =>
        lodzInput(`<html><body><main>
          <div class="syllabus-name">Synthetic Relational Databases</div>
          <h2>Basic information</h2>
          <dl>
            <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
            <dt>Language of instruction</dt><dd>English</dd>
          </dl>
          <table><tr>
            <td><div class="row_header">Period</div><div>Semester 3</div></td>
            <td><div class="row_header">Total ECTS points</div><div>4</div></td>
          </tr></table>
          ${renderBody(m1, m2)}
        </main></body></html>`);

      const first = buildGuide("MARKER-ONE-ALPHA", "MARKER-TWO-ALPHA");
      const second = buildGuide("MARKER-ONE-BETA", "MARKER-TWO-BETA");

      const extraction = await extractDocument(first, lodzExtractionProfile);
      const normalized = await lodzConnector.normalizer.normalize(first);

      assertStaffExcluded(extraction, normalized, [
        "Chair of the Programme Board",
        "MARKER-ONE-ALPHA",
        "MARKER-TWO-ALPHA",
      ]);
      expect(extraction.pii.breakdown.inlineZones).toBeGreaterThan(0);
      expect(extraction.qualityReport.needsReview).toBe(false);
      expect(extraction.fields).toMatchObject({
        code: "W02-CSC-1SO-04032-00",
        title: "Synthetic Relational Databases",
        credits: { value: "4", system: "ECTS", raw: "4" },
        period: "Semester 3",
        languages: ["English"],
      });
      expect(extraction.fields.contents).toContain(
        "Relational algebra and query plans.",
      );
      expect(extraction.fields.contents).toContain(
        "Transactions and MVCC isolation.",
      );
      expect(normalized).toContain("Period");
      expect(normalized).toContain("Semester 3");
      expect(normalized).toContain("Relational algebra and query plans.");
      expect(normalized).toContain("Transactions and MVCC isolation.");

      const fp1 = await computeFingerprints(first, lodzConnector.normalizer);
      const fp2 = await computeFingerprints(second, lodzConnector.normalizer);
      expect(fp2.fileSha256).not.toBe(fp1.fileSha256);
      expect(fp2.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
    },
  );

  it.each([
    [
      "empty sibling value paragraph",
      `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <p>Chair of the Programme Board</p>
        <p></p>
        <p>Transactions and MVCC isolation.</p>
      `,
      [],
    ],
    [
      "empty br value in same div",
      `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <div><strong>Chair of the Programme Board</strong><br/></div>
        <p>Transactions and MVCC isolation.</p>
      `,
      [],
    ],
    [
      "empty row_header value div next to Form of verification cell",
      `
        <table><tr>
          <td><div class="row_header">Chair of the Programme Board</div><div></div></td>
          <td><div class="row_header">Form of verification</div><div>Exam</div></td>
        </tr></table>
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <p>Transactions and MVCC isolation.</p>
      `,
      ["Form of verification", "Exam"],
    ],
    [
      "row_header without value div next to Form of verification cell",
      `
        <table><tr>
          <td><div class="row_header">Chair of the Programme Board</div></td>
          <td><div class="row_header">Form of verification</div><div>Exam</div></td>
        </tr></table>
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <p>Transactions and MVCC isolation.</p>
      `,
      ["Form of verification", "Exam"],
    ],
    [
      "empty signature wrapper div before syllabus paragraph",
      `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <div class="syllabus-signature">
          <div>Chair of the Programme Board</div>
          <div></div>
        </div>
        <p>Transactions and MVCC isolation.</p>
      `,
      [],
    ],
    [
      "single-child signature wrapper div before syllabus paragraph",
      `
        <h2>Course contents</h2>
        <p>Relational algebra and query plans.</p>
        <div class="syllabus-signature">
          <div>Chair of the Programme Board</div>
        </div>
        <p>Transactions and MVCC isolation.</p>
      `,
      [],
    ],
    [
      "empty bare label before cc-table-header contents block",
      `
        <p>Chair of the Programme Board</p>
        <div class="table-responsive">
          <span class="cc-table-header">Contents - detailed selection</span>
          <table>
            <tr><td>1.</td><td>Relational algebra and query plans.</td></tr>
            <tr><td>2.</td><td>Transactions and MVCC isolation.</td></tr>
          </table>
        </div>
      `,
      [],
    ],
  ])(
    "preserves neighboring academic content when %s is empty",
    async (_caseName, bodyHtml, extraPreserved) => {
      const sample = lodzInput(`<html><body><main>
        <div class="syllabus-name">Synthetic Relational Databases</div>
        <h2>Basic information</h2>
        <dl>
          <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
          <dt>Language of instruction</dt><dd>English</dd>
        </dl>
        <table><tr>
          <td><div class="row_header">Period</div><div>Semester 3</div></td>
          <td><div class="row_header">Total ECTS points</div><div>4</div></td>
        </tr></table>
        ${bodyHtml}
      </main></body></html>`);

      const extraction = await extractDocument(sample, lodzExtractionProfile);
      const normalized = await lodzConnector.normalizer.normalize(sample);

      assertStaffExcluded(extraction, normalized, [
        "Chair of the Programme Board",
      ]);
      expect(extraction.qualityReport.needsReview).toBe(false);
      expect(extraction.fields).toMatchObject({
        code: "W02-CSC-1SO-04032-00",
        title: "Synthetic Relational Databases",
        credits: { value: "4", system: "ECTS", raw: "4" },
        period: "Semester 3",
        languages: ["English"],
      });
      expect(extraction.fields.contents).toContain(
        "Relational algebra and query plans.",
      );
      expect(extraction.fields.contents).toContain(
        "Transactions and MVCC isolation.",
      );
      expect(normalized).toContain("Period");
      expect(normalized).toContain("Semester 3");
      expect(normalized).toContain("Relational algebra and query plans.");
      expect(normalized).toContain("Transactions and MVCC isolation.");
      for (const expectedText of extraPreserved) {
        expect(normalized).toContain(expectedText);
      }
      if (extraPreserved.includes("Form of verification")) {
        expect(
          extraction.document.sections.flatMap((section) => section.pairs),
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              label: "Form of verification",
              value: "Exam",
            }),
          ]),
        );
      }
    },
  );

  it.each([
    [
      "Chair of the Programme Board before Period in 4-TD row",
      (marker: string) => `
        <table>
          <tr><td>Chair of the Programme Board</td><td>${marker}</td><td>Period</td><td>Semester 3</td></tr>
          <tr><td>Total ECTS points</td><td>4</td></tr>
        </table>
      `,
      ["Chair of the Programme Board"],
      ["Period: Semester 3", "Total ECTS points: 4"],
    ],
    [
      "Course coordinator before Period in 4-TD row",
      (marker: string) => `
        <table>
          <tr><td>Course coordinator</td><td>${marker}</td><td>Period</td><td>Semester 3</td></tr>
          <tr><td>Total ECTS points</td><td>4</td></tr>
        </table>
      `,
      ["Course coordinator"],
      ["Period: Semester 3", "Total ECTS points: 4"],
    ],
    [
      "Chair of the Programme Board after Period in 4-TD row",
      (marker: string) => `
        <table>
          <tr><td>Period</td><td>Semester 3</td><td>Chair of the Programme Board</td><td>${marker}</td></tr>
          <tr><td>Total ECTS points</td><td>4</td></tr>
        </table>
      `,
      ["Chair of the Programme Board"],
      ["Period: Semester 3", "Total ECTS points: 4"],
    ],
    [
      "Chair of the Programme Board interleaved in 6-TD row",
      (marker: string) => `
        <table>
          <tr><td>Period</td><td>Semester 3</td><td>Chair of the Programme Board</td><td>${marker}</td><td>Total ECTS points</td><td>4</td></tr>
        </table>
      `,
      ["Chair of the Programme Board"],
      ["Period | Semester 3 | Total ECTS points | 4"],
    ],
    [
      "interleaved TH/TD and TD/TD pairs in 4-cell row",
      (marker: string) => `
        <table>
          <tr><th>Chair of the Programme Board</th><td>${marker}</td><td>Period</td><td>Semester 3</td></tr>
          <tr><td>Total ECTS points</td><td>4</td><th>Course coordinator</th><td>${marker}-SECOND</td></tr>
        </table>
      `,
      ["Chair of the Programme Board", "Course coordinator"],
      ["Period: Semester 3", "Total ECTS points: 4"],
    ],
    [
      "all-private 4-TD row alongside academic 4-TD row",
      (marker: string) => `
        <table>
          <tr><td>Chair of the Programme Board</td><td>${marker}</td><td>Course coordinator</td><td>${marker}-SECOND</td></tr>
          <tr><td>Period</td><td>Semester 3</td><td>Total ECTS points</td><td>4</td></tr>
        </table>
      `,
      ["Chair of the Programme Board", "Course coordinator"],
      ["Period | Semester 3 | Total ECTS points | 4"],
    ],
    [
      "4-TD row with self-labeled row_header cells",
      (marker: string) => `
        <table>
          <tr>
            <td><div class="row_header">Chair of the Programme Board</div><div>${marker}</div></td>
            <td><div class="row_header">Period</div><div>Semester 3</div></td>
            <td><div class="row_header">Total ECTS points</div><div>4</div></td>
            <td><div class="row_header">Form of verification</div><div>Exam</div></td>
          </tr>
        </table>
      `,
      ["Chair of the Programme Board"],
      ["Period", "Semester 3", "Form of verification", "Exam"],
    ],
  ])(
    "removes staff pairs in %s without exposing markers or losing adjacent fields",
    async (_caseName, renderTable, forbiddenLabels, expectedNormalized) => {
      const buildGuide = (marker: string) =>
        lodzInput(`<html><body><main>
          <div class="syllabus-name">Synthetic Relational Databases</div>
          <h2>Basic information</h2>
          <dl>
            <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
            <dt>Language of instruction</dt><dd>English</dd>
          </dl>
          ${renderTable(marker)}
          <h2>Course contents</h2>
          <p>Relational algebra and query plans.</p>
          <p>Transactions and MVCC isolation.</p>
        </main></body></html>`);

      const first = buildGuide("MARKER-4TD-ALPHA");
      const second = buildGuide("MARKER-4TD-BETA");

      const extraction = await extractDocument(first, lodzExtractionProfile);
      const normalized = await lodzConnector.normalizer.normalize(first);

      assertStaffExcluded(extraction, normalized, [
        ...forbiddenLabels,
        "MARKER-4TD-ALPHA",
      ]);
      expect(extraction.pii.breakdown.inlineZones).toBeGreaterThan(0);
      expect(extraction.qualityReport.needsReview).toBe(false);
      expect(extraction.fields).toMatchObject({
        code: "W02-CSC-1SO-04032-00",
        title: "Synthetic Relational Databases",
        credits: { value: "4", system: "ECTS", raw: "4" },
        period: "Semester 3",
        languages: ["English"],
      });
      expect(extraction.fields.contents).toContain(
        "Relational algebra and query plans.",
      );
      expect(extraction.fields.contents).toContain(
        "Transactions and MVCC isolation.",
      );
      for (const expectedText of expectedNormalized) {
        expect(normalized).toContain(expectedText);
      }

      const fp1 = await computeFingerprints(first, lodzConnector.normalizer);
      const fp2 = await computeFingerprints(second, lodzConnector.normalizer);
      expect(fp2.fileSha256).not.toBe(fp1.fileSha256);
      expect(fp2.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
    },
  );

  it("handles empty staff values in 4-TD alternating rows and preserves horizontal 4-column tables", async () => {
    const sample = lodzInput(`<html><body><main>
      <div class="syllabus-name">Synthetic Relational Databases</div>
      <h2>Basic information</h2>
      <dl>
        <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
        <dt>Language of instruction</dt><dd>English</dd>
      </dl>
      <table>
        <tr><td>Chair of the Programme Board</td><td></td><td>Period</td><td>Semester 3</td></tr>
        <tr><td>Total ECTS points</td><td>4</td><td>Course coordinator</td><td></td></tr>
      </table>
      <h2>Course contents</h2>
      <table>
        <thead>
          <tr><th>Topic</th><th>Chair of the Programme Board</th><th>Scope</th><th>Hours</th></tr>
        </thead>
        <tbody>
          <tr><td>Relational algebra and query plans.</td><td>MARKER-COL-ALPHA</td><td>Core</td><td>15</td></tr>
          <tr><td>Transactions and MVCC isolation.</td><td>MARKER-COL-BETA</td><td>Core</td><td>15</td></tr>
        </tbody>
      </table>
      <table>
        <tr><th>Role</th><th>Governance notes</th><th>Scope</th><th>Hours</th></tr>
        <tr><td>Chair of the Programme Board</td><td>Curriculum quality review</td><td>Faculty</td><td>2</td></tr>
      </table>
    </main></body></html>`);

    const extraction = await extractDocument(sample, lodzExtractionProfile);
    const normalized = await lodzConnector.normalizer.normalize(sample);

    assertStaffExcluded(extraction, normalized, [
      "Chair of the Programme Board",
      "Course coordinator",
      "MARKER-COL-ALPHA",
      "MARKER-COL-BETA",
    ]);
    expect(extraction.pii.breakdown.tableColumns).toBeGreaterThan(0);
    expect(extraction.pii.breakdown.inlineZones).toBeGreaterThan(0);
    expect(extraction.qualityReport.needsReview).toBe(false);
    expect(extraction.fields).toMatchObject({
      code: "W02-CSC-1SO-04032-00",
      credits: { value: "4", system: "ECTS", raw: "4" },
      period: "Semester 3",
    });
    expect(extraction.fields.contents).toContain(
      "Relational algebra and query plans.",
    );
    expect(extraction.fields.contents).toContain(
      "Transactions and MVCC isolation.",
    );
    expect(normalized).toContain("Period: Semester 3");
    expect(normalized).toContain("Total ECTS points: 4");
    expect(normalized).toContain("Curriculum quality review");
  });

  it.each([
    [
      "vertical th/td with bilingual br-separated label",
      (marker: string) => `
        <table>
          <tr><th>Chair of the Programme Board<br/>Przewodniczący Rady Kierunku</th><td>${marker}</td></tr>
          <tr><th>Period</th><td>Semester 3</td></tr>
          <tr><th>Total ECTS points</th><td>4</td></tr>
        </table>
      `,
      ["Chair of the Programme Board", "Przewodniczący Rady Kierunku"],
    ],
    [
      "vertical th/td with stacked role br-separated label",
      (marker: string) => `
        <table>
          <tr><th>Course coordinator<br/>Lecturer</th><td>${marker}</td></tr>
          <tr><th>Period</th><td>Semester 3</td></tr>
          <tr><th>Total ECTS points</th><td>4</td></tr>
        </table>
      `,
      ["Course coordinator", "Lecturer"],
    ],
    [
      "vertical th/td with slash before br",
      (marker: string) => `
        <table>
          <tr><th>Chair of the Programme Board /<br/>Przewodniczący Rady Kierunku</th><td>${marker}</td></tr>
          <tr><th>Period</th><td>Semester 3</td></tr>
          <tr><th>Total ECTS points</th><td>4</td></tr>
        </table>
      `,
      ["Chair of the Programme Board", "Przewodniczący Rady Kierunku"],
    ],
    [
      "vertical th/td with slash after br",
      (marker: string) => `
        <table>
          <tr><th>Chair of the Programme Board<br/>/ Przewodniczący Rady Kierunku</th><td>${marker}</td></tr>
          <tr><th>Period</th><td>Semester 3</td></tr>
          <tr><th>Total ECTS points</th><td>4</td></tr>
        </table>
      `,
      ["Chair of the Programme Board", "Przewodniczący Rady Kierunku"],
    ],
    [
      "4-TD alternating row with bilingual br-separated label",
      (marker: string) => `
        <table>
          <tr><td>Chair of the Programme Board<br/>Przewodniczący Rady Kierunku</td><td>${marker}</td><td>Period</td><td>Semester 3</td></tr>
          <tr><td>Total ECTS points</td><td>4</td></tr>
        </table>
      `,
      ["Chair of the Programme Board", "Przewodniczący Rady Kierunku"],
    ],
    [
      "vertical th/td row inside thead",
      (marker: string) => `
        <table>
          <thead>
            <tr><th>Chair of the Programme Board</th><td>${marker}</td></tr>
          </thead>
          <tbody>
            <tr><th>Period</th><td>Semester 3</td></tr>
            <tr><th>Total ECTS points</th><td>4</td></tr>
          </tbody>
        </table>
      `,
      ["Chair of the Programme Board"],
    ],
    [
      "vertical 4-cell th/td row with br-split label inside thead",
      (marker: string) => `
        <table>
          <thead>
            <tr><th>Chair of the Programme Board<br/>Przewodniczący Rady Kierunku</th><td>${marker}</td><th>Period</th><td>Semester 3</td></tr>
          </thead>
          <tbody>
            <tr><th>Total ECTS points</th><td>4</td></tr>
          </tbody>
        </table>
      `,
      ["Chair of the Programme Board", "Przewodniczący Rady Kierunku"],
    ],
    [
      "row_header with slash before br",
      (marker: string) => `
        <table>
          <tr>
            <td><div class="row_header">Chair of the Programme Board /<br/>Przewodniczący Rady Kierunku</div><div>${marker}</div></td>
            <td><div class="row_header">Period</div><div>Semester 3</div></td>
            <td><div class="row_header">Total ECTS points</div><div>4</div></td>
          </tr>
        </table>
      `,
      ["Chair of the Programme Board", "Przewodniczący Rady Kierunku"],
    ],
    [
      "row_header with slash after br",
      (marker: string) => `
        <table>
          <tr>
            <td><div class="row_header">Chair of the Programme Board<br/>/ Przewodniczący Rady Kierunku</div><div>${marker}</div></td>
            <td><div class="row_header">Period</div><div>Semester 3</div></td>
            <td><div class="row_header">Total ECTS points</div><div>4</div></td>
          </tr>
        </table>
      `,
      ["Chair of the Programme Board", "Przewodniczący Rady Kierunku"],
    ],
    [
      "paragraph bilingual label with slash before br",
      (marker: string) => `
        <table>
          <tr><th>Period</th><td>Semester 3</td></tr>
          <tr><th>Total ECTS points</th><td>4</td></tr>
        </table>
        <p>Chair of the Programme Board /<br/>Przewodniczący Rady Kierunku</p>
        <p>${marker}</p>
      `,
      ["Chair of the Programme Board", "Przewodniczący Rady Kierunku"],
    ],
    [
      "paragraph bilingual label with slash after br",
      (marker: string) => `
        <table>
          <tr><th>Period</th><td>Semester 3</td></tr>
          <tr><th>Total ECTS points</th><td>4</td></tr>
        </table>
        <p>Chair of the Programme Board<br/>/ Przewodniczący Rady Kierunku</p>
        <p>${marker}</p>
      `,
      ["Chair of the Programme Board", "Przewodniczący Rady Kierunku"],
    ],
  ])(
    "excludes br-split labels in %s across extraction and AR-13 while preserving neighboring academic labels",
    async (_caseName, renderBlock, forbiddenLabels) => {
      const buildGuide = (marker: string) =>
        lodzInput(`<html><body><main>
          <div class="syllabus-name">Synthetic Relational Databases</div>
          <h2>Basic information</h2>
          <dl>
            <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
            <dt>Language of instruction</dt><dd>English</dd>
          </dl>
          ${renderBlock(marker)}
          <h2>Course contents</h2>
          <p>Relational algebra and query plans.</p>
          <p>Transactions and MVCC isolation.</p>
        </main></body></html>`);

      const first = buildGuide("MARKER-BR-ALPHA");
      const second = buildGuide("MARKER-BR-BETA");

      const extraction = await extractDocument(first, lodzExtractionProfile);
      const normalized = await lodzConnector.normalizer.normalize(first);

      assertStaffExcluded(extraction, normalized, [
        ...forbiddenLabels,
        "MARKER-BR-ALPHA",
      ]);
      expect(extraction.pii.breakdown.inlineZones).toBeGreaterThan(0);
      expect(extraction.qualityReport.needsReview).toBe(false);
      expect(extraction.fields).toMatchObject({
        code: "W02-CSC-1SO-04032-00",
        title: "Synthetic Relational Databases",
        credits: { value: "4", system: "ECTS", raw: "4" },
        period: "Semester 3",
        languages: ["English"],
      });
      expect(extraction.fields.contents).toContain(
        "Relational algebra and query plans.",
      );
      expect(extraction.fields.contents).toContain(
        "Transactions and MVCC isolation.",
      );
      expect(normalized).toContain("Period");
      expect(normalized).toContain("Semester 3");
      expect(normalized).toContain("Relational algebra and query plans.");
      expect(normalized).toContain("Transactions and MVCC isolation.");

      const fp1 = await computeFingerprints(first, lodzConnector.normalizer);
      const fp2 = await computeFingerprints(second, lodzConnector.normalizer);
      expect(fp2.fileSha256).not.toBe(fp1.fileSha256);
      expect(fp2.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
    },
  );

  it("handles br-split column headers, mixed academic br cells and empty bilingual br fields safely", async () => {
    const buildGuide = (marker: string) =>
      lodzInput(`<html><body><main>
        <div class="syllabus-name">Synthetic Relational Databases</div>
        <h2>Basic information</h2>
        <dl>
          <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
          <dt>Language of instruction</dt><dd>English</dd>
        </dl>
        <table>
          <tr><th>Chair of the Programme Board<br/>Period</th><td>Semester 3</td></tr>
          <tr><th>Total ECTS points</th><td>4</td></tr>
        </table>
        <table>
          <tr>
            <td><div class="row_header">Chair of the Programme Board<br/>/ Przewodniczący Rady Kierunku</div><div></div></td>
            <td><div class="row_header">Form of verification</div><div>Exam</div></td>
          </tr>
        </table>
        <h2>Course contents</h2>
        <p>Chair of the Programme Board /<br/>Przewodniczący Rady Kierunku</p>
        <p></p>
        <table>
          <thead>
            <tr><th>Topic</th><th>Chair of the Programme Board<br/>Przewodniczący Rady Kierunku</th><th>Hours</th></tr>
          </thead>
          <tbody>
            <tr><td>Relational algebra and query plans.</td><td>${marker}-1</td><td>15</td></tr>
            <tr><td>Transactions and MVCC isolation.</td><td>${marker}-2</td><td>15</td></tr>
          </tbody>
        </table>
      </main></body></html>`);

    const first = buildGuide("MARKER-BR-COL-ALPHA");
    const second = buildGuide("MARKER-BR-COL-BETA");

    const extraction = await extractDocument(first, lodzExtractionProfile);
    const normalized = await lodzConnector.normalizer.normalize(first);

    assertStaffExcluded(extraction, normalized, [
      "Chair of the Programme Board",
      "Przewodniczący Rady Kierunku",
      "MARKER-BR-COL-ALPHA-1",
      "MARKER-BR-COL-ALPHA-2",
    ]);
    expect(extraction.pii.breakdown.tableColumns).toBeGreaterThan(0);
    expect(extraction.pii.breakdown.inlineZones).toBeGreaterThan(0);
    expect(extraction.qualityReport.needsReview).toBe(false);
    expect(extraction.fields).toMatchObject({
      code: "W02-CSC-1SO-04032-00",
      credits: { value: "4", system: "ECTS", raw: "4" },
      period: "Semester 3",
      languages: ["English"],
    });
    expect(extraction.fields.contents).toContain(
      "Relational algebra and query plans.",
    );
    expect(extraction.fields.contents).toContain(
      "Transactions and MVCC isolation.",
    );
    expect(normalized).toContain("Period: Semester 3");
    expect(normalized).toContain("Form of verification");
    expect(normalized).toContain("Exam");

    const fp1 = await computeFingerprints(first, lodzConnector.normalizer);
    const fp2 = await computeFingerprints(second, lodzConnector.normalizer);
    expect(fp2.fileSha256).not.toBe(fp1.fileSha256);
    expect(fp2.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
  });

  it.each([
    [
      "row_header with parenthesized Polish label after br",
      (marker: string) => `
        <table><tr>
          <td><div class="row_header">Chair of the Programme Board<br/>(Przewodniczący Rady Kierunku)</div><div>${marker}</div></td>
          <td><div class="row_header">Form of verification</div><div>Exam</div></td>
        </tr></table>
      `,
      ["Form of verification", "Exam"],
    ],
    [
      "row_header with hyphen after br",
      (marker: string) => `
        <table><tr>
          <td><div class="row_header">Chair of the Programme Board<br/>- Przewodniczący Rady Kierunku</div><div>${marker}</div></td>
          <td><div class="row_header">Form of verification</div><div>Exam</div></td>
        </tr></table>
      `,
      ["Form of verification", "Exam"],
    ],
    [
      "row_header with en-dash before br",
      (marker: string) => `
        <table><tr>
          <td><div class="row_header">Chair of the Programme Board –<br/>Przewodniczący Rady Kierunku</div><div>${marker}</div></td>
          <td><div class="row_header">Form of verification</div><div>Exam</div></td>
        </tr></table>
      `,
      ["Form of verification", "Exam"],
    ],
    [
      "row_header with em-dash after br",
      (marker: string) => `
        <table><tr>
          <td><div class="row_header">Chair of the Programme Board<br/>— Przewodniczący Rady Kierunku</div><div>${marker}</div></td>
          <td><div class="row_header">Form of verification</div><div>Exam</div></td>
        </tr></table>
      `,
      ["Form of verification", "Exam"],
    ],
    [
      "paragraph with parenthesized Polish label after br",
      (marker: string) => `
        <p>Chair of the Programme Board<br/>(Przewodniczący Rady Kierunku)</p>
        <p>${marker}</p>
      `,
      [],
    ],
    [
      "paragraph with en-dash after br",
      (marker: string) => `
        <p>Chair of the Programme Board<br/>– Przewodniczący Rady Kierunku</p>
        <p>${marker}</p>
      `,
      [],
    ],
    [
      "paragraph with slash before br and inline space-separated value",
      (marker: string) => `
        <p>Chair of the Programme Board /<br/>Przewodniczący Rady Kierunku ${marker}</p>
      `,
      [],
    ],
    [
      "paragraph with parenthesized Polish label after br and inline value",
      (marker: string) => `
        <p>Chair of the Programme Board<br/>(Przewodniczący Rady Kierunku) ${marker}</p>
      `,
      [],
    ],
    [
      "paragraph with hyphen before br and inline value",
      (marker: string) => `
        <p>Chair of the Programme Board -<br/>Przewodniczący Rady Kierunku ${marker}</p>
      `,
      [],
    ],
    [
      "paragraph with en-dash after br and inline value",
      (marker: string) => `
        <p>Chair of the Programme Board<br/>– Przewodniczący Rady Kierunku ${marker}</p>
      `,
      [],
    ],
  ])(
    "strips br-split bilingual separator variant %s without leaking marker or corrupting adjacent cells",
    async (_caseName, renderBlock, extraPreserved) => {
      const buildGuide = (marker: string) =>
        lodzInput(`<html><body><main>
          <div class="syllabus-name">Synthetic Relational Databases</div>
          <h2>Basic information</h2>
          <dl>
            <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
            <dt>Language of instruction</dt><dd>English</dd>
          </dl>
          <table><tr>
            <td><div class="row_header">Period</div><div>Semester 3</div></td>
            <td><div class="row_header">Total ECTS points</div><div>4</div></td>
          </tr></table>
          <h2>Course contents</h2>
          <p>Relational algebra and query plans.</p>
          ${renderBlock(marker)}
          <p>Transactions and MVCC isolation.</p>
        </main></body></html>`);

      const first = buildGuide("MARKER-SEP-ALPHA");
      const second = buildGuide("MARKER-SEP-BETA");

      const extraction = await extractDocument(first, lodzExtractionProfile);
      const normalized = await lodzConnector.normalizer.normalize(first);

      assertStaffExcluded(extraction, normalized, [
        "Chair of the Programme Board",
        "Przewodniczący Rady Kierunku",
        "MARKER-SEP-ALPHA",
      ]);
      expect(extraction.pii.breakdown.inlineZones).toBeGreaterThan(0);
      expect(extraction.qualityReport.needsReview).toBe(false);
      expect(extraction.fields).toMatchObject({
        code: "W02-CSC-1SO-04032-00",
        title: "Synthetic Relational Databases",
        credits: { value: "4", system: "ECTS", raw: "4" },
        period: "Semester 3",
        languages: ["English"],
      });
      expect(extraction.fields.contents).toContain(
        "Relational algebra and query plans.",
      );
      expect(extraction.fields.contents).toContain(
        "Transactions and MVCC isolation.",
      );
      for (const expectedText of extraPreserved) {
        expect(normalized).toContain(expectedText);
      }
      if (extraPreserved.includes("Form of verification")) {
        expect(
          extraction.document.sections.flatMap((section) => section.pairs),
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              label: "Form of verification",
              value: "Exam",
            }),
          ]),
        );
      }

      const fp1 = await computeFingerprints(first, lodzConnector.normalizer);
      const fp2 = await computeFingerprints(second, lodzConnector.normalizer);
      expect(fp2.fileSha256).not.toBe(fp1.fileSha256);
      expect(fp2.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
    },
  );

  const contentsHeading = "<h2>Course contents</h2>";
  const firstTopic = "Relational algebra and query plans.";
  const nextTopic = "Transactions and MVCC isolation.";
  const neighboringTopics = `${contentsHeading}<p>${firstTopic}</p><p>${nextTopic}</p>`;

  const horizontalStaffTable = (
    withThead: boolean,
    staffHeader: string,
    staffValue: string,
  ) => {
    const header = `<tr><th>Topic</th><th>${staffHeader}</th></tr>`;
    const row = `<tr><td>${firstTopic}</td><td>${staffValue}</td></tr>`;
    return `
      ${contentsHeading}
      <table>${withThead ? `<thead>${header}</thead><tbody>${row}</tbody>` : header + row}</table>
      <p>${nextTopic}</p>
    `;
  };

  it.each([
    [
      "horizontal table with thead",
      (m1: string, m2: string) =>
        horizontalStaffTable(
          true,
          `Chair of the Programme Board:<br/>${m1}`,
          m2,
        ),
      "tableColumns" as const,
      [],
    ],
    [
      "horizontal table without thead",
      (m1: string, m2: string) =>
        horizontalStaffTable(
          false,
          `Chair of the Programme Board:<br/>${m1}`,
          m2,
        ),
      "tableColumns" as const,
      [],
    ],
    [
      "horizontal table with a staff header split across three lines",
      (m1: string, m2: string) =>
        horizontalStaffTable(
          true,
          `Chair of<br>the Programme<br>Board: ${m1}`,
          m2,
        ),
      undefined,
      [],
    ],
    [
      "horizontal table with Hours before an inline staff label in the same header",
      (m1: string, m2: string) =>
        horizontalStaffTable(
          true,
          `Hours<br>Chair of the Programme Board: ${m1}`,
          m2,
        ),
      undefined,
      [],
      ["Topic: Hours"],
    ],
    [
      "bare paragraph label with trailing br followed by a value paragraph",
      (m1: string) => `
        ${contentsHeading}<p>${firstTopic}</p>
        <p>Chair of the Programme Board<br/></p><p>${m1}</p>
        <p>${nextTopic}</p>
      `,
      "inlineZones" as const,
      [],
    ],
    [
      "paragraph with colon after br",
      (m1: string) => `
        ${contentsHeading}<p>${firstTopic}</p>
        <p>Chair of the Programme Board<br/>: ${m1}</p>
        <p>${nextTopic}</p>
      `,
      "inlineZones" as const,
      [],
    ],
    [
      "paragraph with closing parenthesis after br",
      (m1: string) => `
        ${contentsHeading}<p>${firstTopic}</p>
        <p>Chair of the Programme Board (Przewodniczący Rady Kierunku<br/>) ${m1}</p>
        <p>${nextTopic}</p>
      `,
      "inlineZones" as const,
      [],
    ],
    [
      "paragraph with programme board label split by br",
      (m1: string) => `
        ${contentsHeading}<p>${firstTopic}</p>
        <p>Chair of the<br/>Programme Board: ${m1}</p>
        <p>${nextTopic}</p>
      `,
      "inlineZones" as const,
      [],
    ],
    [
      "paragraph with a staff label split across four lines",
      (m1: string) => `
        ${contentsHeading}<p>${firstTopic}</p>
        <p>Chair of<br>the<br>Programme<br>Board: ${m1}</p>
        <p>${nextTopic}</p>
      `,
      undefined,
      [],
    ],
    [
      "h2 heading with colon and br-split value followed by paragraph",
      (m1: string, m2: string) => `
        <h2>Chair of the Programme Board:<br/>${m1}</h2>
        <p>${m2}</p>
        ${neighboringTopics}
      `,
      "sections" as const,
      [],
    ],
    [
      "cc-table-header with colon and br-split value followed by table",
      (m1: string, m2: string) => `
        <div class="table-responsive">
          <span class="cc-table-header">Contents - detailed selection</span>
          <table>
            <tr><td>1.</td><td>${firstTopic}</td></tr>
            <tr><td>2.</td><td>${nextTopic}</td></tr>
          </table>
        </div>
        <div class="table-responsive">
          <span class="cc-table-header">Chair of the Programme Board:<br/>${m1}</span>
          <table><tr><td>${m2}</td></tr></table>
        </div>
        <div class="table-responsive">
          <span class="cc-table-header">Teaching methods and techniques, passing conditions</span>
          <table><tr><td>Laboratory</td><td>Written project report.</td></tr></table>
        </div>
      `,
      "sections" as const,
      ["Written project report."],
    ],
    [
      "definition list dt with colon and br-split value followed by dd",
      (m1: string, m2: string) => `
        <dl>
          <dt>Chair of the Programme Board:<br/>${m1}</dt>
          <dd>${m2}</dd>
        </dl>
        ${neighboringTopics}
      `,
      "inlineZones" as const,
      [],
    ],
    [
      "vertical th with colon and br-split value followed by td",
      (m1: string, m2: string) => `
        <table>
          <tr><th>Chair of the Programme Board:<br/>${m1}</th><td>${m2}</td></tr>
          <tr><th>Form of verification</th><td>Exam</td></tr>
        </table>
        ${neighboringTopics}
      `,
      "inlineZones" as const,
      ["Form of verification: Exam"],
    ],
  ])(
    "removes staff label and values from %s across extraction and AR-13",
    async (_caseName, renderBody, expectedCounter, extraPreserved, extraContents = []) => {
      const buildGuide = (m1: string, m2: string) =>
        lodzInput(`<html><body><main>
          <div class="syllabus-name">Synthetic Relational Databases</div>
          <h2>Basic information</h2>
          <dl>
            <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
            <dt>Language of instruction</dt><dd>English</dd>
          </dl>
          <table><tr>
            <td><div class="row_header">Period</div><div>Semester 3</div></td>
            <td><div class="row_header">Total ECTS points</div><div>4</div></td>
          </tr></table>
          ${renderBody(m1, m2)}
        </main></body></html>`);

      const first = buildGuide("MARKER-1-ALPHA", "MARKER-2-ALPHA");
      const second = buildGuide("MARKER-1-BETA", "MARKER-2-BETA");

      const extraction = await extractDocument(first, lodzExtractionProfile);
      const normalized = await lodzConnector.normalizer.normalize(first);

      assertStaffExcluded(extraction, normalized, [
        "Chair",
        "Programme",
        "Board",
        "Przewodniczący Rady Kierunku",
        "MARKER-1-ALPHA",
        "MARKER-2-ALPHA",
      ]);
      const { breakdown, totalRemoved } = extraction.pii;
      expect(
        expectedCounter ? breakdown[expectedCounter] : totalRemoved,
      ).toBeGreaterThan(0);
      expect(extraction.qualityReport.needsReview).toBe(false);
      expect(extraction.fields).toMatchObject({
        code: "W02-CSC-1SO-04032-00",
        title: "Synthetic Relational Databases",
        credits: { value: "4", system: "ECTS", raw: "4" },
        period: "Semester 3",
        languages: ["English"],
      });
      const fragmentsText = allFragmentText(extraction);
      for (const text of [firstTopic, nextTopic, ...extraContents]) {
        expect(extraction.fields.contents).toContain(text);
        expect(fragmentsText).toContain(text);
        expect(normalized).toContain(text);
      }
      for (const expectedText of extraPreserved) {
        expect(normalized).toContain(expectedText);
      }

      const fp1 = await computeFingerprints(first, lodzConnector.normalizer);
      const fp2 = await computeFingerprints(second, lodzConnector.normalizer);
      expect(fp2.fileSha256).not.toBe(fp1.fileSha256);
      expect(fp2.normalizedTextSha256).toBe(fp1.normalizedTextSha256);
    },
  );

  it("preserves mixed academic colon-br cells and empty parenthesized/dash br fields", async () => {
    const sample = lodzInput(`<html><body><main>
      <div class="syllabus-name">Synthetic Relational Databases</div>
      <h2>Basic information</h2>
      <dl>
        <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
        <dt>Language of instruction</dt><dd>English</dd>
      </dl>
      <table>
        <tr><th>Chair of the Programme Board:<br/>Period</th><td>Semester 3</td></tr>
        <tr><th>Total ECTS points</th><td>4</td></tr>
      </table>
      <table><tr>
        <td><div class="row_header">Chair of the Programme Board<br/>(Przewodniczący Rady Kierunku)</div><div></div></td>
        <td><div class="row_header">Form of verification</div><div>Exam</div></td>
      </tr></table>
      <h2>Course contents</h2>
      <p>Relational algebra and query plans.</p>
      <p>Chair of the Programme Board<br/>(Przewodniczący Rady Kierunku)</p>
      <p></p>
      <p>Chair of the Programme Board -<br/>Przewodniczący Rady Kierunku</p>
      <p></p>
      <p>Transactions and MVCC isolation.</p>
    </main></body></html>`);

    const extraction = await extractDocument(sample, lodzExtractionProfile);
    const normalized = await lodzConnector.normalizer.normalize(sample);

    assertStaffExcluded(extraction, normalized, [
      "Chair of the Programme Board",
      "Przewodniczący Rady Kierunku",
    ]);
    expect(extraction.qualityReport.needsReview).toBe(false);
    expect(extraction.fields).toMatchObject({
      code: "W02-CSC-1SO-04032-00",
      credits: { value: "4", system: "ECTS", raw: "4" },
      period: "Semester 3",
      languages: ["English"],
    });
    expect(extraction.fields.contents).toContain(
      "Relational algebra and query plans.",
    );
    expect(extraction.fields.contents).toContain(
      "Transactions and MVCC isolation.",
    );
    expect(normalized).toContain("Period: Semester 3");
    expect(normalized).toContain("Form of verification");
    expect(normalized).toContain("Exam");
  });

  it.each([
    "Academic teacher-led discussions",
    "Lecturer-led discussions on graphs",
    "Lecturer-led Discussions on Graph Theory",
    "Course Lecturer-led discussions on graphs",
    "Course instructor-led Workshops on Data Structures",
    "Lecturer-led interactive small group exercises",
    "Lecturer-led problem-based learning",
    "Lecturer-led Group Discussions",
    "Lecturer-led collaborative problem solving in small groups",
  ])("keeps the teaching section under %s", async (heading) => {
    const sample = lodzInput(`<html><body><main>
      <h2>Lecturer-MARKER</h2><p>STAFFMARK</p>
      <h2>Academic teacher-MARKER</h2><p>STAFFMARK</p>
      <h2>${heading}</h2><p>Graph traversal workshop.</p>
      ${contentsHeading}<p>${firstTopic}</p>
    </main></body></html>`);
    const result = await extractDocument(sample, lodzExtractionProfile);
    const normalized = await lodzConnector.normalizer.normalize(sample);
    assertStaffExcluded(result, normalized, ["STAFFMARK", "MARKER"]);
    expect(allSerializedSections(result)).toContain(heading);
    expect(normalized).toContain(heading);
    expect(allSerializedSections(result)).toContain(
      "Graph traversal workshop.",
    );
    expect(normalized).toContain("Graph traversal workshop.");
  });

  it.each([
    "Lecturer-led discussions on graphs with marker person",
    "Academic teacher-led discussions on graphs by marker person",
    "Course coordinator-led seminars on graph theory for marker person",
    "Lecturer-led discussions on graphs<br>with marker person",
    "Lecturer-led discussions on graphs: marker person",
    "Lecturer-led Discussions on Graph Theory With Marker Person",
    "Lecturer-led discussions on marker person",
    "Lecturer-led discussions on graphs marker person",
    "Teaching staff-led marker person workshops",
    "Lecturer-led marker affiliation",
    "Lecturer-led collaborative problem solving in small groups under marker person",
  ])("excludes the entire ambiguous section under %s", async (heading) => {
    const guide = (section: string) =>
      lodzInput(`<html><body><main>
        <div class="syllabus-name">Synthetic Relational Databases</div>
        <dl>
          <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
          <dt>Total ECTS points</dt><dd>4</dd>
        </dl>
        ${section}
        ${neighboringTopics}
      </main></body></html>`);
    const section = (value: string) => `<h2>${heading}</h2><p>${value}</p>`;
    const sample = guide(section("STAFFMARK"));
    const result = await extractDocument(sample, lodzExtractionProfile);
    const normalized = await lodzConnector.normalizer.normalize(sample);
    assertStaffExcluded(result, normalized, [
      "marker",
      "Marker",
      "STAFFMARK",
      "-led",
    ]);
    for (const topic of [firstTopic, nextTopic]) {
      expect(result.fields.contents).toContain(topic);
      expect(normalized).toContain(topic);
    }
    const actual = await computeFingerprints(sample, lodzConnector.normalizer);
    for (const other of [section("REPLACEMENT"), ""]) {
      const compared = await computeFingerprints(
        guide(other),
        lodzConnector.normalizer,
      );
      expect(actual.fileSha256).not.toBe(compared.fileSha256);
      expect(actual.normalizedTextSha256).toBe(compared.normalizedTextSha256);
    }
  });

  const splitIndices = [
    "2<br>. 1",
    "2</p><p>.1",
    "2<br>. 1.",
    "2</p><p>. 1<br>. 3",
    "2.<br>1</p><p>.<br>3.",
    "(2<br>. 1)",
    "(</p><p>2<br>.1<br>)",
  ];
  it.each(
    splitIndices.flatMap((index) =>
      ["Course contents", "Teaching methods"].map((heading) => ({
        index,
        heading,
      })),
    ),
  )(
    "protects the value of split index $index in $heading",
    async ({ index, heading }) => {
      const guide = (value: string) =>
        lodzInput(`<html><body><main>
      ${neighboringTopics}
      <h2>${heading}</h2>
      <p>Lecturer: 1. STAFFMARK</p><p>${index}</p><p>${value}</p>
      <p>Graph traversal workshop.</p>
    </main></body></html>`);
      const fingerprints = [];
      for (const marker of ["MARKER", "REPLACEMENT"]) {
        const sample = guide(marker);
        const result = await extractDocument(sample, lodzExtractionProfile);
        const normalized = await lodzConnector.normalizer.normalize(sample);
        expect(result.qualityReport.needsReview).toBe(true);
        expect(result.qualityReport.reasons).toContain(
          "ambiguous_name_boundary",
        );
        expect(allSerializedSections(result)).toContain(
          "Graph traversal workshop.",
        );
        expect(normalized).toContain("Graph traversal workshop.");
        assertStaffExcluded(result, normalized, [
          "Lecturer",
          "STAFFMARK",
          marker,
        ]);
        fingerprints.push(
          await computeFingerprints(sample, lodzConnector.normalizer),
        );
      }
      expect(fingerprints[0]?.fileSha256).not.toBe(fingerprints[1]?.fileSha256);
      expect(fingerprints[0]?.normalizedTextSha256).toBe(
        fingerprints[1]?.normalizedTextSha256,
      );
    },
  );

  it.each<{
    name: string;
    html: string;
    cleanHtml?: string;
    publicTopic?: string;
    beforeContents?: string;
    requiresReview?: true;
    preserved: readonly string[];
    forbidden?: readonly string[];
  }>([
    {
      name: "an academic paragraph after a staff label with a trailing br",
      html: `<p>Chair of the Programme Board<br></p><p>Form of verification: Exam</p>`,
      preserved: ["Form of verification: Exam"],
    },
    {
      name: "a br-separated academic label and value after a staff paragraph",
      html: `<p>Chair of the Programme Board<br></p><p>Form of verification<br>Exam</p>`,
      preserved: ["Form of verification", "Exam"],
    },
    {
      name: "an academic value under a mixed staff and hours table header",
      html: `<table>
        <tr><th>Topic</th><th>Chair of the Programme Board:<br>Hours</th></tr>
        <tr><td>Indexes</td><td>15</td></tr>
      </table>`,
      preserved: ["Indexes: 15"],
    },
    {
      name: "the Hours header and value after a staff label split by br",
      html: `<table>
        <tr><th>Topic</th><th>Chair of the<br>Programme Board:<br>Hours</th></tr>
        <tr><td>Indexes</td><td>15</td></tr>
      </table>`,
      preserved: ["Topic: Hours", "Indexes: 15"],
    },
    {
      name: "a staff label split by two br elements between academic paragraphs",
      html: `<p>Chair of<br>the Programme<br>Board: MARKER</p>`,
      preserved: [],
    },
    {
      name: "the Hours header with a staff label split across divs",
      html: `<table>
        <tr><th>Topic</th><th>Hours<div>Chair of the</div><div>Programme Board: MARKER</div></th></tr>
        <tr><td>Indexes</td><td>15</td></tr>
      </table>`,
      cleanHtml: `<table>
        <tr><th>Topic</th><th>Hours</th></tr>
        <tr><td>Indexes</td><td>15</td></tr>
      </table>`,
      preserved: ["Topic: Hours", "Indexes: 15"],
    },
    {
      name: "course assessment after a staff paragraph with a trailing br",
      html: `<p>Chair of the Programme Board<br></p><p>Course assessment: Exam</p>`,
      cleanHtml: `<p>Course assessment: Exam</p>`,
      preserved: ["Course assessment: Exam"],
    },
    {
      name: "a corroborated numbered topic after a staff paragraph with a trailing br",
      html: `<p>Chair of the Programme Board<br></p><p>1. Indexing and query optimization.</p>`,
      cleanHtml: `<p>1. Indexing and query optimization.</p>`,
      publicTopic: "Indexing and query optimization.",
      preserved: ["1. Indexing and query optimization."],
    },
    {
      name: "a numbered topic corroborated by the next public paragraph",
      html: `<p>Chair of the Programme Board<br></p><p>1. ${nextTopic}</p>`,
      cleanHtml: `<p>1. ${nextTopic}</p>`,
      preserved: [`1. ${nextTopic}`],
    },
    {
      name: "an uncorroborated numbered line after a staff paragraph with a trailing br",
      html: `<p>Chair of the Programme Board<br></p><p>1. Indexing and query optimization.</p>`,
      requiresReview: true,
      cleanHtml: "",
      preserved: [],
      forbidden: ["Chair of", "Indexing and query optimization."],
    },
    {
      name: "a numbered staff name after a staff paragraph with a trailing br",
      html: `<p>Chair of the Programme Board<br></p><p>1. Prof. MARKER Z.</p>`,
      requiresReview: true,
      cleanHtml: "",
      preserved: [],
      forbidden: ["Chair of", "Prof.", "MARKER", "Z."],
    },
    {
      name: "a numbered bare staff value after a staff paragraph with a trailing br",
      html: `<p>Chair of the Programme Board<br></p><p>1. MARKER.</p>`,
      requiresReview: true,
      cleanHtml: "",
      preserved: [],
    },
    {
      name: "a corroborated numbered topic after a staff value in the same table cell",
      html: `<table><tr><td><div>Chair of the Programme Board</div><div>MARKER</div><div>1. Indexing and query optimization.</div></td></tr></table>`,
      cleanHtml: `<table><tr><td><div>1. Indexing and query optimization.</div></td></tr></table>`,
      publicTopic: "Indexing and query optimization.",
      preserved: ["1. Indexing and query optimization."],
    },
    {
      name: "an uncorroborated numbered line after a staff value in the same table cell",
      html: `<table><tr><td><div>Chair of the Programme Board</div><div>MARKER</div><div>1. Indexing and query optimization.</div></td></tr></table>`,
      requiresReview: true,
      cleanHtml: "",
      preserved: [],
      forbidden: ["Chair of", "MARKER", "Indexing and query optimization."],
    },
    {
      name: "a comma-separated compound staff label with a colon value",
      html: `<p>Course coordinator, Lecturer: MARKER-COMMA</p>`,
      cleanHtml: "",
      preserved: [],
      forbidden: ["Course coordinator", "Lecturer", "MARKER-COMMA"],
    },
    {
      name: "a semicolon-separated compound staff label with a colon value",
      html: `<p>Chair of the Programme Board; Course coordinator: MARKER-SEMICOLON</p>`,
      cleanHtml: "",
      preserved: [],
      forbidden: [
        "Chair of the Programme Board",
        "Course coordinator",
        "MARKER-SEMICOLON",
      ],
    },
    {
      name: "a numbered lowercase person and affiliation after a staff paragraph with a trailing br",
      html: `<p>Chair of the Programme Board<br></p><p>1. Marker person of faculty and department.</p>`,
      requiresReview: true,
      cleanHtml: "",
      preserved: [],
      forbidden: [
        "Chair of",
        "Marker",
        "person of faculty and department",
        "1. Marker person of faculty and department.",
      ],
    },
    {
      name: "a numbered lowercase affiliation sharing a topic term after a staff paragraph with a trailing br",
      html: `<p>Chair of the Programme Board<br></p><p>1. Marker unit of algebra and logic.</p>`,
      requiresReview: true,
      cleanHtml: "",
      preserved: [],
      forbidden: [
        "Chair of",
        "Marker",
        "unit of algebra and logic",
        "1. Marker unit of algebra and logic.",
      ],
    },
    {
      name: "a numbered -ing affiliation with of sharing a topic term after a staff paragraph with a trailing br",
      html: `<p>Chair of the Programme Board<br></p><p>1. Markering of relational engineering.</p>`,
      requiresReview: true,
      cleanHtml: "",
      preserved: [],
      forbidden: [
        "Chair of",
        "Markering",
        "of relational engineering",
        "1. Markering of relational engineering.",
      ],
    },
    {
      name: "a numbered line matching only part of a public topic",
      publicTopic: "Advanced Indexing and query optimization.",
      html: `<p>Chair of the Programme Board<br></p><p>1. Indexing and query optimization.</p>`,
      requiresReview: true,
      cleanHtml: "",
      preserved: [],
      forbidden: ["Chair of", "1. Indexing and query optimization."],
    },
    {
      name: "a numbered line repeated in another section only",
      beforeContents: `<h2>Teaching methods</h2><p>Indexing and query optimization.</p>`,
      html: `<p>Chair of the Programme Board<br></p><p>1. Indexing and query optimization.</p>`,
      requiresReview: true,
      cleanHtml: "",
      preserved: [],
      forbidden: ["Chair of", "1. Indexing and query optimization."],
    },
    {
      name: "a staff value separated by a hyphen without spaces",
      html: "<p>Lecturer-MARKER Z.</p>",
      cleanHtml: "",
      preserved: [],
      forbidden: ["Lecturer", "MARKER", "Z."],
    },
    {
      name: "a numbered list after a wrapped role",
      html: `<div><p>Lecturer<br></p></div><p>1. MARKER A.</p><p>2. MARKER B.</p>`,
      cleanHtml: "",
      requiresReview: true,
      preserved: [],
    },
    {
      name: "a numbered list after a separate staff value",
      html: "<p>Lecturer</p><p>MARKER A.</p><p>2. MARKER B.</p>",
      cleanHtml: "",
      requiresReview: true,
      preserved: [],
    },
    ...[
      "<p>Lecturer: 1.</p><p>MARKER</p>",
      "<p>Lecturer: 1. MARKER A.</p><p>2<br>. MARKER B.</p>",
      "<p>Lecturer: 1. MARKER A.</p><p>2<br>.<br>MARKER B.</p>",
      "<table><tr><th>Lecturer</th><td>1. MARKER A.</td></tr></table><p>2. MARKER B.</p>",
      "<dl><dt>Lecturer</dt><dd>1. MARKER A.</dd></dl><p>2. MARKER B.</p>",
      "<table><tr><th>Lecturer</th><td>1.</td></tr></table><p>MARKER</p>",
      "<dl><dt>Lecturer</dt><dd>1.</dd></dl><p>MARKER</p>",
      "<p>Lecturer-1.</p><p>MARKER</p>",
      ...[",<br>1.", ";<br>1.", "/<br>1.", ": 1.1.", ": 1 .", ": (1 . 2)"].map(
        (index) => `<p>Lecturer${index}</p><p>MARKER</p>`,
      ),
      ...[",", ";", "/"].map(
        (delimiter) => `<p>Lecturer${delimiter}1.</p><p>MARKER</p>`,
      ),
      "<p>Lecturer: 1. MARKER A.</p><p>(2) MARKER B.</p>",
      "<p>Lecturer: 1. MARKER A.</p><p>2 MARKER B.</p>",
      "<table><tr><th>Lecturer</th><td>1. MARKER A.</td></tr><tr></tr></table><p>2. MARKER B.</p>",
      "<table><tr><th>Hours</th><td>30</td><th>Lecturer</th><td>1. MARKER A.</td></tr></table><p>2. MARKER B.</p>",
      "<table><tr><th>Lecturer</th><td>1. MARKER A.</td><th>Hours</th><td>30</td></tr></table><p>2. MARKER B.</p>",
      "<dl><div><dt>Lecturer</dt><dd>1. MARKER A.</dd></div></dl><p>2. MARKER B.</p>",
      "<table><tr><th>Lecturer</th><td>1. MARKER A.</td></tr><tr><td>2. MARKER B.</td></tr></table>",
    ].flatMap((body) =>
      [false, true].map((teaching) => ({
        name: `a staff continuation in ${teaching ? "methods" : "contents"} after ${body}`,
        beforeContents: teaching ? `<h2>Teaching methods</h2>${body}` : "",
        html: teaching ? "" : body,
        cleanHtml: teaching
          ? undefined
          : body.includes("<th>Hours")
            ? "<table><tr><th>Hours</th><td>30</td></tr></table>"
            : "",
        requiresReview: true as const,
        preserved: [],
      })),
    ),
    ...["2.", "2 .", "(2)", "2.1."].flatMap((index) =>
      [false, true].map((corroborated) => ({
        name: `a numbered row ${index} after a staff field, corroborated: ${corroborated}`,
        html: `<table><tr><td>1.</td><td>Graph theory</td></tr><tr><td>Lecturer</td><td>MARKER A.</td></tr><tr><td>${index}</td><td>Distributed transaction processing.</td></tr></table>`,
        publicTopic: corroborated
          ? "Distributed transaction processing."
          : undefined,
        requiresReview: corroborated ? undefined : (true as const),
        preserved: ["Graph theory"],
        forbidden: corroborated
          ? ["MARKER"]
          : ["MARKER", "Distributed transaction processing."],
      })),
    ),
    {
      name: "a public numbered topic after an independent academic field",
      html: "<dl><dt>Lecturer</dt><dd>1. MARKER A.</dd><dt>Hours</dt><dd>30</dd></dl><p>2. Graph theory</p>",
      cleanHtml: "<dl><dt>Hours</dt><dd>30</dd></dl><p>2. Graph theory</p>",
      preserved: ["Graph theory"],
    },
    {
      name: "unspaced numbering after a staff value",
      html: "<p>Lecturer: 1. MARKER A.</p><p>2.MARKER B.</p>",
      cleanHtml: "",
      requiresReview: true,
      preserved: [],
    },
    {
      name: "a staff list index separated by a line break",
      html: "<p>Lecturer: 1. MARKER A.</p><p>2.<br>MARKER B.</p>",
      cleanHtml: "",
      requiresReview: true,
      preserved: [],
    },
    {
      name: "an ordered staff list outside a wrapper",
      html: "<div><p>Lecturer<br></p></div><ol><li>MARKER A.</li><li><p>MARKER B.</p></li></ol>",
      cleanHtml: "",
      requiresReview: true,
      preserved: [],
    },
    {
      name: "a numbered list in a separate teaching section",
      beforeContents:
        "<h2>Teaching methods</h2><p>Lecturer: 1. MARKER A.</p><p>2. MARKER B.</p>",
      html: "",
      requiresReview: true,
      preserved: [],
    },
    {
      name: "a numbered list beginning on the staff label line",
      html: `<p>Lecturer: 1. MARKER A.</p><p>2. MARKER B.</p>`,
      cleanHtml: "",
      requiresReview: true,
      preserved: [],
    },
    {
      name: "a repeated numbered affiliation wrapped in a different container",
      html: `<p>Lecturer<br></p><p>1. Marker unit of algebra and logic.</p>
        <div><p>2. Marker unit of algebra and logic.</p></div>`,
      requiresReview: true,
      cleanHtml: "",
      preserved: [],
      forbidden: ["Lecturer", "Marker", "unit of algebra and logic"],
    },
    ...[
      "discussions",
      "group discussions",
      "small group tutorials",
      "discussions on graphs",
      "discussions on operating systems",
      "collaborative problem solving in small groups",
      "hands-on exploration of graph algorithms.",
      "case studies on graph traversal",
      "small group work on graphs",
    ].map((method) => ({
      name: `a hyphenated teaching method in an academic paragraph: ${method}`,
      html: `<p>Lecturer-led ${method}</p>`,
      preserved: [`Lecturer-led ${method}`],
    })),
    {
      name: "method followed by an independent topic after a break",
      html: "<p>Lecturer-led discussions on operating systems<br>Distributed systems.</p>",
      preserved: [
        "Lecturer-led discussions on operating systems",
        "Distributed systems.",
      ],
    },
    {
      name: "method with a staff attribution in the next paragraph",
      html: "<p>Lecturer-led discussions on operating systems</p><p>with MARKER</p>",
      cleanHtml: "<p>Lecturer-led discussions on operating systems</p>",
      preserved: ["Lecturer-led discussions on operating systems"],
      forbidden: ["MARKER"],
    },
    {
      name: "a detached staff connector before its value",
      html: "<p>Lecturer-led discussions on operating systems</p><p>with</p><p>MARKER</p>",
      cleanHtml: "<p>Lecturer-led discussions on operating systems</p>",
      preserved: ["Lecturer-led discussions on operating systems"],
      forbidden: ["MARKER"],
    },
    {
      name: "a sentence describing the work of students after a method",
      html: "<p>Lecturer-led discussions on operating systems</p><p>With graph algorithms, students model networks.</p>",
      preserved: [
        "Lecturer-led discussions on operating systems",
        "With graph algorithms, students model networks.",
      ],
    },
    {
      name: "method followed by an independent academic field after a break",
      html: "<p>Lecturer-led discussions on operating systems<br>Hours: 30</p>",
      preserved: ["Lecturer-led discussions on operating systems", "Hours: 30"],
    },
    ...[
      "-led MARKER",
      "-led discussions: MARKER",
      "-led discussions with Prof. MARKER",
      " - led MARKER",
      "-led-MARKER",
      "-led discussions MARKER",
      "-led marker person",
      "-led marker person of faculty and department",
      "-led discussions by marker person",
      "-led discussions on graphs with marker person",
      "-led discussions on operating systems with marker person",
      "-led discussions on operating systems<br>with MARKER",
      "-led discussions on graphs<br>MARKER",
      "-led group work<br>with MARKER",
      "-led case studies on graph traversal by marker person",
    ].map((suffix) => ({
      name: `a personal value after a hyphen: ${suffix}`,
      html: `<p>Lecturer${suffix}</p>`,
      cleanHtml: "",
      preserved: [],
      forbidden: ["Lecturer", "MARKER", "marker person"],
    })),
    ...splitIndices.map((index) => ({
      name: `a corroborated topic after a split index ${index}`,
      html: `<p>Lecturer: MARKER</p><p>${index}</p><p>Graph theory and logic.</p>`,
      cleanHtml: `<p>${index}</p><p>Graph theory and logic.</p>`,
      publicTopic: "Graph theory and logic.",
      preserved: ["Graph theory and logic."],
    })),
    ...["2<br>. 1<br>", "2</p><p>. 1 ", "(2<br>.1) "].map((index) => ({
      name: `an independently corroborated topic sharing an index line ${index}`,
      html: `<p>Lecturer: MARKER</p><p>${index}Graph theory and logic.</p>`,
      cleanHtml: `<p>${index}Graph theory and logic.</p>`,
      publicTopic: "Graph theory and logic.",
      preserved: ["Graph theory and logic."],
    })),
    ...["2 . 1", "2 . 1.", "2", "(2 . 1)"].map((index) => ({
      name: `a corroborated topic with index ${index}`,
      html: `<p>Lecturer: MARKER</p><p>${index} Graph theory and logic.</p>`,
      cleanHtml: `<p>${index} Graph theory and logic.</p>`,
      publicTopic: "Graph theory and logic.",
      preserved: [`${index} Graph theory and logic.`],
    })),
    {
      name: "a numbered affiliation repeated only in personal text",
      html: `<p>Lecturer<br></p><p>Markering of relational engineering.</p>
        <p>Chair of the Programme Board<br></p><p>1. Markering of relational engineering.</p>`,
      requiresReview: true,
      cleanHtml: "",
      preserved: [],
      forbidden: [
        "Lecturer",
        "Chair of",
        "Markering",
        "of relational engineering",
      ],
    },
  ])("handles $name in Course contents", async (testCase) => {
    const { html, cleanHtml, preserved, forbidden } = testCase;
    const buildGuide = (body: string) =>
      lodzInput(`<html><body><main>
      <div class="syllabus-name">Synthetic Relational Databases</div>
      <dl>
        <dt>Course code</dt><dd>W02-CSC-1SO-04032-00</dd>
        <dt>Total ECTS points</dt><dd>4</dd>
        <dt>Period</dt><dd>Semester 3</dd>
        <dt>Language of instruction</dt><dd>English</dd>
      </dl>
      ${testCase.beforeContents ?? ""}
      ${contentsHeading}
      <p>${firstTopic}</p>
      ${testCase.publicTopic ? `<p>${testCase.publicTopic}</p>` : ""}
      ${body}
      <p>${nextTopic}</p>
    </main></body></html>`);

    const sample = buildGuide(html);
    const extraction = await extractDocument(sample, lodzExtractionProfile);
    const normalized = await lodzConnector.normalizer.normalize(sample);
    const sectionsText = allSerializedSections(extraction);
    const fieldsText = JSON.stringify(extraction.fields);
    const fragmentsText = allFragmentText(extraction);
    const contentFragments = extraction.fragments
      .filter((fragment) => fragment.field === "contents")
      .map((fragment) => fragment.text)
      .join("\n");

    expect
      .soft(extraction.qualityReport.needsReview)
      .toBe(testCase.requiresReview ?? false);
    if (testCase.requiresReview) {
      const capture = await computeFingerprints(
        sample,
        lodzConnector.normalizer,
      );
      expect
        .soft(capture.normalizerVersion)
        .toBe(`${LODZ_NORMALIZER_VERSION}+partial`);
      expect
        .soft(extraction.qualityReport.reasons)
        .toContain("ambiguous_name_boundary");
    }
    expect.soft(extraction.fields).toMatchObject({
      code: "W02-CSC-1SO-04032-00",
      title: "Synthetic Relational Databases",
      credits: { value: "4", system: "ECTS", raw: "4" },
      period: "Semester 3",
      languages: ["English"],
    });
    const publicTopics = testCase.publicTopic ? [testCase.publicTopic] : [];
    if (testCase.publicTopic && !testCase.requiresReview) {
      expect(
        (await computeFingerprints(sample, lodzConnector.normalizer))
          .normalizerVersion,
      ).toBe(LODZ_NORMALIZER_VERSION);
      expect(contentFragments.split(testCase.publicTopic)).toHaveLength(3);
      expect(
        extraction.fields.contents?.split(testCase.publicTopic),
      ).toHaveLength(3);
      expect(normalized?.split(testCase.publicTopic)).toHaveLength(3);
    }
    for (const text of [firstTopic, ...publicTopics, ...preserved, nextTopic]) {
      expect.soft(extraction.fields.contents).toContain(text);
      expect.soft(contentFragments).toContain(text);
      expect.soft(normalized).toContain(text);
    }
    const extractedPayload = JSON.stringify(extraction);
    for (const staffText of forbidden ?? ["MARKER", "Chair of"]) {
      expect.soft(sectionsText).not.toContain(staffText);
      expect.soft(fieldsText).not.toContain(staffText);
      expect.soft(fragmentsText).not.toContain(staffText);
      expect.soft(extractedPayload).not.toContain(staffText);
      expect.soft(normalized).not.toContain(staffText);
    }
    if (cleanHtml !== undefined) {
      const actual = await computeFingerprints(
        sample,
        lodzConnector.normalizer,
      );
      const clean = await computeFingerprints(
        buildGuide(cleanHtml),
        lodzConnector.normalizer,
      );
      expect.soft(actual.fileSha256).not.toBe(clean.fileSha256);
      expect.soft(actual.normalizedTextSha256).toBe(clean.normalizedTextSha256);
    }
  });
});

describe("FU-10 · staff heading boundaries", () => {
  const { extractionProfile, normalizer } = lodzConnector;
  const topic = "Compare two finite grammars.";
  const offer = "<h3>Teaching language</h3><p>English</p>";
  const contents = `<h3>Course contents</h3><p>${topic}</p>`;
  const period = "<dl><dt>Period</dt><dd>MARKER</dd></dl>";

  async function checkLayout(
    layout: string,
    withheldPeriod = false,
    interruptedCredits = false,
  ) {
    const sample = (marker: string) =>
      lodzInput(`<main><div class="syllabus-name">Synthetic grammar lab</div>
        <h2>Basic information</h2><table>
          <tr><th>Course code</th><td>SYN-GA-88</td></tr>
          <tr><th>Total ECTS points</th><td>4,375</td></tr>
          <tr><th>Semester</th><td>Semester 7</td></tr>
        </table>${layout.replaceAll("MARKER", marker)}</main>`);
    const input = sample("SYN_PERSON_A");
    const result = await extractDocument(input, extractionProfile);
    const text = await normalizer.normalize(input);
    assertStaffExcluded(result, text, ["SYN_PERSON_", "Course Lecturer(s)"]);
    const first = await computeFingerprints(input, normalizer);
    const changed = sample("SYN_PERSON_BETA");
    const second = await computeFingerprints(changed, normalizer);
    expect(await normalizer.normalize(changed)).toBe(text);
    expect(first.fileSha256).not.toBe(second.fileSha256);
    expect(first.normalizedTextSha256).toBe(second.normalizedTextSha256);
    expect(first.normalizerVersion).toBe(
      LODZ_NORMALIZER_VERSION + (withheldPeriod ? "+partial" : ""),
    );
    expect(result.fields.period).toBe(withheldPeriod ? null : "Semester 7");
    expect(result.fields.contents).toBe(topic);
    if (interruptedCredits) {
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.reasons.toSorted()).toEqual([
        "doubtful:credits:unlocatable_evidence",
        "doubtful:period:unlocatable_evidence",
        "missing:credits",
      ]);
    } else {
      expect(result.fields.credits?.value).toBe("4.375");
    }
    for (const [field, literal] of [
      ["period", "Semester 7"],
      ["credits", "4,375"],
      ["contents", topic],
      ["languages", "English"],
    ] as const) {
      const quotes = result.fragments.filter((f) => f.field === field);
      expect(quotes.map((f) => f.text)).toEqual(
        interruptedCredits && field === "credits" ? [] : [literal],
      );
      expect(text).toContain(literal);
      for (const { locator } of quotes) {
        expect(locator.selector).toBeTruthy();
        expect(
          result.document.sections.some(
            (section) =>
              section.heading === locator.section &&
              section.text.slice(locator.startOffset, locator.endOffset) ===
                literal,
          ),
        ).toBe(true);
      }
    }
    return { result, text, input };
  }

  it.each([
    ["section", "<div><h2>Availability</h2></div>"],
    ["article", "<section><div><h1>Schedule</h1></div></section>"],
    ["section", "<div><div><h4>Office hours</h4></div></div>"],
    ["article", "<h2>Schedule</h2>"],
  ])("keeps the period private inside %s after %s", async (tag, inner) => {
    const { result, text } = await checkLayout(
      `<${tag}><h2>Course Lecturer(s)</h2>${inner}${period}</${tag}>
       <section>${offer}</section><article>${contents}</article>`,
      true,
    );
    expect(result.fields.languages).toEqual(["English"]);
    expect(result.qualityReport.reasons).toEqual([
      "doubtful:period:unlocatable_evidence",
    ]);
    expect(text).toContain("unlocatable_evidence");
  });

  it.each([
    ["before", false],
    ["after", false],
    ["before", true],
    ["after", true],
  ] as const)(
    "preserves academic siblings %s staff (nested %s)",
    async (order, nested) => {
      const staff =
        "<section><h2>Course Lecturer(s)</h2><p>MARKER</p></section>";
      const academic = `<section>${offer}</section><article>${contents}</article>`;
      const blocks = order === "before" ? academic + staff : staff + academic;
      const { result } = await checkLayout(
        nested
          ? `<article><div>${blocks.replaceAll("h3", "h5")}</div></article>`
          : blocks,
      );
      expect(result.fields.languages).toEqual(["English"]);
      expect(result.qualityReport.reasons).toEqual([]);
    },
  );

  it.each([
    ["h4", "<div><section>STAFF</section></div>"],
    ["h6", "<section><div>STAFF</div></section>"],
    ["h4", "STAFF"],
    ["h5", "<div>STAFF</div>"],
  ])(
    "keeps uncertainty when removing a %s qualifier in %s",
    async (tag, wrapper) => {
      const staff = `<${tag}>Course Lecturer(s)</${tag}><div><h2>Schedule</h2></div>${period}`;
      const { result, text } = await checkLayout(
        `<article><div>${offer}</div>${wrapper.replace("STAFF", staff)}</article>
        <section>${contents}</section>`,
        true,
      );
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons.toSorted()).toEqual([
        "doubtful:languages:unlocatable_evidence",
        "doubtful:period:unlocatable_evidence",
      ]);
      expect(text).toContain("unlocatable_evidence");
    },
  );

  it("keeps an unlabelled continuation private until an academic sibling heading", async () => {
    const { result } = await checkLayout(
      `<section><h2>Course Lecturer(s)</h2></section>
       <div><table><tr><td><h2>Schedule</h2></td></tr></table>${period}</div>
       <article>${offer}</article><section>${contents}</section>`,
      true,
    );
    expect(result.qualityReport.reasons).toEqual([
      "doubtful:period:unlocatable_evidence",
    ]);
    expect(result.fields.languages).toEqual(["English"]);
  });

  it.each(["before", "after"])(
    "keeps a deeper contents chapter with a language chapter %s staff",
    async (order) => {
      const language = `<section>${offer.replaceAll("h3", "h2")}</section>`;
      const staff =
        "<section><h2>Course Lecturer(s)</h2><p>MARKER</p></section>";
      const { result } = await checkLayout(
        (order === "before" ? language + staff : staff + language) +
          `<article>${contents}</article>`,
      );
      expect(result.fields.languages).toEqual(["English"]);
      expect(result.qualityReport.reasons).toEqual([]);
    },
  );

  it("tracks the outer language across a separately headed child section", async () => {
    const { result } = await checkLayout(
      `<article>${offer}
       <section><h3>Chair of the Programme Board</h3><p>MARKER</p></section>
       <section><h4>Course Lecturer(s)</h4><p>MARKER</p></section>
       </article><article>${contents}</article>`,
    );
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toEqual([
      "doubtful:languages:unlocatable_evidence",
    ]);
  });

  it("resumes a flat staff range at an independently labelled chapter", async () => {
    const { result } = await checkLayout(
      `<h2>Course Lecturer(s)</h2>
       <div><h2>Availability</h2></div>${period}
       <section>${offer.replaceAll("h3", "h2")}</section>
       <article>${contents}</article>`,
      true,
    );
    expect(result.fields.languages).toEqual(["English"]);
    expect(result.qualityReport.reasons).toEqual([
      "doubtful:period:unlocatable_evidence",
    ]);
  });

  const wrap = (tag: string, body: string) =>
    tag !== "flat" ? `<${tag}>${body}</${tag}>` : body;
  const staffTitle = "<h2>Course Lecturer(s)</h2>";
  const row = (label: string, value: string) =>
    `<tr><th>${label}</th><td>${value}</td></tr>`;
  const table = (code: string, amount: string) =>
    `<table>${row("Course code", code)}${row("Total ECTS points", amount)}${row("Period", "MARKER")}</table>`;
  const list = (code: string, language: string) =>
    `<dl><div><dt>Course code</dt><dd>${code}</dd></div>
      <div><dt>Teaching language</dt><dd>${language}</dd></div>
      <dt>Period</dt><dd>MARKER</dd></dl>`;
  const custom = (heading: string, body: string) =>
    `<div class="table-responsive"><span class="cc-table-header">${heading}</span>${body}</div>`;
  const availability = `<aside><div><h1>Availability</h1></div>${period}</aside>`;
  const emptyTitle = "<h3>Learning outcomes</h3>";
  const noIdentity = table("", "");
  const firstOutcome = "Explain an invariant for the graph.";
  const secondOutcome = "Compare two accepting paths.";
  it.each([
    [
      "Language of instruction",
      `<table>${row("Language of instruction", "English")}</table>`,
      "English",
      "TD",
    ],
    [
      "Lecture languages",
      `<table>${row("Teaching language", "English")}</table>`,
      "English",
      "TD",
    ],
    [
      "Teaching language",
      "<dl><div><dt>Lecture language</dt><dd>English</dd></div></dl>",
      "English",
      "DD",
    ],
    [
      "Lecture language",
      '<div><table><tr><td><div class="row_header">Teaching language</div><div>English</div></td></tr></table></div>',
      "English",
      "TD",
    ],
    ["Teaching language", "<p>Teaching language: English</p>", "English", "P"],
    [
      "Learning outcomes",
      `<div><p>${firstOutcome}</p><p>${secondOutcome}</p></div>`,
      `${firstOutcome}\n${secondOutcome}`,
      "DIV",
    ],
    [
      "Learning outcomes",
      `<p><span aria-hidden="true">→</span> ${firstOutcome}</p>`,
      `→ ${firstOutcome}`,
      "P",
    ],
    [
      "Course’s learning outcomes",
      `<ul><li>${firstOutcome}</li><li>${secondOutcome}</li></ul>`,
      `${firstOutcome}\n${secondOutcome}`,
      "UL",
    ],
  ] as const)(
    "keeps a local %s value with its original citation in %s",
    async (heading, body, literal, tag) => {
      const language = literal === "English";
      const staff = `<section>${staffTitle}<p>MARKER</p></section>`;
      const peers =
        (language ? "" : `<section>${offer}</section>`) +
        `<aside>${contents}</aside>`;
      for (const rank of ["h2", "h6"]) {
        const chapter = `<article><div>${wrap(rank, heading)}${body}</div></article>`;
        for (const layout of [
          staff + chapter + peers,
          peers + staff + chapter,
          chapter + staff + peers,
        ]) {
          const { result, text, input } = await checkLayout(layout);
          expect(result.qualityReport.reasons).toEqual([]);
          expect(result.fields.languages).toEqual(["English"]);
          expect(result.fields.learningOutcomes).toBe(
            language ? null : literal,
          );
          expect(text).toContain(literal);
          const quotes = result.fragments.filter(
            (f) => f.field === (language ? "languages" : "learningOutcomes"),
          );
          expect(quotes.map((f) => f.text)).toEqual([literal]);
          const original = parse(
            serialize(parseHtml(new TextDecoder().decode(input.bytes))),
          );
          for (const { locator } of quotes) {
            expect(locator.section).toBe(heading);
            const section = result.document.sections.find(
              (s) => s.heading === heading,
            );
            expect(
              section?.text.slice(locator.startOffset, locator.endOffset),
            ).toBe(literal);
            const nodes = original.querySelectorAll(locator.selector ?? "");
            expect(nodes).toHaveLength(1);
            const value = language ? nodes[0] : nodes[0]?.nextElementSibling;
            expect(value?.tagName).toBe(tag);
            if (language) {
              expect(value?.text).toContain(literal);
            } else
              expect(
                literal.includes("\n")
                  ? value?.children.map((child) => child.text).join("\n")
                  : value?.text,
              ).toBe(literal);
          }
        }
      }
    },
  );

  it.each([
    ["empty heading", `<div>${emptyTitle}</div>${availability}`],
    [
      "adjacent chapter",
      `<section>${emptyTitle}</section><article><p>Unrelated prose.</p>${period}</article>`,
    ],
    ["separators", `${emptyTitle}<p> &nbsp; — • : | … </p>${period}`],
    [
      "hidden heading",
      `<h3 hidden>Learning outcomes</h3><p>Unrelated prose.</p>${period}`,
    ],
    [
      "hidden heading text",
      `<h3><span hidden>Learning outcomes</span></h3><p>Unrelated prose.</p>${period}`,
    ],
    [
      "nested custom heading",
      `${emptyTitle}${custom("Availability", "<p>MARKER</p>")}${period}`,
    ],
    [
      "hidden code label",
      list("SYN-GA-88", "English").replace("<dt>", "<dt hidden>"),
    ],
    [
      "unpaired definition",
      `<dl><dt>Course code</dt><dd>SYN-GA-88</dd><div><blockquote><dt>Teaching language</dt><dd>English</dd></blockquote></div><dt>Period</dt><dd>MARKER</dd></dl>`,
    ],
    ["empty blocks", `${emptyTitle}<div><p><br></p></div>${period}`],
    [
      "staff lines",
      `${emptyTitle}<div><p>Course Lecturer(s)</p><p>MARKER</p></div>${period}`,
    ],
    [
      "split staff role",
      `${emptyTitle}<div><p>Chair of the</p><p>Programme Board</p><p>MARKER</p></div>${period}`,
    ],
    [
      "empty language definition",
      `<h3>Teaching language</h3><dl><dt>Teaching language</dt><dd></dd><dd>English</dd></dl>${period}`,
    ],
    [
      "split period",
      `${emptyTitle}<div><p>Semester</p><p>MARKER</p></div>${period}`,
    ],
    [
      "decorated empty language",
      `<h3>Teaching language</h3><table>${row("Lecture languages", "<span hidden>English</span>")}</table>${period}`,
    ],
    [
      "shifted language",
      `<h3>Teaching language</h3><table><tr><th>Teaching language</th><td></td><td>English</td></tr></table>${period}`,
    ],
    [
      "staff language",
      `<h3>Teaching language</h3><table>${row("Lecture languages", "MARKER")}</table>${period}`,
    ],
    [
      "different language field",
      `<h3>Teaching language</h3><table>${row("Semester", "English")}</table>${period}`,
    ],
    [
      "decoration",
      `${emptyTitle}<p><span aria-hidden="true">Icon</span></p>${period}`,
    ],
    ["nested period", `${emptyTitle}<div><p>Semester: MARKER</p></div>`],
    ["different field", `${emptyTitle}<p>Course code: SYN-GA-88</p>${period}`],
    [
      "unrelated header row",
      `${emptyTitle}<table><tr><th>Period</th><th>Semester</th></tr><tr><td>Semester 2</td><td>Semester 4</td></tr></table>${availability}`,
    ],
    [
      "indices alone",
      `${emptyTitle}<table><tr><td>1</td><td>3</td></tr></table>${availability}`,
    ],
    [
      "partial label",
      list("SYN-GA-88", "English").replace(
        "Teaching language",
        "Teaching language details",
      ),
    ],
    [
      "empty topic column",
      `${emptyTitle}<table><tr><th>Index</th><th>Learning outcomes</th><th>Other</th></tr><tr><td>1.</td><td></td><td>Unrelated prose.</td></tr></table>${availability}`,
    ],
    ["empty table", `<h3>Availability</h3>${noIdentity}`],
    ["empty definition", list("&nbsp;", "<span></span>")],
    ["missing code", table("—", "4,375"), true],
    ["missing credit", table("SYN-GA-88", "<div><br></div>")],
    ["incomplete credit", table("SYN-GA-88", "4,375 +"), true],
    ["incomplete language", list("SYN-GA-88", "English /")],
    ["label as value", list("Course code", "English")],
    [
      "nested record",
      table("SYN-GA-88", `<table>${row("Total ECTS points", "4,375")}</table>`),
      true,
    ],
    [
      "detached value",
      `<dl><dt>Course code</dt><dd>SYN-GA-88</dd><dt>Teaching language</dt><div><dd>English</dd></div><dt>Period</dt><dd>MARKER</dd></dl>`,
    ],
    [
      "labels alone",
      `${emptyTitle}<table><tr><th>Course code</th><th>Total ECTS points</th></tr></table>${period}`,
    ],
    ["unrelated pair", `<h3>Teaching language</h3>${table("", "4,375")}`, true],
    ["hidden value", list("SYN-GA-88", "<span hidden>English</span>")],
    [
      "nested chapter",
      `<dl><dt>Course code</dt><dd>SYN-GA-88</dd><section><dt>Teaching language</dt><dd>English</dd></section><dt>Period</dt><dd>MARKER</dd></dl>`,
    ],
    [
      "separate row group",
      `<table><tbody>${row("Course code", "SYN-GA-88")}${row("Period", "MARKER")}</tbody><tbody>${row("Teaching language", "English")}</tbody></table>`,
    ],
    [
      "intervening heading",
      `<dl><dt>Course code</dt><dd>SYN-GA-88</dd><dt>Period</dt><dd>MARKER</dd><div><h4>Other</h4><dt>Teaching language</dt><dd>English</dd></div></dl>`,
    ],
    ["incomplete code", list("SYN-", "English")],
    [
      "unrelated prose after inline period",
      `${emptyTitle}Period: MARKER<p>Unrelated prose.</p>`,
    ],
  ] as const)(
    "requires local academic evidence after staff with %s",
    async (_, body, interruptedCredits: boolean = false) => {
      const staff = `<section>${staffTitle}</section>${body}`;
      const academic = `<article>${offer}</article><aside>${contents}</aside>`;
      for (const layout of [
        staff + academic,
        `<article>${academic}<div>${staff}</div></article>`,
      ]) {
        const { result, text } = await checkLayout(
          layout,
          true,
          interruptedCredits,
        );
        expect(result.fields.languages).toEqual(["English"]);
        expect(result.fields.learningOutcomes).toBeNull();
        expect(result.qualityReport.reasons).toContain(
          "doubtful:period:unlocatable_evidence",
        );
        expect(text).not.toContain("Learning outcomes");
      }
    },
  );

  it.each(["<tr><th>Index</th><th>Learning outcomes</th></tr>", ""])(
    "retains an academic table with local data after staff and header %s",
    async (header) => {
      const outcome = "Explain an invariant for the example.";
      for (const cell of [
        outcome,
        `<p>${outcome}</p><p>${secondOutcome}</p>`,
      ]) {
        const chapter = `<article>${emptyTitle}<table>${header}
          <tr><td>1.</td><td>${cell}</td></tr></table></article>`;
        const { result, text } = await checkLayout(
          `<section>${staffTitle}<p>MARKER</p></section>${chapter}
           <aside>${offer}</aside><section>${contents}</section>`,
        );
        const expected =
          cell === outcome ? outcome : `${outcome}\n${secondOutcome}`;
        expect(result.fields.learningOutcomes).toContain(expected);
        expect(result.qualityReport.reasons).toEqual([]);
        expect(text).toContain(expected);
      }
    },
  );

  it.each([
    [
      "Period",
      "<tr><th>Period</th><th>Other</th></tr><tr><td>Semester 2</td><td>Semester 4</td></tr>",
    ],
    ["Semester", "<tr><td>1.</td><td>Semester 4</td></tr>"],
  ])(
    "cannot use a custom %s table as its own evidence",
    async (label, rows) => {
      const { result } = await checkLayout(
        custom("Course Lecturer(s)", "<table><tr><td>Staff</td></tr></table>") +
          custom(label, `<table>${rows}</table>`) +
          availability +
          `<section>${offer}</section><aside>${contents}</aside>`,
        true,
      );
      expect(result.qualityReport.reasons).toEqual([
        "doubtful:period:unlocatable_evidence",
      ]);
    },
  );

  it.each([
    noIdentity,
    table("SYN-GA-88", ""),
    `<table>${row("Period", "MARKER")}</table>`,
  ])(
    "does not resume at an adjacent custom table without its own data %s",
    async (body) => {
      const { result } = await checkLayout(
        custom(
          "Course Lecturer(s)",
          "<table><tr><td>MARKER</td></tr></table>",
        ) +
          custom("Schedule", body) +
          `<section>${offer}</section><aside>${contents}</aside>`,
        true,
      );
      expect(result.fields.languages).toEqual(["English"]);
    },
  );

  it.each([
    "<p>—</p>",
    "<div><span></span></div>",
    "<table><tr><th>Course code</th></tr></table>",
    '<div><p><span aria-hidden="true">→</span></p><p>—</p></div>',
    `<table>${row("Learning outcomes", "")}</table>`,
  ])(
    "does not let a title with %s end an enclosing language offer",
    async (body) => {
      const declaration = `<article><div>${offer}</div><div>${emptyTitle}${body}</div>
        <section><h5>Instructor (s):</h5><p>MARKER</p></section></article>`;
      const topics = `<aside>${contents.replaceAll("h3", "h6")}</aside>`;
      for (const layout of [declaration + topics, topics + declaration]) {
        const { result } = await checkLayout(layout);
        expect(result.fields.languages).toEqual([]);
        expect(result.qualityReport.reasons).toEqual([
          "doubtful:languages:unlocatable_evidence",
        ]);
      }
    },
  );

  it.each([
    [
      "table",
      table("<span>SYN-GA-88</span>", "4,375"),
      `<section>${offer}</section>`,
    ],
    [
      "list",
      list("SYN-GA-88", "<span>English</span>"),
      `<table>${row("Total ECTS points", "4,375")}</table>`,
    ],
  ])(
    "resumes at a complete local %s record after staff",
    async (_, record, other) => {
      const sample = (marker: string) =>
        lodzInput(`<main><div class="syllabus-name">Synthetic grammar lab</div>
        <section>${staffTitle}</section><div><h2>${marker}</h2></div>
        <article><div>${record.replace("MARKER", "Semester 7")}</div></article>
        ${other}<aside>${contents}</aside></main>`);
      const first = sample("SYN_PERSON_A");
      const result = await extractDocument(first, extractionProfile);
      assertStaffExcluded(result, await normalizer.normalize(first), [
        "SYN_PERSON_",
      ]);
      expect(result.qualityReport.reasons).toEqual([]);
      expect(result.fields).toMatchObject({
        code: "SYN-GA-88",
        period: "Semester 7",
        languages: ["English"],
        contents: topic,
        credits: { value: "4.375" },
      });
      expect(result.fragments.map(({ text }) => text)).toEqual(
        expect.arrayContaining([
          "SYN-GA-88",
          "4,375",
          "English",
          "Semester 7",
          topic,
        ]),
      );
      const a = await computeFingerprints(first, normalizer);
      const b = await computeFingerprints(
        sample("SYN_PERSON_BETA"),
        normalizer,
      );
      expect(a.normalizerVersion).toBe(LODZ_NORMALIZER_VERSION);
      expect(a.fileSha256).not.toBe(b.fileSha256);
      expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
    },
  );

  const chapters = ["section", "article", "aside", "div", "flat"];
  it.each(
    chapters.flatMap((staff) =>
      chapters.map((continuation, index) => ({ staff, continuation, index })),
    ),
  )(
    "keeps staff private from $staff through $continuation until the academic blocks",
    async ({ staff, continuation, index }) => {
      const rank = index % 2 ? "h1" : "h4";
      const privateBlock =
        wrap(staff, `<div>${staffTitle}</div>`) +
        wrap(continuation, `<div>${wrap(rank, "Schedule")}</div>${period}`);
      const language = wrap(
        "article",
        wrap("div", offer.replaceAll("h3", "h4")),
      );
      const topics = wrap(
        index % 2 ? "div" : "aside",
        wrap("div", contents.replaceAll("h3", "h5")),
      );
      for (const layout of [
        privateBlock + language + topics,
        `<article><div>${topics}${language}${privateBlock}</div></article>`,
      ]) {
        const { result, text } = await checkLayout(layout, true);
        expect(result.fields.languages).toEqual(["English"]);
        expect(result.qualityReport.reasons).toEqual([
          "doubtful:period:unlocatable_evidence",
        ]);
        expect(text).not.toContain("Schedule");
      }
    },
  );

  it.each([
    `<section>${staffTitle}<article><h1>Course contents</h1>${period}</article></section>`,
    `<div>${staffTitle}<h4>Teaching language</h4>${period}</div>`,
    `${staffTitle}<div><h4>Teaching language</h4>${period}</div>`,
    `<div class="table-responsive">
      <span class="cc-table-header">Course Lecturer(s)</span>
      <table><tr><td>MARKER</td></tr></table></div>
      <div class="table-responsive"><span class="cc-table-header">Schedule</span>
      <table><tr><th>Period</th><td>MARKER</td></tr></table></div>`,
    `<aside>${staffTitle}</aside><div class="table-responsive">
      <span class="cc-table-header">Schedule</span>
      <table><tr><th>Period</th><td>MARKER</td></tr></table></div>`,
  ])("rejects a subordinate or unverified boundary in %s", async (staff) => {
    const { result } = await checkLayout(
      `${staff}<div>${offer}</div><div>${contents.replaceAll("h3", "h6")}</div>`,
      true,
    );
    expect(result.fields.languages).toEqual(["English"]);
    expect(result.qualityReport.reasons).toEqual([
      "doubtful:period:unlocatable_evidence",
    ]);
  });

  it("keeps a deeper academic chapter after an unverified language subdivision", async () => {
    const { result } = await checkLayout(
      `${offer}<div><h4>Unknown</h4></div>
       <section><h5>Course Lecturer(s)</h5><p>MARKER</p></section>
       <aside><div>${contents.replaceAll("h3", "h6")}</div></aside>`,
    );
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toEqual([
      "doubtful:languages:unlocatable_evidence",
    ]);
  });

  it.each(["section", "article", "aside", "div"])(
    "retains the enclosing language uncertainty through an editorial title in %s",
    async (tag) => {
      const heading = offer.replaceAll("h3", "h2");
      const editorial = wrap(tag, "<div><div><h2>Details</h2></div></div>");
      const qualifier = wrap(
        tag,
        "<div><h5>Instructor (s):</h5><p>MARKER</p></div>",
      );
      const declaration = `<article><div>${heading}</div>${editorial}${qualifier}</article>`;
      const topics = `<aside>${contents.replaceAll("h3", "h6")}</aside>`;
      for (const layout of [declaration + topics, topics + declaration]) {
        const { result, text } = await checkLayout(layout);
        expect(result.fields.languages).toEqual([]);
        expect(result.qualityReport.reasons).toEqual([
          "doubtful:languages:unlocatable_evidence",
        ]);
        expect(text).toContain("unlocatable_evidence");
      }
    },
  );
});

describe("FU-10 · conditional languages and conflicting period evidence", () => {
  const buildLodzGuide = (options: {
    language?: string;
    periodCells?: string;
    beforeBasics?: string;
    afterTable?: string;
  }) =>
    lodzInput(`<html><body><main>
      <div class="syllabus-name">Synthetic Software Verification</div>
      ${options.beforeBasics ?? ""}
      <h2>Basic information</h2>
      <dl>
        <dt>Course code</dt><dd>W02-SYN-001</dd>
        <dt>Language of instruction</dt><dd>${options.language ?? "English"}</dd>
        <dt>Course coordinator</dt><dd>SYNTHETIC-LODZ-STAFF</dd>
      </dl>
      <table><tr>
        ${options.periodCells ?? `<td><div class="row_header">Period</div><div>Semester 3</div></td>`}
        <td><div class="row_header">Total ECTS points</div><div>5</div></td>
      </tr></table>
      ${options.afterTable ?? ""}
      <h2>Course contents</h2>
      <p>Static analysis and model checking.</p>
    </main></body></html>`);

  it.each([
    "English if requested",
    "English on request",
    "English upon request",
    "English if required",
    "English, if necessary",
    "English at request",
    "English, conditionally",
  ])(
    "flags conditional language declaration %j for review without asserting it",
    async (rawLanguage) => {
      const extraction = await extractDocument(
        buildLodzGuide({ language: rawLanguage }),
        lodzExtractionProfile,
      );

      expect(extraction.fields.languages).toEqual([]);
      expect(extraction.qualityReport.needsReview).toBe(true);
      expect(extraction.qualityReport.doubtfulFields).toContainEqual({
        field: "languages",
        reason: "conditional_language",
      });
      expect(extraction.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      const languageFragments = extraction.fragments.filter(
        (fragment) => fragment.field === "languages",
      );
      expect(languageFragments).toHaveLength(1);
      expect(languageFragments[0]?.text).toBe(rawLanguage);
    },
  );

  it.each([
    "Course Lecturer(s)",
    "Course Lecturer",
    "COURSE LECTURERS",
    "Course Lecturer (s):",
    "Lecturer(s)",
    "Instructor(s)",
    "Course instructor(s)",
    "Course coordinator(s)",
  ])("withholds a period inside an independent %s section", async (role) => {
    const sample = (marker: string) =>
      buildLodzGuide({
        afterTable: `<section><h2>${role}</h2>
          <dl><dt>Period</dt><dd>${marker}</dd></dl></section>`,
      });
    const input = sample("PRIVATE_MARKER_A");
    const result = await extractDocument(input, lodzExtractionProfile);
    const { normalizer } = lodzConnector;
    assertStaffExcluded(result, await normalizer.normalize(input), [
      "PRIVATE_MARKER_A",
    ]);
    expect(result.fields.period).toBeNull();
    expect(result.qualityReport.reasons).toEqual([
      "doubtful:period:unlocatable_evidence",
    ]);
    expect(result.fields.credits).toEqual({
      value: "5",
      system: "ECTS",
      raw: "5",
    });
    const quotes = (field: string) =>
      result.fragments.filter((f) => f.field === field).map((f) => f.text);
    expect(quotes("period")).toEqual(["Semester 3"]);
    expect(quotes("credits")).toEqual(["5"]);
    const first = await computeFingerprints(input, normalizer);
    const second = await computeFingerprints(
      sample("PRIVATE_MARKER_B"),
      normalizer,
    );
    expect(first.normalizerVersion).toBe(`${LODZ_NORMALIZER_VERSION}+partial`);
    expect(first.fileSha256).not.toBe(second.fileSha256);
    expect(first.normalizedTextSha256).toBe(second.normalizedTextSha256);
  });

  it.each([
    ["beforeBasics", ""],
    ["afterTable", ""],
    [
      "afterTable",
      "<section><h3>Teaching language</h3><p>English</p></section>",
    ],
  ] as const)(
    "keeps uncertainty for a lecturer subsection at %s after %j",
    async (position, preceding) => {
      const sample = (marker: string) =>
        buildLodzGuide({
          [position]: `<section><h2>Teaching language</h2><p>English</p>
            ${preceding}<section><h3>Course Lecturer(s)</h3>
              <dl><dt>Period</dt><dd>${marker}</dd></dl>
            </section></section>`,
        });
      const input = sample("PRIVATE_MARKER_A");
      const result = await extractDocument(input, lodzExtractionProfile);
      const { normalizer } = lodzConnector;
      assertStaffExcluded(result, await normalizer.normalize(input), [
        "PRIVATE_MARKER_A",
        "Course Lecturer(s)",
      ]);
      expect(result.fields.languages).toEqual([]);
      expect(result.fields.period).toBeNull();
      expect(result.qualityReport.reasons.toSorted()).toEqual([
        "doubtful:languages:unlocatable_evidence",
        "doubtful:period:unlocatable_evidence",
      ]);
      const first = await computeFingerprints(input, normalizer);
      const second = await computeFingerprints(
        sample("PRIVATE_MARKER_B"),
        normalizer,
      );
      expect(first.normalizerVersion).toBe(
        `${LODZ_NORMALIZER_VERSION}+partial`,
      );
      expect(first.fileSha256).not.toBe(second.fileSha256);
      expect(first.normalizedTextSha256).toBe(second.normalizedTextSha256);
    },
  );

  it.each([
    ["language first", "OFFER STAFF"],
    ["language last", "STAFF OFFER"],
    [
      "peer heading",
      "<section><h2>Teaching language</h2><p>English</p><h2>Course Lecturer</h2><p>PRIVATE_MARKER</p></section>",
    ],
  ])(
    "keeps independent language and period evidence with %s",
    async (_, layout) => {
      const offer =
        "<section><h2>Teaching language</h2><p>English</p></section>";
      const staff =
        "<section><h3>Course Lecturer(s)</h3><p>PRIVATE_MARKER</p></section>";
      const input = buildLodzGuide({
        afterTable: layout.replace("OFFER", offer).replace("STAFF", staff),
      });
      const result = await extractDocument(input, lodzExtractionProfile);
      assertStaffExcluded(
        result,
        await lodzConnector.normalizer.normalize(input),
        ["PRIVATE_MARKER"],
      );
      expect(result.fields.period).toBe("Semester 3");
      expect(result.fields.languages).toEqual(["English"]);
      expect(result.qualityReport.needsReview).toBe(false);
      expect(
        (await computeFingerprints(input, lodzConnector.normalizer))
          .normalizerVersion,
      ).toBe(LODZ_NORMALIZER_VERSION);
    },
  );

  it("fails closed on conflicting period declarations with parity to AGH", async () => {
    const sample = buildLodzGuide({
      periodCells: `
        <td><div class="row_header">Period</div><div>Semester 3</div></td>
        <td><div class="row_header">Semester</div><div>Semester 4</div></td>
      `,
    });

    const extraction = await extractDocument(sample, lodzExtractionProfile);

    expect(extraction.fields.period).toBeNull();
    expect(extraction.qualityReport.needsReview).toBe(true);
    expect(extraction.qualityReport.doubtfulFields).toContainEqual({
      field: "period",
      reason: "conflicting_values",
    });
    expect(extraction.qualityReport.reasons).toContain(
      "doubtful:period:conflicting_values",
    );
    expect(
      extraction.fragments
        .filter((fragment) => fragment.field === "period")
        .map((fragment) => fragment.text),
    ).toEqual(["Semester 3", "Semester 4"]);
  });

  it("keeps agreed repeated period declarations without spurious review flags", async () => {
    const sample = buildLodzGuide({
      periodCells: `
        <td><div class="row_header">Period</div><div>Semester 3</div></td>
        <td><div class="row_header">Semester</div><div>Semester 3</div></td>
      `,
    });

    const extraction = await extractDocument(sample, lodzExtractionProfile);

    expect(extraction.fields.period).toBe("Semester 3");
    expect(extraction.qualityReport.needsReview).toBe(false);
  });
});
