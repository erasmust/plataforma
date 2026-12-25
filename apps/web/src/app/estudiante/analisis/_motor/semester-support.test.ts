import type { AnalysisEditionInput, AnalysisFragmentInput } from "@ea/engine";
import { describe, expect, it } from "vitest";
import type { SemesterInput } from "./semester";
import { edition, input, simulate } from "./semester-fixtures";
import { rankSemesters, type SemesterAssessment } from "./semester-ranking";

const origin = edition(1);
const target = edition(2);
const control = edition(3);
const fragOf = (e: AnalysisEditionInput) =>
  e.fieldFragmentRefs.contents?.[0] ?? "";
const targetFrag = fragOf(target);
const extraId = "30000000-0000-4000-8000-000000000055";
const altId = "30000000-0000-4000-8000-000000000099";
const hexId = "30000000-0000-4000-8000-00000000000a";
const foreignExt = "20000000-0000-4000-8000-000000000099";
const foreignUrl = "https://foreign.example.org/guide/2";
const unsafeUrl = "javascript:alert(1)";

type Claims = SemesterAssessment["blocks"][number]["claims"];
type Field =
  "learningOutcomes" | "title" | "period" | "credits" | "languages" | "code";
type Spec = {
  before?: Partial<AnalysisEditionInput>;
  refs?: AnalysisEditionInput["fieldFragmentRefs"];
  frag?: Partial<AnalysisFragmentInput>;
  addFrag?: Partial<AnalysisFragmentInput>;
  dup?: [string, string?];
  claims?: (claims: Claims) => Claims;
};

const withTarget = (over: Partial<AnalysisEditionInput>): SemesterInput => ({
  ...input,
  destinationEditions: [{ ...target, ...over }, control],
});

const side =
  (index: 0 | 1, patch: Partial<Claims[number]>) => (claims: Claims) =>
    claims.map((c, i) => (i === index ? { ...c, ...patch } : c));

const quote = (index: 0 | 1, quotedText: string) => side(index, { quotedText });

const fieldSpec = (
  field: Field,
  text: string,
  quotedText: string,
  over?: Partial<AnalysisEditionInput>,
): Spec => ({
  before: {
    ...over,
    fieldFragmentRefs: { ...target.fieldFragmentRefs, [field]: [extraId] },
  },
  addFrag: { id: extraId, field, text },
  claims: side(1, { fragmentId: extraId, quotedText }),
});

const rankedEntry = (key?: string) => ({
  ...(key ? { key } : {}),
  recommended: "6",
  doubts: 1,
  extra: "0",
  evaluation: {
    analysisDoubts: [{ code: "minimum_load_not_verifiable" }],
    blocks: [{ status: "recomendada", doubts: [] }],
  },
});

function runCase(spec: Spec = {}) {
  const base = spec.before ? withTarget(spec.before) : input;
  const sim = simulate(base);
  const byDest = (id: string) =>
    sim.assessments.find((a) =>
      a.blocks[0]?.destinationCourseEditionIds.includes(id),
    );
  const rejected = byDest(target.editionId);
  const kept = byDest(control.editionId);
  if (!rejected || !kept) throw new Error("Missing target/control assessments");
  const fragments = sim.fragments.map((f) =>
    spec.frag && f.id === targetFrag ? { ...f, ...spec.frag } : f,
  );
  if (spec.addFrag) {
    fragments.push({
      id: altId,
      field: "contents",
      extractionId: target.extractionId,
      text: target.contents ?? "",
      sourceUrl: target.sourceUrl,
      ...spec.addFrag,
    });
  }
  if (spec.dup) {
    const [id, next = id] = spec.dup;
    const found = fragments.find((f) => f.id === id);
    if (!found) throw new Error(`Missing fragment ${id}`);
    fragments.push({ ...found, id: next });
  }
  const mutate = spec.claims;
  const assessments = mutate
    ? sim.assessments.map((a) =>
        a.key !== rejected.key
          ? a
          : {
              ...a,
              blocks: a.blocks.map((b) => ({ ...b, claims: mutate(b.claims) })),
            },
      )
    : sim.assessments;
  const selection = spec.refs
    ? withTarget({ fieldFragmentRefs: spec.refs })
    : base;
  return {
    rejected,
    kept,
    assessments,
    result: rankSemesters(selection, fragments, assessments),
  };
}

function expectRejected(spec: Spec) {
  const { result, rejected, kept } = runCase(spec);
  expect(result).toMatchObject({
    groups: [[rankedEntry(kept.key)]],
    outside: [
      {
        key: rejected.key,
        reason: "sin_evaluar",
        combination: { blocks: [{ status: "sin_evaluar" }] },
      },
    ],
  });
}

function expectBothRanked(
  ranked: ReturnType<typeof rankSemesters>,
  targetQuote = "SQL joins",
) {
  expect(ranked).toMatchObject({
    selectedTotal: { system: "ECTS", total: "6" },
    outside: [],
    groups: [[rankedEntry(), rankedEntry()]],
  });
  for (const entry of ranked.groups[0] ?? []) {
    const dest = entry.combination.destinations[0];
    const destQuote =
      dest?.editionId === target.editionId ? targetQuote : "SQL joins";
    expect(entry.evaluation.blocks[0]?.claims).toMatchObject([
      { sourceUrl: origin.sourceUrl, quotedText: "SQL joins" },
      { sourceUrl: dest?.sourceUrl, quotedText: destQuote },
    ]);
  }
}

describe("M7-02 bilateral thematic evidence", () => {
  it("ranks both options with bilateral contents citations", () => {
    const { assessments, result } = runCase();
    expect(assessments).toHaveLength(2);
    expectBothRanked(result);
  });

  it("ranks an option using accredited destination learningOutcomes", () => {
    const outcomes = "Write SQL joins for relational queries.";
    const { result } = runCase(
      fieldSpec("learningOutcomes", outcomes, "relational queries", {
        learningOutcomes: outcomes,
      }),
    );
    expectBothRanked(result, "relational queries");
  });

  it.each<[string, Spec]>([
    ["origin only", { claims: (c) => c.slice(0, 1) }],
    ["destination only", { claims: (c) => c.slice(1, 2) }],
    ["duplicated origin", { claims: ([o]) => (o ? [o, o] : []) }],
    ["no claims", { claims: () => [] }],
    ["paraphrase on dest", { claims: quote(1, "SQL inner joins") }],
    ["paraphrase on origin", { claims: quote(0, "Relational algebra") }],
    ["case mismatch on dest", { claims: quote(1, "sql joins") }],
    ["altered spacing on origin", { claims: quote(0, "SQL  joins") }],
    ["punctuation-only on dest", { claims: quote(1, ".") }],
    [
      "quote absent from field",
      {
        frag: { text: `${target.contents ?? ""} Extra note.` },
        claims: quote(1, "Extra note"),
      },
    ],
    ["sibling fragment", { claims: side(1, { fragmentId: fragOf(control) }) }],
    ["sibling extractionId", { frag: { extractionId: control.extractionId } }],
    [
      "unrelated fragment",
      {
        addFrag: { extractionId: foreignExt },
        claims: side(1, { fragmentId: altId }),
      },
    ],
    ["shared extractionId", { before: { extractionId: origin.extractionId } }],
    ["unsafe edition URL", { before: { sourceUrl: unsafeUrl } }],
    ["loopback URL", { before: { sourceUrl: "http://127.0.0.1/guide/2" } }],
    [
      "email query URL",
      {
        before: { sourceUrl: `${target.sourceUrl}?email=student@example.org` },
      },
    ],
    ["leading space URL", { before: { sourceUrl: ` ${target.sourceUrl}` } }],
    ["trailing space URL", { before: { sourceUrl: `${target.sourceUrl} ` } }],
    ["exact duplicate id", { dup: [targetFrag] }],
    [
      "case-variant duplicate id",
      {
        before: { fieldFragmentRefs: { contents: [hexId] } },
        dup: [hexId, hexId.toUpperCase()],
      },
    ],
    ["foreign host URL", { frag: { sourceUrl: foreignUrl } }],
    ["other destination URL", { frag: { sourceUrl: control.sourceUrl } }],
    ["origin guide URL", { frag: { sourceUrl: origin.sourceUrl } }],
    ["missing fragment URL", { frag: { sourceUrl: null } }],
    ["unsafe fragment URL", { frag: { sourceUrl: unsafeUrl } }],
    ["empty refs", { refs: {} }],
    ["different ref id", { refs: { contents: [altId] } }],
    ["learningOutcomes ref", { refs: { learningOutcomes: [targetFrag] } }],
    ["title ref", { refs: { title: [targetFrag] } }],
  ])("leaves target outside on invalid evidence (%s)", (_, spec) =>
    expectRejected(spec),
  );

  it.each<[Field, string]>([
    ["title", target.title],
    ["period", target.periodRaw ?? "S1"],
    ["credits", "6 ECTS"],
    ["languages", "en"],
    ["code", target.code],
  ])("leaves target outside on non-thematic field (%s)", (field, text) =>
    expectRejected(fieldSpec(field, text, text)),
  );

  it("leaves all options outside when the shared origin fragment id is duplicated", () => {
    const { assessments, result } = runCase({ dup: [fragOf(origin)] });
    expect(result.groups).toEqual([]);
    expect(result.outside.map((e) => e.reason)).toEqual([
      "sin_evaluar",
      "sin_evaluar",
    ]);
    expect(result.outside.map((e) => e.key).sort()).toEqual(
      assessments.map((a) => a.key).sort(),
    );
  });
});
