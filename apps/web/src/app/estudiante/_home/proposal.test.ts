import { describe, expect, it } from "vitest";
import { deadlinesView, proposalView } from "./proposal";
import type { HomeDestination, HomeProposal, StudentHome } from "./types";

const destination = (
  analysis: HomeDestination["analysis"],
): HomeDestination => ({
  institutionId: "bo",
  code: "BO",
  name: "Bolonia",
  country: "IT",
  coverage: "disponible",
  analysis,
  totals: null,
});

function home(over: Partial<StudentHome> = {}): StudentHome {
  return {
    asOf: "2026-12-08",
    state: "en_marcha",
    context: null,
    origin: null,
    nextStep: { rule: "anadir_destinos" },
    alerts: [],
    destinations: [
      destination({
        id: "an-1",
        status: "completed",
        isPartial: false,
        completedAt: null,
        reviewMarkedAt: null,
      }),
    ],
    focus: { destinationId: "bo", courseId: null },
    matrix: [],
    evidence: null,
    proposal: null,
    deadlines: [],
    lastVisitSince: null,
    ...over,
  };
}

const proposal = (over: Partial<HomeProposal>): HomeProposal => ({
  draftId: "d1",
  revision: 1,
  title: "Propuesta Bolonia",
  updatedAt: "2026-12-07T10:00:00.000Z",
  blockCount: 3,
  courseIds: [],
  hasUnversionedChanges: false,
  versions: [],
  ...over,
});

const version = (n: number) => ({
  id: `v${n}`,
  versionNumber: n,
  createdAt: `2026-12-0${n}T10:00:00.000Z`,
});

describe("proposalView", () => {
  it("offers to create a draft from the analysis of the destination in focus", () => {
    expect(proposalView(home())).toEqual({
      kind: "sin_propuesta",
      destination: "Bolonia",
      createHref: "/estudiante/propuestas?analysisId=an-1",
      others: 0,
    });
    expect(proposalView(home({ otherProposals: 1 }))).toMatchObject({
      others: 1,
    });
    expect(
      proposalView(home({ destinations: [destination(null)] })),
    ).toMatchObject({ createHref: "/estudiante/propuestas" });
  });

  it("shows the last versions, the current one and unsaved changes", () => {
    const view = proposalView(
      home({
        proposal: proposal({
          hasUnversionedChanges: true,
          versions: [1, 2, 3, 4, 5].map(version),
        }),
      }),
    );
    expect(view).toMatchObject({
      kind: "propuesta",
      href: "/estudiante/propuestas/d1",
      earlier: 1,
      latest: { id: "v5", number: 5 },
      unsaved: true,
      empty: false,
    });
    if (view?.kind !== "propuesta") throw new Error("unexpected");
    expect(view.versions.map((v) => v.number)).toEqual([2, 3, 4, 5]);
  });

  it("has no PDF without a version and says when the draft is empty", () => {
    const view = proposalView(home({ proposal: proposal({ blockCount: 0 }) }));
    expect(view).toMatchObject({ latest: null, empty: true, earlier: 0 });
  });

  it("is not shown before the student has destinations", () => {
    expect(proposalView(home({ state: "sin_destinos" }))).toBeNull();
    expect(
      proposalView(home({ focus: { destinationId: null, courseId: null } })),
    ).toBeNull();
  });
});

describe("deadlinesView", () => {
  const deadline = {
    key: "k",
    label: "Learning Agreement",
    startsAt: null,
    endsAt: null,
    daysLeft: null,
    sourceUrl: "https://ori.example.test/plazos",
    sourceQuote: "El Learning Agreement se entrega antes del 17 de diciembre.",
  };

  it("keeps the date, the start or says there is none, with a safe source link", () => {
    const views = deadlinesView(
      home({
        deadlines: [
          {
            ...deadline,
            key: "a",
            endsAt: "2026-12-17",
            daysLeft: 9,
          },
          { ...deadline, key: "b", startsAt: "2027-01-10" },
          { ...deadline, key: "c", sourceUrl: "javascript:alert(1)" },
        ],
      }),
    );
    expect(views.map((v) => [v.key, v.when, v.href])).toEqual([
      [
        "a",
        { kind: "fecha", date: "2026-12-17", daysLeft: 9 },
        "https://ori.example.test/plazos",
      ],
      [
        "b",
        { kind: "desde", date: "2027-01-10" },
        "https://ori.example.test/plazos",
      ],
      ["c", { kind: "sin_fecha" }, null],
    ]);
    expect(views[0]?.quote).toBe(deadline.sourceQuote);
  });
});
