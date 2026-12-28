import { listCurrentAnalysisEditions } from "@ea/catalog";
import type { StudentContextRecord } from "@ea/mobility";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getOriginSelection } from "../../_home/origin-selection";
import { analysisEditionsInUse } from "./in-use";

vi.mock("@ea/catalog", async (original) => ({
  ...(await original<typeof import("@ea/catalog")>()),
  listCurrentAnalysisEditions: vi.fn(),
}));
vi.mock("../../_home/origin-selection", async (original) => ({
  ...(await original<typeof import("../../_home/origin-selection")>()),
  getOriginSelection: vi.fn(),
}));

const context = { academicYear: "2026-27" } as StudentContextRecord;
const editions = ["a", "x", "z"].map((id) => ({
  editionId: `e-${id}`,
  courseId: id,
}));
type Analysis = Parameters<typeof analysisEditionsInUse>[0];
const analysis = {
  status: "completed",
  isPartial: false,
  destinationInstitutionId: "d",
  blocks: [
    {
      originCourseEditionIds: ["e-a"],
      destinationCourseEditionIds: ["e-x"],
    },
  ],
} as unknown as Analysis;

describe("analysisEditionsInUse", () => {
  beforeEach(() => {
    vi.mocked(getOriginSelection)
      .mockReset()
      .mockResolvedValue({
        selected: [{ editionId: "e-a" }],
      } as Awaited<ReturnType<typeof getOriginSelection>>);
    vi.mocked(listCurrentAnalysisEditions)
      .mockReset()
      .mockResolvedValue([
        { editionId: "e-x2", courseId: "x", academicYear: "2026-27" },
      ] as Awaited<ReturnType<typeof listCurrentAnalysisEditions>>);
  });

  it("reads only the destination courses of the blocks", async () => {
    expect(await analysisEditionsInUse(analysis, context, editions)).toEqual(
      new Set(["e-a", "e-x2"]),
    );
    expect(listCurrentAnalysisEditions).toHaveBeenCalledExactlyOnceWith({
      institutionId: "d",
      courseIds: ["x"],
    });
  });

  it.each<[string, Partial<Analysis>, StudentContextRecord | null]>([
    ["running", { status: "running" }, context],
    ["under review", { status: "needs_review" }, context],
    ["partial", { isPartial: true }, context],
    ["without a context", {}, null],
  ])("reads nothing when it is %s", async (_, over, current) => {
    expect(
      await analysisEditionsInUse({ ...analysis, ...over }, current, editions),
    ).toEqual(new Set());
    expect(getOriginSelection).not.toHaveBeenCalled();
    expect(listCurrentAnalysisEditions).not.toHaveBeenCalled();
  });
});
