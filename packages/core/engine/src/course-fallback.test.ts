import type { RuleRecord } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import { compareExactCredits, sumExactCredits } from "./analysis-credits.ts";
import type { AnalysisEditionInput } from "./analysis-types.ts";
import {
  type CourseFallback,
  MAX_REPLACEMENTS,
  type SemesterBlock,
  type SemesterCourse,
  type SemesterFallbackInput,
  semesterFallback,
  semesterResilience,
} from "./course-fallback.ts";

/** Everything here is fictional: two universities, their guides and rules. */
const HOME = "10000000-0000-4000-8000-000000000001";
const AWAY = "20000000-0000-4000-8000-000000000002";
const DEGREE = "30000000-0000-4000-8000-000000000003";

/** Subjects of the glossary that only the guides of one kind have. */
const SUBJECT = {
  graphs: "shortest path, spanning trees, combinatorics, graph theory",
  networks: "routing, congestion control, packet switching, modulation",
  kernels: "scheduling, virtual memory, file systems, memory management",
  inference:
    "maximum likelihood, confidence intervals, covariance, regression analysis",
  vision: "image processing, pattern recognition, convolution, virtual reality",
  ethics: "human rights, data protection, copyright, fundamental rights",
} as const;
type Subject = keyof typeof SUBJECT;

type Guide = {
  subject?: Subject | readonly Subject[] | null;
  credits?: string;
  system?: string;
  period?: AnalysisEditionInput["periodNormalized"];
  languages?: string[];
  year?: string;
  title?: string;
};

function guide(
  key: string,
  institutionId: string,
  {
    subject = null,
    credits = "6",
    system = "ECTS",
    period = "S1",
    languages = ["Inglés"],
    year = "2026-27",
    title = `Unidad ${key}`,
  }: Guide,
): AnalysisEditionInput {
  return {
    editionId: `edition-${key}`,
    courseId: key,
    institutionId,
    code: key.toUpperCase(),
    title,
    academicYear: year,
    creditsValue: credits,
    creditsSystem: system,
    periodRaw: null,
    periodNormalized: period,
    languages,
    contents: subject
      ? [subject]
          .flat()
          .map((s) => SUBJECT[s])
          .join(". ")
      : null,
    learningOutcomes: null,
    extractionId: `extraction-${key}`,
    fieldFragmentRefs: {},
    sourceUrl: `https://example.test/${key}`,
  };
}

const rule = (
  id: string,
  type: RuleRecord["type"],
  params: unknown,
): RuleRecord =>
  ({
    id,
    institutionId: HOME,
    centreId: null,
    degreeId: null,
    studyPlanId: null,
    previousId: null,
    type,
    status: "published",
    params,
    validFrom: "2026-01-01",
    validUntil: null,
    sourceUrl: `https://example.test/${id}`,
    sourceQuote: `Cita ficticia de ${id}.`,
  }) as RuleRecord;

const minimum = (amount: string) =>
  rule("minimo", "minimum_load", {
    mode: "credits",
    system: "ECTS",
    minimum: amount,
  });

/** `{ o1: {...} }` on each side, joined as `[["o1"], ["d1"]]`. */
function semester(
  origin: Record<string, Guide>,
  destination: Record<string, Guide>,
  joined: [string[], string[]][],
  extra: Partial<SemesterFallbackInput> = {},
): SemesterFallbackInput {
  const from = Object.entries(origin).map(([k, g]) => guide(k, HOME, g));
  const to = Object.entries(destination).map(([k, g]) => guide(k, AWAY, g));
  const course = (list: AnalysisEditionInput[], key: string) => {
    const e = list.find((x) => x.courseId === key);
    if (!e) throw new Error(key);
    return {
      key,
      title: e.title,
      creditsValue: e.creditsValue,
      creditsSystem: e.creditsSystem,
      period: e.periodNormalized,
    };
  };
  return {
    blocks: joined.map(([a, b], i) => ({
      id: `b${i + 1}`,
      origin: a.map((k) => course(from, k)),
      destination: b.map((k) => course(to, k)),
    })),
    originEditions: from,
    destinationEditions: to,
    evaluated: [],
    rules: [],
    asOf: "2026-12-29",
    scope: {
      institutionId: HOME,
      centreId: null,
      degreeId: DEGREE,
      studyPlanId: null,
    },
    mobilityPeriod: "S1",
    academicYear: "2026-27",
    studentLanguages: ["Inglés"],
    speaks: (languages) =>
      languages.length === 0 ? null : languages.includes("Inglés"),
    ...extra,
  };
}

function lose(input: SemesterFallbackInput, key: string): CourseFallback {
  const found = semesterFallback(input).courses.find(
    (c) => c.course.key === key,
  );
  if (!found) throw new Error(`no loss for ${key}`);
  return found;
}

const keys = (items: readonly SemesterCourse[]) => items.map((c) => c.key);
const options = (fallback: CourseFallback) =>
  fallback.alternatives.map((a) => a.courses.map((c) => c.courseId).join("+"));
const codes = (fallback: CourseFallback, at = 0) =>
  fallback.alternatives[at]?.doubts.map((d) => d.code);
const ects = (amount: string) => ({ amount, system: "ECTS" });

describe("what is lost with a course", () => {
  it("1:1 leaves its origin course uncovered and the rest as it was", () => {
    const f = lose(
      semester(
        { o1: { subject: "graphs" }, o2: { subject: "networks" } },
        { d1: { subject: "graphs" }, d2: { subject: "networks" } },
        [
          [["o1"], ["d1"]],
          [["o2"], ["d2"]],
        ],
      ),
      "d1",
    );
    expect(keys(f.uncovered)).toEqual(["o1"]);
    expect(f.remaining).toEqual([]);
    expect(f.untouched).toEqual(["b2"]);
    expect(f.gap).toEqual(ects("6"));
    expect(f.destinationCredits).toEqual({
      before: ects("12"),
      after: ects("6"),
    });
    expect(f.originCredits).toEqual({ before: ects("12"), after: ects("6") });
  });

  it("2:1 leaves both origin courses uncovered", () => {
    const f = lose(
      semester(
        { o1: { subject: "graphs" }, o2: { subject: "networks" } },
        { d1: { subject: "graphs", credits: "10" } },
        [[["o1", "o2"], ["d1"]]],
      ),
      "d1",
    );
    expect(keys(f.uncovered)).toEqual(["o1", "o2"]);
    expect(f.gap).toEqual(ects("12"));
    // The only course of the semester: zero credits, not unknown ones.
    expect(f.destinationCredits.after).toEqual(ects("0"));
    expect(f.originCredits.after).toEqual(ects("0"));
  });

  it("1:2 keeps the other destination course and says what it lacks", () => {
    const f = lose(
      semester(
        { o1: { subject: "graphs" } },
        {
          d1: { subject: "graphs", credits: "3.5" },
          d2: { subject: "graphs", credits: "2.5" },
        },
        [[["o1"], ["d1", "d2"]]],
      ),
      "d1",
    );
    expect(keys(f.uncovered)).toEqual(["o1"]);
    expect(keys(f.remaining)).toEqual(["d2"]);
    expect(f.gap).toEqual(ects("3.5"));
    expect(f.destinationCredits).toEqual({
      before: ects("6"),
      after: ects("2.5"),
    });
  });

  it("adds decimals exactly and never below zero", () => {
    const f = lose(
      semester(
        { o1: { subject: "graphs", credits: "0.3" } },
        {
          d1: { subject: "graphs", credits: "0.1" },
          d2: { subject: "graphs", credits: "0.2" },
          d3: { subject: "graphs", credits: "7.55" },
        },
        [[["o1"], ["d1", "d2", "d3"]]],
      ),
      "d1",
    );
    expect(f.destinationCredits).toEqual({
      before: ects("7.85"),
      after: ects("7.75"),
    });
    expect(f.gap).toEqual(ects("0"));
  });

  it("does not convert between credit systems", () => {
    const f = lose(
      semester(
        { o1: { subject: "graphs" } },
        {
          d1: { subject: "graphs", credits: "15", system: "CATS" },
          x: { subject: "graphs", credits: "15", system: "CATS" },
          y: { subject: "graphs", credits: "7.5", system: "ECTS" },
        },
        [[["o1"], ["d1"]]],
      ),
      "d1",
    );
    expect(f.gap).toBeNull();
    // Same system as the lost one: comparable with it, not with the origin.
    const x = f.alternatives.find((a) => a.id === "edition-x");
    expect(x?.strength).toBe("completa");
    const mixed = lose(
      semester(
        { o1: { subject: "graphs" }, o2: { subject: "networks" } },
        {
          d1: { subject: "graphs", credits: "15", system: "CATS" },
          d2: { subject: "networks" },
          x: { subject: "graphs", credits: "9", system: "HP" },
        },
        [
          [["o1"], ["d1"]],
          [["o2"], ["d2"]],
        ],
      ),
      "d1",
    );
    expect(mixed.destinationCredits.before).toBeNull();
    expect(mixed.alternatives[0]).toMatchObject({
      strength: "por_comprobar",
      semester: { destination: null, origin: ects("12") },
      keepsSemesterCredits: null,
    });
    expect(codes(mixed)).toContain("creditos_sin_comparar");
  });

  it("does not add up a semester that has a course twice", () => {
    const input = semester(
      {
        o1: { subject: "graphs" },
        o2: { subject: "graphs" },
        o3: { subject: "networks" },
      },
      { d1: { subject: "graphs" }, d2: { subject: "networks" } },
      [
        [["o1"], ["d1"]],
        [["o2"], ["d1"]],
        [["o3"], ["d2"]],
      ],
      { rules: [minimum("12")] },
    );
    const result = semesterFallback(input);
    expect(keys(result.repeated)).toEqual(["d1"]);
    expect(result.courses.map((c) => c.course.key)).toEqual(["d2"]);
    expect(result.courses[0]?.destinationCredits.before).toBeNull();
    expect(result.courses[0]?.minimum.after[0]?.verdict).toBe(
      "no_se_puede_comprobar",
    );
    expect(semesterResilience(result)).toBeNull();
  });

  it("has nothing to say of an empty semester", () => {
    const result = semesterFallback(
      semester({}, { x: { subject: "graphs" } }, []),
    );
    expect(result).toEqual({ courses: [], repeated: [] });
    expect(semesterResilience(result)).toBeNull();
  });
});

describe("the minimum of the rule", () => {
  const plan = (rules: RuleRecord[]) =>
    semester(
      { o1: { subject: "graphs" }, o2: { subject: "networks" } },
      {
        d1: { subject: "graphs", credits: "10" },
        d2: { subject: "networks", credits: "10" },
        x: { subject: "graphs", credits: "7.5" },
      },
      [
        [["o1"], ["d1"]],
        [["o2"], ["d2"]],
      ],
      { rules },
    );

  it("says that it falls below it, by how much and with its quote", () => {
    const f = lose(plan([minimum("11.6")]), "d1");
    expect(f.minimum.before[0]?.verdict).toBe("cumple");
    expect(f.minimum.after).toEqual([
      {
        ruleId: "minimo",
        verdict: "no_cumple",
        minimum: ects("11.6"),
        destination: { verdict: "no_cumple", missing: ects("1.6") },
        origin: { verdict: "no_cumple", missing: ects("5.6") },
        sourceUrl: "https://example.test/minimo",
        sourceQuote: "Cita ficticia de minimo.",
      },
    ]);
    // Each alternative is checked again with the whole semester.
    expect(f.alternatives[0]).toMatchObject({
      semester: { destination: ects("17.5"), origin: ects("12") },
      minimum: [{ verdict: "cumple" }],
    });
  });

  it("exactly the minimum is enough", () => {
    expect(lose(plan([minimum("6")]), "d1").minimum.after[0]?.verdict).toBe(
      "cumple",
    );
  });

  it("does not choose a side when only one of them reaches it", () => {
    // 10 abroad for 6 at home, and the rule does not say which ones count.
    const f = lose(plan([minimum("10")]), "d1");
    expect(f.minimum.after[0]).toMatchObject({
      verdict: "no_se_puede_comprobar",
      destination: { verdict: "cumple", missing: null },
      origin: { verdict: "no_cumple", missing: ects("4") },
    });
  });

  it("without a rule with a source there is no minimum", () => {
    expect(lose(plan([]), "d1").minimum).toEqual({ before: [], after: [] });
    const draft = { ...minimum("30"), status: "draft" } as RuleRecord;
    const later = { ...minimum("30"), validFrom: "2027-01-01" };
    const elsewhere = { ...minimum("30"), degreeId: "other" };
    expect(lose(plan([draft, later, elsewhere]), "d1").minimum.after).toEqual(
      [],
    );
  });

  it("a fraction without the reference load cannot be checked", () => {
    const fraction = rule("minimo", "minimum_load", {
      mode: "fraction",
      numerator: "2",
      denominator: "3",
    });
    expect(lose(plan([fraction]), "d1").minimum.after[0]).toMatchObject({
      verdict: "no_se_puede_comprobar",
      minimum: null,
      destination: { missing: null },
    });
  });
});

describe("the totals of the agreement", () => {
  const RULE = { maximum: "1", system: "ECTS" };
  /** 6 at home for `credits` abroad, twice, and one free course. */
  const plan = (
    credits: string,
    free: string,
    balance: SemesterFallbackInput["balance"] = RULE,
    system = "ECTS",
  ) =>
    lose(
      semester(
        { o1: { subject: "graphs" }, o2: { subject: "networks" } },
        {
          d1: { subject: "graphs", credits, system },
          d2: { subject: "networks", credits: "6", system },
          x: { subject: "graphs", credits: free, system },
        },
        [
          [["o1"], ["d1"]],
          [["o2"], ["d2"]],
        ],
        { balance },
      ),
      "d1",
    );
  const totals = (f: CourseFallback) =>
    f.alternatives[0]?.doubts.find((d) => d.code === "totales");

  it("10 abroad for 6 at home is a question, not a refusal", () => {
    const f = plan("6", "10");
    expect(totals(f)).toEqual({
      code: "totales",
      balance: {
        destination: ects("16"),
        origin: ects("12"),
        difference: ects("4"),
        state: "fuera",
      },
    });
    // It is still a whole replacement, kept for the course.
    expect(f.alternatives[0]?.strength).toBe("completa");
    expect(f.level).toBe("propio");
    expect(f.discarded).toEqual([]);
  });

  it.each([
    ["6", undefined],
    ["6.5", "excepcion"],
    ["7", "excepcion"],
    ["7.01", "fuera"],
    ["5", "excepcion"],
    ["4.99", "fuera"],
  ])("a replacement of %s credits: %s", (free, state) => {
    const doubt = totals(plan("6", free));
    expect(doubt?.code === "totales" ? doubt.balance.state : undefined).toBe(
      state,
    );
  });

  it("looks at the whole agreement, not at each match", () => {
    // 7 for 6 and 5 for 6: no match is even and the total is.
    const f = lose(
      semester(
        { o1: { subject: "graphs" }, o2: { subject: "networks" } },
        {
          d1: { subject: "graphs", credits: "7" },
          d2: { subject: "networks", credits: "5" },
          x: { subject: "graphs", credits: "7" },
        },
        [
          [["o1"], ["d1"]],
          [["o2"], ["d2"]],
        ],
        { balance: RULE },
      ),
      "d1",
    );
    expect(totals(f)).toBeUndefined();
    expect(f.balance.before?.state).toBe("igual");
    expect(f.balance.after).toMatchObject({
      difference: ects("1"),
      state: "excepcion",
    });
  });

  it("says nothing without a rule or in another credit system", () => {
    for (const f of [plan("6", "10", null), plan("6", "10", RULE, "CATS")]) {
      expect(totals(f)).toBeUndefined();
      expect(f.balance.after).toBeNull();
    }
  });
});

describe("what can take its place", () => {
  it("offers a free course with words in common, always as not evaluated", () => {
    const f = lose(
      semester(
        { o1: { subject: "graphs" } },
        {
          d1: { subject: "graphs" },
          x: { subject: "graphs" },
          y: { subject: "ethics" },
        },
        [[["o1"], ["d1"]]],
      ),
      "d1",
    );
    expect(options(f)).toEqual(["x"]);
    expect(f).toMatchObject({ level: "propio", looked: 2, unrelated: 1 });
    expect(f.reserve?.id).toBe("edition-x");
    expect(f.alternatives[0]).toMatchObject({
      evaluated: null,
      strength: "completa",
      keepsSemesterCredits: true,
      doubts: [{ code: "sin_evaluar" }],
    });
    // Words that anybody can look for in both guides.
    const words = f.alternatives[0]?.words ?? [];
    expect(words.length).toBeGreaterThanOrEqual(3);
    for (const { word } of words) expect(SUBJECT.graphs).toContain(word);
  });

  it("compares with the lost course too, whatever the language of the origin", () => {
    const f = lose(
      semester(
        { o1: { subject: null, title: "Unidad de grafos" } },
        { d1: { subject: "graphs" }, x: { subject: "graphs" } },
        [[["o1"], ["d1"]]],
      ),
      "d1",
    );
    expect(options(f)).toEqual(["x"]);
    expect(f.alternatives[0]?.words.every((w) => w.with === "destino")).toBe(
      true,
    );
    // Like the one that falls. The origin guide names nothing that we know,
    // which is not the same as having nothing in common.
    expect(f.alternatives[0]).toMatchObject({ strength: "por_comprobar" });
    expect(f.alternatives[0]?.doubts).toContainEqual({
      code: "origen_sin_materia",
      courses: ["Unidad de grafos"],
    });
    const known = lose(
      semester(
        { o1: { subject: "ethics" } },
        { d1: { subject: "graphs" }, x: { subject: "graphs" } },
        [[["o1"], ["d1"]]],
      ),
      "d1",
    );
    expect(known.alternatives[0]).toMatchObject({ strength: "parcial" });
    expect(known.alternatives[0]?.doubts).toContainEqual({
      code: "sin_comun",
      courses: ["Unidad o1"],
    });
  });

  it("10 credits for 6 is the usual case: more is not a shortfall", () => {
    const plan = (rules: RuleRecord[]) =>
      semester(
        { o1: { subject: "graphs", credits: "6" } },
        {
          d1: { subject: "graphs", credits: "10" },
          x: { subject: "graphs", credits: "7.5" },
          y: { subject: "graphs", credits: "5" },
        },
        [[["o1"], ["d1"]]],
        { rules },
      );
    const f = lose(plan([]), "d1");
    expect(f.gap).toEqual(ects("6"));
    const x = f.alternatives.find((a) => a.id === "edition-x");
    expect(x).toMatchObject({
      strength: "completa",
      semester: { destination: ects("7.5") },
      keepsSemesterCredits: false,
    });
    expect(x?.doubts).toContainEqual({
      code: "semestre_con_menos",
      missing: ects("2.5"),
    });
    const y = f.alternatives.find((a) => a.id === "edition-y");
    expect(y?.strength).toBe("parcial");
    expect(y?.doubts).toContainEqual({
      code: "faltan_creditos",
      missing: ects("1"),
    });
    // With a sourced rule of equal credits, 7.5 for 6 is not complete.
    const strict = rule("creditos", "block_credits", {
      system: "ECTS",
      tolerance: "1",
    });
    const ruled = lose(plan([strict]), "d1");
    expect(ruled.alternatives.find((a) => a.id === "edition-x")).toMatchObject({
      strength: "parcial",
    });
    expect(ruled.alternatives.find((a) => a.id === "edition-y")?.strength).toBe(
      "completa",
    );
  });

  it("puts two together when none is enough alone", () => {
    const f = lose(
      semester(
        { o1: { subject: "graphs" }, o2: { subject: "networks" } },
        {
          d1: { subject: "graphs", credits: "12" },
          x: { subject: "graphs", credits: "7.5" },
          y: { subject: "networks", credits: "4.5" },
          z: { subject: "graphs", credits: "4" },
        },
        [[["o1", "o2"], ["d1"]]],
      ),
      "d1",
    );
    const complete = f.alternatives.filter((a) => a.strength === "completa");
    expect(
      complete.map((a) => a.courses.map((c) => c.courseId).sort()),
    ).toEqual([["x", "y"]]);
    expect(complete[0]?.semester.destination).toEqual(ects("12"));
    expect(f.level).toBe("propio");
    expect(f.alternatives.filter((a) => a.strength === "parcial")).toHaveLength(
      3,
    );
  });

  it("credits alone do not cover an origin course", () => {
    // 2:1. The free one is about one of the two.
    const two = lose(
      semester(
        { o1: { subject: "graphs" }, o2: { subject: "ethics" } },
        {
          d1: { subject: ["graphs", "ethics"], credits: "10" },
          x: { subject: "graphs", credits: "10" },
        },
        [[["o1", "o2"], ["d1"]]],
      ),
      "d1",
    );
    expect(two.level).toBe("parcial");
    expect(two.reserve).toBeNull();
    expect(two.alternatives[0]).toMatchObject({
      strength: "parcial",
      keepsSemesterCredits: true,
    });
    expect(two.alternatives[0]?.doubts).toContainEqual({
      code: "sin_comun",
      courses: ["Unidad o2"],
    });

    // 3:2. What stays may talk about some of them, if the lost one did not.
    const three = (d2: Subject[]) =>
      lose(
        semester(
          {
            o1: { subject: "graphs" },
            o2: { subject: "ethics" },
            o3: { subject: "kernels" },
          },
          {
            d1: { subject: "kernels", credits: "10" },
            d2: { subject: d2, credits: "10" },
            x: { subject: "kernels", credits: "10" },
          },
          [
            [
              ["o1", "o2", "o3"],
              ["d1", "d2"],
            ],
          ],
        ),
        "d1",
      );
    expect(three(["graphs", "ethics"]).alternatives[0]?.strength).toBe(
      "completa",
    );
    const missing = three(["graphs"]);
    expect(missing.level).toBe("parcial");
    expect(missing.alternatives[0]?.doubts).toContainEqual({
      code: "sin_comun",
      courses: ["Unidad o2"],
    });
  });

  it("an origin course without a guide is unknown, not covered", () => {
    const input = semester(
      { o1: { subject: "graphs" } },
      { d1: { subject: "graphs" }, x: { subject: "graphs" } },
      [[["o1"], ["d1"]]],
    );
    const f = lose({ ...input, originEditions: [] }, "d1");
    expect(f.alternatives[0]?.strength).toBe("por_comprobar");
    expect(f.alternatives[0]?.doubts).toContainEqual({
      code: "origen_sin_guia",
      courses: ["Unidad o1"],
    });
  });

  it("compares and shows no more than a few of a large catalogue", () => {
    const many = Object.fromEntries(
      Array.from({ length: 60 }, (_, i): [string, Guide] => [
        `x${i}`,
        // In the title, a subject counts however many guides have it.
        { title: `Graph theory ${"abcdefghij"[i % 10]}` },
      ]),
    );
    const f = lose(
      semester(
        { o1: { title: "Teoría de grafos" } },
        { d1: { title: "Graph theory" }, ...many },
        [[["o1"], ["d1"]]],
      ),
      "d1",
    );
    expect(f.alternatives).toHaveLength(MAX_REPLACEMENTS);
    expect(f).toMatchObject({ level: "propio", looked: 60, unrelated: 0 });
  });

  it("only replaces the part that fell of a 1:2", () => {
    const f = lose(
      semester(
        { o1: { subject: "graphs" } },
        {
          d1: { subject: "graphs", credits: "4" },
          d2: { subject: "graphs", credits: "2" },
          x: { subject: "graphs", credits: "4" },
        },
        [[["o1"], ["d1", "d2"]]],
      ),
      "d1",
    );
    // d2 is already in the match: it cannot replace anything of it.
    expect(options(f)).toEqual(["x"]);
    expect(f.alternatives[0]?.block.destination).toEqual(ects("6"));
  });

  it("never offers a course that another match already counts", () => {
    // Two of 6 covered by three of 4. One falls, and the replacement of 6
    // is in use by another match.
    const f = lose(
      semester(
        {
          o1: { subject: "graphs" },
          o2: { subject: "graphs" },
          o3: { subject: "graphs" },
        },
        {
          d1: { subject: "graphs", credits: "4" },
          d2: { subject: "graphs", credits: "4" },
          d3: { subject: "graphs", credits: "4" },
          x: { subject: "graphs", credits: "6" },
        },
        [
          [
            ["o1", "o2"],
            ["d1", "d2", "d3"],
          ],
          [["o3"], ["x"]],
        ],
      ),
      "d1",
    );
    expect(f.alternatives).toEqual([]);
    expect(f.level).toBe("ninguno");
    expect(f.reserve).toBeNull();
    expect(f.gap).toEqual(ects("4"));
    expect(f.untouched).toEqual(["b2"]);
    expect(f.discarded).toEqual([
      expect.objectContaining({
        reason: "en_otra_union",
        blockId: "b2",
        course: expect.objectContaining({ courseId: "x" }),
      }),
    ]);
  });

  it("leaves out what is taught when the student is not there", () => {
    const f = lose(
      semester(
        { o1: { subject: "graphs" } },
        {
          d1: { subject: "graphs" },
          other: { subject: "graphs", period: "S2" },
          unknown: { subject: "graphs", period: "desconocido" },
          year: { subject: "graphs", period: "anual" },
        },
        [[["o1"], ["d1"]]],
      ),
      "d1",
    );
    // A whole year does not fit in a stay of one semester.
    expect(options(f)).toEqual(["unknown"]);
    expect(f.discarded.map((d) => [d.course.courseId, d.reason])).toEqual([
      ["other", "otro_periodo"],
      ["year", "otro_periodo"],
    ]);
    const doubts = (id: string) =>
      f.alternatives.find((a) => a.id === `edition-${id}`)?.doubts;
    // Unknown is a question, not a reason to leave it out.
    expect(doubts("unknown")).toContainEqual({
      code: "periodo_desconocido",
      courses: ["Unidad unknown"],
    });
  });

  it("asks when the period of the stay is the unknown one", () => {
    const plan = semester(
      { o1: { subject: "graphs" } },
      {
        d1: { subject: "graphs" },
        x: { subject: "graphs", period: "S2" },
      },
      [[["o1"], ["d1"]]],
    );
    const unknown = lose({ ...plan, mobilityPeriod: "desconocido" }, "d1");
    expect(codes(unknown)).toEqual(
      expect.arrayContaining(["tu_periodo_desconocido", "otro_semestre"]),
    );
    const year = lose({ ...plan, mobilityPeriod: "anual" }, "d1");
    expect(codes(year)).toEqual(["sin_evaluar", "otro_semestre"]);
  });

  it("a rule on periods decides over the dates, with its quote", () => {
    const plan = (compatible: Record<string, string[]>) =>
      semester(
        { o1: { subject: "graphs" } },
        { d1: { subject: "graphs" }, x: { subject: "graphs", period: "S2" } },
        [[["o1"], ["d1"]]],
        { rules: [rule("periodo", "period", { compatible })] },
      );
    expect(options(lose(plan({ S1: ["S1", "S2"] }), "d1"))).toEqual(["x"]);
    const out = lose(plan({ S1: ["S1"] }), "d1");
    expect(out.alternatives).toEqual([]);
    expect(out.discarded[0]).toMatchObject({
      reason: "norma",
      verdicts: [
        {
          ruleId: "periodo",
          verdict: "no_cumple",
          sourceQuote: "Cita ficticia de periodo.",
        },
      ],
    });
  });

  it("a language the student does not speak is not a replacement", () => {
    const destination: Record<string, Guide> = {
      d1: { subject: "graphs" },
      norwegian: { subject: "graphs", languages: ["Noruego"] },
      silent: { subject: "graphs", languages: [] },
    };
    const joined: [string[], string[]][] = [[["o1"], ["d1"]]];
    const f = lose(
      semester({ o1: { subject: "graphs" } }, destination, joined),
      "d1",
    );
    expect(options(f)).toEqual(["silent"]);
    expect(codes(f)).toContain("idioma_desconocido");
    expect(f.discarded).toEqual([
      expect.objectContaining({ reason: "idioma" }),
    ]);
    // Unless the semester already has a course in that language.
    const chosen = lose(
      semester(
        { o1: { subject: "graphs" } },
        { ...destination, d1: { subject: "graphs", languages: ["Noruego"] } },
        joined,
      ),
      "d1",
    );
    expect(options(chosen)).toContain("norwegian");
    // Offered, but never without saying it: a bilingual guide is enough.
    const bilingual = lose(
      semester(
        { o1: { subject: "graphs" } },
        {
          d1: { subject: "graphs", languages: ["Inglés", "Noruego"] },
          norwegian: { subject: "graphs", languages: ["Noruego"] },
        },
        joined,
      ),
      "d1",
    );
    for (const f of [chosen, bilingual])
      expect(
        f.alternatives.find((a) => a.id === "edition-norwegian")?.doubts,
      ).toContainEqual({
        code: "idioma_fuera",
        courses: ["Unidad norwegian"],
      });
  });

  it("says when the guide is of another year", () => {
    const f = lose(
      semester(
        { o1: { subject: "graphs" } },
        {
          d1: { subject: "graphs" },
          x: { subject: "graphs", year: "2024-25" },
        },
        [[["o1"], ["d1"]]],
      ),
      "d1",
    );
    expect(f.alternatives[0]?.doubts).toContainEqual({
      code: "guia_otro_curso",
      courses: ["Unidad x"],
      years: ["2024-25"],
    });
  });

  it("without guides to compare it does not say that there is none", () => {
    const input = semester(
      { o1: { subject: "graphs" } },
      { d1: { subject: "graphs" }, x: { subject: "graphs" } },
      [[["o1"], ["d1"]]],
    );
    expect(lose({ ...input, destinationEditions: [] }, "d1").level).toBe(
      "no_se_puede_comprobar",
    );
    const blind = lose(
      {
        ...input,
        originEditions: [],
        destinationEditions: input.destinationEditions.filter(
          (e) => e.courseId !== "d1",
        ),
      },
      "d1",
    );
    expect(blind).toMatchObject({
      level: "no_se_puede_comprobar",
      alternatives: [],
    });
    // The loss itself is still known.
    expect(blind.destinationCredits.after).toEqual(ects("0"));
  });

  it("leaves out a guide whose credits cannot be read", () => {
    const f = lose(
      semester(
        { o1: { subject: "graphs" } },
        {
          d1: { subject: "graphs" },
          x: { subject: "graphs", credits: "6-12" },
        },
        [[["o1"], ["d1"]]],
      ),
      "d1",
    );
    expect(f.alternatives).toEqual([]);
  });
});

describe("what an analysis already evaluated", () => {
  const plan = (evaluated: SemesterFallbackInput["evaluated"]) =>
    semester(
      {
        o1: { subject: "graphs" },
        o2: { subject: "networks" },
        o3: { subject: "kernels" },
      },
      {
        d1: { subject: ["graphs", "networks"], credits: "12" },
        d3: { subject: "kernels" },
        x: { subject: ["graphs", "networks"], credits: "12" },
        y: { subject: "vision" },
      },
      [
        [["o1", "o2"], ["d1"]],
        [["o3"], ["d3"]],
      ],
      { evaluated },
    );
  const offer = {
    id: "a1",
    status: "condicional" as const,
    originKeys: ["o1", "o2"],
    destinationKeys: ["x"],
    doubts: [{ message: "Falta ver las prácticas.", sourceUrl: null }],
  };

  it("goes first, keeps its doubts and is not repeated as not evaluated", () => {
    const f = lose(plan([offer]), "d1");
    expect(f.alternatives).toHaveLength(1);
    expect(f.alternatives[0]).toMatchObject({
      evaluated: { blockId: "a1", status: "condicional" },
      strength: "completa",
      doubts: [{ code: "analisis", message: "Falta ver las prácticas." }],
    });
  });

  it("counts even without words in common: somebody read both guides", () => {
    const f = lose(
      plan([
        {
          ...offer,
          status: "recomendada",
          originKeys: ["o1"],
          destinationKeys: ["y"],
          doubts: [],
        },
      ]),
      "d1",
    );
    const y = f.alternatives.find((a) => a.id === "a1");
    // It only covers one of the two origin courses.
    expect(y).toMatchObject({
      strength: "parcial",
      block: { origin: ects("6") },
    });
    expect(y?.doubts).toContainEqual({
      code: "deja_origen",
      courses: ["Unidad o2"],
    });
    // Both tables of the agreement would change.
    expect(keys(y?.changes.origin.out ?? [])).toEqual(["o2"]);
    expect(keys(y?.changes.destination.out ?? [])).toEqual(["d1"]);
    expect(keys(y?.changes.destination.in ?? [])).toEqual(["y"]);
  });

  it("is not offered once more as not evaluated, alone or in the same pair", () => {
    // It only read it for o1: it is not a whole one for o1 and o2.
    const f = lose(plan([{ ...offer, originKeys: ["o1"] }]), "d1");
    expect(f.alternatives).toHaveLength(1);
    expect(f.alternatives[0]).toMatchObject({
      strength: "parcial",
      evaluated: { blockId: "a1" },
    });
    expect(f.level).toBe("parcial");
    const pair = lose(
      semester(
        { o1: { subject: "graphs" } },
        {
          d1: { subject: "graphs" },
          x: { subject: "graphs", credits: "3" },
          y: { subject: "graphs", credits: "3" },
        },
        [[["o1"], ["d1"]]],
        {
          evaluated: [
            {
              ...offer,
              status: "recomendada",
              originKeys: ["o1"],
              destinationKeys: ["x", "y"],
            },
          ],
        },
      ),
      "d1",
    );
    expect(options(pair)).toEqual(["x+y"]);
    expect(pair.alternatives[0]?.evaluated?.status).toBe("recomendada");
  });

  it("is not offered if it would break another match", () => {
    for (const broken of [
      { ...offer, originKeys: ["o1", "o3"] },
      { ...offer, destinationKeys: ["d3"] },
      { ...offer, destinationKeys: ["d1"] },
      { ...offer, destinationKeys: ["x", "gone"] },
    ])
      expect(
        lose(plan([broken]), "d1").alternatives.filter((a) => a.evaluated),
      ).toEqual([]);
  });

  it("says what it releases of a 1:2", () => {
    const f = lose(
      semester(
        { o1: { subject: "graphs" } },
        {
          d1: { subject: "graphs", credits: "4" },
          d2: { subject: "graphs", credits: "2" },
          x: { subject: "graphs", credits: "6" },
        },
        [[["o1"], ["d1", "d2"]]],
        { evaluated: [{ ...offer, originKeys: ["o1"], doubts: [] }] },
      ),
      "d1",
    );
    expect(f.alternatives[0]).toMatchObject({
      evaluated: { blockId: "a1" },
      semester: { destination: ects("6") },
      doubts: [{ code: "suelta_destino", courses: ["Unidad d2"] }],
      changes: {
        origin: { out: [], in: [] },
        destination: {
          out: [{ key: "d1" }, { key: "d2" }],
          in: [{ key: "x" }],
        },
      },
    });
  });
});

describe("a replacement for each course, prepared beforehand", () => {
  it("does not keep the same course for two", () => {
    const input = semester(
      { o1: { subject: "graphs" }, o2: { subject: "graphs" } },
      {
        d1: { subject: "graphs" },
        d2: { subject: "graphs" },
        x: { subject: "graphs" },
      },
      [
        [["o1"], ["d1"]],
        [["o2"], ["d2"]],
      ],
    );
    const { courses } = semesterFallback(input);
    expect(courses.map((c) => c.level)).toEqual(["propio", "compartido"]);
    expect(courses.map((c) => c.reserve?.id ?? null)).toEqual([
      "edition-x",
      null,
    ]);
    // Alone, any of the two could use it.
    expect(courses.map(options)).toEqual([["x"], ["x"]]);
  });

  it("keeps first the one that leaves the totals even, however close another is", () => {
    const plan = (free: Record<string, string>) =>
      lose(
        semester(
          { o1: { subject: "graphs" }, o2: { credits: "24" } },
          {
            d1: { subject: "graphs" },
            d2: { credits: "24" },
            // Closer by its title too.
            ...Object.fromEntries(
              Object.entries(free).map(([key, credits]) => [
                key,
                key === "near"
                  ? { subject: "graphs" as const, credits, title: "Unidad o1" }
                  : { subject: "graphs" as const, credits, title: "Otra" },
              ]),
            ),
          },
          [
            [["o1"], ["d1"]],
            [["o2"], ["d2"]],
          ],
          { balance: { maximum: "1", system: "ECTS" } },
        ),
        "d1",
      ).reserve?.id;
    expect(plan({ near: "10", even: "6" })).toBe("edition-even");
    expect(plan({ near: "10", one: "7" })).toBe("edition-one");
    expect(plan({ near: "7", even: "6" })).toBe("edition-even");
    expect(plan({ near: "10" })).toBe("edition-near");
  });

  it("gives up a first choice so that another course has one", () => {
    const { courses } = semesterFallback(
      semester(
        { o1: { subject: "graphs" }, o2: { subject: "networks" } },
        {
          d1: { subject: "graphs" },
          d2: { subject: "networks" },
          x: { subject: ["graphs", "networks"] },
          y: { subject: "graphs" },
        },
        [
          [["o1"], ["d1"]],
          [["o2"], ["d2"]],
        ],
      ),
    );
    expect(courses.map((c) => c.reserve?.id)).toEqual([
      "edition-y",
      "edition-x",
    ]);
  });
});

describe("a whole semester of 30 ECTS, one course less each time", () => {
  /** Five of 6 at home; two of 10, one of 6 and one of 4 at the destination. */
  const input = semester(
    {
      o1: { subject: "graphs" },
      o2: { subject: "networks" },
      o3: { subject: "kernels" },
      o4: { subject: "inference" },
      o5: { subject: "vision" },
    },
    {
      d1: { subject: ["graphs", "networks"], credits: "10" },
      d2: { subject: "kernels", credits: "10" },
      d3: { subject: "inference", credits: "6" },
      d4: { subject: "vision", credits: "4" },
      x1: { subject: ["graphs", "networks"], credits: "10" },
      x2: { subject: "kernels", credits: "7.5" },
      x4: { subject: "vision", credits: "5" },
      x5: { subject: "ethics", credits: "10" },
    },
    [
      [["o1", "o2"], ["d1"]],
      [["o3"], ["d2"]],
      [["o4"], ["d3"]],
      [["o5"], ["d4"]],
    ],
    { rules: [minimum("20")] },
  );
  const result = semesterFallback(input);

  it.each([
    ["d1", "b1", ["o1", "o2"], "20", "no_se_puede_comprobar", "propio"],
    ["d2", "b2", ["o3"], "20", "cumple", "propio"],
    ["d3", "b3", ["o4"], "24", "cumple", "ninguno"],
    ["d4", "b4", ["o5"], "26", "cumple", "propio"],
  ])(
    "%s touches only %s and works out the whole again",
    (key, blockId, uncovered, after, verdict, level) => {
      const f = result.courses.find((c) => c.course.key === key);
      if (!f) throw new Error(key);
      expect(f.blockId).toBe(blockId);
      expect(keys(f.uncovered)).toEqual(uncovered);
      expect(f.untouched).toEqual(
        input.blocks.map((b) => b.id).filter((id) => id !== blockId),
      );
      expect(f.destinationCredits).toEqual({
        before: ects("30"),
        after: ects(after),
      });
      expect(f.minimum.after[0]?.verdict).toBe(verdict);
      expect(f.level).toBe(level);
    },
  );

  it("says clearly which one has no way out", () => {
    const f = result.courses.find((c) => c.course.key === "d3");
    expect(f).toMatchObject({ alternatives: [], reserve: null, unrelated: 4 });
  });

  it("counts the cases that keep the 30, never a probability", () => {
    // d2 has a replacement, but of 7.5: the semester is left with 27.5.
    expect(semesterResilience(result)).toEqual({
      credits: ects("30"),
      cases: 4,
      kept: 2,
      pending: 0,
      unknown: 0,
    });
  });

  it("does not count as kept what still has something in the way", () => {
    const one = (x: Guide, extra: Partial<SemesterFallbackInput> = {}) =>
      semesterResilience(
        semesterFallback(
          semester(
            { o1: { subject: "graphs" } },
            { d1: { subject: "graphs" }, x: { subject: "graphs", ...x } },
            [[["o1"], ["d1"]]],
            extra,
          ),
        ),
      );
    expect(one({})).toMatchObject({ kept: 1, unknown: 0 });
    const unknown = { kept: 0, unknown: 1 };
    expect(one({ period: "desconocido" })).toMatchObject(unknown);
    expect(one({ languages: [] })).toMatchObject(unknown);
    expect(one({}, { mobilityPeriod: "desconocido" })).toMatchObject(unknown);
    expect(one({ period: "anual" })).toMatchObject({ kept: 0, unknown: 0 });
    const balance = { maximum: "1", system: "ECTS" };
    expect(one({ credits: "10" }, { balance })).toMatchObject({
      kept: 0,
      pending: 1,
      unknown: 0,
    });
    // One of difference is inside the margin of the rule.
    expect(one({ credits: "7" }, { balance })).toMatchObject({ kept: 1 });
    // A rule in another credit system: it cannot be checked.
    const other = rule("creditos", "block_credits", {
      system: "CATS",
      tolerance: "1",
    });
    expect(one({}, { rules: [other] })).toMatchObject(unknown);
  });

  it("does not count as lost what could not be checked", () => {
    expect(
      semesterResilience(
        semesterFallback({ ...input, destinationEditions: [] }),
      ),
    ).toMatchObject({ cases: 4, kept: 0, unknown: 4 });
  });
});

describe("subjects that the glossary does not have", () => {
  /** Titles alone: neither guide has a syllabus. */
  const falls = (origin: string, lost: string, free: Record<string, Guide>) =>
    semesterFallback(
      semester(
        { o1: { title: origin } },
        {
          d1: { title: lost },
          ...free,
        },
        [[["o1"], ["d1"]]],
      ),
    );

  it("cannot be compared: neither «there is none» nor a lost case", () => {
    const f = falls("Geología estructural", "Structural Geology", {
      x: { subject: "graphs" },
    });
    expect(f.courses[0]).toMatchObject({
      level: "no_se_puede_comprobar",
      unread: "sin_materia",
      alternatives: [],
      unrelated: 1,
    });
    expect(semesterResilience(f)).toMatchObject({ kept: 0, unknown: 1 });
  });

  it("without guides it is another reason", () => {
    const input = semester({ o1: {} }, { d1: {} }, [[["o1"], ["d1"]]]);
    expect(
      semesterFallback({ ...input, destinationEditions: [] }).courses[0],
    ).toMatchObject({ level: "no_se_puede_comprobar", unread: "sin_guias" });
  });

  it("once one side is known, or nothing is left to look at, there is none", () => {
    expect(
      falls("Teoría de grafos", "Structural Geology", {
        x: { subject: "ethics" },
      }).courses[0],
    ).toMatchObject({ level: "ninguno", unread: null });
    // The only free guide is out because of its dates, whatever it is about.
    expect(
      falls("Geología estructural", "Structural Geology", {
        x: { period: "S2" },
      }).courses[0],
    ).toMatchObject({ level: "ninguno", unread: null, unrelated: 0 });
  });

  it.each([
    ["Structural Geology", "Structural Geology"],
    ["Structural Geology", "Advanced Structural Geology"],
    ["Structural Geology I", "Introduction to Structural Geology"],
    ["Paleontología", "Paleontologia II"],
  ])("«%s» and «%s» have the title in common", (lost, title) => {
    const f = falls("Zzz", lost, { x: { title } }).courses[0];
    expect(f?.alternatives).toHaveLength(1);
    expect(f?.alternatives[0]?.words).toEqual([
      { word: title, other: lost, with: "destino" },
    ]);
    // The origin was not read: it may be covered or not.
    expect(f?.alternatives[0]).toMatchObject({
      strength: "por_comprobar",
      doubts: expect.arrayContaining([
        { code: "origen_sin_materia", courses: ["Zzz"] },
      ]),
    });
    expect(f?.level).toBe("propio");
  });

  it("covers the origin course whose title it has", () => {
    expect(
      falls("Paleontología", "Zzz", { x: { title: "Paleontología básica" } })
        .courses[0]?.alternatives[0],
    ).toMatchObject({ strength: "completa" });
  });

  it.each([
    ["Structural Geology", "Historical Geology"],
    ["Structural Geology", "Structural Geology of Iceland"],
    ["Bachelor Thesis", "Bachelor Thesis"],
    ["Research Project II", "Research Project"],
    ["Prácticas externas", "Prácticas externas"],
    ["Trabajo fin de grado", "Trabajo fin de grado"],
    ["Special Topics", "Special Topics"],
    ["Introduction to Design", "Design"],
    ["Advanced Seminar", "Advanced Seminar"],
    ["Introduction", "Introduction"],
  ])("«%s» and «%s» say nothing", (lost, title) => {
    const f = falls("Zzz", lost, { x: { title } }).courses[0];
    expect(f?.alternatives).toEqual([]);
    expect(f?.level).toBe("no_se_puede_comprobar");
  });
});

describe("courses that an analysis recommends one by one", () => {
  const evaluated = (
    id: string,
    originKeys: string[],
    destinationKeys: string[],
  ) => ({
    id,
    status: "recomendada" as const,
    originKeys,
    destinationKeys,
    doubts: [],
  });
  const both = (list: ReturnType<typeof evaluated>[]) =>
    semesterFallback(
      semester(
        { o1: { subject: "graphs" }, o2: { subject: "ethics" } },
        {
          d1: { credits: "12" },
          x: { subject: "graphs" },
          y: { subject: "ethics" },
        },
        [[["o1", "o2"], ["d1"]]],
        { evaluated: list },
      ),
    ).courses[0];

  it("still make a pair for a 2:1, not evaluated as such", () => {
    const f = both([
      evaluated("e1", ["o1"], ["x"]),
      evaluated("e2", ["o2"], ["y"]),
    ]);
    expect(f?.alternatives.map((a) => [a.id, a.strength])).toEqual([
      ["edition-x+edition-y", "completa"],
      ["e1", "parcial"],
      ["e2", "parcial"],
    ]);
    expect(f?.alternatives[0]?.evaluated).toBeNull();
    expect(f?.level).toBe("propio");
  });

  it("also with one that nobody evaluated", () => {
    const f = both([evaluated("e1", ["o1"], ["x"])]);
    expect(f?.alternatives.map((a) => a.id)).toEqual([
      "edition-x+edition-y",
      "e1",
      "edition-y",
    ]);
  });

  it("the pair the analysis read is not offered as not evaluated", () => {
    const f = both([evaluated("e1", ["o1"], ["x", "y"])]);
    expect(f?.alternatives.map((a) => a.id)).toEqual(["e1"]);
  });
});

describe("what still has something in the way", () => {
  const graphs = (free: Record<string, Guide>, d1: Guide = {}) =>
    semesterFallback(
      semester(
        { o1: { subject: "graphs", title: "Teoría de grafos" } },
        { d1, ...free },
        [[["o1"], ["d1"]]],
        { balance: { maximum: "1", system: "ECTS" } },
      ),
    );
  const same = { subject: "graphs", title: "Teoría de grafos" } as const;

  it.each([
    ["a language out of the profile", { languages: ["Noruego"] }],
    ["an unknown language", { languages: [] }],
    ["an unknown period", { period: "desconocido" as const }],
  ])("%s goes behind, however close the guide is", (_, doubt) => {
    const f = graphs(
      { x: { ...same, ...doubt }, y: { subject: "graphs", title: "Otra" } },
      { languages: ["Inglés", "Noruego"] },
    ).courses[0];
    expect(f?.alternatives.map((a) => a.courses[0]?.courseId)).toEqual([
      "y",
      "x",
    ]);
    expect(f?.reserve?.courses[0]?.courseId).toBe("y");
    // Also behind one that asks for the exception on the totals.
    const g = graphs(
      { x: { ...same, ...doubt }, y: { subject: "graphs", credits: "7" } },
      { languages: ["Inglés", "Noruego"] },
    ).courses[0];
    expect(g?.reserve?.courses[0]?.courseId).toBe("y");
  });

  it("is kept in reserve when there is nothing else", () => {
    const f = graphs({ x: { ...same, languages: [] } }).courses[0];
    expect(f?.reserve?.courses[0]?.courseId).toBe("x");
  });

  it("what is known and has to be settled is not «cannot be checked»", () => {
    const count = (x: Guide) =>
      semesterResilience(
        graphs(
          { x: { subject: "graphs", ...x } },
          { languages: ["Inglés", "Noruego"] },
        ),
      );
    const pending = { kept: 0, pending: 1, unknown: 0 };
    expect(count({ credits: "10" })).toMatchObject(pending);
    expect(count({ languages: ["Noruego"] })).toMatchObject(pending);
    const unknown = { kept: 0, pending: 0, unknown: 1 };
    expect(count({ languages: [] })).toMatchObject(unknown);
    expect(count({ period: "desconocido" })).toMatchObject(unknown);
    // One thing to settle and another that is not known.
    expect(count({ credits: "10", languages: [] })).toMatchObject(unknown);
    expect(count({})).toMatchObject({ kept: 1, pending: 0, unknown: 0 });
  });
});

describe("in any semester", () => {
  /** Small deterministic generator: the same cases in every run. */
  function random(seed: number) {
    let state = seed;
    return (n: number) => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((state / 2_147_483_648) * n);
    };
  }
  const subjects = Object.keys(SUBJECT) as Subject[];
  const credits = ["2.5", "4", "4.35", "5", "6", "7.5", "10", "12"];
  const periods = ["S1", "S1", "S1", "S2", "anual", "desconocido"] as const;

  function anySemester(seed: number): SemesterFallbackInput {
    const pick = random(seed);
    const of = <T>(list: readonly T[]) => list[pick(list.length)] as T;
    const some = (prefix: string, n: number) =>
      Object.fromEntries(
        Array.from({ length: n }, (_, i): [string, Guide] => [
          `${prefix}${i}`,
          { subject: of(subjects), credits: of(credits), period: of(periods) },
        ]),
      );
    const origin = some("o", 6);
    const destination = some("d", 14);
    const [from, to] = [Object.keys(origin), Object.keys(destination)];
    const joined: [string[], string[]][] = [];
    while (from.length > 0 && joined.length < 4)
      joined.push([
        from.splice(0, 1 + pick(2)),
        to.splice(pick(to.length - 3), 1 + pick(3)),
      ]);
    return semester(origin, destination, joined, {
      rules: pick(2) ? [minimum("20")] : [],
    });
  }

  it("no credit counts twice, nothing else moves and the order is the same", () => {
    let seen = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const input = anySemester(seed);
      const before = structuredClone({ ...input, speaks: null });
      const result = semesterFallback(input);
      expect({ ...input, speaks: null }).toEqual(before);
      const reserved = new Set<string>();
      for (const f of result.courses) {
        const others = input.blocks.filter((b) => b.id !== f.blockId);
        const elsewhere = new Set(
          others.flatMap((b: SemesterBlock) => keys(b.destination)),
        );
        const rest = [
          ...others.flatMap((b) => b.destination),
          ...f.remaining,
        ].map((c) => c.creditsValue);
        expect(f.untouched).toEqual(others.map((b) => b.id));
        expect(f.destinationCredits.after?.amount).toBe(sumExactCredits(rest));
        for (const a of f.alternatives) {
          seen++;
          const added = a.courses.map((c) => c.courseId);
          expect(new Set(added).size).toBe(added.length);
          for (const key of added) {
            expect(elsewhere.has(key)).toBe(false);
            expect(keys(f.remaining)).not.toContain(key);
            expect(key).not.toBe(f.course.key);
          }
          for (const c of a.courses)
            expect(["S1", "desconocido"]).toContain(c.periodNormalized);
          expect(a.semester.destination?.amount).toBe(
            sumExactCredits([...rest, ...a.courses.map((c) => c.creditsValue)]),
          );
          expect(a.doubts.map((d) => d.code)).toContain("sin_evaluar");
          if (a.strength === "completa" && a.block.destination) {
            const need = f.gap?.amount ?? "0";
            const have = sumExactCredits(a.courses.map((c) => c.creditsValue));
            expect(
              compareExactCredits(have, need) >= 0 ||
                compareExactCredits(have, f.course.creditsValue) >= 0,
            ).toBe(true);
          }
        }
        for (const c of f.reserve?.courses ?? []) {
          expect(reserved.has(c.courseId)).toBe(false);
          reserved.add(c.courseId);
        }
        expect(f.level === "propio").toBe(f.reserve !== null);
      }
      // The order in which the guides arrive changes nothing.
      const shuffled = semesterFallback({
        ...input,
        destinationEditions: [...input.destinationEditions].reverse(),
        originEditions: [...input.originEditions].reverse(),
      });
      expect(shuffled).toEqual(result);
    }
    expect(seen).toBeGreaterThan(100);
  }, 20_000);
});
