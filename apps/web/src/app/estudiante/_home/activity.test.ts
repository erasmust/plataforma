import { describe, expect, it } from "vitest";
import { activityDay, activityItems } from "./activity";
import type { HomeDestination, StudentHome } from "./types";

function destination(
  id: string,
  analysis: Partial<NonNullable<HomeDestination["analysis"]>> | null,
): HomeDestination {
  return {
    institutionId: id,
    code: id,
    name: `Destino ${id}`,
    country: "IT",
    coverage: "disponible",
    analysis: analysis && {
      id: `a-${id}`,
      status: "completed",
      isPartial: false,
      completedAt: null,
      reviewMarkedAt: null,
      ...analysis,
    },
    totals: null,
  };
}

function home(over: Partial<StudentHome>): StudentHome {
  return {
    asOf: "2026-12-26",
    state: "en_marcha",
    context: null,
    origin: null,
    nextStep: { rule: "anadir_destinos" },
    alerts: [],
    destinations: [],
    focus: { destinationId: "a", courseId: null },
    matrix: [],
    evidence: null,
    proposal: null,
    deadlines: [],
    lastVisitSince: null,
    ...over,
  };
}

describe("activityItems (M6-24)", () => {
  it("lists dated facts, newest first, and nothing without a date", () => {
    const items = activityItems(
      home({
        destinations: [
          destination("a", { completedAt: "2026-12-20T10:00:00Z" }),
          destination("b", {
            status: "needs_review",
            completedAt: "2026-12-10T10:00:00Z",
            reviewMarkedAt: "2026-12-24T10:00:00Z",
          }),
          destination("c", { status: "running" }),
          destination("d", null),
        ],
        // Another destination is in focus: the activity is still the same.
        focus: { destinationId: "b", courseId: null },
        savedVersions: [
          {
            id: "v1",
            draftId: "p",
            destinationId: "a",
            versionNumber: 1,
            createdAt: "2026-12-22T10:00:00Z",
          },
        ],
      }),
    );
    expect(items.map((i) => [i.kind, i.destination])).toEqual([
      ["guia_cambiada", "Destino b"],
      ["version", "Destino a"],
      ["analizado", "Destino a"],
      ["analizado", "Destino b"],
    ]);
    expect(items[1]?.href).toBe("/estudiante/propuestas/p");
  });

  it("says a failed analysis failed and keeps the latest four", () => {
    const items = activityItems(
      home({
        destinations: ["a", "b", "c", "d", "e"].map((id, i) =>
          destination(id, {
            status: i === 4 ? "failed" : "completed",
            completedAt: `2026-12-2${i}T10:00:00Z`,
          }),
        ),
      }),
    );
    expect(items).toHaveLength(4);
    expect(items[0]?.kind).toBe("fallido");
    expect(items.at(-1)?.destination).toBe("Destino b");
  });

  it("is empty before the first destination", () => {
    expect(activityItems(home({ state: "sin_destinos" }))).toEqual([]);
  });

  it("dates by the Madrid day, also around midnight", () => {
    expect(activityDay("2026-12-25T23:30:00Z", "2026-12-26")).toBeNull();
    expect(activityDay("2026-12-25T22:30:00Z", "2026-12-26")).toBe("25 dic");
  });
});
