import {
  listCourseSummariesByIds,
  listOriginCatalogCoursesForStudyPlans,
} from "@ea/catalog";
import { getPublicDegree } from "@ea/institutions";
import { getStudentContext } from "@ea/mobility";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../lib/access";
import { StudentContextForm } from "./context-form";
import type { ContextSelectedCourseSummary } from "./profile-model";
import { currentMadridYear, loadProfileOptions } from "./profile-options";
import { StudentWelcome } from "./welcome/student-welcome";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentContext");
  return { title: t("metaTitle") };
}

export default async function StudentContextPage() {
  const actor = await requireAccess(
    "student.area.enter",
    "/estudiante/contexto",
  );

  const contextResult = await getStudentContext(actor);
  const existing = contextResult.ok ? contextResult.context : null;
  if (!existing) return <StudentWelcome accountId={actor.userId} />;

  const { institutions, degrees, studyPlans, planCohorts } =
    await loadProfileOptions();
  const baseYear = currentMadridYear(new Date());

  let selectedCourses: ContextSelectedCourseSummary[] = [];
  if (existing.originCourseIds.length > 0) {
    const publicDegree = await getPublicDegree(
      existing.institutionId,
      existing.degreeId,
    );
    const accreditedPlanIds =
      existing.studyPlanId !== null
        ? [existing.studyPlanId]
        : (publicDegree?.plans.map((plan) => plan.id) ?? []);
    const [accreditedCourses, summaries] = await Promise.all([
      listOriginCatalogCoursesForStudyPlans({
        institutionId: existing.institutionId,
        studyPlanIds: accreditedPlanIds,
        academicYear: existing.academicYear,
      }),
      listCourseSummariesByIds(
        existing.institutionId,
        existing.originCourseIds,
        existing.academicYear,
      ),
    ]);
    const accreditedById = new Map(
      accreditedCourses.map((course) => [course.courseId, course]),
    );
    const summaryById = new Map(
      summaries.map((course) => [course.courseId, course]),
    );
    selectedCourses = existing.originCourseIds.map((courseId) => {
      const accredited = accreditedById.get(courseId);
      if (accredited) {
        return {
          courseId,
          code: accredited.code,
          title: accredited.title,
          creditsValue: accredited.creditsValue,
          creditsSystem: accredited.creditsSystem,
          available: true,
        };
      }
      const summary = summaryById.get(courseId);
      return {
        courseId,
        code: summary?.code ?? null,
        title: summary?.title ?? null,
        creditsValue: null,
        creditsSystem: null,
        available: false,
      };
    });
  }

  return (
    <StudentContextForm
      initialContext={{
        id: existing.id,
        institutionId: existing.institutionId,
        degreeId: existing.degreeId,
        studyPlanId: existing.studyPlanId,
        planCohortId: existing.planCohortId,
        academicYear: existing.academicYear,
        period: existing.period,
        languages: existing.languages,
        originCourseIds: existing.originCourseIds,
        updatedAt: existing.updatedAt.toISOString(),
      }}
      institutions={institutions}
      degrees={degrees}
      studyPlans={studyPlans}
      planCohorts={planCohorts}
      selectedCourses={selectedCourses}
      baseYear={baseYear}
    />
  );
}
