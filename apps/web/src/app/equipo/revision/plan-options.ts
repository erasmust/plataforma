import type { EntryRecord } from "@ea/institutions";
import { resolvePlanValidity } from "../plan-validity";
import { publicSourceLink } from "../source-link";
import type { ReviewPlanOption } from "./plan-choices";

export function selectReviewPlans({
  institutionId,
  centres,
  degrees,
  plans,
}: {
  institutionId: string;
  centres: readonly EntryRecord[];
  degrees: readonly EntryRecord[];
  plans: readonly EntryRecord[];
}): ReviewPlanOption[] {
  const centreNames = new Map(
    centres
      .filter((centre) => centre.institutionId === institutionId)
      .map(({ id, name }) => [id, name]),
  );
  const degreeById = new Map(
    degrees
      .filter((degree) => degree.institutionId === institutionId)
      .map((degree) => [degree.id, degree]),
  );

  // A superseded version can never be published, so it is not an option.
  const previousIds = new Set(plans.map(({ previousId }) => previousId));

  return plans
    .filter(({ id }) => !previousIds.has(id))
    .flatMap(
      ({
        id,
        degreeId,
        code,
        validFrom,
        validUntil,
        validAcademicYear,
        sourceUrl,
        sourceQuote,
      }) => {
        const degree = degreeId ? degreeById.get(degreeId) : undefined;
        const resolved = resolvePlanValidity({
          validFrom,
          validUntil,
          validAcademicYear,
        });
        if (!degree?.name || !code || resolved.mode === "unknown") return [];
        return [
          {
            id,
            code,
            degreeName: degree.name,
            centreName: centreNames.get(degree.centreId ?? "") ?? null,
            validFrom: resolved.mode === "dates" ? resolved.validFrom : null,
            validUntil: resolved.mode === "dates" ? resolved.validUntil : null,
            validAcademicYear:
              resolved.mode === "academicYear"
                ? resolved.validAcademicYear
                : null,
            sourceUrl: publicSourceLink(sourceUrl ?? null),
            sourceQuote: sourceQuote ?? null,
          },
        ];
      },
    )
    .sort(
      (a, b) =>
        a.degreeName.localeCompare(b.degreeName, "es") ||
        a.code.localeCompare(b.code, "es") ||
        (a.validFrom ?? a.validAcademicYear ?? "").localeCompare(
          b.validFrom ?? b.validAcademicYear ?? "",
        ) ||
        Number(a.validAcademicYear !== null) -
          Number(b.validAcademicYear !== null) ||
        (a.centreName ?? "").localeCompare(b.centreName ?? "", "es") ||
        (a.validUntil ?? "").localeCompare(b.validUntil ?? "") ||
        a.id.localeCompare(b.id),
    );
}
