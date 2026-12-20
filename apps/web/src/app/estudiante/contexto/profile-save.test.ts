import { describe, expect, it } from "vitest";
import { readProfileSaveResponse } from "./profile-save";

const context = {
  id: "profile",
  institutionId: "institution",
  degreeId: "degree",
  studyPlanId: "plan",
  planCohortId: "cohort",
  academicYear: "2027-28",
  period: "S2",
  languages: ["Idioma"],
  originCourseIds: ["course"],
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("profile save response", () => {
  it("keeps the saved selection and revision, ignoring non-string list items", async () => {
    const response = Response.json({
      context: {
        ...context,
        languages: ["Idioma", null],
        originCourseIds: [1, "course"],
      },
    });
    expect(await readProfileSaveResponse(response)).toEqual({ context });
  });

  it.each([
    [409, { error: "reference" }, "errorConflict"],
    [400, { error: "conflict" }, "errorConflict"],
    [400, { error: "reference" }, "errorReference"],
    [400, { error: "invalid" }, "errorInvalid"],
    [500, { context }, "errorGeneric"],
    [200, { context: { ...context, period: "unknown" } }, "errorGeneric"],
  ] as const)("maps HTTP %s with %j to %s", async (status, data, error) => {
    const result = await readProfileSaveResponse(
      Response.json(data, { status }),
    );
    expect(result).toEqual({ error });
  });

  it("uses the HTTP status when the server does not return JSON", async () => {
    const result = await readProfileSaveResponse(
      new Response(null, { status: 409 }),
    );
    expect(result).toEqual({ error: "errorConflict" });
  });
});
