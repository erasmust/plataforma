import { formatDetailedPlanValidity } from "../plan-validity";

export type ReviewPlanOption = {
  id: string;
  code: string;
  degreeName: string;
  centreName: string | null;
  validFrom: string | null;
  validUntil: string | null;
  validAcademicYear: string | null;
  sourceUrl: string | null;
  sourceQuote: string | null;
};

export type ReviewPlanLabelFormatter = {
  planOption: (values: {
    code: string;
    degree: string;
    centre: string;
    validity: string;
  }) => string;
  planCentreUnknown: string;
  planValidityFrom: (from: string) => string;
  planValidityRange: (from: string, until: string) => string;
  planValidityAcademicYear: (academicYear: string) => string;
  planValidityUnknown: string;
  planOptionWithId: (label: string, id: string) => string;
};

export function formatReviewPlanChoices(
  plans: readonly ReviewPlanOption[],
  labels: ReviewPlanLabelFormatter,
): (ReviewPlanOption & { displayLabel: string })[] {
  const labelCounts = new Map<string, number>();
  const computed = plans.map((plan) => {
    const label = labels.planOption({
      code: plan.code,
      degree: plan.degreeName,
      centre: plan.centreName ?? labels.planCentreUnknown,
      validity: formatDetailedPlanValidity(plan, {
        from: labels.planValidityFrom,
        range: labels.planValidityRange,
        academicYear: labels.planValidityAcademicYear,
        unknown: labels.planValidityUnknown,
      }),
    });
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
    return { ...plan, label };
  });

  return computed.map(({ label, ...plan }) => ({
    ...plan,
    displayLabel:
      (labelCounts.get(label) ?? 0) > 1
        ? labels.planOptionWithId(label, plan.id)
        : label,
  }));
}
