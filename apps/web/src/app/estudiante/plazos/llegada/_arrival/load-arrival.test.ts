import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadArrival } from "./load-arrival";

const reads = vi.hoisted(() => ({
  profile: vi.fn(),
  interests: vi.fn(),
  drafts: vi.fn(),
  screen: vi.fn(),
  institutions: vi.fn(),
  remembered: vi.fn(),
}));
vi.mock("@ea/mobility", () => ({
  getStudentContext: reads.profile,
  listDestinationInterests: reads.interests,
  listProposalDrafts: reads.drafts,
}));
vi.mock("@ea/engine", () => ({ screenDestinationsForStudent: reads.screen }));
vi.mock("@ea/institutions", () => ({
  listInstitutionsByIds: reads.institutions,
}));
vi.mock("../../../shell/remembered-destination", () => ({
  rememberedDestination: reads.remembered,
}));

const actor = {
  kind: "user" as const,
  userId: "student",
  memberships: [],
  mfaEnabled: false,
};
const now = new Date("2026-12-29T12:00:00Z");
const none: Parameters<typeof loadArrival>[1] = {
  destination: null,
  semester: null,
};
const interest = (id: string, priority: number) => ({
  destinationInstitutionId: id,
  offerId: null,
  priority,
  createdAt: now,
  notes: "private",
});
const institution = (id: string, erasmusCode: string | null) => ({
  id,
  name: `Universidad ${id}`,
  country: "NO",
  website: "https://example.test",
  erasmusCode,
});
const block = (status: string) => ({ status });

async function arrival(asked = none) {
  const loaded = await loadArrival(actor, asked, now);
  if (loaded.state !== "arrival") throw new Error(loaded.state);
  return loaded;
}

describe("M6-35 · arrival reads", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    reads.profile.mockResolvedValue({
      ok: true,
      context: { academicYear: "2026-27", period: "S2" },
    });
    reads.interests.mockResolvedValue({
      ok: true,
      interests: [interest("bergen", 1), interest("other", 2)],
    });
    reads.drafts.mockResolvedValue({ ok: true, drafts: [] });
    reads.screen.mockResolvedValue({ ok: true, screening: null });
    reads.institutions.mockResolvedValue([
      institution("bergen", "N BERGEN01"),
      institution("other", null),
    ]);
    reads.remembered.mockResolvedValue(null);
  });

  it.each(["profile", "interests", "drafts"] as const)(
    "propagates a refused %s instead of showing an empty page",
    async (step) => {
      reads[step].mockResolvedValue({ ok: false, error: "forbidden" });
      await expect(loadArrival(actor, none, now)).rejects.toThrow(
        /^Cannot read/,
      );
    },
  );

  it("only opens the student's own destinations", async () => {
    const asked = { destination: "someone-elses", semester: null };
    expect((await arrival(asked)).institution.id).toBe("bergen");
    expect(reads.institutions).not.toHaveBeenCalledWith(
      expect.arrayContaining(["someone-elses"]),
    );
    reads.remembered.mockResolvedValue("other");
    expect((await arrival()).institution.id).toBe("other");
    expect((await arrival()).destination).toBeNull();
  });

  it("asks for the profile when the course is missing", async () => {
    reads.profile.mockResolvedValue({
      ok: true,
      context: { academicYear: null, period: "desconocido" },
    });
    expect(await loadArrival(actor, none, now)).toEqual({
      state: "profile",
      today: "2026-12-29",
    });
  });

  it("starts a whole course in its first semester", async () => {
    reads.profile.mockResolvedValue({
      ok: true,
      context: { academicYear: "2026-27", period: "anual" },
    });
    expect(await arrival()).toMatchObject({ period: "S1", wholeYear: true });
    expect(await arrival({ destination: null, semester: "S2" })).toMatchObject({
      period: "S2",
      wholeYear: false,
    });
  });

  it("lists what is still open before paying, and never takes admission for granted", async () => {
    expect((await arrival()).decisions).toEqual([
      { kind: "admission" },
      { kind: "noProposal" },
    ]);
    const draft = (id: string, day: string, statuses: string[]) => ({
      destinationInstitutionId: id,
      updatedAt: new Date(day),
      blocks: statuses.map(block),
    });
    reads.drafts.mockResolvedValue({
      ok: true,
      drafts: [
        draft("bergen", "2026-12-01", ["recomendada"]),
        draft("bergen", "2026-12-20", ["recomendada", "sin_evaluar"]),
        draft("other", "2026-12-28", ["condicional"]),
      ],
    });
    expect((await arrival()).decisions).toEqual([
      { kind: "admission" },
      { kind: "openBlocks", open: 1, total: 2 },
    ]);
  });
});
