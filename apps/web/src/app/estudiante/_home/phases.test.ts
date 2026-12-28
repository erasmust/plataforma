import { describe, expect, it } from "vitest";
import { phasesOf } from "./phases";
import type {
  HomeDestination,
  MatrixCell,
  SourcedDeadline,
  StudentHome,
} from "./types";

const destination = (
  id: string,
  over: Partial<HomeDestination> = {},
): HomeDestination => ({
  institutionId: id,
  code: id.toUpperCase(),
  name: `Destino ${id}`,
  country: "IT",
  coverage: "disponible",
  analysis: {
    id: `a-${id}`,
    status: "completed",
    isPartial: false,
    completedAt: "2026-12-01T10:00:00.000Z",
    reviewMarkedAt: null,
  },
  totals: {
    recomendada: "6",
    condicional: "6",
    sinEvaluar: "0",
    sinBloque: "0",
    sinBloqueSinEvaluar: "0",
    destino: "12",
    system: "ECTS",
    comparable: true,
  },
  ...over,
});

const course = (id: string, title: string) => ({
  courseId: id,
  editionId: `e-${id}`,
  code: id,
  title,
  credits: "6",
  creditsSystem: "ECTS",
});

const block = (
  status: "recomendada" | "condicional",
  doubtCount = 0,
): MatrixCell => ({
  kind: "bloque",
  destinationId: "bo",
  analysisId: "a-bo",
  blockId: "b1",
  blockIndex: 1,
  status,
  isPartial: false,
  needsReview: false,
  destinationCourses: [],
  siblingCourseIds: [],
  doubtCount,
  inProposal: false,
});

function home(over: Partial<StudentHome> = {}): StudentHome {
  return {
    asOf: "2026-12-06",
    state: "en_marcha",
    context: {
      institutionName: null,
      degreeName: null,
      academicYear: "2026-27",
      period: "S2",
      languages: [],
    },
    origin: {
      courses: [course("c1", "Redes I"), course("c2", "Bases de Datos")],
      creditsTotal: "12",
      creditsSystem: "ECTS",
    },
    nextStep: { rule: "propuesta_al_dia", destinationId: "bo", draftId: "d1" },
    alerts: [],
    destinations: [destination("bo")],
    focus: { destinationId: "bo", courseId: null },
    matrix: [
      { course: course("c1", "Redes I"), cells: [block("condicional", 2)] },
      {
        course: course("c2", "Bases de Datos"),
        cells: [
          { kind: "sin_bloque", destinationId: "bo", analysisId: "a-bo" },
        ],
      },
    ],
    evidence: null,
    proposal: null,
    deadlines: [],
    lastVisitSince: null,
    ...over,
  };
}

const deadline = (over: Partial<SourcedDeadline>): SourcedDeadline => ({
  key: "k",
  label: "Plazo",
  startsAt: null,
  endsAt: "2027-02-12",
  daysLeft: 60,
  sourceUrl: "https://example.test/convocatoria",
  sourceQuote: "Hasta el 12 de febrero.",
  ...over,
});

describe("phasesOf", () => {
  it("only knows about the first phase and never claims a later one", () => {
    const phases = phasesOf(home());
    expect(phases?.map((p) => p.key)).toEqual([
      "elegir",
      "solicitar",
      "acordar",
      "vivir",
      "volver",
    ]);
    expect(phases?.filter((p) => "current" in p)).toHaveLength(1);
    expect(phases?.[0]).toMatchObject({
      done: 3,
      steps: 4,
      missing: ["propuesta"],
    });
    expect(phases?.[3]).toMatchObject({ period: "S2" });
  });

  it("says which steps of the first phase are missing (M6-29)", () => {
    const missing = (over: Partial<StudentHome>) => {
      const phase = phasesOf(home(over))?.[0];
      return phase?.key === "elegir" ? phase.missing : null;
    };
    const draft = {
      draftId: "d1",
      revision: 1,
      title: "",
      updatedAt: "2026-12-05T10:00:00Z",
      blockCount: 2,
      courseIds: ["c1", "c2"],
      hasUnversionedChanges: true,
      versions: [],
    };
    const v1 = {
      id: "v1",
      versionNumber: 1,
      createdAt: "2026-12-05T11:00:00Z",
    };
    expect(missing({ proposal: draft })).toEqual(["guardar_propuesta"]);
    expect(
      missing({
        proposal: { ...draft, hasUnversionedChanges: false, versions: [v1] },
      }),
    ).toEqual([]);
    const [bo] = home().destinations;
    if (!bo?.analysis) throw new Error("destination");
    expect(
      missing({ destinations: [{ ...bo, analysis: null, totals: null }] }),
    ).toEqual(["analisis", "propuesta"]);
    expect(
      missing({
        destinations: [
          { ...bo, analysis: { ...bo.analysis, status: "needs_review" } },
        ],
      }),
    ).toEqual(["revisar_analisis", "propuesta"]);
  });

  it("never calls missing an analysis that exists", () => {
    const [bo] = home().destinations;
    const { analysis, totals } = bo ?? {};
    if (!bo || !analysis || !totals) throw new Error("destination");
    const missing = (
      over: Partial<HomeDestination>,
      courses = home().origin?.courses ?? [],
    ) => {
      const phase = phasesOf(
        home({
          destinations: [{ ...bo, ...over }],
          origin: { courses, creditsTotal: "12", creditsSystem: "ECTS" },
        }),
      )?.[0];
      return phase?.key === "elegir" ? phase.missing[0] : null;
    };
    const old = { ...totals, comparable: false };
    expect(missing({ analysis: { ...analysis, isPartial: true } })).toBe(
      "evaluacion",
    );
    expect(
      missing({ analysis: { ...analysis, status: "running" }, totals: null }),
    ).toBe("terminar_analisis");
    expect(
      missing({ analysis: { ...analysis, status: "failed" }, totals: null }),
    ).toBe("repetir_analisis");
    expect(missing({ totals: old })).toBe("repetir_analisis");
    expect(
      missing({ totals: old }, [
        course("c1", "Redes I"),
        { ...course("c2", "Bases de Datos"), editionId: null },
      ]),
    ).toBe("guia");
    // Finished, whether or not it found something.
    expect(
      missing({ totals: { ...old, noFigure: "sistemas_distintos" } }),
    ).toBe("propuesta");
  });

  it("dates the application only with a sourced application deadline", () => {
    const until = (deadlines: SourcedDeadline[]) =>
      phasesOf(home({ deadlines }))?.[1];
    expect(until([deadline({})])).toMatchObject({ until: null });
    expect(
      until([
        deadline({ application: true, endsAt: "2027-03-01" }),
        deadline({ application: true }),
        deadline({ application: true, endsAt: null }),
        // Already over.
        deadline({ application: true, endsAt: "2026-11-30" }),
      ]),
    ).toMatchObject({ until: "2027-02-12" });
  });

  it("has no phases before the first destination", () => {
    expect(phasesOf(home({ context: null }))).toBeNull();
  });
});
