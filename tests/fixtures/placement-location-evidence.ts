import { z } from "zod";
import type { PlacementScope } from "../../apps/web/src/app/estudiante/placement.ts";
import {
  type OfferScope,
  offerScopeKey,
} from "../../packages/core/mobility/src/offer-scope.ts";
import {
  type AssertionEvidenceRef,
  indexCaptures,
  isSafeCitationText,
  type PublicSourceCaptureRecord,
  safeIdentifier,
  verifyIndexedAssertion,
} from "../../packages/core/mobility/src/reviewed-assertion.ts";
import type { CampusLocation } from "./placement-map.ts";

// Simulation only. The batch supplies independently accredited offer scopes.
// A reviewed synthetic fragment attests one fact at one physical site.
type Site = Pick<
  OfferScope,
  "destinationInstitutionId" | "siteType" | "siteId"
>;
export type ListedOffer =
  | OfferScope
  | (Omit<OfferScope, "siteType" | "siteId"> & {
      siteType: null;
      siteId: null;
    });
type Fact =
  | { field: "city"; cityId: string; label: string }
  | { field: "point"; cityId: string; x: number; y: number };
export type LocationSource = {
  site: Site;
  fact: Fact;
  capture: PublicSourceCaptureRecord;
  attribution: string;
  licence: string;
  reuseReviewed: boolean;
};

export type LocationEvent = {
  site: Site;
  field: Fact["field"];
  effectiveAt: number;
  validUntil?: number;
  evidence: AssertionEvidenceRef | null; // null withdraws this fact, not the offer.
};

export type LocationSnapshot = {
  asOf: number;
  events: readonly LocationEvent[];
  sources: readonly LocationSource[];
};

function sameSite(a: Site, b: Site) {
  return (
    a.destinationInstitutionId === b.destinationInstitutionId &&
    a.siteType === b.siteType &&
    a.siteId === b.siteId
  );
}

// A synthetic publication applies from its first millisecond up to (but
// excluding) its expiry. Check evidence only after resolving replacements.
function currentEvent(history: readonly LocationEvent[], asOf: number) {
  if (
    !Number.isSafeInteger(asOf) ||
    history.some((event) => !Number.isSafeInteger(event.effectiveAt))
  )
    return "invalid";
  const [latest, previous] = history
    .filter((event) => event.effectiveAt <= asOf)
    .sort((a, b) => b.effectiveAt - a.effectiveAt);
  if (!latest) return "missing";
  if (previous?.effectiveAt === latest.effectiveAt) return "ambiguous";
  if (!latest.evidence) return "withdrawn";
  if (latest.validUntil !== undefined) {
    if (
      !Number.isSafeInteger(latest.validUntil) ||
      latest.validUntil <= latest.effectiveAt
    )
      return "invalid";
    if (asOf >= latest.validUntil) return "expired";
  }
  return { evidence: latest.evidence, effectiveAt: latest.effectiveAt };
}

function validFact(fact: Fact) {
  if (!safeIdentifier(fact.cityId)) return false;
  return fact.field === "city"
    ? isSafeCitationText(fact.label)
    : Number.isFinite(fact.x) && Number.isFinite(fact.y);
}

const uuid = z.uuid();

// Only UUIDs have case-insensitive identity. Preserve opaque fixture IDs
// and the original spelling in the citation.
function sourceKey(id: string) {
  return uuid.safeParse(id).success ? id.toLowerCase() : id;
}

function reader({ asOf, events, sources }: LocationSnapshot) {
  const captures = indexCaptures(sources.map((source) => source.capture));
  const byExtraction = new Map(
    sources.map((source) => [source.capture.extractionId, source]),
  );
  const inactive = new Set(
    sources
      .filter(({ capture }) => capture.sourceStatus !== "active")
      .map(({ capture }) => sourceKey(capture.sourceId)),
  );
  function read(site: Site, field: Fact["field"]) {
    const history = events.filter(
      (event) => sameSite(event.site, site) && event.field === field,
    );
    const latest = currentEvent(history, asOf);
    if (typeof latest === "string")
      return { warning: `${latest}_${field}` } as const;

    const verified = verifyIndexedAssertion(latest.evidence, captures, [
      site.destinationInstitutionId,
    ]);
    if (verified.status !== "accredited")
      return { warning: `invalid_${field}` } as const;
    const { citation } = verified;
    // The verifier requires a unique extraction. Keep the licence and the
    // reviewed value bound to that same capture, independently of event order.
    const source = byExtraction.get(citation.extractionId);
    if (
      !source ||
      inactive.has(sourceKey(citation.sourceId)) ||
      !sameSite(source.site, site) ||
      source.fact.field !== field ||
      citation.fragmentField !== field ||
      source.capture.fragments.length !== 1 ||
      citation.reviewDecidedAt.getTime() > latest.effectiveAt ||
      !validFact(source.fact) ||
      source.reuseReviewed !== true ||
      !isSafeCitationText(source.licence) ||
      !isSafeCitationText(source.attribution)
    )
      return { warning: `invalid_${field}` } as const;
    const { fact, attribution, licence } = source;
    return {
      warning: null,
      fact: { ...fact },
      citation,
      attribution,
      licence,
    } as const;
  }
  return read;
}

// The old grid has no origin, degree or site type. Use its opaque offer slot
// for the full stable D39 key and keep the original scope on the list row.
export function mapScope(scope: ListedOffer): PlacementScope {
  return {
    offerId: scope.siteType === null ? "" : (offerScopeKey(scope) ?? ""),
    destinationInstitutionId: scope.destinationInstitutionId,
    campusId: scope.siteType === "campus" ? scope.siteId : "",
    academicYear: scope.academicYear,
    period: scope.period,
  };
}

export function projectLocations(
  scopes: readonly ListedOffer[],
  snapshot: LocationSnapshot,
) {
  const read = reader(snapshot);
  const rows = scopes.map((scope) => ({
    scope: { ...scope },
    placement: mapScope(scope),
  }));
  const counts = new Map<string, number>();
  for (const { placement } of rows) {
    const key = placement.offerId;
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return rows.map(({ scope, placement }) =>
    projectOffer(scope, placement, counts.get(placement.offerId), read),
  );
}

function projectOffer(
  scope: ListedOffer,
  placement: PlacementScope,
  occurrences: number | undefined,
  read: ReturnType<typeof reader>,
) {
  const empty = {
    scope,
    offer: { ...placement, city: "" },
    city: null,
    point: null,
    location: null,
  };
  if (scope.siteType === null) return { ...empty, warning: "no_site" };
  if (!placement.offerId) return { ...empty, warning: "invalid_scope" };
  if (occurrences !== 1) return { ...empty, warning: "ambiguous_scope" };
  if (scope.siteType !== "campus") return { ...empty, warning: "no_campus" };

  const city = read(scope, "city");
  if (city.warning) return { ...empty, warning: city.warning };
  if (city.fact.field !== "city") return { ...empty, warning: "invalid_city" };
  const offer = { ...placement, city: city.fact.label };
  const locatedCity = { ...empty, city, offer };
  const point = read(scope, "point");
  if (point.warning) return { ...locatedCity, warning: point.warning };
  if (point.fact.field !== "point" || point.fact.cityId !== city.fact.cityId)
    return { ...locatedCity, warning: "invalid_point" };
  const location: CampusLocation = {
    ...offer,
    x: point.fact.x,
    y: point.fact.y,
    attribution: point.attribution,
    sourceUrl: point.citation.sourceUrl,
    sourceQuote: point.citation.sourceQuote,
  };
  return { scope, offer, location, city, point, warning: null };
}
