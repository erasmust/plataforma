import {
  containsForbiddenAcademicStatusTerm,
  PROPOSAL_RECOMMENDATION_NOTICE,
  type ProposalVersionRecord,
} from "@ea/mobility";
import { describe, expect, it } from "vitest";
import messages from "../../../../messages/es.json";
import { documentIndex, filterDocuments } from "./documents";

function version(
  id: string,
  destination: string,
  number: number,
  savedAt: string,
  code = destination,
  name = "Universidad del Norte",
) {
  const entry = (title: string) => ({
    title,
    code: "CS-401",
    sourceUrl: "omitted",
    creditsValue: "4.35",
    creditsSystem: "ECTS",
  });
  return {
    id,
    destinationInstitutionId: destination,
    versionNumber: number,
    userId: "omitted",
    snapshot: {
      savedAt,
      title: "Un título privado",
      academicYear: null,
      period: "desconocido",
      destinationInstitution: { name, code },
      blocks: [
        {
          id: "b1",
          originItems: [entry("Álgebra"), entry("Cálculo")],
          destinationItems: [entry("Łódź")],
          notes: "omitted",
        },
      ],
      doubts: [
        { id: "q1", text: "¿Hay laboratorio?", resolved: false },
        { text: "omitted", resolved: true },
      ],
      analyses: [{ id: "omitted" }],
      fragments: [{ text: "omitted" }],
    },
  } as unknown as ProposalVersionRecord;
}
const old = version("old", "east", 12, "2026-03-19T23:59:00Z");
const recent = version("new", "west", 1, "2026-03-20T01:00:00Z");
const index = documentIndex([old, recent]);

describe("M6-15 · immutable proposal index", () => {
  it("says when a version is not what the student has today", () => {
    const of = (id: string, number: number, draftId: string | null) => ({
      ...version(id, "east", number, "2026-03-19T10:00:00Z"),
      draftId,
      createdAt: new Date("2026-03-19T10:00:00Z"),
    });
    const drafts = (hour: number) => [
      { id: "d", updatedAt: new Date(Date.UTC(2026, 2, 19, hour)) },
    ];
    const behind = (hour: number) =>
      Object.fromEntries(
        documentIndex(
          [
            of("v1", 1, "d"),
            of("v2", 2, "d"),
            { ...of("lost", 1, null), destinationInstitutionId: "west" },
          ],
          drafts(hour),
        ).documents.map((d) => [d.id, d.behind]),
      );
    expect(behind(9)).toEqual({
      v1: { kind: "newer", number: 2 },
      v2: null,
      lost: null,
    });
    expect(behind(11).v2).toEqual({ kind: "changed" });

    // Deleted and made again: the version of the first draft is behind too.
    expect(
      documentIndex([of("v1", 1, null), of("v0", 2, "gone"), of("v3", 3, "d")])
        .documents.map((d) => [d.id, d.behind])
        .sort(),
    ).toEqual([
      ["v0", { kind: "newer", number: 3 }],
      ["v1", { kind: "newer", number: 3 }],
      ["v3", null],
    ]);
  });

  it("sorts by the saved instant across destinations, with a deterministic tie break", () => {
    const a = version("a", "north", 1, recent.snapshot.savedAt);
    expect(documentIndex([recent, old, a]).documents.map((d) => d.id)).toEqual([
      "a",
      "new",
      "old",
    ]);
    expect(documentIndex([a, old, recent])).toEqual(
      documentIndex([recent, a, old]),
    );
  });
  it("retains every course and the questions open at save time, without private working data", () => {
    expect(index.documents[0]).toMatchObject({
      label: "Universidad del Norte · west",
      year: null,
      period: "desconocido",
      questions: [{ id: "q1", text: "¿Hay laboratorio?" }],
      blocks: [
        {
          origin: [
            { title: "Álgebra", credits: "4.35", system: "ECTS" },
            { title: "Cálculo" },
          ],
          destination: [{ title: "Łódź" }],
        },
      ],
    });
    expect(JSON.stringify(index)).not.toContain("omitted");
  });
  it("keeps the selection if visible and searches both sides, codes and titles", () => {
    for (const q of ["Calculo  ALGEBRA", "LODZ CS-401", "titulo"])
      expect(filterDocuments(index, q, "", "old").selected?.id).toBe("old");
    expect(filterDocuments(index, "", "west", "old").selected?.id).toBe("new");
    expect(filterDocuments(index, "", "foreign", "old").items).toEqual([]);
    expect(filterDocuments(index, "laboratorio", "").items).toEqual([]);
    expect(filterDocuments(documentIndex([]), "", "")).toEqual({
      selected: undefined,
      items: [],
    });
  });
  it("opens the proposal of a version only while its draft exists", () => {
    const own = { ...old, draftId: "draft" };
    const href = (...drafts: string[]) =>
      documentIndex(
        [own],
        drafts.map((id) => ({ id, updatedAt: new Date(0) })),
      ).documents[0]?.proposalHref;
    expect(href("draft")).toBe("/estudiante/propuestas/draft");
    expect(href("another")).toBeNull();
    expect(href()).toBeNull();
  });
  it("keeps historical labels and filenames when an institution changes name", () => {
    const before = documentIndex([old]).documents[0]?.filename;
    const v = version(
      "renamed",
      "east",
      13,
      recent.snapshot.savedAt,
      "east",
      "Universidad del Sur",
    );
    const view = documentIndex([old, v]);
    expect(view.destinations).toEqual([
      { id: "east", label: "Universidad del Sur" },
    ]);
    expect(filterDocuments(view, "norte", "east").selected?.id).toBe("old");
    expect(view.documents.find((d) => d.id === "old")?.filename).toBe(before);
    expect(view.documents.find((d) => d.id === "old")?.filename).toBe(
      "propuesta-universidad-del-norte-east-east-no-oficial-v12.pdf",
    );
    expect(view.documents.find((d) => d.id === "renamed")?.filename).toBe(
      "propuesta-universidad-del-sur-east-east-no-oficial-v13.pdf",
    );
  });
  it("keeps local filenames stable when another destination collides on the normalized slug (#363)", () => {
    const northId = "11111111-1111-4111-8111-111111111111";
    const collidingId = "22222222-2222-4222-8222-222222222222";
    const north = version(
      "v-north",
      northId,
      1,
      "2026-03-19T10:00:00Z",
      "SUR",
      "Universidad de Prueba Norte",
    );
    const colliding = version(
      "v-colliding",
      collidingId,
      1,
      "2026-03-20T10:00:00Z",
      "NORTE-SUR",
      "Universidad de Prueba",
    );
    const alone = documentIndex([north]).documents[0];
    const together = documentIndex([north, colliding]);
    const reversed = documentIndex([colliding, north]);
    const northAfter = together.documents.find((d) => d.id === north.id);
    const collidingAfter = together.documents.find(
      (d) => d.id === colliding.id,
    );
    const northReversed = reversed.documents.find((d) => d.id === north.id);

    expect(northAfter?.filename).toBe(alone?.filename);
    expect(northReversed?.filename).toBe(alone?.filename);
    expect(alone?.filename).toBe(
      `propuesta-universidad-de-prueba-norte-sur-${northId}-no-oficial-v1.pdf`,
    );
    expect(collidingAfter?.filename).toBe(
      `propuesta-universidad-de-prueba-norte-sur-${collidingId}-no-oficial-v1.pdf`,
    );
    expect(collidingAfter?.filename).not.toBe(northAfter?.filename);
    expect(together.destinations).toEqual([
      { id: collidingId, label: "Universidad de Prueba" },
      { id: northId, label: "Universidad de Prueba Norte" },
    ]);
    for (const file of [northAfter?.filename, collidingAfter?.filename]) {
      expect(file).not.toContain("privado");
      expect(file).not.toContain("omitted");
      expect(file).not.toContain("laboratorio");
    }
  });
  it("distinguishes homonyms and two v1 versions stably even when codes normalize to the same slug", () => {
    const a = version("a", "north", 1, old.snapshot.savedAt, "A/B");
    const b = version("b", "south", 1, recent.snapshot.savedAt, "A B");
    const aloneA = documentIndex([a]).documents[0]?.filename;
    const aloneB = documentIndex([b]).documents[0]?.filename;
    const view = documentIndex([a, b]);
    const reversed = documentIndex([b, a]);
    expect(view.documents.find((d) => d.id === "a")?.filename).toBe(aloneA);
    expect(view.documents.find((d) => d.id === "b")?.filename).toBe(aloneB);
    expect(reversed.documents.find((d) => d.id === "a")?.filename).toBe(aloneA);
    expect(view.destinations).toEqual([
      { id: "south", label: "Universidad del Norte · A B" },
      { id: "north", label: "Universidad del Norte · A/B" },
    ]);
    const files = view.documents.map((d) => d.filename);
    expect(new Set(files).size).toBe(2);
    for (const name of files) {
      expect(name).toMatch(
        /^propuesta-universidad-del-norte-a-b-(north|south)-no-oficial-v1\.pdf$/,
      );
      expect(name).not.toContain("privado");
    }
  });
  it("keeps filenames readable, bounded and free of double hyphens or empty stems", () => {
    const longId = "33333333-3333-4333-8333-333333333333";
    const boundaryName = `${"a".repeat(54)} bbbbbbbbbbbbbbbbb`;
    const boundaryCode = `${"c".repeat(39)} ddddddddddddddddd`;
    const longDoc = documentIndex([
      version(
        "long",
        longId,
        1,
        recent.snapshot.savedAt,
        boundaryCode,
        boundaryName,
      ),
    ]).documents[0];
    expect(longDoc?.filename).toMatch(
      /^propuesta-[a-z0-9-]+-no-oficial-v1\.pdf$/,
    );
    expect(longDoc?.filename).not.toContain("--");
    expect(longDoc?.filename).toContain(longId);
    expect((longDoc?.filename ?? "").length).toBeLessThanOrEqual(200);
    expect(longDoc?.filename).not.toContain("privado");
    expect(longDoc?.filename).not.toContain("omitted");

    const emptyStemId = "44444444-4444-4444-8444-444444444444";
    const emptyStemDoc = documentIndex([
      version("empty", emptyStemId, 2, recent.snapshot.savedAt, "///", "---"),
    ]).documents[0];
    expect(emptyStemDoc?.filename).toBe(
      `propuesta-${emptyStemId}-no-oficial-v2.pdf`,
    );
  });
  it("keeps the recommendation notice and honest labels", () => {
    expect(messages.StudentDocuments.notice).toBe(
      PROPOSAL_RECOMMENDATION_NOTICE,
    );
    expect(
      Object.values(messages.StudentDocuments).filter(
        containsForbiddenAcademicStatusTerm,
      ),
    ).toEqual([]);
  });
});
