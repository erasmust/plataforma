import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { computeFingerprints } from "../../normalizer.ts";
import { polimiConnector } from "./polimi.ts";

const { extractionProfile, normalizer } = polimiConnector;
const row = (label: string, value: string) =>
  `<tr><th>${label}</th><td>${value}</td></tr>`;
const heading = (...values: string[]) =>
  `<tr><th>${values.join("</th><th>")}</th></tr>`;
const data = (...values: string[]) =>
  `<tr><td>${values.join("</td><td>")}</td></tr>`;
const spanning = (value: string) => `<tr><td colspan="2">${value}</td></tr>`;
const header = heading("Programme", "Course");
const reversed = heading("Course", "Programme");
const offer =
  "<h2>Information in English to support internationalization</h2><p>Course offered in English.</p>";
const card =
  '<table class="BoxInfoCard"><tbody>' +
  row("Course", "012345 - Synthetic proof course") +
  row("Cfu", "5.00") +
  row("Teaching language", "English") +
  "</tbody></table><h2>Topics</h2><p>Graph invariants.</p>" +
  "<h2>Expected learning outcomes</h2><p>Explain a graph invariant.</p>";

async function probe(rows: string, before = "", after = "") {
  const input = {
    bytes: Buffer.from(
      `<!doctype html><html><body><main>${card}<section>${before}<table><tbody>${rows}</tbody></table>${after}</section></main></body></html>`,
    ),
    contentType: "text/html; charset=utf-8",
    url: "https://fixture.invalid/",
  };
  const result = await extractDocument(input, extractionProfile);
  const projection = await normalizer.normalize(input);
  const fingerprint = await computeFingerprints(input, normalizer);
  expect(result.fields).toMatchObject({
    code: "012345",
    title: "Synthetic proof course",
    period: null,
  });
  expect(JSON.stringify(result)).not.toMatch(
    /StaffMarker|045678|Programme A|Alpha plan|Beta plan|Semester [34]/,
  );
  expect(projection).toBeTruthy();
  expect(fingerprint.normalizedTextSha256).toBeTruthy();
  return { result, projection, ...fingerprint };
}

describe("FU-09 programme boundaries", () => {
  it.each([
    [
      "new columns",
      header,
      heading("Faculty contact", "Staff ID") + data("MARKER", "012345"),
    ],
    [
      "reversed columns",
      reversed,
      heading("Staff ID", "Faculty contact") + data("012345", "MARKER"),
    ],
    [
      "td headings",
      header,
      data("Faculty contact", "Staff ID") + data("MARKER", "012345"),
    ],
    [
      "course-like staff ID",
      header,
      heading("Faculty contact", "Staff ID") +
        data("MARKER", "045678 - Group A"),
    ],
    [
      "a new unrecognised td grid",
      header,
      data("Other", "Identifier") + data("MARKER", "045678 - Group A"),
    ],
    [
      "a lecturer column after an intact plan",
      header,
      data("Lecturer(s)", "Staff ID") + data("MARKER", "045678 - Group A"),
    ],
    [
      "a new three-column staff grid",
      heading("Programme", "Course", "Semester"),
      heading("Name", "Identifier", "Group") +
        data("MARKER", "045678 - Group A", "Semester 3"),
    ],
    [
      "an identifier with a separator but no title",
      header,
      data("MARKER", "045678 -"),
    ],
    [
      "group under a heading",
      header,
      spanning("<h3>Faculty contacts</h3><p>Group A</p>") +
        row("Note", "MARKER"),
    ],
    [
      "group under an inline heading",
      header,
      spanning("<span>Faculty contacts</span><p>Group A</p>") +
        row("Note", "MARKER"),
    ],
    [
      "a mixed staff header",
      header,
      row("Faculty contact", "Staff ID") + row("Note", "MARKER"),
    ],
    [
      "a second staff column beside an academic label",
      header,
      data("Course", "Staff ID") + data("MARKER", "045678 - Group A"),
    ],
    [
      "a lecturer header beside an annotation label",
      header,
      row("Note", "Lecturer(s)") + data("MARKER", "045678 - Group A"),
    ],
    [
      "an unlabelled continuation of a course title",
      header,
      data("Programme A", "045678 - Synthetic module<br>MARKER"),
    ],
    [
      "standalone heading",
      header,
      spanning("<h3>Course staff</h3>") + spanning("MARKER Fictitious"),
    ],
    [
      "inline heading",
      header,
      spanning("<span>Faculty contacts</span>") + spanning("MARKER Fictitious"),
    ],
    ["bare identifier", header, data("MARKER", "045678")],
    ["free text", header, data("Programme A", "MARKER")],
    [
      "an unverified semester",
      header,
      heading("Programme", "Course", "Semester") +
        data("Programme A", "045678 - Synthetic module", "MARKER"),
    ],
    [
      "an unknown third column",
      header,
      heading("Programme", "Course", "Unknown") +
        data("Programme A", "045678 - Synthetic module", "MARKER"),
    ],
  ])(
    "keeps the clean note but excludes %s from AR-13",
    async (_, columns, block) => {
      const sample = (note: string, marker: string) =>
        probe(columns + row("Note", note) + block.replace("MARKER", marker));
      const a = await sample("Alpha plan", "StaffMarkerB");
      const b = await sample("Alpha plan", "StaffMarkerC");
      const c = await sample("Beta plan", "StaffMarkerB");
      expect(a.fileSha256).not.toBe(b.fileSha256);
      for (const { projection, normalizerVersion, result } of [a, b, c]) {
        expect(projection).not.toContain("StaffMarker");
        expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
        expect(result.fields.languages).toEqual(["English"]);
      }
      expect(a.projection).toContain("Alpha plan");
      expect(b.projection).toContain("Alpha plan");
      expect(c.projection).toContain("Beta plan");
      expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
      expect(a.normalizedTextSha256).not.toBe(c.normalizedTextSha256);
    },
  );

  it.each([true, false])(
    "follows the current header when the grid changes (staff first: %s)",
    async (first) => {
      const sample = (marker: string, title: string) => {
        const staff =
          heading("Staff ID", "Faculty contact") +
          data("045678 - Group A", marker);
        const clean = reversed + data(`045678 - ${title}`, "Programme A");
        return probe(
          header +
            row("Note", "Alpha plan") +
            (first ? staff + clean : clean + staff),
        );
      };
      const a = await sample("StaffMarkerB", "Synthetic alpha");
      const b = await sample("StaffMarkerC", "Synthetic alpha");
      const c = await sample("StaffMarkerB", "Synthetic beta");
      expect(a.projection).toContain("Alpha plan");
      expect(a.projection).toContain("Synthetic alpha");
      expect(c.projection).toContain("Synthetic beta");
      expect([a.projection, b.projection, c.projection].join()).not.toMatch(
        /StaffMarker|Group A/,
      );
      expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
      expect(a.normalizedTextSha256).not.toBe(c.normalizedTextSha256);
    },
  );

  it("recognises a reordered td semester header and resets the old grid", async () => {
    const sample = (semester: string) =>
      probe(
        header +
          row("Note", "Alpha plan") +
          data("Course", "Semester", "Programme") +
          data("045678 - Synthetic module", semester, "Programme A"),
      );
    const a = await sample("Semester 3");
    const b = await sample("Semester 4");
    expect(a.projection).toContain("Alpha plan");
    expect(a.projection).toContain("Semester 3");
    expect(b.projection).toContain("Semester 4");
    expect(a.normalizerVersion).toBe(normalizer.version);
    expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
  });

  it("never falls back to the file hash for a teaching-only plan", async () => {
    const sample = (marker: string) =>
      computeFingerprints(
        {
          bytes: Buffer.from(
            "<main><table>" +
              data("Programme", "Lecturer(s)", "Course") +
              data("A", marker, "045678 - Synthetic module") +
              "</table></main>",
          ),
          contentType: "text/html",
          url: "https://fixture.invalid/",
        },
        normalizer,
      );
    const a = await sample("StaffMarkerB");
    const b = await sample("StaffMarkerC");
    expect(a.fileSha256).not.toBe(b.fileSha256);
    expect(a.normalizerVersion).toBe(`${normalizer.version}+partial`);
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
  });

  it.each([
    { columns: ["Programme", "Course"] },
    { columns: ["Course", "Programme"] },
    { columns: ["Programme", "Course", "Semester"] },
    { columns: ["Course", "Semester", "Programme"] },
    { columns: ["Semester", "Programme", "Course"] },
  ])("fingerprints intact academic columns $columns", async ({ columns }) => {
    const sample = (changed: boolean) => {
      const values = columns.map((column) => {
        if (column === "Programme") return "Programme A";
        if (column === "Semester") return changed ? "Semester 4" : "Semester 3";
        return changed && columns.length === 2
          ? "045678 - Revised module"
          : "045678 - Synthetic module";
      });
      return probe(heading(...columns) + data(...values));
    };
    const a = await sample(false);
    const b = await sample(true);
    expect(a.fileSha256).not.toBe(b.fileSha256);
    expect(a.projection).toContain("045678 - Synthetic module");
    if (columns.length === 3) expect(a.projection).toContain("Semester 3");
    expect(b.projection).toContain(
      columns.length === 3 ? "Semester 4" : "Revised module",
    );
    for (const { result, normalizerVersion } of [a, b]) {
      expect(result.fields.languages).toEqual(["English"]);
      expect(normalizerVersion).toBe(normalizer.version);
    }
    expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
  });

  it.each([
    ["no separator", ""],
    ["empty cells", data("", "")],
    ["a horizontal rule", spanning("<hr>")],
    ["an empty row", "<tr></tr>"],
  ])("cites both possible reservations after %s", async (_, separator) => {
    const sample = (condition: string, gap = separator) =>
      probe(
        header + row("Note", "Alpha plan") + gap,
        offer,
        `<p>${condition}</p>`,
      );
    const a = await sample("Only on request.");
    const b = await sample("Only if approved.");
    expect(a.fileSha256).not.toBe(b.fileSha256);
    for (const [condition, { result, projection, normalizerVersion }] of [
      ["Only on request.", a],
      ["Only if approved.", b],
    ] as const) {
      if (separator) {
        const control = await sample(condition, "");
        expect(normalizerVersion).toBe(control.normalizerVersion);
        expect(projection).toBe(control.projection);
      }
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      const citations = ["English", `Course offered in English.\n${condition}`];
      const fragments = result.fragments.filter((f) => f.field === "languages");
      expect(fragments.map((f) => f.text)).toEqual(citations);
      for (const { locator, text } of fragments) {
        expect(locator.selector).toBeTruthy();
        expect(
          result.document.sections.some(
            (section) =>
              section.heading === locator.section &&
              section.text.slice(locator.startOffset, locator.endOffset) ===
                text,
          ),
        ).toBe(true);
      }
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(projection).toContain(
        JSON.stringify({
          field: "languages",
          value: null,
          reasons: ["conditional_language"],
          citations,
        }),
      );
    }
    expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
  });

  it("does not release a private continuation across a separator", async () => {
    const sample = (marker: string) =>
      probe(
        header +
          row("Note", "Alpha plan") +
          spanning("<h3>Unverified</h3>") +
          spanning("<hr>"),
        offer,
        `<p>${marker} Fictitious</p>`,
      );
    const a = await sample("StaffMarkerB");
    const b = await sample("StaffMarkerC");
    expect(a.result.fields.languages).toEqual([]);
    expect(a.result.qualityReport.needsReview).toBe(true);
    expect(a.projection).toContain("Alpha plan");
    expect([a.projection, b.projection].join()).not.toContain("StaffMarker");
    expect(a.normalizerVersion).toBe(`${normalizer.version}+partial`);
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
  });
});
