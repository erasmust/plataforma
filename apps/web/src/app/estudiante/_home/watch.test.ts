import { describe, expect, it } from "vitest";
import type { HomeDestination, StudentHome } from "./types";
import { pollDelay, watchedAnalyses, watchedOf } from "./watch";

const destination = (
  id: string,
  status: NonNullable<HomeDestination["analysis"]>["status"] | null,
): HomeDestination => ({
  institutionId: id,
  code: id,
  name: `Destino ${id}`,
  country: "IT",
  coverage: "disponible",
  analysis: status
    ? {
        id: `a-${id}`,
        status,
        isPartial: false,
        completedAt: null,
        reviewMarkedAt: null,
      }
    : null,
  totals: null,
});

describe("watchedAnalyses", () => {
  it("waits only for queued and running analyses", () => {
    const home = {
      destinations: [
        destination("q", "queued"),
        destination("r", "running"),
        destination("c", "completed"),
        destination("f", "failed"),
        destination("n", null),
      ],
    } as StudentHome;
    expect(watchedAnalyses(home)).toEqual([
      { analysisId: "a-q", destination: "Destino q" },
      { analysisId: "a-r", destination: "Destino r" },
    ]);
  });
});

it("does not wait for a destination that the page cannot name", () => {
  expect(
    watchedOf([
      { id: "a", status: "running", destination: undefined },
      { id: "b", status: "running", destination: "Brno" },
      { id: "c", status: "needs_review", destination: "Bolonia" },
    ]),
  ).toEqual([{ analysisId: "b", destination: "Brno" }]);
});

describe("pollDelay", () => {
  it("asks less often the longer it waits", () => {
    expect(pollDelay(0)).toBe(4_000);
    expect(pollDelay(59_999)).toBe(4_000);
    expect(pollDelay(60_000)).toBe(10_000);
    expect(pollDelay(300_000)).toBe(30_000);
  });
});
