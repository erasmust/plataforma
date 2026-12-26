import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { buildSyntheticPdf } from "../../extraction/test-pdf.ts";
import { pazmanyConnector, pazmanyExtractionProfile } from "./pazmany.ts";

const course = [
  "SUBJECT NAME: Taller",
  "SUBJECT CODE: X-SYN-A",
  "SEMESTER: SPRING",
];
const description = "COURSE DESCRIPTION: Evidencia.";

function extract(...declarations: string[]) {
  return extractPages([[...course, ...declarations, description]]);
}

function extractPages(pages: string[][]) {
  return extractDocument(
    { bytes: buildSyntheticPdf({ pages }) },
    pazmanyExtractionProfile,
  );
}

function normalize(pages: string[][]) {
  return pazmanyConnector.normalizer.normalize({
    bytes: buildSyntheticPdf({ pages }),
    contentType: "application/pdf",
    url: "https://example.test/guide.pdf",
  });
}

describe("FU-06 · single-course PDF credits", () => {
  const credit = "ECTS CREDIT VALUE: 3";
  const shortCredit = "ECTS CREDITS 3";
  const hidden = "ECTS CREDIT VALUE: 4 LECTURER: FICTICIO";

  type Layout = (a: string, b: string) => string[][];
  const layouts: [string, Layout][] = [
    ["single title", (a, b) => [[a, ...course, b, description]]],
    [
      "heading",
      (a, b) => [[...course, a, "COURSE DESCRIPTION", "Evidencia.", b]],
    ],
    [
      "semester",
      (a, b) => [
        [...course.slice(0, 2), a, ...course.slice(2), b, description],
      ],
    ],
    [
      "code",
      (a, b) => [
        [
          ...course.slice(0, 1),
          a,
          ...course.slice(1, 2),
          b,
          ...course.slice(2),
          description,
        ],
      ],
    ],
    [
      "third page",
      (a, b) => [[...course, a], ["ASSESSMENT TYPE EXAM"], [b, description]],
    ],
    ["blank page", (a, b) => [[...course, a], [], [b, description]]],
    [
      "directory gap",
      (a, b) => [
        ...Array.from({ length: 9 }, () => []),
        [...course, a],
        ["DIRECTORIO FICTICIO"],
        ["DIRECTORIO FICTICIO"],
        [b, description],
      ],
    ],
  ];
  it.each(layouts)(
    "compares declarations in both orders across a %s",
    async (_label, render) => {
      for (const hiddenFirst of [true, false]) {
        const input = (row: string) =>
          hiddenFirst ? render(row, shortCredit) : render(shortCredit, row);
        const result = await extractPages(input(hidden));
        const text = await normalize(input(hidden));
        expect(result.fields.credits).toBeNull();
        expect(result.qualityReport.needsReview).toBe(true);
        expect(result.qualityReport.doubtfulFields).toContainEqual({
          field: "credits",
          reason: "unparseable_credits",
        });
        expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
        expect(JSON.stringify(result) + text).not.toMatch(
          /FICTICIO|LECTURER|CREDIT VALUE: 4/,
        );
        expect(text).not.toBe(
          await normalize(input("").map((page) => page.filter(Boolean))),
        );
        expect(text).toBe(
          await normalize(input(hidden.replace("FICTICIO", "OTRO"))),
        );
      }
    },
  );

  it("preserves the order of lost and intact declarations without recording the removed row", async () => {
    const pages = (...rows: string[]) => [[...course, ...rows, description]];
    const before = await normalize(pages(hidden, credit, credit));
    const between = await normalize(pages(credit, hidden, credit));
    const after = await normalize(pages(credit, credit, hidden));
    expect(new Set([before, between, after]).size).toBe(3);
    for (const rows of [
      [hidden, credit, credit],
      [credit, hidden, credit],
      [credit, credit, hidden],
    ]) {
      const result = await extract(...rows);
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
    }
  });

  it("keeps physical continuation flags independent of a lost declaration in AR-13", async () => {
    const pages = (...rows: string[]) => [
      [...course, credit, ...rows, description],
    ];
    const flags = async (...rows: string[]) => {
      const text = await normalize(pages(...rows));
      expect.assert(text);
      const section = JSON.parse(text.split("\n")[0] ?? "[]");
      return section[4][course.length];
    };
    expect(await flags(hidden)).toEqual([true, false]);
    expect(await flags("/ 4 CFU LECTURER: FICTICIO", hidden)).toEqual([
      true,
      true,
    ]);
    expect(await normalize(pages(hidden))).toBe(
      await normalize(pages(hidden.replace("4", "8"))),
    );
    expect(await normalize(pages(hidden))).not.toBe(await normalize(pages()));
  });

  it.each([
    "+ 4 ECTS (ELECTIVE)",
    "+ 4 / 3 ECTS (ELECTIVE)",
    "or 4 ECTS (ELECTIVE)",
    "or 4 ECTS for the optional track",
    "and 4 ECTS (optional track)",
  ])(
    "retains annotated explicit declarations in either order: %s",
    async (value) => {
      const line = `ECTS CREDIT VALUE ${value}`;
      for (const annotatedFirst of [true, false]) {
        const result = await extractPages([
          [...course, annotatedFirst ? line : credit],
          [annotatedFirst ? credit : line, description],
        ]);
        expect(result.fields.credits).toBeNull();
        expect(result.qualityReport.needsReview).toBe(true);
        expect(
          result.fragments
            .filter((f) => f.field === "credits")
            .map((f) => [f.text, f.locator.page]),
        ).toEqual(
          annotatedFirst
            ? [
                [value, 1],
                ["3", 2],
              ]
            : [
                ["3", 1],
                [value, 2],
              ],
        );
      }
    },
  );

  it.each([
    "ECTS credit value is listed in the annex.",
    "The ECTS credit value is listed in the annex.",
    "ECTS CREDIT VALUE DEPENDS ON 2 PROJECTS.",
    "ects credit value and 40 study hours appear in the summary.",
    "ECTS CREDIT VALUE and 4 lab sessions per (1 ECTS credit or 2 ECTS credits)",
    "ECTS CREDIT VALUE and 4 lab sessions (per 1 ECTS credit or 2 ECTS credits)",
    "ECTS credit value - pending confirmation (see annex).",
    "ECTS credit value or TBD [elective] is printed on the form.",
  ])(
    "keeps the original credit span with visible or removed prose: %s",
    async (prose) => {
      const rows = [...course, credit, "COURSE DESCRIPTION", "Evidencia."];
      const startOffset = [...course, credit].join("\n").lastIndexOf("3");
      const clean = await normalize([rows]);
      expect.assert(clean);
      for (const removed of [false, true]) {
        const line = removed ? `${prose} LECTURER: FICTICIO` : prose;
        const pages = [[...rows, line]];
        const result = await extractPages(pages);
        expect(result.fields.credits).toMatchObject({
          value: "3",
          system: "ECTS",
        });
        expect(result.qualityReport.needsReview).toBe(false);
        expect(
          result.fragments.filter((f) => f.field === "credits"),
        ).toMatchObject([
          {
            text: "3",
            locator: {
              page: 1,
              section: null,
              startOffset,
              endOffset: startOffset + 1,
            },
          },
        ]);
        if (removed) {
          expect(JSON.stringify(result)).not.toContain("FICTICIO");
          expect(await normalize(pages)).toBe(clean);
        } else {
          expect(result.fields.contents).toContain(prose);
        }
      }
    },
  );

  it("recognizes complete pending values across operators and annotations", () => {
    const pattern = pazmanyExtractionProfile.pdfCreditRows?.declaration;
    expect.assert(pattern);
    // The synthetic PDF's WinAnsi font cannot encode every dash and operator.
    const operators = [
      "",
      ..."-‐‑‒–—−/=~∼…±≥≤≈×÷*<>+&",
      "<=",
      ">=",
      "or",
      "and",
      "to",
      "bis",
      "oder",
      "und",
    ];
    for (const operator of operators) {
      for (const marker of [
        "TBD",
        "TBA.",
        "N/A",
        "not available",
        "pending",
        "?",
      ]) {
        for (const note of ["", " (elective)", " [optional]."]) {
          const value = (operator ? `${operator} ` : "") + marker + note;
          const line = `ECTS CREDIT VALUE ${value}`;
          expect(pattern.test(line), line).toBe(true);
          expect(pattern.test(line.toLowerCase()), line.toLowerCase()).toBe(
            true,
          );
        }
      }
    }
  });

  it("requires a complete trailing note before treating prose as pending", () => {
    const pattern = pazmanyExtractionProfile.pdfCreditRows?.declaration;
    expect.assert(pattern);
    for (const value of [
      `- TBD (${"x".repeat(20_000)}`,
      `or unknown [${"x".repeat(20_000)}] in the annex.`,
      `+ ${"?".repeat(20_000)} in the annex.`,
    ]) {
      expect(pattern.test(`ECTS CREDIT VALUE ${value}`)).toBe(false);
    }
  });

  it("bounds coordinated credit units by words and the current sentence", () => {
    const rules = pazmanyExtractionProfile.pdfCreditRows;
    expect.assert(rules);
    const continued = (line: string) =>
      rules.continuations.some((pattern) => pattern.test(line));
    for (const unit of [
      "ECTS",
      "credits",
      "credit points",
      "CFU",
      "LP",
      "CP",
      "hp",
      "CATS",
      "Leistungspunkte",
      "högskolepoäng",
    ]) {
      const start = "and 4-6 hours or (−2.5 extra (optional) regional ";
      expect(continued(`${start}${unit}) for another track`), unit).toBe(true);
      const rate = `and 4 activities per ${unit}`;
      expect(continued(rate), unit).toBe(false);
      expect(continued(`and 4 sessions (per ${unit})`), unit).toBe(false);
      expect(continued(`and 4 (per term) ${unit}`), unit).toBe(true);
      expect(continued(`and 4 [for exchange] local ${unit}`), unit).toBe(true);
      expect(continued(`${rate} or 2 foreign performance ${unit}`), unit).toBe(
        true,
      );
      expect(continued(`${start}non${unit})`), unit).toBe(false);
      // Alter the unit itself. "credit" alone still counts before "points".
      const extended = unit.replace(/^\S+/, "$&é");
      expect(continued(`${start}${extended})`), unit).toBe(false);
    }
    const qualifiers = "(optional) local ".repeat(2_000);
    for (const sign of "-‐‑‒–—−/=~∼…±≥≤≈×÷*<>+&") {
      expect(continued(`and 4 ${sign} local credits`), sign).toBe(true);
      expect(continued(`and 4 ${sign} (regional, optional) CP`), sign).toBe(
        true,
      );
    }
    expect(continued(`or +4 ${qualifiers}CP`)).toBe(true);
    expect(continued(`or +4 ${qualifiers}CPD`)).toBe(false);
    expect(
      continued(`and 40 hours${" or 4 hours".repeat(2_000)}. or 4 CP`),
    ).toBe(false);
  });

  it("checks the same coordinated operands after a full label and on a new row", () => {
    const rules = pazmanyExtractionProfile.pdfCreditRows;
    expect.assert(rules);
    for (const [phrase, alternative] of [
      ["4 (optional for exchange) local credits", true],
      ["4 (optional; for exchange) local credits", true],
      ["4 [optional (local. for exchange); per term] (CP)", true],
      ["4 (optional [for exchange!]) credits", true],
      ["4 (optional; for exchange) hours", false],
      ["4 (optional; see credits in the annex) hours", false],
      ["4 [optional?] CPD. Or 2 CP", false],
      ["4 sessions (per 1 ECTS credit; optional) per term", false],
      ["4 sessions per (1 ECTS credit or 2 ECTS credits)", false],
      ["4 sessions (per 1 ECTS credit or 2 ECTS credits)", false],
      ["4 sessions [per 1–2 ECTS credits or (3 CP)]", false],
      ["4 sessions (per 1 CP or [2 LP and (3 CFU)]) or 2 hours", false],
      ["4 sessions (per 1 CP or 2 LP) or 3 CFU", true],
      ["4 hours [per 1 CP or 2 LP] (or 3 CFU)", true],
      ["4 hours per [1 CP or 2 LP] (or 3 CFU)", true],
      ["4 sessions per [1 CP or 2 LP] (or 3 hours)", false],
      ["4 sessions (per 1 CP) or 2 ECTS credits", true],
      ["4 sessions (per 1 CP or 2 hours or 3 CFU", true],
      ["4 sessions [per 1 CP or 2 LP)", true],
      ["4 sessions [for each 1 CP or (2 LP and 3 CFU)]", false],
      ["4 sessions [for each 1 or 2 CP]", false],
      ["4 hours (for every +1 CP or 2 LP)", false],
      ["4 hours (for every 1 CP or 2 LP) or 3 CFU", true],
      ["4 days (for 1 CP or 2 LP)", false],
      ["4 days for (local credit or 2 LP)", false],
      ["[4 sessions for (local credit or 2 LP)]", false],
      ["(4 sessions for [local credit or 2 LP])", false],
      ["[4 sessions for ((local credit) or 2 LP)]", false],
      ["[4 sessions for ((local credit) or 2 LP) or 3 CFU]", true],
      ["4 sessions (for (local credit) or 2 LP)", false],
      ["4 sessions (for (exchange; optional) or 2 LP)", true],
      ["[4 sessions for (local credit or 2 LP) or 3 CFU]", true],
      ["[4 sessions for (local credit or 2 LP)] or 3 CFU", true],
      ["4 days (for local credit or 2 LP)", false],
      ["4 days (for exchange or 2 CP)", true],
      ["4 hours (for exchange or 2 sessions per 1 CP or 3 CFU)", true],
      ["4 hours (for exchange or 2 sessions/1 CP or 3 CFU)", true],
      ["4 sessions (/1 ECTS credit or 2 ECTS credits)", false],
      ["4 sessions [/1 CP or (2 LP)] / (+3 CFU)", true],
      ["4 sessions ( / 1 ECTS credit or 2 ECTS credits)", true],
      ["(4 sessions per 1 CP or 2 LP)", true],
      ["[4 sessions/1 CP or 2 LP]", true],
      ["(4 sessions [per 1 CP or 2 LP] or 3 CFU)", true],
      ["(4 sessions [per 1 CP or 2 LP])", false],
      ["[4 sessions (per 1 CP or 2 LP)]", false],
      ["(4 sessions per 1 CP)", false],
      ["[4 sessions/1 CP]", false],
      ["(4 ECTS per term)", true],
      ["4 (per 1 term or 2 terms) local credits", true],
      ["4 sessions per (1 ECTS credit) or 2 ECTS credits", true],
      ["4 sessions per (1 CP or 2 LP) or 2 hours or 3 CFU", true],
      ["4 sessions per (1 CP or 2 LP) or 2 hours per [3 CP or 4 LP]", false],
      ["4 sessions for each [1 CP or (2 LP and 3 CFU)]", false],
      ["4 sessions/(1–2 ECTS credits / 3 CP) or 2 hours", false],
      ["4 sessions per (1 CP or [2 LP; 3 CFU]) / (+2 local credits)", true],
      ["4 sessions per (1 CP or 2 LP). Or 3 CFU", false],
      ["(4 sessions per [1 CP or 2 LP]; optional) or 3 CFU", true],
      ["4 sessions per (1 CP or 2 LP", true],
      ["4 sessions per (1 CP or 2 LP]", true],
      ["4 sessions per (1 CP or 2 hours", false],
      ["4 sessions per (1 CP or 2 hours or 3 CFU", true],
      ["4 sessions per [1 CP or 2 LP) and 3 CFU", true],
      ["4 sessions per (1 CP. Or 3 CFU", false],
      ["4 [optional per semester] (local credits)", true],
      ["4 (local credits) per term", true],
      ["4 lab sessions/1 ECTS credit", false],
      ["4 lab sessions / ECTS credit", false],
      ["4 lab sessions /1–2 local credits", false],
      ["4 lab sessions per +1 ECTS credit", false],
      ["4 lab sessions/(+1 ECTS credit) or 2 CP", true],
      ["4 lab sessions per 1 - 2 (ECTS credits) / 3 CP", true],
      ["4 lab sessions per 1–2 ECTS credits", false],
      ["4 lab sessions (per 1–2 ECTS credits)", false],
      ["4 lab sessions/1–2 (ECTS credits) or 2 (transferable CP)", true],
      ["4 lab sessions per 1–2 ECTS credits. Or 2 CP.", false],
    ] as const) {
      for (const prefix of ["and ", "and 40 study hours or "]) {
        const row = prefix + phrase;
        const label = "ECTS CREDIT VALUE";
        const line = `${label} (elective) ${row}`;
        const declaration = rules.declaration.exec(line);
        expect(rules.declaration.test(line), row).toBe(alternative);
        expect(declaration?.[0], row).toBe(alternative ? label : undefined);
        expect(
          rules.continuations.some((pattern) => pattern.test(row)),
          row,
        ).toBe(alternative);
        expect(
          rules.continuations.some((pattern) => pattern.exec(row)),
          row,
        ).toBe(alternative);
      }
    }
  });

  it.each([
    ["(4 for 1 term)", true],
    ["(4 per term)", true],
    ["[4 for every semester]", true],
    ["[4 (for 2 weeks)]", true],
    ["(4 for 1 day)", true],
    ["(4 due within 2 days per term)", true],
    ["[4 (optional sessions) per term]", true],
    ["[4 (lab) 2 sessions per credit]", true],
    ["[4 (lab or 2) sessions per credit]", true],
    ["[4 (ECTS) sessions per credit]", true],
    ["[4 (for exchange) sessions per credit]", true],
    ["[4 (term) sessions per credit]", true],
    ["(4 lab - based sessions per credit)", true],
    ["(4 lab-or-other sessions per credit)", true],
    ["(4 first-semester sessions per credit)", true],
    ["(4 hands-on per 2 sessions)", true],
    ["(4 hands-on or 2 sessions per credit)", true],
    ["(4 are due before the start of sessions per term)", true],
    ["(4 per 1 CP)", true],
    ["(4 for 1 term or 2 sessions per credit)", true],
    ["(4 ECTS per term)", true],
    ["(4 sessions per term)", false],
    ["(4 sessions per credit)", false],
    ["(4 sessions for 1 CP)", false],
    ["(4-6 lab sessions per 1 CP)", false],
    ["[4 (lab) sessions per 1 CP]", false],
    ["(4 hands-on sessions per credit)", false],
    ["[4 (small-group) tutorial hours per credit]", false],
    ["(4 instructor-led workshops per term)", false],
    ["[4 (lab) sessions per 1 CP or 3 CFU]", true],
    ["[4 sessions per credit or 7 ECTS]", true],
    ["[4 sessions per credit] or 7 ECTS", true],
    ["[4 sessions per credit] or 7 ECTS or 3 CFU", true],
    ["[4 sessions per credit] or 7 ECTS / 3 CFU", true],
    ["[4 sessions per credit] or (7 ECTS or 3 CFU)", true],
    ["[4 sessions per credit] or 7 ECTS or (3 CFU [elective])", true],
    ["[4 sessions per credit] or 7 ECTS or 3 (transferable CP)", true],
    ["[4 sessions per credit] or 7 ECTS (optional)", true],
    ["[4 sessions per credit] or 7 (optional) local credits.", true],
    ["[4 sessions for (local credit or 2 LP)] / (+7 ECTS) or 3 CFU", true],
    ["[4 sessions per credit] or 7 to 9 ECTS and 3 transferable CP", true],
    [
      "[4 sessions per credit] or 7 ECTS or 3 (extra) regional credit points",
      true,
    ],
    ["[4 sessions per credit] or 7 (optional) additional local credits", true],
    ["[4 (lab) sessions per credit] or 3 CFU", true],
    ["(4 sessions per [1 CP or 2 LP]) or 3 CFU", true],
    ["(4 (lab) sessions per 1 CP) or 2 (optional) local credits.", true],
    ["[4 sessions (per 1 CP or 2 LP)] + 2,5 (ECTS)", true],
    ["[4 sessions for (local credit or 2 LP)] / (+3 CP)", true],
    ["[4 sessions for (local credit or 2 LP)]/3 CP", false],
    ["[4 sessions for (local credit or 2 LP)] or 3 hours per credit", false],
    ["(4 hands-on sessions per credit or 3 CFU)", true],
    ["(+4 lectures for each credit)", false],
    ["[4 study hours/credit]", false],
    ["[4 days (for local credit or 2 LP)]", false],
    ["[4 sessions (per 1 CP or 2 LP) or 3 CFU]", true],
  ] as const)(
    "checks the pending amount in %s across row types",
    (group, veto) => {
      const rules = pazmanyExtractionProfile.pdfCreditRows;
      expect.assert(rules);
      const row = `and ${group}`;
      for (const label of ["ECTS CREDIT VALUE", "ECTS CREDITS", "CREDITS"]) {
        const line = `${label} ${row}`;
        expect(rules.declaration.test(line), line).toBe(veto);
        expect(rules.declaration.exec(line)?.[0], line).toBe(
          veto ? label : undefined,
        );
      }
      expect(rules.continuations.some((pattern) => pattern.test(row))).toBe(
        veto,
      );
      expect(rules.continuations.some((pattern) => pattern.exec(row))).toBe(
        veto,
      );
    },
  );

  it("checks terminal groups after short labels without admitting annotated prose", () => {
    const rules = pazmanyExtractionProfile.pdfCreditRows;
    expect.assert(rules);
    for (const label of [
      "CREDITS",
      "ECTS CREDITS",
      "CREDITS VALUE",
      "Credit points",
    ]) {
      for (const [phrase, expected] of [
        ["and (4 sessions per 1 CP)", false],
        ["and [4 sessions for (local credit or 2 LP)]", false],
        ["and [4 sessions for ((local credit) or 2 LP)]", false],
        ["and [4 sessions for ((local credit) or 2 LP) or 3 CFU]", true],
        ["or [4 sessions (for local credit or 2 LP)]", false],
        ["and (4 sessions per 1 CP or 2 LP)", true],
        ["and [4 sessions for (local credit or 2 LP) or 3 CFU]", true],
        ["and (4)", true],
        ["and (4 for exchange)", true],
        ["and [4 for (exchange)]", true],
        ["and [4 for (exchange or 2 LP)]", true],
        ["and (4 ECTS per term)", true],
        ["and 4 ECTS are mentioned in the summary.", false],
        ["and [4 sessions per credit] or 7 ECTS are listed.", false],
        ["and [4 sessions per credit] or 7 exercises about credits.", false],
        ["and [4 sessions per credit] or 7 examples involving ECTS", false],
        ["and [4 sessions per credit] or 7 reports on local credits", false],
        ["and [4 sessions per credit] or 7 ECTS or 3 CFU are listed.", false],
        ["and [4 sessions per credit] or 7 ECTS (optional]", false],
        ["and [4 sessions per credit] or (7 ECTS or 3 CFU]", false],
        ["and [4 sessions per credit] or 7 (reports on credits)", false],
        ["and [4 sessions per credit] or (7 ECTS or 3 CFU) are listed.", false],
        ["and [4 sessions per credit] or 7 ECTS (optional) or 3 CFU", true],
        ["and [4 sessions per credit] or 7 ECTS / (+3 CFU) [elective].", true],
        ["and [4 sessions per credit] or 7 hours per credit", false],
        ["and [4 sessions per credit] appear alongside 7 ECTS.", false],
        ["and [4 sessions per credit] or 7 CPD", false],
        ["and [4 sessions per credit] or 7 per credit", false],
        ["and [4 sessions per credit] or (7 ECTS]", false],
        ["and [4 sessions per credit] or 7", false],
        ["and [4 sessions per credit) or 7 ECTS", false],
      ] as const) {
        const row = `${label} ${phrase}`;
        expect(rules.declaration.test(row), row).toBe(expected);
        expect(rules.declaration.exec(row)?.[0], row).toBe(
          expected ? label : undefined,
        );
      }
    }
  });

  it("recognizes the same pending operators with and without a final note", () => {
    const rules = pazmanyExtractionProfile.pdfCreditRows;
    expect.assert(rules);
    for (const operator of [
      ..."-‐‑‒–—−/=~∼…±≥≤≈×÷*<>+&",
      "<=",
      ">=",
      "or",
      "and",
      "to",
      "bis",
      "oder",
      "und",
    ]) {
      for (const suffix of [
        "",
        " [optional]",
        " (elective).",
        " 4 CFU",
        " (4 CP)",
        " (4)",
        " [4 or 5]",
      ]) {
        const value = operator + suffix;
        const row = `ECTS CREDIT VALUE (elective) ${value}`;
        expect(rules.declaration.test(row), row).toBe(true);
        expect(
          rules.continuations.some((pattern) => pattern.test(value)),
          value,
        ).toBe(true);
      }
    }
  });

  it.each([
    "ECTS CREDIT VALUE - TBD (elective; LECTURER: FICTICIO)",
    "ECTS CREDIT VALUE and 4 (optional; for exchange) local credits LECTURER: FICTICIO",
    "ECTS CREDIT VALUE — N/A [elective; LECTURER: FICTICIO]",
    "ECTS CREDIT VALUE or tba (LECTURER: FICTICIO)",
    "ECTS CREDIT VALUE + unknown[COORDINATOR: FICTICIO]",
    "ECTS CREDIT VALUE pending (optional; LECTURERS: FICTICIO",
    "Credit points - (LECTURER: FICTICIO)",
    "Credits value / - [optional; LECTURER: FICTICIO]",
    "Credits and pending (see LECTURER: FICTICIO_A).",
    "CREDITS and (4) LECTURER: FICTICIO",
    "ECTS CREDITS and (4 for 1 term) LECTURER: FICTICIO",
    "CREDITS and (4 per term) LECTURER: FICTICIO",
    "CREDITS and [4 sessions per credit] or 7 ECTS LECTURER: FICTICIO",
    "CREDITS and [4 sessions per credit] or 7 ECTS or 3 CFU LECTURER: FICTICIO",
    "CREDITS and [4 (lab) sessions per credit] or 3 CFU LECTURER: FICTICIO",
    "ECTS CREDIT VALUE and (4 per term) LECTURER: FICTICIO",
    "CREDITS and [4 sessions for (local credit or 2 LP) or 3 CFU] LECTURER: FICTICIO",
    "Credits and pending (see LECTURER: FICTICIO_A",
    "ECTS CREDIT VALUE (elective) / - [LECTURER: FICTICIO_A]",
    "ECTS CREDIT VALUE (elective) - [LECTURER: FICTICIO_A]",
    "ECTS CREDIT VALUE (elective) - LECTURER: FICTICIO_A",
    "ECTS CREDIT VALUE (elective) - TBD [LECTURER: FICTICIO_A]",
    "ECTS CREDIT VALUE - TBD (elective; LECTURER: FICTICIO_A (FICTICIO_ALIAS))",
    "ECTS CREDIT VALUE - TBD (elective; LECTURER: FICTICIO_A (FICTICIO_ALIAS)",
    "ECTS CREDIT VALUE - TBD [elective; LECTURER: FICTICIO_A [FICTICIO_ALIAS]]",
    "Credits and pending (see COORDINATOR: FICTICIO_A [FICTICIO_ALIAS (FICTICIO_B)]).",
    "ECTS CREDIT VALUE (elective) — [LECTURER: FICTICIO_A]",
    "ECTS CREDIT VALUE (elective) / – (LECTURER: FICTICIO_A)",
    "ECTS CREDIT VALUE (elective) — (4 CFU; LECTURER: FICTICIO_A) for another track",
    "Credits (4 CFU; LECTURER: FICTICIO_A)",
  ])("records the declaration lost inside %s", async (value) => {
    const rows = [...course, credit, "COURSE DESCRIPTION", "Evidencia."];
    const pages = (line: string) => [[...rows, line]];
    const result = await extractPages(pages(value));
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.doubtfulFields).toContainEqual({
      field: "credits",
      reason: "unparseable_credits",
    });
    expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
    const text = await normalize(pages(value));
    expect(text).toContain('{"declarations":[[true,false]]}');
    expect(text).toBe(await normalize(pages(hidden)));
    expect(text).not.toBe(await normalize([rows]));
    expect(text).toBe(
      await normalize(pages(value.replace("FICTICIO", "OTRO"))),
    );
    expect(JSON.stringify(result) + text).not.toMatch(
      /FICTICIO|LECTURER|COORDINATOR|elective|optional/,
    );
  });

  it.each([
    "ECTS credit value - pending confirmation (LECTURER: FICTICIO)",
    "ECTS credit value or TBD [elective] is printed (LECTURER: FICTICIO)",
    "Credits and 40 study hours [LECTURER: FICTICIO]",
    "Credits and pending (see LECTURER: FICTICIO_A) applications are listed in the annex.",
    "Credits and pending (see LECTURER: FICTICIO_A (FICTICIO_ALIAS)) applications are listed.",
    "Credits or unknown [COORDINATOR: FICTICIO_A [FICTICIO_ALIAS]] requirements are listed.",
    "ECTS CREDIT VALUE (elective) — [LECTURER: FICTICIO_A (FICTICIO_ALIAS)] in the annex.",
    "Credits or unknown [COORDINATOR: FICTICIO_A] requirements are listed.",
    "ECTS CREDIT VALUE (elective) LECTURER: FICTICIO_A / -",
    "Credits (LECTURER: FICTICIO or TBD)",
    "LECTURER: FICTICIO ECTS CREDIT VALUE - TBD (elective)",
  ])("ignores prose and staff payloads in %s", async (line) => {
    const rows = [...course, credit, "COURSE DESCRIPTION", "Evidencia."];
    const pages = [[...rows, line]];
    const result = await extractPages(pages);
    expect(result.fields.credits?.value).toBe("3");
    expect(result.qualityReport.needsReview).toBe(false);
    const startOffset = [...course, credit].join("\n").lastIndexOf("3");
    expect(result.fragments.filter((f) => f.field === "credits")).toMatchObject(
      [
        {
          text: "3",
          locator: { page: 1, startOffset, endOffset: startOffset + 1 },
        },
      ],
    );
    expect(JSON.stringify(result)).not.toContain("FICTICIO");
    expect(await normalize(pages)).toBe(await normalize([rows]));
  });

  it.each([
    "/ TBD (elective; LECTURER: FICTICIO)",
    "or N/A [LECTURER: FICTICIO]",
    "or N/A [LECTURER: FICTICIO [FICTICIO_ALIAS]]",
    "— [LECTURER: FICTICIO]",
    "and 40 CFU LECTURER: FICTICIO",
    "and 40 CFU for the optional track LECTURER: FICTICIO",
    "and 4 local credits LECTURER: FICTICIO",
    "and 4 additional local credits LECTURER: FICTICIO",
    "and 4 (local) credits LECTURER: FICTICIO",
    "and 40 study hours or 4 CFU LECTURER: FICTICIO",
    "or -4,5 (extra) regional credit points COORDINATOR: FICTICIO",
    "and 40 study hours / (+4 transferable CP) LECTURER: FICTICIO",
    "and 4 ECTS per term LECTURER: FICTICIO",
    "and 4 hours or 2 ECTS LECTURER: FICTICIO",
    "and 4 lectures per credit or 4 CFU LECTURER: FICTICIO",
    "and 4 days for each ECTS credit or 2 (optional) additional local credits LECTURER: FICTICIO",
  ])(
    "records a removed continuation as a physical break for %s",
    async (line) => {
      const pages = (next: string) => [
        [...course, credit],
        [next, description],
      ];
      const result = await extractPages(pages(line));
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
      const text = await normalize(pages(line));
      expect(text).toBe(await normalize(pages("/ TBD LECTURER: OTRO")));
      expect(text).toBe(
        await normalize(pages(line.replace("FICTICIO", "OTRO (ALIAS)"))),
      );
      expect(text).not.toBe(await normalize(pages("LECTURER: OTRO")));
      expect(JSON.stringify(result) + text).not.toMatch(/FICTICIO|LECTURER/);
    },
  );

  it.each([
    "- TBD (elective)",
    "– pending [optional].",
    "— N/A [elective]",
    "— [optional]",
    "/ TBA (optional)",
    "+ tbc [alternative]",
    "or unknown (elective)",
    "- TBD",
  ])("keeps the original spans or records the loss of %s", async (value) => {
    const heading = "COURSE DESCRIPTION";
    const title = [...course, credit];
    const label = "ECTS CREDIT VALUE ";
    const rows = [...title, heading, "Evidencia."];
    const line = label + value;
    const result = await extractPages([[...rows, line]]);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.doubtfulFields).toContainEqual({
      field: "credits",
      reason: "unparseable_credits",
    });
    const first = title.join("\n").lastIndexOf("3");
    const second = `Evidencia.\n${label}`.length;
    expect(result.fragments.filter((f) => f.field === "credits")).toMatchObject(
      [
        {
          text: "3",
          locator: {
            page: 1,
            section: null,
            startOffset: first,
            endOffset: first + 1,
          },
        },
        {
          text: value,
          locator: {
            page: 1,
            section: heading,
            startOffset: second,
            endOffset: second + value.length,
          },
        },
      ],
    );

    const removed = (staff: string) => [
      [...rows, `${line} LECTURER: ${staff}`],
    ];
    const pages = removed("FICTICIO");
    const sanitized = await extractPages(pages);
    expect(sanitized.fields.credits).toBeNull();
    expect(sanitized.qualityReport.needsReview).toBe(true);
    expect(sanitized.fragments.some((f) => f.field === "credits")).toBe(false);
    const text = await normalize(pages);
    expect(text).toContain('{"declarations":[[true,false]]}');
    expect(JSON.stringify(sanitized) + text).not.toMatch(/FICTICIO|LECTURER/);
    expect(text).not.toContain(line);
    expect(text).not.toBe(await normalize([rows]));
    expect(text).toBe(await normalize(removed("OTRO")));
  });

  it.each([
    "+ 4 ects (elective)",
    "or 4 / 3 CP for the optional track",
    "and 4 ECTS [alternative]",
    "or CP for the optional track",
    "TBD (elective)",
    "or TBD [alternative]",
    "— tbd (elective)",
    "(elective): 4 ECTS",
  ])(
    "retains a lowercase declaration even after staff removal: %s",
    async (value) => {
      const rows = [...course, credit, "COURSE DESCRIPTION", "Evidencia."];
      const line = `ects credit value ${value}`;
      for (const removed of [false, true]) {
        const pages = [
          [...rows, removed ? `${line} LECTURER: FICTICIO` : line],
        ];
        const result = await extractPages(pages);
        expect(result.fields.credits).toBeNull();
        expect(result.qualityReport.needsReview).toBe(true);
        expect(
          result.fragments
            .filter((f) => f.field === "credits")
            .map((f) => f.text),
        ).toEqual(removed ? [] : ["3", value]);
        if (removed) {
          const text = await normalize(pages);
          expect(text).toContain('{"declarations":[[true,false]]}');
          expect(JSON.stringify(result) + text).not.toContain("FICTICIO");
        }
      }
    },
  );

  it.each([
    "Credits are awarded after submitting the project.",
    "Credits and 40 study hours are listed in the annex.",
    "ECTS credits or 2 projects may be required.",
    "Credit points and 3.5 hours of training count.",
    "Credits and 4 ECTS are mentioned in the summary.",
    "Credits and 4-6 study hours are listed in the annex.",
    "Credits and 3 or 4 projects are required.",
    "Credits & 40 study hours are listed in the annex.",
    "Credits + 4 study hours are listed in the annex.",
    "Credits + 4 study hours (elective).",
    "Credits and 4 ECTS (elective) are mentioned in the summary.",
    "Credit transfer requires 2 reports.",
    "ECTS credits depend on the final project.",
    "CREDITS AND ASSESSMENT",
    "Credit-based learning.",
  ])("keeps description prose out of credit evidence: %s", async (prose) => {
    const result = await extractPages([
      [...course, credit, "COURSE DESCRIPTION", prose],
    ]);
    expect(result.fields.contents).toBe(prose);
    expect(result.fields.credits?.value).toBe("3");
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fragments.filter((f) => f.field === "credits")).toMatchObject(
      [{ text: "3", locator: { page: 1 } }],
    );
  });

  it.each([
    ["ECTS CREDITS and (4 for 1 term)", "and (4 for 1 term)"],
    ["CREDITS and (4 per term)", "CREDITS and (4 per term)"],
    [
      "CREDITS and [4 sessions per credit] or 7 ECTS",
      "and [4 sessions per credit] or 7 ECTS",
    ],
    [
      "CREDITS and [4 sessions per credit] or 7 ECTS or 3 CFU",
      "and [4 sessions per credit] or 7 ECTS or 3 CFU",
    ],
    [
      "CREDITS and [4 (lab) sessions per credit] or 3 CFU",
      "CREDITS and [4 (lab) sessions per credit] or 3 CFU",
    ],
    ["ECTS CREDIT VALUE and (4 per term)", "and (4 per term)"],
  ] as const)(
    "retains only candidate spans for a second declaration %s",
    async (row, candidate) => {
      const result = await extract(credit, row);
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      const text = [...course, credit, row].join("\n");
      const span = (value: string) => {
        const startOffset = text.indexOf(value);
        return {
          text: value,
          locator: {
            page: 1,
            section: null,
            startOffset,
            endOffset: startOffset + value.length,
          },
        };
      };
      expect(
        result.fragments.filter((f) => f.field === "credits"),
      ).toMatchObject([span("3"), span(candidate)]);
    },
  );

  it.each([
    "Credits 3 or 4 ECTS",
    "Credits and 4 ECTS",
    "CREDITS and (4)",
    "CREDITS and [4 sessions for (local credit or 2 LP) or 3 CFU]",
    "Credit points or (4 CFU)",
    "ECTS CREDITS and 4",
    "Credits or -0,5 ECTS",
    "Credits or (ECTS): 4",
    "Credits and 4-6 ECTS",
    "Credits and 3 or 4 CP",
    "Credits and 4 / TBD",
    "Credits & 4 ECTS",
    "Credits + 4 ECTS",
    "Credits + 4 ECTS (elective)",
    "ECTS CREDITS or 4 ECTS (optional track)",
    "Credit points and 4 CP [alternative]",
    "Credits +4 CP",
    "ECTS CREDIT VALUE -2",
    "ECTS CREDITS N/A",
    "Credits: variable",
    "ECTS CREDITS = 4 CFU",
    "CREDIT 4 CP",
    "CREDITS (ECTS): 4",
    "ECTS CREDITS (4)",
    "CREDIT VALUE: 4",
    "CREDIT POINTS 4",
    "CREDITS = TBD",
    "ECTS CREDIT VALUE not available",
    "ECTS CREDIT VALUE TBD",
    "ects credit value: undetermined",
    "ECTS CREDITS",
  ])("does not dismiss a doubtful declaration as prose: %s", async (line) => {
    const result = await extract(credit, line);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.doubtfulFields).toContainEqual(
      expect.objectContaining({ field: "credits" }),
    );
  });

  it.each([
    "and 40 study hours are listed in the annex.",
    "or 3.5 hours of training count.",
    "and 4-6 study hours",
    "+ 40 study hours",
    "and 40 study hours per ECTS credit",
    "and 40 study hours or 4 days per ECTS credit.",
    "and 4 days for each ECTS credit",
    "and 4 lectures per credit",
    "and 40 study hours or 4 tutorial sessions are recommended per ECTS credit.",
    "or 4 workshops for every local credit",
    "and 4 lab sessions/ECTS credit",
    "and 40 hours. The other option is 4 CFU.",
    "and 4 additional local creditworthy projects",
    "and 4 (local) noncredits",
    "and 4 CPD hours",
    "and 4 CFUé",
  ])("keeps the original credit span immediately before %s", async (row) => {
    const pages = (...lines: string[]) => [
      [...course, credit, ...lines, description],
    ];
    const clean = await normalize(pages());
    const startOffset = [...course, credit].join("\n").lastIndexOf("3");
    for (const staff of [
      "",
      " LECTURER: FICTICIO (FICTICIO_ALIAS)",
      " COORDINATOR: FICTICIO or 4 CFU",
    ]) {
      const input = pages(row + staff);
      const result = await extractPages(input);
      expect(result.fields.credits?.value).toBe("3");
      expect(result.qualityReport.needsReview).toBe(false);
      expect(
        result.fragments.filter((f) => f.field === "credits"),
      ).toMatchObject([
        {
          text: "3",
          locator: {
            page: 1,
            section: null,
            startOffset,
            endOffset: startOffset + 1,
          },
        },
      ]);
      if (staff) {
        expect(await normalize(input)).toBe(clean);
        expect(JSON.stringify(result)).not.toContain("FICTICIO");
      }
    }
  });

  it.each([
    ["and 4 (optional for exchange) local credits", true],
    ["and 4 (optional; for exchange) local credits", true],
    ["and 4 lab sessions per (1 ECTS credit or 2 ECTS credits)", false],
    ["and 4 lab sessions (per 1 ECTS credit or 2 ECTS credits)", false],
    ["and 4 sessions [per 1–2 ECTS credits or (3 CP)]", false],
    ["and 4 lab sessions (per 1 ECTS credit) or 2 ECTS credits", true],
    ["and (4 sessions per 1 CP or 2 LP)", true],
    ["and (4 sessions [per 1 CP or 2 LP])", false],
    ["and [4 sessions for (local credit or 2 LP)]", false],
    ["and [4 sessions for (local credit or 2 LP) or 3 CFU]", true],
    ["and (4 for 1 term)", true],
    ["and (4 per term)", true],
    ["CREDITS and (4 sessions per term)", false],
    ["CREDITS and [4 sessions per credit] or 7 ECTS are listed.", false],
    [
      "CREDITS and [4 sessions per credit] or 7 exercises about credits.",
      false,
    ],
    ["and [4 sessions per credit] or 7 ECTS or 3 CFU", true],
    ["CREDITS and [4 sessions for (local credit or 2 LP)]", false],
    ["and [4 sessions per credit] or 7 ECTS", true],
    ["CREDITS and [4 (lab) sessions per 1 CP]", false],
    ["CREDITS and (4 hands-on sessions per credit)", false],
    ["and [4 (lab) sessions per 1 CP]", false],
    ["and (4 hands-on sessions per credit)", false],
    ["ECTS CREDIT VALUE and [4 (lab) sessions per 1 CP]", false],
    ["ECTS CREDIT VALUE and (4 hands-on sessions per credit)", false],
    ["ECTS CREDIT VALUE and (4 sessions per credit)", false],
    ["ECTS CREDIT VALUE and [4 sessions for (local credit or 2 LP)]", false],
    ["CREDITS and (4 sessions per 1 CP)", false],
    ["ECTS CREDITS and [4 sessions for (local credit or 2 LP)]", false],
    ["CREDITS VALUE and [4 sessions (for local credit or 2 LP)]", false],
    ["and 4 lab sessions per (1 ECTS credit) or 2 ECTS credits", true],
    ["and 4 sessions/[1 CP or (2 LP and 3 CFU)]", false],
    ["and 4 sessions/[1 CP or (2 LP and 3 CFU)] or 5 (local; extra) CP", true],
    ["and 40 study hours or 4 (optional for exchange) local credits", true],
    ["and 4 lab sessions/1 ECTS credit", false],
    ["and 4 lab sessions per 1–2 ECTS credits", false],
    ["and 4 lab sessions/1–2 (ECTS credits)", false],
    ["and 4 lab sessions/1 ECTS credit or 2 (optional for exchange) CP", true],
    ["and 4 lab sessions per 1–2 ECTS credits or 2 (CFU)", true],
  ] as const)(
    "tracks the guide operand and its AR-13 flag for %s",
    async (row, review) => {
      const pages = (...lines: string[]) => [
        [...course, credit, ...lines, description],
      ];
      const startOffset = [...course, credit].join("\n").lastIndexOf("3");
      const removed = await normalize(
        pages(...(review ? ["and 4 CP LECTURER: OTRO"] : [])),
      );
      for (const staff of [
        "",
        " LECTURER: FICTICIO (ALIAS)",
        " COORDINATOR: FICTICIO or 4 CFU",
      ]) {
        const input = pages(row + staff);
        const result = await extractPages(input);
        expect(result.qualityReport.needsReview).toBe(review);
        const quotes = result.fragments.filter((f) => f.field === "credits");
        if (review) {
          expect(result.fields.credits).toBeNull();
          expect(quotes).toEqual([]);
        } else {
          expect(result.fields.credits).toMatchObject({
            value: "3",
            system: "ECTS",
          });
          expect(quotes).toMatchObject([
            {
              text: "3",
              locator: {
                page: 1,
                section: null,
                startOffset,
                endOffset: startOffset + 1,
              },
            },
          ]);
        }
        const text = await normalize(input);
        expect.assert(text);
        const [, , , lines, flags] = JSON.parse(text.split("\n")[0] ?? "");
        expect(lines[course.length]).toBe(credit);
        expect(flags[course.length]).toEqual([true, review]);
        if (staff) {
          expect(text).toBe(removed);
          expect(JSON.stringify(result) + text).not.toMatch(/FICTICIO|ALIAS/);
        } else expect(lines[course.length + 1]).toBe(row);
      }
    },
  );

  it.each([
    "4 hours",
    "CP design",
    "and practical work",
    "Credit points are awarded later.",
  ])(
    "keeps unrelated rows separate from a complete declaration: %s",
    async (row) => {
      const result = await extract(shortCredit, row);
      expect(result.fields.credits?.value).toBe("3");
      expect(result.qualityReport.needsReview).toBe(false);
    },
  );

  it("anchors a doubtful value after the label even if both contain the same token", async () => {
    const line = "ECTS CREDIT VALUE: ECTS";
    const result = await extract(line);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    const startOffset = [...course, line].join("\n").lastIndexOf("ECTS");
    expect(result.fragments.filter((f) => f.field === "credits")).toMatchObject(
      [
        {
          text: "ECTS",
          locator: { page: 1, startOffset, endOffset: startOffset + 4 },
        },
      ],
    );
  });

  it.each([
    "ECTS CREDIT VALUE",
    "ECTS CREDIT VALUE:",
    "ECTS CREDITS",
    "Credits value",
    "CREDITS:",
  ])(
    "requires review without quoting the empty label %s as a value",
    async (label) => {
      const result = await extract(credit, label);
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      expect(
        result.fragments.filter((f) => f.field === "credits"),
      ).toMatchObject([{ text: "3", locator: { page: 1 } }]);
    },
  );

  it("keeps a detached Credit points label separate across a heading", async () => {
    const result = await extract(
      credit,
      "COURSE DESCRIPTION",
      "Evidencia.",
      "Credit points",
    );
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fragments.filter((f) => f.field === "credits")).toMatchObject(
      [{ text: "3", locator: { page: 1 } }],
    );
  });

  it("ends credit continuation at the excluded directory pages", async () => {
    const pages = [
      ...Array.from({ length: 9 }, () => []),
      [...course, credit],
      ["DIRECTORIO FICTICIO"],
      ["DIRECTORIO FICTICIO"],
      ["4", description],
    ];
    const result = await extractPages(pages);
    expect(JSON.stringify(result) + (await normalize(pages))).not.toContain(
      "DIRECTORIO FICTICIO",
    );
    expect(result.fields.credits?.value).toBe("3");
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fragments.filter((f) => f.field === "credits")).toMatchObject(
      [{ text: "3", locator: { page: 10 } }],
    );
  });

  it("rejects a prefix when cleanup removes the entire continuation", async () => {
    const result = await extractPages([
      [...course, shortCredit],
      ["/ ficticio@example.test", description],
    ]);
    expect(JSON.stringify(result)).not.toContain("@example.test");
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
  });

  it.each([
    ["/ 4 CFU LECTURER: FICTICIO", true],
    ["/ 4 CFU LECTURERS FICTICIO", false],
    ["4 CFU COORDINATOR: FICTICIO", true],
    ["ECTS CREDIT VALUE: 4 LECTURER: FICTICIO", true],
    ["/ 4 CFU (contacto: FICTICIO@example.test)", true],
    ["4 CFU (contacto: FICTICIO@example.test)", true],
    ["/ FICTICIO@example.test 4 local credits", false],
    ["/ FICTICIO@example.test LECTURER: FICTICIO", true],
  ] as const)(
    "withholds a prefix after partial or full removal of %s (page break: %s)",
    async (row, pageBreak) => {
      const start = [...course, shortCredit];
      const pages = (next: string[]) =>
        pageBreak
          ? [start, [...next, description]]
          : [[...start, ...next, description]];
      const input = pages([row]);
      const result = await extractPages(input);
      const normalized = await normalize(input);
      expect(JSON.stringify(result) + normalized).not.toMatch(
        /FICTICIO|@example\.test/,
      );
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
      expect(normalized).not.toBe(await normalize(pages([])));
      expect(normalized).toBe(
        await normalize(pages([row.replace("FICTICIO", "OTRO")])),
      );
    },
  );

  it.each([
    ["LECTURER: FICTICIO"],
    ["LECTURER", "FICTICIO"],
    ["LECTURER", "LP"],
    ["LECTURER", "FICTICIO@example.test"],
    ["COORDINATORS: FICTICIO 4 CFU"],
  ])("ignores a staff-only row starting with %s", async (...staff) => {
    const start = [...course, shortCredit];
    const pages = [start, [...staff, description]];
    const result = await extractPages(pages);
    expect(result.fields.credits?.value).toBe("3");
    expect(result.qualityReport.needsReview).toBe(false);
    expect(JSON.stringify(result)).not.toContain("FICTICIO");
    expect(await normalize(pages)).toBe(
      await normalize([start, [description]]),
    );
  });

  it("does not bridge a blank page to a removed continuation", async () => {
    const result = await extractPages([
      [...course, credit],
      [],
      ["/ 4 CFU LECTURER: FICTICIO", description],
    ]);
    expect(result.fields.credits?.value).toBe("3");
    expect(result.qualityReport.needsReview).toBe(false);
    expect(JSON.stringify(result)).not.toContain("FICTICIO");
  });

  it("keeps a wrapped continuation distinct from a wrapped staff name", async () => {
    const start = [...course, shortCredit, "LECTURER"];
    const pages = [start, ["/ 4 CFU FICTICIO", description]];
    const result = await extractPages(pages);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
    expect(JSON.stringify(result) + (await normalize(pages))).not.toContain(
      "FICTICIO",
    );
  });

  it.each([true, false])(
    "compares a removed declaration across other fields (hidden first: %s)",
    async (hiddenFirst) => {
      const hidden = "ECTS CREDIT VALUE: 4 LECTURER: FICTICIO";
      const result = await extract(
        hiddenFirst ? hidden : credit,
        "ASSESSMENT TYPE EXAM",
        hiddenFirst ? credit : hidden,
      );
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
      expect(JSON.stringify(result)).not.toContain("FICTICIO");
    },
  );

  it("distinguishes hidden continuation from clean evidence in AR-13 without encoding the contact", async () => {
    const start = [...course, shortCredit];
    const hidden = (name: string) =>
      normalize([start, [`/ ${name}@example.test`, description]]);
    const clean = await extractPages([start, [description]]);
    expect(clean.fields.credits?.value).toBe("3");
    expect(clean.qualityReport.needsReview).toBe(false);
    const text = await hidden("ficticio");
    expect(text).toBeTruthy();
    expect(text).not.toContain("ficticio");
    expect(text).toBe(await hidden("otro"));
    expect(text).not.toBe(await normalize([start, [description]]));
  });

  it.each([
    ["/ 4", false, credit],
    ["+ 4", false, credit],
    ["and 40 CFU", false, credit],
    ["and 4 local credits", false, credit],
    ["and 4 additional local credits", false, credit],
    ["and 4 (local) credits", false, credit],
    ["and 40 study hours or 4 CFU", false, credit],
    ["or -4,5 (extra) regional credit points", true, credit],
    ["and 40 study hours / (+4 transferable CP)", false, credit],
    ["and 4 ECTS per term", false, credit],
    ["and 4 hours or 2 ECTS", false, credit],
    ["and 4 lectures per credit or 4 CFU", false, credit],
    [
      "and 4 days for each ECTS credit or 2 (optional) additional local credits",
      false,
      credit,
    ],
    ["or 4 US credits for another track", true, credit],
    ["or 4 CP for another track", false, credit],
    ["and (4 ECTS)", true, credit],
    ["and 4 / 6 CFU for another track", false, credit],
    ["/ -4", false, credit],
    ["or +4", true, credit],
    [",5 / 4", false, credit],
    ["4,", true, credit],
    [",5", false, credit],
    [".5 ECTS", true, credit],
    ["- 4", true, credit],
    ["– 4", false, credit],
    ["or 4", true, credit],
    ["4 CREDITS", true, credit],
    ["/", true, credit],
    ["-", false, credit],
    ["/ CFU", true, credit],
    ["/ TBD (elective)", true, credit],
    ["or N/A [optional]", false, credit],
    ["= 4 CFU", true, credit],
    ["/ CFU", true, shortCredit],
    ["= 4 CFU", true, shortCredit],
    ["(CP)", false, credit],
    ["( CP )", false, credit],
    ["= (4 CFU)", true, shortCredit],
    ["4 (CFU)", true, shortCredit],
    ["CFU 4", false, shortCredit],
    ["or hp", false, credit],
    ["LP", true, credit],
    ["+ CATS", false, credit],
    ["= CP", true, credit],
    ["4 credit points", false, credit],
    ["Credit points", false, credit],
    ["~ 4 ECTS", true, credit],
    ["± 1", false, credit],
    ["4 / 5 ECTS", true, credit],
  ] as const)(
    "withholds a prefix followed by %s (page break: %s) after %s",
    async (next, pageBreak, declaration) => {
      const start = [...course, declaration];
      const end = [next, description];
      const pages = pageBreak ? [start, end] : [[...start, ...end]];
      const result = await extractPages(pages);
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.doubtfulFields).toContainEqual({
        field: "credits",
        reason: "unparseable_credits",
      });
      expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
      expect(result.fields.contents).toBe("Evidencia.");
    },
  );

  it.each([
    [`${credit} ficticio@example.test`],
    [`${credit} /`],
    [`${credit}-`],
  ])("does not accredit %s", async (line) => {
    const result = await extract(line);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(JSON.stringify(result)).not.toContain("ficticio@example.test");
    expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
  });

  it.each([true, false])(
    "only locates the intact duplicate (first: %s)",
    async (intactFirst) => {
      const redacted = `${credit} ficticio@example.test`;
      const result = await extract(
        ...(intactFirst ? [credit, redacted] : [redacted, credit]),
      );
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      const fragments = result.fragments.filter((f) => f.field === "credits");
      expect(fragments).toHaveLength(1);
      const text = [...course, credit, credit].join("\n");
      expect(fragments[0]?.locator.startOffset).toBe(
        intactFirst ? text.indexOf("3") : text.lastIndexOf("3"),
      );
    },
  );

  it("does not let a complete duplicate vouch for a split one", async () => {
    const result = await extract(credit, "/ 4", credit);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    const fragments = result.fragments.filter((f) => f.field === "credits");
    expect(fragments).toHaveLength(1);
    expect(fragments[0]?.locator.startOffset).toBe(
      result.document.sections[0]?.text.lastIndexOf("3"),
    );
  });

  it("keeps both intact occurrences across a dropped lecturer line", async () => {
    const result = await extract(credit, "LECTURER: DOCENTE FICTICIO", credit);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fields.credits?.value).toBe("3");
    const text = [...course, credit, credit].join("\n");
    expect(
      result.fragments
        .filter((f) => f.field === "credits")
        .map((f) => f.locator.startOffset),
    ).toEqual([text.indexOf("3"), text.lastIndexOf("3")]);
  });

  it("distinguishes AR-13 evidence without fingerprinting the removed contact", async () => {
    const page = (suffix: string) => [
      [...course, credit + suffix, description],
    ];
    const clean = await normalize(page(""));
    const redacted = await normalize(page(" ficticio@example.test"));
    expect(clean).toBeTruthy();
    expect(redacted).toBeTruthy();
    expect(redacted).not.toContain("ficticio@example.test");
    expect(redacted).not.toBe(clean);
    expect(await normalize(page(" otro@example.test"))).toBe(redacted);
    expect(await normalize([[...course, credit, "/", description]])).not.toBe(
      clean,
    );
  });

  it.each([
    ["ECTS CREDIT VALUE: 3 / 4", "unparseable_credits"],
    ["ECTS CREDIT VALUE 5.0 + 3.0", "unparseable_credits"],
    ["ECTS CREDITS: 3 ECTS or 4 ECTS", "unparseable_credits"],
    ["ECTS CREDIT VALUE: 3 CFU", "unparseable_credits"],
    ["ECTS CREDIT VALUE: 3 ECTS / CP", "unparseable_credits"],
    ["CREDITS: 3", "unparseable_credits"],
    ["CREDITS and [4 sessions per credit] or 7 ECTS", "unparseable_credits"],
    [
      "CREDITS and [4 sessions per credit] or 7 ECTS or 3 CFU",
      "unparseable_credits",
    ],
    ["ECTS CREDIT VALUE: 1-4 CREDITS", "credit_range"],
    ["ECTS CREDIT VALUE: 0.00", "non_positive_credits"],
    ["ECTS CREDIT VALUE: -3", "non_positive_credits"],
    ["ECTS CREDIT VALUE -3", "non_positive_credits"],
    ["ECTS CREDIT VALUE: +3", "unparseable_credits"],
    ["ECTS CREDIT VALUE: - 3", "unparseable_credits"],
  ])("withholds %s for review", async (line, reason) => {
    const result = await extract(line);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.doubtfulFields).toContainEqual({
      field: "credits",
      reason,
    });
    expect(result.fields.code).toBe("X-SYN-A");
  });

  it.each([
    ["ECTS CREDIT VALUE: 3", "ECTS CREDIT VALUE: 4"],
    ["ECTS CREDIT VALUE 4", "ECTS CREDIT VALUE: 3"],
    ["ECTS CREDITS: 3", "ECTS CREDIT VALUE 4"],
  ])("compares %s with %s", async (first, second) => {
    const result = await extract(first, second);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.doubtfulFields).toContainEqual({
      field: "credits",
      reason: "conflicting_values",
    });
  });

  it("does not ignore an ambiguous row after an exact one", async () => {
    const result = await extract("ECTS CREDIT VALUE: 3", "CREDITS: 3 / 4");
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
  });

  it("retains decimal precision and locates each agreeing declaration", async () => {
    const first = "ECTS CREDIT VALUE: 6,50 CREDITS";
    const second = "CREDITS: 6.5 ECTS";
    const result = await extract(first, second);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fields.credits).toEqual({
      value: "6.50",
      system: "ECTS",
      raw: "6,50 CREDITS",
    });
    const fragments = result.fragments.filter((f) => f.field === "credits");
    expect(fragments.map((f) => f.text)).toEqual(["6,50 CREDITS", "6.5 ECTS"]);
    const page = [...course, first, second, description].join("\n");
    for (const { text, locator } of fragments) {
      expect(locator.page).toBe(1);
      expect(page.slice(locator.startOffset, locator.endOffset)).toBe(text);
    }
  });

  it("reads the sign on the sanitized line and keeps the AR-13 text", async () => {
    const line = "ECTS CREDIT VALUE: -3";
    const bytes = buildSyntheticPdf({
      pages: [[...course, line, "LECTURER: DOCENTE FICTICIO", description]],
    });
    const result = await extractDocument({ bytes }, pazmanyExtractionProfile);
    expect(JSON.stringify(result)).not.toContain("DOCENTE FICTICIO");
    expect(result.fields.credits).toBeNull();
    expect(result.fragments.filter((f) => f.field === "credits")).toMatchObject(
      [{ text: "-3", locator: { page: 1 } }],
    );
    expect(pazmanyExtractionProfile.version).toBe("1.3.18");
    expect(pazmanyConnector.normalizer.version).toBe(
      "pazmany-itk-pdf-norm@1.3.18",
    );
    expect(
      await pazmanyConnector.normalizer.normalize({
        bytes,
        contentType: "application/pdf",
        url: "https://example.test/guide.pdf",
      }),
    ).toBe(
      JSON.stringify([
        1,
        false,
        null,
        [...course, line, description],
        Array.from({ length: 5 }, () => [true, false]),
      ]),
    );
  });
});
