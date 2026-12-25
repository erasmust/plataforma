import { assert, describe, expect, it } from "vitest";
import type { Actor } from "../packages/base/identity/src/authorization.ts";
import {
  decidePrevious,
  type Proposal,
  projectPdf,
  substitute,
} from "./fixtures/proposal-questions.ts";

function student(userId: string, revokedAt: Date | null = null): Actor {
  return {
    kind: "user",
    userId,
    mfaEnabled: false,
    memberships: [
      {
        role: "student",
        scopeType: "global",
        scopeId: null,
        validFrom: new Date(0),
        validUntil: null,
        revokedAt,
      },
    ],
  };
}

const owner = student("owner");
const sourceUrl = "https://example.test/guide/a";
const capturedAt = "2026-01-01";
const origin = { editionId: "o", code: "O", title: "Origen ficticio" };
const destination = { editionId: "a", code: "D", title: "Destino ficticio" };
const citation = { quote: "Taller de dibujo", sourceUrl, capturedAt };
const block = {
  id: "block-a",
  origin,
  destination: { ...destination, notes: "PRIVATE_SUBJECT" },
  justification: "Ambas incluyen dibujo.",
  citations: [{ ...citation, notes: "PRIVATE_SOURCE" }],
  notes: "PRIVATE_BLOCK",
};
const doubt = {
  blockId: block.id,
  editionId: "a",
  sourceUrl,
  resolved: false,
  id: "open",
  text: "¿Hace falta material?",
  notes: "PRIVATE_QUESTION",
};
const proposal = {
  resource: { kind: "user", ownerUserId: "owner", institutionId: "origin" },
  versionId: "v1",
  block,
  doubts: [
    doubt,
    { ...doubt, id: "other", text: "UNSELECTED" },
    { ...doubt, id: "closed", resolved: true, text: "RESOLVED" },
  ],
} satisfies Proposal;
const selection = {
  ownerUserId: "owner",
  versionId: "v1",
  ids: ["open", "closed", "foreign", "open"],
  revoked: false,
};
const replacement = {
  id: "block-b",
  origin,
  destination: {
    ...destination,
    editionId: "b",
    title: "Otro taller ficticio",
  },
  notes: null,
  justification: "Sin evaluar",
  citations: [],
};

describe("M7-03 · D43 · proyección ficticia del PDF", () => {
  it("rechaza reutilizar un identificador anterior con una selección obsoleta", () => {
    const second = substitute(owner, proposal, replacement, "v2");
    assert(second);
    const third = {
      ...replacement,
      destination: { ...destination, editionId: "c" },
    };
    expect(substitute(owner, second, third, "v1")).toBeNull();
    const fresh = substitute(owner, second, third, "v3");
    assert(fresh);
    expect(projectPdf(owner, fresh, selection)?.doubts).toEqual([]);
    expect(substitute(owner, fresh, block, "v2")).toBeNull();
  });

  it("incluye solo campos públicos y dudas abiertas elegidas una vez", () => {
    const pdf = projectPdf(owner, proposal, selection);
    expect(pdf).toStrictEqual({
      unofficialMark: "NO OFICIAL",
      notice: "Esto es una recomendación. Decide tu universidad.",
      origin,
      destination,
      justification: "Ambas incluyen dibujo.",
      citations: [citation],
      doubts: [{ text: doubt.text, editionId: "a", sourceUrl }],
    });
    expect(JSON.stringify(pdf)).not.toMatch(/PRIVATE_|RESOLVED|UNSELECTED/);
  });

  it.each([
    undefined,
    { ...selection, ids: ["foreign"] },
    { ...selection, ownerUserId: "another" },
    { ...selection, versionId: "expired" },
    { ...selection, revoked: true },
  ])("omite dudas sin selección vigente y propia (%#)", (choice) => {
    const pdf = projectPdf(owner, proposal, choice);
    expect(pdf?.doubts).toStrictEqual([]);
    expect(JSON.stringify(pdf)).not.toContain(doubt.text);
  });

  it.each<Actor>([
    { kind: "visitor" },
    student("another"),
    student("owner", new Date(1)),
  ])("deniega lectura y cambios sin acceso vigente (%#)", (actor) => {
    expect(projectPdf(actor, proposal, selection)).toBeNull();
    expect(substitute(actor, proposal, replacement, "v2")).toBeNull();
    expect(
      decidePrevious(
        actor,
        { ...proposal, block: replacement },
        "open",
        "remove",
      ),
    ).toBeNull();
  });

  it("conserva la referencia antigua aunque coincida el código y exige nueva selección", () => {
    const before = structuredClone(proposal);
    const draft = substitute(owner, proposal, replacement, "v2");
    assert(draft);
    expect(draft.doubts).toStrictEqual(before.doubts);
    expect(projectPdf(owner, draft, selection)?.doubts).toEqual([]);
    const kept = decidePrevious(owner, draft, "open", "keep");
    assert(kept);
    const renewed = { ...selection, versionId: "v2" };
    const pdf = projectPdf(owner, kept, renewed);
    expect(pdf?.destination.editionId).toBe("b");
    expect(pdf?.doubts).toStrictEqual([
      { text: doubt.text, editionId: "a", sourceUrl },
    ]);
    const removed = decidePrevious(owner, draft, "open", "remove");
    assert(removed);
    expect(removed.doubts.map(({ id }) => id)).toEqual(["other", "closed"]);
    expect(projectPdf(owner, removed, renewed)?.doubts).toEqual([]);
    expect(decidePrevious(owner, draft, "foreign", "remove")).toBeNull();
    expect(substitute(owner, proposal, replacement, "v1")).toBeNull();
    expect(proposal).toStrictEqual(before);
  });
});
