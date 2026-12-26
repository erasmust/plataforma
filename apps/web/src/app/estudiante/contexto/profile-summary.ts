import type { useTranslations } from "next-intl";
import { formatAcademicYear } from "../_home/hero";
import {
  type ContextDegreeOption,
  type ContextInstitutionOption,
  type ContextPlanCohortOption,
  type ContextStudyPlanOption,
  type ProfileDraft,
  type ProfileStep,
  resolveAcademicYear,
  resolveLanguages,
} from "./profile-model";

type ProfileSummaryInput = {
  draft: ProfileDraft;
  selectedInstitution?: Pick<ContextInstitutionOption, "name">;
  selectedDegree?: Pick<ContextDegreeOption, "name">;
  selectedPlan?: Pick<ContextStudyPlanOption, "code">;
  selectedCohort?: Pick<ContextPlanCohortOption, "academicYear">;
  t: ReturnType<typeof useTranslations<"StudentContext">>;
};

export function buildProfileSummaryRows({
  draft,
  selectedInstitution,
  selectedDegree,
  selectedPlan,
  selectedCohort,
  t,
}: ProfileSummaryInput): { step: ProfileStep; label: string; value: string }[] {
  const degreeParts = [
    selectedDegree?.name ??
      (draft.degreeId ? t("summaryUnavailableValue") : ""),
    selectedPlan ? t("summaryPlanDetail", { plan: selectedPlan.code }) : null,
    selectedCohort
      ? t("summaryCohortDetail", {
          cohort: formatAcademicYear(selectedCohort.academicYear),
        })
      : null,
  ].filter((part): part is string => Boolean(part));

  const resolvedYear = resolveAcademicYear(draft);
  const resolvedLangs = resolveLanguages(draft);

  return [
    {
      step: 0,
      label: t("stepLabel_institution"),
      value:
        selectedInstitution?.name ??
        (draft.institutionId ? t("summaryUnavailableValue") : ""),
    },
    {
      step: 1,
      label: t("stepLabel_degree"),
      value: degreeParts.join(" · "),
    },
    {
      step: 2,
      label: t("stepLabel_academicYear"),
      value: resolvedYear
        ? formatAcademicYear(resolvedYear)
        : t("academicYearUnknown"),
    },
    {
      step: 3,
      label: t("stepLabel_period"),
      value: draft.period
        ? t("periodOption", { value: draft.period })
        : t("optionalUnselected"),
    },
    {
      step: 4,
      label: t("stepLabel_languages"),
      value:
        resolvedLangs.length > 0
          ? resolvedLangs.join(", ")
          : t("languagesEmpty"),
    },
  ];
}
