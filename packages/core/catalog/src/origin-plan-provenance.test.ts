import { expect, it } from "vitest";
import {
  originPlanProvenance,
  summarizeOriginPlanProvenance,
} from "./origin-plan-provenance.ts";

const evidence = {
  url: "https://example.test/grado-ficticio",
  quote: "Itinerario ficticio",
};

it("keeps a missing link method undetermined instead of inferring it", () => {
  expect(originPlanProvenance({ evidence })).toEqual({
    method: "unknown",
    evidence,
    variantLabel: null,
  });
  expect(
    originPlanProvenance({
      evidence: { ...evidence, extra: "dropped" } as typeof evidence,
      relation: "portal_variant",
      variantLabel: "GRADO EN CIENCIA FICTICIA (INGLÉS)",
    }),
  ).toEqual({
    method: "portal_variant",
    evidence,
    variantLabel: "GRADO EN CIENCIA FICTICIA (INGLÉS)",
  });
});

it("never adds selector hypotheses or unknown plans to the accredited links", () => {
  const plan = (
    method: "official_itinerary" | "portal_variant" | "unknown",
    studyPlanId: string | null = null,
  ) => ({ provenance: { method }, studyPlanId });
  expect(
    summarizeOriginPlanProvenance([
      plan("official_itinerary", "plan-a"),
      plan("official_itinerary"),
      plan("portal_variant", "plan-b"),
      plan("portal_variant"),
      plan("portal_variant"),
      plan("unknown"),
    ]),
  ).toEqual({
    official_itinerary: { plans: 2, boundToStudyPlan: 1 },
    portal_variant: { plans: 3, boundToStudyPlan: 1 },
    unknown: { plans: 1, boundToStudyPlan: 0 },
  });
  expect(summarizeOriginPlanProvenance([])).toEqual({
    official_itinerary: { plans: 0, boundToStudyPlan: 0 },
    portal_variant: { plans: 0, boundToStudyPlan: 0 },
    unknown: { plans: 0, boundToStudyPlan: 0 },
  });
});
