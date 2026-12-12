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
) {
  const entry = (title: string) => ({
    title,
    code: "CS-401",
    sourceUrl: "omitted",
    creditsValue: "4.35",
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
      destinationInstitution: { name: "Universidad del Norte", code },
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
          origin: [{ title: "Álgebra" }, { title: "Cálculo" }],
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
  it("keeps historical labels when an institution changes name", () => {
    const v = version("renamed", "east", 13, recent.snapshot.savedAt);
    v.snapshot.destinationInstitution.name = "Universidad del Sur";
    const view = documentIndex([old, v]);
    expect(view.destinations).toEqual([
      { id: "east", label: "Universidad del Sur" },
    ]);
    expect(filterDocuments(view, "norte", "east").selected?.id).toBe("old");
  });
  it("distinguishes homonyms and numbers even when their codes normalize to the same filename", () => {
    const a = version("a", "north", 1, old.snapshot.savedAt, "A/B");
    const b = version("b", "south", 1, recent.snapshot.savedAt, "A B");
    const files = documentIndex([a, b]).documents.map((d) => d.filename);
    expect(new Set(files).size).toBe(2);
    for (const name of files) {
      expect(name).toMatch(
        /^propuesta-universidad-del-norte-a-b-(north|south)-no-oficial-v1\.pdf$/,
      );
      expect(name).not.toContain("privado");
    }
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
