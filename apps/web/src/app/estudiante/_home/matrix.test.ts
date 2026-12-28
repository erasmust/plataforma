import { describe, expect, it } from "vitest";
import { evidenceView, matrixView } from "./matrix";
import type {
  EvidencePanel,
  HomeDestination,
  MatrixCell,
  OriginCourse,
  StudentHome,
} from "./types";

const course = (id: string, title: string): OriginCourse => ({
  courseId: id,
  editionId: `e-${id}`,
  code: id.toUpperCase(),
  title,
  credits: "6",
  creditsSystem: "ECTS",
});

const destination = (
  id: string,
  analysis: HomeDestination["analysis"],
): HomeDestination => ({
  institutionId: id,
  code: id.toUpperCase(),
  name: `Destino ${id}`,
  country: "IT",
  coverage: "disponible",
  analysis,
  totals: null,
});

const done = (id: string, isPartial = false) => ({
  id,
  status: "completed" as const,
  isPartial,
  completedAt: "2026-12-01T10:00:00.000Z",
  reviewMarkedAt: null,
});

const block = (
  over: Partial<Extract<MatrixCell, { kind: "bloque" }>>,
): MatrixCell => ({
  kind: "bloque",
  destinationId: "bo",
  analysisId: "a-bo",
  blockId: "b1",
  blockIndex: 0,
  status: "recomendada",
  isPartial: false,
  needsReview: false,
  destinationCourses: [
    {
      editionId: "d1",
      code: "SL",
      title: "Statistical Learning",
      credits: "12",
      creditsSystem: "ECTS",
    },
  ],
  siblingCourseIds: [],
  doubtCount: 0,
  inProposal: false,
  ...over,
});

const evidence = (over: Partial<EvidencePanel>): EvidencePanel => ({
  destinationId: "bo",
  courseId: "est",
  cell: "bloque",
  blockId: "b1",
  blockIndex: 0,
  status: "recomendada",
  isPartial: false,
  needsReview: false,
  origin: [
    {
      editionId: "e-est",
      code: "EST",
      title: "Estadística II",
      credits: "6",
      creditsSystem: "ECTS",
    },
    {
      editionId: "e-ia",
      code: "IA",
      title: "Inteligencia Artificial",
      credits: "6",
      creditsSystem: "ECTS",
    },
  ],
  destination: [
    {
      editionId: "d1",
      code: "SL",
      title: "Statistical Learning",
      credits: "12",
      creditsSystem: "ECTS",
    },
  ],
  originCredits: "12",
  destinationCredits: "12",
  creditsSystem: "ECTS",
  citations: [
    {
      n: 1,
      side: "origen",
      quotedText: "Probabilidad e inferencia.",
      rationale: "",
      sourceUrl: "https://example.test/guia",
    },
    {
      n: 2,
      side: "destino",
      quotedText: "Statistical inference.",
      rationale: "",
      sourceUrl: "javascript:alert(1)",
    },
  ],
  rules: [
    {
      type: "block_credits",
      verdict: "cumple",
      reason: null,
      sourceUrl: "https://example.test/normas",
      sourceQuote: "Los créditos deben coincidir.",
    },
  ],
  doubts: [{ code: "lab", message: "¿Hay prácticas?", sourceUrl: null }],
  inProposal: true,
  proposalConflict: null,
  hasDraft: true,
  ...over,
});

function home(over: Partial<StudentHome> = {}): StudentHome {
  const courses = [
    course("est", "Estadística II"),
    course("ia", "Inteligencia Artificial"),
    course("is", "Ingeniería del Software"),
  ];
  return {
    asOf: "2026-12-06",
    state: "en_marcha",
    context: null,
    origin: { courses, creditsTotal: "18", creditsSystem: "ECTS" },
    nextStep: { rule: "anadir_destinos" },
    alerts: [],
    destinations: [
      destination("bo", done("a-bo")),
      destination("lo", { ...done("a-lo"), status: "running" }),
    ],
    focus: { destinationId: "bo", courseId: "est" },
    matrix: [
      {
        course: courses[0] as OriginCourse,
        cells: [
          block({ siblingCourseIds: ["ia"], doubtCount: 2 }),
          { kind: "analizando", destinationId: "lo", analysisId: "a-lo" },
        ],
      },
      {
        course: courses[1] as OriginCourse,
        cells: [
          block({ siblingCourseIds: ["est"], inProposal: true }),
          { kind: "analizando", destinationId: "lo", analysisId: "a-lo" },
        ],
      },
      {
        course: courses[2] as OriginCourse,
        cells: [
          { kind: "sin_bloque", destinationId: "bo", analysisId: "a-bo" },
          { kind: "analizando", destinationId: "lo", analysisId: "a-lo" },
        ],
      },
    ],
    evidence: evidence({}),
    proposal: null,
    deadlines: [],
    lastVisitSince: null,
    ...over,
  };
}

describe("matrixView", () => {
  it("marks the selected cell and the other courses of its N:M block", () => {
    const view = matrixView(home());
    expect(view.columns.map((c) => [c.id, c.current])).toEqual([
      ["bo", true],
      ["lo", false],
    ]);
    const [est, ia, is] = view.rows;
    expect(est?.cells[0]).toMatchObject({
      selected: true,
      sibling: false,
      status: "recomendada",
      href: "/estudiante?destino=bo&asignatura=est",
      block: {
        index: 1,
        titles: ["Statistical Learning"],
        credits: "12",
        siblingTitles: ["Inteligencia Artificial"],
        doubts: 2,
      },
    });
    expect(ia?.cells[0]).toMatchObject({
      selected: false,
      sibling: true,
      block: { inProposal: true },
    });
    expect(is?.cells[0]).toMatchObject({ status: "sin_cubrir", block: null });
    expect(est?.cells[1]).toMatchObject({
      status: "analizando",
      sibling: false,
    });
  });

  it("never adds up destination credits of different systems", () => {
    const local = (id: string, credits: string, creditsSystem: string) => ({
      editionId: id,
      code: id,
      title: id,
      credits,
      creditsSystem,
    });
    const creditsOf = (courses: ReturnType<typeof local>[]) =>
      matrixView(
        home({
          matrix: [
            {
              course: course("est", "Estadística II"),
              cells: [block({ destinationCourses: courses })],
            },
          ],
        }),
      ).rows[0]?.cells[0]?.block;
    expect(
      creditsOf([local("a", "6", "ECTS"), local("b", "7.5", "hp")]),
    ).toMatchObject({ credits: null, system: null, mixedSystems: true });
    // In one system, that one: never the system of the origin course.
    expect(
      creditsOf([local("a", "7.5", "hp"), local("b", "7.5", "hp")]),
    ).toMatchObject({ credits: "15", system: "hp", mixedSystems: false });
  });

  it("shows partial blocks as not evaluated and hides their doubts", () => {
    const view = matrixView(
      home({
        matrix: [
          {
            course: course("est", "Estadística II"),
            cells: [
              block({ isPartial: true, status: "sin_evaluar", doubtCount: 3 }),
            ],
          },
        ],
      }),
    );
    expect(view.rows[0]?.cells[0]).toMatchObject({
      status: "sin_evaluar",
      block: { doubts: 0 },
    });
  });
});

describe("evidenceView", () => {
  it("lists quotes, rule verdicts and doubts with safe links only", () => {
    const view = evidenceView(home());
    expect(view).toMatchObject({
      kind: "bloque",
      destination: "Destino bo",
      blockIndex: 1,
      originTitles: ["Estadística II", "Inteligencia Artificial"],
      destinationTitles: ["Statistical Learning"],
      inProposal: true,
      // «Abrir en el motor» opens the Motor on this very block (M6-09).
      engineHref: "/estudiante/analisis/a-bo?bloque=b1",
    });
    if (view?.kind !== "bloque") throw new Error("unexpected");
    expect(view.citations.map((c) => [c.n, c.side, c.href])).toEqual([
      [1, "origen", "https://example.test/guia"],
      [2, "destino", null],
    ]);
    expect(view.rules[0]).toEqual({
      type: "block_credits",
      verdict: "cumple",
      reason: null,
      quote: "Los créditos deben coincidir.",
      href: "https://example.test/normas",
    });
    expect(view.doubts).toHaveLength(1);
  });

  it("reads the credits of each side in its own system", () => {
    const [first] = evidence({}).destination;
    if (!first) throw new Error("destination");
    const hp = { ...first, credits: "7.5", creditsSystem: "hp" };
    expect(
      evidenceView(home({ evidence: evidence({ destination: [hp] }) })),
    ).toMatchObject({
      originCredits: { credits: "12", system: "ECTS" },
      destinationCredits: { credits: "7.5", system: "hp" },
    });
    expect(
      evidenceView(home({ evidence: evidence({ destination: [hp, first] }) })),
    ).toMatchObject({
      destinationCredits: { credits: null, mixedSystems: true },
    });
  });

  it("covers the cells without a block", () => {
    const at = (cell: EvidencePanel["cell"]) =>
      evidenceView(home({ evidence: evidence({ cell }) }))?.kind;
    expect(at("sin_bloque")).toBe("sin_cubrir");
    // The Motor opens on the course without a block (M6-09).
    expect(
      evidenceView(home({ evidence: evidence({ cell: "sin_bloque" }) })),
    ).toMatchObject({
      engineHref: expect.stringMatching(/\?bloque=curso-/),
    });
    expect(at("analizando")).toBe("analizando");
    expect(at("fallido")).toBe("fallido");
    expect(
      evidenceView(home({ evidence: evidence({ cell: "sin_analisis" }) })),
    ).toEqual({
      kind: "sin_analisis",
      destination: "Destino bo",
      course: "Estadística II",
      coverage: "disponible",
    });
    expect(evidenceView(home({ evidence: null }))).toBeNull();
    expect(
      evidenceView(home({ evidence: evidence({ isPartial: true }) })),
    ).toMatchObject({ status: "sin_evaluar", partial: true, doubts: [] });
  });
});
