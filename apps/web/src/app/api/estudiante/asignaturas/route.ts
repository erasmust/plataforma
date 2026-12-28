import { listOriginCatalogCoursesForStudyPlans } from "@ea/catalog";
import { authorize, GLOBAL_RESOURCE, getActor } from "@ea/identity";
import {
  listCurrentStudyPlanIdsForDegree,
  resolveAcademicSelection,
} from "@ea/institutions";
import { toSelectableCourse } from "../../../estudiante/asignaturas/courses-model";
import { isValidAcademicYear } from "../../../estudiante/contexto/profile-model";

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store",
} as const;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function jsonError(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: PRIVATE_HEADERS });
}

/**
 * Published courses of the studies asked for, before there is a profile
 * (M6-26). It reads only the public catalogue, with the same plans that
 * `saveStudentContext` accepts, and nothing about the student.
 */
export async function GET(request: Request): Promise<Response> {
  const actor = await getActor(request.headers);
  const decision = authorize(actor, "student.area.enter", GLOBAL_RESOURCE);
  if (!decision.allowed) {
    return jsonError(
      decision.reason,
      decision.reason === "unauthenticated" ? 401 : 403,
    );
  }

  const params = new URL(request.url).searchParams;
  const institutionId = params.get("institutionId") ?? "";
  const degreeId = params.get("degreeId") ?? "";
  const studyPlanId = params.get("studyPlanId");
  const planCohortId = params.get("planCohortId");
  const academicYear = params.get("academicYear");
  if (
    ![institutionId, degreeId, studyPlanId, planCohortId].every(
      (id) => id === null || UUID.test(id),
    ) ||
    (academicYear !== null && !isValidAcademicYear(academicYear))
  ) {
    return jsonError("invalid", 400);
  }

  const selection = await resolveAcademicSelection({
    institutionId,
    degreeId,
    studyPlanId,
    planCohortId,
  });
  if (!selection.valid) return jsonError("reference", 400);

  const courses = await listOriginCatalogCoursesForStudyPlans({
    institutionId,
    studyPlanIds:
      selection.studyPlanId !== null
        ? [selection.studyPlanId]
        : await listCurrentStudyPlanIdsForDegree(institutionId, degreeId),
    academicYear,
  });
  return Response.json(
    { courses: courses.map(toSelectableCourse) },
    { status: 200, headers: PRIVATE_HEADERS },
  );
}
