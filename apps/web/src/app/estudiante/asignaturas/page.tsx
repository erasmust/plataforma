import {
  listCourseSummariesByIds,
  listOriginCatalogCoursesForStudyPlans,
  listPlanCourses,
} from "@ea/catalog";
import { getPublicDegree, listStudyPlanLabels } from "@ea/institutions";
import { getStudentContext } from "@ea/mobility";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../components/ui/button";
import { requireAccess } from "../../../lib/access";
import type {
  SelectableOriginCourse,
  UnavailableSelectedCourse,
} from "./courses-model";
import { OriginCoursesSelector } from "./origin-courses-selector";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentCourses");
  return { title: t("metaTitle") };
}

export default async function StudentOriginCoursesPage() {
  const actor = await requireAccess(
    "student.area.enter",
    "/estudiante/asignaturas",
  );
  const [contextResult, t] = await Promise.all([
    getStudentContext(actor),
    getTranslations("StudentCourses"),
  ]);

  const context = contextResult.ok ? contextResult.context : null;

  if (!context) {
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
          <span aria-current="page">{t("breadcrumbCurrent")}</span>
        </nav>

        <section
          aria-labelledby="no-profile-heading"
          className="space-y-4 rounded-[14px] border border-border-strong bg-surface p-6 sm:p-10"
        >
          <p className="font-data text-xs font-semibold tracking-[0.12em] text-accent-text uppercase">
            {t("noProfileKicker")}
          </p>
          <h1
            id="no-profile-heading"
            className="font-display text-[clamp(28px,3.4vw,42px)] leading-[1.13] font-medium tracking-[-0.025em] text-foreground"
          >
            {t("noProfileTitle")}
          </h1>
          <p className="max-w-[58ch] text-base text-muted-foreground">
            {t("noProfileBody")}
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-2">
            <Button
              asChild
              className="min-h-11 rounded-[8px] px-5 font-semibold"
            >
              <Link href="/estudiante/contexto">{t("noProfileCta")}</Link>
            </Button>
            <Link
              href="/estudiante"
              className="rounded-sm text-sm font-semibold text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t("backToHome")}
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const degree = await getPublicDegree(context.institutionId, context.degreeId);

  let studyPlanCode: string | null = null;
  if (context.studyPlanId) {
    studyPlanCode =
      degree?.plans.find((plan) => plan.id === context.studyPlanId)?.code ??
      null;
    if (!studyPlanCode) {
      const allPlans = await listStudyPlanLabels(context.institutionId);
      studyPlanCode =
        allPlans.find((plan) => plan.id === context.studyPlanId)?.code ?? null;
    }
  }

  const accreditedPlanIds =
    context.studyPlanId !== null
      ? [context.studyPlanId]
      : (degree?.plans.map((plan) => plan.id) ?? []);

  const rawCourses = await listOriginCatalogCoursesForStudyPlans({
    institutionId: context.institutionId,
    studyPlanIds: accreditedPlanIds,
    academicYear: context.academicYear,
  });

  const courses: SelectableOriginCourse[] = rawCourses.map((course) => ({
    courseId: course.courseId,
    editionId: course.editionId,
    code: course.code,
    title: course.title,
    yearOfStudy: course.yearOfStudy,
    character: course.character,
    academicYear: course.academicYear,
    creditsValue: course.creditsValue,
    creditsSystem: course.creditsSystem,
    periodRaw: course.periodRaw,
    periodNormalized: course.periodNormalized,
    languages: course.languages,
    sourceUrl: course.sourceUrl,
    capturedAt: course.capturedAt ? course.capturedAt.toISOString() : null,
  }));

  const availableIds = new Set(courses.map((course) => course.courseId));
  const unavailableIds = context.originCourseIds.filter(
    (id) => !availableIds.has(id),
  );

  // An institutional edition says nothing about membership in this plan.
  // Keep the choice unclassified when its plan or identity is unknown.
  const knownScope =
    accreditedPlanIds.length > 0 &&
    (context.studyPlanId === null || studyPlanCode !== null);
  const [unavailableSummaries, memberships] =
    unavailableIds.length > 0
      ? await Promise.all([
          listCourseSummariesByIds(
            context.institutionId,
            unavailableIds,
            context.academicYear,
          ),
          Promise.all(
            knownScope
              ? accreditedPlanIds.map((id) => listPlanCourses(id))
              : [],
          ),
        ])
      : [[], []];
  const inPlan = new Set(memberships.flat().map((row) => row.course.id));
  const summaryById = new Map(
    unavailableSummaries.map((item) => [item.courseId, item]),
  );

  const unavailableCourses: UnavailableSelectedCourse[] = unavailableIds.map(
    (id) => {
      const found = summaryById.get(id);
      return {
        courseId: id,
        code: found?.code ?? null,
        title: found?.title ?? null,
        outsidePlan: knownScope && found !== undefined && !inPlan.has(id),
        creditsValue: null,
        creditsSystem: null,
      };
    },
  );

  return (
    <OriginCoursesSelector
      institutionId={context.institutionId}
      degreeId={context.degreeId}
      institutionName={degree?.institution.name ?? null}
      degreeName={degree?.name ?? null}
      studyPlanCode={studyPlanCode}
      initialSelection={context.originCourseIds}
      initialUpdatedAt={context.updatedAt.toISOString()}
      courses={courses}
      unavailableCourses={unavailableCourses}
    />
  );
}
