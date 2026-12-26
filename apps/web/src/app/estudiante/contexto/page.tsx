import {
  listCourseSummariesByIds,
  listOriginCatalogCoursesForStudyPlans,
} from "@ea/catalog";
import { getPublicDegree, listEntries } from "@ea/institutions";
import { getStudentContext } from "@ea/mobility";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { requireAccess } from "../../../lib/access";
import { StudentContextForm } from "./context-form";
import type {
  ContextDegreeOption,
  ContextInstitutionOption,
  ContextPlanCohortOption,
  ContextSelectedCourseSummary,
  ContextStudyPlanOption,
} from "./profile-model";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentContext");
  return { title: t("metaTitle") };
}

function currentMadridYear(now: Date): number {
  const formatted = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
  }).format(now);
  const parsed = Number(formatted);
  return Number.isFinite(parsed) && parsed >= 2000
    ? parsed
    : now.getUTCFullYear();
}

export default async function StudentContextPage() {
  const actor = await requireAccess(
    "student.area.enter",
    "/estudiante/contexto",
  );

  const [
    contextResult,
    institutionRows,
    degreeRows,
    studyPlanRows,
    planCohortRows,
    t,
  ] = await Promise.all([
    getStudentContext(actor),
    listEntries("institution"),
    listEntries("degree"),
    listEntries("studyPlan"),
    listEntries("planCohort"),
    getTranslations("StudentContext"),
  ]);

  const institutions: ContextInstitutionOption[] = institutionRows
    .map((row) => ({
      id: row.id,
      code: String(row.code ?? ""),
      name: String(row.name ?? ""),
    }))
    .filter((row) => row.name.length > 0)
    .sort((left, right) => left.name.localeCompare(right.name, "es"));

  const degrees: ContextDegreeOption[] = degreeRows
    .map((row) => ({
      id: row.id,
      institutionId: String(row.institutionId ?? ""),
      name: String(row.name ?? ""),
    }))
    .filter((row) => row.institutionId.length > 0 && row.name.length > 0)
    .sort((left, right) => left.name.localeCompare(right.name, "es"));

  const studyPlans: ContextStudyPlanOption[] = studyPlanRows
    .map((row) => ({
      id: row.id,
      degreeId: String(row.degreeId ?? ""),
      code: String(row.code ?? ""),
    }))
    .filter((row) => row.degreeId.length > 0 && row.code.length > 0)
    .sort((left, right) => left.code.localeCompare(right.code, "es"));

  const planCohorts: ContextPlanCohortOption[] = planCohortRows
    .map((row) => ({
      id: row.id,
      degreeId: String(row.degreeId ?? ""),
      studyPlanId: String(row.studyPlanId ?? ""),
      academicYear: String(row.academicYear ?? ""),
    }))
    .filter(
      (row) =>
        row.degreeId.length > 0 &&
        row.studyPlanId.length > 0 &&
        row.academicYear.length > 0,
    )
    .sort((left, right) =>
      right.academicYear.localeCompare(left.academicYear, "es"),
    );

  const existing = contextResult.ok ? contextResult.context : null;
  const baseYear = currentMadridYear(new Date());

  let selectedCourses: ContextSelectedCourseSummary[] = [];
  if (existing && existing.originCourseIds.length > 0) {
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

  if (institutions.length === 0) {
    return (
      <div className="space-y-6">
        <nav
          aria-label={t("breadcrumbLabel")}
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <Link
            href="/estudiante"
            className="rounded-sm font-semibold text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("breadcrumbHome")}
          </Link>
          <span aria-hidden="true">/</span>
          <span>{t("breadcrumbOnboarding")}</span>
        </nav>

        <section
          aria-labelledby="empty-catalog-heading"
          className="space-y-4 rounded-[14px] border border-border-strong bg-surface p-6 sm:p-10"
        >
          <h1
            id="empty-catalog-heading"
            className="font-display text-[clamp(28px,3.4vw,42px)] leading-[1.13] font-medium tracking-[-0.025em] text-foreground"
          >
            {t("noInstitutionsTitle")}
          </h1>
          <p className="max-w-[56ch] text-base text-muted-foreground">
            {t("noInstitutions")}
          </p>
          <div className="pt-2">
            <Button asChild variant="outline">
              <Link href="/estudiante">{t("backToStudent")}</Link>
            </Button>
          </div>
        </section>

        <Alert role="note">
          <AlertTitle>{t("privacyTitle")}</AlertTitle>
          <AlertDescription>{t("privacyBody")}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <StudentContextForm
      initialContext={
        existing
          ? {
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
            }
          : null
      }
      institutions={institutions}
      degrees={degrees}
      studyPlans={studyPlans}
      planCohorts={planCohorts}
      selectedCourses={selectedCourses}
      baseYear={baseYear}
    />
  );
}
