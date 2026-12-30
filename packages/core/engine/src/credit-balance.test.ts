import type { RuleRecord } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import glossary from "./academic-glossary.json" with { type: "json" };
import { compareExactCredits, sumExactCredits } from "./analysis-credits.ts";
import type { AnalysisEditionInput } from "./analysis-types.ts";
import {
  type EvaluatedBlock,
  type SemesterCourse,
  subjectReader,
} from "./course-fallback.ts";
import {
  type BalanceChange,
  type BalanceProposal,
  type BalanceWork,
  balanceProposals,
  type CreditBalanceInput,
  MAX_PROPOSALS,
  semesterTotals,
  splitBlock,
} from "./credit-balance.ts";

/** Everything here is fictional: two universities, their guides and rules. */
const HOME = "10000000-0000-4000-8000-000000000001";
const AWAY = "20000000-0000-4000-8000-000000000002";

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
const SUBJECTS = Object.keys(SUBJECT) as Subject[];

type Guide = {
  about?: readonly Subject[];
  credits?: string;
  system?: string;
  period?: AnalysisEditionInput["periodNormalized"];
  languages?: string[];
  year?: string;
};

const guide = (
  key: string,
  institutionId: string,
  g: Guide,
): AnalysisEditionInput => ({
  editionId: `edition-${key}`,
  courseId: key,
  institutionId,
  code: key.toUpperCase(),
  title: `Unidad ${key}`,
  academicYear: g.year ?? "2026-27",
  creditsValue: g.credits ?? "6",
  creditsSystem: g.system ?? "ECTS",
  periodRaw: null,
  periodNormalized: g.period ?? "S1",
  languages: g.languages ?? ["Inglés"],
  contents: g.about?.length
    ? g.about.map((s) => SUBJECT[s]).join(". ")
    : "Otras cosas.",
  learningOutcomes: null,
  extractionId: `extraction-${key}`,
  fieldFragmentRefs: {},
  sourceUrl: `https://example.test/${key}`,
});

const item = (e: AnalysisEditionInput): SemesterCourse => ({
  key: e.courseId,
  title: e.title,
  creditsValue: e.creditsValue,
  creditsSystem: e.creditsSystem,
  period: e.periodNormalized,
});

const minimum = (amount: string) =>
  ({
    id: "minimo",
    institutionId: HOME,
    centreId: null,
    degreeId: null,
    studyPlanId: null,
    previousId: null,
    type: "minimum_load",
    status: "published",
    params: { mode: "credits", system: "ECTS", minimum: amount },
    validFrom: "2026-01-01",
    validUntil: null,
    sourceUrl: "https://example.test/minimo",
    sourceQuote: "Cita ficticia del mínimo.",
  }) as RuleRecord;

function semester(
  origin: Record<string, Guide>,
  destination: Record<string, Guide>,
  joined: [string[], string[]][],
  extra: Partial<CreditBalanceInput> = {},
): CreditBalanceInput {
  const from = Object.entries(origin).map(([k, g]) => guide(k, HOME, g));
  const to = Object.entries(destination).map(([k, g]) => guide(k, AWAY, g));
  const pick = (list: AnalysisEditionInput[], keys: string[]) =>
    keys.map((key) => {
      const e = list.find((x) => x.courseId === key);
      if (!e) throw new Error(key);
      return item(e);
    });
  return {
    blocks: joined.map(([a, b], i) => ({
      id: `b${i + 1}`,
      origin: pick(from, a),
      destination: pick(to, b),
      evaluated: false,
    })),
    chosen: new Set(Object.keys(origin)),
    originEditions: from,
    destinationEditions: to,
    evaluated: [],
    rules: [],
    asOf: "2026-12-29",
    scope: {
      institutionId: HOME,
      centreId: null,
      degreeId: "30000000-0000-4000-8000-000000000003",
      studyPlanId: null,
    },
    mobilityPeriod: "S1",
    academicYear: "2026-27",
    studentLanguages: ["Inglés"],
    speaks: (languages) =>
      languages.length === 0 ? null : languages.includes("Inglés"),
    balance: { maximum: "1", system: "ECTS" },
    ...extra,
  };
}

const propose = (input: CreditBalanceInput) =>
  balanceProposals(input, subjectReader(input.destinationEditions)).list;

/** `anadir o2`, `cambiar d1>d2`, `unir o1+o2:d1`. */
const nameOf = (c: BalanceChange) => {
  const keys = (list: readonly SemesterCourse[]) =>
    list.map((x) => x.key).join("+");
  const both = ({ origin, destination }: BalanceChange["in"]) =>
    [keys(origin), keys(destination)].filter(Boolean).join(":");
  return `${c.kind} ${[both(c.out), both(c.in)].filter(Boolean).join(">")}`;
};
const names = (p: BalanceProposal | undefined) => p?.changes.map(nameOf) ?? [];
const figures = (p: BalanceProposal | undefined) =>
  p && [p.balance.destination.amount, p.balance.origin.amount, p.balance.state];
const codes = (p: BalanceProposal | undefined) =>
  p?.doubts.map((d) => d.code) ?? [];

/** Applied apart from the engine, to check what each proposal says. */
function apply(input: CreditBalanceInput, changes: readonly BalanceChange[]) {
  const blocks = input.blocks.map((b) => ({
    id: b.id,
    origin: b.origin.map((c) => c.key),
    destination: b.destination.map((c) => c.key),
  }));
  for (const [i, c] of changes.entries()) {
    let block = blocks.find((b) => b.id === c.blockId);
    if (!block) {
      expect(c.blockId).toBeNull();
      block = { id: `nueva-${i}`, origin: [], destination: [] };
      blocks.push(block);
    }
    for (const side of ["origin", "destination"] as const) {
      const out = c.out[side].map((x) => x.key);
      for (const key of out) expect(block[side]).toContain(key);
      block[side] = [
        ...block[side].filter((key) => !out.includes(key)),
        ...c.in[side].map((x) => x.key),
      ].sort();
      expect(c.after[side].map((x) => x.key)).toEqual(block[side]);
    }
  }
  return blocks.filter((b) => b.origin.length + b.destination.length > 0);
}

describe("the two totals", () => {
  const totals = (input: CreditBalanceInput, rule = true) =>
    semesterTotals(input.blocks, rule ? input.balance : null);

  it("compares them with the rule, and only gives them without one", () => {
    const input = semester({ o1: {} }, { d1: { credits: "10" } }, [
      [["o1"], ["d1"]],
    ]);
    expect(totals(input).balance).toMatchObject({
      state: "fuera",
      difference: { amount: "4", system: "ECTS" },
    });
    expect(totals(input, false)).toMatchObject({
      balance: null,
      unknown: null,
      totals: { difference: { amount: "4" } },
    });
  });

  it("says why there are none", () => {
    const course = { o1: {}, o2: {} };
    expect(totals(semester(course, {}, [])).unknown).toBe("vacio");
    const twice = semester(course, { d1: {} }, [
      [["o1"], ["d1"]],
      [["o2"], ["d1"]],
    ]);
    expect(totals(twice).unknown).toBe("repetida");
    expect(propose(twice)).toEqual([]);
    const systems = semester(course, { d1: { system: "CFU" } }, [
      [["o1"], ["d1"]],
    ]);
    expect(totals(systems).unknown).toBe("sistemas");
    expect(propose(systems)).toEqual([]);
    const unreadable = semester(course, { d1: { credits: "seis" } }, [
      [["o1"], ["d1"]],
    ]);
    expect(totals(unreadable).unknown).toBe("creditos");
    expect(propose(unreadable)).toEqual([]);
  });

  it("converts nothing: a rule in another system says nothing of them", () => {
    const hp = semester(
      { o1: { system: "HP" }, o2: { system: "HP", about: ["graphs"] } },
      { d1: { system: "HP", credits: "10", about: ["graphs"] } },
      [[["o1"], ["d1"]]],
    );
    expect(totals(hp)).toMatchObject({
      balance: null,
      totals: { difference: { amount: "4", system: "HP" } },
    });
    expect(propose(hp)).toEqual([]);
  });
});

describe("combinations that bring the totals closer", () => {
  it("5 of 6 for 3 of 10: joins what is left two by two", () => {
    const [best] = propose(
      semester(
        {
          o1: { about: ["graphs"] },
          o2: { about: ["graphs"] },
          o3: { about: ["networks"] },
          o4: { about: ["networks"] },
          o5: { about: ["kernels"] },
        },
        {
          d1: { credits: "10", about: ["graphs"] },
          d2: { credits: "10", about: ["networks"] },
          d3: { credits: "10", about: ["kernels"] },
        },
        [
          [["o5"], ["d3"]],
          [["o1"], ["d1"]],
        ],
      ),
    );
    expect(figures(best)).toEqual(["30", "30", "igual"]);
    expect(names(best)).toEqual(["anadir o2", "unir o3+o4:d2"]);
  });

  it("two of the destination for one, and two for three", () => {
    const [two] = propose(
      semester(
        { o1: { credits: "12", about: ["graphs"] } },
        { d1: { about: ["graphs"] }, d2: { about: ["graphs"] } },
        [[["o1"], ["d1"]]],
      ),
    );
    expect(names(two)).toEqual(["anadir d2"]);
    expect(two?.doubts).toContainEqual({
      code: "va_entera",
      origin: ["Unidad o1"],
      destination: ["Unidad d1", "Unidad d2"],
    });
    const [three] = propose(
      semester(
        {
          o1: { credits: "4", about: ["graphs"] },
          o2: { credits: "4", about: ["graphs"] },
          o3: { credits: "4", about: ["graphs"] },
        },
        { d1: { about: ["graphs"] }, d2: { about: ["graphs"] } },
        [[["o1"], ["d1", "d2"]]],
      ),
    );
    expect(names(three)).toEqual(["anadir o2+o3"]);
    expect(figures(three)).toEqual(["12", "12", "igual"]);
    expect(three?.changes[0]?.after.origin.map((c) => c.key)).toEqual([
      "o1",
      "o2",
      "o3",
    ]);
  });

  it("never offers a course only because its credits fit", () => {
    const input = semester(
      { o1: { about: ["graphs"] }, o2: { credits: "4", about: ["ethics"] } },
      {
        d1: { credits: "10", about: ["graphs"] },
        d2: { credits: "6", about: ["vision"] },
      },
      [[["o1"], ["d1"]]],
    );
    expect(propose(input)).toEqual([]);
  });

  it("says a plan course was not chosen, and prefers the chosen ones", () => {
    const input = semester(
      {
        o1: { about: ["graphs"] },
        o2: { credits: "4", about: ["graphs"] },
        o3: { credits: "4", about: ["graphs"] },
      },
      { d1: { credits: "10", about: ["graphs"] } },
      [[["o1"], ["d1"]]],
      { chosen: new Set(["o1", "o3"]) },
    );
    const [first, second] = propose(input);
    expect(names(first)).toEqual(["anadir o3"]);
    expect(codes(first)).not.toContain("no_elegida");
    expect(names(second)).toEqual(["anadir o2"]);
    expect(second?.doubts).toContainEqual({
      code: "no_elegida",
      courses: ["Unidad o2"],
    });
  });

  it("taking out one of the student's is only offered alone, and says so", () => {
    const own: Record<string, Guide> = {
      o1: { about: ["graphs"] },
      o2: { credits: "3", about: ["graphs"] },
    };
    const d1: Guide = { credits: "6", about: ["graphs"] };
    const d2: Guide = { credits: "3", about: ["graphs"] };
    const joined: [string[], string[]][] = [[["o1", "o2"], ["d1"]]];
    const found = propose(semester(own, { d1, d2 }, joined));
    expect(names(found[0])).toEqual(["anadir d2"]);
    expect(found.flatMap(codes)).not.toContain("sale_tuya");

    const [only] = propose(semester(own, { d1 }, joined));
    expect(names(only)).toEqual(["quitar o2"]);
    expect(only?.doubts).toContainEqual({
      code: "sale_tuya",
      courses: ["Unidad o2"],
    });
  });

  it("a course that only names the subject goes after, and says so", () => {
    const input = semester(
      { o1: { about: ["graphs"] }, o2: { credits: "9", about: ["ethics"] } },
      {
        d1: { credits: "9", about: ["graphs"] },
        d2: {
          about: ["ethics", "networks", "kernels", "vision", "inference"],
        },
        d3: { about: ["ethics"] },
      },
      [[["o1"], ["d1"]]],
    );
    const [first, second] = propose(input);
    expect(names(first)).toEqual(["unir o2:d3"]);
    expect(codes(first)).not.toContain("comun_en_parte");
    expect(names(second)).toEqual(["unir o2:d2"]);
    expect(second?.doubts).toContainEqual({
      code: "comun_en_parte",
      courses: ["Unidad o2"],
    });
  });

  it("what only names a subject does not take the place of what is about it", () => {
    const many: Subject[] = ["graphs", "networks", "kernels", "vision"];
    const input = semester(
      { o1: { about: ["graphs"] }, o2: { about: ["ethics"] } },
      {
        d1: { credits: "6", about: ["graphs"] },
        d2: { credits: "6", about: many },
        d3: { credits: "6", about: ["ethics"] },
      },
      [
        [["o1"], ["d1", "d2"]],
        [["o2"], ["d3"]],
      ],
    );
    // 18 for 12. Without «d1» they match, and «o1» is left with a mention.
    expect(propose(input).map(names)).not.toContainEqual(["quitar d1"]);
    expect(propose(input).flatMap(names)).toContain("quitar d2");
  });

  it("a semester with nothing joined is no answer, nor hides the others", () => {
    const found = propose(
      semester(
        { o1: { about: ["graphs"] }, o2: { about: ["ethics"] } },
        {
          d1: { credits: "10", about: ["graphs"] },
          d2: { credits: "10", about: ["ethics"] },
        },
        [
          [["o1"], ["d1"]],
          [["o2"], ["d2"]],
        ],
      ),
    );
    expect(found.map(names)).toEqual([["separar o1:d1"], ["separar o2:d2"]]);
  });

  it("brings one course that was not chosen, not another semester", () => {
    const input = semester(
      {
        o1: { about: ["graphs"] },
        o2: { about: ["networks"] },
        o3: { about: ["networks"] },
        o4: { about: ["ethics"] },
        o5: { about: ["ethics"] },
        o6: { about: ["graphs"] },
      },
      {
        d1: { credits: "10", about: ["graphs"] },
        d2: { credits: "10", about: ["networks"] },
        d3: { credits: "10", about: ["ethics"] },
      },
      [[["o1"], ["d1"]]],
      { chosen: new Set(["o1"]) },
    );
    // 10 for 6: with four more of the plan they would match, 30 for 30.
    const found = propose(input);
    expect(found.map(names)).toContainEqual(["anadir o6"]);
    for (const p of found)
      expect(
        p.changes
          .flatMap((c) => c.in.origin)
          .filter((c) => !input.chosen.has(c.key)).length,
      ).toBeLessThan(2);
  });

  it("the three are not the same course with a different partner", () => {
    const found = propose(
      semester(
        {
          o1: { about: ["graphs"] },
          o2: { about: ["networks"] },
          o3: { about: ["networks"] },
          o4: { about: ["networks"] },
          o5: { about: ["ethics"] },
          o6: { about: ["ethics"] },
        },
        {
          d1: { credits: "8", about: ["graphs"] },
          d2: { credits: "10", about: ["networks"] },
          d3: { credits: "10", about: ["ethics"] },
        },
        [[["o1"], ["d1"]]],
      ),
    );
    expect(
      new Set(
        found.map((p) =>
          p.changes.flatMap((c) => c.in.destination.map((d) => d.key)).join(),
        ),
      ).size,
    ).toBeGreaterThan(1);
  });

  it("two that are a third about a course are not about it together", () => {
    const [first] = propose(
      semester(
        { o1: { about: ["graphs"] }, o2: { about: ["ethics"] } },
        {
          d1: { credits: "4", about: ["graphs"] },
          d2: { credits: "4", about: ["ethics", "networks", "kernels"] },
          d3: { credits: "4", about: ["ethics", "vision", "inference"] },
        },
        [[["o1"], ["d1"]]],
      ),
    );
    expect(names(first)).toEqual(["unir o2:d2+d3"]);
    expect(first?.doubts).toContainEqual({
      code: "comun_en_parte",
      courses: ["Unidad o2"],
    });
  });

  it("a course has the room that its credits give", () => {
    const doubts = (credits: string, others: string) => {
      const [first] = propose(
        semester(
          {
            o1: { about: ["graphs"] },
            o2: { about: ["graphs", "networks", "kernels"] },
            o3: { about: ["inference"] },
          },
          {
            d1: { credits, about: ["graphs", "vision", "ethics"] },
            d3: { credits: others, about: ["inference"] },
          },
          [
            [["o1"], ["d1"]],
            [["o3"], ["d3"]],
          ],
        ),
      );
      expect(names(first)).toEqual(["anadir o2"]);
      return codes(first);
    };
    // 18 for 12 both times. A third of 12 is most of what one of 6 needs.
    expect(doubts("12", "6")).not.toContain("comun_en_parte");
    expect(doubts("8", "10")).toContain("comun_en_parte");
  });

  it("nothing chosen is taken out when the rule is met without it", () => {
    const own: Record<string, Guide> = {
      o1: { about: ["graphs"] },
      o2: { about: ["networks"] },
    };
    const away: Record<string, Guide> = {
      d1: { about: ["graphs"] },
      d2: { credits: "9", about: ["networks"] },
    };
    const joined: [string[], string[]][] = [
      [["o1"], ["d1"]],
      [["o2"], ["d2"]],
    ];
    // 15 for 16 is what the rule admits, though 6 for 6 would be the same.
    expect(
      propose(
        semester(
          { ...own, o3: { credits: "4", about: ["networks"] } },
          away,
          joined,
        ),
      ).map(names),
    ).toEqual([["anadir o3"]]);
    // With no other way, it is still offered.
    expect(propose(semester(own, away, joined)).map(names)).toEqual([
      ["separar o2:d2"],
    ]);
  });

  it("what takes out a chosen one stays if the others miss the minimum", () => {
    const found = propose(
      semester(
        {
          o1: { about: ["graphs"] },
          o2: { about: ["networks"] },
          o3: { credits: "9", about: ["networks"] },
        },
        {
          d1: { about: ["graphs"] },
          d2: { about: ["networks"] },
          d3: { credits: "3", about: ["networks"] },
        },
        [
          [["o1"], ["d1"]],
          [["o2"], ["d2", "d3"]],
        ],
        { rules: [minimum("15")] },
      ),
    ).map(names);
    expect(found).toContainEqual(["quitar d3"]);
    expect(found).toContainEqual(["cambiar o2>o3"]);
  });

  it("an own course of the other semester is not offered", () => {
    const proposed = (
      mobilityPeriod: "S1" | "S2" | "anual",
      period: Guide["period"],
    ) =>
      propose(
        semester(
          {
            o1: { about: ["graphs"] },
            o2: { credits: "4", about: ["graphs"], period },
          },
          { d1: { credits: "10", about: ["graphs"], period: "desconocido" } },
          [[["o1"], ["d1"]]],
          { mobilityPeriod },
        ),
      );
    expect(proposed("S1", "S2")).toEqual([]);
    expect(proposed("S2", "S1")).toEqual([]);
    for (const [when, period] of [
      ["S1", "S1"],
      ["S2", "S2"],
      ["anual", "S2"],
    ] as const) {
      const [only] = proposed(when, period);
      expect(names(only)).toEqual(["anadir o2"]);
      expect(codes(only)).not.toContain("periodo_desconocido");
    }
    // Nobody knows when it is taught: it is offered, and said.
    const [unknown] = proposed("S1", "desconocido");
    expect(names(unknown)).toEqual(["anadir o2"]);
    expect(unknown?.doubts).toContainEqual({
      code: "periodo_desconocido",
      courses: ["Unidad o2"],
    });
  });

  it("changes one course and adds another in the same match", () => {
    const found = propose(
      semester(
        {
          o1: { about: ["graphs"] },
          o2: { about: ["graphs"] },
          o4: { about: ["networks"] },
        },
        {
          d1: { credits: "10", about: ["graphs"] },
          d3: { credits: "12", about: ["graphs"] },
          d4: { about: ["networks"] },
        },
        [
          [["o1"], ["d1"]],
          [["o4"], ["d4"]],
        ],
      ),
    );
    expect(found.map(names)).toEqual([["rehacer d1>o2:d3"]]);
    expect(figures(found[0])).toEqual(["18", "18", "igual"]);
    expect(codes(found[0])).toEqual(["sin_evaluar", "va_entera"]);
  });

  it("takes one out and changes the other in the same match", () => {
    const found = propose(
      semester(
        { o1: { about: ["graphs"] } },
        {
          d1: { credits: "10", about: ["graphs"] },
          d2: { credits: "10", about: ["graphs"] },
          d3: { about: ["graphs"] },
        },
        [[["o1"], ["d1", "d2"]]],
      ),
    );
    expect(names(found[0])).toEqual(["rehacer d1+d2>d3"]);
    expect(figures(found[0])).toEqual(["6", "6", "igual"]);
  });

  it("three changes in the same match before taking out a chosen one", () => {
    const found = propose(
      semester(
        {
          o1: { credits: "3", about: ["networks"] },
          o2: { about: ["kernels"] },
          o3: { credits: "4", about: ["kernels"] },
          o4: { credits: "4", about: ["kernels"] },
        },
        {
          d1: { credits: "10", about: ["networks"] },
          d2: { about: ["kernels"] },
          d3: { about: ["kernels"] },
        },
        [
          [["o1"], ["d1"]],
          [["o2"], ["d2", "d3"]],
        ],
      ),
    );
    expect(figures(found[0])).toEqual(["16", "17", "excepcion"]);
    expect(names(found[0])).toEqual(["rehacer d2>o3+o4"]);
    expect(found.flatMap(codes)).not.toContain("sale_tuya");
  });

  it("joins three own courses with a large one", () => {
    const found = propose(
      semester(
        {
          o1: { about: ["networks"] },
          o2: { credits: "3", about: ["graphs"] },
          o3: { about: ["graphs"] },
          o4: { credits: "5", about: ["graphs"] },
        },
        {
          d1: { credits: "10", about: ["graphs"] },
          d2: { credits: "10", about: ["networks"] },
        },
        [[["o1"], ["d2"]]],
      ),
    );
    expect(names(found[0])).toEqual(["unir o2+o3+o4:d1"]);
    expect(figures(found[0])).toEqual(["20", "20", "igual"]);
  });

  it("joins a large own course with three", () => {
    const found = propose(
      semester(
        {
          o1: { credits: "12", about: ["kernels"] },
          o2: { about: ["graphs"] },
        },
        {
          d1: { credits: "5", about: ["kernels"] },
          d2: { credits: "3", about: ["graphs"] },
          d3: { about: ["kernels"] },
          d4: { credits: "3", about: ["kernels"] },
        },
        [[["o2"], ["d2"]]],
      ),
    );
    expect(found.map(names)).toEqual([["unir o1:d1+d3+d4"]]);
    expect(figures(found[0])).toEqual(["17", "18", "excepcion"]);
  });

  it("does not take out a chosen one from what the rule already admits", () => {
    const own: Record<string, Guide> = {
      o1: { credits: "5", about: ["graphs"] },
      o2: { about: ["graphs"] },
    };
    // 6 for 5: changing o1 for o2 would be exact, and leave out o1.
    const input = semester(own, { d1: { about: ["graphs"] } }, [
      [["o1"], ["d1"]],
    ]);
    const read = subjectReader(input.destinationEditions);
    expect(balanceProposals(input, read)).toEqual({ list: [], kept: true });
    const alone = {
      ...input,
      originEditions: input.originEditions.slice(0, 1),
    };
    expect(balanceProposals(alone, read)).toEqual({ list: [], kept: false });
  });

  it("brings an own course that only goes with what replaces the other", () => {
    const found = propose(
      semester(
        { o1: { about: ["networks"] }, o2: { about: ["kernels"] } },
        {
          d1: { credits: "10", about: ["networks"] },
          d2: { credits: "12", about: ["networks", "kernels"] },
        },
        [[["o1"], ["d1"]]],
      ),
    );
    expect(found.map(names)).toEqual([["rehacer d1>o2:d2"]]);
  });

  it("never takes out a lot of the student's to win a little", () => {
    const pairs = { o1: "graphs", o2: "networks", o3: "ethics" } as const;
    const input = semester(
      Object.fromEntries(
        Object.entries(pairs).map(([key, about]) => [key, { about: [about] }]),
      ),
      {
        d1: { credits: "5", about: ["graphs"] },
        d2: { credits: "5", about: ["networks"] },
        d3: { credits: "5", about: ["ethics"] },
      },
      [
        [
          ["o1", "o2"],
          ["d1", "d2"],
        ],
        [["o3"], ["d3"]],
      ],
    );
    // 18 for 15: without the first match, 6 for 5 would be admitted.
    for (const p of propose(input))
      expect(Number(p.balance.origin.amount)).toBeGreaterThanOrEqual(12);
  });

  it("keeps what each course had in common when one leaves", () => {
    const found = propose(
      semester(
        { o1: { about: ["graphs"] }, o2: { about: ["networks"] } },
        {
          d1: { credits: "6", about: ["graphs"] },
          d2: { credits: "6", about: ["networks"] },
          d3: { credits: "4", about: ["networks"] },
        },
        [
          [
            ["o1", "o2"],
            ["d1", "d2", "d3"],
          ],
        ],
      ),
    );
    // Without «d3» nothing is orphan; without «d1» or «d2» the totals differ.
    expect(found.map(names)).toEqual([["quitar d3"]]);
    const only = propose(
      semester(
        { o1: { about: ["graphs"] }, o2: { credits: "2", about: ["graphs"] } },
        {
          d1: { credits: "8", about: ["graphs"] },
          d2: { credits: "4", about: ["networks"] },
        },
        [
          [
            ["o1", "o2"],
            ["d1", "d2"],
          ],
        ],
      ),
    );
    expect(only.map(names)).toContainEqual(["quitar d2"]);
    expect(only.map(names)).not.toContainEqual(["quitar d1"]);
  });

  it("offers what an analysis evaluated as such, and says what loses it", () => {
    const evaluated: EvaluatedBlock = {
      id: "analisis-1",
      status: "condicional",
      originKeys: ["o2"],
      destinationKeys: ["d2"],
      doubts: [{ message: "Falta el laboratorio.", sourceUrl: "" }],
    };
    const input = semester(
      { o1: { about: ["graphs"] }, o2: { credits: "9", about: ["ethics"] } },
      {
        d1: { credits: "9", about: ["graphs"] },
        d2: { credits: "6", about: ["vision"] },
        d3: { credits: "6", about: ["graphs"] },
      },
      [[["o1"], ["d1"]]],
      { evaluated: [evaluated] },
    );
    const blocks = input.blocks.map((b) => ({ ...b, evaluated: true }));
    const [first, second] = propose({ ...input, blocks });
    expect(names(first)).toEqual(["unir o2:d2"]);
    expect(first?.changes[0]).toMatchObject({
      evaluated: { blockId: "analisis-1", status: "condicional" },
    });
    expect(codes(first)).toEqual(["analisis"]);
    expect(names(second)).toEqual(["cambiar d1>d3"]);
    expect(codes(second)).toEqual(["sin_evaluar", "pierde_evaluacion"]);
  });

  it("leaves out another semester, a whole year and an unknown language", () => {
    const about = ["graphs"] as const;
    const input = semester(
      { o1: { credits: "12", about } },
      {
        d1: { about },
        d2: { about, period: "S2" },
        d3: { about, period: "anual" },
        d4: { about, languages: ["Noruego"] },
        d5: { about, period: "desconocido", languages: [] },
      },
      [[["o1"], ["d1"]]],
    );
    const found = propose(input);
    expect(found.map(names)).toEqual([["anadir d5"]]);
    expect(codes(found[0])).toEqual([
      "sin_evaluar",
      "va_entera",
      "periodo_desconocido",
      "idioma_desconocido",
    ]);
    const noDates = propose({ ...input, mobilityPeriod: "desconocido" });
    expect(codes(noDates[0])).toContain("tu_periodo_desconocido");
  });

  it("an own course of a whole year is a question", () => {
    const [found] = propose(
      semester(
        {
          o1: { about: ["graphs"] },
          o2: { credits: "4", about: ["graphs"], period: "anual" },
        },
        { d1: { credits: "10", about: ["graphs"] } },
        [[["o1"], ["d1"]]],
      ),
    );
    expect(found?.doubts).toContainEqual({
      code: "anual",
      courses: ["Unidad o2"],
    });
  });

  it("decimals are exact, and less than one still admits an improvement", () => {
    const input = semester(
      { o1: { credits: "6.1", about: ["graphs"] } },
      {
        d1: { credits: "6.4", about: ["graphs"] },
        d2: { credits: "6.1", about: ["graphs"] },
        d3: { credits: "6.3", about: ["graphs"] },
      },
      [[["o1"], ["d1"]]],
    );
    expect(semesterTotals(input.blocks, input.balance).balance).toMatchObject({
      state: "excepcion",
      difference: { amount: "0.3" },
    });
    const found = propose(input);
    expect(found.map(figures)).toEqual([
      ["6.1", "6.1", "igual"],
      ["6.3", "6.1", "excepcion"],
    ]);
  });

  it("nothing to do when they match", () => {
    expect(
      propose(
        semester(
          { o1: { about: ["graphs"] } },
          { d1: { about: ["graphs"] }, d2: { about: ["graphs"] } },
          [[["o1"], ["d1"]]],
        ),
      ),
    ).toEqual([]);
  });

  it("falling below the minimum load goes after and is said", () => {
    const input = semester(
      {
        o1: { credits: "18", about: ["graphs"] },
        o2: { credits: "2", about: ["graphs"] },
      },
      {
        d1: { credits: "18", about: ["graphs"] },
        d2: { credits: "2", about: ["ethics"] },
        d3: { credits: "4", about: ["ethics"] },
        d4: { credits: "2", about: ["graphs"] },
      },
      [[["o1"], ["d1", "d2"]]],
      { rules: [minimum("20")] },
    );
    const found = propose(input);
    expect(names(found[0])).toEqual(["anadir o2"]);
    const below = found.find((p) => names(p)[0] === "quitar d2");
    expect(codes(below)).toContain("minimo");
    expect(codes(found[0])).not.toContain("minimo");
  });
});

/** The same numbers on every run. */
function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
  return {
    chance: (p: number) => next() < p,
    of: <T>(list: readonly T[]): T =>
      list[Math.floor(next() * list.length)] as T,
    shuffle: <T>(list: readonly T[]) =>
      list
        .map((value) => ({ value, at: next() }))
        .sort((a, b) => a.at - b.at)
        .map(({ value }) => value),
  };
}

function generated(seed: number): CreditBalanceInput {
  const r = random(seed);
  const course = (credits: readonly string[]): Guide => ({
    credits: r.of(credits),
    about: r.chance(0.15)
      ? []
      : [...new Set([r.of(SUBJECTS), r.of(SUBJECTS)])].slice(
          0,
          r.chance(0.4) ? 2 : 1,
        ),
    period: r.of(["S1", "S1", "S1", "S2", "anual", "desconocido"] as const),
    languages: r.of([["Inglés"], ["Inglés"], ["Noruego"], []]),
  });
  const list = (prefix: string, n: number, credits: readonly string[]) =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [
        `${prefix}${i + 1}`,
        course(credits),
      ]),
    );
  const origin = list("o", 8, ["6", "6", "6", "4.5", "3", "12"]);
  const destination = list(
    "d",
    14,
    r.chance(0.5) ? ["10", "10", "5"] : ["3", "4", "5", "6", "7.5"],
  );
  const own = r.shuffle(Object.keys(origin));
  const away = r.shuffle(Object.keys(destination));
  const joined = Array.from(
    { length: r.of([1, 2, 3]) },
    (): [string[], string[]] => [
      own.splice(0, r.of([1, 1, 2])),
      away.splice(0, r.of([1, 1, 2, 3])),
    ],
  );
  return semester(origin, destination, joined, {
    chosen: new Set(Object.keys(origin).filter(() => r.chance(0.7))),
    rules: r.chance(0.3) ? [minimum("18")] : [],
    mobilityPeriod: r.of(["S1", "S1", "anual", "desconocido"] as const),
  });
}

describe("generated semesters", { timeout: 20_000 }, () => {
  const seeds = Array.from({ length: 300 }, (_, i) => i + 1);

  it("each proposal adds up to what it says and repeats no course", () => {
    let offered = 0;
    for (const seed of seeds) {
      const input = generated(seed);
      const found = propose(input);
      const now = semesterTotals(input.blocks, input.balance).balance;
      const read = subjectReader(input.destinationEditions);
      const own = new Map(input.originEditions.map((e) => [e.courseId, e]));
      const away = new Map(
        input.destinationEditions.map((e) => [e.courseId, e]),
      );
      const sum = (keys: string[], of: typeof own) =>
        sumExactCredits(keys.map((k) => of.get(k)?.creditsValue ?? "x"));
      expect(found.length).toBeLessThanOrEqual(MAX_PROPOSALS);
      expect(new Set(found.map((p) => p.id)).size).toBe(found.length);
      for (const p of found) {
        offered++;
        const after = apply(input, p.changes);
        const origin = after.flatMap((b) => b.origin);
        const destination = after.flatMap((b) => b.destination);
        expect(new Set(origin).size).toBe(origin.length);
        expect(new Set(destination).size).toBe(destination.length);
        expect(sum(origin, own)).toBe(p.balance.origin.amount);
        expect(sum(destination, away)).toBe(p.balance.destination.amount);
        expect(
          compareExactCredits(
            p.balance.difference.amount,
            now?.difference.amount ?? "0",
          ),
        ).toBe(-1);
        for (const b of after) {
          expect(b.origin.length).toBeGreaterThan(0);
          expect(b.destination.length).toBeGreaterThan(0);
        }
        // Whatever comes in shares a subject with the other side.
        const before = new Set(
          input.blocks.flatMap((b) =>
            [...b.origin, ...b.destination].map((c) => c.key),
          ),
        );
        const talk = (o: string, d: string) => {
          const [x, y] = [away.get(d), own.get(o)];
          return !!x && !!y && read.between(x, y, "origen").found.length > 0;
        };
        for (const b of after) {
          for (const o of b.origin)
            if (!before.has(o))
              expect(b.destination.some((d) => talk(o, d))).toBe(true);
          for (const d of b.destination)
            if (!before.has(d))
              expect(b.origin.some((o) => talk(o, d))).toBe(true);
        }
      }
    }
    expect(offered).toBeGreaterThan(300);
  });

  it("no proposal has a change it could do without", () => {
    for (const seed of seeds) {
      const input = generated(seed);
      const units = (n: string) => Math.round(Number(n) * 10);
      const effect = (c: BalanceChange) => {
        const sum = (list: readonly SemesterCourse[]) =>
          list.reduce((n, x) => n + units(x.creditsValue), 0);
        const by = (side: "origin" | "destination") =>
          sum(c.in[side]) - sum(c.out[side]);
        return by("destination") - by("origin");
      };
      const now = semesterTotals(input.blocks, input.balance).totals;
      const start =
        units(now?.destination.amount ?? "0") -
        units(now?.origin.amount ?? "0");
      for (const p of propose(input)) {
        const all = units(p.balance.difference.amount);
        const effects = p.changes.map(effect);
        for (let mask = 0; mask < 2 ** effects.length - 1; mask++) {
          const part = effects.reduce(
            (n, e, i) => (mask & (1 << i) ? n + e : n),
            start,
          );
          expect(Math.abs(part)).toBeGreaterThan(all);
        }
      }
    }
  });

  it("the order of the guides, courses and matches changes nothing", () => {
    for (const seed of seeds.slice(0, 120)) {
      const input = generated(seed);
      const r = random(seed + 9000);
      const mixed: CreditBalanceInput = {
        ...input,
        blocks: r.shuffle(input.blocks).map((b) => ({
          ...b,
          origin: r.shuffle(b.origin),
          destination: r.shuffle(b.destination),
        })),
        chosen: new Set(r.shuffle([...input.chosen])),
        originEditions: r.shuffle(input.originEditions),
        destinationEditions: r.shuffle(input.destinationEditions),
      };
      expect(propose(mixed)).toEqual(propose(input));
    }
  });

  it("a single course that makes them equal is never missed", () => {
    let seen = 0;
    for (const seed of seeds) {
      const input = generated(seed);
      const read = subjectReader(input.destinationEditions);
      const used = new Set(
        input.blocks.flatMap((b) => b.origin.map((c) => c.key)),
      );
      const now = semesterTotals(input.blocks, input.balance).totals;
      const lacking =
        Number(now?.destination.amount) - Number(now?.origin.amount);
      const exists = input.originEditions.some(
        (o) =>
          !used.has(o.courseId) &&
          Number(o.creditsValue) === lacking &&
          input.blocks.some((b) =>
            b.destination.some((d) => {
              const e = input.destinationEditions.find(
                (x) => x.courseId === d.key,
              );
              return e && read.between(e, o, "origen").found.length > 0;
            }),
          ),
      );
      if (!exists) continue;
      seen++;
      expect(propose(input)[0]?.balance.state).toBe("igual");
    }
    expect(seen).toBeGreaterThan(10);
  });
});

it("the work grows with the guides, and what is combined does not", () => {
  const r = random(7);
  const names = Object.values(glossary).map((n) =>
    [Object.values(n)[0] ?? ""].flat().join(""),
  );
  const sizes = ["3", "4", "5", "6", "7.5", "10"];
  const empty = semester({}, {}, []);
  const list = (prefix: string, n: number, credits: readonly string[]) =>
    Array.from({ length: n }, (_, i) => ({
      ...guide(`${prefix}${i}`, HOME, { credits: r.of(credits) }),
      title: `${r.of(names)} ${i}`,
      contents: Array.from({ length: 25 }, () => r.of(names)).join(". "),
    }));
  const originEditions = list("o", 40, ["6"]);
  const guides = list("d", 1000, sizes);
  const large = guides.filter((e) => e.creditsValue === "10").slice(0, 3);
  // Counted, not timed: the clock says how busy the machine is.
  const workWith = (destinationEditions: AnalysisEditionInput[]) => {
    const input: CreditBalanceInput = {
      ...empty,
      originEditions,
      destinationEditions,
      chosen: new Set(["o0", "o1", "o2", "o3", "o4"]),
      blocks: originEditions.slice(0, 3).map((o, i) => ({
        id: `b${i}`,
        origin: [item(o)],
        destination: large.slice(i, i + 1).map(item),
        evaluated: false,
      })),
    };
    let looked = 0;
    // Every comparison of two guides asks here for what was read of them.
    class Reads extends Map {
      override get(key: unknown) {
        looked++;
        return super.get(key);
      }
    }
    const read = subjectReader(destinationEditions, new Reads());
    looked = 0;
    const work: BalanceWork = { steps: 0, combinations: 0 };
    expect(balanceProposals(input, read, work).list).toHaveLength(
      MAX_PROPOSALS,
    );
    return { looked, ...work };
  };
  const half = workWith(guides.slice(0, 500));
  const whole = workWith(guides);
  // Twice the guides, about twice the pairs. Looking at every one would ask
  // 80.000 times.
  expect(whole.looked).toBeLessThan(12_000);
  expect(whole.looked / half.looked).toBeGreaterThan(1.5);
  expect(whole.looked / half.looked).toBeLessThan(2.5);
  expect(whole.steps).toBeLessThan(5000);
  expect(whole.steps / half.steps).toBeLessThan(2.5);
  // One, two or three of the 60 that are combined, and each of the 40 that do
  // two things in one match, alone or with one of the 60.
  expect(whole.combinations).toBeLessThanOrEqual(
    60 + 1770 + 34_220 + 40 + 40 * 60,
  );
  expect(whole.combinations / half.combinations).toBeLessThan(1.25);
  // Only against a loop that does not end.
}, 20_000);

it("reading a catalogue by subject finds the same as pair by pair", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const input = generated(seed);
    const read = subjectReader(input.destinationEditions);
    for (const own of input.originEditions)
      expect(
        read
          .withAll(own, "origen")
          .map(({ guide: g, common }) => [g.courseId, common.found.length])
          .toSorted(),
      ).toEqual(
        input.destinationEditions
          .map((e) => [e.courseId, read.between(e, own, "origen").found.length])
          .filter(([, n]) => n !== 0)
          .toSorted(),
      );
  }
});

describe("the smallest matches", () => {
  const split = (
    origin: Record<string, Guide>,
    destination: Record<string, Guide>,
  ) => {
    const input = semester(origin, destination, [
      [Object.keys(origin), Object.keys(destination)],
    ]);
    const [block] = input.blocks;
    if (!block) throw new Error("block");
    const found = splitBlock(
      block,
      input,
      subjectReader(input.destinationEditions),
    );
    return found.kind === "reparto"
      ? found.groups.map(
          (g) =>
            `${g.origin.map((c) => c.key).join("+")}:${g.destination.map((c) => c.key).join("+")}`,
        )
      : found.kind === "sin_tema"
        ? found.courses.map((c) => c.key)
        : found.kind;
  };

  it("3 for 5: two and two and one", () => {
    expect(
      split(
        {
          o1: { about: ["graphs"] },
          o2: { about: ["graphs"] },
          o3: { about: ["networks"] },
          o4: { about: ["networks"] },
          o5: { about: ["kernels"] },
        },
        {
          d1: { credits: "10", about: ["graphs"] },
          d2: { credits: "10", about: ["networks"] },
          d3: { credits: "10", about: ["kernels"] },
        },
      ),
    ).toEqual(["o1+o2:d1", "o3+o4:d2", "o5:d3"]);
  });

  it("goes further than the courses that are linked in a chain", () => {
    expect(
      split(
        { o1: { about: ["graphs", "networks"] }, o2: { about: ["networks"] } },
        { d1: { about: ["graphs"] }, d2: { about: ["networks"] } },
      ),
    ).toEqual(["o1:d1", "o2:d2"]);
  });

  it("a course left over goes where its credits are needed", () => {
    expect(
      split(
        {
          o1: { about: ["graphs"] },
          o2: { about: ["graphs"] },
          o3: { about: ["graphs"] },
        },
        {
          d1: { credits: "6", about: ["graphs"] },
          d2: { credits: "12", about: ["graphs"] },
        },
      ),
    ).toHaveLength(2);
  });

  it("a mention only makes a match of its own if it is said", () => {
    const input = semester(
      { o1: { about: ["graphs"] }, o2: { about: ["ethics"] } },
      {
        d1: { about: ["graphs"] },
        d2: { about: ["ethics", "networks", "kernels", "vision"] },
      },
      [
        [
          ["o1", "o2"],
          ["d1", "d2"],
        ],
      ],
    );
    const [block] = input.blocks;
    if (!block) throw new Error("block");
    expect(
      splitBlock(block, input, subjectReader(input.destinationEditions)),
    ).toMatchObject({
      kind: "reparto",
      groups: [{ partly: [] }, { partly: [{ key: "o2" }] }],
    });
  });

  it("one for several cannot be smaller, nor what nothing says how", () => {
    expect(
      split(
        { o1: { about: ["graphs"] }, o2: { about: ["graphs"] } },
        { d1: { about: ["graphs"] } },
      ),
    ).toBe("minima");
    expect(
      split(
        { o1: { about: ["graphs"] }, o2: { about: ["ethics"] } },
        { d1: { about: ["graphs"] }, d2: { about: ["graphs"] } },
      ),
    ).toEqual(["o2"]);
  });

  it("no part has several on both sides", () => {
    const input = semester(
      {
        o0: { credits: "3", about: ["kernels"] },
        o1: { credits: "3", about: ["networks", "kernels"] },
        o2: { credits: "7.5", about: ["graphs", "networks"] },
      },
      {
        d0: { credits: "3", about: ["networks", "vision"] },
        d1: { credits: "7.5", about: ["networks", "kernels", "vision"] },
        d2: { credits: "10", about: ["networks", "kernels"] },
        d3: { credits: "4.5", about: ["kernels", "vision"] },
      },
      [
        [
          ["o0", "o1", "o2"],
          ["d0", "d1", "d2", "d3"],
        ],
      ],
    );
    const [block] = input.blocks;
    if (!block) throw new Error("block");
    const found = splitBlock(
      block,
      input,
      subjectReader(input.destinationEditions),
    );
    if (found.kind !== "reparto") throw new Error(found.kind);
    expect(found.groups).toHaveLength(3);
    for (const g of found.groups)
      expect(Math.min(g.origin.length, g.destination.length)).toBe(1);
  });

  it("generated: every course once, and always with a subject in common", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const input = generated(seed);
      const read = subjectReader(input.destinationEditions);
      const r = random(seed);
      const block = {
        origin: input.originEditions.slice(0, r.of([2, 3, 4])).map(item),
        destination: input.destinationEditions
          .slice(0, r.of([2, 3, 4]))
          .map(item),
      };
      const found = splitBlock(block, input, read);
      const back = splitBlock(
        {
          origin: block.origin.toReversed(),
          destination: block.destination.toReversed(),
        },
        input,
        read,
      );
      expect(back).toEqual(found);
      if (found.kind !== "reparto") continue;
      expect(found.groups.length).toBeGreaterThan(1);
      for (const side of ["origin", "destination"] as const)
        expect(
          found.groups.flatMap((g) => g[side].map((c) => c.key)).toSorted(),
        ).toEqual(block[side].map((c) => c.key).toSorted());
      for (const g of found.groups) {
        expect(Math.min(g.origin.length, g.destination.length)).toBe(1);
        for (const o of g.origin)
          for (const d of g.destination) {
            const [x, y] = [
              input.destinationEditions.find((e) => e.courseId === d.key),
              input.originEditions.find((e) => e.courseId === o.key),
            ];
            expect(
              x && y && read.between(x, y, "origen").found.length > 0,
            ).toBe(true);
          }
      }
    }
  });
});
