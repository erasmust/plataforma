import { isDeepStrictEqual } from "node:util";
import type { EditionSnapshotRecord } from "@ea/catalog";
import { isCanonicalAcademicYear } from "@ea/institutions";
import {
  createIndexedOfferConditionsVerifier,
  type OfferConditionReview,
} from "./offer-conditions.ts";
import {
  type OfferReference,
  type OfferScope,
  type OfferScopeData,
  offerScopeKey,
  resolveEditionLink,
} from "./offer-scope.ts";
import {
  type AssertionEvidenceRef,
  type CaptureIndex,
  indexCaptures,
  isSafeCitationText,
  lookupUniqueCapture,
  type PublicSourceCaptureRecord,
  type PublicSourceFragment,
  safeIdentifier,
  verifyIndexedAssertion,
} from "./reviewed-assertion.ts";

const versionFields = [
  "editionId",
  "courseId",
  "institutionId",
  "academicYear",
  "periodNormalized",
  "code",
  "title",
  "status",
  "publishedAt",
  "sourceUrl",
  "extractionId",
  "fieldFragmentRefs",
] as const;
type GuideVersion = Pick<EditionSnapshotRecord, (typeof versionFields)[number]>;

// Closed formats for the synthetic trial only. A review cannot define new ones.
const trialCodeLabels = ["Código", "Clave"] as const;
type GuideCitation = AssertionEvidenceRef & {
  codeLabel?: (typeof trialCodeLabels)[number];
};

// Read the publication and its replacement independently of the candidates.
// A missing successor in a selection says nothing about current publication.
type Publication = {
  version: GuideVersion;
  supersededByEditionId: string | null;
  citation: GuideCitation | null;
};

// Editorial decision for this specific version of both the offer and the guide.
type LinkReview = {
  reference: OfferReference;
  courseId: string;
  editionId: string;
  guideExtractionId: string;
  citation: AssertionEvidenceRef | null;
};

export type OfferEditionData = {
  conditions: readonly OfferConditionReview[];
  captures: readonly PublicSourceCaptureRecord[];
  editions: readonly GuideVersion[];
  publications: readonly Publication[];
  links: readonly LinkReview[];
};

function pending<T extends string>(reason: T) {
  return { status: "not_analyzed", reason } as const;
}

function uniqueBy<T>(rows: readonly T[], keyOf: (row: T) => string) {
  const index = new Map<string, T | null>();
  for (const row of rows) {
    const key = keyOf(row);
    index.set(key, index.has(key) ? null : row);
  }
  return index;
}

function courseYear({ version }: Publication) {
  return JSON.stringify([version.courseId.toLowerCase(), version.academicYear]);
}

function linkKey(scope: OfferScope, id: string) {
  return JSON.stringify([offerScopeKey(scope), id.toLowerCase()]);
}

function declaration({ reference, citation }: LinkReview) {
  return JSON.stringify([
    offerScopeKey(reference.scope),
    citation?.sourceQuote,
  ]);
}

function ownsFragments(
  version: GuideVersion,
  citation: GuideCitation,
  index: CaptureIndex,
) {
  for (const [field, ids] of Object.entries(version.fieldFragmentRefs)) {
    if (!ids.length || new Set(ids).size !== ids.length) return false;
    for (const id of ids) {
      const match = index.byFragment.get(id.toLowerCase());
      if (
        !match ||
        match.record.extractionId !== version.extractionId ||
        match.fragment.id !== id ||
        match.fragment.field !== field
      )
        return false;
      if (
        (field === "code" || field === "title") &&
        !matchesGuideValue(version, field, match.fragment, citation)
      )
        return false;
    }
  }
  return true;
}

function matchesGuideValue(
  version: GuideVersion,
  field: "title" | "code",
  fragment: PublicSourceFragment,
  citation: GuideCitation,
) {
  const value = version[field];
  if (!safeIdentifier(fragment.id) || !isSafeCitationText(value)) return false;
  if (fragment.text === value) return true;
  // Corroboration must fit a trial format. Citing it also requires the
  // review to name that exact format.
  return (
    field === "code" &&
    trialCodeLabels.some(
      (label) =>
        (fragment.id !== citation.fragmentId || citation.codeLabel === label) &&
        fragment.text === `${label} ${value}.`,
    )
  );
}

function validGuideYear({ academicYear }: GuideVersion) {
  return (
    typeof academicYear === "string" && isCanonicalAcademicYear(academicYear)
  );
}

function checkPublication(
  publication: Publication,
  candidate: GuideVersion | null | undefined,
  index: CaptureIndex,
) {
  const { version, citation } = publication;
  // An owner may be outside the selection. A supplied candidate must be
  // unique and match the entire published version, even for another year.
  if (
    !validGuideYear(version) ||
    candidate === null ||
    (candidate &&
      versionFields.some(
        (key) => !isDeepStrictEqual(version[key], candidate[key]),
      ))
  )
    return pending("guide_edition_mismatch");
  if (
    version.status !== "published" ||
    !(version.publishedAt instanceof Date) ||
    !Number.isFinite(version.publishedAt.getTime()) ||
    !safeIdentifier(version.courseId) ||
    !safeIdentifier(version.editionId)
  )
    return pending("guide_edition_mismatch");
  if (publication.supersededByEditionId !== null)
    return pending("superseded_edition");
  if (!citation) return pending("missing_guide_citation");
  if (
    citation.extractionId !== version.extractionId ||
    citation.sourceUrl !== version.sourceUrl
  )
    return pending("guide_source_mismatch");
  const result = verifyIndexedAssertion(citation, index, [
    version.institutionId,
  ]);
  if (result.status !== "accredited") return pending(result.reason);
  // The latest review can postdate publication, the extraction cannot.
  const capture = lookupUniqueCapture(version.extractionId, index);
  if (!capture.ok || capture.record.extractedAt > version.publishedAt)
    return pending("guide_source_mismatch");
  const field = result.citation.fragmentField;
  if (
    (field !== "code" && field !== "title") ||
    !version.fieldFragmentRefs[field]?.includes(citation.fragmentId) ||
    !ownsFragments(version, citation, index)
  )
    return pending("guide_fragment_mismatch");
  return { ...result, record: capture.record };
}

function indexGuideOwners(publications: readonly Publication[]) {
  const owners = new Map<string, Publication | null>();
  for (const publication of publications) {
    const { code, title } = publication.version.fieldFragmentRefs;
    const ids = new Set([...(code ?? []), ...(title ?? [])]);
    if (publication.citation) ids.add(publication.citation.fragmentId);
    for (const id of ids) {
      owners.set(id, owners.has(id) ? null : publication);
    }
  }
  return owners;
}

function indexEditions(data: OfferEditionData, index: CaptureIndex) {
  const editions = uniqueBy(structuredClone(data.editions), (e) =>
    e.editionId.toLowerCase(),
  );
  const publications = structuredClone(data.publications);
  const published = uniqueBy(publications, (p) =>
    p.version.editionId.toLowerCase(),
  );
  const current = uniqueBy(
    publications.filter(
      (p) =>
        p.version.status === "published" && p.supersededByEditionId === null,
    ),
    courseYear,
  );
  const byFragment = indexGuideOwners(publications);
  const coverage = new Map<string, boolean>();

  // Both fields must be accounted for, even outside the selection. Repeated
  // fragments may belong to one publication, never to competing versions.
  function coversIdentity(
    record: PublicSourceCaptureRecord,
    checked: Publication,
  ) {
    const cached = coverage.get(record.extractionId);
    if (cached !== undefined) return cached;
    const ownersByCourseYear = new Map<string, Publication>();
    const complete = record.fragments.every((fragment) => {
      if (fragment.field !== "code" && fragment.field !== "title") return true;
      const owner = byFragment.get(fragment.id);
      if (!owner) return false;
      const { version } = owner;
      const key = courseYear(owner);
      const previous = ownersByCourseYear.get(key);
      if (previous) return previous === owner;
      const id = version.editionId.toLowerCase();
      if (
        published.get(id) !== owner ||
        current.get(key) !== owner ||
        (owner !== checked &&
          checkPublication(owner, editions.get(id), index).status !==
            "accredited")
      )
        return false;
      ownersByCourseYear.set(key, owner);
      return true;
    });
    coverage.set(record.extractionId, complete);
    return complete;
  }

  const links = structuredClone(data.links);
  return {
    coversIdentity,
    editions,
    published,
    current,
    byEdition: uniqueBy(links, (l) => linkKey(l.reference.scope, l.editionId)),
    byDeclaration: uniqueBy(links, declaration),
  };
}

type Conditions = Parameters<typeof resolveEditionLink>[0];

function checkLink(
  offer: Conditions,
  edition: GuideVersion,
  rows: ReturnType<typeof indexEditions>,
  index: CaptureIndex,
) {
  const { scope, revision } = offer.reference;
  const link = rows.byEdition.get(linkKey(scope, edition.editionId));
  if (link === null) return pending("ambiguous_link");
  // Fold case only to detect collisions. Even a year warning needs an exact link.
  if (
    !link ||
    link.editionId !== edition.editionId ||
    offerScopeKey(link.reference.scope) !== offerScopeKey(scope)
  )
    return pending("missing_link");
  if (
    link.reference.revision !== revision ||
    link.courseId !== edition.courseId ||
    link.guideExtractionId !== edition.extractionId
  )
    return pending("link_version_mismatch");
  if (!link.citation) return pending("missing_link_citation");
  if (!rows.byDeclaration.get(declaration(link)))
    return pending("ambiguous_link");
  const assertion = verifyIndexedAssertion(link.citation, index, [
    scope.originInstitutionId,
    scope.destinationInstitutionId,
  ]);
  if (assertion.status !== "accredited") return pending(assertion.reason);
  const linked = resolveEditionLink(offer, edition, [
    {
      scope: link.reference.scope,
      editionId: link.editionId,
      evidence: { ...link.citation, public: true, excerpt: assertion.excerpt },
    },
  ]);
  return linked.status === "accredited" ||
    linked.reason === "guide_year_mismatch"
    ? { ...linked, citation: assertion.citation }
    : linked;
}

function resolveEdition(
  offer: Conditions,
  editionId: string,
  rows: ReturnType<typeof indexEditions>,
  index: CaptureIndex,
) {
  const id = editionId.toLowerCase();
  const edition = rows.editions.get(id);
  if (edition === null) return pending("ambiguous_edition");
  if (!edition || edition.editionId !== editionId || !safeIdentifier(editionId))
    return pending("missing_edition");
  const linked = checkLink(offer, edition, rows, index);
  if (linked.status !== "accredited" && linked.reason !== "guide_year_mismatch")
    return linked;
  if (
    !validGuideYear(edition) ||
    edition.institutionId !== offer.reference.scope.destinationInstitutionId
  )
    return pending("guide_edition_mismatch");
  const publication = rows.published.get(id);
  if (publication === null) return pending("ambiguous_publication");
  if (!publication) return pending("missing_publication");
  if (rows.current.get(courseYear(publication)) === null)
    return pending("ambiguous_publication");
  const guide = checkPublication(publication, edition, index);
  if (guide.status !== "accredited") return guide;
  if (!rows.coversIdentity(guide.record, publication))
    return pending("guide_fragment_mismatch");
  if (linked.status !== "accredited")
    return { ...linked, guideCitation: guide.citation };
  return {
    ...linked,
    reference: structuredClone(linked.reference),
    courseId: edition.courseId,
    guideCitation: guide.citation,
  };
}

export function createOfferEditionVerifier(data: OfferEditionData) {
  const index = indexCaptures(data.captures);
  const verify = createIndexedOfferConditionsVerifier(data.conditions, index);
  const rows = indexEditions(data, index);
  return (scope: OfferScope, current: Omit<OfferScopeData, "claims">) => {
    const offer = verify(scope, current);
    if (offer.status !== "accredited") return offer;
    return {
      status: "ready",
      reference: structuredClone(offer.reference),
      citations: offer.citations,
      resolve: (editionId: string) =>
        resolveEdition(offer, editionId, rows, index),
    } as const;
  };
}
