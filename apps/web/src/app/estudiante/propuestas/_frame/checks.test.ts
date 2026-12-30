import type { RuleRecord } from "@ea/institutions";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../../messages/es.json";
import { type DraftChecksInput, draftChecks } from "./checks";

const rule = (
  id: string,
  type: RuleRecord["type"],
  params: RuleRecord["params"],
): RuleRecord =>
  ({
    id,
    institutionId: "o",
    centreId: null,
    degreeId: null,
    studyPlanId: null,
    previousId: null,
    type,
    params,
    status: "published",
    validFrom: "2026-09-01",
    validUntil: null,
    sourceUrl: `https://norma.example/${id}`,
    sourceQuote: `Cita de ${id}`,
  }) as RuleRecord;

const item = (
  courseId: string,
  credits: string,
  over: Partial<DraftChecksInput["blocks"][number]["originItems"][number]> = {},
) => ({
  editionId: `e-${courseId}`,
  courseId,
  code: courseId.toUpperCase(),
  title: `Asignatura ${courseId}`,
  creditsValue: credits,
  creditsSystem: "ECTS",
  period: "S2" as const,
  academicYear: "2026-27",
  sourceUrl: null,
  sourceDate: null,
  extractionId: null,
  ...over,
});

function input(over: Partial<DraftChecksInput> = {}): DraftChecksInput {
  return {
    blocks: [
      { originItems: [item("est", "6")], destinationItems: [item("adp", "6")] },
      {
        originItems: [item("red", "6")],
        destinationItems: [item("reti", "4")],
      },
    ],
    period: "S2",
    rules: [
      rule("r-credits", "block_credits", { system: "ECTS", tolerance: "1" }),
      rule("r-period", "period", { compatible: { S2: ["S2"] } }),
    ],
    scope: { institutionId: "o" },
    asOf: "2026-12-09",
    declaredLanguages: ["Inglés"],
    editionLanguages: new Map([
      ["e-adp", ["Italiano"]],
      ["e-reti", ["Inglés"]],
    ]),
    editionCourses: new Map([
      ["e-est", "est"],
      ["e-red", "red"],
    ]),
    selection: [
      {
        courseId: "est",
        editionId: "e-est",
        title: "Estadística II",
        credits: "6",
        system: "ECTS",
      },
      {
        courseId: "red",
        editionId: "e-red",
        title: "Redes I",
        credits: "6",
        system: "ECTS",
      },
      {
        courseId: "ia",
        editionId: "e-ia",
        title: "Inteligencia Artificial",
        credits: "6",
        system: "ECTS",
      },
    ],
    ...over,
  };
}

const find = (
  checks: ReturnType<typeof draftChecks>,
  kind: string,
  type?: string,
) =>
  checks.find(
    (c) =>
      c.kind === kind && (!type || (c.kind === "norma" && c.type === type)),
  );

describe("coverage of today's selection (M6-11)", () => {
  const est = {
    courseId: "est",
    editionId: "e-est",
    title: "Estadística II",
    credits: "6",
    system: "ECTS",
  };
  const ia = {
    ...est,
    courseId: "ia",
    editionId: "e-ia",
    title: "Inteligencia Artificial",
  };
  const coverage = (
    selection: DraftChecksInput["selection"],
    origins = [item("est", "6"), item("red", "6")],
  ) =>
    find(
      draftChecks(
        input({
          selection,
          blocks: origins.map((origin) => ({
            originItems: [origin],
            destinationItems: [item("ia", "6")],
          })),
        }),
      ),
      "seleccion",
    );
  const unknown = {
    verdict: "no_se_puede_comprobar",
    inBlocks: null,
    total: null,
    system: null,
  };

  it.each([
    ["exact", input().selection.slice(0, 2), "12", "12", []],
    ["surplus", [est], "6", "6", []],
    ["partial", [est, ia], "6", "12", [ia.title]],
    ["destination only", [ia], "0", "6", [ia.title]],
    [
      "course id equals a block edition",
      [{ ...ia, courseId: "e-est" }],
      "0",
      "6",
      [ia.title],
    ],
    [
      "edition id equals a block course",
      [{ ...ia, editionId: "est" }],
      "0",
      "6",
      [ia.title],
    ],
  ] as const)(
    "counts only current origin editions: %s",
    (_, selection, inBlocks, total, missing) => {
      expect(coverage(selection)).toEqual({
        kind: "seleccion",
        verdict: missing.length ? "no_cumple" : "cumple",
        system: "ECTS",
        inBlocks,
        total,
        missing,
        changed: null,
      });
    },
  );

  // «Tu semestre» keeps such a course joined, with its credits apart: it is
  // in the proposal, but nobody has compared the guide in use today.
  it("does not leave out a joined course whose guide has changed", () => {
    const newer = { ...est, editionId: "new", credits: "4.5" };
    expect(coverage([newer, ia])).toEqual({
      kind: "seleccion",
      verdict: "no_cumple",
      system: "ECTS",
      inBlocks: "0",
      total: "10.5",
      missing: [ia.title],
      changed: { credits: "4.5", titles: [est.title] },
    });
    // With today's guide in another match, it is joined and nothing else.
    expect(
      coverage(
        [newer],
        [item("est", "6"), item("est", "4.5", { editionId: "new" })],
      ),
    ).toMatchObject({
      verdict: "cumple",
      inBlocks: "4.5",
      missing: [],
      changed: null,
    });
  });

  // The items of the demo, and maybe old ones, only name their edition.
  it("takes the course from the edition when the item does not name it", () => {
    const nameless = [
      item("est", "6", { courseId: null }),
      item("red", "6", { courseId: null }),
    ];
    // «Redes I» is joined but no longer chosen: nothing to say about it.
    expect(coverage([est, ia], nameless)).toMatchObject({
      verdict: "no_cumple",
      inBlocks: "6",
      total: "12",
      missing: [ia.title],
      changed: null,
    });
    expect(
      coverage([{ ...est, editionId: "new" }, ia], nameless),
    ).toMatchObject({
      inBlocks: "0",
      total: "12",
      missing: [ia.title],
      changed: { credits: "6", titles: [est.title] },
    });
    // One of an edition that nobody knows may be any of them.
    expect(
      coverage([est], [item("zzz", "6", { courseId: null })]),
    ).toMatchObject(unknown);
  });

  it("names the course whose guide has changed and its credits", () => {
    const t = createTranslator({
      locale: "es",
      messages,
      namespace: "StudentProposalFrame",
    });
    const changed = (count: number, courses: string) =>
      t("joinedOtherGuide", { count, courses, credits: "18", system: "ECTS" });
    expect(changed(1, "Redes I")).toBe(
      "Aparte, 18 ECTS están unidos con una guía que ha cambiado: Redes I.",
    );
    expect(changed(2, "Redes I y Cálculo")).toBe(
      "Aparte, 18 ECTS están unidos con guías que han cambiado: Redes I y Cálculo.",
    );
  });

  it("counts duplicates once on both sides, including edition-only items", () => {
    expect(
      coverage(
        [est, { ...est, credits: "6.00" }, ia, ia],
        [
          item("est", "6.0", { courseId: null }),
          item("est", "6"),
          item("red", "15", { creditsSystem: "other" }),
        ],
      ),
    ).toMatchObject({
      verdict: "no_cumple",
      inBlocks: "6",
      total: "12",
      missing: [ia.title],
    });
  });

  it("preserves exact units in a different credit system beyond safe integers", () => {
    const credits = "9007199254740993.000000000000000001";
    expect(
      coverage(
        [
          { ...est, credits, system: "hp" },
          { ...ia, credits: "0.000000000000000001", system: "hp" },
        ],
        [item("est", credits, { creditsSystem: "hp" })],
      ),
    ).toMatchObject({
      verdict: "no_cumple",
      inBlocks: credits,
      total: "9007199254740993.000000000000000002",
      system: "hp",
      missing: [ia.title],
    });
  });

  it.each([
    ["empty", []],
    [
      "missing guide",
      [est, { ...ia, editionId: null, credits: null, system: null }],
    ],
    ["no current edition", [{ ...est, editionId: null }]],
    ["no course", [{ ...est, courseId: "" }]],
    ["two current editions", [est, { ...est, editionId: "second" }]],
    ["shared edition", [est, { ...ia, editionId: est.editionId }]],
    ["contradictory credits", [est, { ...est, credits: "5" }]],
    ["mixed systems", [est, { ...ia, system: "hp" }]],
  ] as const)(
    "withholds a number for an ambiguous selection: %s",
    (_, selection) => {
      expect(coverage(selection)).toMatchObject(unknown);
    },
  );

  it.each([null, "", "0", "0.00", "-1", "1e2", "6,0", "6.0000000000000000001"])(
    "rejects invalid current credits %s",
    (credits) => {
      expect(coverage([{ ...est, credits }])).toMatchObject(unknown);
    },
  );
  it.each(["", " ", "\u200B", "unknown", "mixed"])(
    "rejects an unusable system %s even on both sides",
    (system) => {
      expect(
        coverage(
          [{ ...est, system }],
          [item("est", "6", { creditsSystem: system })],
        ),
      ).toMatchObject(unknown);
    },
  );
  it.each([
    ["course only", item("est", "6", { editionId: null })],
    ["another course", item("est", "6", { courseId: "red" })],
    ["another system", item("est", "6", { creditsSystem: "hp" })],
    ["another amount", item("est", "6.000000000000000001")],
    ["excess scale", item("est", "6.0000000000000000001")],
    ["invalid amount", item("est", "-6")],
  ] as const)(
    "does not hide conflicting evidence behind a valid block: %s",
    (_, conflict) => {
      expect(coverage([est], [item("est", "6"), conflict])).toMatchObject(
        unknown,
      );
    },
  );
  it("reports all selected editions missing from an empty draft", () => {
    expect(coverage([ia, est], [])).toMatchObject({
      verdict: "no_cumple",
      inBlocks: "0",
      total: "12",
      missing: [ia.title, est.title],
    });
  });
});

describe("draftChecks (M6-11, block 3)", () => {
  it("compares the blocks with today's selection", () => {
    expect(find(draftChecks(input()), "seleccion")).toEqual({
      kind: "seleccion",
      verdict: "no_cumple",
      inBlocks: "12",
      total: "18",
      system: "ECTS",
      missing: ["Inteligencia Artificial"],
      changed: null,
    });
  });

  it("recognises a course by its edition when the block item has no course id", () => {
    const byEdition = input({
      blocks: [
        {
          originItems: [item("est", "6", { courseId: null })],
          destinationItems: [item("adp", "6")],
        },
      ],
    });
    expect(find(draftChecks(byEdition), "seleccion")).toMatchObject({
      missing: ["Redes I", "Inteligencia Artificial"],
    });
  });

  it("evaluates the centre's rules on each block, with their quotes", () => {
    const checks = draftChecks(input());
    // Block 2: 6 against 4 is beyond ±1.
    expect(find(checks, "norma", "block_credits")).toEqual({
      kind: "norma",
      type: "block_credits",
      verdict: "no_cumple",
      noRule: false,
      blocks: [
        {
          number: 2,
          verdict: "no_cumple",
          failed: [
            {
              course: null,
              verdict: "no_cumple",
              source: {
                quote: "Cita de r-credits",
                url: "https://norma.example/r-credits",
              },
            },
          ],
        },
      ],
      checked: 2,
      sources: [
        { quote: "Cita de r-credits", url: "https://norma.example/r-credits" },
      ],
    });
    expect(find(checks, "norma", "period")).toMatchObject({
      verdict: "cumple",
      blocks: [],
    });
  });

  it("never says a rule is met when no sourced rule applies", () => {
    const checks = draftChecks(input());
    expect(find(checks, "norma", "language")).toMatchObject({
      verdict: "no_se_puede_comprobar",
      noRule: true,
      sources: [],
    });
    expect(find(checks, "norma", "minimum_load")).toMatchObject({
      verdict: "no_se_puede_comprobar",
      noRule: true,
    });
  });

  it("compares languages with the declared ones only when a rule asks", () => {
    const withLanguage = input({
      rules: [
        rule("r-lang", "language", {
          evidence: "declared_or_accredited",
          match: "any",
        }),
      ],
    });
    expect(find(draftChecks(withLanguage), "norma", "language")).toMatchObject({
      noRule: false,
      // Italian is not among the declared languages in block 1, and without
      // accredited certificates that cannot be ruled out: unknown, not «no».
      verdict: "no_se_puede_comprobar",
      blocks: [{ number: 1, verdict: "no_se_puede_comprobar" }],
    });
  });

  it("finds a course counted twice", () => {
    const twice = input({
      blocks: [
        {
          originItems: [item("est", "6")],
          destinationItems: [item("adp", "6")],
        },
        { originItems: [item("est", "6")], destinationItems: [item("x", "6")] },
      ],
    });
    const checks = draftChecks(twice);
    expect(find(checks, "doble_conteo")).toEqual({
      kind: "doble_conteo",
      verdict: "no_cumple",
      repeated: ["Asignatura est"],
    });
  });

  it("does not compare credits it cannot add up", () => {
    const mixed = input({
      selection: [
        {
          courseId: "est",
          editionId: "e-est",
          title: "Estadística II",
          credits: "6",
          system: "ECTS",
        },
        {
          courseId: "red",
          editionId: null,
          title: "Redes I",
          credits: null,
          system: null,
        },
      ],
    });
    expect(find(draftChecks(mixed), "seleccion")).toMatchObject({
      verdict: "no_se_puede_comprobar",
      total: null,
    });
    // An empty draft has nothing for the rules to evaluate.
    const empty = draftChecks(input({ blocks: [] }));
    expect(empty.map((c) => c.kind)).toEqual(["seleccion", "doble_conteo"]);
  });
});
