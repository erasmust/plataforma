import type { RehearsalActor } from "@ea/identity";
import { describe, expect, it } from "vitest";
import { directory, mobility, order, person } from "./fixtures.ts";
import { version } from "./version-card-fixtures.ts";
import { VersionCards } from "./version-cards.ts";

function setup() {
  const { actors, clock, resolve, now } = directory();
  const store = new VersionCards(
    [mobility("A"), mobility("B", { ownerId: "other" }), mobility("C")],
    resolve,
    now,
    [
      version("A", "a2"),
      version("B", "b2", { ownerId: "other" }),
      version("C", "c2"),
    ],
  );
  expect(store.change("dispatch", order("A", "c1"))).toBe("changed");
  expect(store.change("dispatch", order("B", "c2"))).toBe("changed");
  expect(store.change("dispatch", order("C", "c2"))).toBe("changed");
  return { store, actors, clock };
}

function share(
  store: VersionCards,
  actorId = "owner",
  code = "A",
  versionId = "a2",
  validUntil = 50,
) {
  const preview = store.preview(actorId, code, versionId, ["q1"], validUntil);
  if (!preview) throw new Error("Expected preview");
  const grantId = store.grant(actorId, code, preview.previewId);
  if (!grantId) throw new Error("Expected grant");
  return { preview, grantId };
}

const NON_OWNERS = [
  "visitor",
  "other",
  "c1",
  "c2",
  "dispatch",
  "staff",
  "admin",
  "outside",
] as const;

const NON_ASSIGNED = [
  "visitor",
  "owner",
  "other",
  "c2",
  "dispatch",
  "staff",
  "admin",
  "outside",
] as const;

const INVALID_COORDINATOR_STATES: ReadonlyArray<
  readonly [string, RehearsalActor | null]
> = [
  [
    "missing second factor",
    person("c1", "coordinator", { secondFactorVerified: false }),
  ],
  ["revoked membership", person("c1", "coordinator", { revoked: true })],
  ["expired membership", person("c1", "coordinator", { validUntil: 10 })],
  [
    "replaced membership",
    person("c1", "coordinator", { membershipId: "c1-2" }),
  ],
  ["removed actor", null],
  [
    "changed role to student",
    person("c1", "student", { secondFactorVerified: true }),
  ],
  ["changed role to dispatcher", person("c1", "dispatcher")],
  ["changed role to team", person("c1", "team")],
  ["changed role to admin", person("c1", "admin")],
  ["changed centre", person("c1", "coordinator", { centreId: "south" })],
  [
    "changed institution",
    person("c1", "coordinator", { institutionId: "elsewhere" }),
  ],
];

describe("version card access", () => {
  it("supports owner preview, grant, coordinator read and withdrawal with single active state", () => {
    const { store } = setup();
    const first = store.preview("owner", "A", "a2", ["q1"], 40);
    const second = store.preview("owner", "A", "a2", ["q1"], 50);
    expect(first?.coordinatorId).toBe("c1");
    expect(second?.coordinatorId).toBe("c1");
    if (!first || !second) throw new Error("Expected previews");

    expect(store.grant("owner", "A", first.previewId)).toBeNull();
    const grant1 = store.grant("owner", "A", second.previewId);
    expect(grant1).toEqual(expect.any(String));
    if (!grant1) throw new Error("Expected first grant");
    expect(store.grant("owner", "A", second.previewId)).toBeNull();
    expect(store.readCard("c1", "A", "missing-grant")).toBeNull();
    expect(store.readCard("c1", "A", grant1)?.versionNumber).toBe(2);

    const { grantId: grant2 } = share(store, "owner", "A", "a2", 60);
    expect(store.readCard("c1", "A", grant1)).toBeNull();
    expect(store.readCard("c1", "A", grant2)?.versionNumber).toBe(2);

    const pending = store.preview("owner", "A", "a2", ["q1"], 65);
    if (!pending) throw new Error("Expected pending preview");
    expect(store.withdraw("owner", "A", "missing-grant")).toBe(false);
    expect(store.withdraw("owner", "A", grant2)).toBe(true);
    expect(store.withdraw("owner", "A", grant2)).toBe(false);
    expect(store.readCard("c1", "A", grant2)).toBeNull();
    expect(store.grant("owner", "A", pending.previewId)).toBeNull();
  });

  it.each(NON_OWNERS)(
    "denies owner operations to %s without disturbing active state",
    (id) => {
      const { store } = setup();
      const { grantId } = share(store);
      const pending = store.preview("owner", "A", "a2", ["q1"], 60);
      if (!pending) throw new Error("Expected pending preview");

      expect(store.preview(id, "A", "a2", ["q1"], 50)).toBeNull();
      expect(store.grant(id, "A", pending.previewId)).toBeNull();
      expect(store.withdraw(id, "A", grantId)).toBe(false);
      expect(store.readCard("c1", "A", grantId)).not.toBeNull();
      expect(store.grant("owner", "A", pending.previewId)).not.toBeNull();
    },
  );

  it.each(NON_ASSIGNED)("denies direct card reads to %s", (id) => {
    const { store } = setup();
    const { grantId } = share(store);
    expect(store.readCard(id, "A", grantId)).toBeNull();
    expect(store.readCard("c1", "A", grantId)).not.toBeNull();
  });

  it("blocks direct reads when the assigned coordinator lacks second factor from the start", () => {
    const { store, actors } = setup();
    actors.set(
      "c1",
      person("c1", "coordinator", { secondFactorVerified: false }),
    );
    const { grantId } = share(store);
    expect(store.readCard("c1", "A", grantId)).toBeNull();
  });

  it.each(INVALID_COORDINATOR_STATES)(
    "revalidates coordinator eligibility on every read: %s",
    (_label, nextActor) => {
      const { store, actors } = setup();
      const { grantId } = share(store);
      expect(store.readCard("c1", "A", grantId)).not.toBeNull();
      if (nextActor) actors.set("c1", nextActor);
      else actors.delete("c1");
      expect(store.readCard("c1", "A", grantId)).toBeNull();
    },
  );

  it("enforces future within-segment validity and cuts access on grant and assignment expiry", () => {
    const { clock, resolve, now } = directory();
    const store = new VersionCards([mobility("A")], resolve, now, [
      version("A", "a2"),
    ]);
    expect(store.change("dispatch", order("A", "c1", 0, 10, 30))).toBe(
      "changed",
    );

    for (const invalidUntil of [
      9,
      10,
      31,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ])
      expect(
        store.preview("owner", "A", "a2", ["q1"], invalidUntil),
      ).toBeNull();

    const { grantId: shortGrant } = share(store, "owner", "A", "a2", 20);
    clock.at = 19;
    expect(store.readCard("c1", "A", shortGrant)).not.toBeNull();
    clock.at = 20;
    expect(store.readCard("c1", "A", shortGrant)).toBeNull();

    const { grantId: segmentGrant } = share(store, "owner", "A", "a2", 30);
    const pending = store.preview("owner", "A", "a2", ["q1"], 30);
    if (!pending) throw new Error("Expected pending preview");
    clock.at = 29;
    expect(store.readCard("c1", "A", segmentGrant)).not.toBeNull();
    clock.at = 30;
    expect(store.readCard("c1", "A", segmentGrant)).toBeNull();
    expect(store.grant("owner", "A", pending.previewId)).toBeNull();
    expect(store.preview("owner", "A", "a2", ["q1"], 40)).toBeNull();
  });

  it("cuts an open session on handover and never revives grants when the same coordinator returns", () => {
    const { store, clock } = setup();
    const { grantId: initialGrant } = share(store, "owner", "A", "a2", 60);
    const stalePreview = store.preview("owner", "A", "a2", ["q1"], 60);
    if (!stalePreview) throw new Error("Expected pending preview");
    expect(store.readCard("c1", "A", initialGrant)).not.toBeNull();

    expect(store.change("dispatch", order("A", "c2", 1, 15, 25))).toBe(
      "changed",
    );
    clock.at = 14;
    expect(store.readCard("c1", "A", initialGrant)).not.toBeNull();
    expect(store.readCard("c2", "A", initialGrant)).toBeNull();

    clock.at = 15;
    expect(store.readCard("c1", "A", initialGrant)).toBeNull();
    expect(store.readCard("c2", "A", initialGrant)).toBeNull();
    expect(store.grant("owner", "A", stalePreview.previewId)).toBeNull();

    clock.at = 25;
    expect(store.change("dispatch", order("A", "c1", 2, 25, 70))).toBe(
      "changed",
    );
    expect(store.readCard("c1", "A", initialGrant)).toBeNull();

    const { grantId: freshGrant } = share(store, "owner", "A", "a2", 60);
    expect(store.readCard("c1", "A", freshGrant)).not.toBeNull();
    expect(store.readCard("c1", "A", initialGrant)).toBeNull();

    expect(
      store.change("dispatch", {
        code: "A",
        expectedRevision: 3,
        replacement: null,
      }),
    ).toBe("changed");
    expect(store.readCard("c1", "A", freshGrant)).toBeNull();
    clock.at = 30;
    expect(store.change("dispatch", order("A", "c1", 4, 30, 70))).toBe(
      "changed",
    );
    expect(store.readCard("c1", "A", freshGrant)).toBeNull();
  });

  it("denies all access for unrelated and absent cases without leaking tokens across mobilities", () => {
    const { store } = setup();
    const { grantId: grantA } = share(store, "owner", "A", "a2");
    const { grantId: grantB } = share(store, "other", "B", "b2");
    const { grantId: grantC } = share(store, "owner", "C", "c2");
    const pendingA = store.preview("owner", "A", "a2", ["q1"], 60);
    const pendingB = store.preview("other", "B", "b2", ["q1"], 60);
    if (!pendingA || !pendingB) throw new Error("Expected pending previews");

    expect(store.readCard("c1", "B", grantB)).toBeNull();
    expect(store.readCard("c1", "B", grantA)).toBeNull();
    expect(store.readCard("c1", "C", grantC)).toBeNull();
    expect(store.readCard("c1", "A", grantB)).toBeNull();
    expect(store.readCard("c1", "A", grantC)).toBeNull();
    expect(store.readCard("c1", "missing", grantA)).toBeNull();
    expect(store.readCard("c1", "B", grantB)).toBe(
      store.readCard("c1", "missing", grantA),
    );
    expect(store.readCard("c2", "A", grantA)).toBeNull();

    for (const code of ["B", "missing"]) {
      expect(store.preview("owner", code, "b2", ["q1"], 50)).toBeNull();
      expect(store.grant("owner", code, pendingB.previewId)).toBeNull();
      expect(store.grant("owner", code, pendingA.previewId)).toBeNull();
      expect(store.withdraw("owner", code, grantB)).toBe(false);
      expect(store.withdraw("owner", code, grantA)).toBe(false);
    }
    expect(store.grant("owner", "A", pendingB.previewId)).toBeNull();
    expect(store.grant("owner", "C", pendingA.previewId)).toBeNull();
    expect(store.withdraw("owner", "A", grantB)).toBe(false);
    expect(store.withdraw("owner", "A", grantC)).toBe(false);
    expect(store.withdraw("owner", "C", grantA)).toBe(false);

    expect(store.readCard("c1", "A", grantA)).not.toBeNull();
    expect(store.readCard("c2", "B", grantB)).not.toBeNull();
    expect(store.readCard("c2", "C", grantC)).not.toBeNull();
  });
});
