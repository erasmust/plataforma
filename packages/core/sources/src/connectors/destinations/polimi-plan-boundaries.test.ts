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
const wrappedSeparators = [
  ["an empty span", spanning("<span>&nbsp;</span>")],
  ["an empty paragraph", spanning("<p>&nbsp;</p>")],
  ["an empty icon", spanning('<span aria-hidden="true"></span>')],
  ["nested formatting", spanning("<div><p><em>&nbsp;</em></p></div>")],
  ["a wrapped rule", spanning("<div><strong><br></strong><hr></div>")],
];
const offer =
  "<h2>Information in English to support internationalization</h2><p>Course offered in English.</p>";
const card =
  '<table class="BoxInfoCard"><tbody>' +
  row("Course", "012345 - Synthetic proof course") +
  row("Cfu", "5.00") +
  row("Teaching language", "English") +
  "</tbody></table><h2>Topics</h2><p>Graph invariants.</p>" +
  "<h2>Expected learning outcomes</h2><p>Explain a graph invariant.</p>";

function probe(rows: string, before = "", after = "") {
  return probeBody(
    `<section>${before}<table><tbody>${rows}</tbody></table>${after}</section>`,
  );
}

async function probeBody(body: string) {
  const input = {
    bytes: Buffer.from(
      `<!doctype html><html><body><main>${card}${body}</main></body></html>`,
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
    /StaffMarker|87543[12]|04567[89]|Programme A|Faculty of Science|Alpha plan|Beta plan|Semester [34]/,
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
      "a staff heading sharing the second cell with a group",
      header,
      data("Group", "<h3>Course staff</h3><span>Group A</span>") +
        row("Group", "Group B") +
        row("Note", "MARKER"),
    ],
    [
      "a staff label and a group in separate divs",
      header,
      spanning("<div>Course staff</div><div>Group A</div>") +
        row("Group", "Group B") +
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
      "a second note under a lecturer heading",
      header,
      spanning("<h3>Lecturer(s)</h3>") +
        row("Note", "Synthetic group") +
        row("Note", "MARKER"),
    ],
    [
      "notes separated by a rule under a staff heading",
      header,
      spanning("<h3>Course staff</h3>") +
        row("Note", "Synthetic group") +
        spanning("<hr>") +
        row("Note", "MARKER"),
    ],
    [
      "a note after a staff continuation",
      header,
      spanning("Course staff") +
        spanning("Synthetic group") +
        row("Note", "MARKER"),
    ],
    [
      "a faculty contact beside a course-like identifier",
      header,
      data("Faculty contact", "045678 - MARKER") + row("Note", "MARKER"),
    ],
    [
      "a personal faculty value in a reordered grid",
      reversed,
      data("045678 - Group A", "Faculty: MARKER") + row("Note", "MARKER"),
    ],
    [
      "a faculty staff label embedded in a programme cell",
      header,
      data("Faculty of Science staff", "045678 - MARKER") +
        row("Note", "MARKER"),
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
        probe(columns + row("Note", note) + block.replaceAll("MARKER", marker));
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

  it.each([
    ["course staff", spanning("<h3>Course staff</h3>") + spanning("Group A")],
    [
      "faculty contacts",
      spanning("<div><h4><span>Faculty contacts</span></h4></div>") +
        row("Label", "Group A"),
    ],
  ])(
    "keeps a unique note after the first %s value private",
    async (_, block) => {
      const sample = (value: string) =>
        probe(header + block + row("Note", value));
      const a = await sample("StaffMarkerB");
      const b = await sample("StaffMarkerC");
      expect(a.fileSha256).not.toBe(b.fileSha256);
      expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
      for (const { projection, normalizerVersion } of [a, b]) {
        expect(projection).not.toMatch(/Group A|StaffMarker/);
        expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
      }
    },
  );

  it.each([
    ["first", spanning("<h3>Lecturer(s)</h3>")],
    [
      "after a note",
      row("Note", "Alpha plan") + spanning("<span>Faculty contacts</span>"),
    ],
    [
      "after a course",
      data("Programme A", "045678 - Synthetic alpha") +
        spanning("<h3>Course staff</h3>"),
    ],
  ])(
    "resumes only at a new academic header with staff %s",
    async (_, start) => {
      const sample = (name: string, id: string, semester: number) =>
        probe(
          header +
            start +
            row("Note", "Synthetic group") +
            row("Note", id) +
            spanning("<span>&nbsp;</span>") +
            row("Course title", name) +
            data(name, `${id} - Synthetic group`) +
            heading("Semester", "Programme", "Course") +
            data(
              `Semester ${semester}`,
              "Programme A",
              "045679 - Synthetic beta",
            ),
        );
      const a = await sample("StaffMarkerB", "875431", 3);
      const b = await sample("StaffMarkerC", "875431", 3);
      const c = await sample("StaffMarkerB", "875432", 3);
      const d = await sample("StaffMarkerB", "875431", 4);
      for (const { projection, normalizerVersion, result } of [a, b, c, d]) {
        expect(projection).not.toMatch(/StaffMarker|87543[12]|Synthetic group/);
        expect(projection).toContain("045679 - Synthetic beta");
        expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
        expect(result.fields.languages).toEqual(["English"]);
      }
      for (const changed of [b, c]) {
        expect(changed.fileSha256).not.toBe(a.fileSha256);
        expect(changed.normalizedTextSha256).toBe(a.normalizedTextSha256);
      }
      expect(a.projection).toContain("Semester 3");
      expect(d.projection).toContain("Semester 4");
      expect(a.normalizedTextSha256).not.toBe(d.normalizedTextSha256);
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

  it("removes a lecturer inside one numbered title without closing the grid", async () => {
    const sample = (marker: string) =>
      probe(
        header +
          data("Programme A", `045678 - Title <em>Lecturer(s)</em> ${marker}`) +
          data("Programme B", "045679 - Synthetic beta"),
      );
    const a = await sample("StaffMarkerB");
    const b = await sample("StaffMarkerC");
    for (const { projection } of [a, b]) {
      expect(projection).not.toMatch(/045678|StaffMarker/);
      expect(projection).toContain("045679 - Synthetic beta");
    }
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
  });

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

  it.each([0, 1, 2, 3])(
    "marks a discarded semester grid partial with a lecturer in column %i",
    async (position) => {
      const sample = (semester: number, marker: string) => {
        const columns = ["Programme", "Course", "Semester"];
        const values = [
          "Programme A",
          "045678 - Synthetic module",
          `Semester ${semester}`,
        ];
        columns.splice(position, 0, "Lecturer(s)");
        values.splice(position, 0, marker);
        const labels = position % 2 === 0 ? data : heading;
        return probe(labels(...columns) + data(...values));
      };
      const a = await sample(3, "StaffMarkerB");
      const b = await sample(4, "StaffMarkerB");
      const c = await sample(3, "StaffMarkerC");
      for (const changed of [b, c]) {
        expect(changed.fileSha256).not.toBe(a.fileSha256);
        expect(changed.normalizedTextSha256).toBe(a.normalizedTextSha256);
      }
      for (const { result, projection, normalizerVersion } of [a, b, c]) {
        expect(result.fields.languages).toEqual(["English"]);
        expect(projection).not.toMatch(
          /StaffMarker|045678|Programme A|Semester [34]/,
        );
        expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
      }
    },
  );

  it("preserves course coverage when the omitted teaching grid has no semester", async () => {
    const sample = await probe(
      data("Programme", "Lecturer(s)", "Course") +
        data("A", "StaffMarkerB", "045678 - Synthetic module") +
        row("Private group", "StaffMarkerC"),
    );
    expect(sample.projection).not.toMatch(/StaffMarker|045678|Private group/);
    expect(sample.normalizerVersion).toBe(normalizer.version);
    expect(sample.result.fields.languages).toEqual(["English"]);
  });

  const unit = "Faculty of Computing - Systems degree";
  const companion = data("Programme B", "045679 - Systems design");
  const staff = spanning("<h3>Course staff</h3>") + spanning("Group A");
  const teaching = "<h2>Lecturer(s)</h2><p>Synthetic group</p>";
  const grid = (title: string) =>
    `<tbody>${header}${data(unit, `045678 - ${title}`)}${companion}</tbody>`;

  it.each([
    ["heading and first value", `${teaching}<table>GRID</table>`],
    ["bare heading", "<h2>Lecturer(s)</h2><table>GRID</table>"],
    [
      "successive headings in a wrapper",
      `<div><h2>Information</h2>${teaching}</div><table>GRID</table>`,
    ],
    [
      "subordinate heading before the table",
      "<div><h2>Information</h2><h3>Lecturer(s)</h3><p>Synthetic group</p></div><table>GRID</table>",
    ],
    [
      "nested section still inside staff",
      `${teaching}<section><h2>Group</h2><table>GRID</table></section>`,
    ],
    [
      "nested heading and grid",
      "<div><h2><span>Lecturer(s)</span></h2><p>Synthetic group</p></div><div><h3>Group</h3><table>GRID</table></div>",
    ],
    [
      "nested heading under an unverified label",
      `<div><h1>Group</h1>${teaching}</div><div><table>GRID</table></div>`,
    ],
    [
      "caption",
      "<table><caption><span>Lecturer(s)</span></caption>GRID</table>",
    ],
    ["accessible name", '<table aria-label="Lecturer(s)">GRID</table>'],
    [
      "a table named by a later heading",
      '<table aria-labelledby="staff-title">GRID</table><h2 id="staff-title">Lecturer(s)</h2><p>Synthetic group</p>',
    ],
    [
      "a section named by its original heading",
      '<section aria-labelledby="staff-title"><h2 id="staff-title">Lecturer(s)</h2><p>Synthetic group</p><h2>Group A</h2><table>GRID</table></section>',
    ],
    [
      "multiple references on a staff ancestor",
      '<section aria-labelledby="prefix staff:title"><span id="prefix">Other</span><h2 id="staff:title">Course staff</h2><section><h2>Study plans</h2><table>GRID</table></section></section>',
    ],
    [
      "a top-level ARIA heading and a subordinate group",
      '<div role="heading" aria-level="1">Lecturer(s)</div><p>Synthetic group</p><h2>Group A</h2><table>GRID</table>',
    ],
    [
      "a subordinate ARIA group",
      `${teaching}<div role="heading" aria-level="3">Group A</div><table>GRID</table>`,
    ],
    [
      "a subordinate academic heading",
      `${teaching}<section><h3>Study plans</h3><table>GRID</table></section>`,
    ],
    [
      "a nested group after a wrapped staff block",
      `<div>${teaching}</div><section><h2>Group</h2><table>GRID</table></section>`,
    ],
  ])("excludes the original staff grid with %s", async (_, layout) => {
    const sample = (marker: string) =>
      probeBody(`<section>${layout.replace("GRID", grid(marker))}</section>`);
    const a = await sample("StaffMarkerB");
    const b = await sample("StaffMarkerC");
    expect(a.fileSha256).not.toBe(b.fileSha256);
    for (const { projection, normalizerVersion, result } of [a, b]) {
      expect(projection).not.toMatch(/StaffMarker|045678|045679|Faculty of/);
      expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
      expect(result.fields.languages).toEqual(["English"]);
    }
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
  });

  const namedPlan = (layout: string, title: string) =>
    probeBody(
      layout.replace(
        "GRID",
        `<tbody>${heading("Semester", "Programme", "Course")}${data("Semester 3", "Programme B", `045679 - ${title}`)}</tbody>`,
      ),
    );
  const splitName =
    '<span id="start" hidden>Lectur</span><span id="end" hidden>er(s)</span>';

  it.each([
    ["direct name", '<table aria-label="Lectur er(s)">GRID</table>'],
    [
      "hidden labels after the table",
      `<table aria-labelledby="start end">GRID</table>${splitName}`,
    ],
    [
      "visible labels in reverse DOM order around the table",
      '<span id="end">er(s)</span><table aria-labelledby="start end">GRID</table><span id="start">Lectur</span>',
    ],
    [
      "fragmented section name before a group",
      '<section aria-labelledby="a b:c d"><span id="a">L<b>ec</b></span><span id="b:c">t&#x200b;u</span><span id="d">r<em>er</em>(s)</span><h2>Group A</h2><table>GRID</table></section>',
    ],
    [
      "a referenced ARIA label and text",
      '<table aria-labelledby="a b">GRID</table><span id="a" aria-label="Lectur">Group</span><span id="b">er(s)</span>',
    ],
    [
      "an image alternative and a title fallback",
      '<img id="a" alt="Doc"><span id="b" title="ente"></span><table aria-labelledby="a b">GRID</table>',
    ],
    [
      "original text despite alternative labels",
      '<table aria-label="Study plans" aria-labelledby="a b">GRID</table><span id="a" aria-label="Study">Lectur</span><span id="b" aria-label="plans">er(s)</span>',
    ],
    [
      "an individual ARIA label after an unrelated prefix",
      '<span id="a">Group</span><span id="b" aria-label="Faculty contacts">B</span><table aria-labelledby="a b">GRID</table>',
    ],
  ])("excludes a grid named for staff by %s", async (_, layout) => {
    const a = await namedPlan(layout, "StaffMarkerB");
    const b = await namedPlan(layout, "StaffMarkerC");
    expect(a.fileSha256).not.toBe(b.fileSha256);
    for (const { projection, normalizerVersion } of [a, b]) {
      expect(projection).not.toMatch(
        /StaffMarker|045679|Semester 3|Programme B/,
      );
      expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
    }
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
  });

  it.each([
    [
      "an academic name",
      '<span id="b">plans</span><table aria-labelledby="a b">GRID</table><span id="a">Study</span>',
    ],
    [
      "references reversed relative to a staff label",
      `<table aria-labelledby="end start">GRID</table>${splitName}`,
    ],
    [
      "independent table and section names",
      `<section aria-labelledby="end"><table aria-labelledby="start">GRID</table></section>${splitName}`,
    ],
  ])("retains a real plan with %s", async (_, layout) => {
    const a = await namedPlan(layout, "Networks");
    const b = await namedPlan(layout, "Graph theory");
    expect(a.projection).toContain("045679 - Networks");
    expect(b.projection).toContain("045679 - Graph theory");
    expect(a.projection).toContain("Semester 3");
    expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
  });

  it.each([
    ["section", `<section>${teaching}</section>`],
    ["flat", teaching],
    ["wrapped", `<div>${teaching}</div>`],
  ])(
    "keeps a separately headed academic section after %s staff",
    async (_, before) => {
      const sample = (title: string) =>
        probeBody(
          `${before}<section><h2>Study plans</h2><table>${grid(title)}</table></section>`,
        );
      const a = await sample("Networks");
      const b = await sample("Graph theory");
      expect(a.projection).toContain("045678 - Networks");
      expect(b.projection).toContain("045678 - Graph theory");
      for (const { projection } of [a, b]) {
        expect(projection).toContain(unit);
        expect(projection).toContain("045679 - Systems design");
        expect(projection).not.toContain("Synthetic group");
      }
      expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
    },
  );

  it.each([
    ["a note", row("Note", "MARKER")],
    ["an unlabelled group", data("MARKER", "045678 - Group A")],
  ])(
    "does not end staff scope on a plan heading with only %s",
    async (_, rows) => {
      const sample = (marker: string) =>
        probeBody(
          `${teaching}<section><h2>Study plans</h2><table>${header}${rows.replace("MARKER", marker)}</table></section>`,
        );
      const a = await sample("StaffMarkerB");
      const b = await sample("StaffMarkerC");
      expect(a.fileSha256).not.toBe(b.fileSha256);
      expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
      expect(a.projection).not.toMatch(/StaffMarker|045678/);
      expect(a.normalizerVersion).toBe(`${normalizer.version}+partial`);
    },
  );

  it.each([
    ["a complete course", data("Programme C", "045680 - Distinct course")],
    ["staff and repeated columns", staff + header],
  ])(
    "recovers only the labelled neighbour after %s and a unit",
    async (_, start) => {
      const sample = (marker: string, title: string) =>
        probe(
          header +
            start +
            data(unit, `045678 - ${marker}`) +
            data("Programme B", `045679 - ${title}`),
        );
      const a = await sample("StaffMarkerB", "Systems");
      const b = await sample("StaffMarkerC", "Systems");
      const c = await sample("StaffMarkerB", "Networks");
      expect(a.fileSha256).not.toBe(b.fileSha256);
      expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
      expect(a.normalizedTextSha256).not.toBe(c.normalizedTextSha256);
      for (const { projection, normalizerVersion } of [a, b, c]) {
        expect(projection).not.toMatch(/StaffMarker|045678|Faculty of|Group A/);
        expect(projection).toContain("045679");
        expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
      }
    },
  );

  it.each([
    ["a note", row("Note", "Unverified note")],
    ["nested formatting", spanning("<div><span>&nbsp;</span></div>")],
    ["a note and a rule", row("Note", "Unverified note") + spanning("<hr>")],
  ])(
    "recovers only the labelled course across a unit and %s",
    async (_, gap) => {
      const sample = (marker: string, title: string, start = staff + header) =>
        probe(
          header +
            start +
            data(unit, `045678 - ${marker}`) +
            gap.replace("Unverified note", marker) +
            data("Programme B", `045679 - ${title}`),
        );
      const a = await sample("StaffMarkerB", "Systems");
      const b = await sample("StaffMarkerC", "Systems");
      const c = await sample("StaffMarkerB", "Networks");
      const initial = await sample("StaffMarkerB", "Systems", "");
      expect(a.fileSha256).not.toBe(b.fileSha256);
      expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
      expect(a.normalizedTextSha256).not.toBe(c.normalizedTextSha256);
      for (const { projection, normalizerVersion } of [a, b, c, initial]) {
        expect(projection).not.toMatch(
          /StaffMarker|045678|Faculty of|Group A|Note:/,
        );
        expect(projection).toContain("045679 - ");
        expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
      }
    },
  );

  it.each([
    ["an unlabelled group", data("Group", "045679 - MARKER")],
    ["a new staff heading", staff + data("Programme B", "045679 - MARKER")],
    ["a shared course cell", spanning("045679 - MARKER")],
  ])("withholds %s after a unit and note", async (_, continuation) => {
    const sample = (marker: string) =>
      probe(
        header +
          staff +
          header +
          data(unit, "045678 - Uncertain unit") +
          row("Note", "Unverified note") +
          continuation.replace("MARKER", marker),
      );
    const a = await sample("StaffMarkerB");
    const b = await sample("StaffMarkerC");
    expect(a.fileSha256).not.toBe(b.fileSha256);
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
    expect(a.projection).not.toMatch(/StaffMarker|04567[89]|Faculty of|Note:/);
    expect(a.normalizerVersion).toBe(`${normalizer.version}+partial`);
  });

  it.each([
    ["unit", header + data("Faculty of MARKER", "045678 - Teaching group")],
    ["course", header + data("Faculty of Computing", "045678 - MARKER")],
    [
      "course before a labelled programme",
      header + data("Faculty of Computing", "045678 - MARKER") + companion,
    ],
    [
      "hierarchy",
      header + data("Faculty of MARKER - Systems degree", "045678 - Systems"),
    ],
    ["reversed hierarchy", reversed + data("045678 - MARKER", unit)],
    [
      "semester",
      heading("Semester", "Programme", "Course") +
        data("Semester 3", unit, "045678 - MARKER"),
    ],
    ["preceding course", header + companion + data(unit, "045678 - MARKER")],
    [
      "surrounding courses",
      header +
        companion +
        data("Faculty of MARKER - Systems degree", "045678 - Systems") +
        data("Programme C", "045680 - Networks"),
    ],
    [
      "staff before",
      header + staff + data(unit, "045678 - MARKER") + companion,
    ],
    [
      "staff between",
      header + data(unit, "045678 - MARKER") + staff + companion,
    ],
    [
      "different grid",
      header + data(unit, "045678 - MARKER") + header + companion,
    ],
    [
      "different row group",
      `${header}${data(unit, "045678 - MARKER")}</tbody><tbody>${companion}`,
    ],
    [
      "unlabelled neighbour",
      header +
        data(unit, "045678 - MARKER") +
        data("Group B", "045679 - Group C"),
    ],
    [
      "contact in neighbour",
      header +
        data(unit, "045678 - MARKER") +
        data("Programme B", "045679 - Lecturer(s) Group C"),
    ],
    [
      "private programme in neighbour",
      header +
        data(unit, "045678 - MARKER") +
        data('<span class="lecturers">Programme B</span>', "045679 - Group C"),
    ],
  ])("withholds ambiguous Faculty data with %s", async (_, rows) => {
    const a = await probe(rows.replace("MARKER", "StaffMarkerB"));
    const b = await probe(rows.replace("MARKER", "StaffMarkerC"));
    expect(a.fileSha256).not.toBe(b.fileSha256);
    for (const { projection, normalizerVersion } of [a, b]) {
      expect(projection).not.toMatch(/StaffMarker|Faculty of|045678/);
      expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
    }
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
  });

  it("recognises the same programme relationship in reverse column order", async () => {
    const sample = (title: string) =>
      probe(
        reversed +
          data(`045678 - ${title}`, unit) +
          data("045679 - Systems design", "Programme B"),
      );
    const a = await sample("Networks");
    const b = await sample("Graph theory");
    for (const { projection, normalizerVersion } of [a, b]) {
      expect(projection).toContain(unit);
      expect(projection).toContain("045679 - Systems design");
      expect(normalizerVersion).toBe(normalizer.version);
    }
    expect(a.fileSha256).not.toBe(b.fileSha256);
    expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
  });

  it("distinguishes the independent course but not an ambiguous unit beside it", async () => {
    const sample = (marker: string, title: string) =>
      probe(
        header +
          data(`Faculty of ${marker}`, "045678 - Teaching group") +
          data("Programme B", `045679 - ${title}`),
      );
    const a = await sample("StaffMarkerB", "Systems");
    const b = await sample("StaffMarkerC", "Systems");
    const c = await sample("StaffMarkerB", "Networks");
    for (const { projection, normalizerVersion } of [a, b, c]) {
      expect(projection).not.toMatch(/StaffMarker|045678/);
      expect(projection).toContain("045679");
      expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
    }
    expect(a.fileSha256).not.toBe(b.fileSha256);
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
    expect(a.normalizedTextSha256).not.toBe(c.normalizedTextSha256);
  });

  it.each(["", header])(
    "requires a complete row to resume after staff with %s",
    async (restart) => {
      const sample = (marker: string) =>
        probe(
          header +
            row("Note", "Alpha plan") +
            staff +
            restart +
            row("Note", marker),
        );
      const a = await sample("StaffMarkerB");
      const b = await sample("StaffMarkerC");
      expect(a.fileSha256).not.toBe(b.fileSha256);
      expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
      for (const { projection, normalizerVersion } of [a, b]) {
        expect(projection).toContain("Note: Alpha plan");
        expect(projection).not.toMatch(/StaffMarker|Group A/);
        expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
      }
    },
  );

  it("waits through an ambiguous note for a complete course under fresh columns", async () => {
    const sample = (note: string, title: string, extra = "") =>
      probe(
        header +
          staff +
          header +
          row("Note", note) +
          extra +
          data("Programme B", `045679 - ${title}`),
      );
    const a = await sample("Scope undetermined", "Synthetic alpha");
    const b = await sample("StaffMarkerB", "Synthetic alpha");
    const c = await sample("Scope undetermined", "Synthetic beta");
    expect(a.fileSha256).not.toBe(b.fileSha256);
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
    expect(a.normalizedTextSha256).not.toBe(c.normalizedTextSha256);
    for (const { projection, normalizerVersion } of [a, b, c]) {
      expect(projection).not.toMatch(/StaffMarker|Group A|Scope undetermined/);
      expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
    }
    expect(a.projection).toContain("045679 - Synthetic alpha");
    expect(c.projection).toContain("045679 - Synthetic beta");
    const blocked = await sample("Scope undetermined", "StaffMarkerC", staff);
    expect(blocked.projection).not.toMatch(/StaffMarker|045679/);
  });

  it("does not resume at an unlabelled identifier after an ambiguous note", async () => {
    const sample = (marker: string) =>
      probe(
        header +
          staff +
          header +
          row("Note", "Scope undetermined") +
          data(marker, "045678 - Group A"),
      );
    const a = await sample("StaffMarkerB");
    const b = await sample("StaffMarkerC");
    expect(a.fileSha256).not.toBe(b.fileSha256);
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
    for (const { projection, normalizerVersion } of [a, b]) {
      expect(projection).not.toMatch(/StaffMarker|045678|Scope undetermined/);
      expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
    }
  });

  it("keeps the previous note and distinguishes a complete course under fresh columns", async () => {
    const sample = (marker: string, title: string, note = "Alpha plan") =>
      probe(
        header +
          row("Note", note) +
          staff +
          row("Note", marker) +
          reversed +
          data(`045679 - ${title}`, "Programme B"),
      );
    const a = await sample("StaffMarkerB", "Systems");
    const b = await sample("StaffMarkerC", "Systems");
    const c = await sample("StaffMarkerB", "Networks");
    const d = await sample("StaffMarkerB", "Systems", "Beta plan");
    expect(a.fileSha256).not.toBe(b.fileSha256);
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
    expect(a.normalizedTextSha256).not.toBe(c.normalizedTextSha256);
    expect(a.normalizedTextSha256).not.toBe(d.normalizedTextSha256);
    for (const { projection, normalizerVersion } of [a, b, c, d]) {
      expect(projection).not.toMatch(/StaffMarker|Group A/);
      expect(normalizerVersion).toBe(`${normalizer.version}+partial`);
    }
    expect(a.projection).toContain("Note: Alpha plan");
    expect(a.projection).toContain("045679 - Systems");
    expect(c.projection).toContain("045679 - Networks");
    expect(d.projection).toContain("Note: Beta plan");
  });

  it.each([false, true])(
    "keeps both courses when a programme starts with Faculty (semester: %s)",
    async (withSemester) => {
      const sample = (changed: boolean) => {
        const course = (programme: string, title: string, semester: number) =>
          withSemester
            ? data(programme, title, `Semester ${semester}`)
            : data(programme, title);
        return probe(
          (withSemester ? heading("Programme", "Course", "Semester") : header) +
            course(
              "Faculty of Science - Synthetic degree",
              "045678 - Synthetic alpha",
              2,
            ) +
            course(
              "Programme B",
              changed && !withSemester
                ? "045679 - Synthetic gamma"
                : "045679 - Synthetic beta",
              changed ? 4 : 3,
            ),
        );
      };
      const a = await sample(false);
      const b = await sample(true);
      expect(a.fileSha256).not.toBe(b.fileSha256);
      for (const { projection, normalizerVersion } of [a, b]) {
        expect(projection).toContain("Faculty of Science - Synthetic degree");
        expect(projection).toContain("045678 - Synthetic alpha");
        expect(projection).toContain("045679 - Synthetic");
        expect(normalizerVersion).toBe(normalizer.version);
      }
      expect(a.projection).toContain(
        withSemester ? "Semester 3" : "Synthetic beta",
      );
      expect(b.projection).toContain(
        withSemester ? "Semester 4" : "Synthetic gamma",
      );
      expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
    },
  );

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
    ...wrappedSeparators,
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

  it.each([["a horizontal rule", spanning("<hr>")], ...wrappedSeparators])(
    "does not release a private continuation across %s",
    async (_, separator) => {
      const sample = (marker: string) =>
        probe(
          header +
            row("Note", "Alpha plan") +
            spanning("<h3>Unverified</h3>") +
            separator,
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
    },
  );
});
