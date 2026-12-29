import type { AnalysisStatus } from "@ea/engine";
import { describe, expect, it } from "vitest";
import {
  cookieValue,
  currentDestination,
  destinationIn,
  inSavedOrder,
} from "./current-destination";

type Latest = { status: AnalysisStatus; completedAt: Date | null };

describe("currentDestination", () => {
  const saved = ["bolonia", "brno", "bergen"];
  const ended = (status: AnalysisStatus, day: number) => ({
    status,
    completedAt: new Date(2026, 0, day),
  });
  const at = new Map([
    ["bolonia", ended("completed", 1)],
    ["brno", ended("needs_review", 2)],
  ]);
  const of = (
    remembered: string | null,
    analysed: ReadonlyMap<string, Latest> = at,
    ids = saved,
  ) =>
    currentDestination({
      remembered,
      saved: ids,
      latest: (id) => analysed.get(id),
    });

  it("is the one opened last, before the one analysed last", () => {
    expect(of("bergen")).toBe("bergen");
    expect(of(null)).toBe("brno");
  });
  it("forgets one taken out of the saved ones, until it is back", () => {
    const left = saved.filter((id) => id !== "bergen");
    expect(of("bergen", at, left)).toBe("brno");
    expect(of("bergen", at, [...left, "bergen"])).toBe("bergen");
  });
  it("counts one that failed only when there are no results", () => {
    const failed = new Map<string, Latest>(at).set(
      "bergen",
      ended("failed", 3),
    );
    expect(of(null, failed)).toBe("brno");
    failed.set("bolonia", ended("failed", 1)).set("brno", ended("failed", 2));
    expect(of(null, failed)).toBe("bergen");
    failed.set("bergen", { status: "running", completedAt: null });
    expect(of(null, failed)).toBe("brno");
  });
  it("is the first saved without analyses, and none without saved ones", () => {
    expect(of(null, new Map())).toBe("bolonia");
    expect(of("bolonia", at, [])).toBeNull();
  });
});

it("reads only what this account opened", () => {
  const value = cookieValue("ana", "brno");
  expect(destinationIn(value, "ana")).toBe("brno");
  expect(destinationIn(value, "an")).toBeNull();
  expect(destinationIn(value, "luis")).toBeNull();
  expect(destinationIn("ana:", "ana")).toBeNull();
  expect(destinationIn(undefined, "ana")).toBeNull();
});

it("keeps the order of the student, then the order of saving", () => {
  const item = (id: string, priority: number | null, day: number) => ({
    id,
    priority,
    createdAt: new Date(2026, 0, day),
  });
  expect(
    inSavedOrder([item("c", null, 2), item("b", null, 1), item("a", 1, 3)]).map(
      (i) => i.id,
    ),
  ).toEqual(["a", "b", "c"]);
});
