import { describe, expect, it, vi } from "vitest";
import type { StudentHome } from "../_home/types";

vi.mock("../_home/get-student-home", () => ({ getStudentHome: vi.fn() }));
const cookie = vi.hoisted(() => ({ value: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => cookie }),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
}));
const { getStudentHome } = await import("../_home/get-student-home");
const { loadSidebarLive, sidebarLive } = await import("./sidebar-live");

const deadline = {
  key: "d",
  label: "Learning Agreement",
  startsAt: null,
  endsAt: "2027-01-04",
  daysLeft: 9,
  sourceUrl: "https://example.test/plazos",
  sourceQuote: "Cita ficticia.",
};

function home(over: Partial<StudentHome> = {}): StudentHome {
  return {
    asOf: "2026-12-26",
    state: "en_marcha",
    context: null,
    origin: null,
    nextStep: {
      rule: "revisar_guia_cambiada",
      destinationId: "bo",
      analysisId: "a",
    },
    alerts: [
      { kind: "plazo", deadline },
      { kind: "guia_cambiada", destinationId: "bo", analysisId: "a" },
    ],
    destinations: [
      {
        institutionId: "bo",
        code: "BO",
        name: "Bolonia (demostración)",
        country: "IT",
        coverage: "disponible",
        analysis: {
          id: "a",
          status: "completed",
          isPartial: false,
          completedAt: "2026-12-25T10:00:00Z",
          reviewMarkedAt: null,
        },
        totals: null,
      },
    ],
    focus: { destinationId: "bo", courseId: null },
    matrix: [],
    evidence: null,
    proposal: {
      draftId: "p",
      revision: 1,
      title: "",
      updatedAt: "2026-12-25T10:00:00Z",
      blockCount: 1,
      courseIds: ["c1"],
      hasUnversionedChanges: true,
      versions: [],
    },
    deadlines: [],
    lastVisitSince: "2026-12-24T10:00:00Z",
    ...over,
  };
}

describe("sidebarLive (M6-24)", () => {
  it("keeps the alert that is the next step of the home and the news", () => {
    const live = sidebarLive(home(), "u");
    expect(live.now.map((n) => n.key)).toEqual(["plazo:d", "guia:a"]);
    expect(live.news.map((n) => n.kind)).toEqual(["analizado"]);
  });

  it("says how the proposal is, never more than what is saved", () => {
    const base = home();
    const state = (version: number | null, hasUnversionedChanges: boolean) =>
      sidebarLive(
        {
          ...base,
          proposals: [
            {
              destinationId: "bo",
              draftId: "p",
              version,
              hasUnversionedChanges,
            },
          ],
        },
        "u",
      ).proposals.bo;
    expect(state(null, true)).toMatchObject({ state: "draft" });
    expect(state(2, true)).toMatchObject({ state: "changes", version: 2 });
    expect(state(2, false)).toMatchObject({ state: "saved", version: 2 });
    expect(sidebarLive(base, "u")).toMatchObject({
      current: "bo",
      proposals: { bo: null },
    });
  });

  it("counts the saved destinations and their finalists (M6-25)", () => {
    const base = home();
    const [first] = base.destinations;
    if (!first) throw new Error("destination");
    expect(sidebarLive(base, "u")).toMatchObject({ saved: 1, finalists: 0 });
    expect(
      sidebarLive(
        { ...base, destinations: [{ ...first, finalist: true }, first] },
        "u",
      ),
    ).toMatchObject({ saved: 2, finalists: 1 });
  });

  it("speaks of the destination this account opened last", async () => {
    vi.mocked(getStudentHome).mockResolvedValue(home());
    const askedFor = async (value: string) => {
      cookie.value = value;
      await loadSidebarLive({ kind: "user", userId: "u" } as never);
      return vi.mocked(getStudentHome).mock.lastCall?.[1];
    };
    expect(await askedFor("u:brno")).toEqual({ remembered: "brno" });
    expect(await askedFor("other:brno")).toEqual({ remembered: null });
    vi.mocked(getStudentHome).mockReset();
  });

  it("gives nothing to a visitor and never breaks the page", async () => {
    expect(await loadSidebarLive({ kind: "visitor" } as never)).toBeNull();
    expect(getStudentHome).not.toHaveBeenCalled();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getStudentHome).mockRejectedValueOnce(new Error("db"));
    expect(await loadSidebarLive({ kind: "user" } as never)).toBeNull();
  });
});
