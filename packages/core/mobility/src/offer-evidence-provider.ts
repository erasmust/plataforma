import type { EditionSnapshotRecord } from "@ea/catalog";
import { type RuleRecord, ruleParameters } from "@ea/institutions";
import type { OfferEditionData } from "./offer-edition.ts";
import { compareOfferInventories } from "./offer-inventory.ts";
import {
  createOfferRuleEvidenceVerifier,
  type OfferRuleReview,
  type RuleReplacementRead,
} from "./offer-rule-evidence.ts";
import { type OfferReference, offerScopeKey } from "./offer-scope.ts";
import {
  type AssertionEvidenceRef,
  type CaptureIndex,
  indexCaptures,
  lookupUniqueCapture,
  safeIdentifier,
  verifyIndexedAssertion,
} from "./reviewed-assertion.ts";

type Edition = OfferEditionData["editions"][number] &
  Pick<EditionSnapshotRecord, "periodRaw" | "languages">;

// Editorial assertions read independently of the candidate values. In this
// synthetic trial each accepted value is the entire literal fragment.
type TeachingReview = {
  reference: OfferReference;
  editionId: string;
  courseId: string;
  extractionId: string;
  period: AssertionEvidenceRef | null;
  languages: readonly AssertionEvidenceRef[];
};

export type OfferEvidenceData = Omit<OfferEditionData, "editions"> & {
  editions: readonly Edition[];
  teachingReviews: readonly TeachingReview[];
  rules: readonly RuleRecord[];
  ruleReviews: readonly OfferRuleReview[];
  history: RuleReplacementRead | null;
};

type VerifyRule = ReturnType<typeof createOfferRuleEvidenceVerifier>;
type Current = Parameters<VerifyRule>[1];

function pending<T extends string>(reason: T) {
  return { status: "not_analyzed", reason } as const;
}

function unique<T>(rows: readonly T[], keyOf: (row: T) => string) {
  const map = new Map<string, T | null>();
  for (const row of rows) {
    const key = keyOf(row);
    map.set(key, map.has(key) ? null : row);
  }
  return map;
}

function reviewKey(reference: OfferReference, id: string) {
  return JSON.stringify([offerScopeKey(reference.scope), id.toLowerCase()]);
}

function checkField(
  index: CaptureIndex,
  edition: Edition,
  field: "period" | "languages",
  refs: readonly AssertionEvidenceRef[],
  values: readonly string[],
) {
  const ids = edition.fieldFragmentRefs[field];
  if (!ids?.length || !refs.length || !values.length)
    return pending("missing_teaching_evidence");
  const capture = lookupUniqueCapture(edition.extractionId, index);
  if (!capture.ok) return pending(capture.reason);
  // No picking a convenient subset when a second declaration is present.
  if (
    ids.length !== refs.length ||
    new Set(refs.map((r) => r.fragmentId)).size !== ids.length ||
    capture.record.fragments.filter((f) => f.field === field).length !==
      ids.length
  )
    return pending("ambiguous_teaching_evidence");
  const citations = [];
  for (const ref of refs) {
    if (
      ref.extractionId !== edition.extractionId ||
      !ids.includes(ref.fragmentId)
    )
      return pending("teaching_fragment_mismatch");
    const checked = verifyIndexedAssertion(ref, index, [edition.institutionId]);
    if (checked.status !== "accredited") return pending(checked.reason);
    if (checked.citation.fragmentField !== field)
      return pending("teaching_fragment_mismatch");
    citations.push(checked.citation);
  }
  if (
    values.length !== refs.length ||
    new Set(values).size !== values.length ||
    values.some((value, i) => value !== refs[i]?.sourceQuote)
  )
    return pending("teaching_value_mismatch");
  return { status: "accredited", value: [...values], citations } as const;
}

function teachingPeriod(
  index: CaptureIndex,
  edition: Edition,
  review: TeachingReview,
) {
  const term = checkField(
    index,
    edition,
    "period",
    review.period ? [review.period] : [],
    [edition.periodNormalized],
  );
  if (term.status !== "accredited") return term;
  const [citation] = term.citations;
  if (!citation || edition.periodRaw !== edition.periodNormalized)
    return pending("teaching_value_mismatch");
  return {
    status: "accredited",
    value: review.reference.scope.period,
    citation,
  } as const;
}

function teachingLanguages(
  index: CaptureIndex,
  edition: Edition,
  review: TeachingReview,
) {
  const languages = checkField(
    index,
    edition,
    "languages",
    review.languages,
    edition.languages,
  );
  // The trial accepts one literal two-letter code per fragment, never a certificate.
  if (
    languages.status === "accredited" &&
    languages.value.some((v) => !/^[a-z]{2}$/u.test(v))
  )
    return pending("unsupported_language_format");
  return languages;
}

function teachingVerifier(data: OfferEvidenceData) {
  const index = indexCaptures(data.captures);
  const editions = unique(data.editions, (e) => e.editionId);
  const reviews = unique(data.teachingReviews, (r) =>
    reviewKey(r.reference, r.editionId),
  );
  const owners = unique(data.publications, (p) =>
    p.version.extractionId.toLowerCase(),
  );
  return (reference: OfferReference, editionId: string) => {
    const review = reviews.get(reviewKey(reference, editionId));
    if (review === null) return pending("ambiguous_teaching_review");
    if (!review) return pending("missing_teaching_review");
    const edition = editions.get(editionId);
    if (
      !edition ||
      review.editionId !== editionId ||
      review.courseId !== edition.courseId ||
      review.reference.revision !== reference.revision ||
      review.extractionId !== edition.extractionId
    )
      return pending("teaching_version_mismatch");
    // Shared extractions need independent ownership for every teaching fragment.
    if (
      owners.get(edition.extractionId.toLowerCase())?.version.editionId !==
      editionId
    )
      return pending("ambiguous_teaching_evidence");
    return {
      status: "checked",
      period: teachingPeriod(index, edition, review),
      languages: teachingLanguages(index, edition, review),
    } as const;
  };
}

function ruleVerifier(data: OfferEvidenceData, current: Current) {
  const verify = createOfferRuleEvidenceVerifier({
    conditions: data.conditions,
    captures: data.captures,
    reviews: data.ruleReviews,
  });
  const rules = unique(data.rules, (r) => r.id.toLowerCase());
  return ({ scope }: OfferReference) =>
    data.rules.map((rule) => {
      const ruleId = safeIdentifier(rule.id) || null;
      if (!rules.get(rule.id.toLowerCase()))
        return { ...pending("ambiguous_rule"), ruleId };
      const result = verify(scope, current, rule, data.history);
      if (result.status !== "accredited") return { ...result, ruleId };
      const {
        id,
        institutionId,
        degreeId,
        centreId,
        studyPlanId,
        previousId,
        status,
        validFrom,
        validUntil,
        sourceUrl,
        sourceQuote,
      } = rule;
      if (
        (rule.type !== "period" && rule.type !== "language") ||
        (previousId !== null && !safeIdentifier(previousId))
      )
        return { ...pending("unsupported_rule"), ruleId };
      // Project only checked columns. Parsing also detaches nested parameter arrays.
      return {
        ...result,
        rule: {
          id,
          institutionId,
          degreeId,
          centreId,
          studyPlanId,
          previousId,
          status,
          validFrom,
          validUntil,
          sourceUrl,
          sourceQuote,
          ...ruleParameters.parse(rule),
        } satisfies RuleRecord,
      };
    });
}

/**
 * Server-only, one editorial snapshot and one student context per ordered batch.
 * Ready means the offer was checked. It says nothing about completeness,
 * compatibility or visibility. Keep each original request for the later filter.
 */
export function provideOfferEvidence(
  data: OfferEvidenceData,
  requests: Parameters<typeof compareOfferInventories>[1],
  current: Current,
) {
  if (!requests.length) return [];
  const teaching = teachingVerifier(data);
  const rules = ruleVerifier(data, current);
  return compareOfferInventories(data, requests, current).map((offer) => {
    if (offer.status !== "ready") return offer;
    return {
      ...offer,
      rules: rules(offer.reference),
      entries: offer.entries.map((entry) => ({
        ...entry,
        teaching:
          entry.result.status === "accredited"
            ? teaching(offer.reference, entry.result.editionId)
            : null,
      })),
    };
  });
}
export type OfferEvidence = ReturnType<typeof provideOfferEvidence>[number];
