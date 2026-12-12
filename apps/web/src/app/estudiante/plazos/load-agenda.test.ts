import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadAgenda } from "./load-agenda";

const reads = vi.hoisted(() => ({
  profile: vi.fn(),
  interests: vi.fn(),
  screen: vi.fn(),
  institutions: vi.fn(),
}));
vi.mock("@ea/mobility", () => ({
  getStudentContext: reads.profile,
  listDestinationInterests: reads.interests,
}));
vi.mock("@ea/engine", () => ({ screenDestinationsForStudent: reads.screen }));
vi.mock("@ea/institutions", () => ({
  listInstitutionsByIds: reads.institutions,
}));

const actor = {
  kind: "user" as const,
  userId: "student",
  memberships: [],
  mfaEnabled: false,
};
const now = new Date("2026-12-31T23:15:00Z");
describe("M6-14 · agenda reads", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    reads.profile.mockResolvedValue({ ok: true, context: {} });
    reads.interests.mockResolvedValue({
      ok: true,
      interests: [
        { destinationInstitutionId: "saved", offerId: "old", notes: "private" },
      ],
    });
  });

  it.each(["profile", "interests", "screen"] as const)(
    "propagates %s failures to the student boundary instead of showing an empty agenda",
    async (step) => {
      reads[step].mockResolvedValue({ ok: false, error: "forbidden" });
      await expect(loadAgenda(actor, now)).rejects.toThrow(/^Cannot read/);
      if (step !== "screen") expect(reads.screen).not.toHaveBeenCalled();
      expect(reads.institutions).not.toHaveBeenCalled();
    },
  );

  it("uses the Madrid day, looks up only saved destinations and omits notes and unsaved offers", async () => {
    reads.screen.mockResolvedValue({
      ok: true,
      screening: {
        destinations: [
          {
            destinationInstitutionId: "other",
            destinationInstitutionName: "Other",
            offers: [],
          },
        ],
      },
    });
    reads.institutions.mockResolvedValue([{ id: "saved", name: "Saved" }]);
    expect(await loadAgenda(actor, now)).toEqual({
      state: "agenda",
      today: "2027-01-01",
      destinations: [
        { id: "saved", name: "Saved", savedId: "old", offers: [] },
      ],
    });
    expect(reads.profile).toHaveBeenCalledWith(actor);
    expect(reads.interests).toHaveBeenCalledWith(actor);
    expect(reads.screen).toHaveBeenCalledWith(
      actor,
      { asOf: "2027-01-01" },
      now,
    );
    expect(reads.institutions).toHaveBeenCalledWith(["saved"]);
  });
});
