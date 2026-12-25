import { describe, expect, it } from "vitest";
import { directory, mobility, order } from "./fixtures.ts";
import { version } from "./version-card-fixtures.ts";
import type { CardVersion } from "./version-card-projection.ts";
import { VersionCards } from "./version-cards.ts";

function expectedCard(destinationId: string, questions: string[]) {
  return {
    versionNumber: 2,
    destinationId,
    academicYear: "year",
    period: "S1",
    subjects: [
      {
        code: "M1",
        title: "Matrices",
        creditsValue: "6",
        creditsSystem: "ECTS",
        sourceUrl: "https://example.org/courses/m1",
        quote: "Matrix products",
        questions,
      },
    ],
  };
}

function setup(versions: readonly CardVersion[]) {
  const { clock, resolve, now } = directory();
  const store = new VersionCards(
    [mobility("A"), mobility("B")],
    resolve,
    now,
    versions,
  );
  expect(store.change("dispatch", order("A", "c1"))).toBe("changed");
  expect(store.change("dispatch", order("B", "c1"))).toBe("changed");
  return { store, clock };
}

describe("version card binding", () => {
  it("keeps questions bound to the exact version when one case has equal version numbers", () => {
    const { store } = setup([
      version("A", "a2"),
      version("A", "a2-copy", {
        doubts: [{ id: "q1", subjectId: "s1", text: "¿Hay examen?" }],
      }),
    ]);

    const first = store.preview("owner", "A", "a2", ["q1"], 40);
    if (first === null) throw new Error("Missing first preview");
    expect(first.card).toEqual(
      expectedCard("destination-A", ["¿Incluye productos?"]),
    );
    const firstGrant = store.grant("owner", "A", first.previewId);
    if (firstGrant === null) throw new Error("Missing first grant");

    expect(store.preview("owner", "A", "a2-copy", ["q2"], 50)).toBeNull();
    const second = store.preview("owner", "A", "a2-copy", ["q1"], 50);
    if (second === null) throw new Error("Missing second preview");
    expect(second.card).toEqual(
      expectedCard("destination-A", ["¿Hay examen?"]),
    );
    expect(store.readCard("c1", "A", firstGrant)).toEqual(first.card);

    const secondGrant = store.grant("owner", "A", second.previewId);
    if (secondGrant === null) throw new Error("Missing second grant");
    expect(store.readCard("c1", "A", secondGrant)).toEqual(second.card);
    expect(store.readCard("c1", "A", firstGrant)).toBeNull();
  });

  it("keeps same-number versions separate across two mobilities of one owner and blocks cross-id use", () => {
    const { store } = setup([version("A", "a2"), version("B", "b2")]);

    expect(store.preview("owner", "A", "b2", ["q1"], 40)).toBeNull();
    expect(store.preview("owner", "B", "a2", ["q2"], 40)).toBeNull();

    const previewA = store.preview("owner", "A", "a2", ["q1"], 40);
    const previewB = store.preview("owner", "B", "b2", ["q2"], 50);
    if (!previewA || !previewB) throw new Error("Missing preview");

    expect(previewA).toMatchObject({
      coordinatorId: "c1",
      validUntil: 40,
      card: expectedCard("destination-A", ["¿Incluye productos?"]),
    });
    expect(previewB).toMatchObject({
      coordinatorId: "c1",
      validUntil: 50,
      card: expectedCard("destination-B", ["¿Hay prácticas?"]),
    });

    expect(store.grant("owner", "B", previewA.previewId)).toBeNull();
    expect(store.grant("owner", "A", previewB.previewId)).toBeNull();

    const grantA = store.grant("owner", "A", previewA.previewId);
    const grantB = store.grant("owner", "B", previewB.previewId);
    if (!grantA || !grantB) throw new Error("Missing grant");

    expect(store.readCard("c1", "A", previewA.previewId)).toBeNull();
    expect(store.withdraw("owner", "A", previewA.previewId)).toBe(false);

    expect(store.readCard("c1", "A", grantA)).toEqual(previewA.card);
    expect(store.readCard("c1", "B", grantB)).toEqual(previewB.card);
    expect(store.readCard("c1", "B", grantA)).toBeNull();
    expect(store.readCard("c1", "A", grantB)).toBeNull();

    expect(store.withdraw("owner", "B", grantA)).toBe(false);
    expect(store.withdraw("owner", "A", grantB)).toBe(false);
    expect(store.readCard("c1", "A", grantA)).toEqual(previewA.card);
    expect(store.readCard("c1", "B", grantB)).toEqual(previewB.card);
  });

  it("denies ambiguous versionIds across destinations and versions incoherent with the case", () => {
    const { store } = setup([
      version("A", "dup-dest"),
      version("B", "DUP-DEST"),
      version("A", "dup-same"),
      version("A", "dup-same", { versionNumber: 3 }),
      version("A", "bad-case", { caseCode: "B" }),
      version("A", "bad-owner", { ownerId: "other" }),
      version("A", "bad-inst", { institutionId: "other" }),
      version("A", "bad-centre", { centreId: "south" }),
      version("A", "bad-dest", { destinationId: "destination-B" }),
      version("A", "bad-year", { academicYear: "other-year" }),
      version("A", "bad-period", { period: "S2" }),
      version("A", "ok"),
    ]);

    expect(store.preview("owner", "A", "dup-dest", ["q1"], 40)).toBeNull();
    expect(store.preview("owner", "B", "dup-dest", ["q1"], 40)).toBeNull();
    for (const versionId of [
      "dup-same",
      "bad-case",
      "bad-owner",
      "bad-inst",
      "bad-centre",
      "bad-dest",
      "bad-year",
      "bad-period",
      "OK",
      " ok ",
    ]) {
      expect(store.preview("owner", "A", versionId, ["q1"], 40)).toBeNull();
    }

    const ok = store.preview("owner", "A", "ok", [], 40);
    expect(ok?.card).toEqual(expectedCard("destination-A", []));
  });

  it("ignores external mutation of constructor inputs, preview arguments and returned cards", () => {
    const { clock, resolve, now } = directory();
    const caseA = mobility("A");
    const cases = [caseA];
    const source = version("A", "a2");
    const versions = [source];
    const store = new VersionCards(cases, resolve, now, versions);
    expect(store.change("dispatch", order("A", "c1"))).toBe("changed");

    const sourceSubject = source.subjects[0];
    const sourceDoubt = source.doubts[0];
    if (!sourceSubject || !sourceDoubt) throw new Error("Missing fixture");
    caseA.destinationId = "tampered";
    cases.length = 0;
    source.destinationId = "tampered";
    sourceSubject.title = "Tampered";
    sourceSubject.quote = "Tampered";
    sourceDoubt.text = "Tampered";
    source.doubts.push({ id: "q3", subjectId: "s1", text: "Extra" });
    versions.length = 0;

    const selected = ["q1"];
    const preview = store.preview("owner", "A", "a2", selected, 40);
    if (!preview) throw new Error("Missing preview");
    selected.push("q2");
    selected[0] = "q2";

    const previewSubject = preview.card.subjects[0];
    if (!previewSubject) throw new Error("Missing preview subject");
    preview.validUntil = 999;
    preview.coordinatorId = "c2";
    preview.card.destinationId = "tampered";
    previewSubject.title = "Tampered";
    previewSubject.questions.push("Injected");
    preview.card.subjects.length = 0;

    const grantId = store.grant("owner", "A", preview.previewId);
    if (!grantId) throw new Error("Missing grant");

    const first = store.readCard("c1", "A", grantId);
    const expected = expectedCard("destination-A", ["¿Incluye productos?"]);
    expect(first).toEqual(expected);
    if (!first) throw new Error("Missing card");

    const firstSubject = first.subjects[0];
    if (!firstSubject) throw new Error("Missing card subject");
    first.destinationId = "mutated";
    firstSubject.title = "Mutated";
    firstSubject.questions.push("Extra");
    first.subjects.length = 0;

    expect(store.readCard("c1", "A", grantId)).toEqual(expected);

    clock.at = 40;
    expect(store.readCard("c1", "A", grantId)).toBeNull();
  });

  it("replaces pending previews and active grants without reviving old grants and clears pending previews on withdraw", () => {
    const { store } = setup([version("A", "a2"), version("B", "b2")]);

    const p1 = store.preview("owner", "A", "a2", ["q1"], 40);
    const p2 = store.preview("owner", "A", "a2", ["q2"], 50);
    if (!p1 || !p2) throw new Error("Missing preview");
    expect(store.grant("owner", "A", p1.previewId)).toBeNull();

    const g1 = store.grant("owner", "A", p2.previewId);
    if (!g1) throw new Error("Missing grant");
    expect(store.grant("owner", "A", p2.previewId)).toBeNull();

    const p3 = store.preview("owner", "A", "a2", ["q1"], 60);
    if (!p3) throw new Error("Missing preview");
    expect(store.readCard("c1", "A", g1)).toEqual(
      expectedCard("destination-A", ["¿Hay prácticas?"]),
    );

    const g2 = store.grant("owner", "A", p3.previewId);
    if (!g2) throw new Error("Missing grant");
    expect(g2).not.toBe(g1);
    expect(store.readCard("c1", "A", g1)).toBeNull();
    expect(store.withdraw("owner", "A", g1)).toBe(false);
    expect(store.readCard("c1", "A", g2)).toEqual(
      expectedCard("destination-A", ["¿Incluye productos?"]),
    );

    const pB1 = store.preview("owner", "B", "b2", ["q1"], 50);
    if (!pB1) throw new Error("Missing preview");
    const gB = store.grant("owner", "B", pB1.previewId);
    const pB2 = store.preview("owner", "B", "b2", ["q2"], 60);
    if (!gB || !pB2) throw new Error("Missing B state");

    const pPending = store.preview("owner", "A", "a2", ["q2"], 60);
    if (!pPending) throw new Error("Missing pending preview");

    expect(store.withdraw("owner", "A", g2)).toBe(true);
    expect(store.withdraw("owner", "A", g2)).toBe(false);
    expect(store.readCard("c1", "A", g2)).toBeNull();
    expect(store.readCard("c1", "A", g1)).toBeNull();
    expect(store.grant("owner", "A", pPending.previewId)).toBeNull();
    expect(store.grant("owner", "A", p3.previewId)).toBeNull();

    const p4 = store.preview("owner", "A", "a2", [], 60);
    if (!p4) throw new Error("Missing fresh preview");
    const g3 = store.grant("owner", "A", p4.previewId);
    if (!g3) throw new Error("Missing fresh grant");
    expect(store.readCard("c1", "A", g3)).toEqual(
      expectedCard("destination-A", []),
    );
    expect(store.readCard("c1", "A", g1)).toBeNull();
    expect(store.readCard("c1", "A", g2)).toBeNull();

    expect(store.readCard("c1", "B", gB)).toEqual(
      expectedCard("destination-B", ["¿Incluye productos?"]),
    );
    expect(store.grant("owner", "B", pB2.previewId)).not.toBeNull();
  });

  it("enforces future grant expiry within the active assignment segment", () => {
    const { store, clock } = setup([version("A", "a2")]);

    for (const invalidUntil of [
      9,
      10,
      71,
      80,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(
        store.preview("owner", "A", "a2", ["q1"], invalidUntil),
      ).toBeNull();
    }

    const pShort = store.preview("owner", "A", "a2", ["q1"], 25);
    if (!pShort) throw new Error("Missing short preview");
    const gShort = store.grant("owner", "A", pShort.previewId);
    if (!gShort) throw new Error("Missing short grant");

    clock.at = 24;
    expect(store.readCard("c1", "A", gShort)).not.toBeNull();
    clock.at = 25;
    expect(store.readCard("c1", "A", gShort)).toBeNull();

    const pExpired = store.preview("owner", "A", "a2", ["q1"], 30);
    if (!pExpired) throw new Error("Missing expiring preview");
    clock.at = 30;
    expect(store.grant("owner", "A", pExpired.previewId)).toBeNull();

    const pEdge = store.preview("owner", "A", "a2", ["q1"], 70);
    if (!pEdge) throw new Error("Missing segment-end preview");
    const gEdge = store.grant("owner", "A", pEdge.previewId);
    if (!gEdge) throw new Error("Missing segment-end grant");

    clock.at = 69;
    expect(store.readCard("c1", "A", gEdge)).not.toBeNull();
    clock.at = 70;
    expect(store.readCard("c1", "A", gEdge)).toBeNull();
  });
});
