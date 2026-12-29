import { describe, expect, it } from "vitest";
import { latestDraftId, type ProposalFrameInput, proposalFrame } from "./frame";

let made = 0;
/** Each one is another course: the same one would count once. */
const item = (credits: string, system = "ECTS") => ({
  editionId: null,
  courseId: null,
  code: `X${made++}`,
  title: "X",
  creditsValue: credits,
  creditsSystem: system,
  period: "S1" as const,
  academicYear: null,
  sourceUrl: null,
  sourceDate: null,
  extractionId: null,
});

const block = (origin: string[], destination: string[], system = "ECTS") => ({
  originItems: origin.map((c) => item(c, system)),
  destinationItems: destination.map((c) => item(c, system)),
});

const draft = (
  id: string,
  destination: string,
  over: Partial<ProposalFrameInput["draft"]> = {},
): ProposalFrameInput["draft"] => ({
  id,
  title: `Propuesta para ${destination}`,
  academicYear: "2026-27",
  destinationInstitutionId: destination,
  updatedAt: new Date("2026-12-09T10:00:00Z"),
  blocks: [block(["6"], ["6"]), block(["6"], ["4", "2.5"])],
  ...over,
});

const version = (
  n: number,
  destination: string,
  at: string,
  draftId: string | null = `d-${destination}`,
) => ({
  id: `v${n}-${destination}`,
  snapshot: {
    destinationInstitution: { name: "Nombre histórico", code: "PR" },
    blocks: [{ id: "b1", status: "recomendada" as const }],
  },
  draftId,
  destinationInstitutionId: destination,
  versionNumber: n,
  createdAt: new Date(at),
});

function input(over: Partial<ProposalFrameInput> = {}): ProposalFrameInput {
  const bo = draft("d-bo", "bo");
  return {
    draft: bo,
    today: [{ id: "b1", status: "recomendada" }],
    drafts: [bo, draft("d-br", "br")],
    versions: [
      version(2, "bo", "2026-12-08T10:00:00Z"),
      version(1, "bo", "2026-12-01T10:00:00Z"),
      version(1, "br", "2026-12-02T10:00:00Z"),
    ],
    institutions: [
      { id: "bo", name: "Bolonia" },
      { id: "br", name: "Brno" },
    ],
    ...over,
  };
}

describe("proposalFrame (M6-11, block 1)", () => {
  it("shows the route, one tab per destination and the exact balance", () => {
    const f = proposalFrame(input());
    expect(f.academicYear).toBe("2026/27");
    expect(f.title).toBe("Propuesta para bo");
    expect(f.destination).toBe("Bolonia");
    expect(f.tabs).toEqual([
      {
        draftId: "d-bo",
        destination: "Bolonia",
        href: "/estudiante/propuestas/d-bo",
        current: true,
        versionCount: 2,
        latestVersionNumber: 2,
      },
      {
        draftId: "d-br",
        destination: "Brno",
        href: "/estudiante/propuestas/d-br",
        current: false,
        versionCount: 1,
        latestVersionNumber: 1,
      },
    ]);
    expect(f.balance).toEqual({
      kind: "totales",
      origin: { value: "12", system: "ECTS" },
      destination: { value: "12.5", system: "ECTS" },
    });
  });

  it("can save a version when only what its blocks can say has changed", () => {
    const saved = draft("d-bo", "bo", {
      updatedAt: new Date("2026-12-07T10:00:00Z"),
    });
    const state = (status: "recomendada" | "sin_evaluar") =>
      proposalFrame(input({ draft: saved, today: [{ id: "b1", status }] }))
        .state;
    expect(state("recomendada")).toEqual({ kind: "guardado", version: 2 });
    expect(state("sin_evaluar")).toEqual({
      kind: "sin_guardar",
      base: 2,
      onlyStatuses: true,
    });
  });

  it("says whether the draft changed since its last version", () => {
    expect(proposalFrame(input()).state).toEqual({
      kind: "sin_guardar",
      base: 2,
    });
    expect(proposalFrame(input()).lastVersion).toEqual({
      id: "v2-bo",
      filename: "propuesta-nombre-historico-pr-bo-no-oficial-v2.pdf",
      number: 2,
    });
    const saved = draft("d-bo", "bo", {
      updatedAt: new Date("2026-12-07T10:00:00Z"),
    });
    expect(proposalFrame(input({ draft: saved })).state).toEqual({
      kind: "guardado",
      version: 2,
    });
    expect(proposalFrame(input({ versions: [] }))).toMatchObject({
      state: { kind: "sin_versiones" },
      lastVersion: null,
    });
  });

  it("never adds credits of different systems", () => {
    const mixed = draft("d-bo", "bo", {
      blocks: [block(["6"], ["6"]), block(["6"], ["5"], "CFU")],
    });
    expect(proposalFrame(input({ draft: mixed })).balance).toEqual({
      kind: "totales",
      origin: null,
      destination: null,
    });
    // A side that can be added up says so, as the brief and the PDF do.
    const oneSide = draft("d-bo", "bo", {
      blocks: [
        block(["6"], ["6"]),
        { ...block(["6"], []), destinationItems: [item("5", "CFU")] },
      ],
    });
    expect(proposalFrame(input({ draft: oneSide })).balance).toEqual({
      kind: "totales",
      origin: { value: "12", system: "ECTS" },
      destination: null,
    });
    const empty = draft("d-bo", "bo", { blocks: [] });
    expect(proposalFrame(input({ draft: empty })).balance).toEqual({
      kind: "vacio",
    });
  });

  it("keeps one tab per destination, the draft edited last", () => {
    const older = draft("d-bo-old", "bo", {
      updatedAt: new Date("2026-11-01T10:00:00Z"),
    });
    const f = proposalFrame(
      input({ drafts: [older, draft("d-bo", "bo"), draft("d-br", "br")] }),
    );
    expect(f.tabs.map((t) => t.draftId)).toEqual(["d-bo", "d-br"]);
    // The draft in view always has its tab, even if it is not the latest.
    expect(
      proposalFrame(
        input({ draft: older, drafts: [older, draft("d-bo", "bo")] }),
      ).tabs.map((t) => [t.draftId, t.current]),
    ).toEqual([["d-bo-old", true]]);
  });

  it("counts the versions of the drafts the student deleted", () => {
    expect(proposalFrame(input()).deletedVersions).toBe(0);
    const f = proposalFrame(
      input({
        drafts: [draft("d-bo", "bo")],
        versions: [
          version(1, "bo", "2026-12-01T10:00:00Z"),
          version(1, "pz", "2026-11-01T10:00:00Z"),
          version(2, "pz", "2026-11-02T10:00:00Z"),
        ],
      }),
    );
    expect(f.deletedVersions).toBe(2);
  });

  it("shows the new draft's own version after recreating a draft for the same destination", () => {
    const recreated = draft("d-bo-new", "bo");
    const deletedVersion = version(3, "bo", "2026-12-08T10:00:00Z");
    const beforeSaving = proposalFrame(
      input({
        draft: recreated,
        drafts: [recreated],
        versions: [deletedVersion],
      }),
    );
    expect(beforeSaving.tabs.map((tab) => tab.latestVersionNumber)).toEqual([
      0,
    ]);
    expect(beforeSaving).toMatchObject({
      deletedVersions: 1,
      lastVersion: null,
      state: { kind: "sin_versiones" },
    });

    const firstVersion = version(4, "bo", "2026-12-10T10:00:00Z", recreated.id);
    const afterSaving = proposalFrame(
      input({
        draft: recreated,
        drafts: [recreated],
        versions: [firstVersion, deletedVersion],
      }),
    );
    expect(afterSaving.tabs.map((tab) => tab.latestVersionNumber)).toEqual([4]);
    expect(afterSaving).toMatchObject({
      deletedVersions: 1,
      lastVersion: { id: firstVersion.id, number: 4 },
      state: { kind: "guardado", version: 4 },
    });
  });

  it("separates the palette count from the version number on another tab", () => {
    const f = proposalFrame(
      input({
        versions: [
          version(4, "br", "2026-12-10T10:00:00Z"),
          version(3, "br", "2026-12-08T10:00:00Z", "deleted-br"),
        ],
      }),
    );
    expect(f.tabs.find((tab) => !tab.current)).toMatchObject({
      draftId: "d-br",
      versionCount: 1,
      latestVersionNumber: 4,
    });
    expect(f.deletedVersions).toBe(1);
  });

  it("keeps historical and mismatched versions outside the active draft", () => {
    const f = proposalFrame(
      input({
        versions: [
          version(1, "bo", "2026-12-06T10:00:00Z", null),
          version(2, "bo", "2026-12-07T10:00:00Z", "d-br"),
        ],
      }),
    );
    expect(f.tabs.map((tab) => tab.latestVersionNumber)).toEqual([0, 0]);
    expect(f).toMatchObject({
      deletedVersions: 2,
      lastVersion: null,
      state: { kind: "sin_versiones" },
    });
  });

  it("uses the highest own version number regardless of input order or creation date", () => {
    const earlierNumber = version(4, "bo", "2026-12-10T10:00:00Z");
    const latestNumber = version(5, "bo", "2026-12-08T10:00:00Z");
    const deletedVersion = version(3, "bo", "2026-12-11T10:00:00Z", "d-bo-old");
    const f = proposalFrame(
      input({ versions: [latestNumber, deletedVersion, earlierNumber] }),
    );
    expect(f.tabs.map((tab) => tab.latestVersionNumber)).toEqual([5, 0]);
    expect(f).toMatchObject({
      deletedVersions: 1,
      lastVersion: { id: latestNumber.id, number: 5 },
      state: { kind: "sin_guardar", base: 5 },
    });
  });

  it("opens the draft edited last", () => {
    expect(
      latestDraftId([
        { id: "a", updatedAt: new Date("2026-12-01") },
        { id: "b", updatedAt: new Date("2026-12-05") },
      ]),
    ).toBe("b");
    expect(latestDraftId([])).toBeNull();
  });
});
