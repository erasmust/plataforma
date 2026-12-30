import type {
  AnalysisBlockRecord,
  AnalysisDetailRecord,
  AnalysisRuleVerdict,
} from "@ea/engine";
import { describe, expect, it } from "vitest";
import { courseFit } from "../../_fit/fit";
import {
  groupRules,
  type MotorBlocksInput,
  type MotorRule,
  motorBlocks,
  shownStatus,
  weakestStatus,
} from "./blocks";

const verdict = (
  value: AnalysisRuleVerdict["verdict"] = "cumple",
): AnalysisRuleVerdict => ({
  ruleId: "r1",
  type: "block_credits",
  verdict: value,
  sourceUrl: "https://norma.example/eps",
  sourceQuote: "Bloques con ±1 ECTS",
});

const claim = (id: string, fragmentId: string) => ({
  id,
  blockId: "b",
  fragmentId,
  quotedText: `cita ${id}`,
  rationale: `razón ${id}`,
});

const block = (
  index: number,
  origin: string[],
  destination: string[],
  over: Partial<AnalysisBlockRecord> = {},
): AnalysisBlockRecord => ({
  id: `b${index}`,
  analysisId: "a1",
  blockIndex: index,
  originCourseEditionIds: origin,
  destinationCourseEditionIds: destination,
  status: "recomendada",
  originCreditsTotal: "6",
  destinationCreditsTotal: "6",
  creditsSystem: "ECTS",
  ruleVerdicts: [verdict()],
  claims: [],
  doubts: [],
  ...over,
});

function analysis(
  over: Partial<AnalysisDetailRecord> = {},
): AnalysisDetailRecord {
  return {
    id: "a1",
    userId: "u1",
    originInstitutionId: "o",
    destinationInstitutionId: "bo",
    contextId: "c1",
    inputFingerprint: "f",
    status: "completed",
    isPartial: false,
    similarityModelVersion: "v1",
    llmModelVersion: null,
    promptVersion: null,
    ruleVerdicts: [],
    disclaimer: "Esto es una recomendación. Decide tu universidad.",
    createdAt: new Date("2026-12-08T10:00:00Z"),
    completedAt: new Date("2026-12-08T10:05:00Z"),
    blocks: [
      block(0, ["e-est"], ["e-adp"], {
        claims: [claim("c1", "f-est"), claim("c2", "f-adp")],
      }),
      block(1, ["e-red"], ["e-reti"], {
        status: "condicional",
        ruleVerdicts: [verdict(), verdict("no_se_puede_comprobar")],
        claims: [claim("c3", "f-reti")],
        doubts: [
          {
            id: "d1",
            analysisId: "a1",
            blockId: "b1",
            code: "rule_block_credits_not_verifiable",
            message: "repite la norma",
            sourceUrl: null,
          },
          {
            id: "d2",
            analysisId: "a1",
            blockId: "b1",
            code: "lab_missing",
            message: "¿Cuenta el laboratorio?",
            sourceUrl: "https://guia.example/reti",
          },
        ],
      }),
      block(2, ["e-is"], ["e-isw", "e-lab"], {
        originCreditsTotal: "6",
        destinationCreditsTotal: "6",
      }),
    ],
    doubts: [],
    changes: [],
    ...over,
  };
}

const edition = (
  courseId: string,
  title: string,
  credits = "6",
  system = "ECTS",
) => ({
  editionId: `e-${courseId}`,
  courseId,
  institutionId: ["est", "red", "is", "ia"].includes(courseId) ? "o" : "bo",
  code: courseId.toUpperCase(),
  title,
  academicYear: "2026-27",
  creditsValue: credits,
  creditsSystem: system,
  periodNormalized: "S2" as const,
  languages: ["es"],
  extractionId: `x-${courseId}`,
  sourceUrl: `https://guia.example/${courseId}`,
  capturedAt: new Date("2026-11-12T08:00:00Z"),
});

function input(over: Partial<MotorBlocksInput> = {}): MotorBlocksInput {
  return {
    analysis: analysis(),
    destination: { name: "Bolonia", code: "UNIBO" },
    origin: { name: "UAM", code: "UAM" },
    editions: [
      edition("est", "Estadística II"),
      edition("adp", "Analisi dei Dati"),
      edition("red", "Redes I"),
      edition("reti", "Reti di Calcolatori"),
      edition("is", "Ingeniería del Software"),
      edition("isw", "Ingegneria del Software", "4"),
      edition("lab", "Laboratorio di Progettazione", "2"),
    ],
    fragments: [
      {
        id: "f-est",
        extractionId: "x-est",
        sourceUrl: "https://guia.example/est#c",
      },
      { id: "f-adp", extractionId: "x-adp", sourceUrl: "javascript:alert(1)" },
      { id: "f-reti", extractionId: "x-reti", sourceUrl: "" },
    ],
    uncovered: [
      {
        courseId: "ia",
        title: "Inteligencia Artificial",
        creditsValue: "6",
        creditsSystem: "ECTS",
      },
    ],
    originTotal: { credits: "24", system: "ECTS" },
    drafts: [],
    stillHolds: () => true,
    selected: null,
    ...over,
  };
}

describe("motorBlocks (M6-09, block 3)", () => {
  it("lists the blocks and the courses without a block", () => {
    const view = motorBlocks(input());
    expect(view?.rows.map((r) => [r.kind, r.key, r.selected])).toEqual([
      ["bloque", "b0", false],
      ["bloque", "b1", true],
      ["bloque", "b2", false],
      ["sin_bloque", "curso-ia", false],
    ]);
    expect(view?.rows[2]).toMatchObject({
      index: 3,
      shape: "1:2",
      destination: ["Ingegneria del Software", "Laboratorio di Progettazione"],
      href: "/estudiante/analisis/a1?bloque=b2",
    });
    expect(view?.rows[0]).toMatchObject({ shape: null });
    expect(view?.coverage).toEqual({
      covered: "18",
      total: "24",
      system: "ECTS",
    });
  });

  it("opens the first conditional block, or the first row", () => {
    expect(motorBlocks(input())?.detail).toMatchObject({ blockId: "b1" });
    const allRecommended = analysis({
      blocks: analysis().blocks.map((b) => ({ ...b, status: "recomendada" })),
    });
    expect(
      motorBlocks(input({ analysis: allRecommended }))?.detail,
    ).toMatchObject({ blockId: "b0" });
    // An unknown `?bloque=` falls back to the default.
    expect(motorBlocks(input({ selected: "nope" }))?.detail).toMatchObject({
      blockId: "b1",
    });
  });

  it("puts each quote on the side of its guide", () => {
    const detail = motorBlocks(input({ selected: "b0" }))?.detail;
    if (detail?.kind !== "bloque") throw new Error("expected a block");
    const [origin, destination] = detail.sides;
    expect(origin).toMatchObject({
      side: "origen",
      institution: "UAM",
      citations: [
        { n: 1, quotedText: "cita c1", href: "https://guia.example/est#c" },
      ],
      guides: [
        {
          year: "2026/27",
          capturedAt: "2026-11-12T08:00:00.000Z",
          href: "https://guia.example/est",
        },
      ],
    });
    // A non-http source never becomes a link.
    expect(destination.citations).toEqual([
      { n: 2, quotedText: "cita c2", href: null },
    ]);
    expect(detail.reading).toEqual({
      kind: "activa",
      items: [
        { n: 1, rationale: "razón c1" },
        { n: 2, rationale: "razón c2" },
      ],
    });
    expect(detail.verdict).toEqual({ kind: "recomendada", checks: 1 });
  });

  it("explains a conditional block with its rules and open doubts", () => {
    const detail = motorBlocks(input({ selected: "b1" }))?.detail;
    if (detail?.kind !== "bloque") throw new Error("expected a block");
    expect(detail.verdict).toEqual({
      kind: "condicional_reglas",
      warnings: 1,
      checks: 2,
    });
    // The doubt that repeats a rule verdict is not shown twice.
    expect(detail.doubts).toEqual([
      {
        key: "lab_missing:0",
        message: "¿Cuenta el laboratorio?",
        href: "https://guia.example/reti",
      },
    ]);
    expect(detail.add).toEqual({
      analysisId: "a1",
      blockId: "b1",
      expectedDraftId: null,
      expectedRevision: null,
      conflictBlock: null,
    });
  });

  it("tells apart the conditional blocks without rule warnings", () => {
    const noRules = analysis({
      blocks: [
        block(0, ["e-est"], ["e-adp"], {
          status: "condicional",
          ruleVerdicts: [],
        }),
      ],
    });
    expect(motorBlocks(input({ analysis: noRules }))?.detail).toMatchObject({
      verdict: { kind: "condicional_sin_reglas" },
    });
    const reading = analysis({
      blocks: [block(0, ["e-est"], ["e-adp"], { status: "condicional" })],
    });
    expect(motorBlocks(input({ analysis: reading }))?.detail).toMatchObject({
      verdict: { kind: "condicional_lectura", checks: 1 },
    });
  });

  it.each([
    [true, ["e-ia"], "sin_evaluar"],
    [false, [], "sin_leer"],
  ] as const)(
    "reports %s partial with inputs %j as %s",
    (isPartial, ids, result) => {
      const view = motorBlocks(
        input({
          analysis: analysis({ isPartial, inputEditionIds: [...ids] }),
          editions: [
            ...input().editions,
            edition("ia", "Inteligencia Artificial"),
          ],
          selected: "curso-ia",
        }),
      );
      expect(view?.rows.at(-1)).toMatchObject({ kind: "sin_bloque", result });
      expect(view?.detail).toMatchObject({ kind: "sin_bloque", result });
    },
  );

  it("opens the block that covers a course asked for by the course", () => {
    const view = motorBlocks(input({ selected: "curso-est" }));
    expect(view?.detail).toMatchObject({
      kind: "bloque",
      blockId: "b0",
      courseIds: ["est"],
    });
    expect(view?.rows.filter((row) => row.selected)).toHaveLength(1);
  });

  it("says «sin candidata» only of a course that was read and evaluated", () => {
    const shown = (result: "sin_candidata" | "sin_evaluar" | "sin_leer") =>
      shownStatus({ kind: "sin_bloque", result });
    expect(shown("sin_candidata")).toBe("sin_cubrir");
    expect(shown("sin_evaluar")).toBe("sin_evaluar");
    expect(shown("sin_leer")).toBe("sin_leer");
    expect(shownStatus({ kind: "bloque", status: "condicional" })).toBe(
      "condicional",
    );
  });

  it("shows a course without a block with no invented candidate", () => {
    expect(
      motorBlocks(
        input({
          analysis: analysis({ inputEditionIds: ["e-ia"] }),
          editions: [
            ...input().editions,
            edition("ia", "Inteligencia Artificial"),
          ],
          selected: "curso-ia",
        }),
      )?.detail,
    ).toEqual({
      kind: "sin_bloque",
      courseIds: ["ia"],
      result: "sin_candidata",
      unread: false,
      course: "Inteligencia Artificial",
      destination: "Bolonia",
    });
  });

  it("cannot check a course when the destination had no guides", () => {
    const view = motorBlocks(
      input({
        analysis: analysis({
          inputEditionIds: ["e-ia"],
          doubts: [
            {
              id: "q",
              analysisId: "a",
              blockId: null,
              code: "missing_destination_guides",
              message: "No hay guías publicadas.",
              sourceUrl: null,
            },
          ],
        }),
        editions: [
          ...input().editions,
          edition("ia", "Inteligencia Artificial"),
        ],
        selected: "curso-ia",
      }),
    );
    expect(view?.detail).toMatchObject({ result: "sin_evaluar", unread: true });
  });

  it("marks what is already in the draft and finds the overlapping block", () => {
    const draft = {
      id: "d1",
      revision: 4,
      updatedAt: new Date("2026-12-08T11:00:00Z"),
      destinationInstitutionId: "bo",
      blocks: [
        {
          analysisId: "a1",
          originItems: [{ editionId: "e-est", courseId: "est" }],
        },
        {
          analysisId: "old",
          originItems: [{ editionId: "e-red-old", courseId: "red" }],
        },
      ],
    } as unknown as MotorBlocksInput["drafts"][number];
    const older = {
      ...draft,
      id: "d0",
      revision: 1,
      updatedAt: new Date(0),
      blocks: [],
    };
    const view = motorBlocks(input({ drafts: [older, draft], selected: "b0" }));
    expect(view?.rows[0]).toMatchObject({ inProposal: true });
    expect(view?.detail).toMatchObject({
      inProposal: true,
      add: null,
      cannotAdd: null,
      draftHref: "/estudiante/propuestas/d1",
    });
    expect(
      motorBlocks(input({ drafts: [draft], selected: "b1" }))?.detail,
    ).toMatchObject({
      add: { expectedDraftId: "d1", expectedRevision: 4, conflictBlock: 2 },
    });
  });

  it("does not let a block without evaluation or under review be added", () => {
    const partial = motorBlocks(
      input({ analysis: analysis({ isPartial: true }), selected: "b0" }),
    );
    expect(
      partial?.rows.every(
        (r) => r.kind !== "bloque" || r.status === "sin_evaluar",
      ),
    ).toBe(true);
    expect(partial?.detail).toMatchObject({
      status: "sin_evaluar",
      reading: { kind: "apagada" },
      verdict: { kind: "sin_evaluar_ia" },
      doubts: [],
      add: null,
      cannotAdd: "sin_evaluar",
    });
    expect(
      motorBlocks(
        input({
          analysis: analysis({ status: "needs_review" }),
          selected: "b0",
        }),
      )?.detail,
    ).toMatchObject({ add: null, cannotAdd: "a_revisar" });
    expect(
      motorBlocks(
        input({ stillHolds: (ids) => !ids.includes("e-est"), selected: "b0" }),
      )?.detail,
    ).toMatchObject({ add: null, cannotAdd: "anterior" });
  });

  it("marks the blocks a change touches and draws their timeline", () => {
    const at = new Date("2026-12-09T09:00:00Z");
    const view = motorBlocks(
      input({
        analysis: analysis({
          status: "needs_review",
          changes: [
            {
              kind: "course_edition_superseded",
              previousVersionId: "e-reti",
              newVersionId: "e-reti-2",
              at,
            },
          ],
        }),
        selected: "b1",
      }),
    );
    expect(
      view?.rows.map((r) => (r.kind === "bloque" ? r.review : null)),
    ).toEqual([false, true, false, null]);
    expect(view?.detail).toMatchObject({
      review: true,
      cannotAdd: "a_revisar",
      timeline: [
        { kind: "guia", side: "destino", course: "Reti di Calcolatori" },
        { kind: "analisis" },
        { kind: "captura", side: "origen", courses: ["Redes I"] },
        { kind: "captura", side: "destino", courses: ["Reti di Calcolatori"] },
      ],
    });
  });

  it("compares with the total only when it is proven and in the same system", () => {
    const covered = { covered: "18", total: null, system: "ECTS" };
    expect(motorBlocks(input({ originTotal: null }))?.coverage).toEqual(
      covered,
    );
    expect(
      motorBlocks(input({ originTotal: { credits: "24", system: "CFU" } }))
        ?.coverage,
    ).toEqual(covered);
    const mixed = analysis({
      blocks: [
        block(0, ["e-est"], ["e-adp"]),
        block(1, ["e-red"], ["e-reti"], { creditsSystem: "CFU" }),
      ],
    });
    expect(motorBlocks(input({ analysis: mixed }))?.coverage).toBeNull();
  });

  it("has nothing to list before there is a result", () => {
    for (const status of ["queued", "running", "failed"] as const)
      expect(motorBlocks(input({ analysis: analysis({ status }) }))).toBeNull();
  });
});

describe("weakestStatus", () => {
  it("does not depend on the order of the courses", () => {
    for (const [a, b, weakest] of [
      ["condicional", "sin_cubrir", "sin_cubrir"],
      ["recomendada", "condicional", "condicional"],
      ["recomendada", undefined, "sin_analisis"],
      ["sin_evaluar", "condicional", "sin_evaluar"],
    ] as const) {
      expect(weakestStatus([a, b])).toBe(weakest);
      expect(weakestStatus([b, a])).toBe(weakest);
    }
    expect(weakestStatus(["recomendada", "recomendada"])).toBe("recomendada");
    expect(weakestStatus([])).toBe("sin_analisis");
  });
});

describe("whether a suggestion really fits (M6-38)", () => {
  const student = {
    period: "S1" as const,
    languages: ["Inglés"],
    academicYear: "2026-27",
  };
  const fits = new Map(
    [
      ["adp", "S2"],
      ["isw", "S1"],
      ["lab", "S2"],
    ].map(([id, periodNormalized]) => [
      `e-${id}`,
      courseFit(
        {
          extractionId: `x-${id}`,
          periodNormalized: periodNormalized as "S1" | "S2",
          languages: ["English"],
          sourceUrl: null,
          academicYear: "2026-27",
        },
        [],
        student,
      ),
    ]),
  );

  it("says it beside the block, without moving it or hiding it", () => {
    const plain = motorBlocks(input({ selected: "b2" }));
    const view = motorBlocks(input({ selected: "b2", fits }));
    expect(view?.rows.map((r) => r.key)).toEqual(plain?.rows.map((r) => r.key));
    expect(
      view?.rows.map((r) => (r.kind === "bloque" ? r.clashes : null)),
    ).toEqual([["period"], [], ["period"], null]);
    if (view?.detail?.kind !== "bloque") throw new Error("expected a block");
    expect(view.detail.fits.map((f) => [f.title, f.fit.state])).toEqual([
      ["Ingegneria del Software", "encaja"],
      ["Laboratorio di Progettazione", "choca"],
    ]);
  });

  it("says nothing of a course whose guide was not read", () => {
    const view = motorBlocks(input({ selected: "b1", fits }));
    expect(view?.detail).toMatchObject({ fits: [] });
  });
});

describe("what a block without evaluation lacks", () => {
  const missing = (over: Partial<AnalysisDetailRecord>) => {
    const detail = motorBlocks(input({ analysis: analysis(over) }))?.detail;
    return detail?.kind === "bloque" ? detail.missing : undefined;
  };
  const gap = {
    id: "d",
    analysisId: "a1",
    blockId: "b0",
    code: "missing_guide_content",
    message: "Falta contenido",
    sourceUrl: null,
  };
  const only = (over: Partial<AnalysisBlockRecord>) => [
    block(0, ["e-est"], ["e-adp"], over),
  ];

  it("names it instead of saying that no doubt was left", () => {
    expect(missing({ isPartial: true, blocks: only({}) })).toBe("lectura");
    expect(missing({ isPartial: true, blocks: only({ doubts: [gap] }) })).toBe(
      "temario",
    );
    expect(missing({ blocks: only({ status: "sin_evaluar" }) })).toBe("cita");
  });

  it("lacks nothing once evaluated", () => {
    expect(missing({ blocks: only({}) })).toBeNull();
    expect(missing({ blocks: only({ status: "condicional" }) })).toBeNull();
  });
});

describe("rules that say the same", () => {
  const rule = (over: Partial<MotorRule>): MotorRule => ({
    type: "period",
    verdict: "no_se_puede_comprobar",
    reason: "no_applicable_sourced_rule",
    quote: null,
    href: null,
    ...over,
  });

  it("go in one row only when they cannot be checked for the same reason", () => {
    const quoted = rule({ quote: "Norma", href: "https://norma.example/" });
    expect(
      groupRules([
        rule({ type: "block_credits" }),
        quoted,
        rule({}),
        rule({ type: "language", reason: "missing_data" }),
        rule({ type: "language" }),
      ]).map((r) => r.types),
    ).toEqual([
      ["block_credits", "period", "language"],
      ["period"],
      ["language"],
    ]);
  });

  it("never merges a rule that is met or not met", () => {
    const met = rule({ verdict: "cumple", reason: null });
    expect(groupRules([met, met])).toHaveLength(2);
  });
});
