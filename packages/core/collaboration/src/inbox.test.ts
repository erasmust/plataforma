import { describe, expect, it } from "vitest";
import { Assignments } from "./assignments.ts";
import { directory, mobility, order, person } from "./fixtures.ts";

function setup() {
  const { actors, clock, resolve, now } = directory();
  const cases = Array.from({ length: 12 }, (_, index) =>
    mobility(String(index), {
      ownerId: index === 1 || index === 2 ? "owner" : "other",
      academicYear: index < 6 ? "current" : "next",
    }),
  );
  const store = new Assignments(cases, resolve, now);
  for (const { code } of cases) {
    expect(
      store.change(
        "dispatch",
        order(code, code === "0" || code === "6" ? "c2" : "c1"),
      ),
    ).toBe("changed");
  }
  return { store, actors, clock };
}

describe("origin inbox", () => {
  it("counts ten assignments and pages after excluding both unrelated cases", () => {
    const { store } = setup();
    expect(store.inbox("c1")?.total).toBe(10);
    expect(store.inbox("c2")?.total).toBe(2);
    const query = { academicYear: "current", limit: 2 };
    const first = store.inbox("c1", query);
    expect(first).toEqual({
      total: 5,
      items: [
        {
          code: "1",
          destinationId: "destination-1",
          academicYear: "current",
          period: "S1",
        },
        {
          code: "2",
          destinationId: "destination-2",
          academicYear: "current",
          period: "S1",
        },
      ],
    });
    expect(store.detail("c1", "1")).toEqual(first?.items[0]);
    expect(
      store.inbox("c1", { offset: 4, limit: 3 })?.items.map((r) => r.code),
    ).toEqual(["5", "7", "8"]);
    expect(store.inbox("c1", { ...query, offset: 5 })).toEqual({
      total: 5,
      items: [],
    });
    expect(store.inbox("c1", { destinationId: "destination-7" })?.total).toBe(
      1,
    );
    expect(store.inbox("c1", { destinationId: "destination-6" })).toEqual(
      store.inbox("c1", { destinationId: "missing" }),
    );
    expect(store.detail("c1", "6")).toBeNull();
    expect(store.detail("c1", "6")).toBe(store.detail("c1", "missing"));
    expect(store.inbox("c1", { offset: -1 })).toBeNull();
    expect(store.inbox("c1", { limit: 0.5 })).toBeNull();
  });
  it.each([
    "visitor",
    "owner",
    "other",
    "staff",
    "admin",
    "outside",
    "dispatch",
  ])("hides direct links and counts from %s", (id) => {
    const { store } = setup();
    expect(store.inbox(id)).toEqual({ total: 0, items: [] });
    expect(store.detail(id, "1")).toBeNull();
    expect(store.detail(id, "missing")).toBeNull();
  });
  it("rechecks the assignment and eligibility on every page and direct lookup", () => {
    const { store, actors, clock } = setup();
    expect(store.detail("c1", "1")).not.toBeNull();
    expect(store.change("dispatch", order("1", "c2", 1, 15))).toBe("changed");
    expect(store.inbox("c1")?.total).toBe(10);
    clock.at = 15;
    expect(store.detail("c1", "1")).toBeNull();
    expect(store.inbox("c1", { offset: 1 })?.total).toBe(9);
    expect(store.inbox("c2")?.total).toBe(3);
    for (const overrides of [
      { secondFactorVerified: false },
      { revoked: true },
      { centreId: "south" },
      { institutionId: "elsewhere" },
      { membershipId: "new" },
      { validUntil: 15 },
    ]) {
      actors.set("c1", person("c1", "coordinator", overrides));
      expect(store.inbox("c1")).toEqual({ total: 0, items: [] });
      expect(store.detail("c1", "2")).toBeNull();
    }
    clock.at = 70;
    expect(store.inbox("c2")?.total).toBe(0);
    expect(store.detail("c2", "1")).toBeNull();
  });
});
