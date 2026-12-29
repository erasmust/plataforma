import { describe, expect, it } from "vitest";
import { formatShortDate, tileDate } from "./dates";
import { journeyStages } from "./journey";
import type { HomeDestination, HomeProposal, StudentHome } from "./types";

type Analysis = NonNullable<HomeDestination["analysis"]>;

const analysis = (over: Partial<Analysis> = {}): Analysis => ({
  id: "a1",
  status: "completed",
  isPartial: false,
  completedAt: "2026-12-01T10:00:00.000Z",
  reviewMarkedAt: null,
  ...over,
});

const draft = (over: Partial<HomeProposal> = {}): HomeProposal => ({
  draftId: "d1",
  revision: 1,
  title: "Propuesta",
  updatedAt: "2026-12-02T10:00:00.000Z",
  blockCount: 2,
  // The one chosen course: a proposal that leaves it out is not finished.
  courseIds: ["c1"],
  hasUnversionedChanges: false,
  versions: [
    { id: "v1", versionNumber: 1, createdAt: "2026-12-02T10:00:00.000Z" },
  ],
  ...over,
});

function home(
  focus: Analysis | null,
  proposal: HomeProposal | null = null,
  over: Partial<StudentHome> = {},
): StudentHome {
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
      courses: [
        {
          courseId: "c1",
          editionId: "e1",
          code: "1",
          title: "Redes I",
          credits: "6",
          creditsSystem: "ECTS",
        },
      ],
      creditsTotal: "6",
      creditsSystem: "ECTS",
    },
    nextStep: { rule: "anadir_destinos" },
    alerts: [],
    destinations: [
      {
        institutionId: "bo",
        code: "BO",
        name: "Destino",
        country: "IT",
        coverage: "disponible",
        analysis: focus,
        totals: focus
          ? {
              recomendada: "6",
              condicional: "0",
              sinEvaluar: "0",
              sinBloque: "0",
              sinBloqueSinEvaluar: "0",
              destino: "6",
              system: "ECTS",
              comparable: true,
            }
          : null,
      },
    ],
    focus: { destinationId: "bo", courseId: null },
    matrix: [],
    evidence: null,
    proposal,
    deadlines: [],
    lastVisitSince: null,
    ...over,
  };
}

const statuses = (h: StudentHome) => journeyStages(h)?.map((s) => s.status);

describe("journeyStages", () => {
  it("puts the first unfinished stage as the current one", () => {
    expect(statuses(home(null))).toEqual([
      "hecho",
      "hecho",
      "actual",
      "pendiente",
    ]);
    expect(statuses(home(analysis()))).toEqual([
      "hecho",
      "hecho",
      "hecho",
      "actual",
    ]);
    expect(statuses(home(analysis(), draft()))).toEqual([
      "hecho",
      "hecho",
      "hecho",
      "hecho",
    ]);
  });

  it("does not finish while a saved proposal leaves courses out", () => {
    expect(statuses(home(analysis(), draft({ courseIds: [] })))?.[3]).toBe(
      "actual",
    );
  });

  it("asks to review a changed analysis even with a saved proposal", () => {
    const stages = journeyStages(
      home(analysis({ status: "needs_review" }), draft()),
    );
    expect(stages?.[2]).toMatchObject({
      status: "actual",
      state: "a_revisar",
      href: "/estudiante/analisis/a1",
    });
    expect(stages?.[3]).toMatchObject({ status: "hecho", state: "guardada" });
  });

  it("never counts an analysis without evaluation as done", () => {
    expect(
      journeyStages(home(analysis({ isPartial: true })))?.[2],
    ).toMatchObject({ status: "actual", state: "parcial" });
  });

  it("tells an empty draft, a draft, unsaved changes and a version apart", () => {
    const state = (p: HomeProposal | null) =>
      journeyStages(home(analysis(), p))?.[3];
    expect(state(null)).toMatchObject({ state: "sin_empezar" });
    expect(state(draft({ blockCount: 0, versions: [] }))).toMatchObject({
      state: "sin_empezar",
      href: "/estudiante/propuestas/d1",
    });
    expect(state(draft({ versions: [] }))).toMatchObject({ state: "borrador" });
    expect(state(draft({ hasUnversionedChanges: true }))).toMatchObject({
      state: "con_cambios",
      version: 1,
      status: "actual",
    });
  });

  it("shows no credits when a course has none, instead of a partial sum", () => {
    const h = home(analysis());
    const course = h.origin?.courses[0];
    if (!h.origin || !course) throw new Error("origin");
    h.origin.courses = [course, { ...course, courseId: "c2", credits: null }];
    expect(journeyStages(h)?.[1]).toMatchObject({ count: 2, credits: null });
  });

  it("is absent before there is a destination in focus", () => {
    expect(
      journeyStages(home(null, null, { state: "sin_destinos" })),
    ).toBeNull();
  });
});

describe("dates of the home", () => {
  it("keeps the calendar day and shows anything else as stored", () => {
    expect(formatShortDate("2027-02-12")).toBe("12 feb 2027");
    expect(tileDate("2027-02-12T23:30:00Z")).toEqual({
      day: "12",
      month: "feb",
    });
    expect(formatShortDate("otoño")).toBe("otoño");
    expect(tileDate("otoño")).toBeNull();
    // A day that does not exist never becomes another deadline.
    expect(formatShortDate("2027-02-29")).toBe("2027-02-29");
    expect(tileDate("2027-02-29")).toBeNull();
  });
});
