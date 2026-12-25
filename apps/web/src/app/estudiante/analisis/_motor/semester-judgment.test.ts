import { describe, expect, it } from "vitest";
import { edition, input, simulate } from "./semester-fixtures";
import { rankSemesters, type SemesterAssessment } from "./semester-ranking";

const origin = edition(1);
const target = edition(2);
const control = edition(3);

type Block = SemesterAssessment["blocks"][number];
type Doubt = NonNullable<Block["doubts"]>[number];
type Patch = (assessment: SemesterAssessment) => SemesterAssessment;

const validDoubt: Doubt = {
  code: "lab_scope",
  message: "Revisar el peso de las prácticas de SQL en el temario.",
  sourceUrl: target.sourceUrl,
};

const patchBlock =
  (fn: (block: Block) => Block): Patch =>
  (assessment) => ({ ...assessment, blocks: assessment.blocks.map(fn) });

const withDoubts = (doubts: readonly Doubt[]): Patch =>
  patchBlock((block) => ({ ...block, doubts }));

const withAnalysisDoubts =
  (doubts: readonly Doubt[]): Patch =>
  (assessment) => ({ ...assessment, doubts });

const withRationale = (rationale: string): Patch =>
  patchBlock((block) => ({
    ...block,
    claims: block.claims.map((claim, index) =>
      index === 1 ? { ...claim, rationale } : claim,
    ),
  }));

const emptyDoubtCases: [string, Doubt | Patch][] = [
  ["empty code", { ...validDoubt, code: "" }],
  ["whitespace code", { ...validDoubt, code: "   " }],
  ["whitespace message", { ...validDoubt, message: "   " }],
  ["dot-only message", { ...validDoubt, message: "." }],
  ["zero-width message", { ...validDoubt, message: "\u200b" }],
  ["symbol-only rationale", withRationale(".-+")],
];

const approvalCases: [string, Patch][] = [
  [
    "doubt with 'aprobada'",
    withDoubts([
      { ...validDoubt, message: "Asignatura aprobada automáticamente." },
    ]),
  ],
  [
    "doubt with 'convalidada'",
    withDoubts([
      { ...validDoubt, message: "Equivalencia convalidada por defecto." },
    ]),
  ],
  [
    "doubt with 'reconocida'",
    withDoubts([
      { ...validDoubt, message: "Materia reconocida sin revisión previa." },
    ]),
  ],
  [
    "rationale with 'convalidado'",
    withRationale("Temario convalidado por coincidencia en SQL."),
  ],
  [
    "doubt code with 'convalidada'",
    withDoubts([{ ...validDoubt, code: "convalidada" }]),
  ],
  [
    "doubt message with zero-width 'aprobada'",
    withDoubts([{ ...validDoubt, message: "Asignatura a\u200bprobada." }]),
  ],
  [
    "rationale with zero-width 'convalidado'",
    withRationale("Temario con\u200bvalidado por coincidencia en SQL."),
  ],
];

const badUrlCases: [string, Patch][] = [
  [
    "other destination guide URL",
    withDoubts([{ ...validDoubt, sourceUrl: control.sourceUrl }]),
  ],
  [
    "foreign host URL",
    withDoubts([
      { ...validDoubt, sourceUrl: "https://foreign.example.org/guide/2" },
    ]),
  ],
  [
    "javascript scheme",
    withDoubts([{ ...validDoubt, sourceUrl: "javascript:alert(1)" }]),
  ],
  [
    "loopback URL",
    withDoubts([{ ...validDoubt, sourceUrl: "http://127.0.0.1/guide/2" }]),
  ],
  [
    "URL with embedded credentials",
    withDoubts([
      { ...validDoubt, sourceUrl: "https://user@example.org/guide/2" },
    ]),
  ],
  [
    "analysis doubt with other destination guide URL",
    withAnalysisDoubts([{ ...validDoubt, sourceUrl: control.sourceUrl }]),
  ],
];

const piiCases: [string, Patch][] = [
  [
    "email in rationale",
    withRationale("Temario con SQL; consultar a docente@example.org."),
  ],
  [
    "phone in rationale",
    withRationale("Temario con SQL; llamar al +34 612 345 678."),
  ],
  [
    "national ID in rationale",
    withRationale("Temario con SQL; referencia 12345678Z."),
  ],
  [
    "email in doubt message",
    withDoubts([
      {
        ...validDoubt,
        message: "Confirmar prácticas con secretaria@example.org.",
      },
    ]),
  ],
  [
    "phone in doubt message",
    withDoubts([
      {
        ...validDoubt,
        message: "Confirmar laboratorio en el +34 612 345 678.",
      },
    ]),
  ],
  [
    "national ID in doubt message",
    withDoubts([
      { ...validDoubt, message: "Revisar nota de 12345678Z en la guía." },
    ]),
  ],
  [
    "email in doubt code",
    withDoubts([{ ...validDoubt, code: "docente@example.org" }]),
  ],
  [
    "email in analysis doubt message",
    withAnalysisDoubts([
      {
        ...validDoubt,
        message: "Consultar a coordinacion@example.org por prácticas.",
      },
    ]),
  ],
];

function evaluateTarget(patch: Patch) {
  const { fragments, assessments } = simulate(input);
  const byDest = (id: string) =>
    assessments.find((a) =>
      a.blocks[0]?.destinationCourseEditionIds.includes(id),
    );
  const rejected = byDest(target.editionId);
  const kept = byDest(control.editionId);
  if (!rejected || !kept) throw new Error("Missing target/control assessments");
  const next = assessments.map((a) => (a.key === rejected.key ? patch(a) : a));
  return { rejected, kept, result: rankSemesters(input, fragments, next) };
}

function expectTargetOutside(patch: Patch) {
  const { rejected, kept, result } = evaluateTarget(patch);
  expect(result.selectedTotal).toEqual({ system: "ECTS", total: "6" });
  expect(result.qualityMetric).toBeNull();
  expect(result).toMatchObject({
    groups: [
      [
        {
          key: kept.key,
          recommended: "6",
          doubts: 1,
          extra: "0",
          evaluation: {
            analysisDoubts: [{ code: "minimum_load_not_verifiable" }],
            blocks: [{ status: "recomendada", doubts: [] }],
          },
        },
      ],
    ],
    outside: [
      {
        key: rejected.key,
        reason: "sin_evaluar",
        combination: { blocks: [{ status: "sin_evaluar" }] },
      },
    ],
  });
  expect(result.outside[0]?.evaluation).toBeUndefined();
}

function expectCountedDoubt(patch: Patch, evaluation: Record<string, unknown>) {
  const { rejected, kept, result } = evaluateTarget(patch);
  expect(result.selectedTotal).toEqual({ system: "ECTS", total: "6" });
  expect(result.qualityMetric).toBeNull();
  expect(result.outside).toEqual([]);
  expect(result.groups).toMatchObject([
    [{ key: kept.key, recommended: "6", doubts: 1, extra: "0" }],
    [
      {
        key: rejected.key,
        recommended: "6",
        doubts: 2,
        extra: "0",
        evaluation,
      },
    ],
  ]);
}

describe("M7-02 semester judgment integrity", () => {
  it.each<[string, string]>([
    ["destination guide", target.sourceUrl ?? ""],
    ["origin guide", origin.sourceUrl ?? ""],
  ])(
    "keeps and counts a thematic doubt citing its own %s URL",
    (_, sourceUrl) => {
      const doubt: Doubt = { ...validDoubt, sourceUrl };
      expectCountedDoubt(withDoubts([doubt]), {
        blocks: [{ status: "recomendada", doubts: [doubt] }],
      });
    },
  );

  it("keeps and counts an analysis-level thematic doubt with its own guide URL", () => {
    expectCountedDoubt(withAnalysisDoubts([validDoubt]), {
      analysisDoubts: [
        { code: "minimum_load_not_verifiable" },
        { ...validDoubt, blockIndex: null },
      ],
    });
  });

  it.each(emptyDoubtCases)(
    "leaves target outside as sin_evaluar on %s",
    (_, c) =>
      expectTargetOutside(typeof c === "function" ? c : withDoubts([c])),
  );

  it.each(approvalCases)(
    "leaves target outside as sin_evaluar on approval wording (%s)",
    (_, patch) => expectTargetOutside(patch),
  );

  it.each(badUrlCases)(
    "leaves target outside as sin_evaluar on foreign or unsafe doubt URL (%s)",
    (_, patch) => expectTargetOutside(patch),
  );

  it.each(piiCases)(
    "leaves target outside as sin_evaluar on synthetic PII (%s)",
    (_, patch) => expectTargetOutside(patch),
  );
});
