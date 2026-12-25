import { describe, expect, it } from "vitest";
import { directory, mobility, order } from "./fixtures.ts";
import { version } from "./version-card-fixtures.ts";
import { VersionCards } from "./version-cards.ts";

function setup() {
  const { resolve, now, clock } = directory();
  const cards = new VersionCards([mobility("A")], resolve, now, [version()]);
  expect(cards.change("dispatch", order())).toBe("changed");
  const preview = (until = 50) =>
    cards.preview("owner", "A", "a2", ["q1"], until);
  return { cards, clock, preview };
}

describe("confirmation of the exact card preview", () => {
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
