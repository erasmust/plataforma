import { authorize, type CaseResource, GLOBAL_RESOURCE } from "@ea/identity";
import { describe, expect, it } from "vitest";
import { Assignments } from "./assignments.ts";
import { directory, mobility, order, person } from "./fixtures.ts";

function setup() {
  const { actors, clock, resolve, now } = directory();
  const store = new Assignments(
    [
      mobility("A"),
      mobility("B"),
      mobility("future", { validFrom: 20 }),
      mobility("past", { validUntil: 10 }),
    ],
    resolve,
    now,
  );
  return { store, actors, clock };
}

describe("isolated assignments", () => {
  it("keeps live sessions and fixture identities separate in both directions", () => {
    const resource: CaseResource = {
      ...mobility("A"),
      kind: "rehearsalCase",
      assignment: null,
    };
    for (const action of [
      "rehearsal.assign",
      "rehearsal.inbox",
      "rehearsal.card.preview",
      "rehearsal.card.grant",
      "rehearsal.card.withdraw",
      "rehearsal.card.read",
      "rehearsal.history",
      "rehearsal.history.unshared",
      "rehearsal.send",
      "rehearsal.read",
      "rehearsal.receive",
      "rehearsal.assigned",
    ] as const) {
      expect(
        authorize(
          { kind: "user", userId: "owner", mfaEnabled: true, memberships: [] },
          action,
          resource,
          new Date(10),
        ).allowed,
      ).toBe(false);
      expect(authorize({ kind: "visitor" }, action, resource).allowed).toBe(
        false,
      );
    }
    expect(
      authorize(
        person("owner", "student"),
        "account.security.manage",
        GLOBAL_RESOURCE,
      ).allowed,
    ).toBe(false);
  });
  it.each(["visitor", "owner", "other", "c1", "staff", "admin", "outside"])(
    "hides allocation from %s",
    (id) => {
      const { store } = setup();
      expect(store.allocation(id, "A")).toBeNull();
      expect(store.change(id, order())).toBe("denied");
      expect(store.change(id, order("missing"))).toBe("denied");
    },
  );
  it("limits the dispatcher projection and checks access again on retry", () => {
    const { store, actors } = setup();
    expect(store.change("dispatch", order())).toBe("changed");
    expect(store.change("dispatch", order())).toBe("unchanged");
    expect(store.allocation("dispatch", "A")).toEqual({
      code: "A",
      institutionId: "origin",
      centreId: "north",
      validFrom: 1,
      validUntil: 80,
      revision: 1,
      assignments: [order().replacement],
    });
    expect(store.current("dispatch", "A")).toBeNull();
    for (const invalid of [
      { centreId: "south" },
      { institutionId: "other" },
      { revoked: true },
      { validUntil: 10 },
      { secondFactorVerified: false },
    ]) {
      actors.set("dispatch", person("dispatch", "dispatcher", invalid));
      expect(store.allocation("dispatch", "A")).toBeNull();
      expect(store.change("dispatch", order())).toBe("denied");
    }
  });
  it("checks both the case and the recipient before allocating", () => {
    const { store, actors } = setup();
    for (const code of ["future", "past", "unknown"])
      expect(store.change("dispatch", order(code))).toBe("denied");
    for (const id of [
      "owner",
      "other",
      "outside",
      "staff",
      "admin",
      "dispatch",
      "absent",
    ])
      expect(store.change("dispatch", order("A", id))).toBe("denied");
    for (const [from, to] of [
      [9, 11],
      [11, 11],
      [11, 81],
      [11, Number.NaN],
    ] as const)
      expect(store.change("dispatch", order("A", "c1", 0, from, to))).toBe(
        "denied",
      );
    for (const invalid of [
      { validFrom: 11 },
      { validUntil: 10 },
      { validUntil: 69 },
      { institutionId: "other" },
      { revoked: true },
    ]) {
      actors.set("c1", person("c1", "coordinator", invalid));
      expect(store.change("dispatch", order())).toBe("denied");
    }
    expect(store.allocation("dispatch", "A")?.revision).toBe(0);
  });
  it("cuts access at each boundary, leaves the second mobility untouched and never reuses a segment", () => {
    const { store, clock } = setup();
    store.change("dispatch", order());
    store.change("dispatch", order("B", "c2"));
    expect(store.current("c1", "B")).toBeNull();
    expect(store.current("other", "A")).toBeNull();
    expect(store.change("dispatch", order("A", "c2", 1, 15, 20))).toBe(
      "changed",
    );
    expect(store.current("c2", "A")).toBeNull();
    expect(store.current("c1", "A")?.revision).toBe(1);
    clock.at = 15;
    expect(store.current("c1", "A")).toBeNull();
    expect(store.current("c2", "A")?.revision).toBe(2);
    clock.at = 20;
    expect(store.current("c2", "A")).toBeNull();
    expect(store.current("owner", "A")?.coordinatorId).toBeNull();
    store.change("dispatch", order("A", "c1", 2, 20));
    expect(store.current("c1", "A")?.revision).toBe(3);
    expect(
      store.change("dispatch", {
        code: "A",
        expectedRevision: 3,
        replacement: null,
      }),
    ).toBe("changed");
    expect(store.current("c1", "A")).toBeNull();
    expect(store.current("c2", "B")?.revision).toBe(1);
  });
  it("reloads the current grant and second factor on every call", () => {
    const { store, actors } = setup();
    store.change("dispatch", order());
    expect(store.current("c1", "A")).not.toBeNull();
    for (const invalid of [
      { secondFactorVerified: false },
      { revoked: true },
      { membershipId: "new" },
      { centreId: "south" },
      { validUntil: 10 },
    ]) {
      actors.set("c1", person("c1", "coordinator", invalid));
      expect(store.current("c1", "A")).toBeNull();
    }
    expect(store.current("owner", "A")?.coordinatorId).toBeNull();
  });
  it("accepts only one concurrent replacement at the observed revision", async () => {
    const { store } = setup();
    store.change("dispatch", order());
    const outcomes = await Promise.all(
      ["dispatch", "backup"].map((id, i) =>
        Promise.resolve().then(() =>
          store.change(id, order("A", i ? "c1" : "c2", 1)),
        ),
      ),
    );
    expect(outcomes).toEqual(["changed", "conflict"]);
    expect(store.current("c1", "A")).toBeNull();
    expect(store.current("c2", "A")?.revision).toBe(2);
  });
});

it("replays the ten fictitious cases of #309 with nine, ten and eight active assignments", () => {
  const { resolve, now, clock } = directory();
  const cases = Array.from({ length: 10 }, (_, i) => mobility(`M${i + 1}`));
  const store = new Assignments(cases, resolve, now);
  const count = () =>
    cases.filter(({ code }) => store.current("owner", code)?.coordinatorId)
      .length;
  for (const { code } of cases) {
    expect(
      store.change(
        "dispatch",
        order(
          code,
          code === "M2" ? "c2" : "c1",
          0,
          code === "M8" ? 11 : 10,
          code === "M9" ? 12 : 70,
        ),
      ),
    ).toBe("changed");
  }
  expect(count()).toBe(9);
  clock.at = 11;
  expect(count()).toBe(10);
  for (const code of ["M1", "M4"]) {
    expect(store.change("dispatch", order(code, "c2", 1, 11))).toBe("changed");
    expect(store.current("c1", code)).toBeNull();
  }
  clock.at = 12;
  expect(
    store.change("dispatch", {
      code: "M10",
      expectedRevision: 1,
      replacement: null,
    }),
  ).toBe("changed");
  expect(count()).toBe(8);
  expect(store.current("c2", "M2")?.revision).toBe(1);
});

it("never lends mutable directory, case or segment state to internal consumers", () => {
  class Consumer extends Assignments {
    inspect() {
      return this.access("c1", "A");
    }
  }
  const { resolve, now, clock } = directory();
  const store = new Consumer([mobility("A")], resolve, now);
  store.change("dispatch", order());
  const view = store.inspect();
  if (!view?.assignment) throw new Error("Missing assignment");
  view.mobility.ownerId = "other";
  view.assignment.validUntil = 79;
  view.actor.revoked = true;
  expect(store.current("other", "A")).toBeNull();
  expect(store.current("owner", "A")?.coordinatorId).toBe("c1");
  expect(store.current("c1", "A")?.revision).toBe(1);
  clock.at = 70;
  expect(store.current("c1", "A")).toBeNull();
});
