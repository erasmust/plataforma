import { createHash } from "node:crypto";
import type { EditionSnapshotRecord } from "@ea/catalog";
import type { OfferDetail } from "@ea/institutions";
import { assertHttpUrl, InvalidSourceUrlError } from "@ea/sources";
import { z } from "zod";
import type { StudentContextRecord } from "./student-context.ts";

// Extend the placement identity in core without depending on the web app.
// Never repair padding, invisible identifiers or an unknown period into a match.
const identifier = z
  .string()
  .regex(/[\p{L}\p{N}]/u)
  .refine(
    (id) =>
      id === id.trim() &&
      !/[@\p{Default_Ignorable_Code_Point}\p{C}\p{Zl}\p{Zp}\u2800]/u.test(id),
  );
const scopeSchema = z.object({
  offerId: identifier,
  destinationInstitutionId: identifier,
  siteType: z.enum(["campus", "centre"]),
  siteId: identifier,
  originInstitutionId: identifier,
  degreeId: identifier,
  academicYear: z
    .string()
    .regex(/^[1-9]\d{3}-\d{2}$/)
    .refine(
      (year) => (Number(year.slice(0, 4)) + 1) % 100 === Number(year.slice(5)),
    ),
  period: z.enum(["S1", "S2"]),
});
export type OfferScope = Readonly<z.infer<typeof scopeSchema>>;
export type OfferReference = Readonly<{ scope: OfferScope; revision: string }>;

const institutionUuid = z.guid();

// UUID aliases can rule out a pair, never establish a positive match.
export function sameOfferInstitution({
  originInstitutionId,
  destinationInstitutionId,
}: Pick<OfferScope, "originInstitutionId" | "destinationInstitutionId">) {
  return (
    originInstitutionId === destinationInstitutionId ||
    (institutionUuid.safeParse(originInstitutionId).success &&
      institutionUuid.safeParse(destinationInstitutionId).success &&
      originInstitutionId.toLowerCase() ===
        destinationInstitutionId.toLowerCase())
  );
}

export function offerScopeKey(scope: OfferScope) {
  const parsed = scopeSchema.safeParse(scope);
  if (!parsed.success) return null;
  const s = parsed.data;
  return JSON.stringify([
    s.offerId,
    s.destinationInstitutionId,
    s.siteType,
    s.siteId,
    s.originInstitutionId,
    s.degreeId,
    s.academicYear,
    s.period,
  ]);
}

// Server-side attestations only. Public access and semantic review are
// established upstream for the specific assertion, never by URL syntax alone.
type Evidence = {
  public: boolean;
  reviewed: boolean;
  sourceUrl: string;
  sourceQuote: string;
  excerpt: string;
};
type ScopeClaim = { scope: OfferScope; evidence: Evidence };
type EditionLink = ScopeClaim & { editionId: string };
type Edition = Pick<
  EditionSnapshotRecord,
  "editionId" | "institutionId" | "academicYear" | "periodNormalized" | "status"
>;
export type OfferScopeData = {
  context: Pick<
    StudentContextRecord,
    "institutionId" | "degreeId" | "academicYear" | "period"
  > | null;
  offers: readonly OfferDetail[];
  claims: readonly (ScopeClaim & { editionId?: never })[];
  asOf: string;
};

function usableSource(sourceUrl: string, sourceQuote: string) {
  if (
    typeof sourceQuote !== "string" ||
    sourceQuote.includes("@") ||
    !/(?!\p{Default_Ignorable_Code_Point})[\p{L}\p{N}]/u.test(sourceQuote) ||
    typeof sourceUrl !== "string" ||
    !/^https?:\/\//i.test(sourceUrl) ||
    /[\s\\\p{C}]/u.test(sourceUrl)
  )
    return false;
  try {
    assertHttpUrl(sourceUrl);
    return !/[@\\\p{Default_Ignorable_Code_Point}\p{C}\u2800]|%40/iu.test(
      decodeURIComponent(sourceUrl),
    );
  } catch (error) {
    if (error instanceof InvalidSourceUrlError || error instanceof URIError)
      return false;
    throw error;
  }
}

function literalCitation(evidence: Evidence) {
  if (evidence?.public !== true || evidence.reviewed !== true) return null;
  const { sourceUrl, sourceQuote, excerpt } = evidence;
  if (
    !usableSource(sourceUrl, sourceQuote) ||
    typeof excerpt !== "string" ||
    !excerpt.includes(sourceQuote)
  )
    return null;
  return { sourceUrl, sourceQuote };
}

const date = z.iso.date();
function validRange(start: string | null, end: string | null) {
  return (
    (start === null || date.safeParse(start).success) &&
    (end === null || date.safeParse(end).success) &&
    (start === null || end === null || start <= end)
  );
}

// Only the agreement and the application closing date limit availability.
// Other procedures can have earlier deadlines unrelated to applying.
function availability(offer: OfferDetail, asOf: string) {
  const {
    agreementValidFrom: from,
    agreementValidUntil: until,
    applicationOpensAt,
    applicationClosesAt,
    callDeadlines,
  } = offer;
  if (
    !date.safeParse(asOf).success ||
    !from ||
    !validRange(from, until) ||
    !validRange(applicationOpensAt, applicationClosesAt) ||
    callDeadlines.some((d) => !validRange(d.startsAt, d.endsAt))
  )
    return "invalid_date";
  if (asOf < from) return "not_yet_valid";
  if (
    (until && asOf > until) ||
    (applicationClosesAt && asOf > applicationClosesAt)
  )
    return "expired";
  return null;
}

// These fields detect changes only. They are not projected as verified facts.
function revision(
  o: OfferDetail,
  citation: Pick<Evidence, "sourceUrl" | "sourceQuote">,
) {
  const deadlines = o.callDeadlines
    .map((d) =>
      JSON.stringify([
        d.key,
        d.label,
        d.startsAt,
        d.endsAt,
        d.sourceUrl,
        d.sourceQuote,
      ]),
    )
    .sort();
  return createHash("sha256")
    .update(
      JSON.stringify([
        o.programmeId,
        o.programmeCode,
        o.programmeName,
        o.callId,
        o.callTitle,
        o.agreementId,
        o.destinationInstitutionCode,
        o.destinationInstitutionName,
        o.destinationInstitutionCountry,
        o.destinationCentreId,
        o.destinationCentreName,
        o.agreementCode,
        o.iscedCode,
        o.agreementValidFrom,
        o.agreementValidUntil,
        o.places,
        o.months,
        o.level,
        o.languages.toSorted(),
        o.languageRequirement,
        o.notes,
        o.applicationOpensAt,
        o.applicationClosesAt,
        deadlines,
        o.sourceUrl,
        o.sourceQuote,
        o.agreementSourceUrl,
        o.agreementSourceQuote,
        o.callSourceUrl,
        o.callSourceQuote,
        citation.sourceUrl,
        citation.sourceQuote,
      ]),
    )
    .digest("hex");
}

function unavailable<T extends string>(reason: T) {
  return { status: "not_analyzed", reason } as const;
}

/** Resolve a selector only against server records, before filtering the batch. */
export function resolveOfferScope(
  selector: OfferScope,
  { context, offers, claims, asOf }: OfferScopeData,
) {
  const key = offerScopeKey(selector);
  if (!key) return unavailable("invalid_scope");
  if (
    !context ||
    context.institutionId !== selector.originInstitutionId ||
    context.degreeId !== selector.degreeId ||
    context.academicYear !== selector.academicYear ||
    context.period !== selector.period
  )
    return unavailable("context_changed");

  const rows = offers.filter((o) => o.id === selector.offerId);
  const [offer] = rows;
  if (!offer) return unavailable("unavailable");
  if (rows.length !== 1) return unavailable("ambiguous_offer");
  if (
    offer.originInstitutionId !== selector.originInstitutionId ||
    offer.degreeId !== selector.degreeId ||
    offer.academicYear !== selector.academicYear ||
    offer.destinationInstitutionId !== selector.destinationInstitutionId ||
    (selector.siteType === "centre" &&
      offer.destinationCentreId !== selector.siteId)
  )
    return unavailable("scope_mismatch");
  if (
    !usableSource(offer.sourceUrl, offer.sourceQuote) ||
    !usableSource(offer.agreementSourceUrl, offer.agreementSourceQuote) ||
    !usableSource(offer.callSourceUrl, offer.callSourceQuote) ||
    !offer.callDeadlines.every((d) => usableSource(d.sourceUrl, d.sourceQuote))
  )
    return unavailable("invalid_offer_source");
  const matches = claims.filter(
    (claim) =>
      claim.editionId === undefined && offerScopeKey(claim.scope) === key,
  );
  const [claim] = matches;
  if (!claim) return unavailable("missing_scope");
  if (matches.length !== 1) return unavailable("ambiguous_scope");
  const citation = literalCitation(claim.evidence);
  if (!citation) return unavailable("invalid_scope_evidence");

  const reason = availability(offer, asOf);
  if (reason) return unavailable(reason);
  const reference: OfferReference = {
    scope: scopeSchema.parse(claim.scope),
    revision: revision(offer, citation),
  };
  return { status: "accredited", reference, citation } as const;
}

type AccreditedOffer = Extract<
  ReturnType<typeof resolveOfferScope>,
  { status: "accredited" }
>;

export function resolveEditionLink(
  { reference }: AccreditedOffer,
  edition: Edition,
  links: readonly EditionLink[],
) {
  const { scope } = reference;
  const { editionId, academicYear: guideYear } = edition;
  if (guideYear !== scope.academicYear)
    return { ...unavailable("guide_year_mismatch"), guideYear };
  if (
    edition.status !== "published" ||
    !identifier.safeParse(editionId).success ||
    edition.institutionId !== scope.destinationInstitutionId ||
    edition.periodNormalized !== scope.period
  )
    return unavailable("edition_mismatch");
  const key = offerScopeKey(scope);
  if (!key) return unavailable("invalid_scope");
  const matches = links.filter(
    (link) => link.editionId === editionId && offerScopeKey(link.scope) === key,
  );
  const [link] = matches;
  if (!link) return unavailable("missing_link");
  if (matches.length !== 1) return unavailable("ambiguous_link");
  const citation = literalCitation(link.evidence);
  if (!citation) return unavailable("invalid_link_evidence");
  return {
    status: "accredited",
    editionId,
    guideYear,
    reference,
    citation,
  } as const;
}

/** #421 retains the original even when an exact current match is unavailable. */
export function reviewOfferReference(
  original: OfferReference,
  data: OfferScopeData,
) {
  const current = resolveOfferScope(original.scope, data);
  if (current.status === "not_analyzed")
    return { original, reason: current.reason };
  return {
    original,
    reason: current.reference.revision === original.revision ? null : "changed",
  } as const;
}
