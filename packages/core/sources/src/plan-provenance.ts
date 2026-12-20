/**
 * How an origin inventory linked a portal plan to an official degree page
 * (I1-17, #347, D31). Only `official_itinerary` is an accredited link:
 * `portal_variant` is a title-based hypothesis and `unknown` marks receipts or
 * manifests that predate this field.
 */
export const ORIGIN_PLAN_RELATIONS = [
  "official_itinerary",
  "portal_variant",
  "unknown",
] as const;

export type OriginPlanRelation = (typeof ORIGIN_PLAN_RELATIONS)[number];
