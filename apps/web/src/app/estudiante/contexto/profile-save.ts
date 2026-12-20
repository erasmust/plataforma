import type { InitialStudentContext } from "./profile-model";

type ProfileSaveResult =
  | { context: InitialStudentContext }
  | {
      error:
        | "errorConflict"
        | "errorReference"
        | "errorInvalid"
        | "errorGeneric";
    };

function parseContextResponse(raw: unknown): InitialStudentContext | null {
  if (!raw || typeof raw !== "object") return null;
  const ctx = raw as Partial<InitialStudentContext>;
  if (
    typeof ctx.id !== "string" ||
    typeof ctx.institutionId !== "string" ||
    typeof ctx.degreeId !== "string" ||
    (ctx.period !== "S1" && ctx.period !== "S2" && ctx.period !== "anual")
  ) {
    return null;
  }
  return {
    id: ctx.id,
    institutionId: ctx.institutionId,
    degreeId: ctx.degreeId,
    studyPlanId: typeof ctx.studyPlanId === "string" ? ctx.studyPlanId : null,
    planCohortId:
      typeof ctx.planCohortId === "string" ? ctx.planCohortId : null,
    academicYear:
      typeof ctx.academicYear === "string" ? ctx.academicYear : null,
    period: ctx.period,
    languages: Array.isArray(ctx.languages)
      ? ctx.languages.filter((x): x is string => typeof x === "string")
      : [],
    originCourseIds: Array.isArray(ctx.originCourseIds)
      ? ctx.originCourseIds.filter((x): x is string => typeof x === "string")
      : [],
    updatedAt:
      typeof ctx.updatedAt === "string"
        ? ctx.updatedAt
        : new Date().toISOString(),
  };
}

export async function readProfileSaveResponse(
  response: Response,
): Promise<ProfileSaveResult> {
  const data = (await response.json().catch(() => null)) as {
    context?: unknown;
    error?: string;
  } | null;
  const context = parseContextResponse(data?.context);
  if (response.ok && context) return { context };
  if (response.status === 409 || data?.error === "conflict") {
    return { error: "errorConflict" };
  }
  if (data?.error === "reference") return { error: "errorReference" };
  if (data?.error === "invalid") return { error: "errorInvalid" };
  return { error: "errorGeneric" };
}
