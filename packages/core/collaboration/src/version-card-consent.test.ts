import { authorize, GLOBAL_RESOURCE } from "@ea/identity";
import { describe, expect, it } from "vitest";
import { directory, mobility, order, person } from "./fixtures.ts";
import { version } from "./version-card-fixtures.ts";
import { VersionCards } from "./version-cards.ts";

function setup() {
  const { actors, resolve, now, clock } = directory();
  const cards = new VersionCards([mobility("A")], resolve, now, [version()]);
  expect(cards.change("dispatch", order())).toBe("changed");
  const preview = (until = 50) =>
    cards.preview("owner", "A", "a2", ["q1"], until);
  return { actors, cards, clock, preview };
}

describe("confirmation of the exact card preview", () => {
  it("separates consent from coordinator access in the central policy", () => {
    const owner = person("owner", "student");
    const coordinator = person("c1", "coordinator");
    const resource = {
      ...mobility("A"),
      kind: "rehearsalCase" as const,
      assignment: {
        coordinatorId: coordinator.userId,
        membershipId: coordinator.membershipId,
        validFrom: 10,
        validUntil: 70,
      },
    };
    const at = new Date(10);
    for (const action of [
      "rehearsal.card.preview",
      "rehearsal.card.grant",
      "rehearsal.card.withdraw",
    ] as const) {
      expect(authorize(owner, action, resource, at).allowed).toBe(true);
      expect(authorize(coordinator, action, resource, at).allowed).toBe(false);
    }
    const read = "rehearsal.card.read";
    expect(authorize(coordinator, read, resource, at).allowed).toBe(true);
    expect(authorize(owner, read, resource, at).allowed).toBe(false);
    const unassigned = { ...resource, assignment: null };
    expect(authorize(coordinator, read, unassigned, at).allowed).toBe(false);
    expect(
      authorize(owner, "rehearsal.card.grant", unassigned, at).allowed,
    ).toBe(false);
    expect(
      authorize(owner, "rehearsal.card.withdraw", unassigned, at).allowed,
    ).toBe(true);
  });

  it.each([
    { state: "revoked", membership: { revoked: true } },
    { state: "expired", membership: { validUntil: 10 } },
    { state: "not yet active", membership: { validFrom: 11 } },
  ])(
    "denies card consent when the owner membership is $state",
    ({ membership }) => {
      const { actors, cards, preview } = setup();
      const initial = preview();
      if (initial === null) throw new Error("Missing initial preview");
      const grantId = cards.grant("owner", "A", initial.previewId);
      if (grantId === null) throw new Error("Missing active grant");
      const pending = preview();
      if (pending === null) throw new Error("Missing pending preview");

      actors.set("owner", person("owner", "student", membership));
      expect(preview()).toBeNull();
      expect(cards.grant("owner", "A", pending.previewId)).toBeNull();
      expect(cards.withdraw("owner", "A", grantId)).toBe(false);
      expect(cards.readCard("c1", "A", grantId)).toEqual(initial.card);

      actors.set("owner", person("owner", "student"));
      expect(cards.grant("owner", "A", pending.previewId)).not.toBeNull();
    },
  );

  it("keeps catalog review forbidden after an assigned coordinator reads a card", () => {
    const { actors, cards, clock, preview } = setup();
    const coordinator = actors.get("c1");
    if (coordinator === undefined) throw new Error("Missing coordinator");
    const pending = preview();
    if (pending === null) throw new Error("Missing preview");
    const grantId = cards.grant("owner", "A", pending.previewId);
    if (grantId === null) throw new Error("Missing grant");

    expect(cards.readCard(coordinator.userId, "A", grantId)).toEqual(
      pending.card,
    );
    expect(
      authorize(
        coordinator,
        "team.catalog.review",
        GLOBAL_RESOURCE,
        new Date(clock.at),
      ),
    ).toEqual({ allowed: false, reason: "forbidden" });
  });

  it.each([10, 71, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects an expiry outside the active interval (%s)",
    (until) => {
      const { preview } = setup();
      expect(preview(until)).toBeNull();
      expect(preview(70)).toMatchObject({
        coordinatorId: "c1",
        validUntil: 70,
      });
    },
  );

  it("checks expiry and scheduled handover again at confirmation", () => {
    const { cards, clock, preview } = setup();
    const expired = preview(15);
    if (!expired) throw new Error("Missing first preview");
    clock.at = 15;
    expect(cards.grant("owner", "A", expired.previewId)).toBeNull();
    const shortened = preview();
    if (!shortened) throw new Error("Missing second preview");
    expect(cards.change("dispatch", order("A", "c2", 1, 25))).toBe("changed");
    expect(cards.grant("owner", "A", shortened.previewId)).toBeNull();
    const current = preview(25);
    if (!current) throw new Error("Missing preview for c1");
    clock.at = 25;
    expect(cards.grant("owner", "A", current.previewId)).toBeNull();
    expect(preview()).toMatchObject({ coordinatorId: "c2" });
  });

  it("consumes only the last preview once and keeps the inbox minimal", () => {
    const { cards, preview } = setup();
    const before = cards.inbox("c1");
    const first = preview();
    const next = cards.preview("owner", "A", "a2", [], 50);
    if (!first || !next) throw new Error("Missing previews");
    expect(cards.grant("owner", "A", first.previewId)).toBeNull();
    expect(cards.readCard("c1", "A", next.previewId)).toBeNull();
    const key = cards.grant("owner", "A", next.previewId);
    if (!key) throw new Error("Missing grant");
    expect(cards.grant("owner", "A", next.previewId)).toBeNull();
    expect(cards.readCard("c1", "A", key)).toEqual(next.card);
    expect(next.card.subjects[0]?.questions).toEqual([]);
    expect(cards.inbox("c1")).toEqual(before);
    expect(cards.detail("c1", "A")).toEqual(before?.items[0]);
    expect(cards.withdraw("owner", "A", key)).toBe(true);
    expect(cards.grant("owner", "A", next.previewId)).toBeNull();
    expect(cards.readCard("c1", "A", key)).toBeNull();
  });
});
