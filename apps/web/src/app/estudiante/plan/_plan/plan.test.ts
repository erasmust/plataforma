import type { ProposalBlock, ProposalBlockItem } from "@ea/mobility";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../../messages/es.json";
import { courseFit } from "../../_fit/fit";
import { draftChecks } from "../../propuestas/_frame/checks";
import { byHandOrder, joinByHand, withCourseIds } from "./join";
import {
  creditsUnknownReason,
  outdatedBlocks,
  type PlanInput,
  planView,
} from "./plan";

const item = (
  id: string,
  over: Partial<ProposalBlockItem> = {},
): ProposalBlockItem => ({
  editionId: `e-${id}`,
  courseId: id,
  code: id.toUpperCase(),
  title: `Curso ${id}`,
  creditsValue: "6",
  creditsSystem: "ECTS",
  period: "S1",
  academicYear: null,
  sourceUrl: null,
  sourceDate: null,
  extractionId: null,
  ...over,
});
const block = (
  id: string,
  origin: ProposalBlockItem[],
  destination: ProposalBlockItem[],
  over: Partial<ProposalBlock> = {},
): ProposalBlock => ({
  id,
  status: "recomendada",
  originItems: origin,
  destinationItems: destination,
  analysisId: "an",
  ruleIds: [],
  citations: [],
  notes: null,
  ...over,
});
const edition = (id: string, credits = "6") => ({
  editionId: `e-${id}`,
  courseId: id,
  title: `Curso ${id}`,
  creditsValue: credits,
  creditsSystem: "ECTS",
  languages: ["Inglés"],
  periodNormalized: "S1" as const,
});
const analysisBlock = (
  id: string,
  origin: string[],
  destination: string[],
  status: "recomendada" | "condicional" | "sin_evaluar" = "recomendada",
) =>
  ({
    id,
    status,
    originCourseEditionIds: origin.map((o) => `e-${o}`),
    destinationCourseEditionIds: destination.map((d) => `e-${d}`),
  }) as NonNullable<PlanInput["analysis"]>["blocks"][number];

const SAVED = new Date("2026-12-01T10:00:00Z");
const ANALYSED = new Date("2026-12-02T10:00:00Z");
const analysis = {
  id: "an",
  contextId: "ctx",
  status: "completed" as const,
  isPartial: false,
  createdAt: ANALYSED,
  inputEditionIds: ["a", "b", "c", "x", "y"].map((id) => `e-${id}`),
  doubts: [],
  blocks: [
    analysisBlock("1", ["a", "b"], ["x"]),
    analysisBlock("2", ["c"], ["y"], "condicional"),
  ],
};
const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  courses: ["a", "b", "c"].map((courseId) => ({
    courseId,
    title: `Curso ${courseId}`,
    credits: "6",
    system: "ECTS",
    noGuide: null,
  })),
  blocks: [],
  analysis,
  analyses: [analysis],
  selection: { id: "ctx", updatedAt: SAVED },
  inUse: new Set(["a", "b", "c", "x", "y", "z"].map((id) => `e-${id}`)),
  editions: ["a", "b", "c", "x", "y", "z"].map((id) => edition(id)),
  selected: null,
  hrefOf: (key) => `?asignatura=${key}`,
  ...over,
});

describe("what the student told us (M6-38)", () => {
  const fit = (period: "S1" | "S2" | "desconocido") =>
    courseFit(
      {
        extractionId: "x",
        periodNormalized: period,
        languages: ["English"],
        sourceUrl: null,
        academicYear: "2026-27",
      },
      [],
      { period: "S1", languages: ["Inglés"], academicYear: "2026-27" },
    );
  const view = planView(
    input({
      fits: new Map([
        ["e-x", fit("S2")],
        ["e-y", fit("desconocido")],
      ]),
    }),
  );

  it("does not complete the semester with a course of the other one", () => {
    // What is unknown is not left out.
    expect(view.completion).toEqual(["2"]);
  });

  it("says what the one-tap button leaves out, and why", () => {
    expect(view.leftOut).toMatchObject([
      { key: "1", clashes: ["period"], stay: "S1" },
    ]);
    // Also when nothing is left for the button.
    const both = planView(
      input({
        fits: new Map([
          ["e-x", fit("S2")],
          ["e-y", fit("S2")],
        ]),
      }),
    );
    expect(both.completion).toEqual([]);
    expect(both.leftOut.map((b) => b.key)).toEqual(["1", "2"]);
    expect(planView(input()).leftOut).toEqual([]);
  });

  it("lists by hand what fits, then what is not known, then what clashes", () => {
    const course = (key: string, of: ReturnType<typeof fit> | null) => ({
      item: { courseId: key, title: key } as ProposalBlockItem,
      fit: of,
    });
    const all = [
      course("choca", fit("S2")),
      course("no consta", fit("desconocido")),
      course("sin guía", null),
      course("unida", fit("S1")),
      course("encaja", fit("S1")),
    ];
    expect(byHandOrder(all, ["unida"]).map((c) => c.item.title)).toEqual([
      "encaja",
      "no consta",
      "sin guía",
      "choca",
      "unida",
    ]);
  });

  it("still offers it on its own, with what clashes", () => {
    expect(view.origins[0]?.suggestion?.analysisBlockId).toBe("1");
    expect(view.destinations.map((d) => d.fit?.state)).toEqual([
      "choca",
      "no_consta",
    ]);
  });
});

describe("planView", () => {
  it("offers what the analysis found without counting it as joined", () => {
    const view = planView(input());
    expect(view.credits).toMatchObject({ joined: "0", total: "18" });
    expect(view.loose).toBe(3);
    expect(view.completion).toEqual(["1", "2"]);
    expect(view.origins[0]?.suggestion).toMatchObject({
      analysisBlockId: "1",
      origin: ["Curso a", "Curso b"],
    });
    expect(view.ribbons).toEqual([]);
    expect(view.destinations.map((d) => d.blockId)).toEqual([null, null]);
  });

  it("keeps conditional credits apart from recommended ones", () => {
    const view = planView(
      input({
        blocks: [
          block("1", [item("a"), item("b")], [item("x")]),
          block("2", [item("c")], [item("y")], { status: "condicional" }),
        ],
      }),
    );
    expect(view.credits).toMatchObject({
      joined: "18",
      recomendada: "12",
      condicional: "6",
      sin_evaluar: "0",
    });
    expect(view.completion).toEqual([]);
    expect(view.ribbons).toHaveLength(3);
  });

  it("does not offer a block that shares a course with the draft", () => {
    const view = planView(
      input({ blocks: [block("h", [item("a")], [item("z")])] }),
    );
    expect(view.completion).toEqual(["2"]);
    expect(view.origins.find((o) => o.key === "b")?.suggestion).toBeNull();
  });

  it.each([
    ["needs_review", false],
    ["completed", true],
    ["running", false],
  ] as const)(
    "offers nothing from a %s analysis (partial: %s)",
    (status, isPartial) => {
      const base = input();
      const view = planView(
        input({
          analysis: base.analysis && { ...base.analysis, status, isPartial },
        }),
      );
      expect(view.completion).toEqual([]);
      expect(view.destinations).toEqual([]);
    },
  );

  it("never completes with two blocks that share a course", () => {
    const base = input();
    const view = planView(
      input({
        analysis: base.analysis && {
          ...base.analysis,
          blocks: [
            analysisBlock("1", ["a"], ["x"]),
            analysisBlock("2", ["b"], ["x"]),
          ],
        },
        selected: "b",
      }),
    );
    expect(view.completion).toEqual(["1"]);
    // Both keep the evaluation of the analysis when joined to it.
    expect(view.destinations).toMatchObject([
      {
        key: "x",
        suggestedBy: ["1", "2"],
        selected: true,
        href: "?asignatura=b",
      },
    ]);
  });

  it("does not add up credits without a guide or in two systems", () => {
    const [first, ...rest] = input().courses;
    if (!first) throw new Error("course");
    for (const course of [
      { ...first, credits: null, system: null, noGuide: "sin_guia" as const },
      { ...first, system: "CATS" },
    ])
      expect(
        planView(input({ courses: [course, ...rest] })).credits,
      ).toBeNull();
  });

  it.each(["sin_guia", "fuera_plan", "plan_desconocido"] as const)(
    "gives the reason of a course without a guide: %s",
    (noGuide) => {
      const [first, ...rest] = input().courses;
      if (!first) throw new Error("course");
      const course = { ...first, credits: null, system: null, noGuide };
      const view = planView(input({ courses: [course, ...rest] }));
      expect(view.origins[0]).toMatchObject({ noGuide, reason: noGuide });
      expect(view.origins[1]?.noGuide).toBeNull();
    },
  );

  it("marks what is in the draft but no longer chosen, outside the total", () => {
    const view = planView(
      input({ blocks: [block("1", [item("old")], [item("x")])] }),
    );
    expect(view.origins.at(-1)).toMatchObject({ key: "old", outside: true });
    expect(view.credits?.total).toBe("18");
    expect(view.loose).toBe(3);
  });
});

describe("planView, what no longer holds", () => {
  const joined = [
    block("1", [item("a"), item("b")], [item("x")]),
    block("2", [item("c")], [item("y")], { status: "condicional" }),
  ];
  const later = { id: "ctx", updatedAt: new Date("2026-12-03T10:00:00Z") };

  it("offers nothing from before the saved selection", () => {
    const view = planView(input({ selection: later }));
    expect(view.completion).toEqual([]);
    expect(view.origins.map((o) => o.suggestion)).toEqual([null, null, null]);
    expect(view.origins.map((o) => o.reason)).toEqual([
      "anterior",
      "anterior",
      "anterior",
    ]);
  });

  it("offers nothing read in a guide that is not the one in use", () => {
    const view = planView(
      input({
        inUse: new Set(["e-a2", "e-b", "e-c", "e-x", "e-y"]),
        editions: [
          ...input().editions,
          { ...edition("a", "9"), editionId: "e-a2" },
        ],
      }),
    );
    expect(view.completion).toEqual(["2"]);
    expect(view.origins.map((o) => o.reason)).toEqual([
      "a_revisar",
      "a_revisar",
      "condicional",
    ]);
  });

  it("tells a course never analysed from one without a candidate", () => {
    const courses = [
      ...input().courses,
      {
        courseId: "n",
        title: "Curso n",
        credits: "6",
        system: "ECTS",
        noGuide: null,
      },
    ];
    const reason = (inputEditionIds: string[], selection = later) =>
      planView(
        input({
          courses,
          selection,
          analysis: { ...analysis, inputEditionIds },
          editions: [...input().editions, edition("n")],
          inUse: new Set([...input().inUse, "e-n"]),
        }),
      ).origins.at(-1)?.reason;
    const read = analysis.inputEditionIds;
    expect(reason(read)).toBe("sin_leer");
    expect(reason([...read, "e-n"])).toBe("anterior");
    const same = input().selection;
    expect(reason(read, same)).toBe("sin_leer");
    expect(reason([...read, "e-n"], same)).toBe("sin_resultado");
  });

  it("denies no candidate when the analysis had no guide of the destination", () => {
    const doubts = [{ code: "missing_destination_guides" }];
    const view = planView(
      input({
        analysis: {
          ...analysis,
          blocks: [],
          doubts: doubts as typeof analysis.doubts,
        },
      }),
    );
    expect(new Set(view.origins.map((o) => o.reason))).toEqual(
      new Set(["parcial"]),
    );
  });

  it("tells a running analysis from one that has to be repeated", () => {
    const reasons = (status: "queued" | "running", selection = later) =>
      planView(
        input({
          selection,
          analysis: { ...analysis, status, blocks: [] },
        }),
      ).origins.map((o) => o.reason);
    const all = (reason: string) => input().courses.map(() => reason);
    expect(reasons("queued")).toEqual(all("analizando_anterior"));
    expect(reasons("running")).toEqual(all("analizando_anterior"));
    expect(reasons("running", input().selection)).toEqual(all("analizando"));
  });

  it("keeps an old recommendation joined, out of the recommended credits", () => {
    const [a, ...rest] = input().courses;
    if (!a) throw new Error("course");
    const view = planView(
      input({
        // The guide of «a» was replaced: 6 credits became 9.
        courses: [{ ...a, credits: "9" }, ...rest],
        blocks: joined,
        inUse: new Set(["e-a2", "e-b", "e-c", "e-x", "e-y"]),
      }),
    );
    expect(view.credits).toEqual({
      joined: "12",
      total: "21",
      system: "ECTS",
      recomendada: "0",
      condicional: "6",
      sin_evaluar: "0",
      desactualizada: "6",
      otherGuide: "9",
    });
    // «Comprobaciones» of the proposal says the same of this draft.
    const [selection] = draftChecks({
      blocks: joined,
      doubts: [],
      period: "S1",
      rules: [],
      scope: {
        institutionId: "o",
        centreId: null,
        degreeId: null,
        studyPlanId: null,
      },
      asOf: "2026-12-28",
      declaredLanguages: [],
      editionLanguages: new Map(),
      selection: [
        { ...a, editionId: "e-a2", credits: "9" },
        ...rest.map((c) => ({ ...c, editionId: `e-${c.courseId}` })),
      ],
    });
    expect(selection).toMatchObject({
      kind: "seleccion",
      inBlocks: view.credits?.joined,
      total: view.credits?.total,
    });
    expect(view.outdated).toEqual(["1"]);
    expect(view.origins[0]).toMatchObject({
      blockId: "1",
      status: "desactualizada",
      reason: "a_revisar",
    });
    expect(view.origins[2]?.reason).toBeNull();
    expect(view.ribbons.map((r) => r.status)).toEqual([
      "desactualizada",
      "desactualizada",
      "condicional",
    ]);
  });

  it("holds again once a new analysis says the same", () => {
    const old = { ...analysis, status: "needs_review" as const };
    const again = {
      ...analysis,
      id: "an-2",
      createdAt: new Date("2026-12-04T10:00:00Z"),
    };
    const outdated = (analyses: PlanInput["analyses"]) =>
      outdatedBlocks(joined, {
        analyses,
        selection: later,
        inUse: input().inUse,
      });
    expect(outdated([old])).toEqual(["1", "2"]);
    expect(outdated([old, again])).toEqual([]);
    expect(
      outdated([old, { ...again, blocks: [analysisBlock("9", ["c"], ["y"])] }]),
    ).toEqual(["1", "2"]);
  });

  it("never calls outdated what nobody evaluated", () => {
    const byHand = block("h", [item("a")], [item("z")], {
      status: "sin_evaluar",
      analysisId: null,
    });
    expect(
      outdatedBlocks([byHand], {
        analyses: [],
        selection: null,
        inUse: new Set(),
      }),
    ).toEqual([]);
  });
});

describe("two editions of one course", () => {
  const twice = [
    block("1", [item("a", { editionId: "e-a0" })], [item("x")]),
    block("2", [item("a")], [item("y")]),
  ];

  it("shows both blocks and counts the course once", () => {
    const view = planView(input({ blocks: twice }));
    expect(view.origins.filter((o) => o.blockId).map((o) => o.blockId)).toEqual(
      ["2", "1"],
    );
    expect(new Set(view.origins.map((o) => o.key)).size).toBe(4);
    expect(view.destinations.map((d) => d.key).sort()).toEqual(["x", "y"]);
    expect(new Set(view.ribbons.map((r) => r.from)).size).toBe(2);
    expect(view.credits).toMatchObject({ joined: "6", total: "18" });
    expect(view.loose).toBe(2);
    expect(view.origins.map((o) => o.ambiguous)).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });

  it("does not say which guide a joined course has when it is unknown", () => {
    const view = planView(
      input({ blocks: [block("1", [item("a", { editionId: null })], [])] }),
    );
    expect(view.credits).toMatchObject({ joined: "0", otherGuide: "6" });
    const t = createTranslator({
      locale: "es",
      messages,
      namespace: "StudentPlan",
    });
    expect(t("credits_otherGuide", { credits: "6" })).toBe(
      "Aparte, 6 sin comprobar con la guía de hoy",
    );
  });

  it("asks the analysis for the course, not for the card", () => {
    const view = planView(input({ blocks: twice }));
    // Block 1 is not what the analysis says: both cards are out of date.
    const cards = view.origins.filter((o) => o.blockId);
    expect(cards.map((o) => o.courseId)).toEqual(["a", "a"]);
    expect(cards.map((o) => o.reason)).toEqual(["ocupada", "ocupada"]);
  });

  it("shows both editions of a course of the destination", () => {
    const view = planView(
      input({
        blocks: [
          block("1", [item("a")], [item("x", { editionId: "e-x0" })]),
          block("2", [item("b")], [item("x")]),
        ],
      }),
    );
    // Neither 12, which counts it twice, nor one of the two.
    expect(view.destinationCredits).toBe("repetida");
    const joined = view.destinations.filter((d) => d.blockId);
    expect(joined.map((d) => d.blockId).sort()).toEqual(["1", "2"]);
    expect(joined.every((d) => d.ambiguous)).toBe(true);
    // The same title and credits: the year and its pair tell them apart.
    expect(joined.map((d) => d.copy?.joinedTo)).toEqual([
      ["Curso a"],
      ["Curso b"],
    ]);
  });

  it("names the guide of each edition, and only when there are two", () => {
    const view = planView(
      input({
        blocks: [
          block(
            "1",
            [item("a", { editionId: "e-a0", academicYear: "2025-26" })],
            [item("x")],
          ),
          block("2", [item("a", { sourceDate: "2026-12-12" })], [item("y")]),
        ],
      }),
    );
    expect(view.origins.map((o) => o.copy)).toEqual([
      { year: null, read: "2026-12-12", joinedTo: ["Curso y"] },
      null,
      null,
      { year: "2025-26", read: null, joinedTo: ["Curso x"] },
    ]);
  });

  it("does not join while it is ambiguous, so neither edition is lost", () => {
    const id = () => "nuevo";
    expect(joinByHand(twice, item("a"), item("z"), id)).toEqual({
      blocks: twice,
      moved: null,
      ambiguous: true,
    });
    // Also when it is another course what would bring both together.
    const blocks = [
      block("1", [item("a", { editionId: "e-a0" }), item("b")], [item("x")]),
      block("2", [item("a"), item("c")], [item("y")]),
    ];
    expect(joinByHand(blocks, item("b"), item("y"), id).ambiguous).toBe(true);
  });
});

describe("joinByHand", () => {
  const id = () => "nuevo";

  it("creates an unevaluated block without an analysis", () => {
    const { blocks, moved } = joinByHand([], item("a"), item("z"), id);
    expect(blocks).toMatchObject([
      { id: "nuevo", status: "sin_evaluar", analysisId: null },
    ]);
    expect(moved).toBeNull();
  });

  it("stops being a block of the analysis when it changes", () => {
    const { blocks, moved } = joinByHand(
      [block("1", [item("a")], [item("x")], { notes: "Preguntar" })],
      item("a"),
      item("z"),
      id,
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      status: "sin_evaluar",
      analysisId: null,
      notes: "Preguntar",
    });
    expect(blocks[0]?.destinationItems.map((i) => i.courseId)).toEqual([
      "x",
      "z",
    ]);
    expect(moved).toEqual({ from: ["1"], to: "nuevo" });
  });

  it("merges two blocks and changes nothing when they are already joined", () => {
    const both = [
      block("1", [item("a")], [item("x")]),
      block("2", [item("b")], [item("y")]),
    ];
    expect(joinByHand(both, item("a"), item("y"), id).blocks).toHaveLength(1);
    expect(joinByHand(both, item("a"), item("x"), id)).toEqual({
      blocks: both,
      moved: null,
    });
  });
});

describe("withCourseIds", () => {
  const known = (id: string) => ({
    editionId: `e-${id}`,
    courseId: id,
    code: id.toUpperCase(),
  });

  it("finds the course by its edition, then by its code", () => {
    const [filled] = withCourseIds(
      [
        block(
          "1",
          [item("a", { courseId: null })],
          [item("x", { courseId: null, editionId: null, code: " x " })],
        ),
      ],
      { editions: [known("a")], origin: [], destination: [known("x")] },
    );
    expect(filled?.originItems[0]?.courseId).toBe("a");
    expect(filled?.destinationItems[0]?.courseId).toBe("x");
  });

  it("leaves unknown what nothing proves", () => {
    const [filled] = withCourseIds(
      [block("1", [item("a", { courseId: null })], [item("x")])],
      { editions: [], origin: [], destination: [known("a")] },
    );
    expect(filled?.originItems[0]?.courseId).toBeNull();
  });
});

it.each([
  [["sin_guia", "fuera_plan"], /no tenemos algunas asignaturas en tu plan/],
  [["plan_desconocido"], /no tenemos las asignaturas de tu plan/],
  [["sin_guia", null], /falta alguna guía o no usan el mismo sistema/],
  [[null], /falta alguna guía o no usan el mismo sistema/],
] as const)("says why the credits cannot be added up: %j", (reasons, text) => {
  const t = createTranslator({
    locale: "es",
    messages,
    namespace: "StudentPlan",
  });
  const reason = creditsUnknownReason(reasons.map((noGuide) => ({ noGuide })));
  expect(t("creditsUnknown", { reason })).toMatch(text);
});
