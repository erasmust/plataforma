import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { buildSyntheticPdf } from "../../extraction/test-pdf.ts";
import { pazmanyConnector, pazmanyExtractionProfile } from "./pazmany.ts";

const first = [
  "SUBJECT NAME: Taller I",
  "SEMESTER: SPRING",
  "SUBJECT CODE: X-SYN-A",
  "ECTS CREDIT VALUE: 3",
  "COURSE DESCRIPTION: Evidencia alfa.",
];
const second = [
  "SUBJECT NAME: Taller II",
  "SEMESTER: SPRING",
  "SUBJECT CODE: X-SYN-B",
  "ECTS CREDIT VALUE: 3",
  "COURSE DESCRIPTION: Evidencia beta.",
];
function extract(pages: string[][]) {
  return extractDocument(
    { bytes: buildSyntheticPdf({ pages }) },
    pazmanyExtractionProfile,
  );
}
describe("private FU-06 course boundaries", () => {
  const hidden = "ECTS CREDIT VALUE: 4 LECTURER: FICTICIO";

  it.each([
    "TITLE Taller II",
    "TITLE: Taller II",
    "COURSE TITLE Taller II",
    "COURSE NAME: Taller II",
    "SUBJECT NAME Taller II",
  ])(
    "starts a fresh comparison at %s before the code and semester",
    async (title) => {
      const sibling = [
        title,
        "ECTS CREDIT VALUE: 6",
        ...second.slice(1, 3),
        ...second.slice(4),
      ];
      const damaged = [
        ...first.slice(0, 3),
        "ECTS CREDITS 3",
        hidden,
        ...first.slice(4),
      ];
      const result = await extract([[...damaged, ...sibling]]);
      const cards = result.privateCourseCards;
      expect(cards?.map((card) => card.code)).toEqual(["X-SYN-A", "X-SYN-B"]);
      expect(cards?.[0]?.quality.needsReview).toBe(true);
      expect(cards?.[0]?.quotes.some((q) => q.field === "credits")).toBe(false);
      expect(cards?.[1]?.quality.needsReview).toBe(false);
      expect(cards?.[1]?.quotes).toContainEqual({
        field: "credits",
        page: 1,
        text: "ECTS CREDIT VALUE: 6",
      });
      expect(result.fields.credits).toBeNull();
      expect(result.fragments).toEqual([]);
      expect(JSON.stringify(result)).not.toContain("FICTICIO");
    },
  );

  it.each([true, false])(
    "limits discrepancies across pages and a semester to one card (lost first: %s)",
    async (lostFirst) => {
      const result = await extract([
        [...first.slice(0, 1), lostFirst ? hidden : "ECTS CREDITS 3"],
        [...first.slice(1, 3), "COURSE DESCRIPTION", "Evidencia."],
        [lostFirst ? "ECTS CREDITS 3" : hidden, ...second],
      ]);
      expect(
        result.privateCourseCards?.map((card) => card.quality.needsReview),
      ).toEqual([true, false]);
      expect(
        result.privateCourseCards?.[0]?.quotes.some(
          (q) => q.field === "credits",
        ),
      ).toBe(false);
      expect(result.privateCourseCards?.[1]?.quotes).toContainEqual({
        field: "credits",
        page: 3,
        text: "ECTS CREDIT VALUE: 3",
      });
      expect(result.fragments).toEqual([]);
    },
  );

  it("uses a semester boundary only in a catalogue without labelled titles", async () => {
    const result = await extract([
      [
        ...first.slice(1),
        hidden,
        "Taller II",
        "Semester: autumn",
        "ECTS CREDIT VALUE: 6",
        ...second.slice(2, 3),
        ...second.slice(4),
      ],
    ]);
    expect(
      result.privateCourseCards?.map((card) =>
        card.quality.missingFields.includes("credits"),
      ),
    ).toEqual([true, false]);
    expect(result.privateCourseCards?.[1]?.quotes).toContainEqual({
      field: "credits",
      page: 1,
      text: "ECTS CREDIT VALUE: 6",
    });
  });

  it.each([true, false])(
    "blocks repeated credit fields even when one is annotated (first: %s)",
    async (annotatedFirst) => {
      const annotated = "ECTS CREDIT VALUE + 4 ECTS (ELECTIVE)";
      const result = await extract([
        [
          ...first.slice(0, 3),
          ...(annotatedFirst
            ? [annotated, "ECTS CREDIT VALUE: 3"]
            : ["ECTS CREDIT VALUE: 3", annotated]),
          ...first.slice(4),
          ...second,
        ],
      ]);
      expect(result.qualityReport.privateCourseCatalogue).toBe(true);
      expect(result.privateCourseCards).toEqual([]);
      expect(result.fragments).toEqual([]);
    },
  );

  it.each([
    "ECTS CREDIT VALUE - TBD (elective)",
    "ects credit value — n/a [optional]",
    "ECTS CREDIT VALUE or TBA (elective)",
    "ECTS CREDIT VALUE (elective) — [optional]",
    "ECTS CREDIT VALUE (elective) — (4 CFU)",
    "CREDITS and (4)",
    "ECTS CREDITS and (4 for 1 term)",
    "CREDITS and (4 per term)",
    "CREDITS and [4 sessions per credit] or 7 ECTS",
    "CREDITS and [4 sessions per credit] or 7 ECTS or 3 CFU",
    "CREDITS and [4 (lab) sessions per credit] or 3 CFU",
    "ECTS CREDIT VALUE and (4 per term)",
    "CREDITS and [4 sessions for (local credit or 2 LP) or 3 CFU]",
  ])("blocks a second visible declaration of %s in card A", async (row) => {
    const result = await extract([
      [...first.slice(0, -1), "COURSE DESCRIPTION", "Evidencia.", row],
      second,
    ]);
    expect(result.qualityReport.privateCourseCatalogue).toBe(true);
    expect(result.fields.credits).toBeNull();
    expect(result.privateCourseCards).toEqual([]);
    expect(result.fragments).toEqual([]);
  });

  it.each([
    "ECTS credit value is listed in the annex.",
    "The ECTS credit value is listed in the annex.",
    "ECTS credit value - pending confirmation (see annex).",
    "Credits are awarded after submitting the project.",
    "Credits and 40 study hours are listed in the annex.",
    "Credit points or 3 group projects are required.",
    "Credits + 40 study hours are listed in the annex.",
    "Credit transfer requires 2 reports.",
    "ECTS credits support mobility.",
  ])("quotes %s as contents without losing either card", async (text) => {
    const result = await extract([
      [...first.slice(0, -1), "COURSE DESCRIPTION", text, ...second],
    ]);
    const cards = result.privateCourseCards;
    expect(cards?.map((card) => card.quality.needsReview)).toEqual([
      false,
      false,
    ]);
    expect(cards?.[0]?.quotes).toContainEqual({
      field: "contents",
      page: 1,
      text,
    });
    expect(cards?.[0]?.quotes.filter((q) => q.field === "credits")).toEqual([
      { field: "credits", page: 1, text: "ECTS CREDIT VALUE: 3" },
    ]);
    expect(result.fragments).toEqual([]);
  });

  it.each([
    ["ECTS credit value is listed in the annex.", false],
    ["The ECTS credit value is listed in the annex.", false],
    ["ects credit value + 4 ects (elective)", true],
    ["ects credit value or 4 CP for the optional track", true],
    ["ECTS CREDIT VALUE - TBD (elective)", true],
    ["ects credit value — n/a [optional]", true],
    ["ECTS CREDIT VALUE or TBA (elective)", true],
    ["ECTS credit value - pending confirmation (see annex).", false],
  ] as const)(
    "limits the effect of removing %s to its own card",
    async (row, review) => {
      const result = await extract([
        [
          ...first.slice(0, -1),
          "COURSE DESCRIPTION",
          "Evidencia.",
          `${row} LECTURER: FICTICIO`,
        ],
        [...second.slice(0, 3), "ECTS CREDIT VALUE: 6", ...second.slice(4)],
      ]);
      expect(result.qualityReport.privateCourseCatalogue).toBe(true);
      expect(result.fields.credits).toBeNull();
      expect(result.fragments).toEqual([]);
      expect(JSON.stringify(result)).not.toContain("FICTICIO");
      const cards = result.privateCourseCards;
      expect(cards?.map((card) => card.quality.needsReview)).toEqual([
        review,
        false,
      ]);
      expect(
        cards?.map((card) => card.quotes.filter((q) => q.field === "credits")),
      ).toEqual([
        review
          ? []
          : [{ field: "credits", page: 1, text: "ECTS CREDIT VALUE: 3" }],
        [{ field: "credits", page: 2, text: "ECTS CREDIT VALUE: 6" }],
      ]);
    },
  );

  it.each([
    "ECTS CREDIT VALUE - TBD (elective; LECTURER: FICTICIO)",
    "ECTS CREDIT VALUE and 4 (optional; for exchange) local credits LECTURER: FICTICIO",
    "ects credit value — n/a [optional; LECTURER: FICTICIO]",
    "ECTS CREDIT VALUE or TBA (LECTURER: FICTICIO)",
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
  ])("keeps the loss of %s within card A in AR-13", async (row) => {
    const a = [...first.slice(0, -1), "COURSE DESCRIPTION", "Evidencia."];
    const b = [
      ...second.slice(0, 3),
      "ECTS CREDIT VALUE: 6",
      ...second.slice(4),
    ];
    const normalize = (...extra: string[]) =>
      pazmanyConnector.normalizer.normalize({
        bytes: buildSyntheticPdf({ pages: [[...a, ...extra], b] }),
        contentType: "application/pdf",
        url: "https://example.test/catalogue.pdf",
      });
    const result = await extract([[...a, row], b]);
    expect(result.qualityReport.privateCourseCatalogue).toBe(true);
    expect(result.fields.credits).toBeNull();
    expect(result.fragments).toEqual([]);
    const cards = result.privateCourseCards;
    expect(cards?.[1]).toEqual((await extract([a, b])).privateCourseCards?.[1]);
    expect(cards?.map((card) => [card.code, card.quality.needsReview])).toEqual(
      [
        ["X-SYN-A", true],
        ["X-SYN-B", false],
      ],
    );
    expect(
      cards?.map((card) => card.quotes.filter((q) => q.field === "credits")),
    ).toEqual([
      [],
      [{ field: "credits", page: 2, text: "ECTS CREDIT VALUE: 6" }],
    ]);
    const text = await normalize(row);
    expect(text).toContain('{"declarations":[[true,false],[true]]}');
    expect(text).toBe(await normalize(hidden));
    expect(text).not.toBe(await normalize());
    expect(text).toBe(await normalize(row.replace("FICTICIO", "OTRO")));
    expect(JSON.stringify(result) + text).not.toMatch(/FICTICIO|LECTURER/);
  });

  it.each([
    "Credits and pending (see LECTURER: FICTICIO_A) applications are listed in the annex.",
    "ECTS CREDIT VALUE and 4 lab sessions per (1 ECTS credit or 2 ECTS credits) LECTURER: FICTICIO",
    "ECTS CREDIT VALUE and 4 lab sessions (per 1 ECTS credit or 2 ECTS credits) LECTURER: FICTICIO",
    "Credits and pending (see LECTURER: FICTICIO_A (FICTICIO_ALIAS)) applications are listed.",
    "Credits or unknown [COORDINATOR: FICTICIO_A [FICTICIO_ALIAS]] requirements are listed.",
    "ECTS CREDIT VALUE (elective) — [LECTURER: FICTICIO_A (FICTICIO_ALIAS)] in the annex.",
    "Credits or unknown [COORDINATOR: FICTICIO_A] requirements are listed.",
    "ECTS CREDIT VALUE (elective) LECTURER: FICTICIO_A / -",
  ])(
    "keeps both cards and the clean AR-13 text after removing %s",
    async (row) => {
      const a = [...first.slice(0, -1), "COURSE DESCRIPTION", "Evidencia."];
      const b = [
        ...second.slice(0, 3),
        "ECTS CREDIT VALUE: 6",
        ...second.slice(4),
      ];
      const pages = [[...a, row], b];
      const result = await extract(pages);
      expect(result.fields.credits).toBeNull();
      expect(result.fragments).toEqual([]);
      expect(result.privateCourseCards).toEqual(
        (await extract([a, b])).privateCourseCards,
      );
      expect(
        result.privateCourseCards?.map((card) => [
          card.quality.needsReview,
          card.quotes.filter((q) => q.field === "credits"),
        ]),
      ).toEqual([
        [false, [{ field: "credits", page: 1, text: "ECTS CREDIT VALUE: 3" }]],
        [false, [{ field: "credits", page: 2, text: "ECTS CREDIT VALUE: 6" }]],
      ]);
      const normalize = (pages: string[][]) =>
        pazmanyConnector.normalizer.normalize({
          bytes: buildSyntheticPdf({ pages }),
          contentType: "application/pdf",
          url: "https://example.test/catalogue.pdf",
        });
      expect(await normalize(pages)).toBe(await normalize([a, b]));
      expect(JSON.stringify(result)).not.toContain("FICTICIO");
    },
  );

  it.each([
    ["and 40 study hours are listed in the annex.", false],
    ["and 40 CFU", true],
    ["and 40 CFU for the optional track", true],
    ["and 4 local credits", true],
    ["and 4 additional local credits", true],
    ["and 4 (local) credits", true],
    ["and 40 study hours or 4 CFU", true],
    ["or -4,5 (extra) regional credit points", true],
    ["and 40 study hours / (+4 transferable CP)", true],
    ["and 40 study hours per ECTS credit", false],
    ["and 40 study hours or 4 days per ECTS credit.", false],
    ["and 4 days for each ECTS credit", false],
    ["and 4 lectures per credit", false],
    [
      "and 40 study hours or 4 tutorial sessions are recommended per ECTS credit.",
      false,
    ],
    ["or 4 workshops for every local credit", false],
    ["and 4 lab sessions/ECTS credit", false],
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
    ["and 4 ECTS per term", true],
    ["and 4 hours or 2 ECTS", true],
    ["and 4 lectures per credit or 4 CFU", true],
    [
      "and 4 days for each ECTS credit or 2 (optional) additional local credits",
      true,
    ],
    ["and 40 hours. The other option is 4 CFU.", false],
    ["and 4 additional local creditworthy projects", false],
    ["and 4 (local) noncredits", false],
    ["and 4 CPD hours", false],
    ["and 4 CFUé", false],
  ] as const)(
    "checks the operand in the row after A's credit: %s",
    async (row, review) => {
      const b = [
        ...second.slice(0, 3),
        "ECTS CREDIT VALUE: 6",
        ...second.slice(4),
      ];
      const pages = (...lines: string[]) => [
        [...first.slice(0, -1), ...lines, ...first.slice(-1)],
        b,
      ];
      const normalize = (...lines: string[]) =>
        pazmanyConnector.normalizer.normalize({
          bytes: buildSyntheticPdf({ pages: pages(...lines) }),
          contentType: "application/pdf",
          url: "https://example.test/catalogue.pdf",
        });
      const clean = await normalize();
      const sibling = (await extract(pages())).privateCourseCards?.[1];
      for (const staff of [
        "",
        " LECTURER: FICTICIO (FICTICIO_ALIAS)",
        " COORDINATOR: FICTICIO or 4 CFU",
      ]) {
        const result = await extract(pages(row + staff));
        expect(result.fields.credits).toBeNull();
        expect(result.fragments).toEqual([]);
        expect(result.privateCourseCards?.[1]).toEqual(sibling);
        expect(
          result.privateCourseCards?.map((card) => [
            card.quality.needsReview,
            card.quotes.filter((q) => q.field === "credits"),
          ]),
        ).toEqual([
          [
            review,
            review
              ? []
              : [{ field: "credits", page: 1, text: "ECTS CREDIT VALUE: 3" }],
          ],
          [
            false,
            [{ field: "credits", page: 2, text: "ECTS CREDIT VALUE: 6" }],
          ],
        ]);
        const text = await normalize(row + staff);
        expect.assert(text);
        const [, , , lines, flags] = JSON.parse(text.split("\n")[0] ?? "");
        expect(lines[3]).toBe("ECTS CREDIT VALUE: 3");
        expect(flags[3]).toEqual([true, review]);
        if (!staff) expect(lines[4]).toBe(row);
        if (staff) {
          expect(JSON.stringify(result) + text).not.toContain("FICTICIO");
          expect(text === clean).toBe(!review);
          if (review)
            expect(text).toBe(await normalize("and 4 CP LECTURER: OTRO"));
          expect(text).toBe(await normalize(`${row} LECTURER: OTRO`));
        }
      }
    },
  );

  it.each([
    ["/ CFU", true],
    ["= 4 CFU", true],
    ["or CP", false],
    ["(hp)", true],
    ["4 LP", false],
    ["/ ficticio@example.test", true],
    ["/ 4 CFU LECTURER: FICTICIO", true],
    ["/ TBD (elective; LECTURER: FICTICIO)", true],
    ["or N/A [LECTURER: FICTICIO]", false],
    ["ECTS CREDIT VALUE: 4 LECTURER: FICTICIO", false],
    ["/ 4 CFU (contacto: ficticio@example.test)", false],
  ] as const)(
    "withholds a short declaration before %s (page break: %s)",
    async (next, pageBreak) => {
      const start = [...first.slice(0, 3), "ECTS CREDITS 3"];
      const end = [next, ...first.slice(4), ...second];
      const result = await extract(
        pageBreak ? [start, end] : [[...start, ...end]],
      );
      const cards = result.privateCourseCards;
      expect(JSON.stringify(result)).not.toContain("@example.test");
      expect(JSON.stringify(result)).not.toContain("FICTICIO");
      expect(result.qualityReport.privateCourseCatalogue).toBe(true);
      expect(result.fields.credits).toBeNull();
      expect(result.fragments).toEqual([]);
      expect(cards?.map((card) => card.code)).toEqual(["X-SYN-A", "X-SYN-B"]);
      expect(cards?.[1]?.quality.needsReview).toBe(false);
      expect(cards?.[1]?.quotes).toContainEqual({
        field: "credits",
        page: pageBreak ? 2 : 1,
        text: "ECTS CREDIT VALUE: 3",
      });
      expect(cards?.[0]?.quality.needsReview).toBe(true);
      expect(cards?.[0]?.quality.doubtfulFields).toContainEqual({
        field: "credits",
        reason: "unparseable_credits",
      });
      expect(cards?.[0]?.quotes.some((q) => q.field === "credits")).toBe(false);
    },
  );

  it.each([true, false])(
    "isolates a lost declaration within its own course (hidden first: %s)",
    async (hiddenFirst) => {
      const hidden = "ECTS CREDIT VALUE: 4 LECTURER: FICTICIO";
      const damaged = [
        ...first.slice(0, 3),
        hidden,
        "ASSESSMENT TYPE EXAM",
        ...first.slice(3),
      ];
      const result = await extract([
        hiddenFirst ? [...damaged, ...second] : [...second, ...damaged],
      ]);
      const cards = result.privateCourseCards;
      expect(cards).toHaveLength(2);
      expect(cards?.[hiddenFirst ? 0 : 1]?.quality.needsReview).toBe(true);
      expect(cards?.[hiddenFirst ? 1 : 0]?.quality.needsReview).toBe(false);
      expect(JSON.stringify(result)).not.toContain("FICTICIO");
      expect(result.fragments).toEqual([]);
    },
  );

  it.each([true, false])(
    "keeps identical credit rows separate on one page (redacted first: %s)",
    async (redactFirst) => {
      const page = (redact: boolean) =>
        [...first, ...second].map((line, index) =>
          line === "ECTS CREDIT VALUE: 3" && index < first.length === redact
            ? `${line} ficticio@example.test`
            : line,
        );
      const pages = [["LECTURER:"], ["DOCENTE FICTICIO", ...page(redactFirst)]];
      const result = await extract(pages);
      const cards = result.privateCourseCards;
      expect(cards?.map((card) => card.code)).toEqual(["X-SYN-A", "X-SYN-B"]);
      const damaged = cards?.[redactFirst ? 0 : 1];
      const intact = cards?.[redactFirst ? 1 : 0];
      expect(damaged?.quality.needsReview).toBe(true);
      expect(damaged?.quality.missingFields).toContain("credits");
      expect(damaged?.quotes.some((q) => q.field === "credits")).toBe(false);
      expect(intact?.quality.needsReview).toBe(false);
      expect(intact?.quotes).toContainEqual({
        field: "credits",
        page: 2,
        text: "ECTS CREDIT VALUE: 3",
      });
      expect(result.fragments).toEqual([]);
      expect(JSON.stringify(result)).not.toMatch(
        /DOCENTE FICTICIO|ficticio@example/,
      );

      const normalize = (rows: string[]) =>
        pazmanyConnector.normalizer.normalize({
          bytes: buildSyntheticPdf({ pages: [rows] }),
          contentType: "application/pdf",
          url: "https://example.test/catalogue.pdf",
        });
      const text = await normalize(page(redactFirst));
      expect(text).toBeTruthy();
      expect(text).not.toContain("ficticio@example");
      expect(text).not.toBe(await normalize(page(!redactFirst)));
    },
  );

  it.each([
    ["ECTS CREDIT VALUE: 3 / 4", "unparseable_credits"],
    ["ECTS CREDIT VALUE 5.0 + 3.0", "unparseable_credits"],
    ["ECTS CREDITS: 3 ECTS or 4 ECTS", "unparseable_credits"],
    ["ECTS CREDIT VALUE: 3 CFU", "unparseable_credits"],
    ["ECTS CREDIT VALUE: ECTS", "unparseable_credits"],
    ["Credits 3 or 4 ECTS", "unparseable_credits"],
    ["ECTS CREDITS N/A", "placeholder"],
    ["CREDITS: 3", "unparseable_credits"],
    ["CREDITS and [4 sessions per credit] or 7 ECTS", "unparseable_credits"],
    [
      "CREDITS and [4 sessions per credit] or 7 ECTS or 3 CFU",
      "unparseable_credits",
    ],
    ["ECTS CREDIT VALUE: -3", "non_positive_credits"],
    ["ECTS CREDIT VALUE: 1-4 CREDITS", "credit_range"],
  ])("keeps %s only as a literal private quote", async (line, reason) => {
    const result = await extract([
      first.slice(0, 3),
      [line, ...first.slice(4), ...second],
    ]);
    const cards = result.privateCourseCards;
    expect(cards?.[0]?.quality.needsReview).toBe(true);
    expect(cards?.[0]?.quality.missingFields).toContain("credits");
    expect(cards?.[0]?.quality.doubtfulFields).toContainEqual({
      field: "credits",
      reason,
    });
    expect(cards?.[0]?.quotes).toContainEqual({
      field: "credits",
      page: 2,
      text: line,
    });
    expect(cards?.[1]?.quality.needsReview).toBe(false);
    expect(result.qualityReport.privateCourseCatalogue).toBe(true);
    expect(result.fields.credits).toBeNull();
    expect(result.fragments).toEqual([]);
  });

  it.each([
    "+ 4 ECTS",
    "or 4",
    "/ 4.5 CREDITS",
    "/ 4 CFU",
    "/ 4 CFU LECTURER: FICTICIO",
  ])(
    "does not quote a credit prefix before %s on the next page",
    async (continuation) => {
      const result = await extract([
        [...first.slice(0, 3), "ECTS CREDIT VALUE: 3.5 ECTS"],
        [continuation, ...first.slice(4), ...second],
      ]);
      const cards = result.privateCourseCards;
      expect(cards?.[0]?.quality.doubtfulFields).toContainEqual({
        field: "credits",
        reason: "unparseable_credits",
      });
      expect(cards?.[0]?.quotes.some((q) => q.field === "credits")).toBe(false);
      expect(cards?.[1]?.quality.needsReview).toBe(false);
    },
  );

  it("withholds a redacted credit line even when an intact sibling has the same value", async () => {
    const result = await extract([
      [
        ...first.slice(0, 3),
        "ECTS CREDIT VALUE: 3 ficticio@example.test",
        ...first.slice(4),
      ],
      second,
    ]);
    const cards = result.privateCourseCards;
    expect(JSON.stringify(result)).not.toContain("ficticio@example.test");
    expect(cards?.[0]?.quality.missingFields).toContain("credits");
    expect(cards?.[0]?.quality.needsReview).toBe(true);
    expect(cards?.[0]?.quotes.some((q) => q.field === "credits")).toBe(false);
    expect(cards?.[1]?.quality.needsReview).toBe(false);
    expect(cards?.[1]?.quotes).toContainEqual({
      field: "credits",
      page: 2,
      text: "ECTS CREDIT VALUE: 3",
    });
  });

  it.each([
    ["6", ",5", false],
    ["6,", "5", true],
    ["6", ".5 ECTS", true],
    ["6", ",5 ECTS CREDITS", true],
    ["6", ".5 ECTS.", false],
    ["6.", "5", false],
  ] as const)(
    "flags a split credit value %s / %s (page break: %s)",
    async (whole, fraction, pageBreak) => {
      const start = [...first.slice(0, 3), `ECTS CREDIT VALUE: ${whole}`];
      const end = [fraction, ...first.slice(4), ...second];
      const result = await extract(
        pageBreak ? [start, end] : [[...start, ...end]],
      );
      const cards = result.privateCourseCards;
      expect(cards?.map((card) => card.code)).toEqual(["X-SYN-A", "X-SYN-B"]);
      expect(cards?.[0]?.quality.needsReview).toBe(true);
      expect(cards?.[0]?.quality.doubtfulFields).toContainEqual({
        field: "credits",
        reason: "unparseable_credits",
      });
      expect(cards?.[0]?.quotes.some((q) => q.field === "credits")).toBe(false);
      expect(cards?.[1]?.quality.needsReview).toBe(false);
      expect(result.fragments).toEqual([]);
    },
  );

  it("keeps the original credit line and page for complete decimals", async () => {
    const text = "ECTS CREDIT VALUE: 6,5";
    const result = await extract([
      [...first.slice(0, 3), text],
      [...first.slice(4), ...second],
    ]);
    expect(result.privateCourseCards?.[0]?.quality.needsReview).toBe(false);
    expect(result.privateCourseCards?.[0]?.quotes).toContainEqual({
      field: "credits",
      page: 1,
      text,
    });
  });

  it.each([
    [
      "repeated code",
      first,
      second.map((l) => l.replace("X-SYN-B", "x-syn-a")),
    ],
    [
      "missing code",
      first.filter((l) => !l.startsWith("SUBJECT CODE")),
      second,
    ],
    ["unmarked second boundary", first, second.slice(1)],
    ["orphan field", ["ECTS CREDIT VALUE: 4", ...first], second],
    ["conflicting credits", first, [...second, "ECTS CREDIT VALUE 4"]],
    [
      "multiple records on one line",
      first,
      second.map((l) => l.replace("X-SYN-B", "X-SYN-B SUBJECT CODE X-SYN-C")),
    ],
  ] as const)("withholds all cards for %s", async (_reason, a, b) => {
    const output = await extract([[...a, ...b]]);
    expect(output.privateCourseCards).toEqual([]);
    expect(output.qualityReport.privateCourseCatalogue).toBe(true);
    expect(output.fragments).toEqual([]);
    expect(output.fields.code).toBeNull();
  });
  it("uses semester and unique code for bare titles without guessing which lines are titles", async () => {
    const output = await extract([
      [
        "Taller sin rótulo",
        ...first.slice(1, -1),
        "COURSE DESCRIPTION",
        "Primera línea.",
        "Otro título sin rótulo",
        ...second.slice(1),
      ],
    ]);
    expect(output.privateCourseCards?.map((c) => [c.code, c.title])).toEqual([
      ["X-SYN-A", null],
      ["X-SYN-B", null],
    ]);
    expect(
      output.privateCourseCards?.[0]?.quotes.some(
        (q) => q.field === "contents",
      ),
    ).toBe(false);
    expect(output.privateCourseCards?.[1]?.quotes).toContainEqual({
      field: "contents",
      page: 1,
      text: "COURSE DESCRIPTION: Evidencia beta.",
    });
  });

  it("omits both occurrences of a duplicate without hiding a separately delimited unique card", async () => {
    const duplicate = first.map((line) =>
      line.replace("Taller I", "Taller III"),
    );
    const output = await extract([first, second, duplicate]);
    expect(output.privateCourseCards?.map((card) => card.code)).toEqual([
      "X-SYN-B",
    ]);
    expect(output.fragments).toEqual([]);
  });

  it("distinguishes table labels from description lines beginning with academic terms", async () => {
    const output = await extract([
      [
        "Taller ficticio",
        "SEMESTER SPRING",
        "SUBJECT CODE X-SYN-A",
        "COURSE DESCRIPTION",
        "Language supports teamwork.",
        "semester activities:",
        "Otro taller ficticio",
        "Semester: autumn",
      ],
      ["SUBJECT CODE X-SYN-B", "Language of instruction: Dutch"],
    ]);
    const cards = output.privateCourseCards ?? [];
    expect(cards.map((card) => card.code)).toEqual(["X-SYN-A", "X-SYN-B"]);
    expect(cards[0]?.quotes.filter((q) => q.field === "languages")).toEqual([]);
    expect(cards[1]?.quotes).toEqual([
      { field: "period", page: 1, text: "Semester: autumn" },
      { field: "code", page: 2, text: "SUBJECT CODE X-SYN-B" },
      { field: "languages", page: 2, text: "Language of instruction: Dutch" },
    ]);
    expect(output.fragments).toEqual([]);
  });

  it.each(["…", "..."])(
    "withholds clipped codes ending in %s and matching full identifiers",
    async (ellipsis) => {
      const make = (code: string) =>
        first.slice(1).map((line) => line.replace("X-SYN-A", code));
      const output = await extract([
        make(`X-SYN-A${ellipsis}`),
        make("x-syn-a123"),
        [...make(`X-SYN-A${ellipsis}`), ...make("X-SYN-B")],
      ]);
      expect(output.privateCourseCards?.map((card) => card.code)).toEqual([
        "X-SYN-B",
      ]);
      expect(output.privateCourseCards?.[0]?.quotes).toContainEqual({
        field: "code",
        page: 3,
        text: "SUBJECT CODE: X-SYN-B",
      });
      expect(output.fragments).toEqual([]);
      expect(output.qualityReport.privateCourseCatalogue).toBe(true);
    },
  );
  it("drops lecturer names continued onto the next page and never quotes across redactions", async () => {
    const output = await extract([
      [...first.slice(0, -1), "COURSE DESCRIPTION", "LECTURER:"],
      [
        "DOCENTE FICTICIO",
        "Contenido anterior.",
        "SUBJECT NAME: Taller II",
        "SEMESTER SPRING",
        "SUBJECT CODE: X-SYN-B",
        "ECTS CREDIT VALUE: 3",
        "COURSE DESCRIPTION: Antes ficticio@example.test después.",
      ],
    ]);
    expect(output.privateCourseCards).toHaveLength(2);
    expect(JSON.stringify(output)).not.toContain("DOCENTE FICTICIO");
    expect(JSON.stringify(output)).not.toContain("ficticio@example.test");
    expect(
      output.privateCourseCards?.[1]?.quotes.some(
        (q) => q.field === "contents",
      ),
    ).toBe(false);
  });
  it("caps a literal excerpt and keeps the remaining description private to the original", async () => {
    // Narrow glyphs keep the first 200 characters inside the fixture's page.
    const long = `${"i".repeat(220)}FINAL PRIVADO`;
    const output = await extract([
      [...first.slice(0, -1), "COURSE DESCRIPTION", long, ...second],
    ]);
    expect(
      output.privateCourseCards?.[0]?.quotes.find((q) => q.field === "contents")
        ?.text,
    ).toBe(long.slice(0, 200));
    expect(JSON.stringify(output.privateCourseCards)).not.toContain(
      "FINAL PRIVADO",
    );
  });

  it("does not join a card across the removed directory pages", async () => {
    const output = await extract([
      ...Array.from({ length: 9 }, () => []),
      first.slice(0, -1),
      ["Directorio ficticio"],
      ["Directorio ficticio"],
      ["COURSE DESCRIPTION: Evidencia sin identidad.", ...second],
    ]);
    expect(output.privateCourseCards).toEqual([]);
    expect(output.fragments).toEqual([]);
  });
});
