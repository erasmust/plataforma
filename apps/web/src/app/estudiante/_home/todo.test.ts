import { describe, expect, it } from "vitest";
import { MAX_SUGGESTIONS, todoItems } from "./todo";
import type {
  HomeDestination,
  HomeProposal,
  MatrixCell,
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

const draft: HomeProposal = {
  draftId: "d1",
  revision: 2,
  title: "Propuesta",
  updatedAt: "2026-12-02T10:00:00.000Z",
  blockCount: 1,
  courseIds: [],
  hasUnversionedChanges: true,
  versions: [],
};

describe("todoItems", () => {
  it("lists the courses without a recommended equivalence", () => {
    expect(todoItems(home())).toMatchObject([
      { kind: "condicional", course: "Redes I", doubts: 2 },
      { kind: "sin_cubrir", course: "Bases de Datos" },
    ]);
  });

  it("does not repeat what the next step already says", () => {
    const items = todoItems(
      home({
        nextStep: {
          rule: "resolver_condicional",
          destinationId: "bo",
          courseId: "c1",
        },
        proposal: draft,
      }),
    );
    expect(items.map((i) => i.kind)).toEqual(["propuesta", "sin_cubrir"]);
    expect(
      todoItems(
        home({
          nextStep: {
            rule: "guardar_version",
            destinationId: "bo",
            draftId: "d1",
          },
          proposal: draft,
        }),
      ).map((i) => i.kind),
    ).toEqual(["condicional", "sin_cubrir"]);
  });

  it("says nothing of courses when the credits cannot be compared today", () => {
    const old = destination("bo");
    const h = home({
      destinations: [
        {
          ...old,
          totals: old.totals ? { ...old.totals, comparable: false } : null,
        },
      ],
    });
    expect(todoItems(h)).toEqual([]);
    expect(todoItems(home({ destinations: [] }))).toEqual([]);
  });

  it("never asks to resolve a recommended course, and stays short", () => {
    const courses = Array.from({ length: 8 }, (_, i) =>
      course(`c${i}`, `Asignatura ${i}`),
    );
    expect(
      todoItems(
        home({
          matrix: courses.map((c) => ({
            course: c,
            cells: [block("recomendada")],
          })),
        }),
      ),
    ).toEqual([]);
    expect(
      todoItems(
        home({
          matrix: courses.map((c) => ({
            course: c,
            cells: [
              { ...block("condicional"), blockId: c.courseId } as MatrixCell,
            ],
          })),
        }),
      ),
    ).toHaveLength(MAX_SUGGESTIONS);
  });

  it("shows every alert, however many there are", () => {
    const ids = ["b1", "b2", "b3", "b4", "b5"];
    const items = todoItems(
      home({
        destinations: [destination("bo"), ...ids.map((id) => destination(id))],
        alerts: ids.map((id) => ({
          kind: "guia_cambiada",
          destinationId: id,
          analysisId: `a-${id}`,
        })),
      }),
    );
    expect(items.filter((i) => i.kind === "aviso")).toHaveLength(5);
    expect(items.filter((i) => i.kind !== "aviso")).toHaveLength(2);
  });

  it("does not ask to save an empty draft, nor to resolve an old reading", () => {
    expect(
      todoItems(home({ matrix: [], proposal: { ...draft, blockCount: 0 } })),
    ).toEqual([]);
    const cell = block("condicional", 1);
    expect(
      todoItems(
        home({
          matrix: [
            {
              course: course("c1", "Redes I"),
              cells: [{ ...cell, needsReview: true } as MatrixCell],
            },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it("is empty before there are destinations", () => {
    expect(todoItems(home({ state: "sin_destinos" }))).toEqual([]);
  });
});
