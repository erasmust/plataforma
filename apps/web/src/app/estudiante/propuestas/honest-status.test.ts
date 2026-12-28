import type { ProposalBlock, ProposalBlockItem } from "@ea/mobility";
import { expect, it } from "vitest";
import { attributedBlocks, studentDraftInput } from "./honest-status";

it("discards client verdicts without repairing malformed items", () => {
  const blocks = [
    { id: "one" },
    { id: "two", status: null },
    { id: "three", status: "unknown" },
    { id: "four", status: "recomendada" },
  ];
  expect(
    studentDraftInput({ title: "T", blocks: [...blocks, null, "invalid"] }),
  ).toEqual({
    title: "T",
    blocks: [
      ...blocks.map(({ id }) => ({ id, status: "sin_evaluar" })),
      null,
      "invalid",
    ],
  });
  expect(studentDraftInput(null)).toBeNull();
  expect(studentDraftInput({ blocks: 3 })).toEqual({ blocks: 3 });
});

type Analysis = NonNullable<
  ReturnType<Parameters<typeof attributedBlocks>[1]["get"]>
>;

const uuid = (suffix: string) =>
  `abcdef00-0000-4000-8000-${suffix.padStart(12, "0")}`;

const scope = {
  userId: "student-a",
  originInstitutionId: uuid("01"),
  destinationInstitutionId: uuid("02"),
};

function item(suffix: string): ProposalBlockItem {
  return {
    editionId: uuid(`e${suffix}`),
    courseId: uuid(`c${suffix}`),
    code: `MAT-${suffix}`,
    title: `Asignatura ficticia ${suffix}`,
    creditsValue: "6",
    creditsSystem: "ECTS",
    period: "S1",
    academicYear: "2026/2027",
    sourceUrl: "https://guides.example.test/mat",
    sourceDate: "2026-09-01",
    extractionId: uuid(`f${suffix}`),
  };
}

const block: ProposalBlock = {
  id: uuid("10"),
  status: "recomendada",
  originItems: [item("11"), item("12")],
  destinationItems: [item("13"), item("14"), item("15")],
  analysisId: uuid("20"),
  ruleIds: [uuid("30")],
  citations: [
    {
      fragmentId: uuid("31"),
      quote: "Se estudian métodos numéricos.",
      sourceUrl: "https://guides.example.test/mat",
      capturedAt: "2026-09-01T00:00:00.000Z",
      locator: null,
      textFingerprint: null,
    },
  ],
  notes: "Consultar el horario.",
};

type Source = Analysis["blocks"][number];
const verdict = (ruleId: string) =>
  ({ ruleId }) as Source["ruleVerdicts"][number];
const claim = (fragmentId: string, quotedText: string) =>
  ({ fragmentId, quotedText }) as Source["claims"][number];
const fragments = new Map([
  [
    uuid("31"),
    {
      id: uuid("31"),
      sourceUrl: "https://guides.example.test/mat",
      capturedAt: new Date("2026-09-01"),
      textFingerprint: null,
    },
  ],
]);

const source: Analysis["blocks"][number] = {
  id: block.id,
  status: "condicional",
  originCourseEditionIds: [uuid("e11"), uuid("e12")],
  destinationCourseEditionIds: [uuid("e13"), uuid("e14"), uuid("e15")],
  ruleVerdicts: [verdict(uuid("30"))],
  claims: [claim(uuid("31"), "Se estudian métodos numéricos.")],
};

const analysis: Analysis = {
  ...scope,
  id: uuid("20"),
  status: "completed",
  isPartial: false,
  blocks: [
    {
      id: uuid("99"),
      status: "recomendada",
      originCourseEditionIds: [uuid("e17")],
      destinationCourseEditionIds: [uuid("e18")],
      ruleVerdicts: [],
      claims: [],
    },
    source,
  ],
};

function attribute(
  candidate: ProposalBlock = block,
  record: Analysis = analysis,
): ProposalBlock[] {
  return attributedBlocks(
    [candidate],
    new Map([[analysis.id, record]]),
    fragments,
    scope,
  );
}

/** Saving again a draft that already held `stored`. */
function attributeAgain(
  stored: ProposalBlock,
  candidate: ProposalBlock,
  changes: Partial<Analysis> = {},
): ProposalBlock[] {
  const record: Analysis = { ...analysis, status: "needs_review", ...changes };
  return attributedBlocks(
    [candidate],
    new Map([[analysis.id, record]]),
    fragments,
    scope,
    [stored],
  );
}

function manual(candidate: ProposalBlock): ProposalBlock {
  return { ...candidate, analysisId: null, status: "sin_evaluar" };
}

it.each(["recomendada", "condicional", "sin_evaluar"] as const)(
  "rewrites the draft with the engine status %s",
  (status) => {
    const candidate = {
      ...block,
      status: status === "recomendada" ? "condicional" : "recomendada",
    } satisfies ProposalBlock;
    expect(
      attribute(candidate, { ...analysis, blocks: [{ ...source, status }] }),
    ).toEqual([{ ...candidate, status }]);
  },
);

it("matches the two edition sets independently of order and UUID case", () => {
  const candidate = {
    ...block,
    id: block.id.toUpperCase(),
    analysisId: analysis.id.toUpperCase(),
    originItems: [
      { ...item("12"), editionId: uuid("e12").toUpperCase() },
      item("11"),
    ],
    destinationItems: [item("15"), item("13"), item("14")],
  };
  expect(attribute(candidate)).toEqual([
    { ...candidate, status: "condicional" },
  ]);
});

it.each([
  [
    "an origin edition substitution",
    { originItems: [{ ...item("11"), editionId: uuid("e16") }, item("12")] },
  ],
  [
    "a destination edition substitution",
    {
      destinationItems: [
        item("13"),
        item("14"),
        { ...item("15"), editionId: uuid("e16") },
      ],
    },
  ],
  [
    "an item moved between sides",
    {
      originItems: [item("13"), item("12")],
      destinationItems: [item("11"), item("14"), item("15")],
    },
  ],
  ["a missing edition", { originItems: [item("11")] }],
  [
    "an extra edition",
    { destinationItems: [...block.destinationItems, item("16")] },
  ],
  [
    "a manual item",
    { originItems: [item("11"), { ...item("12"), editionId: null }] },
  ],
  [
    "a repeated origin edition",
    {
      originItems: [
        item("11"),
        { ...item("11"), editionId: uuid("e11").toUpperCase() },
      ],
    },
  ],
  [
    "a repeated destination edition",
    { destinationItems: [item("13"), item("14"), item("14")] },
  ],
  ["an unknown analysis", { analysisId: uuid("98") }],
  ["an unknown block", { id: uuid("97") }],
  ["a manual block", { analysisId: null }],
] satisfies [string, Partial<ProposalBlock>][])(
  "removes attribution for %s",
  (_, changes) => {
    const candidate = { ...block, ...changes };
    expect(attribute(candidate)).toEqual([manual(candidate)]);
  },
);

it.each([
  ["a different owner", { userId: "Student-a" }],
  ["a different origin", { originInstitutionId: uuid("03") }],
  ["a different destination", { destinationInstitutionId: uuid("03") }],
  [
    "swapped institutions",
    {
      originInstitutionId: scope.destinationInstitutionId,
      destinationInstitutionId: scope.originInstitutionId,
    },
  ],
  ["an analysis whose id differs from the lookup key", { id: uuid("21") }],
  [
    "an ambiguous block id",
    {
      blocks: [
        source,
        { ...source, id: source.id.toUpperCase(), status: "recomendada" },
      ],
    },
  ],
] satisfies [string, Partial<Analysis>][])(
  "removes attribution for %s",
  (_, changes) => {
    expect(attribute(block, { ...analysis, ...changes })).toEqual([
      manual(block),
    ]);
  },
);

it("rejects identical repeated editions even when both sides of the comparison repeat them", () => {
  const candidate = { ...block, originItems: [item("11"), item("11")] };
  const record = {
    ...analysis,
    blocks: [
      {
        ...source,
        originCourseEditionIds: [uuid("e11"), uuid("e11").toUpperCase()],
      },
    ],
  };
  expect(attribute(candidate, record)).toEqual([manual(candidate)]);
});

it.each(["queued", "running", "failed", "needs_review"] as const)(
  "removes attribution from a %s analysis",
  (status) => {
    expect(attribute(block, { ...analysis, status })).toEqual([manual(block)]);
  },
);

it("keeps where an untouched block came from when its analysis needs review", () => {
  // Its status is the one of the analysis, never the one stored or sent.
  const stored = { ...block, status: "sin_evaluar" } satisfies ProposalBlock;
  const candidate = {
    ...block,
    status: "recomendada",
    notes: "Otra nota",
  } satisfies ProposalBlock;
  expect(attributeAgain(stored, candidate)).toEqual([
    { ...candidate, status: "condicional" },
  ]);
  expect(attributeAgain(stored, candidate, { isPartial: true })).toEqual([
    { ...candidate, status: "sin_evaluar" },
  ]);
});

it("cites what the analysis cites, whatever the request or the draft say", () => {
  const [cited] = block.citations;
  if (!cited) throw new Error("citation");
  const forged = {
    ...block,
    ruleIds: [uuid("77")],
    citations: [{ ...cited, fragmentId: null, quote: "Una frase inventada." }],
  };
  const expected = [{ ...block, status: "condicional" }];
  expect(attribute(forged)).toEqual(expected);
  expect(attributeAgain(forged, forged)).toEqual(expected);
  // Without attribution the student's own citations stay as they were.
  const byHand = { ...forged, analysisId: null };
  expect(attribute(byHand)).toEqual([manual(byHand)]);
});

it.each([
  ["was not in the draft", { id: uuid("97") }],
  ["was in the draft without it", { analysisId: null }],
  ["came from another analysis", { analysisId: uuid("98") }],
  ["had other editions", { originItems: [item("11"), item("16")] }],
] satisfies [string, Partial<ProposalBlock>][])(
  "never accepts an analysis that needs review for a block that %s",
  (_, before) => {
    expect(attributeAgain({ ...block, ...before }, block)).toEqual([
      manual(block),
    ]);
  },
);

it("removes the attribution of a stored block whose editions change or whose analysis is not of this draft", () => {
  const changed = { ...block, originItems: [item("11"), item("16")] };
  expect(attributeAgain(block, changed)).toEqual([manual(changed)]);
  for (const changes of [
    { userId: "Student-a" },
    { destinationInstitutionId: uuid("03") },
    { status: "failed" },
  ] satisfies Partial<Analysis>[])
    expect(attributeAgain(block, block, changes)).toEqual([manual(block)]);
});

it("keeps a valid partial link and removes a partial link with different editions", () => {
  const partial = { ...analysis, isPartial: true };
  const candidate = { ...block, originItems: [item("11"), item("16")] };
  expect(attribute(block, partial)).toEqual([
    { ...block, status: "sin_evaluar" },
  ]);
  expect(attribute(candidate, partial)).toEqual([manual(candidate)]);
});

it("removes a cross-reference between two analyses of the same editions", () => {
  const otherSource = { ...source, id: uuid("22") };
  const otherAnalysis = {
    ...analysis,
    id: uuid("21"),
    blocks: [otherSource],
  };
  const candidate = { ...block, analysisId: otherAnalysis.id };
  const analyses = new Map([
    [analysis.id, analysis],
    [otherAnalysis.id, otherAnalysis],
  ]);
  expect(attributedBlocks([candidate], analyses, fragments, scope)).toEqual([
    manual(candidate),
  ]);
});

it("preserves block order and contents without mutating draft blocks or analysis", () => {
  const candidate = structuredClone(block);
  const record = structuredClone(analysis);
  const handAdded = { ...candidate, id: "manual-1", analysisId: null };
  const blocks = [handAdded, candidate];
  const original = structuredClone(blocks);
  const result = attributedBlocks(
    blocks,
    new Map([[record.id, record]]),
    fragments,
    scope,
  );
  expect(result).toEqual([
    manual(handAdded),
    { ...block, status: "condicional" },
  ]);
  expect(blocks).toEqual(original);
  expect(record).toEqual(analysis);
});
