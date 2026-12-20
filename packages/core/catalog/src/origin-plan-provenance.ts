import { ORIGIN_PLAN_RELATIONS, type OriginPlanRelation } from "@ea/sources";

type Evidence = { url: string; quote: string };

export type OriginPlanProvenance = {
  method: OriginPlanRelation;
  evidence: Evidence;
  variantLabel: string | null;
};

/** A missing method is never inferred: plans from older manifests stay unknown. */
export function originPlanProvenance(plan: {
  relation?: OriginPlanRelation | undefined;
  variantLabel?: string | null | undefined;
  evidence: Evidence;
}): OriginPlanProvenance {
  return {
    method: plan.relation ?? "unknown",
    evidence: { url: plan.evidence.url, quote: plan.evidence.quote },
    variantLabel: plan.variantLabel ?? null,
  };
}

/**
 * Counts each method on its own, so selector hypotheses and undetermined
 * plans are never added to the accredited itinerary links (#347, D31).
 */
export function summarizeOriginPlanProvenance(
  plans: readonly {
    provenance: Pick<OriginPlanProvenance, "method">;
    studyPlanId: string | null;
  }[],
) {
  return Object.fromEntries(
    ORIGIN_PLAN_RELATIONS.map((method) => {
      const group = plans.filter((plan) => plan.provenance.method === method);
      return [
        method,
        {
          plans: group.length,
          boundToStudyPlan: group.filter((plan) => plan.studyPlanId !== null)
            .length,
        },
      ];
    }),
  ) as Record<OriginPlanRelation, { plans: number; boundToStudyPlan: number }>;
}
