import { getPublicationOutcome } from "@ea/catalog";
import { beforeEach, expect, it, vi } from "vitest";
import { confirmedOutcome } from "./outcome.ts";

vi.mock("@ea/catalog", () => ({ getPublicationOutcome: vi.fn() }));

type Detail = Parameters<typeof confirmedOutcome>[1];
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));
const detail = (
  decision: string | null,
  { decidedBy = "synthetic-reviewer" as string | null, extracted = 1 } = {},
) =>
  ({
    extraction: { id: "extraction", extractedAt: at(extracted) },
    reviews: decision ? [{ decision, decidedBy, decidedAt: at(2) }] : [],
  }) as unknown as Detail;
const results = [
  "in_review",
  "rejected",
  "published",
  "unlisted",
  "unchanged",
] as const;

beforeEach(() => {
  vi.mocked(getPublicationOutcome).mockReset().mockResolvedValue("published");
});

it.each(results)("does not announce %s for a pending capture", async (name) => {
  expect(await confirmedOutcome(name, detail(null))).toBeNull();
  expect(
    await confirmedOutcome(name, detail("in_review", { decidedBy: null })),
  ).toBeNull();
});

it("announces only the stored decision", async () => {
  for (const decision of ["in_review", "rejected"] as const)
    for (const name of results)
      expect(await confirmedOutcome(name, detail(decision))).toBe(
        name === decision ? name : null,
      );
  expect(getPublicationOutcome).not.toHaveBeenCalled();
});

it("announces only the publication that the catalogue proves", async () => {
  for (const stored of ["published", "unlisted", "unchanged"] as const) {
    vi.mocked(getPublicationOutcome).mockResolvedValue(stored);
    for (const name of results)
      expect(await confirmedOutcome(name, detail("published"))).toBe(
        name === stored ? name : null,
      );
  }
  expect(await confirmedOutcome(["published"], detail("published"))).toBeNull();
  // The current extraction arrived after the review.
  expect(
    await confirmedOutcome("published", detail("published", { extracted: 3 })),
  ).toBeNull();
});
