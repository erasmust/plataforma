import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { parsePdfDocument } from "../../extraction/pdf-parser.ts";
import { buildSyntheticPdf } from "../../extraction/test-pdf.ts";
import { computeFingerprints, sha256Hex } from "../../normalizer.ts";
import { createSafeProfileNormalizer } from "../configurable.ts";
import {
  tuDresdenConnector,
  tuDresdenExtractionProfile,
} from "./tu-dresden.ts";

const heading = "Frequency of the";
const notice = "Only the German version is legally binding.";
const sentence = "The module is offered every semester.";
const interrupted = "The module is offered hidden@example.test every semester.";
const normalizer = tuDresdenConnector.normalizer;
const source = {
  contentType: "application/pdf",
  url: "https://example.test/module.pdf",
};

async function readInterruptedGuide(lines: string[], nextPage?: string[]) {
  const first = [
    "Module number: SYN42",
    "Module name: Fictional Systems",
    "Content A synthetic experiment.",
    "Credits and grades 4 credit points.",
    ...lines,
  ];
  const input = {
    ...source,
    bytes: buildSyntheticPdf({ pages: nextPage ? [first, nextPage] : [first] }),
  };
  const result = await extractDocument(input, tuDresdenExtractionProfile);
  const normalized = await normalizer.normalize(input);
  expect(JSON.stringify([result, normalized])).not.toMatch(
    /hidden|example[.]test/i,
  );
  expect(result.fields.period).toBeNull();
  expect(result.fragments.some((f) => f.field === "period")).toBe(false);
  expect(result.qualityReport.needsReview).toBe(true);
  expect(result.qualityReport.reasons).toEqual([
    "doubtful:period:unlocatable_evidence",
  ]);
  expect((await computeFingerprints(input, normalizer)).normalizerVersion).toBe(
    `${normalizer.version}+partial`,
  );
  return result;
}

describe("FU-08 · independent review of sanitized evidence", () => {
  function guide(rows: string[], next?: string[]) {
    const first = [
      "Modulnummer: SYN42",
      "Modulname: Synthetisches Modul",
      "Leistungspunkte und Noten: 6 Leistungspunkte",
      "Inhalte",
      "Das Modul behandelt Algorithmen.",
      ...rows,
    ];
    return {
      ...source,
      bytes: buildSyntheticPdf({ pages: next ? [first, next] : [first] }),
    };
  }

  it.each([true, false])(
    "guards a translated contents heading after a verified block (new page %s)",
    async (newPage) => {
      const start = [
        "Responsible lecturer",
        "MarkerX",
        "Inhalte",
        "Das Modul behandelt Algorithmen.",
      ];
      const end = ["Content", "MarkerY", "Studierende testen Modelle."];
      const input = newPage ? guide(start, end) : guide([...start, ...end]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      const text = await normalizer.normalize(input);
      expect(JSON.stringify([result, text])).not.toMatch(/Marker[XY]/);
      expect(text).toContain(end[2]);
      expect(
        result.fragments.some(
          (f) => f.text === end[2] && f.locator.page === (newPage ? 2 : 1),
        ),
      ).toBe(true);
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    },
  );

  const wrappedNotice = [
    "Only the German version of the module description",
    "as part of the study regulations is legally binding.",
  ] as const;
  const legend = wrappedNotice.join("\n");

  it.each([
    { labels: ["Semester: Winter"], exception: "except in 2032." },
    {
      labels: ["Module frequency", "The module is offered every semester."],
      exception: "except in 2032.",
    },
    {
      labels: ["Häufigkeit des Moduls: Im Wintersemester"],
      exception: "ausgenommen im Jahr 2032.",
    },
  ])(
    "checks the first substantive clause after $labels",
    async ({ labels, exception }) => {
      const heading = "Teaching and learning methods";
      for (const [gap, newPage] of [
        [[], false],
        [["hidden@example.test"], false],
        [["hidden@example.test", ...wrappedNotice], false],
        [[...wrappedNotice], true],
        [[], true],
      ] as const) {
        const first = [...labels, heading, ...gap];
        const input = newPage
          ? guide(first, [exception])
          : guide([...first, exception]);
        const result = await extractDocument(input, tuDresdenExtractionProfile);
        expect(result.fields.period).toBeNull();
        expect(result.qualityReport.reasons).toContain(
          "doubtful:period:unlocatable_evidence",
        );
        expect(result.fragments.some((f) => f.field === "period")).toBe(false);
        expect(result.fragments.filter((f) => f.text === legend)).toHaveLength(
          gap.length && gap.at(-1) === wrappedNotice[1] ? 1 : 0,
        );
        expect(await normalizer.normalize(input)).toContain(exception);
        expect(
          (await computeFingerprints(input, normalizer)).normalizerVersion,
        ).toBe(`${normalizer.version}+partial`);
        expect(JSON.stringify(result)).not.toContain("hidden@example.test");
      }
      const value = labels.at(-1)?.split(": ").at(-1);
      const control = await extractDocument(
        guide([
          ...labels,
          heading,
          "The lectures take place in the morning.",
          exception,
        ]),
        tuDresdenExtractionProfile,
      );
      expect(control.fields.period).toBe(value);
      expect(
        control.fragments
          .filter((f) => f.field === "period")
          .map((f) => f.text),
      ).toEqual([value]);
    },
  );

  it.each(["Inhalte", "Content", "Inhalte und Qualifikationsziele"])(
    "separates a period clause from topics in %s",
    async (heading) => {
      const term = "Semester: Winter";
      const clause = "except in 2033.";
      const topic = "The module covers data models from 2033.";
      for (const rows of [[clause], [topic], [clause, topic]]) {
        const input = {
          ...source,
          bytes: buildSyntheticPdf({ pages: [[term, heading, ...rows]] }),
        };
        const result = await extractDocument(input, tuDresdenExtractionProfile);
        expect(result.fields.period).toBe(
          rows.includes(clause) ? null : "Winter",
        );
        expect(result.fields.contents).toBe(
          rows.includes(topic) ? topic : null,
        );
        expect(
          result.fragments
            .filter((f) => f.field === "contents")
            .map((f) => f.text),
        ).toEqual(rows.includes(topic) ? [topic] : []);
        if (heading === "Inhalte und Qualifikationsziele")
          expect(result.fields.learningOutcomes).toBe(result.fields.contents);
        if (rows.includes(clause))
          expect(
            result.fragments.some(
              (f) => f.field === "section" && f.text.startsWith(clause),
            ),
          ).toBe(true);
      }
    },
  );

  it.each([false, true])(
    "separates a period clause as section evidence on a complete record (%s)",
    async (complete) => {
      const heading = "Qualifikationsziele";
      const clause = "except in 2032.";
      const goal = "Studierende analysieren Daten aus dem Jahr 2032.";
      for (const tail of [[], [goal]]) {
        const prefix = complete
          ? [
              "Modulnummer: SYN42",
              "Modulname: Testmodul",
              "Inhalte",
              "Das Modul behandelt Algorithmen.",
            ]
          : [];
        const input = {
          ...source,
          bytes: buildSyntheticPdf({
            pages: [
              [
                ...prefix,
                "Semester: Winter",
                "Credit points: 4",
                heading,
                clause,
                ...tail,
              ],
            ],
          }),
        };
        const result = await extractDocument(input, tuDresdenExtractionProfile);
        expect(result.fields.period).toBeNull();
        expect(result.fields.learningOutcomes).toBe(tail[0] ?? null);
        expect(
          result.fragments
            .filter((f) => f.field === "learningOutcomes")
            .map((f) => f.text),
        ).toEqual(tail);
        expect(result.fragments.some((f) => f.field === "period")).toBe(false);
        expect(result.qualityReport.reasons).toContain(
          "doubtful:period:unlocatable_evidence",
        );
        expect(
          result.fragments.find(
            (f) => f.field === "section" && f.locator.section === heading,
          ),
        ).toMatchObject({
          text: [clause, ...tail].join("\n"),
          locator: {
            page: 1,
            startOffset: 0,
            endOffset: [clause, ...tail].join("\n").length,
          },
        });
        if (complete) {
          expect(result.fields.code).toBe("SYN42");
          expect(result.fields.title).toBe("Testmodul");
          expect(result.fields.contents).toBe(
            "Das Modul behandelt Algorithmen.",
          );
        }
        expect(result.fields.credits?.value).toBe("4");
      }
    },
  );

  it.each([
    {
      heading: "Qualifikationsziele",
      term: "Semester: Winter",
      exception: ["except in 2032."],
      objective: "Studierende analysieren Modelle aus dem Jahr 2032.",
    },
    {
      heading: "Qualification goals",
      term: "Frequency: Winter",
      exception: ["but", "only in 2034."],
      objective: "Students compare models developed in 2034.",
    },
    {
      heading: "Qualifikationsziele",
      term: "Module frequency: Winter",
      exception: ["jedoch nur", "im Sommersemester 2035."],
      objective: "Studierende prüfen Ergebnisse aus dem Jahr 2035.",
    },
    {
      heading: "Qualification objectives",
      term: "Semester: Winter",
      exception: ["except in", "the academic year 2036."],
      objective: "Students explain how to model data from 2036.",
    },
  ])(
    "separates a period clause from dated objectives under $heading after $term",
    async ({ heading, term, exception, objective }) => {
      const lead = [term, "Credit points: 4", heading];
      const clause = exception.join("\n");
      for (const notice of [[], [...wrappedNotice]]) {
        for (const tail of [[], [objective]]) {
          const input = guide([...lead, ...notice, ...exception, ...tail]);
          const result = await extractDocument(
            input,
            tuDresdenExtractionProfile,
          );
          expect(result.fields.period).toBeNull();
          expect(result.qualityReport.reasons).toContain(
            "doubtful:period:unlocatable_evidence",
          );
          expect(
            (await computeFingerprints(input, normalizer)).normalizerVersion,
          ).toBe(`${normalizer.version}+partial`);
          expect(result.fields.learningOutcomes).toBe(tail[0] ?? null);
          const goals = result.fragments.filter(
            (f) => f.field === "learningOutcomes",
          );
          expect(goals.map((f) => f.text)).toEqual(tail);
          if (tail.length) {
            const offset = [...notice, ...exception].join("\n").length + 1;
            expect(goals[0]?.locator).toMatchObject({
              page: 1,
              section: heading,
              startOffset: offset,
              endOffset: offset + objective.length,
            });
          }
          expect(
            result.fragments.some(
              (f) =>
                f.field === "section" &&
                f.text.includes(clause) &&
                f.locator.section === heading,
            ),
          ).toBe(true);
          if (notice.length)
            expect(
              result.fragments.some(
                (f) => f.field === "section" && f.text === legend,
              ),
            ).toBe(true);
          expect(result.fields.contents).toBe(
            "Das Modul behandelt Algorithmen.",
          );
          expect(result.fragments.some((f) => f.field === "period")).toBe(
            false,
          );
        }
      }
      const control = await extractDocument(
        guide([...lead, objective]),
        tuDresdenExtractionProfile,
      );
      expect(control.fields.period).toBe("Winter");
      expect(control.fields.learningOutcomes).toBe(objective);
      expect(
        control.fragments.filter((f) => f.field === "learningOutcomes"),
      ).toMatchObject([
        {
          text: objective,
          locator: {
            page: 1,
            section: heading,
            startOffset: 0,
            endOffset: objective.length,
          },
        },
      ]);
    },
  );

  it.each([
    ["but", "only in 2037."],
    ["but only", "in 2037."],
    ["jedoch", "nur im Jahr 2037."],
    ["ausgenommen", "im Jahr 2037."],
  ])(
    "separates a period clause across pages at %s / %s",
    async (opening, rest) => {
      const goal = "Students can analyse data from 2037.";
      const heading = "Qualifikationsziele";
      const input = guide(["Semester: Winter", heading, opening], [rest, goal]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.period).toBeNull();
      expect(result.fields.learningOutcomes).toBe(goal);
      expect(
        result.fragments.filter((f) => f.field === "learningOutcomes"),
      ).toMatchObject([
        {
          text: goal,
          locator: {
            page: 2,
            section: heading,
            startOffset: rest.length + 1,
            endOffset: rest.length + 1 + goal.length,
          },
        },
      ]);
      for (const [page, text] of [opening, rest].entries())
        expect(
          result.fragments.some(
            (f) =>
              f.field === "section" &&
              f.locator.page === page + 1 &&
              f.locator.section === heading &&
              f.text.startsWith(text),
          ),
        ).toBe(true);
    },
  );

  it("separates a period clause without losing a later independent goal", async () => {
    const heading = "Qualifikationsziele";
    const objective = "Students analyse data from 2032.";
    const clause = "except in 2032.";
    for (const lines of [
      [clause, objective],
      [`${clause} ${objective}`],
      [clause, "Qualification goals", objective],
    ]) {
      const result = await extractDocument(
        guide(["Semester: Winter", heading, ...lines]),
        tuDresdenExtractionProfile,
      );
      expect(result.fields.period).toBeNull();
      expect(result.fields.learningOutcomes).toBe(objective);
      expect(
        result.fragments
          .filter((f) => f.field === "learningOutcomes")
          .map((f) => f.text),
      ).toEqual([objective]);
      expect(
        result.fragments.some(
          (f) => f.field === "section" && f.text.includes(clause),
        ),
      ).toBe(true);
    }
    const conditional =
      "Unless instructed otherwise, students analyse data from 2032.";
    const control = await extractDocument(
      guide([heading, conditional]),
      tuDresdenExtractionProfile,
    );
    expect(control.fields.learningOutcomes).toBe(conditional);
    const anchored = await extractDocument(
      guide(["Semester: Winter", heading, conditional]),
      tuDresdenExtractionProfile,
    );
    expect(anchored.fields.learningOutcomes).toBe(conditional);
  });

  it.each([
    { before: ["ausgenommen am 1. April 2032."], after: [] },
    { before: ["ausgenommen am 24.", "Dezember 2034."], after: [] },
    { before: ["ausgenommen am 03."], after: ["Mai 2036."] },
    { before: ["except in"], after: ["2032."] },
    { before: ["but only in"], after: ["2034."] },
    { before: ["except in 2032.", "except in 2033."], after: [] },
    { before: ["except in 2032. except in 2033."], after: [] },
    { before: ["except in 2032."], after: ["except in 2033."] },
  ])(
    "traces complete calendar clauses across $before / $after",
    async ({ before, after }) => {
      const heading = "Qualifikationsziele";
      const text = "Studierende analysieren Daten aus dem Jahr 2032.";
      for (const tail of [[], [text]]) {
        const first = ["Semester: Winter", heading, ...before];
        const pages = after.length
          ? [first, [heading, ...after, ...tail]]
          : [[...first, ...tail]];
        const input = { ...source, bytes: buildSyntheticPdf({ pages }) };
        const result = await extractDocument(input, tuDresdenExtractionProfile);
        expect(result.fields.period).toBeNull();
        expect(result.qualityReport.reasons).toContain(
          "doubtful:period:unlocatable_evidence",
        );
        expect(result.fields.learningOutcomes).toBe(tail[0] ?? null);
        const quotes = result.fragments.filter(
          (f) => f.field === "learningOutcomes",
        );
        expect(quotes.map((f) => f.text)).toEqual(tail);
        if (tail.length) {
          const offset = (after.length ? after : before).join("\n").length + 1;
          expect(quotes[0]?.locator).toMatchObject({
            section: heading,
            page: pages.length,
            startOffset: offset,
            endOffset: offset + text.length,
          });
        }
        for (const [i, lines] of [before, after].entries()) {
          if (!lines.length) continue;
          expect(
            result.fragments.some(
              (f) =>
                f.field === "section" &&
                f.locator.page === i + 1 &&
                f.locator.section === heading &&
                f.text.startsWith(lines.join("\n")),
            ),
          ).toBe(true);
        }
      }
    },
  );

  it.each([
    ["Unless", "instructed otherwise, students analyse data from 2032."],
    ["Unless instructed", "otherwise, students analyse data from 2032."],
    ["Unless instructed otherwise,", "students analyse data from 2032."],
    ["Unless instructed otherwise, the", "students analyse data from 2032."],
  ])(
    "traces complete academic conditions split after %s",
    async (start, end) => {
      const heading = "Qualification goals";
      for (const rows of [
        [[`${start} ${end}`]],
        [[start, end]],
        [[start], [heading, end]],
      ]) {
        const lead = ["Semester: Winter", heading];
        const pages = rows.map((lines, i) => (i ? lines : [...lead, ...lines]));
        const input = { ...source, bytes: buildSyntheticPdf({ pages }) };
        const result = await extractDocument(input, tuDresdenExtractionProfile);
        const expected =
          rows.length === 2 ? [start, end] : [rows[0]?.join("\n") ?? ""];
        expect(result.fields.learningOutcomes?.replace(/\s+/g, " ")).toBe(
          `${start} ${end}`,
        );
        expect(
          result.fragments.filter((f) => f.field === "learningOutcomes"),
        ).toMatchObject(
          expected.map((text, i) => ({
            text,
            locator: {
              page: i + 1,
              section: heading,
              startOffset: 0,
              endOffset: text.length,
            },
          })),
        );
      }
    },
  );

  it.each([
    ["Qualification goals", "Students analyse data from 2032."],
    ["Qualifikationsziele", "Studierende analysieren Daten aus dem Jahr 2032."],
    ["Inhalte", "Das Modul behandelt Daten aus dem Jahr 2032."],
    ["Content", "The module covers data models from 2032."],
  ])(
    "traces complete dated work under %s after a removed attribution",
    async (heading, work) => {
      const field = /^Qual/i.test(heading) ? "learningOutcomes" : "contents";
      const fixture = (person: string) => ({
        ...source,
        bytes: buildSyntheticPdf({
          pages: [
            [
              "Semester: Winter",
              heading,
              "except in 2032.",
              `${person} teaches this course.`,
              work,
              work.replace("2032", person),
            ],
          ],
        }),
      });
      const input = fixture("MarkerX");
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields[field]).toBe(work);
      expect(
        result.fragments.filter((f) => f.field === field).map((f) => f.text),
      ).toEqual([work]);
      expect(result.fields.period).toBeNull();
      expect(
        JSON.stringify([result, await normalizer.normalize(input)]),
      ).not.toContain("MarkerX");
      const other = fixture("Pseudonymus");
      expect(await extractDocument(other, tuDresdenExtractionProfile)).toEqual(
        result,
      );
      expect(
        (await computeFingerprints(other, normalizer)).normalizedTextSha256,
      ).toBe(
        (await computeFingerprints(input, normalizer)).normalizedTextSha256,
      );
    },
  );

  it.each([
    ["but", "only in 2032."],
    ["jedoch", "nur im Jahr 2032."],
  ])(
    "holds a split calendar opener across a heading after %s",
    async (start, end) => {
      const goal = "Studierende testen Modelle.";
      const input = guide([
        "Semester: Winter",
        "Lehr- und Lernformen",
        start,
        "Qualifikationsziele",
        end,
        goal,
      ]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.period).toBeNull();
      expect(result.qualityReport.reasons).toContain(
        "doubtful:period:unlocatable_evidence",
      );
      expect(result.fields.learningOutcomes).toBe(goal);
      expect(
        result.fragments.filter((f) => f.field === "learningOutcomes"),
      ).toMatchObject([
        {
          text: goal,
          locator: {
            startOffset: end.length + 1,
            endOffset: end.length + 1 + goal.length,
          },
        },
      ]);
    },
  );

  it.each([
    "except on 1. April.",
    "except in 2032, the module will not be offered.",
    "ausgenommen im Winter, das Modul entfällt.",
  ])(
    "holds a complete offering exception before the next goal for %s",
    async (clause) => {
      const goal =
        "Unless instructed otherwise, students analyse data from 2032.";
      const input = guide([
        "Semester: Winter",
        "Qualification goals",
        clause,
        goal,
      ]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.period).toBeNull();
      expect(result.fields.learningOutcomes).toBe(goal);
      expect(
        result.fragments.filter((f) => f.field === "learningOutcomes"),
      ).toMatchObject([
        {
          text: goal,
          locator: {
            startOffset: clause.length + 1,
            endOffset: clause.length + 1 + goal.length,
          },
        },
      ]);
    },
  );

  it.each(["same sentence block", "next line", "repeated heading"])(
    "retains separate literal goals around a later exception in %s",
    async (layout) => {
      const lead =
        "Unless directed otherwise, students analyse data from 2032.";
      const tail = "Students design models.";
      const exception = "except in 2033.";
      const heading = "Qualification goals";
      const first = ["Semester: Winter", heading];
      const pageBreak = layout === "repeated heading";
      const pages = pageBreak
        ? [
            [...first, lead],
            [heading, exception, tail],
          ]
        : layout === "next line"
          ? [[...first, lead, exception, tail]]
          : [[...first, [lead, exception, tail].join(" ")]];
      const input = { ...source, bytes: buildSyntheticPdf({ pages }) };
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.period).toBeNull();
      expect(result.fields.learningOutcomes).toBe([lead, tail].join("\n\n"));
      const offset = (pageBreak ? 0 : lead.length + 1) + exception.length + 1;
      expect(
        result.fragments.filter((f) => f.field === "learningOutcomes"),
      ).toMatchObject([
        {
          text: lead,
          locator: {
            page: 1,
            section: heading,
            startOffset: 0,
            endOffset: lead.length,
          },
        },
        {
          text: tail,
          locator: {
            page: pages.length,
            section: heading,
            startOffset: offset,
            endOffset: offset + tail.length,
          },
        },
      ]);
      expect(
        result.fragments.some(
          (f) => f.field === "section" && f.text.includes(exception),
        ),
      ).toBe(true);
    },
  );

  it.each([
    ["ausgenommen am 1.", "und 2. April 2032."],
    ["ausgenommen vom 4.", "bis zum 6. Mai 2033."],
    ["ausgenommen am 1. April", "und am 2. April 2032."],
    ["ausgenommen am 3., 6.", "und 12. Dezember 2035."],
    ["ausgenommen am 5.,", "8. und 11. Dezember 2033."],
    ["ausgenommen am 5.", "– 9. März 2036."],
    ["ausgenommen vom 1. April", "bis 3. Mai 2037."],
  ])("traces coordinated calendar dates across %s / %s", async (start, end) => {
    const goal = "Studierende analysieren Daten aus dem Jahr 2032.";
    const heading = "Qualifikationsziele";
    const lead = ["Semester: Winter", heading];
    for (const rows of [
      [[`${start} ${end}`]],
      [[start, end]],
      [[start], [heading, end]],
    ]) {
      for (const tail of [[], [goal]]) {
        const pages = rows.map((lines, i) => [
          ...(i ? [] : lead),
          ...lines,
          ...(i === rows.length - 1 ? tail : []),
        ]);
        const input = { ...source, bytes: buildSyntheticPdf({ pages }) };
        const result = await extractDocument(input, tuDresdenExtractionProfile);
        expect(result.fields.period).toBeNull();
        expect(result.qualityReport.reasons).toContain(
          "doubtful:period:unlocatable_evidence",
        );
        expect(result.fields.learningOutcomes).toBe(tail[0] ?? null);
        for (const [i, lines] of rows.entries()) {
          const prefix = (i ? lines.slice(1) : lines).join("\n");
          expect(
            result.fragments.some(
              (f) =>
                f.field === "section" &&
                f.locator.page === i + 1 &&
                f.locator.startOffset === 0 &&
                f.text.startsWith(prefix),
            ),
          ).toBe(true);
        }
        const offset =
          (rows.length > 1 ? end.length : start.length + end.length + 1) + 1;
        expect(
          result.fragments.filter((f) => f.field === "learningOutcomes"),
        ).toMatchObject(
          tail.map((text) => ({
            text,
            locator: {
              page: pages.length,
              section: heading,
              startOffset: offset,
              endOffset: offset + text.length,
            },
          })),
        );
      }
    }
  });

  it.each([
    ["Testmodul"],
    ["Verteilte Systeme", "und Modelle", "II"],
    ["Modelle: Einführung", "und Anwendung"],
  ])(
    "delimits a complete German title before independently labelled rows in %s",
    async (...title) => {
      const heading = "Modulname";
      const name = title.join("\n");
      const syllabus = "Das Modul behandelt Daten aus dem Jahr 2032.";
      const code = "Modulnummer: SYN42";
      const period = "Semester: Winter";
      const credits = "Credit points: 4";
      for (const neighbors of [
        [period, credits],
        [credits, period],
        [period, null, credits],
        [period],
        [credits],
        [],
      ]) {
        const lead = [code, heading, ...title];
        const pages = [lead];
        for (const line of neighbors) {
          if (line === null) pages.push([]);
          else pages.at(-1)?.push(line);
        }
        pages.at(-1)?.push("Inhalte", syllabus);
        const input = { ...source, bytes: buildSyntheticPdf({ pages }) };
        const result = await extractDocument(input, tuDresdenExtractionProfile);
        expect(result.fields).toEqual({
          code: "SYN42",
          title: name,
          contents: syllabus,
          learningOutcomes: null,
          period: neighbors.includes(period) ? "Winter" : null,
          credits: neighbors.includes(credits)
            ? { value: "4", raw: "4", system: "CP" }
            : null,
          languages: [],
        });
        const values = result.fragments.filter((f) => f.field !== "section");
        const expected = [
          ["code", "SYN42", "Modulnummer", 1, 0],
          ["title", name, heading, 1, 0],
          ["contents", syllabus, "Inhalte", pages.length, 0],
        ] as const;
        for (const [field, text, section, page, startOffset] of expected)
          expect(values.filter((f) => f.field === field)).toMatchObject([
            {
              text,
              locator: {
                page,
                section,
                startOffset,
                endOffset: startOffset + text.length,
              },
            },
          ]);
        for (const [field, text, line] of [
          ["credits", "4", credits],
          ["period", "Winter", period],
        ] as const) {
          const page = pages.findIndex((p) => p.includes(line)) + 1;
          if (!page) {
            expect(values.some((f) => f.field === field)).toBe(false);
            continue;
          }
          const body =
            pages[page - 1]?.slice(page === 1 ? 2 : 0).join("\n") ?? "";
          const startOffset = body.indexOf(line) + line.indexOf(text);
          expect(values.filter((f) => f.field === field)).toMatchObject([
            {
              text,
              locator: {
                section: heading,
                page,
                startOffset,
                endOffset: startOffset + text.length,
              },
            },
          ]);
        }
        expect(values).toHaveLength(3 + neighbors.filter(Boolean).length);
      }
    },
  );

  it.each([
    [
      "Qualifikationsziele",
      "Studierende analysieren Daten von",
      "hält die Vorlesung.",
    ],
    [
      "Qualification goals",
      "Students analyse data from",
      "teaches this course.",
    ],
    ["Inhalte", "Das Modul behandelt Daten von", "ist Dozent."],
    ["Content", "The module covers data from", "is the responsible lecturer."],
  ])(
    "withholds a complete credited identity in %s without releasing adjacent evidence",
    async (heading, intro, predicate) => {
      const goal = `${intro} 2032.`;
      const field =
        heading === "Inhalte" || heading === "Content"
          ? "contents"
          : "learningOutcomes";
      for (const parts of [
        [`${intro} AgentX.`, goal, `AgentX ${predicate}`],
        [`AgentX ${predicate}`, `${intro} AgentX.`, goal],
        [
          `${intro} TeamX AgentX.`,
          "Responsible lecturer",
          "TeamX AgentX",
          null,
          heading,
          goal,
        ],
        [
          goal,
          `${intro} TeamX`,
          null,
          heading,
          "AgentX.",
          "TeamX",
          `AgentX ${predicate}`,
        ],
        [
          goal,
          `${intro} TeamX AgentX.`,
          "Responsible lecturer: TeamX",
          "AgentX",
        ],
        [
          goal,
          `${intro} TeamX AgentX.`,
          null,
          "Responsible lecturer",
          "TeamX",
          null,
          "AgentX",
        ],
        [
          goal,
          `${intro} Team-`,
          null,
          heading,
          "X AgentX.",
          `TeamX AgentX ${predicate}`,
        ],
        [
          goal,
          `${intro} TeamX AgentX.`,
          "Team-",
          null,
          heading,
          `X AgentX ${predicate}`,
        ],
        [goal, `${intro} TeamX AgentX.`, "Responsible lecturer TeamX AgentX"],
        [
          goal,
          `${intro} TeamX AgentX.`,
          "The course is taught by TeamX AgentX.",
        ],
        [
          goal,
          `${intro} TeamX AgentX.`,
          "Die Vorlesung wird von TeamX AgentX gehalten.",
        ],
        [`${intro} AgentX. ${goal}`, `AgentX ${predicate}`],
        [`${goal} ${intro} AgentX.`, `AgentX ${predicate}`],
      ]) {
        const pages = [[heading]];
        for (const row of parts) {
          if (row === null) pages.push([]);
          else pages.at(-1)?.push(row);
        }
        const make = (who: string) => ({
          ...source,
          bytes: buildSyntheticPdf({
            pages: pages.map((lines) =>
              lines.map((s) => s.replaceAll("AgentX", who)),
            ),
          }),
        });
        const original = make("AgentX");
        const renamed = make("AlternativeX");
        const result = await extractDocument(
          original,
          tuDresdenExtractionProfile,
        );
        expect(
          JSON.stringify([result, await normalizer.normalize(original)]),
          JSON.stringify(parts),
        ).not.toMatch(/TeamX|AgentX/);
        expect(result.fields[field], JSON.stringify(parts)).toBe(goal);
        expect(result.qualityReport.reasons).toContain(
          "ambiguous_name_boundary",
        );
        expect(result.fragments.filter((f) => f.field === field)).toMatchObject(
          [
            {
              text: goal,
              locator: {
                page:
                  pages.findIndex((lines) =>
                    lines.some((s) => s.includes(goal)),
                  ) + 1,
                section: heading,
                startOffset: 0,
                endOffset: goal.length,
              },
            },
          ],
        );
        expect(
          await extractDocument(renamed, tuDresdenExtractionProfile),
        ).toEqual(result);
        expect(
          (await computeFingerprints(original, normalizer))
            .normalizedTextSha256,
        ).toBe(
          (await computeFingerprints(renamed, normalizer)).normalizedTextSha256,
        );
      }
    },
  );

  it.each([
    "AgentX",
    "AgentXField",
    "OtherX AgentX",
    "TeamX",
    "TeamX AgentXField",
    "TeamX AgentX-Ergebnis",
    "OtherX",
    "2032",
  ])("keeps distinct academic references to %s", async (word) => {
    const origin = `Students analyse data from ${word}.`;
    for (const staff of [
      [],
      ["Responsible lecturer", "TeamX AgentX"],
      ["TeamX AgentX teaches this course."],
    ]) {
      const input = guide(["Qualification goals", origin, ...staff]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.learningOutcomes).toBe(origin);
      expect(
        result.fragments.filter((f) => f.field === "learningOutcomes"),
      ).toMatchObject([
        {
          text: origin,
          locator: { page: 1, startOffset: 0, endOffset: origin.length },
        },
      ]);
      expect(await normalizer.normalize(input)).toContain(origin);
    }
  });

  it.each([
    ["TeamX AgentX", "TeamX AGENTX"],
    ["TEAMX AgentX", "TeamX AgentX"],
    ["TeamX AGENTX", "TEAMX AgentX"],
    ["TeamX AgentX", "TEAMX\nAGENTX"],
    ["TeamX AgentX", "Dr. TeamX AGENTX"],
    ["TeamX AgentX", "Dr.\nTeamX AGENTX"],
    ["TeamX AgentX", "Prof. Dr. TEAMX AgentX"],
    ["Dr. TeamX AgentX", "TeamX AGENTX"],
    ["TeamX AgentX", "TeamX AGENTX."],
    ["TeamX\nAgentX", "Dr. TeamX AGENTX."],
    ["Team-\nX AgentX", "TeamX AGENTX"],
    ["TeamX AgentX", "Team-\nX AGENTX"],
    ["ÜbungX AgentX", "ÜBUNGX AGENTX"],
    ["StraßeX AgentX", "STRASSEX AGENTX"],
    ["ÜbungX AgentX", "übungx AGENTX"],
    ["T. AgentX", "T.\nAgentX"],
    ["Dr. T. AgentX", "Dr. T. AgentX"],
    ["Prof. TeamX AgentX", "Prof. TeamX AgentX"],
    ["Dr.-Ing. TeamX AgentX", "Dr.-Ing. TeamX AgentX"],
    ["TeamX AgentX", "Dr.-Ing. TeamX AgentX"],
    ["Dipl.-Ing. T. AgentX", "Dipl.-Ing. T. AgentX"],
    ["T. AgentX", "Dipl.-\nIng. T. AgentX"],
    ["Dr.-\nIng. T. AgentX", "Dipl.-Ing. T. AgentX"],
    ["T.P. AgentX", "T.P. AgentX"],
    ["T.P. AgentX", "T.\nP.\nAgentX"],
    ["T. P. AgentX", "T.P. AgentX"],
    ["T.-P. AgentX", "T.-P. AgentX"],
    ["T.-P. AgentX", "T.-\nP. AgentX"],
    ["T.-\nP. AgentX", "T.-P. AgentX"],
    ["Prof. Dr.-Ing. T.P. AgentX", "Prof. Dr.-Ing. T.\nP. AGENTX"],
    ["T. P. Q. AgentX", "T.P.Q.\nAgentX"],
    ["T.-P. AgentX", "T.\n-P. AgentX"],
    ["T.\n-P. AgentX", "T.\n-P. AgentX"],
    ["T.\n-P. AgentX", "T.-\nP. AgentX"],
    ["T.-\nP. AgentX", "T.\n-P. AgentX"],
    ["T. - P. AgentX", "T.\n- P. AgentX"],
    ["T. P. AgentX", "T. -\nP. AgentX"],
    ["T.P. AgentX", "T.\n-\nP. AgentX"],
    ["T.\n-\nP. AgentX", "T. P. AgentX"],
    ["T.P.Q. AgentX", "Prof. Dr.\n-Ing. T.\n-P.-\nQ. AGENTX"],
    ["T.\n-P.\n-Q. AgentX", "T.P.Q. AGENTX"],
  ])(
    "traces exact staff references with typography %s and %s",
    async (mention, role) => {
      const goal = "Qualifikationsziele";
      const before = "Studierende testen Modelle.";
      const after = "Studierende vergleichen Daten.";
      const topic = "Das Modul behandelt Algorithmen.";
      for (const labelled of [true, false]) {
        const lead = [
          "Modulnummer: SYN42",
          "Modulname: Testmodul",
          "Inhalte",
          topic,
          "Semester: Winter",
          "Credit points: 4",
          goal,
          before,
        ];
        const staff = labelled
          ? ["Responsible lecturer", ...role.split("\n")]
          : [...`${role} hält die Vorlesung.`.split("\n")];
        const mentionRows =
          `Studierende analysieren Daten von ${mention}.`.split("\n");
        const sourceRows = [...lead, ...mentionRows, after, ...staff];
        for (const cut of [
          sourceRows.length,
          lead.length + 1,
          sourceRows.length - 1,
        ]) {
          const pages = [sourceRows.slice(0, cut)];
          if (cut < sourceRows.length) pages.push(sourceRows.slice(cut));
          const make = (token: string) => ({
            ...source,
            bytes: buildSyntheticPdf({
              pages: pages.map((lines) =>
                lines.map((s) =>
                  s
                    .replaceAll("AgentX", token)
                    .replaceAll("AGENTX", token.toUpperCase()),
                ),
              ),
            }),
          });
          const input = make("AgentX");
          const renamed = make("AlternativeX");
          const r = await extractDocument(input, tuDresdenExtractionProfile);
          expect(
            JSON.stringify([r, await normalizer.normalize(input)]),
            JSON.stringify(pages),
          ).not.toMatch(/TeamX|AgentX|bungX|StraßeX|StrasseX|Vorlesung/i);
          const secondPage = pages[0]?.includes(after) ? 1 : 2;
          expect(r.fields).toEqual({
            title: "Testmodul",
            code: "SYN42",
            period: "Winter",
            credits: { raw: "4", value: "4", system: "CP" },
            languages: [],
            contents: topic,
            learningOutcomes: [before, after].join(
              secondPage === 1 ? "\n" : "\n\n",
            ),
          });
          expect(r.qualityReport.reasons).toContain("ambiguous_name_boundary");
          const offset = secondPage === 1 ? before.length + 1 : 0;
          expect(
            r.fragments.filter((f) => f.field === "learningOutcomes"),
          ).toMatchObject([
            {
              text: before,
              locator: {
                section: goal,
                page: 1,
                startOffset: 0,
                endOffset: before.length,
              },
            },
            {
              text: after,
              locator: {
                section: goal,
                page: secondPage,
                startOffset: offset,
                endOffset: offset + after.length,
              },
            },
          ]);
          expect(
            await extractDocument(renamed, tuDresdenExtractionProfile),
          ).toEqual(r);
          expect(
            (await computeFingerprints(input, normalizer)).normalizedTextSha256,
          ).toBe(
            (await computeFingerprints(renamed, normalizer))
              .normalizedTextSha256,
          );
        }
      }
    },
  );

  it.each([
    "OTHERX AGENTX",
    "TEAMX OTHERX",
    "AGENTX",
    "TEAMX",
    "TEAMX AGENTXField",
    "TEAMX AGENTX-Ergebnis",
    "TEAMX AGENTX'Y",
    "2032",
  ])(
    "does not suppress the distinct reference %s after folding case",
    async (word) => {
      for (const role of [
        [],
        ["Responsible lecturer", "Dr. TeamX AgentX"],
        ["Dr. TeamX AgentX teaches this course."],
      ]) {
        const sentence = `Students analyse data from ${word}.`;
        const input = guide(["Qualification goals", sentence, ...role]);
        const r = await extractDocument(input, tuDresdenExtractionProfile);
        expect(r.fields.learningOutcomes).toBe(sentence);
        expect(
          r.fragments.filter((f) => f.field === "learningOutcomes"),
        ).toMatchObject([
          {
            text: sentence,
            locator: { page: 1, startOffset: 0, endOffset: sentence.length },
          },
        ]);
        expect(await normalizer.normalize(input)).toContain(sentence);
      }
    },
  );

  it.each([
    "AgentX",
    "T.",
    "P. AgentX",
    "T. AgentX",
    "T.Q. AgentX",
    "R.-P. AgentX",
    "T.P. OtherX",
    "T.P. AgentX-Feld",
    "T.P. AgentXFeld",
    "T.P. AgentX",
  ])(
    "requires the whole credited sequence of initials before suppressing %s",
    async (word) => {
      const claim = `Students analyse data from ${word}.`;
      const prefix = "Students analyse data from 2032.";
      const suffix = "Students analyse data from 2033.";
      for (const role of [
        [],
        ["Responsible lecturer", "Dr.-Ing. T.P. AGENTX"],
        ["Dipl.-Ing. T.P. AGENTX teaches this course."],
      ]) {
        const input = guide([
          "Qualification goals",
          prefix,
          claim,
          suffix,
          ...role,
        ]);
        const r = await extractDocument(input, tuDresdenExtractionProfile);
        const full = (
          role.length && word === "T.P. AgentX"
            ? [prefix, suffix]
            : [prefix, claim, suffix]
        ).join("\n");
        expect(r.fields.learningOutcomes).toBe(full);
        expect(
          r.fragments
            .filter((f) => f.field === "learningOutcomes")
            .map((f) => f.text)
            .join("\n"),
        ).toBe(full);
        const norm = await normalizer.normalize(input);
        for (const sentence of full.split("\n"))
          expect(norm).toContain(sentence);
      }
    },
  );

  it.each(["Semester: Winter", "Credit points: 4", "Module number: SYN42"])(
    "does not join initials separated by an independent %s cell",
    async (cell) => {
      const sentence = "Students analyse data from T.P. AgentX.";
      const input = guide([
        "Qualification goals",
        sentence,
        "Responsible lecturer",
        "T.",
        cell,
        "-P. AgentX",
      ]);
      const r = await extractDocument(input, tuDresdenExtractionProfile);
      expect(r.fields.learningOutcomes).toBe(sentence);
      expect(
        r.fragments.filter((f) => f.field === "learningOutcomes"),
      ).toMatchObject([
        {
          text: sentence,
          locator: {
            section: "Qualification goals",
            page: 1,
            startOffset: 0,
            endOffset: sentence.length,
          },
        },
      ]);
      expect(r.fields.code).toBe("SYN42");
      expect(await normalizer.normalize(input)).toContain(sentence);
    },
  );

  it("keeps independent prose unchanged when only a matching lecturer is renamed", async () => {
    const origin = "Students analyse Analytics models.";
    const input = (person: string) =>
      guide(["Qualification goals", origin, `${person} teaches this course.`]);
    const original = input("Analytics");
    const renamed = input("Specialist");
    const result = await extractDocument(original, tuDresdenExtractionProfile);
    expect(result.fields.learningOutcomes).toBe(origin);
    expect(
      result.fragments.filter((f) => f.field === "learningOutcomes"),
    ).toMatchObject([
      {
        text: origin,
        locator: { page: 1, startOffset: 0, endOffset: origin.length },
      },
    ]);
    expect(JSON.stringify(result)).not.toContain("teaches this course");
    expect(await extractDocument(renamed, tuDresdenExtractionProfile)).toEqual(
      result,
    );
    expect(
      (await computeFingerprints(renamed, normalizer)).normalizedTextSha256,
    ).toBe(
      (await computeFingerprints(original, normalizer)).normalizedTextSha256,
    );
  });

  it("keeps notices while a following qualification interrupts a period", async () => {
    const input = guide([
      "Semester: Winter",
      ...wrappedNotice,
      "Lehr- und Lernformen",
      ...wrappedNotice,
      "except in 2032.",
    ]);
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.period).toBeNull();
    expect(result.qualityReport.reasons).toContain(
      "doubtful:period:unlocatable_evidence",
    );
    expect(result.fragments.filter((f) => f.text === legend)).toHaveLength(2);
  });

  it.each([
    "Teaching and learning methods",
    "Lehr- und Lernformen",
    "Module frequency",
    "Content",
    "Inhalte",
    "Qualifikationsziele",
  ])(
    "separates literal notices when %s is printed repeatedly",
    async (label) => {
      for (const withContent of [false, true]) {
        const topics = [
          "A first experiment.",
          "A second experiment.",
          "A third experiment.",
        ];
        const input = guide(
          topics.flatMap((topic) => [
            label,
            ...wrappedNotice,
            ...(withContent ? [topic] : []),
          ]),
        );
        const result = await extractDocument(input, tuDresdenExtractionProfile);
        const text = await normalizer.normalize(input);
        const citations = result.fragments.filter(
          (f) => f.field === "section" && f.text === legend,
        );
        expect(citations).toHaveLength(topics.length);
        expect(text?.split(legend)).toHaveLength(topics.length + 1);
        expect(
          new Set(citations.map((f) => JSON.stringify(f.locator))).size,
        ).toBe(topics.length);
        for (const { locator } of citations) {
          expect(locator.page).toBe(1);
          expect(
            result.document.sections.filter(
              (s) =>
                s.page === locator.page &&
                s.heading === locator.section &&
                s.text.slice(locator.startOffset, locator.endOffset) === legend,
            ),
          ).toHaveLength(1);
        }
        if (withContent)
          for (const topic of topics) expect(text).toContain(topic);
        expect(result.fields.period).toBeNull();
      }
    },
  );

  it.each([false, true])(
    "locates consecutive equal language fields with independent notices (wrapped %s)",
    async (wrapped) => {
      const rows = [
        "Unterrichtssprache: Deutsch.",
        ...(wrapped ? wrappedNotice : [legend.replace("\n", " ")]),
      ];
      for (const count of [2, 3]) {
        const input = guide(Array.from({ length: count }, () => rows).flat());
        const result = await extractDocument(input, tuDresdenExtractionProfile);
        expect(result.fields.languages).toEqual(["Deutsch"]);
        expect(result.qualityReport.reasons).toEqual([]);
        const quotes = result.fragments.filter((f) => f.field === "languages");
        expect(quotes).toHaveLength(count);
        expect(new Set(quotes.map((f) => f.locator.startOffset)).size).toBe(
          count,
        );
        for (const { text, locator } of quotes) {
          expect(text).toBe("Deutsch");
          expect(locator.page).toBe(1);
          expect(locator.section).toBe("Unterrichtssprache");
          expect(
            result.document.sections.filter(
              (s) =>
                s.page === locator.page &&
                s.heading === locator.section &&
                s.text.slice(locator.startOffset, locator.endOffset) === text,
            ),
          ).toHaveLength(1);
        }
        const literal = wrapped ? legend : legend.replace("\n", " ");
        expect(result.fragments.filter((f) => f.text === literal)).toHaveLength(
          count,
        );
        expect(
          (await normalizer.normalize(input))?.split("Deutsch."),
        ).toHaveLength(count + 1);
      }
    },
  );

  it.each(
    [[], ["Workload", "90 hours"], ["hidden@example.test"]].map((gap) => ({
      gap,
    })),
  )(
    "does not relocate two equal language declarations across $gap",
    async ({ gap }) => {
      const row = "Unterrichtssprache: Deutsch.";
      const input = guide([row, ...gap, row]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.fragments.filter((f) => f.field === "languages")).toEqual(
        [],
      );
      expect(JSON.stringify(result)).not.toContain("hidden@example.test");
      expect(
        (await computeFingerprints(input, normalizer)).normalizerVersion,
      ).toBe(`${normalizer.version}+partial`);
    },
  );

  it.each(["Unterrichtssprache: Englisch.", "Lehr- und Lernformen"])(
    "keeps a contrary medium after equal declarations under %s",
    async (heading) => {
      const row = ["Unterrichtssprache: Deutsch.", ...wrappedNotice];
      const input = guide([
        ...row,
        ...row,
        heading,
        ...(heading.includes("formen")
          ? ["Die Übung findet auf Englisch statt."]
          : []),
      ]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(
        result.fragments
          .filter((f) => f.field === "languages")
          .map((f) => f.text),
      ).toEqual([
        "Deutsch",
        "Deutsch",
        heading.includes("formen")
          ? "Die Übung findet auf Englisch statt."
          : "Englisch",
      ]);
    },
  );

  it.each([1, 2])(
    "cites the anonymous page header and %i subsequent staff notices without collisions",
    async (copies) => {
      const header = [
        ...wrappedNotice,
        "Module number: SYN42",
        "Module name: Fictional Systems",
        "Credits and grades 4 credit points.",
        "Content A synthetic experiment.",
      ];
      const input = {
        ...source,
        bytes: buildSyntheticPdf({
          pages: [
            [
              ...header,
              "Responsible lecturer",
              "PrivateX",
              ...Array.from({ length: copies }, () => wrappedNotice).flat(),
              "PrivateY",
            ],
          ],
        }),
      };
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      const text = await normalizer.normalize(input);
      expect(JSON.stringify([result, text])).not.toMatch(/Private[XY]/);
      expect(result.fields.code).toBe("SYN42");
      expect(result.fields.title).toBe("Fictional Systems");
      expect(text?.split(legend)).toHaveLength(copies + 2);
      const notices = result.fragments.filter(
        (f) => f.field === "section" && f.text === legend,
      );
      expect(notices).toHaveLength(copies + 1);
      expect(new Set(notices.map((f) => f.locator.startOffset)).size).toBe(
        copies + 1,
      );
      for (const { locator } of notices) {
        expect(locator.page).toBe(1);
        expect(
          result.document.sections.filter(
            (s) =>
              s.page === locator.page &&
              s.heading === locator.section &&
              s.text.slice(locator.startOffset, locator.endOffset) === legend,
          ),
        ).toHaveLength(1);
      }
    },
  );

  it.each([
    "Module frequency Every winter semester",
    "Module frequency",
    "Semester: Winter",
  ])(
    "keeps the intervening notice independent when %s is incomplete",
    async (label) => {
      const input = guide([label, ...wrappedNotice, "except in 2032."]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.period).toBeNull();
      expect(result.qualityReport.reasons).toContain(
        "doubtful:period:unlocatable_evidence",
      );
      expect(
        result.fragments.filter((f) => f.text === legend).map((f) => f.field),
      ).toEqual(["section"]);
      expect(result.fields.contents).not.toContain(legend);
      expect(await normalizer.normalize(input)).toContain(legend);
      expect(
        (await computeFingerprints(input, normalizer)).normalizerVersion,
      ).toBe(`${normalizer.version}+partial`);
    },
  );

  it("keeps an inherited public notice independent from contents", async () => {
    const topic = "Das Modul behandelt Datenmodelle.";
    const input = guide(
      [...protectedContents.slice(0, -1), topic],
      [...wrappedNotice, "PrivateY"],
    );
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.contents).toContain(topic);
    expect(result.fields.contents).not.toContain(legend);
    expect(
      result.fragments.filter((f) => f.text === legend).map((f) => f.field),
    ).toEqual(["section"]);
    expect(
      JSON.stringify([result, await normalizer.normalize(input)]),
    ).not.toMatch(/Private[XY]/);
  });

  it.each([true, false])(
    "preserves wrapped public notices without releasing staff (new page %s)",
    async (newPage) => {
      const start = ["Responsible lecturer", "MarkerX"];
      const end = [...wrappedNotice, ...wrappedNotice, "MarkerY"];
      const input = newPage ? guide(start, end) : guide([...start, ...end]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      const text = await normalizer.normalize(input);
      expect(JSON.stringify([result, text])).not.toMatch(/Marker[XY]/);
      expect(text).toContain(legend);
      const citations = result.fragments.filter(
        (f) => f.field === "section" && f.text === legend,
      );
      expect(citations).toHaveLength(2);
      expect(new Set(citations.map((f) => f.locator.startOffset)).size).toBe(2);
      for (const { locator } of citations) {
        expect(locator.page).toBe(newPage ? 2 : 1);
        expect(
          result.document.sections.filter(
            (s) =>
              s.page === locator.page &&
              s.heading === locator.section &&
              s.text.slice(locator.startOffset, locator.endOffset) === legend,
          ),
        ).toHaveLength(1);
      }
    },
  );

  it.each(["contact", "page", "suffix"])(
    "never assembles a private notice across a %s",
    async (cut) => {
      const [first, last] = wrappedNotice;
      const start = ["Responsible lecturer", "MarkerX", first];
      const input =
        cut === "page"
          ? guide(start, [last])
          : guide([
              ...start,
              ...(cut === "contact"
                ? ["hidden@example.test", last]
                : [`${last} MarkerY`]),
            ]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      const text = await normalizer.normalize(input);
      expect(JSON.stringify([result, text])).not.toMatch(
        /Marker[XY]|hidden@example/,
      );
      expect(text).not.toContain(legend);
      expect(result.fragments.some((f) => f.text === legend)).toBe(false);
    },
  );

  it.each([
    [[`Module frequency ${sentence}`], sentence],
    [[`Frequency of the ${sentence}`, "module"], sentence],
    [["Häufigkeit des Moduls: Jedes Semester."], "Jedes Semester."],
    [["Semester: Winter"], "Winter"],
  ] as const)(
    "isolates a wrapped notice following %s",
    async (rows, period) => {
      const input = guide([...rows, ...wrappedNotice]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.period).toBe(period);
      expect(
        result.fragments.filter((f) => f.field === "period").map((f) => f.text),
      ).toEqual([period]);
      expect(result.fragments.some((f) => f.text === legend)).toBe(true);
      expect(await normalizer.normalize(input)).toContain(legend);
    },
  );

  it("never cites an intervening notice as a teaching language", async () => {
    const input = guide([
      "Unterrichtssprache: Deutsch",
      ...wrappedNotice,
      "oder Englisch.",
    ]);
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:unlocatable_evidence",
    );
    expect(
      result.fragments
        .filter((f) => f.field === "languages")
        .map((f) => f.text),
    ).toEqual(["Deutsch", "oder Englisch."]);
    expect(
      result.fragments.some((f) => f.field === "section" && f.text === legend),
    ).toBe(true);
  });

  it("keeps a wrapped notice after an interrupted period", async () => {
    const result = await readInterruptedGuide([
      `Module frequency ${sentence}`,
      "hidden@example.test",
      ...wrappedNotice,
    ]);
    expect(
      result.fragments.some((f) => f.field === "section" && f.text === legend),
    ).toBe(true);
  });

  it.each([
    [
      "Frequency: Every winter semester",
      "hidden@example.test",
      "except in 2032.",
    ],
    ["Semester: Winter", "hidden@example.test", "or summer by arrangement."],
    ["Semester: Winter", "or summer by arrangement."],
    ["Semester: Winter", "Except: 2032."],
  ])("never truncates the period pair %s before %s", async (...rows) => {
    await readInterruptedGuide(rows);
  });

  it.each([
    [
      ["Unterrichtssprache: Deutsch.", "Lehr- und Lernformen"],
      "Deutsch",
      "Die Vorlesung findet auf Englisch statt.",
    ],
    [
      [
        "Teaching and learning methods",
        "The language of instruction is English.",
      ],
      "The language of instruction is English.",
      "The lectures take place in German.",
    ],
    [
      ["Unterrichtssprache: Deutsch."],
      "Deutsch.",
      "Die Vorlesung findet nicht auf Deutsch statt.",
    ],
    [
      ["Unterrichtssprache: Deutsch."],
      "Deutsch.",
      "Die Vorlesung findet auf Deutsch statt, die Seminare finden auf Englisch statt.",
    ],
  ] as const)(
    "cites both sides of conflicting teaching statements in %s",
    async (rows, claim, contradiction) => {
      const result = await extractDocument(
        guide([...rows, contradiction]),
        tuDresdenExtractionProfile,
      );
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(
        result.fragments
          .filter((f) => f.field === "languages")
          .map((f) => f.text),
      ).toEqual([claim, contradiction]);
    },
  );

  it.each([
    ["Unterrichtssprache: Deutsch", ...wrappedNotice],
    ["Unterrichtssprache: Deutsch.", "Die Vorlesung findet auf Deutsch statt."],
    [
      "Unterrichtssprache: Deutsch.",
      "Lehr- und Lernformen",
      "Die Vorlesung findet auf Deutsch statt.",
    ],
    ["Unterrichtssprache: Deutsch.", "Die Vorlesung findet im Mai statt."],
    ["Unterrichtssprache: Deutsch.", "Die Vorlesung findet im Raum A15 statt."],
    ["Unterrichtssprache: Deutsch.", "English materials are optional."],
  ])("keeps a supported medium in %s before %s", async (...rows) => {
    const result = await extractDocument(
      guide(rows),
      tuDresdenExtractionProfile,
    );
    expect(result.fields.languages).toEqual(["Deutsch"]);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(
      result.fragments
        .filter((f) => f.field === "languages")
        .map((f) => f.text),
    ).toEqual(["Deutsch"]);
  });

  const methodsHeading = "Teaching and learning methods";
  const englishClaim = "The language of instruction is English.";
  it.each([
    ["Die Vorlesung findet im Sommer auf Englisch statt."],
    ["Die Vorlesung findet auf Deutsch oder Englisch statt."],
    ["Die Vorlesung findet auf Englisch oder Deutsch statt."],
    ["Die Vorlesungen finden teilweise in englischer Sprache statt."],
    ["Die Übungen finden ausschließlich auf Englisch statt."],
    ["The lectures take place in English or German."],
    ["The lectures take place in English or in German."],
    ["Die Vorlesung findet auf Deutsch oder auf Englisch statt."],
    ["The lectures take place in German or English."],
    ["The lectures take place in winter in German."],
    ["The lectures take place on 2nd Dec. at 10:30 in German."],
    ["The lectures with English materials are in German."],
    ["The lectures and books are in German."],
    ["The lectures and the materials are in German."],
    ["The lectures as well as the materials are in German."],
    ["The lectures and their books are in German."],
    ["Die Vorlesungen und die Unterlagen sind auf Englisch."],
    ["Die Vorlesungen sind auf Englisch."],
    ["Die Übung ist auf Englisch."],
    ["Die Vorlesung findet am Di., 2. Dez. um 10 Uhr auf Englisch statt."],
    ["Die Vorlesung findet mit Unterlagen auf Deutsch auf Englisch statt."],
    ["Die Vorlesung findet mit deutschen Unterlagen auf Englisch statt."],
    ["The lectures take place entirely in German."],
    ["The lectures are in German."],
    ["The lectures take place on 1. Dec. in German."],
    [
      "The lectures take place in English and the materials are in English but the labs are in German.",
    ],
    [
      "The lectures are in English and books are in English but tutorials are in German.",
    ],
    ["The books are in English but the lab is in German."],
    ["Die Vorlesung findet am 2. Dez. auf Englisch statt."],
    ["Die Vorlesung findet am 2.12. auf Englisch statt."],
    ["Die Vorlesung findet am 2. Dez. um 10:30 Uhr auf Englisch statt."],
    ...[
      "um 10 Uhr",
      "um 10:30 Uhr",
      "ab März",
      "montags",
      "am Mo.",
      "am 2. Mai",
      "jeden Freitag",
    ].flatMap((time) => [
      [`Die Vorlesung findet ${time} auf Englisch statt.`],
      [`Die Vorlesung findet auf Englisch ${time} statt.`],
    ]),
    ...[
      "only",
      "every week",
      "throughout winter",
      "at 8 p.m.",
      "on Tues.",
      "from September",
      "at 10:30",
    ].flatMap((time) => [
      [`The lectures take place ${time} in German.`],
      [
        `The lectures take place in German ${time}${time.endsWith(".") ? "" : "."}`,
      ],
    ]),
  ])("examines the whole scheduling clause in %s", async (clause) => {
    const english = clause.startsWith("The");
    const input = guide([
      ...(english ? [methodsHeading, englishClaim] : [dedicated, teaching]),
      clause,
    ]);
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    expect(
      result.fragments
        .filter((f) => f.field === "languages")
        .map((f) => f.text),
    ).toEqual([english ? englishClaim : "Deutsch", clause]);
  });

  it.each([
    ["The lectures take place in English or", "German."],
    ["The lectures take place in German or", "English."],
    ["Die Vorlesung findet auf Deutsch oder", "Englisch statt."],
    ["Die Vorlesung findet auf Englisch oder", "Deutsch statt."],
  ])("keeps literal evidence for both orders of %s %s", async (first, last) => {
    const english = first.startsWith("The");
    const rows = [
      ...(english ? [methodsHeading, englishClaim] : [dedicated, teaching]),
      first,
    ];
    for (const next of [
      undefined,
      [last],
      [english ? methodsHeading : teaching, last],
    ]) {
      const input = next ? guide(rows, next) : guide([...rows, last]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(
        result.fragments
          .filter((f) => f.field === "languages")
          .map((f) => f.text),
      ).toEqual([
        english ? englishClaim : "Deutsch",
        ...(next ? [first, last] : [[first, last].join("\n")]),
      ]);
      if (next)
        expect(
          (await computeFingerprints(input, normalizer)).normalizerVersion,
        ).toBe(`${normalizer.version}+partial`);
    }
  });

  it.each([
    "The lectures are in English and the materials are in German.",
    "The lectures take place in English with materials in German.",
    "The lectures take place in English using books in German.",
    "The readings for the course are in German.",
    "The lectures and tutorials are using materials in German.",
    "The seminars are in English and the workbooks are in German.",
    "The materials are in German.",
    "The lectures are in English. The books are in German.",
    "The lectures are in English but the materials for the labs are in German.",
    "The lectures are in English, the books are in German.",
    "The lectures take place on 1. Dec. in English.",
    "The lectures take place in English only.",
    "The lectures take place every week in English.",
  ])("keeps an unopposed medium in %s", async (clause) => {
    const input = guide([methodsHeading, englishClaim, clause]);
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.languages).toEqual(["English"]);
    expect(
      result.fragments
        .filter((f) => f.field === "languages")
        .map((f) => f.text),
    ).toEqual(["English"]);
  });

  it.each(["auf Englisch statt.", "auf Englisch"])(
    "keeps both literal ranges when a teaching clause follows resources and ends in %s",
    async (ending) => {
      const rows = [
        "Die Vorlesung findet auf Deutsch und die Unterlagen sind auf Deutsch,",
        `aber die Seminare finden ${ending}`,
      ];
      const result = await extractDocument(
        guide([dedicated, teaching, ...rows]),
        tuDresdenExtractionProfile,
      );
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(
        result.fragments
          .filter((f) => f.field === "languages")
          .map((f) => f.text),
      ).toEqual(["Deutsch", rows.join("\n")]);
    },
  );

  it.each([
    "Die Vorlesung findet auf Deutsch mit Unterlagen auf Englisch statt.",
    "Die Unterlagen sind auf Englisch.",
    "Die Vorlesung ist auf Deutsch und die Bücher sind auf Englisch.",
    "Die Vorlesung ist auf Deutsch und die Materialien sind auf Englisch.",
    "Die Bücher für die Vorlesung sind auf Englisch.",
    "Die Vorlesung findet auf Deutsch statt. Die Unterlagen sind auf Englisch.",
    "Die Vorlesung findet am 2. Dez. um 10:30 Uhr auf Deutsch statt.",
    "Die Vorlesung findet am 2.12. auf Deutsch statt.",
  ])(
    "separates time and resources from the German medium in %s",
    async (clause) => {
      const input = guide([dedicated, teaching, clause]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.languages).toEqual(["Deutsch"]);
      expect(
        result.fragments
          .filter((f) => f.field === "languages")
          .map((f) => f.text),
      ).toEqual(["Deutsch"]);
    },
  );

  it.each(["in English", "in March", "in room 301", "in the lab"])(
    "keeps the language when lectures take place %s",
    async (place) => {
      const input = guide([
        methodsHeading,
        englishClaim,
        `The lectures take place ${place}.`,
      ]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.languages).toEqual(["English"]);
      expect(result.qualityReport.needsReview).toBe(false);
    },
  );

  const protectedContents = [
    "Responsible lecturer",
    "PrivateX",
    "Inhalte",
    "Das Modul behandelt Algorithmen.",
  ];
  const timed = "Die Vorlesung wird um 10:30 Uhr von MarkerX gehalten.";
  const teaching = "Lehr- und Lernformen";
  const dedicated = "Unterrichtssprache: Deutsch.";
  const frequency = "Häufigkeit des Moduls: Im Winter";

  it.each([
    [frequency, timed],
    [teaching, null, teaching, timed],
    [dedicated, null, "Inhalte", timed],
    [
      dedicated,
      null,
      "Inhalte",
      "Die Vorlesung wird am 1. Dez. von MarkerX gehalten.",
    ],
    [
      dedicated,
      null,
      "Inhalte",
      "Die Vorlesung wird ggf. von MarkerX gehalten.",
    ],
    [dedicated, null, "Inhalte", "MarkerX"],
    [teaching, null, teaching, "MarkerX"],
    [frequency, "MarkerX"],
    ["Modulname: Testmodul", "MarkerX"],
    ["Arbeitsaufwand: 80 Stunden", "MarkerX"],
    ["Qualifikationsziele", "MarkerX"],
  ])(
    "rechecks staff continuity through %s and later rows %s",
    async (...tail) => {
      const make = (name: string, subject = "Algorithmen") => {
        const pages: string[][] = [
          [
            "Module number: SYN42",
            "Module name: Fictional Systems",
            "Credits and grades 4 credit points.",
            "Content A synthetic experiment.",
          ],
        ];
        for (const row of [...protectedContents, ...tail]) {
          if (row === null) pages.push([]);
          else
            pages
              .at(-1)
              ?.push(
                row.replace("MarkerX", name).replace("Algorithmen", subject),
              );
        }
        return { ...source, bytes: buildSyntheticPdf({ pages }) };
      };
      const input = make("MarkerX");
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      const text = await normalizer.normalize(input);
      expect(JSON.stringify([result, text])).not.toMatch(/PrivateX|MarkerX/);
      expect(text).toContain("Das Modul behandelt Algorithmen.");
      expect(result.qualityReport.needsReview).toBe(true);
      const before = await computeFingerprints(input, normalizer);
      const renamed = await computeFingerprints(make("MarkerY"), normalizer);
      const changed = await computeFingerprints(
        make("MarkerX", "Datenmodelle"),
        normalizer,
      );
      expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
      expect(renamed.normalizerVersion).toBe(before.normalizerVersion);
      expect(before.normalizedTextSha256).toBe(renamed.normalizedTextSha256);
      expect(before.normalizedTextSha256).not.toBe(
        changed.normalizedTextSha256,
      );
    },
  );

  it.each([
    [timed],
    ["The module is taught at 10:30 by MarkerX."],
    ["The lectures are given on Dec. 1 by MarkerX."],
    ["This course is run by MarkerX."],
    ["MarkerX teaches in German this semester."],
    ["MarkerX unterrichtet auf Deutsch."],
    ["Die Vorlesung wird vorauss. von MarkerX gehalten."],
    ["Die Vorlesung wird am Mi. von MarkerX gehalten."],
    [
      "Die Vorlesung wird um 10:30 Uhr",
      "Unterrichtssprache: Deutsch.",
      "von MarkerX gehalten.",
    ],
    ["MarkerX teaches this module."],
    ["MarkerX teaches both lectures."],
    ["MarkerX hält Vorlesungen."],
    ["MarkerX hält eine Vorlesung."],
    ["Die Vorlesung findet unter Leitung von MarkerX statt."],
    ["Lehrverantwortliche: MarkerX"],
    ["Lehrperson(en): MarkerX"],
    [
      "Die Vorlesung wird um 10:30 Uhr",
      "hidden@example.test",
      "von MarkerX gehalten.",
    ],
    [
      "Die Vorlesung wird am 2. Jan.",
      "hidden@example.test",
      "von MarkerX gehalten.",
    ],
  ])("removes complete attributions including %s", async (...rows) => {
    const make = (name: string) =>
      guide(rows.map((row) => row.replace("MarkerX", name)));
    const input = make("MarkerX");
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(
      JSON.stringify([result, await normalizer.normalize(input)]),
    ).not.toMatch(/MarkerX|hidden@/);
    expect(result.fields.contents).toContain(
      "Das Modul behandelt Algorithmen.",
    );
    expect(
      (await computeFingerprints(input, normalizer)).normalizedTextSha256,
    ).toBe(
      (await computeFingerprints(make("MarkerY"), normalizer))
        .normalizedTextSha256,
    );
  });

  it.each([
    ["MarkerX", "is the lecturer."],
    ["MarkerX", "ist der Dozent."],
    ["Teaching", "staff: MarkerX"],
    ["Academic", "staff: MarkerX"],
    ["The module is taught on Mon.", "by MarkerX."],
  ] as const)(
    "tracks split staff predicates across fields starting with %s",
    async (start, end) => {
      for (const heading of [
        "Teaching and learning methods",
        "Qualification goals",
        "Workload",
      ]) {
        const input = (person: string) =>
          guide(
            ["Content", start.replace("MarkerX", person)],
            [
              heading,
              end.replace("MarkerX", person),
              "Studierende testen Modelle.",
            ],
          );
        const original = input("MarkerX");
        const result = await extractDocument(
          original,
          tuDresdenExtractionProfile,
        );
        const text = await normalizer.normalize(original);
        expect(JSON.stringify([result, text])).not.toContain("MarkerX");
        expect(text).toContain("Studierende testen Modelle.");
        expect(
          (await computeFingerprints(original, normalizer))
            .normalizedTextSha256,
        ).toBe(
          (await computeFingerprints(input("MarkerY"), normalizer))
            .normalizedTextSha256,
        );
      }
    },
  );

  it.each(["Inhalte", "Contents", "Lehr- und Lernformen"])(
    "checks an agent after a new page under %s",
    async (heading) => {
      const input = guide(
        ["Die Vorlesung wird um 10:30 Uhr"],
        [heading, "von MarkerX gehalten.", "Studierende testen Modelle."],
      );
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      const text = await normalizer.normalize(input);
      expect(JSON.stringify([result, text])).not.toContain("MarkerX");
      expect(text).toContain("Studierende testen Modelle.");
      expect(
        result.fragments.some(
          (f) =>
            f.locator.page === 2 && f.text === "Studierende testen Modelle.",
        ),
      ).toBe(true);
    },
  );

  it.each([
    "Die Vorlesung wird um 10:30 Uhr angeboten.",
    "The module is taught in English.",
  ])(
    "retains a complete sentence without an attribution in %s",
    async (line) => {
      const input = guide([line, "Von Datenmodellen zu Algorithmen."]);
      expect(await normalizer.normalize(input)).toContain(
        [line, "Von Datenmodellen zu Algorithmen."].join("\n"),
      );
    },
  );

  const attributedRows = [
    "Die Vorlesung wird am 1. Mai von MarkerX gehalten.",
    "Vorlesung - Dozent MarkerX",
    "Lehrperson: MarkerX",
    "Modul: Dozent MarkerX",
    "The module is taught in English by MarkerX.",
  ];

  it.each([...attributedRows, "MarkerX", "Unlisted role: MarkerX"])(
    "rechecks inherited contents after a staff block for %s",
    async (row) => {
      const input = (marker: string, subject = "Algorithmen") => ({
        ...source,
        bytes: buildSyntheticPdf({
          pages: [
            [
              "Module number: SYN42",
              "Module name: Fictional Systems",
              "Credits and grades 4 credit points.",
              "Content A synthetic experiment.",
              "Responsible lecturer",
              marker,
              "Inhalte",
              `Das Modul behandelt ${subject}.`,
            ],
            [row.replace("MarkerX", marker), "Studierende testen Modelle."],
          ],
        }),
      });
      const original = input("MarkerX");
      const result = await extractDocument(
        original,
        tuDresdenExtractionProfile,
      );
      const text = await normalizer.normalize(original);
      expect(JSON.stringify([result, text])).not.toContain("MarkerX");
      expect(result.fields.contents).toContain(
        "Das Modul behandelt Algorithmen.",
      );
      expect(result.fields.contents).toContain("Studierende testen Modelle.");
      expect(
        result.fragments.some(
          (f) =>
            f.field === "contents" &&
            f.locator.page === 2 &&
            f.text === "Studierende testen Modelle.",
        ),
      ).toBe(true);
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      const before = await computeFingerprints(original, normalizer);
      const renamed = await computeFingerprints(input("MarkerY"), normalizer);
      const changed = await computeFingerprints(
        input("MarkerX", "Datenmodelle"),
        normalizer,
      );
      expect(before.fileSha256).not.toBe(renamed.fileSha256);
      expect(before.normalizedTextSha256).toBe(renamed.normalizedTextSha256);
      expect(before.normalizedTextSha256).not.toBe(
        changed.normalizedTextSha256,
      );
      expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
      expect(renamed.normalizerVersion).toBe(before.normalizerVersion);
    },
  );

  it.each([
    "Qualification objectives\nStudents can test data models.",
    "Leistungspunkte und Noten: 6 Leistungspunkte",
    "Workload 180 hours.",
  ])(
    "does not extend the certification of %s to a later page",
    async (field) => {
      const input = guide(
        ["Responsible lecturer", "MarkerX", ...field.split("\n")],
        ["MarkerY"],
      );
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(
        JSON.stringify([result, await normalizer.normalize(input)]),
      ).not.toMatch(/Marker[XY]/);
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      expect(
        (await computeFingerprints(input, normalizer)).normalizerVersion,
      ).toBe(`${normalizer.version}+partial`);
    },
  );

  it.each([
    ...attributedRows,
    "Vorlesung (Dozent MarkerX)",
    "Die Vorlesung wird z. B. von MarkerX gehalten.",
    "Die Vorlesung wird u.a. von MarkerX gehalten.",
    "Die Vorlesung wird am 1.\nMai von MarkerX gehalten.",
    "The lecture is given each winter by MarkerX.",
    "MarkerX unterrichtet dieses Modul.",
    "MarkerX hält im Winter die Vorlesung.",
    "MarkerX teaches the course.",
    "Modulverantwortlichen: MarkerX",
    "Modulbetreuer: MarkerX",
    "Modulleitung: MarkerX",
    "Tutor: MarkerX",
    "Betreuer: MarkerX",
    "Dozent(innen): MarkerX",
    "Dozent(inn)en: MarkerX",
    "Verantwortlich: MarkerX",
    "Modulverantwortlich: MarkerX",
    "Ansprechperson: MarkerX",
    "Lehrkräfte: MarkerX",
    "Lehrbeauftragte: MarkerX",
    "Lecturer(s): MarkerX",
    "MarkerX gibt die Vorlesung.",
    "Das Modul wird durch MarkerX geleitet.",
    "Lehrende: MarkerX",
    "Dozierende: MarkerX",
    "Die Vorlesung wird im Winter von MarkerX durchgeführt.",
    "Die Vorlesung wird test@example.test von MarkerX gehalten.",
    "Die Vorlesung wird test@example.test von\nMarkerX gehalten.",
    "Studierende testen Modelle. Dozent(innen): MarkerX",
    "Dozent*innen: MarkerX",
    "Dozent*\ninnen: MarkerX",
    "Modulverantwortliche*r: MarkerX",
    "Dozent:innen: MarkerX",
    "Dozent_innen: MarkerX",
    "Ansprechpartner*innen: MarkerX",
    "Die Vorlesung wird auch von MarkerX gehalten.",
    "Die Vorlesung wird im Winter von MarkerX gehalten.",
    "Die Übungen werden unter anderem von MarkerX betreut.",
  ])(
    "removes %s from every projection and keeps a stable hash",
    async (row) => {
      const input = guide(row.split("\n"));
      const changed = guide(row.replace("MarkerX", "MarkerY").split("\n"));
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(
        JSON.stringify([result, await normalizer.normalize(input)]),
      ).not.toContain("MarkerX");
      expect(result.fields.contents).toContain(
        "Das Modul behandelt Algorithmen.",
      );
      const before = await computeFingerprints(input, normalizer);
      const after = await computeFingerprints(changed, normalizer);
      expect(before.fileSha256).not.toBe(after.fileSha256);
      expect(before.normalizedTextSha256).toBe(after.normalizedTextSha256);
      expect(before.normalizerVersion).toBe(after.normalizerVersion);
    },
  );

  it.each([0, 2])(
    "rejects a private row at index %i even before contents",
    async (index) => {
      const input = (marker: string) => {
        const rows = [
          "Modulnummer: SYN42",
          "Modulname: Testmodul",
          "Leistungspunkte: 6 Leistungspunkte",
          "Inhalte",
          "Das Modul behandelt Datenmodelle.",
        ];
        rows.splice(index, 0, `Dozent(innen): ${marker}`);
        return { ...source, bytes: buildSyntheticPdf({ pages: [rows] }) };
      };
      const original = input("MarkerX");
      const result = await extractDocument(
        original,
        tuDresdenExtractionProfile,
      );
      expect(result.fields.title).toBe("Testmodul");
      expect(
        JSON.stringify([result, await normalizer.normalize(original)]),
      ).not.toContain("MarkerX");
      const before = await computeFingerprints(original, normalizer);
      const after = await computeFingerprints(input("MarkerY"), normalizer);
      expect(before.fileSha256).not.toBe(after.fileSha256);
      expect(before.normalizedTextSha256).toBe(after.normalizedTextSha256);
      expect(before.normalizerVersion).toBe(after.normalizerVersion);
    },
  );

  it.each([
    "Lehr- und Lernformen",
    "Häufigkeit des Moduls: Im Winter",
    "Modulname",
    "Inhalte und Qualifikationsziele",
  ])(
    "does not end a private block on the strength of %s alone",
    async (heading) => {
      for (const row of [
        "MarkerX",
        "Unknown role: MarkerX",
        "Dozent(innen): MarkerX",
        "Lehrende: MarkerX",
        "Die Vorlesung wird im Winter von MarkerX durchgeführt.",
      ]) {
        const input = (value: string) =>
          guide(["Responsible lecturer", heading, value]);
        const original = input(row);
        const result = await extractDocument(
          original,
          tuDresdenExtractionProfile,
        );
        expect(
          JSON.stringify([result, await normalizer.normalize(original)]),
        ).not.toContain("MarkerX");
        expect(result.fields.period).toBeNull();
        expect(result.qualityReport.reasons).toContain(
          "ambiguous_name_boundary",
        );
        const before = await computeFingerprints(original, normalizer);
        const after = await computeFingerprints(
          input(row.replace("MarkerX", "MarkerY")),
          normalizer,
        );
        expect(before.fileSha256).not.toBe(after.fileSha256);
        expect(before.normalizedTextSha256).toBe(after.normalizedTextSha256);
        expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
        expect(after.normalizerVersion).toBe(before.normalizerVersion);
      }
    },
  );

  it.each([
    [
      "The teaching language is English.",
      "The teaching language is alias@example.test English.",
    ],
    [
      "The teaching language is English",
      "The teaching language is English\nDozent: MarkerX",
    ],
  ])("marks a broken declaration as partial for %s", async (plain, broken) => {
    const input = (line: string) =>
      guide(["Teaching and learning methods", ...line.split("\n")]);
    const clean = await computeFingerprints(input(plain), normalizer);
    const cut = await computeFingerprints(input(broken), normalizer);
    const result = await extractDocument(
      input(broken),
      tuDresdenExtractionProfile,
    );
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:unlocatable_evidence",
    );
    expect(clean.normalizedTextSha256).toBe(cut.normalizedTextSha256);
    expect(clean.normalizerVersion).toBe(normalizer.version);
    expect(cut.normalizerVersion).toBe(`${normalizer.version}+partial`);
    expect(
      JSON.stringify([result, await normalizer.normalize(input(broken))]),
    ).not.toMatch(/MarkerX|alias@example/);
  });

  it.each([
    ["Verantwortliche", "Englisch ist optional."],
    ["Verantwortliche", "Deutsch entfällt im Wintersemester."],
    ["Dozent", "Englisch ist optional."],
    ["Dozent", "Englisch auf Anfrage."],
  ])(
    "invalidates an apparently closed language when %s hides %s",
    async (role, row) => {
      const base = ["Unterrichtssprache: Deutsch."];
      const clean = await computeFingerprints(guide(base), normalizer);
      const input = guide([...base, `${role}: MarkerX`, row]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      const projection = await normalizer.normalizeForCapture?.(input);
      const cut = await computeFingerprints(input, normalizer);
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:unlocatable_evidence",
      );
      expect(JSON.stringify([result, projection])).not.toContain(row);
      expect(JSON.stringify([result, projection])).not.toContain("MarkerX");
      expect(clean.normalizedTextSha256).toBe(cut.normalizedTextSha256);
      expect(clean.normalizerVersion).toBe(normalizer.version);
      expect(cut.normalizerVersion).toBe(`${normalizer.version}+partial`);
    },
  );

  it.each([0, 1, 2])(
    "preserves language context across %i private-block notices",
    async (copies) => {
      const request = "Englisch auf Anfrage.";
      const input = guide([
        "Unterrichtssprache: Deutsch.",
        "Verantwortlicher: MarkerX",
        ...Array<string>(copies).fill(notice),
        "Lehr- und Lernformen",
        request,
      ]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(
        result.fragments
          .filter((f) => f.field === "languages")
          .map((f) => f.text),
      ).toEqual(["Deutsch", request]);
      const notices = result.fragments.filter((f) => f.text === notice);
      expect(notices).toHaveLength(copies);
      expect(new Set(notices.map((f) => f.locator.startOffset)).size).toBe(
        copies,
      );
      for (const { locator } of notices) {
        expect(
          result.document.sections.filter(
            (s) =>
              s.heading === locator.section &&
              s.page === locator.page &&
              s.text.slice(locator.startOffset, locator.endOffset) === notice,
          ),
        ).toHaveLength(1);
      }
      expect(
        JSON.stringify([result, await normalizer.normalize(input)]),
      ).not.toContain("MarkerX");
    },
  );

  it.each([
    "Englisch ist optional.",
    "Englisch ist ebenfalls möglich.",
    "Englisch ist alternativ möglich.",
    "Auch Englisch ist möglich.",
    "Optional auch Englisch.",
    "Englisch optional.",
    "Deutsch ist ausgeschlossen.",
    "Bei Bedarf auch Englisch.",
    "Englisch als Alternative.",
    "English is excluded.",
    "English is unavailable in summer.",
    "Im Sommer entfällt Deutsch.",
    "In winter, no English.",
    "No English lectures in winter.",
    "During the summer term, no English tutorials.",
    "Englisch ist auch möglich.",
    "Englisch ist eine Alternative.",
    "Deutsch entfällt im Wintersemester.",
    "No English in winter.",
  ])(
    "quotes and withholds a language qualified by %s",
    async (qualification) => {
      const english = qualification.includes("English");
      const claim = english ? "The teaching language is English." : "Deutsch.";
      const result = await extractDocument(
        guide([
          ...(english
            ? ["Teaching and learning methods", claim]
            : ["Unterrichtssprache: Deutsch."]),
          qualification,
        ]),
        tuDresdenExtractionProfile,
      );
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(
        result.fragments
          .filter((f) => f.field === "languages")
          .map((f) => f.text),
      ).toEqual([claim, qualification]);
    },
  );

  it.each([
    "Das Seminar ist optional.",
    "No English materials in winter.",
    "In winter, no English lecture notes.",
    "No English textbooks.",
  ])(
    "keeps the language when a separate condition concerns resources or attendance: %s",
    async (row) => {
      const result = await extractDocument(
        guide(["Unterrichtssprache: Deutsch.", row]),
        tuDresdenExtractionProfile,
      );
      expect(result.fields.languages).toEqual(["Deutsch"]);
      expect(result.qualityReport.needsReview).toBe(false);
    },
  );

  it("keeps both literal parts of a page-split alternative and marks the capture partial", async () => {
    const first = "The teaching language is German or";
    const input = guide(["Teaching and learning methods", first], ["English."]);
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    expect(
      result.fragments
        .filter((f) => f.field === "languages")
        .map((f) => f.text),
    ).toEqual([first, "English."]);
    expect(
      (await computeFingerprints(input, normalizer)).normalizerVersion,
    ).toBe(`${normalizer.version}+partial`);
  });

  it.each([
    "Häufigkeit des Moduls: Im Wintersemester",
    "Module frequency In winter",
    "Semester: Winter",
    "Frequency: Winter",
  ])("withholds a split period after %s", async (row) => {
    const input = guide([row], ["nur bei Bedarf."]);
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.period).toBeNull();
    expect(result.fragments.some((f) => f.field === "period")).toBe(false);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:period:unlocatable_evidence",
    );
    expect(
      (await computeFingerprints(input, normalizer)).normalizerVersion,
    ).toBe(`${normalizer.version}+partial`);
  });

  it.each([
    ["Module frequency", "The module is offered every winter semester."],
    ["Häufigkeit des Moduls:", "Jedes Wintersemester."],
  ])("separates trailing notices from %s", async (label, period) => {
    const input = guide([`${label} ${period}`, notice, notice]);
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.period).toBe(period);
    expect(
      result.fragments.filter((f) => f.field === "period").map((f) => f.text),
    ).toEqual([period]);
    expect(result.fragments.filter((f) => f.text === notice)).toHaveLength(2);
    expect(
      (await computeFingerprints(input, normalizer)).normalizerVersion,
    ).toBe(normalizer.version);
  });

  it("does not truncate a frequency at an internal notice", async () => {
    const input = guide([
      "Module frequency In winter",
      notice,
      "only in odd years.",
    ]);
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.period).toBeNull();
    expect(result.qualityReport.reasons).toContain(
      "doubtful:period:unlocatable_evidence",
    );
    expect(
      (await computeFingerprints(input, normalizer)).normalizerVersion,
    ).toBe(`${normalizer.version}+partial`);
  });

  it("quotes conflicting frequencies in source order across languages", async () => {
    const input = guide(
      ["Module frequency Every summer."],
      ["Häufigkeit des Moduls: Im Winter."],
    );
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.period).toBeNull();
    expect(result.qualityReport.reasons).toContain(
      "doubtful:period:conflicting_values",
    );
    expect(
      result.fragments.filter((f) => f.field === "period").map((f) => f.text),
    ).toEqual(["Every summer.", "Im Winter."]);
  });

  it.each([
    "Häufigkeit des Moduls: Im Sommersemester",
    "Module frequency In summer",
  ])("reports conflicting periods across headings with %s", async (second) => {
    const input = guide(["Häufigkeit des Moduls: Im Wintersemester"], [second]);
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.period).toBeNull();
    expect(result.qualityReport.reasons).toContain(
      "doubtful:period:conflicting_values",
    );
    expect(
      result.fragments.filter((f) => f.field === "period").map((f) => f.text),
    ).toEqual([
      "Im Wintersemester",
      second.replace(/^.*?: |^Module frequency /, ""),
    ]);
  });

  it.each(["Semester", "Frequency"])(
    "keeps a closed %s pair before a separate field",
    async (label) => {
      const input = guide([`${label}: Winter`], ["Arbeitsaufwand: 90 Stunden"]);
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.period).toBe("Winter");
      expect(
        result.fragments.filter((f) => f.field === "period").map((f) => f.text),
      ).toEqual(["Winter"]);
      expect(
        (await computeFingerprints(input, normalizer)).normalizerVersion,
      ).toBe(normalizer.version);
    },
  );

  it.each([
    ["Modulname: Vorher alias@example.test Nachher.", "title"],
    ["Module name: Vorher alias@example.test Nachher.", "title"],
    ["Modulnummer: SYN42 alias@example.test X", "code"],
    [
      "Leistungspunkte und Noten: 6 alias@example.test Leistungspunkte",
      "credits",
    ],
    ["Semester: Vorher alias@example.test Nachher.", "period"],
  ] as const)(
    "never constructs a scalar field through a contact in %s",
    async (row, field) => {
      const input = { ...source, bytes: buildSyntheticPdf({ pages: [[row]] }) };
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields[field]).toBeNull();
      expect(result.fragments.some((f) => f.field === field)).toBe(false);
      expect(result.qualityReport.reasons).toContain(
        `doubtful:${field}:unlocatable_evidence`,
      );
      expect(
        (await computeFingerprints(input, normalizer)).normalizerVersion,
      ).toBe(`${normalizer.version}+partial`);
    },
  );

  it.each([
    "Vorher test@example.test Nachher.",
    "Vorher\ntest@example.test\nNachher.",
  ])("keeps literal spans on either side of %s", async (row) => {
    const input = guide(row.split("\n"));
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    const quotes = result.fragments.filter((f) => f.field === "contents");
    const control = guide(
      row.replace(/test@example\.test[ \n]/, "").split("\n"),
    );
    const clean = await computeFingerprints(control, normalizer);
    const interrupted = await computeFingerprints(input, normalizer);
    expect(clean.normalizedTextSha256).toBe(interrupted.normalizedTextSha256);
    expect(clean.normalizerVersion).toBe(normalizer.version);
    expect(interrupted.normalizerVersion).toBe(`${normalizer.version}+partial`);
    expect(quotes.map((f) => f.text)).toEqual([
      "Das Modul behandelt Algorithmen.\nVorher",
      "Nachher.",
    ]);
    expect(result.fragments.some((f) => /Vorher\s+Nachher/.test(f.text))).toBe(
      false,
    );
    const section = result.document.sections.find(
      (s) => s.heading === "Inhalte",
    );
    for (const { text, locator } of quotes) {
      expect(section?.text.slice(locator.startOffset, locator.endOffset)).toBe(
        text,
      );
      expect(`Das Modul behandelt Algorithmen.\n${row}`).toContain(text);
    }
  });

  it("keeps only an intact binding notice in a German staff section", async () => {
    const input = guide([
      "Verantwortlicher: MarkerX",
      notice,
      "MarkerY",
      `${notice} MarkerZ`,
    ]);
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    const normalized = await normalizer.normalize(input);
    expect(result.fragments.filter((f) => f.text === notice)).toHaveLength(1);
    expect(normalized).toContain(notice);
    expect(JSON.stringify([result, normalized])).not.toMatch(/Marker[XYZ]/);
  });
});

describe("FU-08 · interrupted sections", () => {
  it.each([
    ["every", "Responsible lecturer", "winter semester."],
    ["only if", "RESPONSIBLE LECTURER:", "enough students register."],
    ["in the", "Responsible lecturer:", "summer."],
  ])(
    "withholds a value cut after %s by a discarded section",
    async (start, label, end) => {
      const result = await readInterruptedGuide([
        `${heading} The module is offered ${start}`,
        label,
        "Hidden Name",
        end,
        "module",
        "Workload 90 hours",
      ]);
      expect(result.fragments.some((f) => f.locator.section === heading)).toBe(
        false,
      );
    },
  );

  it("detects an intervening personal section on the next page", async () => {
    await readInterruptedGuide(
      [`${heading} The module is offered in winter`],
      ["Responsible lecturer", "Hidden Name", "only by arrangement.", "module"],
    );
  });

  it("does not mistake an unrelated discarded section for a cut", async () => {
    const input = {
      ...source,
      bytes: buildSyntheticPdf({
        pages: [
          [
            "Responsible lecturer",
            "Hidden Name",
            `${heading} ${sentence}`,
            "module",
            "Workload 90 hours",
            "Responsible lecturer",
            "Hidden Name",
          ],
        ],
      }),
    };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.period).toBe(sentence);
    expect(
      (await computeFingerprints(input, normalizer)).normalizerVersion,
    ).toBe(normalizer.version);
    expect(JSON.stringify(result)).not.toContain("Hidden");
  });

  it("keeps repeated notices at distinct offsets and never joins them over a contact", async () => {
    const result = await readInterruptedGuide([
      `${heading} ${sentence}`,
      "module",
      notice,
      "hidden@example.test",
      notice,
    ]);
    const offsets = [
      `${sentence}\nmodule\n`.length,
      `${sentence}\nmodule\n${notice}\n`.length,
    ];
    expect(
      result.fragments.filter((f) => f.locator.section === heading),
    ).toMatchObject(
      offsets.map((startOffset) => ({
        field: "section",
        text: notice,
        locator: { startOffset, endOffset: startOffset + notice.length },
      })),
    );
  });

  it("keeps a contiguous notice beside an email without a label tail", async () => {
    const result = await readInterruptedGuide([
      `${heading} ${sentence}`,
      `hidden@example.test ${notice}`,
    ]);
    const startOffset = sentence.length + 1;
    expect(
      result.fragments.filter((f) => f.locator.section === heading),
    ).toMatchObject([
      {
        field: "section",
        text: notice,
        locator: { startOffset, endOffset: startOffset + notice.length },
      },
    ]);
  });

  it.each([
    ["The module is offered every", "module winter semester."],
    ["The module is offered", "module every", "winter semester."],
    ["The module is offered", "only in winter."],
  ])(
    "keeps a separate notice after a wrapped value starting with %s",
    async (...rows) => {
      const result = await readInterruptedGuide([
        `${heading} ${rows[0]}`,
        ...rows.slice(1),
        "hidden@example.test",
        notice,
      ]);
      const startOffset = rows.join("\n").length + 1;
      expect(
        result.fragments.filter((f) => f.locator.section === heading),
      ).toMatchObject([
        {
          field: "section",
          text: notice,
          locator: { startOffset, endOffset: startOffset + notice.length },
        },
      ]);
    },
  );

  it("does not reconstruct a notice interrupted by an inline contact", async () => {
    const result = await readInterruptedGuide([
      `${heading} ${sentence}`,
      "module",
      "Only the German hidden@example.test version is legally binding.",
    ]);
    expect(result.fragments.some((f) => f.locator.section === heading)).toBe(
      false,
    );
  });

  it.each([
    ["hidden@example.test", notice],
    [
      "Responsible lecturer: Hidden Name",
      "The German text alone takes precedence.",
    ],
    [
      "hidden@example.test",
      "Only the German version of this description\nis legally binding.",
    ],
  ])(
    "preserves a separate literal notice after %s",
    async (contact, legend) => {
      const result = await readInterruptedGuide([
        `${heading} ${sentence}`,
        "module",
        contact,
        ...legend.split("\n"),
      ]);
      const section = result.document.sections.find(
        (s) => s.heading === heading,
      );
      const startOffset = `${sentence}\nmodule\n`.length;
      const endOffset = startOffset + legend.length;
      expect(section?.text.slice(startOffset, endOffset)).toBe(legend);
      expect(
        result.fragments.filter((f) => f.locator.section === heading),
      ).toMatchObject([
        {
          field: "section",
          text: legend,
          locator: {
            page: 1,
            section: heading,
            selector: null,
            startOffset,
            endOffset,
          },
        },
      ]);
    },
  );
});

describe("FU-08 · split frequency heading", () => {
  it("quotes only the complete sentence in the value column and keeps the AR-13 projection", async () => {
    const bytes = buildSyntheticPdf({
      author: "Hidden Author",
      pages: [
        [
          notice,
          "Responsible lecturer: Hidden Name, hidden@example.test",
          { text: heading, x: 48, y: 680 },
          { text: sentence, x: 190, y: 680 },
          { text: "module", x: 48, y: 664 },
          { text: "Workload 90 hours", x: 48, y: 640 },
        ],
      ],
    });
    const input = { bytes, ...source };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(JSON.stringify(result)).not.toMatch(/Hidden|example[.]test/);
    expect(result.fragments.some((f) => f.text === notice)).toBe(true);
    expect(normalizer.version).toBe("tu-dresden-pdf-norm@1.2.38");
    expect(await normalizer.normalize(input)).toBe(
      [notice, heading, sentence, "module", "Workload", "90 hours"].join("\n"),
    );
    expect(result.fields.period).toBe(sentence);
    const periods = result.fragments.filter((f) => f.field === "period");
    expect(periods).toMatchObject([
      {
        text: sentence,
        locator: {
          page: 1,
          section: heading,
          selector: null,
          startOffset: 0,
          endOffset: sentence.length,
        },
      },
    ]);
    for (const { locator, text } of periods) {
      const section = result.document.sections.find(
        (s) => s.heading === locator.section && s.page === locator.page,
      );
      expect(section?.text.slice(locator.startOffset, locator.endOffset)).toBe(
        text,
      );
    }
    expect(result.extractorVersion).toBe("rules@1.0.0+tu-dresden-pdf@1.2.38");
  });

  it.each([
    [heading, sentence],
    [heading, "The module is offered every semester if enough students enrol."],
    [
      heading,
      "The module is offered every semester\nif enough students enrol.",
    ],
    [heading, `${sentence}\nOnly if enough students enrol.`],
    [heading, `${sentence}\nmodule only available on request.`],
    [heading, "The module is offered as a separate\nmodule"],
    [heading, "The module is offered as an optional lab incl.\nmodule"],
    [heading, "The module is offered every semester\nif requested.\nmodule"],
    [heading, `${sentence}\nmodule\nOnly in odd years.`],
    [heading, "The module is offered every semester. See annex.\nmodule"],
    [heading, "The module is offered every semester. module"],
    ["Module frequency", `${sentence}\nmodule`],
  ])("preserves %s with value %s", async (label, value) => {
    const bytes = buildSyntheticPdf({
      pages: [`${label} ${value}`.split("\n")],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.period).toBe(value);
    expect(result.fragments.find((f) => f.field === "period")?.text).toBe(
      value,
    );
  });

  it("keeps a condition in the same sentence as the semester", async () => {
    const conditional =
      "The module is offered only on request every winter semester.";
    const bytes = buildSyntheticPdf({
      pages: [[`${heading} ${conditional}`, "module"]],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.period).toBe(conditional);
    expect(result.fragments.find((f) => f.field === "period")?.text).toBe(
      conditional,
    );
  });

  it("preserves document order when both styles of frequency heading agree", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [`${heading} ${sentence}`, "module", `Module frequency ${sentence}`],
      ],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.period).toBe(sentence);
    expect(
      result.fragments.find((f) => f.field === "period")?.locator.section,
    ).toBe(heading);
  });

  it("requires review when both styles of frequency heading disagree", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [`${heading} ${sentence}`, "module", "Module frequency Another value."],
      ],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.period).toBeNull();
    expect(result.qualityReport.reasons).toContain(
      "doubtful:period:conflicting_values",
    );
    expect(
      result.fragments.filter((f) => f.field === "period").map((f) => f.text),
    ).toEqual([sentence, "Another value."]);
  });

  it("does not quote a period without a condition on the next page", async () => {
    const condition = "Only when staffing permits.";
    const input = {
      ...source,
      bytes: buildSyntheticPdf({
        pages: [
          [`${heading} ${sentence}`, "module"],
          [condition, "Workload 90 hours"],
        ],
      }),
    };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.period).toBeNull();
    expect(result.fragments.some((f) => f.field === "period")).toBe(false);
    expect(result.fragments).toContainEqual(
      expect.objectContaining({
        field: "section",
        text: condition,
        locator: expect.objectContaining({ page: 2 }),
      }),
    );
    expect(result.qualityReport.reasons).toContain(
      "doubtful:period:unlocatable_evidence",
    );
    expect(
      (await computeFingerprints(input, normalizer)).normalizerVersion,
    ).toBe(`${normalizer.version}+partial`);
  });

  it.each([
    [interrupted],
    ["The module is offered every", "hidden@example.test", "semester."],
    [
      "The module is offered every",
      "Responsible lecturer: Hidden Name",
      "semester.",
    ],
    ["The module is offered every", "Phone: +49 123 456 7890", "semester."],
  ])("does not cite across a removed contact in %s", async (...lines) => {
    const bytes = buildSyntheticPdf({
      pages: [[`${heading} ${lines[0]}`, ...lines.slice(1), "module"]],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(JSON.stringify(result)).not.toMatch(/hidden|7890/i);
    expect(result.fields.period).toBeNull();
    expect(result.fragments).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:period:unlocatable_evidence",
    );
  });

  it.each([true, false])(
    "distinguishes repeated headings by section id (first interrupted: %s)",
    async (first) => {
      const lines = first ? [interrupted, sentence] : [sentence, interrupted];
      const bytes = buildSyntheticPdf({
        pages: [lines.flatMap((line) => [`${heading} ${line}`, "module"])],
      });
      const result = await extractDocument(
        { bytes },
        tuDresdenExtractionProfile,
      );
      expect(result.fields.period).toBeNull();
      expect(result.qualityReport.reasons).toContain(
        "doubtful:period:unlocatable_evidence",
      );
      expect(result.fragments).toMatchObject([
        { field: "section", text: `${sentence}\nmodule` },
      ]);
    },
  );

  it("preserves historical sanitized text and marks only the interrupted reading as partial", async () => {
    const previous = createSafeProfileNormalizer(tuDresdenExtractionProfile, {
      version: "tu-dresden-pdf-norm@1.2.0",
    });
    const read = async (value: string) => {
      const input = {
        ...source,
        bytes: buildSyntheticPdf({
          pages: [
            [
              notice,
              "Module number: SYN42",
              "Module name: Fictional Systems",
              "Responsible lecturer: Hidden Name",
              "Content A synthetic experiment.",
            ],
            [
              "Credits and grades 4 credit points.",
              `${heading} ${value}`,
              "module",
            ],
          ],
        }),
      };
      const old = await computeFingerprints(input, previous);
      const current = await computeFingerprints(input, normalizer);
      expect(current.normalizedTextSha256).toBe(old.normalizedTextSha256);
      expect(current.normalizedTextSha256).not.toBe(current.fileSha256);
      expect(await normalizer.normalize(input)).toBe(
        await previous.normalize(input),
      );
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(JSON.stringify(result)).not.toMatch(/hidden/i);
      return { result, current };
    };
    const clean = await read(sentence);
    const partial = await read(interrupted);
    expect(clean.current.fileSha256).not.toBe(partial.current.fileSha256);
    expect(clean.current.normalizedTextSha256).toBe(
      partial.current.normalizedTextSha256,
    );
    expect(clean.current.normalizerVersion).toBe(normalizer.version);
    expect(partial.current.normalizerVersion).toBe(
      `${normalizer.version}+partial`,
    );
    expect(clean.result.qualityReport.needsReview).toBe(false);
    expect(partial.result.qualityReport.reasons).toEqual([
      "doubtful:period:unlocatable_evidence",
    ]);
  });
});

describe("FU-08 · unit-bound credits vs exam duration", () => {
  async function readCreditsGuide(
    creditPages: (string | { text: string; x: number; y: number })[][],
  ) {
    const [firstPage = [], ...restPages] = creditPages;
    const basePage: (string | { text: string; x: number; y: number })[] = [
      "Module number: SYN-409",
      "Module name: Synthetic Formal Verification",
      "Content: Deterministic extraction checks.",
      ...firstPage,
    ];
    const bytes = buildSyntheticPdf({
      author: "Hidden Dresden Author",
      pages: [basePage, ...restPages],
    });
    const result = await extractDocument(
      { bytes, ...source },
      tuDresdenExtractionProfile,
    );
    expect(JSON.stringify(result)).not.toMatch(/Hidden Dresden/i);
    return result;
  }

  function expectLiteralCreditCitation(
    result: Awaited<ReturnType<typeof extractDocument>>,
    expected: {
      value: string;
      system: string;
      raw: string;
      section: string | null;
      page: number;
    },
  ) {
    expect(result.fields.credits).toEqual({
      value: expected.value,
      system: expected.system,
      raw: expected.raw,
    });
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.qualityReport.reasons).toEqual([]);
    const creditFragments = result.fragments.filter(
      (fragment) => fragment.field === "credits",
    );
    expect(creditFragments).toHaveLength(1);
    const citation = creditFragments[0];
    expect(citation).toMatchObject({
      field: "credits",
      text: expected.raw,
      locator: {
        page: expected.page,
        section: expected.section,
        selector: null,
      },
    });
    const section = result.document.sections.find(
      (s) =>
        s.heading === citation?.locator.section &&
        s.page === citation?.locator.page,
    );
    expect(
      section?.text.slice(
        citation?.locator.startOffset,
        citation?.locator.endOffset,
      ),
    ).toBe(expected.raw);
  }

  it.each([
    [
      "90 min before 6 CP on same line",
      ["Credits and grades", "Written exam (90 min). 6 CP can be earned."],
      { value: "6", system: "CP", raw: "6 CP", section: "Credits and grades" },
    ],
    [
      "90 min on line 1 and 6 CP on line 2",
      ["Credits and grades", "Written exam (90 min).", "6 CP can be earned."],
      { value: "6", system: "CP", raw: "6 CP", section: "Credits and grades" },
    ],
    [
      "6 CP before 90 min on same line",
      ["Credits and grades", "6 CP. Written exam (90 min)."],
      { value: "6", system: "CP", raw: "6 CP", section: "Credits and grades" },
    ],
    [
      "6 CP on line 1 and 90 min on line 2",
      ["Credits and grades", "6 CP", "Written exam (90 min)."],
      { value: "6", system: "CP", raw: "6 CP", section: "Credits and grades" },
    ],
    [
      "inline two-column heading with digit first (90 min before 6 CP)",
      ["Credits and grades 90 min written exam, 6 CP."],
      { value: "6", system: "CP", raw: "6 CP", section: "Credits and grades" },
    ],
    [
      "inline two-column heading with prose before 6 CP on next line",
      [
        "Credits and grades Written exam (90 min).",
        "6 CP can be earned through the module.",
      ],
      { value: "6", system: "CP", raw: "6 CP", section: "Credits and grades" },
    ],
    [
      "colon heading with 90 min before 6 CP",
      ["Credits and grades: Written exam (90 min). 6 CP"],
      { value: "6", system: "CP", raw: "6 CP", section: "Credits and grades" },
    ],
    [
      "multiple non-credit numbers before and after 6 credit points",
      [
        "Credit points and grades",
        "Written exam (90 min), oral re-exam (30 min), passing grade 4.0, weight 100%.",
        "6 credit points can be earned. Workload 180 hours.",
      ],
      {
        value: "6",
        system: "CP",
        raw: "6 credit points",
        section: "Credit points and grades",
      },
    ],
    [
      "split Credit points and / grades heading with 90 min before 6 credit points",
      [
        "Credit points and Written exam (90 min).",
        "grades 6 credit points can be earned through the module.",
      ],
      {
        value: "6",
        system: "CP",
        raw: "6 credit points",
        section: "Credit points and",
      },
    ],
    [
      "exact decimals and ECTS unit after 90 min",
      ["Credits and grades", "Written exam (90 min). 7,5 ECTS."],
      {
        value: "7.5",
        system: "ECTS",
        raw: "7,5 ECTS",
        section: "Credits and grades",
      },
    ],
    [
      "exact decimal 4,35 credit points after 90 min",
      ["Credits and grades", "Written exam (90 min). 4,35 credit points."],
      {
        value: "4.35",
        system: "CP",
        raw: "4,35 credit points",
        section: "Credits and grades",
      },
    ],
    [
      "German LP unit after 90 min",
      ["Credits and grades", "Klausur (90 min). 5 LP."],
      { value: "5", system: "CP", raw: "5 LP", section: "Credits and grades" },
    ],
    [
      "German Leistungspunkte unit after 90 min",
      ["Credits and grades", "Klausur (90 Minuten). 6 Leistungspunkte."],
      {
        value: "6",
        system: "CP",
        raw: "6 Leistungspunkte",
        section: "Credits and grades",
      },
    ],
    [
      "German singular Leistungspunkt unit after 90 min",
      ["Credits and grades", "Klausur (90 Minuten). 1 Leistungspunkt."],
      {
        value: "1",
        system: "CP",
        raw: "1 Leistungspunkt",
        section: "Credits and grades",
      },
    ],
    [
      "en-dash punctuation separator before 6 CP",
      ["Credits and grades", "Written exam (90 min) – 6 CP."],
      { value: "6", system: "CP", raw: "6 CP", section: "Credits and grades" },
    ],
    [
      "bare exam duration on line 1 cannot attach to next-line ECTS credits label with explicit unit",
      ["Credits and grades", "Exam duration: 90", "ECTS credits: 6 ECTS"],
      {
        value: "6",
        system: "ECTS",
        raw: "6 ECTS",
        section: "Credits and grades",
      },
    ],
    [
      "line break between figure and CP unit",
      ["Credits and grades", "Written exam (90 min).", "6", "CP"],
      {
        value: "6",
        system: "CP",
        raw: "6\nCP",
        section: "Credits and grades",
      },
    ],
    [
      "line break inside credit points unit",
      [
        "Credits and grades",
        "Written exam (90 min).",
        "6 credit",
        "points can be earned.",
      ],
      {
        value: "6",
        system: "CP",
        raw: "6 credit\npoints",
        section: "Credits and grades",
      },
    ],
    [
      "line break between figure and lowercase credit points",
      ["Credits and grades", "Written exam (90 min).", "6", "credit points"],
      {
        value: "6",
        system: "CP",
        raw: "6\ncredit points",
        section: "Credits and grades",
      },
    ],
    [
      "dedicated Credit points label with 90 min before 6 CP",
      ["Credit points: Written exam (90 min). 6 CP"],
      { value: "6", system: "CP", raw: "6 CP", section: "Content" },
    ],
    [
      "dedicated Credit points label with bare number",
      ["Credit points: 6"],
      { value: "6", system: "CP", raw: "6", section: "Content" },
    ],
    [
      "dedicated ECTS label with bare number",
      ["ECTS: 6"],
      { value: "6", system: "ECTS", raw: "6", section: "Content" },
    ],
    [
      "Credits and grades with exam duration and nested Credit points label",
      ["Credits and grades", "Written exam (90 min).", "Credit points: 6 CP"],
      { value: "6", system: "CP", raw: "6 CP", section: "Credits and grades" },
    ],
    [
      "nested ECTS label with generic credits unit inside Credits and grades",
      ["Credits and grades", "ECTS: 6 credits"],
      {
        value: "6",
        system: "ECTS",
        raw: "6 credits",
        section: "Credits and grades",
      },
    ],
    [
      "nested ECTS label with generic credits unit after exam duration inside Credits and grades",
      ["Credits and grades", "Written exam (90 min).", "ECTS: 6 credits"],
      {
        value: "6",
        system: "ECTS",
        raw: "6 credits",
        section: "Credits and grades",
      },
    ],
    [
      "6 ECTS followed by new sentence starting with Credit points on next line",
      [
        "Credits and grades",
        "Written exam (90 min). 6 ECTS",
        "Credit points are awarded upon passing.",
      ],
      {
        value: "6",
        system: "ECTS",
        raw: "6 ECTS",
        section: "Credits and grades",
      },
    ],
    [
      "bare exam duration on line 1 cannot attach to next-line Credit points label",
      ["Credits and grades", "Exam duration: 90", "Credit points: 6 CP"],
      { value: "6", system: "CP", raw: "6 CP", section: "Credits and grades" },
    ],
  ])("extracts unit-bound credits for %s", async (_label, lines, expected) => {
    const result = await readCreditsGuide([lines]);
    expectLiteralCreditCitation(result, { ...expected, page: 1 });
  });

  it("extracts 6 CP from a positioned two-column Credits and grades layout", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          { text: "Module number: SYN-409", x: 48, y: 740 },
          { text: "Module name: Synthetic Two-Column", x: 48, y: 724 },
          { text: "Content: Synthetic topics.", x: 48, y: 708 },
          { text: "Credits and grades", x: 48, y: 680 },
          { text: "Written exam (90 min).", x: 190, y: 680 },
          { text: "6 CP can be earned.", x: 190, y: 664 },
        ],
      ],
    });
    const result = await extractDocument(
      { bytes, ...source },
      tuDresdenExtractionProfile,
    );
    expectLiteralCreditCitation(result, {
      value: "6",
      system: "CP",
      raw: "6 CP",
      section: "Credits and grades",
      page: 1,
    });
  });

  it("locates 6 CP on page 2 when Credits and grades continues across a page break", async () => {
    const result = await readCreditsGuide([
      ["Credits and grades", "Written exam (90 min)."],
      ["6 CP can be earned through the module."],
    ]);
    expectLiteralCreditCitation(result, {
      value: "6",
      system: "CP",
      raw: "6 CP",
      section: "Credits and grades",
      page: 2,
    });
  });

  it.each([
    [
      "only 90 min exam duration without credit unit",
      ["Credits and grades", "Written exam (90 min)."],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "exam durations, workload and grades without credit unit",
      [
        "Credits and grades",
        "Written exam (90 minutes) and oral exam (30 min).",
        "Passing grade 4.0, weighting 50%, workload 180 hours.",
      ],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "bare number without credit unit in Credits and grades",
      ["Credits and grades", "Written exam (90 min).", "6"],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "bare number on line 1 followed by capitalized Credit points sentence",
      [
        "Credits and grades",
        "Exam duration: 90",
        "Credit points are earned by examination.",
      ],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "bare exam duration on line 1 followed by ECTS credits label",
      ["Credits and grades", "Exam duration: 90", "ECTS credits: 6"],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "bare exam duration on line 1 followed by ECTS credit points label",
      ["Credits and grades", "Exam duration: 90", "ECTS credit points: 6"],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "bare exam duration on line 1 followed by ECTS points label",
      ["Credits and grades", "Exam duration: 90", "ECTS points: 6"],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "bare exam duration on line 1 followed by split ECTS / credits label",
      ["Credits and grades", "Exam duration: 90", "ECTS", "credits: 6"],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "bare exam duration on line 1 followed by ECTS prose sentence",
      [
        "Credits and grades",
        "Exam duration: 90",
        "ECTS are awarded upon passing.",
      ],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "German bare exam duration on line 1 followed by Leistungspunkte prose sentence",
      [
        "Credits and grades",
        "Klausurdauer: 90",
        "Leistungspunkte werden vergeben.",
      ],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "tight credit range with en-dash U+2013 after 90 min",
      ["Credits and grades", "Written exam (90 min). 3\u20136 CP."],
      "doubtful:credits:credit_range",
    ],
    [
      "credit range with unit on first bound and en-dash",
      ["Credits and grades", "Written exam (90 min). 3 CP \u2013 6."],
      "doubtful:credits:credit_range",
    ],
    [
      "credit range with ellipsis after 90 min",
      ["Credits and grades", "Written exam (90 min). 3\u20266 CP."],
      "doubtful:credits:credit_range",
    ],
    [
      "negative credits with en-dash after 90 min",
      ["Credits and grades", "Written exam (90 min). \u20136 CP."],
      "doubtful:credits:non_positive_credits",
    ],
    [
      "negative credits with em-dash after 90 min",
      ["Credits and grades", "Written exam (90 min). \u20146 CP."],
      "doubtful:credits:non_positive_credits",
    ],
    [
      "dedicated Credit points label with tight en-dash range",
      ["Credit points: 3\u20136"],
      "doubtful:credits:credit_range",
    ],
    [
      "dedicated Credit points label with en-dash negative",
      ["Credit points: \u20136"],
      "doubtful:credits:non_positive_credits",
    ],
    [
      "standalone ECTS label disagrees with the singular German CP unit",
      ["ECTS: 1 Leistungspunkt"],
      "doubtful:credits:conflicting_values",
    ],
    [
      "nested ECTS label disagrees with the singular German CP unit",
      ["Credits and grades", "ECTS: 1 Leistungspunkt"],
      "doubtful:credits:conflicting_values",
    ],
    [
      "dedicated label conflicts with an explicit CP unit",
      ["ECTS: 6 CP"],
      "doubtful:credits:conflicting_values",
    ],
    [
      "contradictory slash units CP / ECTS",
      ["Credits and grades", "Written exam (90 min). 6 CP / ECTS."],
      "doubtful:credits:conflicting_values",
    ],
    [
      "contradictory slash units Leistungspunkt / ECTS",
      ["Credits and grades", "Klausur (90 min). 1 Leistungspunkt / ECTS."],
      "doubtful:credits:conflicting_values",
    ],
    [
      "contradictory parenthetical units CP (ECTS)",
      ["Credits and grades", "Written exam (90 min). 6 CP (ECTS)."],
      "doubtful:credits:conflicting_values",
    ],
    [
      "contradictory adjacent units ECTS Leistungspunkt",
      ["Credits and grades", "Klausur (90 min). 1 ECTS Leistungspunkt."],
      "doubtful:credits:conflicting_values",
    ],
    [
      "dedicated Credit points label with only 90 min",
      ["Credit points: Written exam (90 min)."],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "dedicated ECTS label with only 90 min",
      ["ECTS: 90 min"],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "placeholder in Credits and grades",
      ["Credits and grades", "NA."],
      "doubtful:credits:placeholder",
    ],
    [
      "credit range with hyphen after 90 min",
      ["Credits and grades", "Written exam (90 min). 3-6 CP."],
      "doubtful:credits:credit_range",
    ],
    [
      "credit range with en-dash and credit points",
      ["Credits and grades", "Written exam (90 min). 3 – 6 credit points."],
      "doubtful:credits:credit_range",
    ],
    [
      "credit range with 'to' across a line break",
      ["Credits and grades", "Written exam (90 min).", "3 to", "6 CP"],
      "doubtful:credits:credit_range",
    ],
    [
      "German credit range with 'bis'",
      ["Credits and grades", "Klausur (90 min). 3 bis 6 LP."],
      "doubtful:credits:credit_range",
    ],
    [
      "slash credit alternative",
      ["Credits and grades", "Written exam (90 min). 3/6 CP."],
      "doubtful:credits:credit_range",
    ],
    [
      "zero credits",
      ["Credits and grades", "Written exam (90 min). 0 CP."],
      "doubtful:credits:non_positive_credits",
    ],
    [
      "negative credits",
      ["Credits and grades", "Written exam (90 min). -6 CP."],
      "doubtful:credits:non_positive_credits",
    ],
    [
      "malformed decimal without leading zero",
      ["Credits and grades", "Written exam (90 min). .5 CP."],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "malformed multi-dot number before CP",
      ["Credits and grades", "Written exam (90 min). 1.2.3 CP."],
      "doubtful:credits:unparseable_credits",
    ],
    [
      "conflicting credit amounts on same line",
      ["Credits and grades", "Written exam (90 min). 6 CP or 9 CP."],
      "doubtful:credits:conflicting_values",
    ],
    [
      "conflicting credit amounts on separate lines",
      ["Credits and grades", "6 CP for Bachelor.", "9 CP for Master."],
      "doubtful:credits:conflicting_values",
    ],
    [
      "ambiguous component credit breakdown",
      [
        "Credits and grades",
        "Written exam (90 min). 3 CP for lectures and 3 CP for seminar.",
      ],
      "doubtful:credits:conflicting_values",
    ],
    [
      "both terms have a unit and no whitespace around the plus",
      ["Credits and grades", "3 CP+3 CP"],
      "doubtful:credits:conflicting_values",
    ],
    [
      "both terms have a unit and no whitespace around the range",
      ["Credits and grades", "3 CP~6 CP"],
      "doubtful:credits:credit_range",
    ],
    [
      "compound sum expression 3 + 3 CP",
      ["Credits and grades", "Written exam (90 min). 3 + 3 CP."],
      "doubtful:credits:conflicting_values",
    ],
    [
      "conflicting credit systems CP and ECTS",
      ["Credits and grades", "Written exam (90 min). 6 CP (6 ECTS)."],
      "doubtful:credits:conflicting_values",
    ],
    [
      "conflict between Credits and grades and ECTS label",
      ["ECTS: 9", "Credits and grades", "Written exam (90 min). 6 CP."],
      "doubtful:credits:conflicting_values",
    ],
    [
      "two Credits and grades sections on same page with identical offsets and conflicting figures",
      [
        "Credits and grades",
        "6 CP",
        "Workload",
        "180 hours",
        "Credits and grades",
        "9 CP",
      ],
      "doubtful:credits:conflicting_values",
    ],
    [
      "two Credits and grades sections on same page with identical offsets and repeated figures",
      [
        "Credits and grades",
        "6 CP",
        "Workload",
        "180 hours",
        "Credits and grades",
        "6 CP",
      ],
      "doubtful:credits:conflicting_values",
    ],
    [
      "two inline Credits and grades sections on same page with identical offsets",
      [
        "Credits and grades 6 CP",
        "Workload 180 hours",
        "Credits and grades 9 CP",
      ],
      "doubtful:credits:conflicting_values",
    ],
    [
      "Credits and grades with conflicting nested ECTS label and CP figure",
      ["Credits and grades", "ECTS: 6 credits", "6 CP can be earned."],
      "doubtful:credits:conflicting_values",
    ],
    [
      "two Credits and grades sections with nested ECTS labels at identical offsets",
      [
        "Credits and grades",
        "ECTS: 6 credits",
        "Workload",
        "180 hours",
        "Credits and grades",
        "ECTS: 9 credits",
      ],
      "doubtful:credits:conflicting_values",
    ],
  ])(
    "withholds credits and asks for review on %s",
    async (_label, lines, expectedReason) => {
      const result = await readCreditsGuide([lines]);
      expect(result.fields.credits).toBeNull();
      expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.missingFields).toContain("credits");
      expect(result.qualityReport.reasons).toContain("missing:credits");
      expect(result.qualityReport.reasons).toContain(expectedReason);
    },
  );

  it("withholds credits and asks for review when conflicting credit figures span two pages", async () => {
    const result = await readCreditsGuide([
      ["Credits and grades", "Written exam (90 min). 6 CP."],
      ["9 CP for Master track."],
    ]);
    expect(result.fields.credits).toBeNull();
    expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:credits:conflicting_values",
    );
  });

  it("does not emit credits when a split number and unit cross a page break", async () => {
    const result = await readCreditsGuide([
      ["Credits and grades", "Written exam (90 min).", "6"],
      ["CP can be earned."],
    ]);
    expect(result.fields.credits).toBeNull();
    expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.reasons).toContain("missing:credits");
  });
});

describe("FU-08 · binding German module descriptions", () => {
  it.each([
    "Verantwortlicher Dozent",
    "Verantwortliche Dozentin",
    "Verantwortliche(r) Dozent(in)",
    "Verantwortliche/r Dozent/in",
    "Verantwortliche/-r Dozent/-in",
    "Verantwortliche / -r Dozent / -in",
    "Modulverantwortliche(r)",
    "Modulverantwortliche/r",
    "Modulverantwortliche/-r",
    "Ansprechpartner",
    "Ansprechpartner(in)",
    "Ansprechpartner/in",
    "Ansprechpartner/-in",
    "Ansprechpartnerinnen",
  ])(
    "removes the entire %s block and quotes all seven fields",
    async (staffLabel) => {
      const title = "Softwaretechnik: Synthetisches Modul";
      const syllabus = "Studierende entwerfen und testen Datenmodelle.";
      const period = "Das Modul wird jedes Wintersemester angeboten.";
      const input = {
        ...source,
        bytes: buildSyntheticPdf({
          author: "Ficticio German Author",
          pages: [
            [
              "Modulnummer: INF-25-Ba-SYN-DE",
              "Modulname",
              title,
              `${staffLabel}: Prof. Dr. Ficticio Muster`,
              "Ficticio Beispiel",
              "ficticio@example.test",
              "Inhalte und Qualifikationsziele",
              syllabus,
              "Lehr- und Lernformen: Übungen",
              "Unterrichtssprache: Deutsch",
              "Voraussetzungen für die Teilnahme: Mathematik",
              "Verwendbarkeit: Wahlpflichtbereich",
              "Voraussetzungen für die Vergabe von Leistungspunkten: Klausur",
              "Leistungspunkte und Noten",
              "Klausurdauer: 90 Minuten. Das Modul ergibt 6 Leistungspunkte.",
              "Häufigkeit des Moduls",
              period,
              "Arbeitsaufwand: 180 Stunden",
              "Dauer des Moduls: Ein Semester",
            ],
          ],
        }),
      };

      const result = await extractDocument(input, tuDresdenExtractionProfile);
      const normalizedText = await normalizer.normalize(input);
      expect(normalizedText).toContain(syllabus);
      expect(JSON.stringify([result, normalizedText])).not.toMatch(
        /Ficticio|example[.]test/i,
      );
      expect(JSON.stringify([result, normalizedText])).not.toContain(
        staffLabel,
      );
      expect(result.fields).toEqual({
        code: "INF-25-Ba-SYN-DE",
        title,
        credits: { value: "6", raw: "6 Leistungspunkte", system: "CP" },
        period,
        languages: ["Deutsch"],
        contents: syllabus,
        learningOutcomes: syllabus,
      });
      expect(result.qualityReport.needsReview).toBe(false);
      for (const fragment of result.fragments.filter(
        (f) => f.field !== "section",
      )) {
        const { page, section, startOffset, endOffset } = fragment.locator;
        const body = result.document.sections.find(
          (s) => s.page === page && s.heading === section,
        );
        expect(body?.text.slice(startOffset, endOffset)).toBe(fragment.text);
      }
    },
  );

  it.each([
    ["Dozent: Ficticio Muster"],
    ["Dozentin Ficticio Muster"],
    ["Dozent/in", "Ficticio Muster"],
    ["Dozent(in):", "Ficticio Muster"],
    ["Dozenten: Ficticio Muster"],
    ["Dozentinnen:", "Ficticio Muster"],
  ])(
    "removes the inline staff field %s from the syllabus",
    async (...staff) => {
      const before = "Studierende entwerfen Datenmodelle.";
      const after = "Studierende testen die Modelle.";
      const input = {
        ...source,
        bytes: buildSyntheticPdf({
          pages: [["Inhalte", before, ...staff, after]],
        }),
      };

      const result = await extractDocument(input, tuDresdenExtractionProfile);
      const normalizedText = await normalizer.normalize(input);
      expect(JSON.stringify([result, normalizedText])).not.toMatch(
        /Dozent|Ficticio Muster/i,
      );
      expect(normalizedText).toContain(`${before}\n${after}`);
      expect(result.fields.contents).toContain(before);
      expect(result.fields.contents).toContain(after);
    },
  );

  it("keeps a German academic compound starting with a plural role", async () => {
    const topic = "Dozentenwechsel und Lernprozesse.";
    const input = {
      ...source,
      bytes: buildSyntheticPdf({ pages: [["Inhalte", topic]] }),
    };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.contents).toBe(topic);
    expect(await normalizer.normalize(input)).toContain(topic);
  });

  it.each([
    ["6 LP", "CP"],
    ["6 ECTS", "ECTS"],
    ["6 CP", "CP"],
    ["180 Stunden", null],
  ])(
    "requires a credit unit in the German credit section: %s",
    async (value, system) => {
      const bytes = buildSyntheticPdf({
        pages: [
          ["Leistungspunkte und Noten", value, "Arbeitsaufwand: 90 Stunden"],
        ],
      });
      const { fields } = await extractDocument(
        { bytes },
        tuDresdenExtractionProfile,
      );
      expect(fields.credits).toEqual(
        system ? { value: "6", system, raw: value } : null,
      );
    },
  );
});

async function checkPdfEvidence(
  pages: string[][],
  field: "contents" | "languages" | "learningOutcomes",
  expected: { page: number; text: string }[],
) {
  const input = {
    ...source,
    bytes: buildSyntheticPdf({ pages, author: "Ficticio Metadata" }),
  };
  const profile = tuDresdenExtractionProfile;
  const original = await parsePdfDocument(input.bytes, profile);
  const result = await extractDocument(input, profile);
  const projection = await normalizer.normalizeForCapture?.(input);
  const fingerprint = await computeFingerprints(input, normalizer);
  const text = result.document.pages.flatMap((p) => p.lines).join("\n");
  expect(projection?.text).toBe(text);
  const normalized = await normalizer.normalize(input);
  expect(normalized).toBe(text);
  expect(fingerprint.normalizedTextSha256).toBe(sha256Hex(text));
  const pairs = result.document.sections.flatMap((s) => s.pairs);
  for (const surface of [
    result.fields,
    result.fragments,
    pairs,
    result.document,
    normalized,
    projection,
  ]) {
    expect
      .soft(JSON.stringify(surface))
      .not.toMatch(
        /Ficticio|Fabulado|Vertretung|Dozent|Lecturer|example\.test/i,
      );
  }

  const quotes = result.fragments.filter((f) => f.field === field);
  for (const { locator, text } of quotes) {
    const { page, section, startOffset, endOffset } = locator;
    const matches = (s: (typeof original.sections)[number]) =>
      s.page === page && s.heading === section;
    // Clean offsets alone cannot detect a join across a redacted row.
    expect
      .soft(
        original.sections.some((s) => matches(s) && s.text.includes(text)),
        text,
      )
      .toBe(true);
    expect(
      result.document.sections.some(
        (s) => matches(s) && s.text.slice(startOffset, endOffset) === text,
      ),
    ).toBe(true);
  }
  // Require coverage, allowing any split into literal, page-local quotes.
  for (const part of expected) {
    expect
      .soft(
        result.document.sections.some((s) => {
          const start = s.text.indexOf(part.text);
          if (s.page !== part.page || start < 0) return false;
          return part.text
            .split("")
            .every(
              (char, index) =>
                !char.trim() ||
                quotes.some(
                  ({ locator }) =>
                    locator.page === part.page &&
                    locator.section === s.heading &&
                    locator.startOffset <= start + index &&
                    start + index < locator.endOffset,
                ),
            );
        }),
        part.text,
      )
      .toBe(true);
  }
  return { result, projection, fingerprint };
}

describe("FU-08 · boundaries of staff fields in academic text", () => {
  const topic = "Studierende testen Modelle.";
  const outcome = "Datenmodelle prüfen.";
  const base = [
    "Modulnummer: SYN42",
    "Modulname: Synthetisches Modul",
    "Leistungspunkte und Noten: 6 Leistungspunkte",
    "Inhalte",
  ];
  const next = [
    `Qualifikationsziele: ${outcome}`,
    "Arbeitsaufwand: 90 Stunden",
  ];

  it.each(["Responsible lecturer", "Responsible lecturer:"])(
    "recognizes a private %s section after completed contents",
    async (label) => {
      const contents = "Students design and test models.";
      for (const names of [
        [["Dr. Ficticio Uno"]],
        [["Ficticio Uno", "Ficticio Dos"]],
        [[], ["Ficticio Uno", "Ficticio Dos"]],
      ]) {
        const [first = [], ...tail] = names;
        const { result, projection, fingerprint } = await checkPdfEvidence(
          [["Contents", contents, label, ...first], ...tail],
          "contents",
          [{ page: 1, text: contents }],
        );
        expect(result.fields.contents).toBe(contents);
        expect(result.qualityReport.reasons).not.toContain(
          "ambiguous_name_boundary",
        );
        expect(projection?.partial).toBe(false);
        expect(fingerprint.normalizerVersion).toBe(normalizer.version);
      }
    },
  );

  it.each(["Students consult the", "Students consult e.g."])(
    "keeps a bare role inside interrupted contents after %s under review",
    async (lead) => {
      const work = "Students study models.";
      const bare = await checkPdfEvidence(
        [["Contents", lead, "Responsible lecturer", "Ficticio Uno"]],
        "contents",
        [{ page: 1, text: lead }],
      );
      expect(bare.result.qualityReport.reasons).toContain(
        "ambiguous_name_boundary",
      );
      expect(bare.projection?.partial).toBe(true);
      const { result, projection } = await checkPdfEvidence(
        [
          ["Contents", lead, "Responsible lecturer", "Ficticio Uno"],
          ["Contents", "Ficticio Dos", work, "Ficticio Tres", ...next],
        ],
        "contents",
        [
          { page: 1, text: lead },
          { page: 2, text: work },
        ],
      );
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      expect(projection?.partial).toBe(true);
    },
  );

  it("keeps a private directory guarded under reprinted contents", async () => {
    const work = "Students study models.";
    const { result, projection } = await checkPdfEvidence(
      [
        ["Contents", topic, "Responsible lecturer", "Ficticio Uno"],
        ["Contents", "Ficticio Dos", work, "Ficticio Tres", ...next],
      ],
      "contents",
      [
        { page: 1, text: topic },
        { page: 2, text: work },
      ],
    );
    expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    expect(projection?.partial).toBe(true);
  });

  it.each([
    {
      id: "Pparens",
      first: ["Dozent/in", "Ficticio Uno"],
      second: ["Ficticio Dos (Vertretung)"],
    },
    {
      id: "RoleSplitSlash between pages",
      first: ["Dozent/"],
      second: ["Inhalte", "–in: Ficticio Uno", "Ficticio Dos (Vertretung)"],
    },
    ...[
      ["Dozent/", "–in"],
      ["Dozent ⁄‑", "in"],
      ["Ansprechpartner／", "in"],
      ["Verantwortliche /", "–r Dozent/in"],
    ].map(([head, tail]) => ({
      id: `RoleSplitSlash ${head}`,
      first: [
        `Studierende prüfen Ergebnisse. ${head}`,
        `${tail}: Ficticio Uno`,
      ],
      prefix: "Studierende prüfen Ergebnisse.",
      second: ["Inhalte", "Ficticio Dos (Vertretung)"],
    })),
    ...[
      "Dozent/–in",
      "Dozent / — in",
      "Verantwortliche/–r Dozent/–in",
      "Ansprechpartner/—in",
    ].map((label) => ({
      id: `RoleEnDash ${label}`,
      first: [`Studierende prüfen Ergebnisse. ${label}: Ficticio Uno`],
      prefix: "Studierende prüfen Ergebnisse.",
      second: ["Inhalte", "Ficticio Dos (Vertretung)"],
    })),
    ...[
      "Dozent/-in",
      "Dozent / -in",
      "Ansprechpartner/-in",
      "Verantwortliche/-r Dozent/-in",
      "Modulverantwortliche/-r",
    ].map((label) => ({
      id: label,
      first: [`Studierende prüfen Ergebnisse. ${label}: Ficticio Uno`],
      prefix: "Studierende prüfen Ergebnisse.",
      second: ["Ficticio Dos (Vertretung)"],
    })),
    {
      id: "Prole",
      first: ["Studierende prüfen Ergebnisse. Dozent/in", "Ficticio Uno"],
      prefix: "Studierende prüfen Ergebnisse.",
    },
    {
      id: "Preprinted",
      first: ["Dozent/in", "Ficticio Uno"],
      second: ["Inhalte", "Ficticio Dos"],
    },
    {
      id: "annotated name before a bare suffix",
      first: ["Ficticio Uno (Vertretung). Dozent/in", "Ficticio Dos"],
    },
    {
      id: "unpunctuated staff field with an inline value",
      first: ["Studierende prüfen Ergebnisse. Dozent/in Ficticio Uno"],
      prefix: "Studierende prüfen Ergebnisse.",
      second: ["Inhalte: Ficticio Dos (Vertretung)"],
    },
    {
      id: "pending value under a reprinted heading",
      first: ["Thema: Datenmodelle. Lecturer"],
      prefix: "Thema: Datenmodelle.",
      second: ["Inhalte:", "Ficticio Uno", "Team: Ficticio Dos (Vertretung)."],
    },
    {
      id: "punctuated staff list after a mixed pair",
      first: ["Thema: Datenmodelle. Dozent: Ficticio Uno", "Ficticio Dos."],
      prefix: "Thema: Datenmodelle.",
      second: ["Ficticio Tres / Ficticio Vier", "Ficticio Fünf [Team]"],
    },
  ])(
    "removes staff up to the next academic section in $id",
    async ({ first, second, prefix }) => {
      const start = [...base, topic, ...first];
      const pages = second
        ? [start, [...second, ...next]]
        : [[...start, ...next]];
      const contents = prefix ? `${topic}\n${prefix}` : topic;
      const { result, projection, fingerprint } = await checkPdfEvidence(
        pages,
        "contents",
        [{ page: 1, text: contents }],
      );
      expect(result.fields.contents).toBe(contents);
      expect(result.fields.learningOutcomes).toBe(outcome);
      expect(
        result.document.sections
          .filter((s) => s.heading?.startsWith("Inhalte"))
          .flatMap((s) => s.pairs),
      ).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      expect(projection?.partial).toBe(true);
      expect(fingerprint.normalizerVersion).toBe(
        `${normalizer.version}+partial`,
      );
      const renamed = await computeFingerprints(
        {
          ...source,
          bytes: buildSyntheticPdf({
            author: "Ficticio Metadata",
            pages: pages.map((rows) =>
              rows.map((row) => row.replaceAll("Ficticio", "Fabulado")),
            ),
          }),
        },
        normalizer,
      );
      expect(renamed.fileSha256).not.toBe(fingerprint.fileSha256);
      expect(renamed.normalizedTextSha256).toBe(
        fingerprint.normalizedTextSha256,
      );
      expect(renamed.normalizerVersion).toBe(fingerprint.normalizerVersion);
    },
  );

  it.each([
    [[`${topic} Dozent: Prof. Ficticio Uno`], []],
    [[`${topic} Dozentin:`, "Prof. Ficticio Uno", "Ficticio Dos"], []],
    [[topic, "Dozent/in", "Prof. Ficticio Uno", "Prof. Ficticio Dos"], []],
    [
      [
        topic,
        "Dozent/in",
        "Ficticio Uno",
        "Ficticio Dos, ficticio@example.test",
      ],
      [],
    ],
    [[topic, "Dozent/in", "Prof. Ficticio Uno", "- Prof. Ficticio Dos"], []],
    [[topic, "Dozent/in", "Ficticio Uno", "Ficticio Dos;"], []],
    [[topic, "Prof. Ficticio Uno. Dozent: Ficticio Dos"], []],
    [[topic, "Dozentin: Ficticio Uno", "Ficticio Dos"], []],
    [
      [topic, "Dozent(in):"],
      ["Prof. Ficticio Uno", "Dr. Ficticio Dos"],
    ],
    [[`${topic} Verantwortliche/r Dozent/in: Ficticio Uno`], ["Ficticio Dos"]],
  ])(
    "keeps the academic sentence and removes staff in %j",
    async (rows, continuation) => {
      const first = [...base, ...rows];
      const pages = continuation.length
        ? [first, [...continuation, ...next]]
        : [[...first, ...next]];
      const input = { ...source, bytes: buildSyntheticPdf({ pages }) };
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      const text = await normalizer.normalize(input);
      expect(JSON.stringify([result, text])).not.toMatch(
        /Dozent|Verantwortliche|Ficticio|Prof\.|Dr\./i,
      );
      expect(result.fields.contents).toBe(topic);
      expect(result.fields.learningOutcomes).toBe(outcome);
      expect(
        result.fragments.filter((f) => f.field === "contents"),
      ).toMatchObject([
        {
          text: topic,
          locator: {
            page: 1,
            section: "Inhalte",
            startOffset: 0,
            endOffset: topic.length,
          },
        },
      ]);
      // The projection repeats the inherited heading on the next page.
      expect(text).toBe(
        [
          "Modulnummer",
          "SYN42",
          "Modulname",
          "Synthetisches Modul",
          "Leistungspunkte und Noten",
          "6 Leistungspunkte",
          "Inhalte",
          topic,
          ...(continuation.length ? ["Inhalte"] : []),
          "Qualifikationsziele",
          outcome,
          "Arbeitsaufwand",
          "90 Stunden",
        ].join("\n"),
      );
      expect(result.pii.totalRemoved).toBeGreaterThan(0);
      const ambiguous = continuation.length > 0 || rows.length > 1;
      expect(await normalizer.normalizeForCapture?.(input)).toEqual({
        text,
        partial: ambiguous,
      });
      if (ambiguous) {
        expect(result.qualityReport.reasons).toContain(
          "ambiguous_name_boundary",
        );
      }
    },
  );

  it("keeps a literal academic sentence inside a staff list without releasing later names", async () => {
    const more = "Studierende prüfen Ergebnisse.";
    const { result, projection } = await checkPdfEvidence(
      [
        [
          ...base,
          topic,
          "Dozent: Ficticio Uno",
          "Ficticio Dos (Vertretung)",
          more,
        ],
        ["Ficticio Tres", "Team: Ficticio Vier", ...next],
      ],
      "contents",
      [
        { page: 1, text: topic },
        { page: 1, text: more },
      ],
    );
    expect(result.fields.contents).toBe(`${topic}\n${more}`);
    expect(result.fields.learningOutcomes).toBe(outcome);
    expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    expect(projection?.partial).toBe(true);
  });

  it("keeps separate literal citations on both sides of a RoleSplitSlash", async () => {
    const more = "Im Praktikum werden Datenmodelle geprüft.";
    const { result } = await checkPdfEvidence(
      [[...base, `${topic} Dozent/`, "–in: Ficticio Uno", more, ...next]],
      "contents",
      [
        { page: 1, text: topic },
        { page: 1, text: more },
      ],
    );
    expect(
      result.fragments.filter((f) => f.field === "contents").map((f) => f.text),
    ).toEqual([topic, more]);
  });

  it("preserves academic topics and practical work without trusting arbitrary nouns or names", async () => {
    const topics = "Entwurfsmuster und Testverfahren.";
    const practical = "Im Praktikum werden Datenmodelle geprüft.";
    const activity = "Studierende lernen durch Übungen.";
    const { result, projection } = await checkPdfEvidence(
      [
        [
          ...base,
          `${topics} Dozent: Ficticio Uno`,
          practical,
          activity,
          "Studierende lernen durch Ficticio.",
          "Studierende lernen durch Übungen mit Ficticio.",
          "Ficticio und Fabulado.",
          "Im Praktikum werden Ficticio Dos geprüft.",
          ...next,
        ],
      ],
      "contents",
      [
        { page: 1, text: topics },
        { page: 1, text: practical },
        { page: 1, text: activity },
      ],
    );
    expect(result.fields.contents).toBe(`${topics}\n${practical}\n${activity}`);
    expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    expect(projection?.partial).toBe(true);
  });

  it("GuardBrief requires a complete topic after a teaching activity", async () => {
    const lesson = "Unterricht über Algorithmen.";
    const { result, projection } = await checkPdfEvidence(
      [
        [
          ...base,
          "Dozent/-in: Ficticio Uno",
          lesson,
          "Unterricht über Ficticio.",
          "Unterricht über Datenmodelle mit Ficticio.",
          "Ficticio Dos (Vertretung)",
          ...next,
        ],
      ],
      "contents",
      [{ page: 1, text: lesson }],
    );
    expect(result.fields.contents).toBe(lesson);
    expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    expect(projection?.partial).toBe(true);
  });

  it("withholds an ambiguous continuation but preserves a subsequent academic sentence", async () => {
    const more = "Studierende validieren die Modelle.";
    const input = {
      ...source,
      bytes: buildSyntheticPdf({
        pages: [
          [
            ...base,
            topic,
            "Dozent/in",
            "Ficticio Uno",
            "Ficticio Dos",
            more,
            ...next,
          ],
        ],
      }),
    };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(
      JSON.stringify([result, await normalizer.normalize(input)]),
    ).not.toMatch(/Ficticio|Dozent/i);
    expect(result.fields.contents).toBe(`${topic}\n${more}`);
    expect(
      result.fragments.filter((f) => f.field === "contents").map((f) => f.text),
    ).toEqual([topic, more]);
    expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
  });

  it("drops the original pair and withholds an uncertain prefix in the next staff row", async () => {
    const prefix = "Thema: Datenmodelle.";
    const input = {
      ...source,
      bytes: buildSyntheticPdf({
        pages: [
          [
            ...base,
            `${prefix} Dozent: Prof. Ficticio Uno`,
            "Ficticio Dos. Ansprechpartner: Dr. Ficticio Tres",
            ...next,
          ],
        ],
      }),
    };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    const projection = await normalizer.normalizeForCapture?.(input);
    expect(JSON.stringify([result, projection])).not.toMatch(
      /Ficticio|Ansprechpartner|Dozent/i,
    );
    expect(
      result.document.sections.find((s) => s.heading === "Inhalte")?.pairs,
    ).toEqual([]);
    expect(result.fields.contents).toBe(prefix);
    expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    expect(projection?.partial).toBe(true);
    expect(projection?.text).toContain(prefix);
  });
});

describe("FU-08 · language field inside a guarded staff block", () => {
  const start = [
    "Only the german version of the module description as part of the study regulations is legally binding.",
    "Module number: INF-25-Ba-ST",
    "Module name: Software Technology",
    "Responsible lecturer: Prof. Hidden TUD, hidden@tu-dresden.test",
  ];
  const end = [
    "Credit points and grades: 6 credit points",
    "Content",
    "Object-oriented design, patterns and modular testing.",
  ];

  it.each([
    ["Lehrsprache: Englisch", false],
    ["Unterrichtssprache: Englisch.", true],
    ["Lehrsprache Englisch", true],
  ] as const)(
    "DedicatedAfterStaff keeps only the field in %s (page break %s)",
    async (field, wrap) => {
      const first = [
        ...start.slice(0, -1),
        "Teaching and learning methods",
        "Responsible lecturer: Prof. Ficticio Uno, ficticio@example.test",
        field,
      ];
      const tail = ["Ficticio Dos (Vertretung)", ...end];
      const pages = wrap ? [first, tail] : [[...first, ...tail]];
      const { result, projection, fingerprint } = await checkPdfEvidence(
        pages,
        "languages",
        [{ page: 1, text: "Englisch" }],
      );
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      expect(projection?.partial).toBe(true);
      expect(fingerprint.normalizerVersion).toBe(
        `${normalizer.version}+partial`,
      );
      const renamed = await computeFingerprints(
        {
          ...source,
          bytes: buildSyntheticPdf({
            author: "Ficticio Metadata",
            pages: pages.map((rows) =>
              rows.map((row) => row.replaceAll("Ficticio", "Fabulado")),
            ),
          }),
        },
        normalizer,
      );
      expect(renamed.fileSha256).not.toBe(fingerprint.fileSha256);
      expect(renamed.normalizedTextSha256).toBe(
        fingerprint.normalizedTextSha256,
      );
    },
  );

  it.each(["Responsible lecturer", "Modulverantwortliche"])(
    "guards a dedicated language value after a private %s section",
    async (role) => {
      const { result, projection } = await checkPdfEvidence(
        [
          [
            role,
            "Ficticio Uno",
            "Lehrsprache: Ficticio Dos",
            "Ficticio Tres (Vertretung)",
            ...end,
          ],
        ],
        "languages",
        [],
      );
      expect(result.fields.languages).toEqual([]);
      expect(projection?.partial).toBe(true);
    },
  );

  const staffSection = [
    ...start.slice(0, -1),
    "Teaching and learning methods",
    "Responsible lecturer:",
    "Ficticio Uno",
  ];
  it.each([
    ["StandaloneReprint", "Teaching and", ""],
    ["StandaloneDedicatedReprint", "Teaching and", "Lehrsprache: Englisch"],
    [
      "StandaloneDedicatedReprint",
      "Forms of teaching",
      "Unterrichtssprache: Englisch.",
    ],
  ])("%s protects staff under %s after %s", async (_, heading, field) => {
    const pages = [
      [...staffSection, ...(field ? [field] : [])],
      [heading, "Ficticio Dos (Vertretung)", ...end],
    ];
    const { result, fingerprint } = await checkPdfEvidence(
      pages,
      "languages",
      field ? [{ page: 1, text: "Englisch" }] : [],
    );
    expect(result.fields.title).toBe("Software Technology");
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    expect(fingerprint.normalizerVersion).toBe(`${normalizer.version}+partial`);
    const renamed = await computeFingerprints(
      {
        ...source,
        bytes: buildSyntheticPdf({
          pages: pages.map((lines) =>
            lines.map((line) => line.replaceAll("Ficticio", "Fabulado")),
          ),
          author: "Ficticio Metadata",
        }),
      },
      normalizer,
    );
    expect(renamed.fileSha256).not.toBe(fingerprint.fileSha256);
    expect(renamed.normalizedTextSha256).toBe(fingerprint.normalizedTextSha256);
  });

  it("retains a genuine new section after the guarded language field", async () => {
    const outcome = "Analyse von Datenstrukturen.";
    const { result } = await checkPdfEvidence(
      [
        [...staffSection, "Lehrsprache: Deutsch / Englisch"],
        ["Qualifikationsziele", outcome, ...end],
      ],
      "languages",
      [{ page: 1, text: "Deutsch / Englisch" }],
    );
    expect(result.fields.learningOutcomes).toBe(outcome);
    expect(result.fields.languages).toEqual(["Deutsch", "Englisch"]);
    expect(result.qualityReport.needsReview).toBe(false);
  });

  it("keeps an independent sentence before a staff attribution on the same row", async () => {
    const work = "Students study models.";
    const { result } = await checkPdfEvidence(
      [
        [
          ...start.slice(0, -1),
          "Qualification objectives",
          `${work} The module is led by Ficticio Dos.`,
          ...end,
        ],
      ],
      "learningOutcomes",
      [{ page: 1, text: work }],
    );
    expect(result.fields.learningOutcomes).toBe(work);
  });

  it("keeps a German passive that does not attribute teaching", async () => {
    const work = "Die Laufzeit wird von der Eingabe bestimmt.";
    const { result } = await checkPdfEvidence(
      [[...start.slice(0, -1), "Qualifikationsziele", work, ...end]],
      "learningOutcomes",
      [{ page: 1, text: work }],
    );
    expect(result.fields.learningOutcomes).toBe(work);
  });

  const methods = "Teaching and learning methods";
  const objectives = "Qualification objectives";
  const priorStaff = ["Responsible lecturer:", "Ficticio Uno"];
  const priorLanguage = [methods, ...priorStaff, "Lehrsprache: Englisch"];
  it.each([
    {
      id: "GuardNewTeachingSection",
      prior: ["Inhalte", "Dozent: Ficticio Uno"],
      heading: "Lehr- und Lernformen",
      attribution: ["Das Modul betreut Ficticio Dos."],
      work: "Studierende prüfen Ergebnisse.",
    },
    {
      id: "GuardEnglishFreshHeading",
      prior: priorStaff,
      heading: methods,
      attribution: ["The module coordinator is Ficticio Dos."],
      work: "The module covers data structures.",
    },
    ...[
      ["GuardNewAcademicField", "The module is taught by Ficticio Dos."],
      ["GuardNewPair", "Module coordinator: Ficticio Dos"],
      ["GuardUnpunctuatedRole", "Module coordinator Ficticio Dos"],
      ["GuardDashRole", "Course instructor – Ficticio Dos"],
      ["GuardWrappedPair", "Module coordinator:", "Ficticio Dos"],
      ["GuardGermanPassive", "Das Modul wird von Ficticio Dos unterrichtet."],
      ["GuardSupervision", "Students are supervised by Ficticio Dos."],
      ["SplitTaughtByFresh", "The module is taught", "by Ficticio Dos."],
      ["SplitTaughtByPair", "The module is taught", "by: Ficticio Dos."],
      ["SplitPassive", "Das Modul", "wird", "von Ficticio Dos betreut."],
      ["SplitWord", "The module is super-", "vised by Ficticio Dos."],
      ["DeliveredByFresh", "The module is delivered by Ficticio Dos."],
      ["DeliveredBySplit", "The module is delivered", "by Ficticio Dos."],
      ["StaffGermanStandard", "Die Vorlesung hält Ficticio Dos."],
      ["StaffGermanSplit", "Die Vorlesung", "hält Ficticio Dos."],
      ["DozentDash", "Dozent–Ficticio Dos"],
      ["DozentEmDash", "Dozentin—Ficticio Dos"],
      ["DozentDashPair", "Team: Dozent–Ficticio Dos"],
      ["DozentCompactPair", "Team:Dozent–Ficticio Dos"],
      ["DozentSplitPair", "Team:Dozent", "–Ficticio Dos"],
      ["CompactDeRoleParen", "Team (Dozent): Ficticio Dos"],
      ["CompactEnRoleParen", "Team (Responsible lecturer): Ficticio Dos"],
      ["CompactRoleParenSplit", "Team (Course instructor)", "–Ficticio Dos"],
      ["CompactDeRoleParenBare", "Team (Dozentin):", "Ficticio Dos"],
      ["SpacedDeRoleParen", "Team (Dozentin) Ficticio Dos"],
      ["SpacedEnRoleParen", "Team (Responsible lecturer) Ficticio Dos"],
      ["WrapEnDash", "The module is super–", "vised by Ficticio Dos."],
      ["WrapEmDash", "The module is deliv—", "ered by Ficticio Dos."],
      [
        "WrapContact",
        "The module is taught",
        "ficticio@example.test",
        "by Ficticio Dos.",
      ],
      [
        "WrapContactDash",
        "The module is super–",
        "ficticio@example.test",
        "vised by Ficticio Dos.",
      ],
      ["GermanSubjectFirst", "Ficticio Dos unterrichtet das Modul."],
      ["GermanSubjectFirstTutorial", "Ficticio Dos leitet das Tutorium."],
      ["GermanObjectFirstTutorial", "Das Tutorium leitet Ficticio Dos."],
      ["GermanPluralTutorial", "Ficticio Dos betreut die Tutorien."],
      ["GermanPractice", "Übungen leitet Ficticio Dos."],
      ["GermanPractical", "Ficticio Dos leitet das Praktikum."],
      ["GermanEvent", "Die Veranstaltung koordiniert Ficticio Dos."],
      ["GermanSubjectSplit", "Ficticio Dos", "leitet die Vorlesung."],
      ["GermanSubjectSplitObject", "Ficticio Dos unterrichtet", "das Modul."],
      ["GermanSubjectSplitArticle", "Ficticio Dos unterrichtet das", "Modul."],
      ["GermanSubjectSplitName", "Ficticio", "Dos betreut das Seminar."],
    ].map(([id, ...attribution]) => ({
      id,
      prior: priorLanguage,
      heading: objectives,
      attribution,
      work: "Students study models.",
    })),
  ])(
    "$id removes explicit staff with and without a prior guard",
    async ({ prior, heading, attribution, work }) => {
      for (const previous of [prior, []]) {
        const pages = [
          [...start.slice(0, -1), ...previous],
          [heading, ...attribution, work, ...end],
        ];
        const outcome = heading === objectives;
        const { result, projection, fingerprint } = await checkPdfEvidence(
          pages,
          outcome ? "learningOutcomes" : "languages",
          outcome ? [{ page: 2, text: work }] : [],
        );
        expect(projection?.text).toContain(work);
        if (outcome) expect(result.fields.learningOutcomes).toBe(work);
        expect(result.qualityReport.reasons).toContain(
          "ambiguous_name_boundary",
        );
        expect(fingerprint.normalizerVersion).toBe(
          `${normalizer.version}+partial`,
        );
        const renamed = await computeFingerprints(
          {
            ...source,
            bytes: buildSyntheticPdf({
              pages: pages.map((rows) =>
                rows.map((row) => row.replaceAll("Ficticio", "Fabulado")),
              ),
              author: "Ficticio Metadata",
            }),
          },
          normalizer,
        );
        expect(renamed.fileSha256).not.toBe(fingerprint.fileSha256);
        expect(renamed.normalizedTextSha256).toBe(
          fingerprint.normalizedTextSha256,
        );
        expect(renamed.normalizerVersion).toBe(fingerprint.normalizerVersion);
      }
    },
  );

  it.each([
    ["The module is taught", "by Ficticio Dos."],
    ["The module is taught", "by", "Ficticio Dos."],
    ["The module is taught", "ficticio@example.test", "by Ficticio Dos."],
    ["The module is deliv—", "ficticio@example.test", "ered by Ficticio Dos."],
    ["Ficticio Dos", "unterrichtet das Modul."],
    ["Die Vorlesung wird", "von Ficticio Dos gehalten."],
  ])(
    "guards a wrapped attribution across reprinted headings in %s",
    async (...rows) => {
      const first = "Students study models.";
      const last = "Students analyse algorithms.";
      const { result, projection } = await checkPdfEvidence(
        [
          [...start.slice(0, -1), objectives, `${first} ${rows[0]}`],
          [objectives, ...rows.slice(1), last, "Team: Ficticio Tres", ...end],
        ],
        "learningOutcomes",
        [
          { page: 1, text: first },
          { page: 2, text: last },
        ],
      );
      expect(
        result.fragments
          .filter((f) => f.field === "learningOutcomes")
          .map((f) => f.text),
      ).toEqual([first, last]);
      expect(projection?.partial).toBe(true);
    },
  );

  it.each([[], ["ficticio@example.test", "Tel: +49 123 456 7890"]])(
    "keeps literal work on either side of a wrapped attribution without joining rows %j",
    async (...contacts) => {
      const first = "Students study models.";
      const last = "Students analyse algorithms.";
      const { result } = await checkPdfEvidence(
        [
          [
            ...start.slice(0, -1),
            objectives,
            first,
            "The module is taught",
            ...contacts,
            "by Ficticio Dos.",
            last,
            ...end,
          ],
        ],
        "learningOutcomes",
        [
          { page: 1, text: first },
          { page: 1, text: last },
        ],
      );
      expect(
        result.fragments
          .filter((f) => f.field === "learningOutcomes")
          .map((f) => f.text),
      ).toEqual([first, last]);
    },
  );

  it.each([
    ["DeliveredByGuard", "The module is delivered by Ficticio Dos."],
    ["SplitDeliveredByGuard", "The module is delivered", "by Ficticio Dos."],
    ["GermanGuard", "Die Vorlesung hält Ficticio Dos."],
    ["DozentGuard", "Dozent–Ficticio Dos"],
  ])(
    "%s preserves independent work within a nested staff block",
    async (_, ...rows) => {
      const work = "Students study models.";
      const { result, projection } = await checkPdfEvidence(
        [[...staffSection, ...rows, work, "Team: Ficticio Tres", ...end]],
        "languages",
        [],
      );
      expect(projection?.text).toContain(work);
      expect(result.fragments.some((f) => f.text === work)).toBe(true);
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
    },
  );

  it.each([
    ["GuardNamedCoordinator", "The module coordinator is Ficticio."],
    ["GuardLecturerNamed", "The module lecturer is Ficticio de prueba."],
    ["GuardGermanCoordinator", "Das Modul betreut Ficticio."],
    ["GuardActivityObject", "Students study Ficticio."],
    ["GuardActivityTail", "The module covers data structures with Ficticio."],
    ["GuardActivityMethod", "Students learn by doing with Ficticio."],
    ["GuardTopic", "Topic: Ficticio."],
  ])(
    "%s excludes the entire attribution and keeps independent work",
    async (_, row) => {
      const german = row.startsWith("Das Modul");
      const work = german
        ? "Das Modul vermittelt Kompetenzen durch Übungen."
        : "The module covers data structures.";
      const pages = [
        [
          ...start.slice(0, -1),
          ...(german
            ? ["Lehr- und Lernformen", "Modulverantwortliche:"]
            : ["Teaching and learning methods", "Responsible lecturer:"]),
          "Ficticio Uno",
          "Lehrsprache: Englisch",
          row,
          work,
          ...end,
        ],
      ];
      const { result, projection, fingerprint } = await checkPdfEvidence(
        pages,
        "languages",
        [{ page: 1, text: "Englisch" }],
      );
      expect(result.fields.title).toBe("Software Technology");
      expect(projection?.text).toContain(work);
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      expect(fingerprint.normalizerVersion).toBe(
        `${normalizer.version}+partial`,
      );
      const renamed = await computeFingerprints(
        {
          ...source,
          bytes: buildSyntheticPdf({
            pages: pages.map((lines) =>
              lines.map((line) => line.replaceAll("Ficticio", "Fabulado")),
            ),
            author: "Ficticio Metadata",
          }),
        },
        normalizer,
      );
      expect(renamed.fileSha256).not.toBe(fingerprint.fileSha256);
      expect(renamed.normalizedTextSha256).toBe(
        fingerprint.normalizedTextSha256,
      );
    },
  );

  it("keeps academic parentheses outside a staff field", async () => {
    const text = "Students analyse algorithms (with tutorials) in groups.";
    const { result, projection } = await checkPdfEvidence(
      [["Contents", text]],
      "contents",
      [{ page: 1, text }],
    );
    expect(result.fields.contents).toBe(text);
    expect(projection?.partial).toBe(false);
  });

  it("GuardLegitBy keeps a complete method without releasing later staff", async () => {
    const method = "Students learn by doing.";
    const { projection } = await checkPdfEvidence(
      [
        [
          ...staffSection,
          "Lehrsprache: Englisch",
          method,
          "Ficticio Dos",
          ...end,
        ],
      ],
      "languages",
      [
        { page: 1, text: "Englisch" },
        { page: 1, text: method },
      ],
    );
    expect(projection?.text).toContain(method);
    expect(projection?.partial).toBe(true);
  });

  it.each([
    "The module is taught by Ficticio Dos.",
    "The module is led by Ficticio Dos.",
    "Das Modul wird von Ficticio Dos unterrichtet.",
    "Students are supervised by Ficticio Dos.",
  ])(
    "StandaloneDedicatedNameMimicsProse removes attribution in %s",
    async (row) => {
      const practice = "Im Praktikum werden Datenmodelle geprüft.";
      const lecture = "The module covers data structures.";
      const { result, projection } = await checkPdfEvidence(
        [
          [
            ...staffSection,
            "Lehrsprache: Englisch",
            row,
            practice,
            lecture,
            ...end,
          ],
        ],
        "languages",
        [{ page: 1, text: "Englisch" }],
      );
      expect(projection?.text).toContain(practice);
      expect(projection?.text).toContain(lecture);
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      expect(projection?.partial).toBe(true);
    },
  );

  it.each([[], ["Lehrsprache: Englisch"]])(
    "keeps the staff boundary under an abbreviated teaching heading after %j",
    async (...field) => {
      const { result, projection } = await checkPdfEvidence(
        [
          [
            "Teaching and learning methods",
            "Responsible lecturer: Ficticio Uno",
            ...field,
          ],
          ["Teaching and", "Ficticio Dos (Vertretung)", ...end],
        ],
        "languages",
        [],
      );
      expect(result.fields.languages).toEqual([]);
      expect(projection?.partial).toBe(true);
    },
  );

  it("keeps the complete integration fixture without a spurious review", async () => {
    const { result, projection } = await checkPdfEvidence(
      [[...start, "Language: GER / ENG", ...end]],
      "languages",
      [{ page: 1, text: "GER / ENG" }],
    );
    expect(JSON.stringify([result, projection])).not.toMatch(
      /Hidden|tu-dresden\.test/i,
    );
    expect(result.fields.languages).toEqual(["GER", "ENG"]);
    expect(result.fields.credits).toEqual({
      value: "6",
      system: "CP",
      raw: "6 credit points",
    });
    expect(result.qualityReport.needsReview).toBe(false);
    expect(projection?.partial).toBe(false);
  });

  it.each([
    ["Language: Ficticio Uno"],
    ["Language of instruction: Ficticio Dos."],
    ["Language: GER / ENG.", "If requested by Ficticio Dos."],
    ["Language: GER / ENG.", "Only if ten participants agree."],
    ["Language: GER / ENG Ficticio Dos"],
    ["Language: GER / ENG", "Ficticio Dos (Vertretung)"],
    ["GER / ENG"],
    ["Language: GER / ENG", "only if requested."],
    ["Language: GER / ENG.", "only if requested."],
    ["Only if requested,", "Language: GER / ENG"],
    ["Language: GER / ENG?"],
  ])(
    "does not release staff or infer an unconditional field in %s",
    async (...rows) => {
      const { result } = await checkPdfEvidence(
        [[...start, ...rows, ...end]],
        "languages",
        [],
      );
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.fields.languages).toEqual([]);
    },
  );
});

describe("FU-08 · qualified teaching language", () => {
  const methods = "Lehr- und Lernformen";
  const declaration = "Die Unterrichtssprache ist Englisch";
  const condition = "wenn genügend Teilnehmende Englisch sprechen.";
  const moduleFields = [
    "Modulnummer: SYN42",
    "Modulname: Synthetisches Modul",
    "Leistungspunkte und Noten: 6 Leistungspunkte",
    "Inhalte: Studierende testen Modelle.",
  ];

  async function checkConditionalLanguage(
    rows: string[][],
    evidence: { page: number; text: string }[],
  ) {
    const pages = rows.map((lines, index) => [
      ...(index === 0 ? moduleFields : []),
      ...lines,
      ...(index === rows.length - 1 ? ["Arbeitsaufwand: 90 Stunden"] : []),
    ]);
    const { result } = await checkPdfEvidence(pages, "languages", evidence);
    expect.soft(result.fields.languages).toEqual([]);
    expect.soft(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    return result;
  }

  it.each([
    ["Lclean", methods, declaration, ""],
    ["Lgap", methods, declaration, "\nDozent: Ficticio Uno"],
    ["Lmail", methods, declaration, " ficticio@example.test"],
    ["Lmail row", methods, declaration, "\nficticio@example.test"],
    ["Lgap dedicated", "Lehrsprache", "Englisch", "\nDozent: Ficticio Uno"],
    ["Lmail dedicated", "Lehrsprache", "Englisch", "\nficticio@example.test"],
  ])(
    "quotes only contiguous original language spans in %s",
    async (_, label, start, gap) => {
      await checkConditionalLanguage(
        [[label, ...`${start},${gap}`.split("\n"), condition]],
        [
          { page: 1, text: start },
          { page: 1, text: condition },
        ],
      );
    },
  );

  const englishMethods = "Teaching and learning methods";
  const englishDeclaration = "The language of instruction is English";
  const englishCondition = "if enough participants speak English.";

  it.each([
    [
      "AllowedOr",
      englishMethods,
      "The teaching language is English or German.",
    ],
    [
      "ModalOr",
      englishMethods,
      "The teaching language may be English or German.",
    ],
    [
      "ModalCan",
      englishMethods,
      "The language of instruction can be German or English.",
    ],
    [
      "ModalLectures",
      "Forms of teaching",
      "The teaching language of the lectures may be German or English.",
    ],
    ["LabelledOr", englishMethods, "Language: GER OR ENG"],
    ["GermanOr", methods, "Die Unterrichtssprache ist Deutsch oder Englisch."],
    [
      "GermanModal",
      methods,
      "Die Lehrsprache kann Deutsch oder Englisch sein.",
    ],
    ["DedicatedOr", "Lehrsprache", "Englisch oder Deutsch."],
    ["DedicatedMixed", "Unterrichtssprache", "GER / ENG oder Deutsch"],
    [
      "ConjunctionWithChoice",
      "Unterrichtssprache",
      "Deutsch und Englisch oder GER",
    ],
  ])(
    "%s quotes a disjunction without choosing either language",
    async (_, label, text) => {
      const result = await checkConditionalLanguage(
        [[label, text]],
        [{ page: 1, text }],
      );
      expect(
        result.fragments.filter((f) => f.field === "languages"),
      ).toMatchObject([
        {
          text,
          locator: {
            page: 1,
            section: label,
            startOffset: 0,
            endOffset: text.length,
          },
        },
      ]);
    },
  );

  it("quotes a disjunction across pages and a removed contact as separate runs", async () => {
    const head = "The teaching language may be English";
    const parts = [
      { page: 1, text: head },
      { page: 2, text: "or" },
      { page: 2, text: "German." },
    ];
    const result = await checkConditionalLanguage(
      [
        [englishMethods, head],
        ["Teaching and", "or ficticio@example.test German."],
      ],
      parts,
    );
    expect(
      result.fragments
        .filter((f) => f.field === "languages")
        .map(({ text, locator }) => ({ text, page: locator.page })),
    ).toEqual(parts);
  });

  it.each([
    [englishMethods, "The teaching language is English.", "Or German."],
    [methods, "Die Lehrsprache ist Englisch.", "Oder Deutsch."],
  ])(
    "keeps a disjunction following punctuation in %s",
    async (label, head, tail) => {
      await checkConditionalLanguage(
        [
          [label, head],
          [label, tail],
        ],
        [
          { page: 1, text: head },
          { page: 2, text: tail },
        ],
      );
    },
  );

  it.each([
    [englishMethods, "English and German", ["English", "German"]],
    [methods, "Deutsch / Englisch", ["Deutsch", "Englisch"]],
    [methods, "Deutsch und Englisch", ["Deutsch", "Englisch"]],
  ] as const)(
    "keeps an unequivocal bilingual list in %s",
    async (label, value, languages) => {
      const { result } = await checkPdfEvidence(
        [
          [
            "Module number: SYN42",
            "Module name: Fictional Systems",
            "Content: A fully synthetic sample.",
            "Credits and grades: 6 credit points",
            label,
            `Language: ${value}`,
          ],
        ],
        "languages",
        [{ page: 1, text: value }],
      );
      expect(result.fields.languages).toEqual(languages);
      expect(result.fields.credits).toMatchObject({ value: "6", system: "CP" });
      expect(result.qualityReport.needsReview).toBe(false);
    },
  );

  it.each([
    [
      "ExplicitGermanBilingual",
      "Deutsch und Englisch",
      ["Deutsch", "Englisch"],
    ],
    [
      "MixedConjunction",
      "Englisch UND Deutsch / Englisch",
      ["Englisch", "Deutsch"],
    ],
  ] as const)(
    "%s projects both values from one literal German field",
    async (_, value, expected) => {
      const { result } = await checkPdfEvidence(
        [
          [
            "Modulnummer: SYN42",
            "Modulname: Synthetisches Modul",
            "Leistungspunkte und Noten: 6 Leistungspunkte",
            "Inhalte: Studierende testen Modelle.",
            `Unterrichtssprache: ${value}`,
          ],
        ],
        "languages",
        [{ page: 1, text: value }],
      );
      expect(result.fields.languages).toEqual(expected);
      expect(result.qualityReport.needsReview).toBe(false);
      expect(
        result.fragments.filter((f) => f.field === "languages"),
      ).toMatchObject([
        {
          text: value,
          locator: {
            page: 1,
            section: "Unterrichtssprache",
            startOffset: 0,
            endOffset: value.length,
          },
        },
      ]);
    },
  );

  it("preserves a self-contained alternative across an omitted staff section", async () => {
    const opening = "The teaching language is English.";
    const tail = "French is used on request.";
    await checkConditionalLanguage(
      [
        [englishMethods, opening, "Responsible lecturer:", "Ficticio Uno"],
        ["Teaching and", tail],
      ],
      [
        { page: 1, text: opening },
        { page: 2, text: tail },
      ],
    );
  });

  it.each([
    [
      "ExampleAfterActivity",
      englishMethods,
      "The lab uses examples, cf. fig.",
      "Teaching and",
      `${englishDeclaration}.`,
    ],
    [
      "ExampleTwoAbbrEN",
      englishMethods,
      "Consider the following example, cf. fig.",
      "Teaching and",
      `${englishDeclaration}.`,
    ],
    [
      "ExampleTwoAbbrDE",
      methods,
      "Beispiel, siehe Abb. Nr.",
      methods,
      `${declaration}.`,
    ],
    [
      "ExampleChain",
      englishMethods,
      "Consider this example, cf.\nfig. no.",
      methods,
      `${englishDeclaration}.`,
    ],
  ])(
    "%s keeps the whole chain of abbreviations with the example",
    async (_, heading, lead, next, statement) => {
      await checkConditionalLanguage(
        [
          [heading, ...lead.split("\n")],
          [next, statement],
        ],
        [
          { page: 1, text: lead },
          { page: 2, text: statement },
        ],
      );
    },
  );

  it.each([
    ["ExampleApprox", "Here is an example, approx."],
    ["ExampleAssignmentCf", "Consider the following illustration cf."],
    ["ExampleWrapped", "Consider the following illustration,\napprox."],
    ["ExampleLong", "Consider this example, abbreviated."],
  ])("%s leaves the lead open across a row or page", async (_, lead) => {
    const statement = "The teaching language is English.";
    const rows = lead.split("\n");
    await checkConditionalLanguage(
      [[englishMethods, ...rows, statement]],
      [{ page: 1, text: `${lead}\n${statement}` }],
    );
    await checkConditionalLanguage(
      [
        [englishMethods, ...rows],
        ["Teaching and", statement],
      ],
      [
        { page: 1, text: lead },
        { page: 2, text: statement },
      ],
    );
  });

  it.each([
    [
      englishMethods,
      "Discuss the example, e.g. the teaching language is English.",
    ],
    [
      englishMethods,
      "Here is an example, approx. the teaching language is English.",
    ],
    [englishMethods, "Consider, i. e.\nthe teaching language is English."],
    [
      englishMethods,
      "Consider the example, viz. the teaching language is English.",
    ],
    [
      englishMethods,
      "Here is an example, cf. the teaching language is English.",
    ],
    [
      englishMethods,
      "Consider this example viz.\nThe teaching language is English.",
    ],
    [
      englishMethods,
      "Consider the example – viz. the teaching language is English.",
    ],
    [
      englishMethods,
      "Consider the example above cf. The teaching language is English.",
    ],
    [
      englishMethods,
      "Consider the example,\nviz. the teaching language is English.",
    ],
    [methods, "Beispiel: vgl.\ndie Unterrichtssprache ist Englisch."],
    [methods, "Beispiel, z. B. die Unterrichtssprache ist Englisch."],
    [methods, "Beispiel, bspw. die Lehrsprache ist Englisch."],
  ])("AbbrExample retains the introduction in %s / %s", async (label, text) => {
    await checkConditionalLanguage(
      [[label, ...text.split("\n")]],
      [{ page: 1, text }],
    );
  });

  it.each([
    [englishMethods, "Teaching and"],
    ["Teaching and", englishMethods],
    ["Forms of teaching", "Teaching and"],
    [englishMethods, methods],
  ])(
    "MixedHeading follows a qualification from %s to %s",
    async (first, next) => {
      const opening = "The teaching language is English.";
      const tail = "If enrollment is low, it switches to German.";
      await checkConditionalLanguage(
        [
          [first, opening],
          [next, tail],
        ],
        [
          { page: 1, text: opening },
          { page: 2, text: tail },
        ],
      );
    },
  );

  it.each([
    ["ConditionalIfNecessary", "The lectures take place in Scots as needed."],
    [
      "ConditionalDifferentActivity",
      "Laboratory sessions take place in Scots on request.",
    ],
    ["ConditionalGermanIm", "Die Vorlesung findet bei Bedarf im Scots statt."],
    [
      "ConditionalWrapped",
      "Laboratory sessions take place in Scots\nas needed.",
    ],
    [
      "ConditionalVenue",
      "The lectures take place in room 4 in Scots as needed.",
    ],
    [
      "ConditionalVenueDE",
      "Die Vorlesung findet bei Bedarf im Raum 4 auf Scots statt.",
    ],
    [
      "ConditionalBuilding",
      "Laboratory sessions take place in building 4 in Scots as needed.",
    ],
    [
      "ConditionalModeDE",
      "Die Vorlesung findet bei Bedarf im Onlineformat auf Scots statt.",
    ],
  ])(
    "%s checks a conditional medium on either side of the declaration",
    async (id, medium) => {
      const german = id.endsWith("DE") || id === "ConditionalGermanIm";
      const opening = german
        ? `${declaration}.`
        : "The teaching language is English.";
      const heading = german ? methods : englishMethods;
      const next = german ? methods : "Teaching and";
      for (const [first, second] of [
        [opening, medium],
        [medium, opening],
      ] as const) {
        await checkConditionalLanguage(
          [
            [heading, ...first.split("\n")],
            [next, ...second.split("\n")],
          ],
          [
            { page: 1, text: first },
            { page: 2, text: second },
          ],
        );
      }
    },
  );

  it.each([true, false])(
    "checks the entire teaching section without citing unrelated work (condition first %s)",
    async (before) => {
      const opening = "The teaching language is English.";
      const alternative = "Laboratory sessions take place in Scots on request.";
      const [first, last] = before
        ? [alternative, opening]
        : [opening, alternative];
      const result = await checkConditionalLanguage(
        [[englishMethods, first, "Students study models.", last]],
        [
          { page: 1, text: first },
          { page: 1, text: last },
        ],
      );
      expect(
        result.fragments
          .filter((f) => f.field === "languages")
          .map((f) => f.text),
      ).toEqual([first, last]);
    },
  );

  it.each([
    [
      "ExplicitSwitch",
      "On request, instruction switches to Scots.",
      englishMethods,
    ],
    ["GermanSwitch", "Bei Bedarf wechselt der Unterricht zu Scots.", methods],
    ["Use", "Scots is used on request.", englishMethods],
    [
      "GermanTutorial",
      "Bei Bedarf findet das Tutorium auf Scots statt.",
      methods,
    ],
  ] as const)(
    "%s checks both orders in the teaching scope and cites only the two statements",
    async (_, alternative, heading) => {
      const german = heading === methods;
      const opening = german
        ? `${declaration}.`
        : "The teaching language is English.";
      const work = german
        ? "Studierende prüfen Ergebnisse."
        : "Students study models.";
      const next = german ? methods : "Teaching and";
      for (const [first, last] of [
        [alternative, opening],
        [opening, alternative],
      ] as const) {
        for (const pages of [
          [[heading, first, work, last, work]],
          [
            [heading, first, work],
            [next, last, work],
          ],
        ]) {
          const parts = [
            { page: 1, text: first },
            { page: pages.length, text: last },
          ];
          const result = await checkConditionalLanguage(pages, parts);
          expect(
            result.fragments
              .filter((f) => f.field === "languages")
              .map(({ text, locator }) => ({ text, page: locator.page })),
          ).toEqual(parts);
        }
      }
    },
  );

  it("checks equivalent teaching headings on the same page", async () => {
    const opening = "The teaching language is English.";
    const alternative = "Scots is used on request.";
    await checkConditionalLanguage(
      [[englishMethods, alternative, "Forms of teaching", opening]],
      [
        { page: 1, text: alternative },
        { page: 1, text: opening },
      ],
    );
  });

  it.each(["Unterrichtssprache", "Lehrsprache"])(
    "checks both sides of a dedicated %s across teaching headings",
    async (label) => {
      const alternative = "Bei Bedarf findet das Tutorium auf Scots statt.";
      const work = "Studierende prüfen Ergebnisse.";
      const field = `${label}: Englisch.`;
      for (const [first, last] of [
        [alternative, field],
        [field, alternative],
      ] as const) {
        for (const rows of [
          [[methods, first, work, last]],
          [[methods, first, work, methods, last]],
          [
            [methods, first, work],
            [methods, last],
          ],
        ]) {
          const parts = [first, last].map((line, index) => ({
            page: index === 0 ? 1 : rows.length,
            text: line === field ? "Englisch" : alternative,
          }));
          const result = await checkConditionalLanguage(rows, parts);
          const quotes = result.fragments.filter(
            (f) => f.field === "languages",
          );
          expect(quotes).toMatchObject(
            parts.map(({ text, page }) => ({
              text:
                text === alternative
                  ? text
                  : expect.stringMatching(/^Englisch\.?$/),
              locator:
                text === alternative ? { page } : { page, section: label },
            })),
          );
          expect(result.fields.credits?.value).toBe("6");
        }
      }
    },
  );

  it("keeps an alternative outside teaching separate from a dedicated field", async () => {
    const alternative = "Bei Bedarf findet das Tutorium auf Scots statt.";
    const { result } = await checkPdfEvidence(
      [
        [
          ...moduleFields,
          "Qualifikationsziele",
          alternative,
          "Unterrichtssprache: Englisch.",
          "Voraussetzungen für die Teilnahme",
          alternative,
        ],
      ],
      "languages",
      [{ page: 1, text: "Englisch" }],
    );
    expect(result.fields.languages).toEqual(["Englisch"]);
    expect(result.qualityReport.needsReview).toBe(false);
  });

  it.each([false, true])(
    "does not join independent dedicated fields (page break %s)",
    async (wrap) => {
      const first = [methods, "Unterrichtssprache: Englisch."];
      const last = "Lehrsprache: Deutsch.";
      const { result } = await checkPdfEvidence(
        wrap ? [first, [last]] : [[...first, last]],
        "languages",
        [
          { page: 1, text: "Englisch" },
          { page: wrap ? 2 : 1, text: "Deutsch" },
        ],
      );
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conflicting_values",
      );
    },
  );

  it.each([
    ["Englisch", "Französisch", "Unterrichtssprache", "."],
    ["Französisch", "Englisch", "Unterrichtssprache", "."],
    ["Englisch", "Französisch", "Lehrsprache", "."],
    ["Französisch", "Englisch", "Lehrsprache", ""],
    ["Portugiesisch", "Französisch", "Lehrsprache", "."],
    ["Französisch", "Französisch", "Unterrichtssprache", "."],
    ["Portugiesisch", "Portugiesisch", "Lehrsprache", ""],
  ])(
    "compares complete fields across pages for %s and %s under %s (ending '%s')",
    async (first, last, label, ending) => {
      const evidence = [
        { page: 1, section: "Unterrichtssprache", text: first },
        { page: 2, section: label, text: last },
      ];
      const { result } = await checkPdfEvidence(
        [
          [...moduleFields, `Unterrichtssprache: ${first}${ending}`],
          [`${label}: ${last}${ending}`, "Arbeitsaufwand: 90 Stunden"],
        ],
        "languages",
        evidence,
      );
      expect(result.fields.languages).toEqual(first === last ? [first] : []);
      expect(result.qualityReport.needsReview).toBe(first !== last);
      expect(result.qualityReport.reasons).toEqual(
        first === last ? [] : ["doubtful:languages:conflicting_values"],
      );
      expect(
        result.fragments.filter((f) => f.field === "languages"),
      ).toMatchObject(
        evidence.map(({ page, section, text }) => ({
          text,
          locator: { page, section, startOffset: 0, endOffset: text.length },
        })),
      );
    },
  );

  it.each([
    [
      "Deutsch und Englisch",
      "Englisch und Deutsch",
      2,
      ["Deutsch", "Englisch"],
    ],
    ["Englisch / Deutsch", "DEUTSCH und englisch", 1, ["Englisch", "Deutsch"]],
    ["GER / ENG", "ger and eng", 2, ["GER", "ENG"]],
    ["Deutsch und Englisch", "Englisch / German", 1, []],
    ["German and English", "ENG / GER", 2, []],
    ["Deutsch und Englisch", "Englisch", 2, []],
  ] as const)(
    "compares complete lists %s and %s on page %i without changing their citations",
    async (first, last, page, expected) => {
      const start = [...moduleFields, `Unterrichtssprache: ${first}.`];
      const end = [`Lehrsprache: ${last}.`, "Arbeitsaufwand: 90 Stunden"];
      const evidence = [
        { page: 1, section: "Unterrichtssprache", text: first },
        { page, section: "Lehrsprache", text: last },
      ];
      const { result } = await checkPdfEvidence(
        page === 1 ? [[...start, ...end]] : [start, end],
        "languages",
        evidence,
      );
      expect(
        result.fragments.filter((f) => f.field === "languages"),
      ).toMatchObject(
        evidence.map(({ page, section, text }) => ({
          text,
          locator: { page, section, startOffset: 0, endOffset: text.length },
        })),
      );
      expect(result.qualityReport.reasons).toEqual(
        expected.length ? [] : ["doubtful:languages:conflicting_values"],
      );
      expect(result.qualityReport.needsReview).toBe(!expected.length);
      expect(result.fields.languages).toEqual(expected);
    },
  );

  it.each([
    "Englisch und Deutsch, wenn genügend Anfragen vorliegen.",
    "Englisch und nicht Deutsch.",
    "Englisch oder Deutsch.",
    "Englisch or Deutsch.",
  ])("withholds a complete list beside the qualified list %s", async (last) => {
    await checkConditionalLanguage(
      [["Unterrichtssprache: Deutsch und Englisch."], [`Lehrsprache: ${last}`]],
      [
        { page: 1, text: "Deutsch und Englisch" },
        { page: 2, text: last },
      ],
    );
  });

  it("withholds a complete list when the reversed list crosses a removed contact", async () => {
    const { result } = await checkPdfEvidence(
      [
        [...moduleFields, "Unterrichtssprache: Deutsch und Englisch."],
        ["Lehrsprache: Englisch und ficticio@example.test Deutsch."],
      ],
      "languages",
      [
        { page: 1, text: "Deutsch und Englisch" },
        { page: 2, text: "Englisch und" },
        { page: 2, text: "Deutsch." },
      ],
    );
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:unlocatable_evidence",
    );
  });

  it("keeps a reprinted field separate from a preceding open list and a following condition", async () => {
    const alternative = "Bei Bedarf findet das Tutorium auf Scots statt.";
    const evidence = [
      { page: 1, section: "Unterrichtssprache", text: "Deutsch und" },
      { page: 2, section: "Lehrsprache", text: "Englisch." },
      { page: 3, section: "Lehrsprache", text: "Französisch" },
      { page: 4, section: methods, text: alternative },
    ];
    const result = await checkConditionalLanguage(
      [
        ["Unterrichtssprache: Deutsch und"],
        ["Lehrsprache: Englisch."],
        ["Lehrsprache: Französisch."],
        [methods, alternative, "Qualifikationsziele", alternative],
      ],
      evidence,
    );
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:unlocatable_evidence",
    );
    expect(
      result.fragments.filter((f) => f.field === "languages"),
    ).toMatchObject(
      evidence.map(({ page, section, text }) => ({
        text,
        locator: { page, section, startOffset: 0, endOffset: text.length },
      })),
    );
  });

  it("withholds an unrecognized reprinted value without dropping its citation", async () => {
    await checkConditionalLanguage(
      [["Unterrichtssprache: Englisch."], ["Lehrsprache: Unbestimmt."]],
      [
        { page: 1, text: "Englisch" },
        { page: 2, text: "Unbestimmt." },
      ],
    );
  });

  it.each([
    ["Englisch.", "Französisch."],
    ["Französisch.", "Englisch."],
    ["Englisch.", "Deutsch / Englisch."],
    ["Englisch.", "und Französisch."],
  ])(
    "keeps a second bare language after %s in the inherited field (%s)",
    async (first, last) => {
      await checkConditionalLanguage(
        [[`Unterrichtssprache: ${first}`], [last]],
        [
          { page: 1, text: first },
          { page: 2, text: last },
        ],
      );
    },
  );

  it("keeps the staff guard through reprinted fields across pages", async () => {
    const read = (name: string) =>
      checkPdfEvidence(
        [
          [...moduleFields, "Unterrichtssprache: Englisch."],
          ["Responsible lecturer", `${name} Dos`, `Lehrsprache: ${name}`],
          ["Unterrichtssprache: Englisch.", `${name} Tres`],
        ],
        "languages",
        [
          { page: 1, text: "Englisch" },
          { page: 3, text: "Englisch." },
        ],
      );
    const first = await read("Ficticio");
    const renamed = await read("Fabulado");
    for (const { result, fingerprint } of [first, renamed]) {
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      expect(fingerprint.normalizerVersion).toBe(
        `${normalizer.version}+partial`,
      );
    }
    expect(first.fingerprint.fileSha256).not.toBe(
      renamed.fingerprint.fileSha256,
    );
    expect(first.fingerprint.normalizedTextSha256).toBe(
      renamed.fingerprint.normalizedTextSha256,
    );
  });

  it("isolates a condition beside a localized value in a reprinted field", async () => {
    const alternative = "Bei Bedarf findet das Tutorium auf Scots statt.";
    const evidence = [
      { page: 1, text: "Englisch" },
      { page: 2, text: "Französisch." },
      { page: 2, text: alternative },
    ];
    const result = await checkConditionalLanguage(
      [
        ["Unterrichtssprache: Englisch."],
        [
          "Lehrsprache: Französisch.",
          "Studierende prüfen Ergebnisse.",
          alternative,
        ],
      ],
      evidence,
    );
    expect(
      result.fragments.filter((f) => f.field === "languages"),
    ).toMatchObject(
      evidence.map(({ page, text }) => ({
        text,
        locator: {
          page,
          section: page === 1 ? "Unterrichtssprache" : "Lehrsprache",
        },
      })),
    );
  });

  it.each(["Deutsch und", "Deutsch /", "Deutsch,"])(
    "keeps an open %s list through an inherited page before the next field",
    async (start) => {
      const { result } = await checkPdfEvidence(
        [
          [...moduleFields, `Unterrichtssprache: ${start}`],
          ["Englisch."],
          ["Lehrsprache: Französisch."],
        ],
        "languages",
        [
          { page: 1, text: start },
          { page: 2, text: "Englisch." },
          { page: 3, text: "Französisch" },
        ],
      );
      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.reasons).toEqual([
        "doubtful:languages:unlocatable_evidence",
      ]);
    },
  );

  it("keeps a switch outside the teaching scope separate", async () => {
    const { result } = await checkPdfEvidence(
      [
        [
          ...moduleFields,
          "Qualification objectives",
          "Scots is used on request.",
          englishMethods,
          `${englishDeclaration}.`,
        ],
      ],
      "languages",
      [{ page: 1, text: "English" }],
    );
    expect(result.fields.languages).toEqual(["English"]);
    expect(result.qualityReport.needsReview).toBe(false);
  });

  it.each([
    "The lectures take place in room 4 on request.",
    "Laboratory sessions take place in building 4 as needed.",
    "Die Vorlesung findet bei Bedarf im Onlineformat statt.",
    "Laboratory sessions are held in room B12 as needed.",
    "The lectures take place on Friday on request.",
    "The lectures take place in May on request.",
    "Die Vorlesung findet bei Bedarf im Raum 4 statt.",
    "Die Vorlesung findet bei Bedarf im Mai statt.",
    "If requested, the lectures take place in room 4.",
    "On request, the lectures take place in May.",
    "If requested, laboratory sessions take place on Friday.",
    "The laboratory sessions take place online as needed.",
  ])(
    "keeps a room, date or independent activity separate from the language in %s",
    async (sentence) => {
      const { result } = await checkPdfEvidence(
        [
          [...moduleFields, englishMethods, `${englishDeclaration}.`],
          ["Teaching and", sentence],
        ],
        "languages",
        [{ page: 1, text: "English" }],
      );
      expect(result.fields.languages).toEqual(["English"]);
      expect(result.qualityReport.needsReview).toBe(false);
    },
  );

  it("does not use a later classroom to dismiss a language condition", async () => {
    const opening = "The teaching language is English.";
    const qualifier = "Only if requested.";
    await checkConditionalLanguage(
      [
        [englishMethods, opening],
        ["Teaching and", qualifier, "The lectures take place in room 4."],
      ],
      [
        { page: 1, text: opening },
        { page: 2, text: qualifier },
      ],
    );
  });

  it("retains a disjunction after a conditional medium preceding the declaration", async () => {
    const medium = "The lectures take place in Scots as needed.";
    const opening = "The teaching language is English.";
    const alternative = "Or German.";
    await checkConditionalLanguage(
      [
        [englishMethods, medium],
        ["Teaching and", opening, alternative],
      ],
      [
        { page: 1, text: medium },
        { page: 2, text: opening },
        { page: 2, text: alternative },
      ],
    );
  });

  it.each([
    ["MediumGivenEN", "The lectures are given in Scots on request."],
    ["MediumTakePlaceEN", "The lectures take place in Scots on request."],
    ["MediumFrontedEN", "In Scots the seminars run on request."],
    ["MediumWrappedEN", "The tutorials run in Scots\non request."],
    [
      "MediumTakePlaceDE",
      "Bei Bedarf finden die Lehrveranstaltungen auf Scots statt.",
    ],
    ["MediumFrontedDE", "Auf Scots laufen die Vorlesungen bei Bedarf."],
    ["SwitchInstructionEN", "Instruction switches to Scots on request."],
    ["SwitchInstructionDE", "Bei Bedarf wird in Scots unterrichtet."],
    [
      "SubstituteOfferEN",
      "Scots is offered as the language of teaching on request.",
    ],
    ["SubstituteHyphenEN", "On-demand classes are taught in Scots."],
    ["SwitchTeachingEN", "Teaching will change from English to Scots."],
    ["SwitchClassesEN", "Classes switch to Scots."],
    ["SwitchLecturesDE", "Die Vorlesung wechselt auf Scots."],
    ["SwitchClassDE", "Der Unterricht findet auf Scots statt."],
    ["SwitchClassEN", "The course switches on request to Scots."],
    ["SubstituteFrontedEN", "In Scots the lectures are taught on request."],
    ["SwitchReorderedDE", "Unterrichtet wird auf Scots."],
    ["SubstituteModuleDE", "Das Modul wird auf Scots gehalten."],
    ["SubstituteMediumEN", "Scots becomes the medium of instruction."],
    ["SubstitutePassiveEN", "It can be replaced by Scots."],
    ["SubstituteUseEN", "Scots is used for lab exercises."],
    [
      "SwitchAfterActivityEN",
      "It switches to online delivery. Classes switch to Scots.",
    ],
    ["SwitchDeliveryEN", "It switches to online delivery in Scots."],
  ])("%s keeps both pages of a teaching alternative", async (id, tail) => {
    const german = id.endsWith("DE");
    const opening = german
      ? `${declaration}.`
      : "The teaching language is English.";
    await checkConditionalLanguage(
      [
        [german ? methods : englishMethods, opening],
        [german ? methods : "Teaching and", ...tail.split("\n")],
      ],
      [
        { page: 1, text: opening },
        { page: 2, text: tail },
      ],
    );
  });

  it.each([
    "French is used on request.",
    "Scots is used on request.",
    "Scots will be used on request.",
    "SCOTS WILL BE USED ON REQUEST.",
    "Scots may also be used.",
    "Scots can be used instead.",
    "Scots will be\nused upon request.",
    "Scots is used instead.",
    "It switches to Scots.",
    "It may change to Scots.",
    "It will be switched to Scots.",
    "Sie wechselt zu Scots.",
    "Sie wird auf Scots umgestellt.",
    "Scots wird auf Anfrage verwendet.",
    "Spanish on request.",
    "Portuguese is also used.",
    "Scottish Gaelic is used instead.",
    "Französisch wird auf Anfrage verwendet.",
    "It switches to Spanish.",
    "If it switches to German, the lab runs online.",
    "If French is used, the lab runs online.",
    "Auf Wunsch wird Französisch verwendet.",
  ])("FrenchContinuation keeps the alternative in %s", async (tail) => {
    const opening = "The teaching language is English.";
    await checkConditionalLanguage(
      [
        [englishMethods, opening],
        [englishMethods, ...tail.split("\n")],
      ],
      [
        { page: 1, text: opening },
        { page: 2, text: tail },
      ],
    );
  });

  it("cites the whole condition through multiple reprinted headings", async () => {
    const opening = `${englishDeclaration}.`;
    const lead = "If demand is high,";
    const tail = "it changes to German.";
    await checkConditionalLanguage(
      [
        [englishMethods, opening],
        [englishMethods, lead],
        [englishMethods, tail],
      ],
      [
        { page: 1, text: opening },
        { page: 2, text: lead },
        { page: 3, text: tail },
      ],
    );
  });

  it("keeps literal runs across equivalent headings, contacts and pages", async () => {
    const opening = "The teaching language is English.";
    const lead = "If enrollment is low,";
    const tail = "it switches to German.";
    await checkConditionalLanguage(
      [
        [englishMethods, opening],
        ["Teaching and", lead, "ficticio@example.test", tail],
      ],
      [
        { page: 1, text: opening },
        { page: 2, text: lead },
        { page: 2, text: tail },
      ],
    );
    await checkConditionalLanguage(
      [["Lehrsprache: Englisch."], ["Unterrichtssprache", condition]],
      [
        { page: 1, text: "Englisch." },
        { page: 2, text: condition },
      ],
    );
  });

  it("keeps an open condition before a dedicated language heading", async () => {
    const lead = "Nur auf Anfrage,";
    await checkConditionalLanguage(
      [[methods, lead], ["Lehrsprache: Englisch"]],
      [
        { page: 1, text: lead },
        { page: 2, text: "Englisch" },
      ],
    );
  });

  it("keeps the original runs of an unfinished list under a reprinted language field", async () => {
    const { result } = await checkPdfEvidence(
      [["Unterrichtssprache: Deutsch und"], ["Unterrichtssprache: Englisch."]],
      "languages",
      [
        { page: 1, text: "Deutsch und" },
        { page: 2, text: "Englisch." },
      ],
    );
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:unlocatable_evidence",
    );
  });

  it("keeps the abbreviated example before a dedicated language heading", async () => {
    const example = "Beispiel, z. B.";
    await checkConditionalLanguage(
      [[methods, example], ["Lehrsprache: Englisch"]],
      [
        { page: 1, text: example },
        { page: 2, text: "Englisch" },
      ],
    );
  });

  it("keeps the example and the dedicated value on their own pages", async () => {
    const example = "Consider this example, CF.";
    await checkConditionalLanguage(
      [[englishMethods, example], ["Lehrsprache: Englisch"]],
      [
        { page: 1, text: example },
        { page: 2, text: "Englisch" },
      ],
    );
  });

  it.each([
    [
      "Content",
      "The assignment asks whether the teaching language is English.",
    ],
    [englishMethods, "Discuss the example: the teaching language is English."],
    [
      englishMethods,
      "The guide does not state whether the teaching language is English.",
    ],
    [englishMethods, "The teaching language is English?"],
    [englishMethods, "The teaching language may be English."],
    [englishMethods, "The teaching language for example is English."],
    [englishMethods, "Is the teaching language English?"],
    [englishMethods, "Language of instruction: English?"],
    [methods, "Die Unterrichtssprache ist Englisch?"],
    ["Lehrsprache", "Englisch?"],
    [englishMethods, "Only if requested, the teaching language is English."],
    [methods, "Nur auf Anfrage, die Unterrichtssprache ist Englisch."],
  ])(
    "quotes the context of a question, mention or condition in %s / %s",
    async (label, text) => {
      await checkConditionalLanguage([[label, text]], [{ page: 1, text }]);
    },
  );

  it.each([
    [englishMethods, "If requested,", `${englishDeclaration}.`],
    [englishMethods, "If requested, e.g.", `${englishDeclaration}.`],
    [
      englishMethods,
      "Only if min. ten students enroll,",
      `${englishDeclaration}.`,
    ],
    [methods, "Nur wenn genügend Anfragen vorliegen,", `${declaration}.`],
  ])(
    "keeps a qualifying row before the declaration in %s / %s",
    async (label, lead, statement) => {
      await checkConditionalLanguage(
        [[label, lead, statement]],
        [
          { page: 1, text: lead },
          { page: 1, text: statement },
        ],
      );
      await checkConditionalLanguage(
        [[label, lead], [statement]],
        [
          { page: 1, text: lead },
          { page: 2, text: statement },
        ],
      );
    },
  );

  it.each([
    [englishMethods, englishDeclaration, englishCondition],
    [englishMethods, `${englishDeclaration}.`, "It may also be German."],
    [englishMethods, `${englishDeclaration}.`, "German is used on request."],
    [methods, declaration, condition],
    ["Lehrsprache", "Englisch", condition],
    [
      englishMethods,
      `${englishDeclaration}.`,
      "If enrollment is low, it switches to German.",
    ],
    [
      methods,
      `${declaration}.`,
      "Wenn sich zu wenige anmelden, wechselt sie zu Deutsch.",
    ],
    [englishMethods, `${englishDeclaration}.`, "Otherwise, German is used."],
  ])(
    "checks an inherited or repeated %s before deciding on %s / %s",
    async (label, start, end) => {
      for (const repeat of [[], [label]]) {
        await checkConditionalLanguage(
          [
            [label, start],
            [...repeat, end],
          ],
          [
            { page: 1, text: start },
            { page: 2, text: end },
          ],
        );
      }
    },
  );

  it.each([
    ["ExampleSeparateSentence", "The examples use a list."],
    ["CompleteAcademicComma", "The lab uses sensors, processors."],
    ["ExampleClosed", "Consider this example, cf. fig. The lab uses sensors."],
  ])(
    "%s closes before the next page's language declaration",
    async (_, sentence) => {
      const { result } = await checkPdfEvidence(
        [
          [englishMethods, sentence],
          ["Teaching and", `${englishDeclaration}.`],
        ],
        "languages",
        [{ page: 2, text: "English" }],
      );
      expect(result.fields.languages).toEqual(["English"]);
    },
  );

  it.each(
    [
      [[englishMethods, englishDeclaration], ["Workload 90 hours"]],
      [[englishMethods, "The lab lasts 30 min.", `${englishDeclaration}.`]],
      [
        [englishMethods, `${englishDeclaration}.`],
        ["It switches to online delivery."],
      ],
      [
        [englishMethods, `${englishDeclaration}.`],
        ["Teaching changes to distance learning when attendance is high."],
      ],
      [[englishMethods, "The examples use a list.", `${englishDeclaration}.`]],
      [
        [englishMethods, `${englishDeclaration}.`],
        ["The laboratory is used for exercises."],
      ],
      [
        [englishMethods, `${englishDeclaration}.`],
        ["The lab will be used if registration closes."],
      ],
      [
        [
          englishMethods,
          "Lectures include examples.",
          `${englishDeclaration}.`,
        ],
      ],
      [
        [englishMethods, `${englishDeclaration}.`],
        ["If English materials are unavailable, the lab runs online."],
      ],
      [
        [englishMethods, `${englishDeclaration}.`],
        ["If French materials are unavailable, the lab runs online."],
      ],
      [
        [englishMethods, `${englishDeclaration}.`],
        ["If enrollment is low, seminars are online."],
      ],
      [
        [englishMethods, `${englishDeclaration}.`],
        ["The lectures take place in the laboratory."],
      ],
      [
        [englishMethods, `${englishDeclaration}.`],
        ["Bei Bedarf finden die Lehrveranstaltungen online statt."],
      ],
      [
        [englishMethods, `${englishDeclaration}.`],
        ["The lab switches to distance learning if enrollment is low."],
      ],
      [
        [englishMethods, `${englishDeclaration}.`],
        ["If enrollment is low, the lab runs online."],
      ],
      [
        [
          englishMethods,
          "If enrollment is low, the lab runs online.",
          `${englishDeclaration}.`,
        ],
      ],
    ].map((pages) => ({ pages })),
  )("respects a genuine boundary in $pages", async ({ pages }) => {
    const { result } = await checkPdfEvidence(pages, "languages", [
      { page: 1, text: "English" },
    ]);
    expect(result.fields.languages).toEqual(["English"]);
    expect(result.qualityReport.doubtfulFields).not.toContainEqual(
      expect.objectContaining({ field: "languages" }),
    );
  });

  it.each(["ficticio@example.test", "Tel: +49 123 456 7890"])(
    "keeps both literal sides of an inline contact (%s)",
    async (contact) => {
      await checkConditionalLanguage(
        [[methods, `${declaration}, ${contact} ${condition}`]],
        [
          { page: 1, text: declaration },
          { page: 1, text: condition },
        ],
      );
    },
  );

  it("checks all inherited pages even when the middle page has only a contact", async () => {
    await checkConditionalLanguage(
      [["Lehrsprache", "Englisch"], ["ficticio@example.test"], [condition]],
      [
        { page: 1, text: "Englisch" },
        { page: 3, text: condition },
      ],
    );
  });

  it("reads a qualifier and its abbreviated condition over three pages", async () => {
    const tail = "Teilnehmende aus dem Ausland anwesend sind.";
    await checkConditionalLanguage(
      [[methods, declaration], ["wenn bspw."], [tail]],
      [
        { page: 1, text: declaration },
        { page: 2, text: "wenn bspw." },
        { page: 3, text: tail },
      ],
    );
  });

  it("does not affirm a value assembled across a redaction", async () => {
    const start = "Die Unterrichtssprache ist";
    const { result } = await checkPdfEvidence(
      [[methods, `${start} ficticio@example.test Englisch.`]],
      "languages",
      [
        { page: 1, text: start },
        { page: 1, text: "Englisch." },
      ],
    );
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:unlocatable_evidence",
    );
  });

  it("does not close a declaration at a missing staff section", async () => {
    const { result } = await checkPdfEvidence(
      [
        [methods, declaration],
        ["Responsible lecturer", "Ficticio Uno", condition],
      ],
      "languages",
      [{ page: 1, text: declaration }],
    );
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:unlocatable_evidence",
    );
  });

  it.each([
    "If requested, the teaching language is English.",
    "If min. ten students request it, the teaching language is English.",
  ])("keeps the leading condition in %s", async (text) => {
    await checkConditionalLanguage(
      [[englishMethods, text]],
      [{ page: 1, text }],
    );
  });

  it("withholds conflicting declarations even on an inherited page", async () => {
    const { result } = await checkPdfEvidence(
      [[methods, `${declaration}.`], ["Die Lehrsprache ist Deutsch."]],
      "languages",
      [
        { page: 1, text: "Englisch" },
        { page: 2, text: "Deutsch" },
      ],
    );
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:conflicting_values",
    );
  });

  it("checks a subordinate continuation even after punctuation", async () => {
    await checkConditionalLanguage(
      [[methods, `${declaration}.`], [condition]],
      [
        { page: 1, text: `${declaration}.` },
        { page: 2, text: condition },
      ],
    );
  });

  it("keeps a completed declaration independent of a later academic condition", async () => {
    const { result } = await checkPdfEvidence(
      [
        [englishMethods, `${englishDeclaration}.`],
        ["Labs run if enrollment permits."],
      ],
      "languages",
      [{ page: 1, text: "English" }],
    );
    expect(result.fields.languages).toEqual(["English"]);
    expect(result.qualityReport.doubtfulFields).not.toContainEqual(
      expect.objectContaining({ field: "languages" }),
    );
  });

  it.each([
    [methods, declaration, condition],
    [methods, `${declaration},`, condition],
    [englishMethods, englishDeclaration, englishCondition],
    [englishMethods, `${englishDeclaration},`, englishCondition],
  ])(
    "withholds Lcross and cites the continuation of %s / %s",
    async (label, start, end) => {
      await checkConditionalLanguage(
        [[label, start], [end]],
        [
          { page: 1, text: start },
          { page: 2, text: end },
        ],
      );
    },
  );

  it.each([
    [
      methods,
      `${declaration}, wenn bspw. internationale Teilnehmende anwesend sind.`,
    ],
    [englishMethods, `${englishDeclaration} if min. ten students request it.`],
  ])(
    "cites the entire Lshort condition after an abbreviation in %s",
    async (label, text) => {
      await checkConditionalLanguage([[label, text]], [{ page: 1, text }]);
    },
  );

  it("withholds a conditional value under a dedicated German language label", async () => {
    const declaration = "Englisch, je nach Teilnehmern.";
    const bytes = buildSyntheticPdf({
      pages: [[`Lehrsprache: ${declaration}`]],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    expect(result.fragments.find((f) => f.field === "languages")?.text).toBe(
      declaration,
    );
  });

  it("reads a standalone German declaration with an affirmative value", async () => {
    const bytes = buildSyntheticPdf({
      pages: [["Die Lehrsprache ist Deutsch."]],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.languages).toEqual(["Deutsch"]);
  });

  it.each([
    ["Language of instruction", "Portuguese"],
    ["Language", "French"],
    ["Lehrsprache", "Portugiesisch"],
  ])(
    "recognizes a simple language only in a dedicated field %s / %s",
    async (label, value) => {
      const { result } = await checkPdfEvidence(
        [[`${label}: ${value}`]],
        "languages",
        [{ page: 1, text: value }],
      );
      expect(result.fields.languages).toEqual([value]);
    },
  );

  it.each(["Unknown", "Optional", "Portuguese if requested.", "French?"])(
    "does not infer a language from a single arbitrary or qualified value %s",
    async (value) => {
      const text = `Language of instruction: ${value}`;
      await checkConditionalLanguage(
        [[englishMethods, text]],
        [{ page: 1, text }],
      );
    },
  );

  it("recognizes a labelled language after a separate unpunctuated numeric field", async () => {
    const start = [
      "Module number: SYN42",
      "Module name: Fictional Systems",
      "Content: A fully synthetic sample.",
      "Credits and grades: 6 credit points",
    ];
    const field = "Language of instruction: Portuguese";
    const { result } = await checkPdfEvidence(
      [[...start, field, "Module duration One semester"]],
      "languages",
      [{ page: 1, text: "Portuguese" }],
    );
    expect(result.fields.languages).toEqual(["Portuguese"]);
    expect(result.qualityReport.needsReview).toBe(false);
    const conditional = await checkPdfEvidence(
      [[...start, "Only if requested,", field, "Module duration One semester"]],
      "languages",
      [
        { page: 1, text: "Only if requested," },
        { page: 1, text: field },
      ],
    );
    expect(conditional.result.fields.languages).toEqual([]);
    expect(conditional.result.qualityReport.needsReview).toBe(true);
  });

  it.each([
    [
      "Lehr- und Lernformen",
      "Die Unterrichtssprache ist Englisch (z. B. je nach Gruppe auch Deutsch).",
    ],
    [
      "Lehr- und Lernformen",
      "Die Unterrichtssprache ist Englisch, wenn genügend Teilnehmende Englisch sprechen.",
    ],
    [
      "Lehr- und Lernformen",
      "Die Unterrichtssprache ist nicht Englisch. Sie ist Deutsch.",
    ],
    [
      "Lehr- und Lernformen",
      "Die Unterrichtssprache ist nicht Englisch. Sie ist Deutsch, wenn genügend Anfragen vorliegen.",
    ],
    [
      "Lehr- und Lernformen",
      "Die Lehrsprache ist Englisch,\nwenn z. B. genügend Anfragen vorliegen.",
    ],
    [
      "Teaching and learning methods",
      "The teaching language is English (e.g. if requested).",
    ],
    [
      "Teaching and learning methods",
      "The language of instruction is not English. It is German.",
    ],
    [
      "Teaching and learning methods",
      "The language of instruction for lectures is English or German depending on the participants.",
    ],
    [
      "Teaching and learning methods",
      "The teaching language may be German or English upon request.",
    ],
    [
      "Teaching and learning methods",
      "The language of instruction is English if requested.",
    ],
    [
      "Teaching and learning methods",
      "The language of instruction is English\nif requested.",
    ],
    [
      "Lehr- und Lernformen",
      "Unterrichtssprache ist nicht Englisch, sondern Deutsch.",
    ],
    [
      "Lehr- und Lernformen",
      "Die Lehrsprache ist nach Bedarf Englisch oder Deutsch.",
    ],
    [
      "Lehr- und Lernformen",
      "Die Unterrichtssprache ist Deutsch oder Englisch je nach Teilnehmern.",
    ],
  ])("keeps the qualified language quote in %s", async (label, declaration) => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "Module number: SYN42",
          "Module name: Fictional Systems",
          "Content: A synthetic experiment.",
          "Credits and grades: 4 credit points.",
          label,
          ...declaration.split("\n"),
          "Workload 90 hours",
        ],
      ],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.languages).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    expect(result.qualityReport.needsReview).toBe(true);
    expect(
      result.fragments.filter((f) => f.field === "languages"),
    ).toMatchObject([
      {
        text: declaration,
        locator: {
          page: 1,
          section: label,
          startOffset: 0,
          endOffset: declaration.length,
        },
      },
    ]);
  });

  it("does not turn a separate participation condition into a language restriction", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "Lehr- und Lernformen",
          "Die Unterrichtssprache ist Deutsch. Übungen finden statt, wenn genügend Anmeldungen vorliegen.",
          "Voraussetzungen für die Teilnahme: Englisch ist nicht erforderlich.",
        ],
      ],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.languages).toEqual(["Deutsch"]);
    expect(result.fragments.find((f) => f.field === "languages")?.text).toBe(
      "Deutsch",
    );
  });

  it("preserves a language comma only on intact rows without restoring contacts", async () => {
    const input = {
      ...source,
      bytes: buildSyntheticPdf({
        pages: [
          [
            "Inhalte: Datenmodelle,",
            "Wenn die Übung stattfindet,",
            "Lehr- und Lernformen",
            "Die Unterrichtssprache ist Englisch,",
            "wenn genügend Anfragen vorliegen.",
            "Die Lehrsprache ist Deutsch hidden@example.test,",
          ],
        ],
      }),
    };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    const text = await normalizer.normalize(input);
    expect(JSON.stringify([result, text])).not.toMatch(/hidden|example\.test/i);
    expect(text).toContain(
      "Inhalte\nDatenmodelle\nWenn die Übung stattfindet\nLehr- und Lernformen",
    );
    expect(text).toContain("Die Unterrichtssprache ist Englisch,\nwenn");
    expect(text).toMatch(/Die Lehrsprache ist Deutsch$/);
    expect(result.fields.languages).toEqual([]);
  });
});

it("quotes the winter term sentence without the isolated frequency label tail", async () => {
  const winterTerm = "The module is offered every winter term.";
  const bytes = buildSyntheticPdf({
    pages: [[`${heading} ${winterTerm}`, "module"]],
  });
  const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
  expect(result.fields.period).toBe(winterTerm);
  expect(result.fragments.find((f) => f.field === "period")?.text).toBe(
    winterTerm,
  );
});

describe("FU-08 · staff protection after independent evidence", () => {
  const header = [
    "Module number: SYN42",
    "Module name: Fictional Systems",
    "Credits and grades 4 credit points.",
    "Content A synthetic experiment.",
  ];
  const staff = ["Responsible lecturer", "PrivateX"];
  const topic = ["Inhalte", "Das Modul behandelt Algorithmen."];
  const frequency = ["Häufigkeit des Moduls: Im Wintersemester"];
  const activity = ["Lehr- und Lernformen", "Übungen"];
  const workload = ["Arbeitsaufwand: 80 Stunden"];

  async function check(pages: string[][]) {
    const input = (from: string, to: string) => ({
      ...source,
      bytes: buildSyntheticPdf({
        pages: pages.map((rows) => rows.map((row) => row.replaceAll(from, to))),
      }),
    });
    const initial = input("MarkerX", "MarkerX");
    const result = await extractDocument(initial, tuDresdenExtractionProfile);
    const text = await normalizer.normalize(initial);
    const before = await computeFingerprints(initial, normalizer);
    const after = await computeFingerprints(
      input("MarkerX", "ChangedPerson"),
      normalizer,
    );
    expect(JSON.stringify([result, text])).not.toMatch(/PrivateX|MarkerX/);
    expect(after.fileSha256).not.toBe(before.fileSha256);
    expect(after.normalizedTextSha256).toBe(before.normalizedTextSha256);
    expect(after.normalizerVersion).toBe(before.normalizerVersion);
    return { result, text, before, input };
  }

  it.each(
    [
      ["Häufigkeit des Moduls: Im Wintersemester"],
      ["Modulnummer: SYN42", "Modulname: Testmodul"],
    ].flatMap((rows) =>
      [
        "MarkerX is the responsible lecturer.",
        "MarkerX hält die Vorlesung.",
      ].map((subject) => ({ rows, subject })),
    ),
  )(
    "does not consume an independent section $rows before $subject",
    async ({ rows, subject }) => {
      const { result } = await check([
        rows.length === 1
          ? [...header, ...staff, ...topic, ...rows]
          : [...staff, ...rows],
        ["Inhalte", subject],
      ]);
      if (rows.length === 1)
        expect(result.fields.period).toBe("Im Wintersemester");
      else {
        expect(result.fields.code).toBe("SYN42");
        expect(result.fields.title).toBe("Testmodul");
      }
    },
  );

  it("does not accept an unverified period immediately after a private block", async () => {
    const { result } = await check([
      [...staff, ...frequency],
      ["Inhalte", "MarkerX is the responsible lecturer."],
    ]);
    expect(result.fields.period).toBeNull();
    expect(result.qualityReport.reasons).toContain(
      "doubtful:period:unlocatable_evidence",
    );
  });

  const joint = "Inhalte und Qualifikationsziele";
  const syllabus = "Das Modul behandelt Algorithmen.";
  const germanHeader = [
    "Modulnummer: SYN42",
    "Modulname: Testmodul",
    "Leistungspunkte: 4 Leistungspunkte.",
    joint,
    syllabus,
  ];

  it.each([
    ["Ph.", "D."],
    ["M.", "Sc."],
    ["Dipl.", "Ing."],
    ["Dr.", "rer. nat."],
  ])("guards a wrapped qualification %s %s", async (start, end) => {
    for (const tail of [
      "PrivateX hält die Vorlesung.",
      "is the responsible lecturer.",
    ]) {
      const row = `MarkerX, ${start}`;
      await checkProjection([[...germanHeader, row, `${end} ${tail}`]]);
      await checkProjection([
        [...germanHeader, row, notice],
        ["Inhalte", end, tail],
      ]);
    }
  });

  it.each([
    ["Ph.", "D"],
    ["Dott.", "Ing"],
    ["Mag.", "rer"],
    ["M.", "Sc"],
    ["Dipl.", "Ing"],
    ["Ph.", "D."],
  ])(
    "keeps a qualification in the subject across breaks (%s %s)",
    async (first, last) => {
      const subject = `MarkerX, ${first}`;
      const predicate = `${last} is the responsible lecturer.`;
      for (const pages of [
        [[...germanHeader, subject + predicate]],
        [[...germanHeader, subject, predicate]],
        [[...germanHeader, subject], [predicate]],
        [
          [...germanHeader, subject],
          [joint, predicate],
        ],
      ]) {
        const { result, before } = await checkProjection(pages);
        expect(result.fields).toMatchObject({
          code: "SYN42",
          title: "Testmodul",
          credits: { value: "4" },
        });
        expect(result.qualityReport.needsReview).toBe(true);
        expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
      }
    },
  );

  it("distinguishes a completed short word from a qualification before the next subject", async () => {
    const sentence = "The module covers data.";
    for (const pages of [
      [[joint, sentence, "Xyln is the responsible lecturer."]],
      [[joint, sentence], ["Xyln is the responsible lecturer."]],
    ]) {
      const result = await extractDocument(
        { ...source, bytes: buildSyntheticPdf({ pages }) },
        tuDresdenExtractionProfile,
      );
      expect(result.fields.contents).toBe(sentence);
      expect(result.fields.learningOutcomes).toBe(sentence);
      expect(JSON.stringify(result)).not.toContain("Xyln");
    }
  });

  it("uses a partial empty projection after redacting every staff row", async () => {
    const { text, before, result } = await check([
      [],
      ["Module name", "MarkerX is the lecturer."],
    ]);
    expect(text).toBe("");
    expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
    expect(result.qualityReport.reasons).toContain("empty_document");
    expect(result.fragments).toEqual([]);
    const blank = { ...source, bytes: buildSyntheticPdf({ pages: [[]] }) };
    expect(await normalizer.normalize(blank)).toBeNull();
  });

  it.each([
    "A.B.",
    "A.-B.",
    "A.–B.",
    "A. B.",
    "Dr.",
    "Dr.-Ing.",
    "Ph.D.",
    "Dr. rer. nat.",
  ])(
    "guards internal subject punctuation %s before the role or verb",
    async (suffix) => {
      const subject = `MarkerX ${suffix}`;
      const predicate = "PrivateX hält die Vorlesung.";
      await check([[joint, subject, predicate]]);
      for (const last of [
        predicate,
        "PrivateX is the responsible lecturer.",
        "PrivateX ist der Dozent.",
        "PrivateX delivers the lectures.",
        "PrivateX führt das Seminar durch.",
        "PrivateX unterrichtet auf Deutsch.",
      ]) {
        for (const pages of [
          [[...germanHeader, subject, last]],
          [
            [...germanHeader, subject],
            ["Inhalte", last],
          ],
          [
            [...germanHeader, subject, notice],
            ["Inhalte", last],
          ],
        ]) {
          const { result, before } = await checkProjection(pages);
          expect(result.qualityReport.needsReview).toBe(true);
          expect(before.normalizerVersion).toBe(
            `${normalizer.version}+partial`,
          );
          if (pages.flat().includes(notice))
            expect(
              result.fragments.filter((f) => f.text === notice),
            ).toHaveLength(1);
        }
      }
    },
  );

  it.each([
    ["Die Vorlesung findet mit MarkerX A.-B.", "PrivateX statt."],
    ["Von Dr. MarkerX A.B.", "PrivateX gehalten."],
  ])(
    "retains the boundary around a punctuated agent in %s",
    async (start, end) => {
      await checkProjection([[...germanHeader, `${start} ${end}`]]);
      await checkProjection([
        [...germanHeader, start],
        ["Inhalte", end],
      ]);
    },
  );

  async function checkProjection(pages: string[][]) {
    const { result, text, before, input } = await check(pages);
    const changed = input("MarkerX", "Unrelated Person");
    const renamed = await extractDocument(changed, tuDresdenExtractionProfile);
    expect(await normalizer.normalize(changed)).toBe(text);
    expect(renamed.document.sections).toEqual(result.document.sections);
    expect(renamed.fields).toEqual(result.fields);
    expect(renamed.fragments).toEqual(result.fragments);
    expect(renamed.qualityReport).toEqual(result.qualityReport);
    expect(text).toContain(syllabus);
    expect(result.fields.contents).toBe(syllabus);
    expect(result.fields.learningOutcomes).toBe(syllabus);
    for (const field of ["contents", "learningOutcomes"]) {
      expect(
        result.fragments.filter((f) => f.field === field).map((f) => f.text),
      ).toEqual([syllabus]);
    }
    expect(before.normalizedTextSha256).not.toBe(
      (
        await computeFingerprints(
          input("Algorithmen", "Datenmodelle"),
          normalizer,
        )
      ).normalizedTextSha256,
    );
    return { result, before };
  }

  it.each([
    "Die Vorlesung wird am Di. um 10 Uhr von MarkerX gehalten.",
    "Die Vorlesung wird jeweils am 3. Feb. um 10:30 Uhr von MarkerX gehalten.",
    "The lecture is taught on Mon. at 10:30 by MarkerX.",
    "Teaching staff for this module: MarkerX",
    "Course teacher: MarkerX",
    "Teaching assistant: MarkerX",
    "Professor: MarkerX",
    "Seminarleitung: MarkerX",
    "Lehrteam: MarkerX",
    "Lehrveranstaltungsleiter: MarkerX",
    "Die Vorlesung findet mit MarkerX statt.",
    "MarkerX is the responsible lecturer.",
    "MarkerX is a guest instructor.",
    "MarkerX will teach this course.",
    "Dr. MarkerX lectures on algorithms.",
    "Dr. MarkerX lectures in German.",
    "Die Vorlesung findet am Di. um 10 Uhr mit Prof. MarkerX statt.",
  ])(
    "separates staff before projecting two academic fields for %s",
    async (row) => {
      const { result, before } = await checkProjection([
        [...germanHeader, row],
      ]);
      if (!row.includes(": ")) {
        expect(result.qualityReport.reasons).toContain(
          "ambiguous_name_boundary",
        );
        expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
      }
    },
  );

  it.each([
    ["The lecture is taught on Mon.", "at 10:30 by MarkerX."],
    ["Die Vorlesung wird am Di.", "um 10 Uhr von MarkerX gehalten."],
    ["Teaching staff for this module:", "MarkerX"],
    ["Teaching", "staff for this module: MarkerX"],
    ["MarkerX", "is the responsible lecturer."],
    ["MarkerX is the", "guest lecturer."],
    ["MarkerX A.", "PrivateX is the responsible lecturer."],
    ["MarkerX", "A. PrivateX hält die Vorlesung."],
    ["The lecture is taught on 2nd Dec.", "at 10:30 by MarkerX."],
    ["MarkerX", "PrivateX is the responsible course instructor."],
    ["Dr. MarkerX", "PrivateX lectures in German."],
    ["MarkerX", "PrivateX ist der verantwortliche Dozent."],
    ["The class is taught on Mon., 18 Dec.", "at 14:30 by MarkerX."],
    ["MarkerX will", "teach this course."],
    ["Die Vorlesung findet am Di. um 10 Uhr mit Prof.", "MarkerX statt."],
    ["Dr. MarkerX", "lectures in German."],
  ] as const)(
    "tracks staff through rows, notices and pages after %s",
    async (first, last) => {
      for (const pages of [
        [[...germanHeader, first, last]],
        [[...germanHeader, first], [last]],
        [
          [...germanHeader, first, notice],
          ["Lehr- und Lernformen", last],
        ],
      ]) {
        const { result } = await checkProjection(pages);
        if (pages.flat().includes(notice)) {
          expect(
            result.fragments.some(
              (f) => f.field === "section" && f.text === notice,
            ),
          ).toBe(true);
        }
      }
    },
  );

  it.each(
    [
      [topic, frequency],
      [topic, activity],
      [workload, frequency],
      [workload, topic, frequency],
      [topic, workload, activity],
      [activity, topic, workload],
      [frequency, workload, topic],
    ].flatMap((blocks) => [false, true].map((split) => ({ blocks, split }))),
  )(
    "checks a later continuation after $blocks with page break $split",
    async ({ blocks, split }) => {
      const first = [...header, ...staff, ...blocks.flat()];
      const tail = ["Inhalte", "MarkerX", "Das Modul behandelt Datenmodelle."];
      const { result, text, before, input } = await check(
        split ? [first, tail] : [[...first, ...tail]],
      );
      expect(result.qualityReport.reasons).toContain("ambiguous_name_boundary");
      expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
      expect(text).toContain("Das Modul behandelt Datenmodelle.");
      if (blocks.includes(topic)) expect(text).toContain(topic[1]);
      const changed = await computeFingerprints(
        input("Datenmodelle", "Datenstrukturen"),
        normalizer,
      );
      expect(changed.normalizedTextSha256).not.toBe(
        before.normalizedTextSha256,
      );
    },
  );

  it.each([
    "MarkerX is the lecturer.",
    "MarkerX ist der Dozent.",
    "Teaching staff: MarkerX",
    "The module is taught on Mon. by MarkerX.",
    "MarkerX is the course instructor.",
    "Die Dozentin ist MarkerX.",
    "Lectures by MarkerX.",
    "MarkerX teaches mathematics.",
  ])(
    "removes a staff assignment with and without a prior directory in %s",
    async (line) => {
      await check([[...header, line]]);
      await check([
        [...header, ...staff, ...topic, ...frequency],
        ["Inhalte", line],
      ]);
    },
  );

  it.each([
    "Teaching staff: MarkerX",
    "MarkerX",
    "Prof. MarkerX",
    "MarkerX is the lecturer.",
    "MarkerX ist der Dozent.",
  ])(
    "requires a complete academic title after a verified code for %s",
    async (value) => {
      const { result } = await check([
        [
          ...staff,
          "Modulnummer: SYN42",
          `Modulname: ${value}`,
          ...header.slice(2),
        ],
      ]);
      expect(result.fields.title).toBeNull();
      expect(result.fragments.some((f) => f.field === "title")).toBe(false);
      expect(result.fields.contents).toBe("A synthetic experiment.");
    },
  );

  it.each([
    ["Die Vorlesungen, Bücher und Unterlagen sind auf Englisch.", true],
    [
      "Die Vorlesungen, die Bücher sowie die Unterlagen sind auf Englisch.",
      true,
    ],
    [
      "Die Vorlesungen sind auf Deutsch. Bücher und Unterlagen sind auf Englisch.",
      false,
    ],
    ["The lectures, books and materials are in English.", true],
    ["The lectures, the books, and the course materials are in English.", true],
    [
      "The lectures are in German. The books and materials are in English.",
      false,
    ],
  ] as const)(
    "checks enumerated teaching subjects in %s",
    async (sentence, review) => {
      const rows = [
        "Unterrichtssprache: Deutsch.",
        "Lehr- und Lernformen",
        sentence,
      ];
      const input = { ...source, bytes: buildSyntheticPdf({ pages: [rows] }) };
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields.languages).toEqual(review ? [] : ["Deutsch"]);
      const fragments = result.fragments.filter((f) => f.field === "languages");
      if (review) {
        expect(result.qualityReport.reasons).toContain(
          "doubtful:languages:conditional_language",
        );
        expect(fragments.map((f) => f.text)).toEqual(["Deutsch", sentence]);
      } else expect(fragments.map((f) => f.text)).toEqual(["Deutsch"]);
    },
  );

  it.each([
    {
      period: ["Semester: Winter"],
      value: "Winter",
      qualifier: ["but", "only in 2032."],
    },
    {
      period: ["Module frequency", "The module is offered every semester."],
      value: "The module is offered every semester.",
      qualifier: ["but", "only in 2032."],
    },
    {
      period: frequency,
      value: "Im Wintersemester",
      qualifier: ["jedoch", "nur im Jahr 2032."],
    },
  ])(
    "tracks a split period qualifier after $value",
    async ({ period, value, qualifier }) => {
      const lead = [...header, ...period, "Teaching and learning methods"];
      for (const [gap, tail, qualified] of [
        [[], qualifier, true],
        [["Email: masked@example.test"], ["except in 2032."], true],
        [
          [notice, "E-Mail: masked@example.test"],
          ["ausgenommen im Jahr 2032."],
          true,
        ],
        [
          ["Email: masked@example.test"],
          ["The labs cover data models."],
          false,
        ],
        [[], ["but", "the exercises are optional."], false],
      ] as const) {
        const input = {
          ...source,
          bytes: buildSyntheticPdf({ pages: [[...lead, ...gap, ...tail]] }),
        };
        const result = await extractDocument(input, tuDresdenExtractionProfile);
        expect(result.fields.period).toBe(qualified ? null : value);
        const text = await normalizer.normalize(input);
        expect(text).toContain(tail.join("\n"));
        expect(text).not.toContain("masked");
        if (gap.length === 2)
          expect(
            result.fragments.filter((f) => f.text === notice),
          ).toHaveLength(1);
        if (qualified) {
          expect(result.qualityReport.reasons).toContain(
            "doubtful:period:unlocatable_evidence",
          );
          expect(
            (await computeFingerprints(input, normalizer)).normalizerVersion,
          ).toBe(`${normalizer.version}+partial`);
        } else
          expect(result.fragments.find((f) => f.field === "period")?.text).toBe(
            value,
          );
      }
    },
  );

  it.each(
    [false, true].flatMap((withStaff) =>
      [
        ["MarkerX is the lecturer.", "Studierende testen Modelle."],
        ["MarkerX ist der Dozent.", "Studierende testen Modelle."],
        ["Teaching staff: MarkerX", "Studierende testen Modelle."],
        ["MarkerX is the lecturer."],
        ["MarkerX is the lecturer.", "Inhalte", "Studierende testen Modelle."],
        ["Testmodul"],
      ].map((tail) => ({ withStaff, tail })),
    ),
  )(
    "keeps the original code when a later page starts with a title ($withStaff, $tail)",
    async ({ withStaff, tail }) => {
      const pages = [
        [...(withStaff ? [...staff, ...topic] : []), "Modulnummer: SYN42"],
        ["Module name", ...tail],
      ];
      const input = { ...source, bytes: buildSyntheticPdf({ pages }) };
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.qualityReport.reasons).not.toContain(
        "doubtful:code:multiple_course_codes",
      );
      expect(result.fields.code).toBe("SYN42");
      expect(result.fragments.filter((f) => f.field === "code")).toMatchObject([
        {
          text: "SYN42",
          locator: {
            page: 1,
            section: "Modulnummer",
            startOffset: 0,
            endOffset: 5,
          },
        },
      ]);
      if (withStaff) {
        expect(result.fields.contents).toContain(syllabus);
        expect(
          result.fragments.find(
            (f) => f.field === "contents" && f.text === syllabus,
          ),
        ).toMatchObject({
          locator: {
            page: 1,
            section: "Inhalte",
            startOffset: 0,
            endOffset: 32,
          },
        });
      }
      if (tail[0] === "Testmodul" && !withStaff) {
        expect(result.fields.title).toBe("Testmodul");
        expect(result.fragments.find((f) => f.field === "title")).toMatchObject(
          {
            text: "Testmodul",
            locator: {
              page: 2,
              section: "Module name",
              startOffset: 0,
              endOffset: 9,
            },
          },
        );
      } else
        expect(result.fields.title).not.toBe("Studierende testen Modelle.");
      expect(
        JSON.stringify([result, await normalizer.normalize(input)]),
      ).not.toMatch(/PrivateX|MarkerX/);
    },
  );

  it.each([
    ["Modulname", "Testmodul"],
    ["Modulname", "MarkerX ist der Dozent.", "Studierende testen Modelle."],
  ])(
    "keeps the multiple-code veto with a second title field %s",
    async (...tail) => {
      const input = {
        ...source,
        bytes: buildSyntheticPdf({
          pages: [[...header, "Modulnummer: SYN43", ...tail]],
        }),
      };
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:code:multiple_course_codes",
      );
      expect(result.fields.code).toBeNull();
      expect(result.fields.title).toBeNull();
      expect(result.fragments).toEqual([]);
    },
  );

  it.each([
    ["Module name: Testmodul"],
    ["Module name:", "Testmodul"],
    ["Module name", "Testmodul"],
    ["Modulname: Testmodul"],
    ["Modulname", "Testmodul"],
    ["Module name", "MarkerX is the lecturer.", "Studierende testen Modelle."],
    [
      "Module name",
      "MarkerX, Ph.",
      "D. hält die Vorlesung.",
      "Studierende testen Modelle.",
    ],
    [
      "Modulname",
      "MarkerX, Ph.",
      "D hält die Vorlesung.",
      "Studierende testen Modelle.",
    ],
  ])("reads the code only from its own cell before %s", async (...rows) => {
    const initial = [...topic, "Modulnummer: SYN42"];
    for (const pages of [[[...initial, ...rows]], [initial, rows]]) {
      const input = { ...source, bytes: buildSyntheticPdf({ pages }) };
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(result.fields).toMatchObject({
        code: "SYN42",
        contents: syllabus,
        title: rows.some((row) => row.includes("MarkerX")) ? null : "Testmodul",
      });
      expect(result.qualityReport.reasons).not.toContain(
        "doubtful:code:multiple_course_codes",
      );
      expect(result.fragments.filter((f) => f.field === "code")).toMatchObject([
        {
          text: "SYN42",
          locator: {
            page: 1,
            section: "Modulnummer",
            startOffset: 0,
            endOffset: 5,
          },
        },
      ]);
      expect(
        result.fragments.filter((f) => f.field === "contents"),
      ).toMatchObject([
        {
          text: syllabus,
          locator: {
            page: 1,
            section: "Inhalte",
            startOffset: 0,
            endOffset: 32,
          },
        },
      ]);
      expect(
        JSON.stringify([result, await normalizer.normalize(input)]),
      ).not.toMatch(/MarkerX/);
    }
  });

  it.each(["Modulnummer", "Module number", "Module code"])(
    "vetoes a distinct %s in the next cell on either page",
    async (label) => {
      const first = [...topic, "Modulnummer: SYN42"];
      const second = [`${label}: SYN43`, "Modulname: Testmodul"];
      for (const pages of [[[...first, ...second]], [first, second]]) {
        const input = { ...source, bytes: buildSyntheticPdf({ pages }) };
        const result = await extractDocument(input, tuDresdenExtractionProfile);
        expect(result.qualityReport.reasons).toContain(
          "doubtful:code:multiple_course_codes",
        );
        expect(Object.values(result.fields).flat().filter(Boolean)).toEqual([]);
        expect(result.fragments).toEqual([]);
      }
    },
  );

  it.each(["D", "D.", "D,", "D.,", "D;", "D:", "D)", "D –", "D，"])(
    "keeps the subject private before predicate punctuation %s",
    async (ending) => {
      for (const tail of [
        "is the responsible lecturer.",
        "hält die Vorlesung.",
      ]) {
        const first = "MarkerX, Ph.";
        const last = `${ending} ${tail}`;
        for (const pages of [
          [[...germanHeader, first + last]],
          [[...germanHeader, first, last]],
          [[...germanHeader, first], [last]],
        ]) {
          const { result, before } = await checkProjection(pages);
          expect(result.fields).toMatchObject({
            code: "SYN42",
            title: "Testmodul",
            credits: { value: "4" },
          });
          expect(before.normalizerVersion).toBe(
            `${normalizer.version}+partial`,
          );
        }
      }
    },
  );

  it.each([
    "Module name: ",
    "Module name:",
    "Modulname: ",
    "Semester: ",
    "Credit points: ",
  ])(
    "redacts a wrapped subject from the original pair after %s",
    async (label) => {
      const start = [...topic, "Modulnummer: SYN42"];
      const first = `${label}MarkerX, Ph.`;
      const end = "D, is the responsible lecturer.";
      for (const pages of [
        [[...start, first + end]],
        [[...start, first, end, "Studierende testen Modelle."]],
        [start, [first, end, "Studierende testen Modelle."]],
        [
          [...start, first],
          [end, "Studierende testen Modelle."],
        ],
      ]) {
        const { result, before } = await check(pages);
        expect(result.document.sections.flatMap((s) => s.pairs)).toEqual([]);
        expect(result.fields).toMatchObject({
          code: "SYN42",
          title: null,
          contents: syllabus,
        });
        expect(result.fragments.some((f) => f.field === "title")).toBe(false);
        expect(result.qualityReport.needsReview).toBe(true);
        expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
      }
    },
  );

  const otherCells = [
    "Module name: Testmodul",
    "Module name Testmodul",
    "Module name",
    "Credit points: 4",
    "Credit points and grades: 4 credit points.",
    "ECTS: 4",
    "Semester: Winter",
    "Module frequency: Winter",
    "Frequency: Winter",
    "Qualification objectives: Students design models.",
    "Content: Students design models.",
    "Language: English",
    "Unterrichtssprache: Deutsch.",
    "Application: January",
  ];
  it.each(otherCells)(
    "retains each original code independently before %s",
    async (cell) => {
      const code = "Modulnummer: SYN42";
      for (const initial of [
        [],
        ["Module number: SYN42"],
        ["Module code: SYN43"],
      ]) {
        const first = [...initial, ...topic];
        for (const pages of [
          [[...first, code, cell]],
          [[...first, code], [cell]],
          [first, [code, cell]],
          [
            [...first, "Modulnummer"],
            ["SYN42", cell],
          ],
        ]) {
          const result = await extractDocument(
            { ...source, bytes: buildSyntheticPdf({ pages }) },
            tuDresdenExtractionProfile,
          );
          if (initial[0]?.endsWith("SYN43")) {
            expect(result.qualityReport.reasons).toContain(
              "doubtful:code:multiple_course_codes",
            );
            expect(result.qualityReport.needsReview).toBe(true);
            expect(result.fragments).toEqual([]);
            expect(Object.values(result.fields).flat().filter(Boolean)).toEqual(
              [],
            );
            continue;
          }
          expect(result.qualityReport.reasons).not.toContain(
            "doubtful:code:multiple_course_codes",
          );
          expect(result.fields.code).toBe("SYN42");
          expect(
            result.fragments.filter((f) => f.field === "code"),
          ).toMatchObject([
            {
              text: "SYN42",
              locator: {
                page: pages[0]?.includes(code) ? 1 : 2,
                section: "Modulnummer",
                startOffset: 0,
                endOffset: 5,
              },
            },
          ]);
          expect(
            result.fragments.find(
              (f) => f.field === "contents" && f.text === syllabus,
            ),
          ).toMatchObject({
            locator: {
              page: 1,
              section: "Inhalte",
              startOffset: 0,
              endOffset: 32,
            },
          });
          if (cell.startsWith("Content:")) {
            // Different fallback rules don't combine their values. Keep
            // the unused section independently locatable instead.
            expect(result.fields.contents).toBe(syllabus);
            expect(result.fragments).toContainEqual(
              expect.objectContaining({
                field: "section",
                text: "Students design models.",
                locator: expect.objectContaining({
                  page: pages.length,
                  section: "Content",
                  startOffset: 0,
                  endOffset: 23,
                }),
              }),
            );
          }
          if (cell === "Semester: Winter")
            expect(result.fields.period).toBe("Winter");
          if (cell === "Credit points: 4")
            expect(result.fields.credits?.value).toBe("4");
        }
      }
    },
  );

  it("withholds the whole record when a second code is interrupted", async () => {
    const pages = [
      [
        "Modulnummer: SYN42",
        "Modulname: Testmodul",
        ...topic,
        "Modulnummer: SYN43 alias@example.test X",
        "Credit points: 4",
      ],
    ];
    const result = await extractDocument(
      { ...source, bytes: buildSyntheticPdf({ pages }) },
      tuDresdenExtractionProfile,
    );
    expect(result.qualityReport.reasons).toContain(
      "doubtful:code:multiple_course_codes",
    );
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fragments).toEqual([]);
    expect(Object.values(result.fields).flat().filter(Boolean)).toEqual([]);
  });

  it.each(["SYN43", "SYN42"])(
    "never attributes later credits to a different German code (%s)",
    async (second) => {
      const rows = [
        "Modulnummer: SYN42",
        "Modulname: Testmodul",
        ...topic,
        `Modulnummer: ${second}`,
        "Credit points: 4",
      ];
      const result = await extractDocument(
        { ...source, bytes: buildSyntheticPdf({ pages: [rows] }) },
        tuDresdenExtractionProfile,
      );
      if (second !== "SYN42") {
        expect(result.qualityReport.reasons).toContain(
          "doubtful:code:multiple_course_codes",
        );
        expect(result.qualityReport.needsReview).toBe(true);
        expect(Object.values(result.fields).flat().filter(Boolean)).toEqual([]);
        expect(result.fragments).toEqual([]);
        return;
      }
      expect(result.qualityReport.reasons).not.toContain(
        "doubtful:code:multiple_course_codes",
      );
      // Two identical headings at the same offsets on one page make
      // the code's locator ambiguous, but not the credits or syllabus.
      expect(result.fields.code).toBeNull();
      expect(result.qualityReport.reasons).toContain(
        "doubtful:code:unlocatable_evidence",
      );
      expect(result.fields).toMatchObject({
        title: "Testmodul",
        credits: { value: "4", system: "CP" },
        contents: syllabus,
      });
      expect(
        result.fragments.filter((f) => f.field === "credits"),
      ).toMatchObject([
        {
          text: "4",
          locator: {
            page: 1,
            section: "Modulnummer",
            startOffset: 21,
            endOffset: 22,
          },
        },
      ]);
      expect(
        result.fragments.filter((f) => f.field === "contents"),
      ).toMatchObject([
        {
          text: syllabus,
          locator: {
            page: 1,
            section: "Inhalte",
            startOffset: 0,
            endOffset: 32,
          },
        },
      ]);
    },
  );

  it.each([
    [
      "Inhalte und Qualifikationsziele",
      "MarkerX, Ph.",
      "D, is the responsible lecturer.",
    ],
    ["Module name: MarkerX, Ph.", "D is the responsible lecturer."],
  ])(
    "keeps a completely private assignment out of the empty projection after %s",
    async (...rows) => {
      const { result, before } = await check([[...rows]]);
      expect(result.document.sections.flatMap((s) => s.pairs)).toEqual([]);
      expect(result.fields.title).toBeNull();
      expect(result.fragments).toEqual([]);
      expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
    },
  );

  it.each(["Module number", "Module code", "Modulnummer"])(
    "distinguishes complete, repeated and interrupted %s declarations before projection",
    async (label) => {
      const first = ["Modulnummer: SYN42", "Modulname: Testmodul", ...topic];
      for (const second of [
        "SYN42",
        "SYN43",
        "SYN43 Email:",
        "SYN43 Email: mask@example.test",
        "SYN42 mask@example.test",
      ]) {
        for (const cell of [
          [`${label}: ${second}`],
          [label, second],
          [`${label}:`, second],
        ]) {
          const last = "Credit points: 4";
          const layouts = [
            [[...first, ...cell, last]],
            [first, [...cell, last]],
            [[...first, ...cell], [last]],
          ];
          if (cell.length === 2 && cell[0])
            layouts.push([
              [...first, cell[0]],
              [second, last],
            ]);
          for (const pages of layouts) {
            const result = await extractDocument(
              { ...source, bytes: buildSyntheticPdf({ pages }) },
              tuDresdenExtractionProfile,
            );
            expect(JSON.stringify(result)).not.toContain("mask@example");
            if (second !== "SYN42") {
              expect(
                result.qualityReport.reasons,
                JSON.stringify(pages),
              ).toContain("doubtful:code:multiple_course_codes");
              expect(result.qualityReport.needsReview).toBe(true);
              expect(result.fragments).toEqual([]);
              expect(
                Object.values(result.fields).flat().filter(Boolean),
              ).toEqual([]);
              continue;
            }
            expect(result.qualityReport.reasons).not.toContain(
              "doubtful:code:multiple_course_codes",
            );
            expect(result.fields).toMatchObject({
              title: "Testmodul",
              credits: { value: "4", system: "CP" },
              contents: syllabus,
            });
            expect(
              result.fragments.filter((f) => f.field === "contents"),
            ).toMatchObject([
              {
                text: syllabus,
                locator: {
                  section: "Inhalte",
                  page: 1,
                  startOffset: 0,
                  endOffset: 32,
                },
              },
            ]);
            expect(
              result.fragments.filter((f) => f.field === "credits"),
            ).toMatchObject([
              {
                text: "4",
                locator: { page: pages.length },
              },
            ]);
            if (
              label === "Modulnummer" &&
              cell[0] !== "Modulnummer:" &&
              pages[0]
                ?.slice(first.length)
                .some((line) => line.endsWith(second))
            ) {
              expect(result.fields.code).toBeNull();
              expect(result.qualityReport.reasons).toContain(
                "doubtful:code:unlocatable_evidence",
              );
            } else {
              expect(result.fields.code).toBe("SYN42");
              expect(
                result.fragments.filter((f) => f.field === "code"),
              ).toMatchObject([
                {
                  text: "SYN42",
                  locator: {
                    section: "Modulnummer",
                    page: 1,
                    startOffset: 0,
                    endOffset: 5,
                  },
                },
              ]);
            }
          }
        }
      }
    },
  );

  it.each(["Module number", "Module code"])(
    "locates an isolated %s on its original page",
    async (label) => {
      for (const pages of [
        [[label, "SYN42", ...topic]],
        [[label], ["SYN42", ...topic]],
      ]) {
        const result = await extractDocument(
          { ...source, bytes: buildSyntheticPdf({ pages }) },
          tuDresdenExtractionProfile,
        );
        expect(result.fields.code).toBe("SYN42");
        expect(
          result.fragments.filter((f) => f.field === "code"),
        ).toMatchObject([
          {
            text: "SYN42",
            locator: {
              section: label,
              page: pages.length,
              startOffset: 0,
              endOffset: 5,
            },
          },
        ]);
      }
    },
  );

  it.each(["MarkerX is the lecturer.", "MarkerX hält die Vorlesung."])(
    "retains a complete title between matching identifiers before %s",
    async (staffLine) => {
      const opening = header.slice(0, 2);
      const closing = [
        "Modulnummer: SYN42",
        "Modulname",
        staffLine,
        "Studierende testen Modelle.",
      ];
      for (const pages of [[[...opening, ...closing]], [opening, closing]]) {
        const { result } = await check(pages);
        expect(result.fields).toMatchObject({
          code: "SYN42",
          title: "Fictional Systems",
        });
        expect(
          result.fragments.filter((f) => f.field === "title"),
        ).toMatchObject([
          {
            text: "Fictional Systems",
            locator: { page: 1, section: null, startOffset: 34, endOffset: 51 },
          },
        ]);
        expect(result.fragments.map((f) => f.text)).toContain(
          "Studierende testen Modelle.",
        );
      }
    },
  );

  it.each(["Semester: Winter", "Module number: SYN42"])(
    "keeps validated metadata before a separate assignment after %s",
    async (pair) => {
      const opening = [
        "Modulnummer: SYN42",
        "Modulname: Testmodul",
        ...topic,
        pair,
      ];
      const closing = [
        "Inhalte",
        "MarkerX is the responsible lecturer.",
        ...topic,
      ];
      for (const pages of [[[...opening, ...closing]], [opening, closing]]) {
        const { result } = await check(pages);
        expect(result.fields.code).toBe("SYN42");
        expect(result.fields.contents).toContain(syllabus);
        if (pair === "Semester: Winter")
          expect(
            result.fragments.filter((f) => f.field === "period"),
          ).toMatchObject([
            {
              text: "Winter",
              locator: {
                page: 1,
                section: "Inhalte",
                startOffset: 43,
                endOffset: 49,
              },
            },
          ]);
      }
    },
  );

  it.each([{ metadata: [] }, { metadata: ["Modulname: Testmodul", ...topic] }])(
    "does not attach credits across pages to a different interrupted code after $metadata",
    async ({ metadata }) => {
      for (const extra of [
        [],
        ["Modulnummer: SYN43 Email: mask@example.test"],
      ]) {
        const pages = [
          ["Modulnummer: SYN42", ...metadata, ...extra],
          ["Credit points: 4"],
        ];
        const result = await extractDocument(
          { ...source, bytes: buildSyntheticPdf({ pages }) },
          tuDresdenExtractionProfile,
        );
        if (extra.length) {
          expect(result.qualityReport.reasons).toContain(
            "doubtful:code:multiple_course_codes",
          );
          expect(result.qualityReport.needsReview).toBe(true);
          expect(Object.values(result.fields).flat().filter(Boolean)).toEqual(
            [],
          );
          expect(result.fragments).toEqual([]);
        } else {
          expect(result.fields).toMatchObject({
            code: "SYN42",
            credits: { value: "4" },
          });
          expect(
            result.fragments.filter((f) => f.field === "credits"),
          ).toMatchObject([{ text: "4", locator: { page: 2 } }]);
        }
      }
    },
  );

  it.each(["Winter", "Summer"])(
    "keeps the original %s pair across a heading before an intact subject",
    async (term) => {
      const first = [`Semester: ${term}`];
      const tail = ["Inhalte", "MarkerX is the responsible lecturer."];
      for (const pages of [[[...first, ...tail]], [first, tail]]) {
        const { result } = await check(pages);
        expect(result.fields.period).toBe(term);
        expect(
          result.fragments.filter((f) => f.field === "period"),
        ).toMatchObject([
          {
            text: term,
            locator: { section: null, page: 1, startOffset: 10, endOffset: 16 },
          },
        ]);
      }
    },
  );

  it.each([
    ["MarkerX and", "PrivateX are the lecturers."],
    ["MarkerX und", "PrivateX sind die Dozenten."],
    ["MarkerX von", "PrivateX is the lecturer."],
    ["MarkerX will", "teach the module."],
    ["MarkerX shall", "teach the module."],
    ["MarkerX Testwort", "PrivateX teaches in English."],
    ["MarkerX Van Der", "PrivateX hält die Vorlesung."],
  ])(
    "guards an open title subject %s across cells before %s",
    async (subject, predicate) => {
      const first = ["Module number: SYN42", `Module name: ${subject}`];
      for (const boundary of [
        ["Modulname"],
        ["Inhalte"],
        ["Modulnummer: SYN42", "Modulname"],
        ["Modulnummer: SYN42", "Inhalte"],
      ]) {
        const second = [
          ...boundary,
          predicate,
          ...topic,
          "Credits and grades 4 credit points.",
        ];
        for (const pages of [[[...first, ...second]], [first, second]]) {
          const { result, input, before } = await check(pages);
          expect(result.fields).toMatchObject({
            title: null,
            contents: topic[1],
            credits: { value: "4" },
          });
          expect(result.fragments.some((f) => f.field === "title")).toBe(false);
          expect(result.qualityReport.needsReview).toBe(true);
          expect(before.normalizerVersion).toBe(
            `${normalizer.version}+partial`,
          );
          const renamed = await extractDocument(
            input("PrivateX", "DifferentSubject"),
            tuDresdenExtractionProfile,
          );
          expect(renamed).toEqual(result);
        }
      }
    },
  );

  it.each(["SYN42", "SYN43"])(
    "follows an interrupted teaching predicate through a declaration of %s",
    async (id) => {
      const first = ["Module number: SYN42", "Module name: MarkerX will"];
      const last = [`Modulnummer: ${id}`, "Modulname", "teach the module."];
      for (const pages of [[[...first, ...last]], [first, last]]) {
        const { result, text, before } = await check(pages);
        expect(result.qualityReport.needsReview).toBe(true);
        expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
        expect(result.fields.title).toBeNull();
        expect(JSON.stringify([result, text])).not.toContain(
          "teach the module.",
        );
        if (id === "SYN42") {
          expect(result.fields.code).toBe(id);
          expect(
            result.fragments.filter((f) => f.field === "code"),
          ).toMatchObject([{ text: id }]);
        } else {
          expect(result.qualityReport.reasons).toContain(
            "doubtful:code:multiple_course_codes",
          );
          expect(Object.values(result.fields).flat().filter(Boolean)).toEqual(
            [],
          );
          expect(result.fragments).toEqual([]);
        }
      }
    },
  );

  it.each([
    "Credit points: 4",
    "Leistungspunkte: 4 Leistungspunkte.",
    "Module frequency: Winter",
    "Semester: Winter",
    "Arbeitsaufwand: 80 Stunden",
    "Modulnummer: SYN43 Email: mask@example.test",
  ])(
    "guards the subject and verb across an interleaved field %s",
    async (row) => {
      const first = ["Module number: SYN42", "Module name: MarkerX can"];
      const last = [row, "Modulname", "teach the course.", ...topic];
      for (const pages of [[[...first, ...last]], [first, last]]) {
        const { result, text, before } = await check(pages);
        expect(result.qualityReport.needsReview).toBe(true);
        expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
        expect(result.fields.title).toBeNull();
        expect(JSON.stringify([result, text])).not.toContain(
          "teach the course.",
        );
        if (row.includes("SYN43")) {
          expect(result.qualityReport.reasons).toContain(
            "doubtful:code:multiple_course_codes",
          );
          expect(result.fragments).toEqual([]);
        } else {
          expect(result.fields.contents).toBe(topic[1]);
          expect(
            result.fragments.filter((f) => f.field === "contents"),
          ).toMatchObject([
            {
              text: topic[1],
              locator: {
                startOffset: 0,
                endOffset: 32,
                page: pages.length,
                section: "Inhalte",
              },
            },
          ]);
        }
      }
    },
  );

  it.each([1, 2, 3])(
    "anchors the syllabus before an identifier and %i further copies",
    async (copies) => {
      const rows = [
        "Modulnummer: SYN42",
        "Modulname: Testmodul",
        "Leistungspunkte und Noten: 6 Leistungspunkte",
        ...topic,
        "Module number: SYN42",
        ...Array.from({ length: copies - 1 }, () => topic).flat(),
        "MarkerX is the responsible lecturer.",
        ...topic,
      ];
      const { result } = await check([rows]);
      expect(result.fields.contents).toBe(topic[1]);
      expect(
        result.fragments.filter((f) => f.field === "contents"),
      ).toMatchObject([
        {
          text: topic[1],
          locator: {
            page: 1,
            section: "Inhalte",
            startOffset: 0,
            endOffset: 32,
          },
        },
      ]);
    },
  );

  it.each([
    ["Module number", "SYN42"],
    ["Modulnummer", "SYN42"],
    ["Module code", "SYN43"],
    ["Module name", "Fictional Systems"],
    ["Modulname", "Fictional Systems"],
    ["Module name", "Numerical Models"],
    ["Modulname", "Testmodul"],
    ["Module name", "Machine Learning"],
    ["Modulname", "Verteiltes Rechnen"],
  ])(
    "tracks the same subject across a displaced cell %s %s",
    async (label, value) => {
      const start = [
        label === "Modulnummer" ? "Module number: SYN42" : "Modulnummer: SYN42",
        "Modulname: Testmodul",
        ...topic,
        "MarkerX will",
      ];
      const end = [
        "Qualifikationsziele",
        "teach the module.",
        "Leistungspunkte: 4 Leistungspunkte.",
      ];
      for (const pages of [
        [[...start, `${label}: ${value}`, ...end]],
        [[...start, label, value, ...end]],
        [
          [...start, label],
          [value, ...end],
        ],
      ]) {
        const { result, text, before, input } = await check(pages);
        expect(
          await extractDocument(
            input("MarkerX", "ChangedPerson"),
            tuDresdenExtractionProfile,
          ),
        ).toEqual(result);
        expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
        expect(result.qualityReport.needsReview).toBe(true);
        expect(JSON.stringify([result, text])).not.toContain(
          "teach the module.",
        );
        if (value === "SYN43") {
          expect(result.qualityReport.reasons).toContain(
            "doubtful:code:multiple_course_codes",
          );
          expect(Object.values(result.fields).flat().filter(Boolean)).toEqual(
            [],
          );
          expect(result.fragments).toEqual([]);
        } else {
          expect(result.fields.contents).toBe(topic[1]);
          expect(
            result.fragments.filter((f) => f.field === "contents"),
          ).toMatchObject([
            {
              text: topic[1],
              locator: {
                page: 1,
                section: "Inhalte",
                startOffset: 0,
                endOffset: 32,
              },
            },
          ]);
          expect(result.fields).toMatchObject({
            title: "Testmodul",
            code: "SYN42",
            credits: { value: "4", system: "CP" },
            learningOutcomes: null,
          });
        }
      }
    },
  );

  it.each([
    "Module number",
    "Module code",
    "Modulnummer",
    "Module name",
    "Modulname",
  ])("guards a bare predicate across a displaced cell %s", async (label) => {
    const value = label.endsWith("name") ? "Fictional Systems" : "SYN42";
    for (const pages of [
      [["MarkerX will", label, value, "teach the module."]],
      [
        ["MarkerX will", label],
        [value, "teach the module."],
      ],
      [
        ["Module name: MarkerX and", label],
        [value, "Modulname", "PrivateX are the lecturers."],
      ],
    ]) {
      const { result, text } = await check(pages);
      expect(JSON.stringify([result, text])).not.toContain("teach the module.");
    }
  });

  it.each(
    [
      ["Module name: Fictional Systems"],
      ["Module name", "Fictional Systems"],
      ["Modulname: Fictional Systems"],
      ["Module frequency: Winter", "Credit points: 4"],
      ["Modulname: Testmodul"],
    ].map((rows) => ({ rows })),
  )(
    "preserves a self-contained cell before a displaced cell $rows",
    async ({ rows }) => {
      for (const [field, label, value] of [
        ["period", "Semester", "Winter"],
        ["title", "Module name", "Fictional Systems"],
      ] as const) {
        const { result } = await check([
          [
            "Module number: SYN42",
            `${label}: ${value}`,
            ...rows,
            "Inhalte",
            "MarkerX teaches this course.",
            ...topic,
          ],
        ]);
        expect(result.fields[field]).toBe(value);
        expect(result.fragments.filter((f) => f.field === field)).toMatchObject(
          [{ text: value, locator: { page: 1 } }],
        );
      }
    },
  );

  it.each(["Module number", "Module code"])(
    "recognizes a repeated page-leading value of %s in a displaced cell",
    async (label) => {
      await check([
        ["MarkerX will", `${label}: SYN42`],
        ["SYN42", "teach the module."],
      ]);
    },
  );

  it("preserves source order for a displaced cell with two certified titles", async () => {
    for (const [first, second, title, offset] of [
      [
        "Module name: Fictional Systems",
        "Modulname: Testmodul",
        "Fictional Systems",
        34,
      ],
      [
        "Modulname: Testmodul",
        "Module name: Fictional Systems",
        "Testmodul",
        0,
      ],
    ] as const) {
      const { result } = await check([
        ["Module number: SYN42", first],
        [
          "Modulnummer: SYN42",
          second,
          "Inhalte",
          "MarkerX is the lecturer.",
          ...topic,
        ],
      ]);
      expect(result.fields.title).toBe(title);
      expect(result.fragments.filter((f) => f.field === "title")).toMatchObject(
        [
          {
            text: title,
            locator: {
              page: 1,
              startOffset: offset,
              endOffset: offset + title.length,
            },
          },
        ],
      );
    }
  });

  it.each(["except in 2032.", "but only in 2032."])(
    "retains period qualifications following a displaced cell %s",
    async (exception) => {
      const { result } = await check([
        [
          "Module frequency: Winter",
          "Credit points: 4",
          exception,
          "Inhalte",
          "MarkerX teaches this course.",
          ...topic,
        ],
      ]);
      expect(result.fields.period).not.toBe("Winter");
      if (result.fields.period)
        expect(result.fields.period).toContain(exception);
      else expect(result.qualityReport.needsReview).toBe(true);
    },
  );

  it.each(
    [
      ["Module name: Advanced", "Topics"],
      ["Module name", "Advanced", "Topics"],
      ["Module name: New Topics", "Modulname: Verteiltes Rechnen"],
      ["Modulname", "Verteiltes Rechnen", "Module name", "Machine Learning"],
    ].map((cells) => ({ cells })),
  )(
    "guards a run of displaced cells and title continuations $cells",
    async ({ cells }) => {
      for (const [first, last] of [
        [["MarkerX will"], ["teach the module."]],
        [["Module name: MarkerX, Ph."], ["Modulname", "D, is the lecturer."]],
        [
          ["Modulname", "MarkerX ist"],
          ["Module name", "der Dozent."],
        ],
      ] as const) {
        const { result, input } = await check([
          [...germanHeader, ...first, ...cells],
          [...last],
        ]);
        expect(
          await extractDocument(
            input("MarkerX", "ChangedPerson"),
            tuDresdenExtractionProfile,
          ),
        ).toEqual(result);
        expect(result.fields.contents).toBe(syllabus);
        expect(result.qualityReport.needsReview).toBe(true);
      }
    },
  );

  it("withholds a repeated code with indistinguishable literal coordinates", async () => {
    const { result } = await check([
      [
        ...germanHeader,
        "MarkerX will",
        "Modulnummer: SYN42",
        "Qualifikationsziele",
        "teach the module.",
      ],
    ]);
    expect(result.fields.code).toBeNull();
    expect(result.qualityReport.reasons).toContain(
      "doubtful:code:unlocatable_evidence",
    );
    expect(result.fields.contents).toBe(syllabus);
    expect(result.fragments.filter((f) => f.field === "code")).toEqual([]);
  });

  it.each([
    ["Module name", "Fictional Systems", "II"],
    ["Module name", "Fictional Systems", "and Models"],
    ["Module name", "Fictional Systems", "Laboratory"],
    ["Module name", "Advanced", "Topics 2"],
    ["Modulname", "Modul", "II"],
    ["Modulname", "Testmodul", "II"],
    ["Modulname", "Verteilte Systeme", "und Modelle"],
    ["Credit points", "4", ""],
    ["Semester", "Winter", ""],
    ["Module frequency", "Winter", ""],
  ])(
    "closes the whole displaced column %s / %s / %s before citing",
    async (label, head, tail) => {
      const [agent, predicate] =
        label === "Modulname"
          ? (["MarkerX ist", "der Dozent."] as const)
          : (["MarkerX will", "teach the module."] as const);
      const value = [head, tail].filter(Boolean);
      const first = [
        "Modulnummer: SYN42",
        "Modulname: Testmodul",
        ...topic,
        agent,
      ];
      const last = [
        "Qualifikationsziele",
        predicate,
        "Leistungspunkte: 4 Leistungspunkte.",
      ];
      for (const pages of [
        [[...first, label, value.join(" "), ...last]],
        [[...first, label, ...value, ...last]],
        [
          [...first, label],
          [...value, ...last],
        ],
        [
          [...first, label, head],
          [...value.slice(1), ...last],
        ],
      ]) {
        const { result, text, before, input } = await check(pages);
        expect(
          await extractDocument(
            input("MarkerX", "ChangedPerson"),
            tuDresdenExtractionProfile,
          ),
        ).toEqual(result);
        expect(JSON.stringify([result, text])).not.toContain(predicate);
        expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
        expect(result.qualityReport.needsReview).toBe(true);
        expect(result.fields).toMatchObject({
          title: "Testmodul",
          code: "SYN42",
          contents: topic[1],
          learningOutcomes: null,
          credits: { value: "4", system: "CP" },
        });
        expect(
          result.fragments.filter((f) => f.field === "contents"),
        ).toMatchObject([
          {
            text: topic[1],
            locator: {
              page: 1,
              section: "Inhalte",
              startOffset: 0,
              endOffset: 32,
            },
          },
        ]);
        expect(
          result.fragments.filter((f) => f.field === "title"),
        ).toMatchObject([
          {
            text: "Testmodul",
            locator: {
              page: 1,
              section: "Modulname",
              startOffset: 0,
              endOffset: 9,
            },
          },
        ]);
      }
      await check([[agent, label, ...value, predicate]]);
    },
  );

  it.each([
    {
      agent: "MarkerX will",
      predicate: "teach the module.",
      cell: ["Module name", "Fictional Systems", "II"],
    },
    {
      agent: "MarkerX will",
      predicate: "teach this course.",
      cell: ["Credit points", "4"],
    },
    {
      agent: "MarkerX will",
      predicate: "teach the module.",
      cell: ["ECTS", "4"],
    },
    {
      agent: "MarkerX ist",
      predicate: "der Dozent.",
      cell: ["Modulname", "Modul", "II"],
    },
    {
      agent: "MarkerX ist",
      predicate: "der Dozent.",
      cell: ["Semester", "Winter"],
    },
    {
      agent: "MarkerX and PrivateX are",
      predicate: "the responsible lecturers.",
      cell: ["Module name", "Fictional Systems", "II"],
    },
    {
      agent: "MarkerX hält",
      predicate: "die Vorlesung.",
      cell: ["Module number", "SYN42"],
    },
  ])(
    "tracks complete attribution edges through $cell and $predicate",
    async ({ agent, predicate, cell }) => {
      const lead = ["Modulnummer: SYN42", "Modulname: Testmodul", ...topic];
      const end = ["Leistungspunkte: 4 Leistungspunkte."];
      const words = predicate.split(" ");
      const subject = agent.split(" ");
      for (const rows of [
        [agent, ...cell, predicate],
        [...subject, ...cell, predicate],
        [agent, ...cell, ...words],
        [...subject, ...cell, ...words],
        [
          "Modulname",
          "Modul II",
          ...subject,
          ...cell,
          "Qualifikationsziele",
          ...words,
        ],
        ...words
          .slice(1)
          .map((_, i) => [
            agent,
            ...cell,
            words.slice(0, i + 1).join(" "),
            words.slice(i + 1).join(" "),
          ]),
      ]) {
        const { result, text, input } = await check([
          [...lead, ...rows, ...end],
        ]);
        expect(
          await extractDocument(
            input("MarkerX", "ChangedPerson"),
            tuDresdenExtractionProfile,
          ),
        ).toEqual(result);
        expect(JSON.stringify([result, text])).not.toContain(predicate);
        expect(result.qualityReport.needsReview).toBe(true);
        expect(result.fields).toMatchObject({
          title: "Testmodul",
          contents: syllabus,
          learningOutcomes: null,
          credits: { value: "4" },
        });
        expect(
          result.fragments.filter((f) => f.field === "contents"),
        ).toMatchObject([
          {
            text: syllabus,
            locator: {
              page: 1,
              section: "Inhalte",
              startOffset: 0,
              endOffset: 32,
            },
          },
        ]);
      }
      const sequence = [...subject, ...cell, ...words];
      for (let i = 1; i < sequence.length; i++) {
        const { result } = await check([
          [...lead, ...sequence.slice(0, i)],
          [...sequence.slice(i), ...end],
        ]);
        expect(result.fields.title).toBe("Testmodul");
        expect(result.fields.contents).toBe(syllabus);
        expect(result.fields.learningOutcomes).toBeNull();
        expect(result.fields.credits?.value).toBe("4");
      }
      await check([[agent, ...cell, ...words]]);
    },
  );

  it.each(["Semester", "Frequency", "Module frequency"])(
    "guards complete attribution edges and period exceptions after %s",
    async (label) => {
      const opening = [
        "Modulnummer: SYN42",
        "Modulname: Testmodul",
        ...topic,
        `${label}: Winter`,
      ];
      const staff = ["Inhalte", "MarkerX teaches this course.", ...topic];
      for (const credit of ["Credit points: 4", "ECTS: 4"])
        for (const rest of [
          [],
          ["except in 2032."],
          ["Qualifikationsziele", "except in 2032."],
          ["Qualifikationsziele", "but only", "in 2032."],
        ]) {
          const last = [credit, ...rest, ...staff];
          for (const pages of [[[...opening, ...last]], [opening, last]]) {
            const { result } = await check(pages);
            const citations = result.fragments.filter(
              (f) => f.field === "period",
            );
            if (!rest.length) {
              expect(result.fields.period).toBe("Winter");
              expect(citations.map((c) => c.text)).toEqual(["Winter"]);
            } else if (result.fields.period) {
              expect(result.fields.period).toContain("2032");
              expect(citations.map((c) => c.text)).toEqual([
                result.fields.period,
              ]);
            } else {
              expect(result.qualityReport.reasons).toContain(
                "doubtful:period:unlocatable_evidence",
              );
              expect(citations).toEqual([]);
            }
            expect(result.fields.contents).toContain(syllabus);
            expect(
              result.fragments.some(
                (f) =>
                  f.field === "contents" &&
                  f.text === syllabus &&
                  f.locator.page === 1,
              ),
            ).toBe(true);
            expect(result.fields.credits?.value).toBe("4");
            expect(result.fields.title).toBe("Testmodul");
          }
        }
    },
  );

  it.each(
    [
      [],
      ["MarkerX is the responsible lecturer."],
      ["MarkerX", "PrivateX is the lecturer."],
    ].map((rows) => ({ rows })),
  )(
    "anchors period before repeated content and complete attribution edges $rows",
    async ({ rows }) => {
      const input = [
        "Modulnummer: SYN42",
        "Modulname: Testmodul",
        "Leistungspunkte und Noten: 6 Leistungspunkte",
        ...topic,
        "Semester: Winter",
        ...topic,
        ...rows,
        ...(rows.length ? topic : []),
      ];
      const result = rows.length
        ? (await check([input])).result
        : await extractDocument(
            { ...source, bytes: buildSyntheticPdf({ pages: [input] }) },
            tuDresdenExtractionProfile,
          );
      expect(result.fields.period).toBe("Winter");
      expect(
        result.fragments.filter((f) => f.field === "period"),
      ).toMatchObject([
        {
          text: "Winter",
          locator: {
            page: 1,
            section: "Inhalte",
            startOffset: 43,
            endOffset: 49,
          },
        },
      ]);
      expect(result.fields.contents).toBe(syllabus);
    },
  );

  it.each(["Semester", "Frequency"])(
    "ends the syllabus at a whole displaced column for %s without moving the period",
    async (label) => {
      const first = [
        "Modulnummer: SYN42",
        "Modulname: Testmodul",
        ...topic,
        `${label}: Winter`,
      ];
      const last = [
        "Credit points: 4",
        "Qualifikationsziele",
        "MarkerX will teach the module.",
      ];
      for (const pages of [[[...first, ...last]], [first, last]]) {
        const { result } = await check(pages);
        expect(result.fields.contents).toBe(topic[1]);
        expect(result.fields.period).toBe("Winter");
        expect(
          result.fragments.filter((f) => f.field === "contents"),
        ).toMatchObject([
          {
            text: topic[1],
            locator: {
              page: 1,
              section: "Inhalte",
              startOffset: 0,
              endOffset: 32,
            },
          },
        ]);
        const startOffset = syllabus.length + 1 + label.length + 2;
        expect(
          result.fragments.filter((f) => f.field === "period"),
        ).toMatchObject([
          {
            text: "Winter",
            locator: {
              page: 1,
              section: "Inhalte",
              startOffset,
              endOffset: startOffset + 6,
            },
          },
        ]);
      }
    },
  );

  it.each(["except in 2032.", "but only in 2032."])(
    "guards a qualification after a whole displaced column and a page break %s",
    async (condition) => {
      for (const rows of [
        ["Credit points: 4", condition],
        ["Credit points: 4", "Qualifikationsziele", condition],
      ]) {
        const { result } = await check([
          [...topic, "Semester: Winter"],
          [...rows, "Inhalte", "MarkerX teaches this course."],
        ]);
        expect(result.fields.period).toBeNull();
        expect(result.qualityReport.reasons).toContain(
          "doubtful:period:unlocatable_evidence",
        );
        expect(result.fragments.filter((f) => f.field === "period")).toEqual(
          [],
        );
      }
    },
  );

  it.each(["Credit points: 4", "ECTS: 4"])(
    "distinguishes the whole displaced column before a complete subject after %s",
    async (credit) => {
      for (const extra of [[], ["except in 2032."]]) {
        const { result } = await check([
          [
            "Module frequency: Winter",
            credit,
            ...extra,
            "Inhalte",
            "MarkerX teaches this course.",
            ...topic,
          ],
        ]);
        const period = extra.length
          ? ["Winter", credit, ...extra].join("\n")
          : "Winter";
        expect(result.fields.period).toBe(period);
        expect(result.fields.credits?.value).toBe("4");
        expect(result.fields.contents).toBe(topic[1]);
        expect(
          result.fragments.filter((f) => f.field === "period"),
        ).toMatchObject([
          {
            text: period,
            locator: {
              page: 1,
              section: "Module frequency",
              startOffset: 0,
              endOffset: period.length,
            },
          },
        ]);
      }
    },
  );

  it.each(["SYN42", "SYN43"])(
    "guards the whole displaced column even when a contact interrupts %s",
    async (code) => {
      const prefix = [
        "Modulnummer: SYN42",
        "Modulname: Testmodul",
        ...topic,
        "MarkerX will",
        "Module number",
      ];
      const contact = "mask@example.test";
      const end = [
        code,
        "Qualifikationsziele",
        "teach the module.",
        "Leistungspunkte: 4 Leistungspunkte.",
      ];
      for (const pages of [
        [prefix, [contact, ...end]],
        [[...prefix, contact], end],
      ]) {
        const { result, text, input } = await check(pages);
        expect(
          await extractDocument(
            input("MarkerX", "ChangedPerson"),
            tuDresdenExtractionProfile,
          ),
        ).toEqual(result);
        expect(JSON.stringify([result, text])).not.toMatch(
          /mask@example|teach the module/,
        );
        expect(result.qualityReport.reasons).toContain(
          "doubtful:code:multiple_course_codes",
        );
        expect(Object.values(result.fields).flat().filter(Boolean)).toEqual([]);
        expect(result.fragments).toEqual([]);
      }
    },
  );

  it.each(["Inhalte", "Qualifikationsziele"])(
    "anchors identical titles separated by %s before the whole displaced column",
    async (heading) => {
      const { result } = await check([
        [
          "Modulnummer: SYN42",
          "Modulname: Testmodul",
          "Leistungspunkte: 6 Leistungspunkte.",
          ...topic,
          "Modulname: Testmodul",
          heading,
          "MarkerX is the responsible lecturer.",
          ...topic,
        ],
      ]);
      expect(result.fields.title).toBe("Testmodul");
      expect(result.fragments.filter((f) => f.field === "title")).toMatchObject(
        [
          {
            text: "Testmodul",
            locator: {
              page: 1,
              section: "Modulname",
              startOffset: 0,
              endOffset: 9,
            },
          },
        ],
      );
      expect(
        result.fragments.every((f) => !f.text.includes("Testmodul\nTestmodul")),
      ).toBe(true);
    },
  );

  it.each(["Fictional Systems", "Numerical Models", "Distributed Algorithms"])(
    "requires a new subject after the complete title %s",
    async (title) => {
      const first = ["Module number: SYN42", `Module name: ${title}`];
      for (const predicate of ["is the lecturer.", "hält die Vorlesung."]) {
        for (const agent of ["", "MarkerX "]) {
          const second = ["Inhalte", agent + predicate, ...topic];
          for (const pages of [[[...first, ...second]], [first, second]]) {
            const result = await extractDocument(
              { ...source, bytes: buildSyntheticPdf({ pages }) },
              tuDresdenExtractionProfile,
            );
            expect(result.fields.title).toBe(agent ? title : null);
            expect(
              result.fragments.filter((f) => f.field === "title"),
            ).toMatchObject(
              agent
                ? [
                    {
                      text: title,
                      locator: {
                        page: 1,
                        section: null,
                        startOffset: 34,
                        endOffset: 34 + title.length,
                      },
                    },
                  ]
                : [],
            );
            expect(JSON.stringify(result)).not.toContain("MarkerX");
            expect(result.fields.contents).toBe(topic[1]);
            expect(result.qualityReport.needsReview).toBe(true);
          }
        }
      }
    },
  );

  it.each(["Winter", "Summer"])(
    "checks the original %s frequency section before a separate subject",
    async (term) => {
      const first = [`Module frequency: ${term}`];
      for (const agent of ["", "MarkerX ", "MarkerX and PrivateX "]) {
        const second = [
          "Inhalte",
          agent +
            (agent.includes("and") ? "are the lecturers." : "is the lecturer."),
        ];
        for (const pages of [[[...first, ...second]], [first, second]]) {
          const result = await extractDocument(
            { ...source, bytes: buildSyntheticPdf({ pages }) },
            tuDresdenExtractionProfile,
          );
          expect(result.fields.period).toBe(agent ? term : null);
          expect(
            result.fragments.filter((f) => f.field === "period"),
          ).toMatchObject(
            agent
              ? [
                  {
                    text: term,
                    locator: {
                      page: 1,
                      section: "Module frequency",
                      startOffset: 0,
                      endOffset: term.length,
                    },
                  },
                ]
              : [],
          );
          expect(JSON.stringify(result)).not.toMatch(/MarkerX|PrivateX/);
          expect(result.qualityReport.needsReview).toBe(true);
        }
      }
    },
  );

  it.each(["Semester", "Module name"])(
    "withholds a split subject in %s even across a separate heading",
    async (label) => {
      const first = ["Module number: SYN42", `${label}: MarkerX, Ph.`];
      for (const second of [
        ["Modulname", "D, is the responsible lecturer."],
        ["Inhalte", "D hält die Vorlesung."],
      ]) {
        for (const pages of [[[...first, ...second]], [first, second]]) {
          const { result, before } = await check(pages);
          expect(result.fields.title).toBeNull();
          expect(result.fields.period).toBeNull();
          expect(result.qualityReport.needsReview).toBe(true);
          expect(before.normalizerVersion).toBe(
            `${normalizer.version}+partial`,
          );
        }
      }
    },
  );

  it.each([
    ["Modulname", "MarkerX is the lecturer."],
    ["Modulnummer: SYN42", "Modulname", "MarkerX is the lecturer."],
    [
      "Modulnummer: SYN42",
      "Modulname",
      "MarkerX, Ph.",
      "D, is the responsible lecturer.",
    ],
  ])(
    "retains the first intact title when the second cell contains only staff after %s",
    async (...end) => {
      const { result } = await check([[...header.slice(0, 2), ...end]]);
      expect(result.fields.title).toBe("Fictional Systems");
      expect(result.fragments.filter((f) => f.field === "title")).toMatchObject(
        [
          {
            text: "Fictional Systems",
            locator: { page: 1, section: null, startOffset: 34, endOffset: 51 },
          },
        ],
      );
    },
  );

  it.each(["Studierende testen Modelle.", "The module covers algorithms."])(
    "keeps academic prose as independent evidence rather than a second title in %s",
    async (activity) => {
      const pages = [
        [...header.slice(0, 2), "Modulnummer: SYN42", "Modulname", activity],
      ];
      const result = await extractDocument(
        { ...source, bytes: buildSyntheticPdf({ pages }) },
        tuDresdenExtractionProfile,
      );
      expect(result.fields.title).toBe("Fictional Systems");
      expect(
        result.fragments
          .filter((f) => f.field === "section")
          .map((f) => f.text),
      ).toContain(activity);
    },
  );

  it.each(["SYN81", "SYN82"])(
    "checks a withheld later declaration of %s against the retained course",
    async (second) => {
      const { result } = await check([
        [
          "Modulnummer: SYN81",
          "Modulname: Testmodul",
          "Leistungspunkte und Noten: 6 Leistungspunkte",
          ...topic,
          "Responsible lecturer",
          "MarkerX",
          `Modulnummer: ${second}`,
          "MarkerX",
        ],
      ]);
      if (second === "SYN81") {
        expect(result.fields).toMatchObject({
          code: "SYN81",
          title: "Testmodul",
          credits: { value: "6" },
          contents: syllabus,
        });
        expect(
          result.fragments.filter((f) => f.field === "code"),
        ).toMatchObject([
          {
            text: "SYN81",
            locator: {
              page: 1,
              section: "Modulnummer",
              startOffset: 0,
              endOffset: 5,
            },
          },
        ]);
      } else {
        expect(result.qualityReport.reasons).toContain(
          "doubtful:code:multiple_course_codes",
        );
        expect(Object.values(result.fields).flat().filter(Boolean)).toEqual([]);
        expect(result.fragments).toEqual([]);
      }
    },
  );

  const activitySentence = "Studierende testen Modelle.";
  const titleCases = [
    "MarkerX is the lecturer.",
    "MarkerX ist der Dozent.",
  ].flatMap((role) =>
    [false, true].flatMap((page) =>
      [false, true].map((withFrequency) => ({ role, page, withFrequency })),
    ),
  );

  it.each(titleCases)(
    "anchors a repeated title before $role (page $page, frequency $withFrequency)",
    async ({ role, page, withFrequency }) => {
      const prefix = [
        ...header,
        ...staff,
        ...topic,
        ...(withFrequency
          ? ["Module frequency", "The module is offered every semester."]
          : []),
        "Modulnummer: SYN42",
        "Modulname: Testmodul",
      ];
      const next = [page ? "Module name" : "Modulname", role, activitySentence];
      const { result, text } = await check(
        page ? [prefix, next] : [[...prefix, ...next]],
      );
      expect(result.fields.title).toBe("Testmodul");
      expect(result.fragments.filter((f) => f.field === "title")).toMatchObject(
        [
          {
            text: "Testmodul",
            locator: {
              page: 1,
              section: "Modulname",
              startOffset: 0,
              endOffset: 9,
            },
          },
        ],
      );
      expect(result.fields.contents).toContain(
        "Das Modul behandelt Algorithmen.",
      );
      expect(text).toContain(activitySentence);
    },
  );

  it.each(["MarkerX is the lecturer.", "MarkerX ist der Dozent."])(
    "does not promote prose after a detached title and %s",
    async (role) => {
      const { result, text, before } = await check([
        ["Modulnummer: SYN42", "Modulname", role, activitySentence],
      ]);
      expect(result.fields.title).toBeNull();
      expect(result.fragments.some((f) => f.field === "title")).toBe(false);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:title:unlocatable_evidence",
      );
      expect(text).toContain(activitySentence);
      expect(before.normalizerVersion).toBe(`${normalizer.version}+partial`);
    },
  );

  it.each([
    ["Modulname: Testmodul", "Modulname", "Testmodul"],
    ["Modulname", "Testmodul"],
    ["Modulname: Testmodul"],
  ])("anchors a complete title under its own heading %s", async (...rows) => {
    const input = {
      ...source,
      bytes: buildSyntheticPdf({
        pages: [["Modulnummer: SYN42", ...rows, ...topic]],
      }),
    };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.title).toBe("Testmodul");
    const quote = result.fragments.find((f) => f.field === "title");
    expect(quote).toMatchObject({
      text: "Testmodul",
      locator: { page: 1, section: "Modulname", startOffset: 0, endOffset: 9 },
    });
    expect(
      result.document.sections.filter(
        (s) =>
          s.page === 1 &&
          s.heading === "Modulname" &&
          s.text.slice(0, 9) === "Testmodul",
      ),
    ).toHaveLength(1);
  });

  it("anchors a complete title across an empty page boundary", async () => {
    const input = {
      ...source,
      bytes: buildSyntheticPdf({
        pages: [
          ["Modulnummer: SYN42", "Modulname"],
          ["Testmodul", ...topic],
        ],
      }),
    };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.title).toBe("Testmodul");
    expect(result.fragments.find((f) => f.field === "title")).toMatchObject({
      text: "Testmodul",
      locator: { page: 2, section: "Modulname", startOffset: 0, endOffset: 9 },
    });
  });

  it("anchors a literal multiline title and retains an independent topic", async () => {
    const lines = ["Modelle und", "Algorithmen"];
    const { result } = await check([
      [
        "Modulnummer: SYN42",
        "Modulname",
        ...lines,
        ...topic,
        "MarkerX ist der Dozent.",
      ],
    ]);
    expect(result.fields.title).toBe(lines.join("\n"));
    expect(result.fragments.filter((f) => f.field === "title")).toMatchObject([
      {
        text: lines.join("\n"),
        locator: {
          page: 1,
          section: "Modulname",
          startOffset: 0,
          endOffset: lines.join("\n").length,
        },
      },
    ]);
    expect(result.fields.contents).toBe("Das Modul behandelt Algorithmen.");
  });

  it("keeps academic text without an agent or a teaching predicate", async () => {
    const topic = "The module teaches algorithms.";
    const outcome = "By the end of the course, students can test models.";
    const input = {
      ...source,
      bytes: buildSyntheticPdf({
        pages: [
          [...header, topic],
          ["Qualifikationsziele", outcome],
        ],
      }),
    };
    const text = await normalizer.normalize(input);
    expect(text).toContain(topic);
    expect(text).toContain(outcome);
  });

  it.each(["Lehr- und Lernformen", "Workload", "Qualifikationsziele"])(
    "detects a detached teaching agent after %s",
    async (heading) => {
      await check([
        [...header, "Content", "The module is taught"],
        [heading, "by MarkerX."],
      ]);
      await check([
        [...header, "Inhalte", "Die Vorlesung wird um 10:30 Uhr"],
        [heading, "von Dr. MarkerX gehalten."],
      ]);
    },
  );
});
