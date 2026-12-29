import { createOfferConditionsVerifier } from "../../packages/core/mobility/src/offer-conditions.ts";
import type { EditorialEvidenceSnapshot } from "../../packages/core/mobility/src/offer-editorial-at.ts";
import {
  type CallerEditorialSnapshotParts,
  inspectEditorialEvidenceFromSqlRows,
  type OfferCaptureHistorySqlRow as MobilitySqlRow,
  type OfferCaptureReviewSqlRow,
} from "../../packages/core/mobility/src/offer-editorial-sql-adapter.ts";
import type { OfferScope } from "../../packages/core/mobility/src/offer-scope.ts";
import type { OfferCaptureHistorySqlRow as SourcesSqlRow } from "../../packages/core/sources/src/offer-capture-history-reader.ts";
import {
  capture,
  context,
  offer,
  ref,
  review,
  scope,
} from "./offer-conditions.ts";

// Compile-time check that @ea/sources and @ea/mobility share the exact SQL wire contract.
type AssertEqual<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : never
  : never;
export const SQL_WIRE_CONTRACT_COMPATIBLE: AssertEqual<
  SourcesSqlRow,
  MobilitySqlRow
> = true;

export const us = (iso: string) => BigInt(Date.parse(iso)) * 1_000n;

// Exact microsecond timeline: capture lives in ms 0 (.000500), while extraction,
// review, publication, confirmation and cut live in ms 1000 (.000501-.000503)
// so a Date ms-truncation bug collapses capture-1µs to capture and cut+1µs to cut
// without creating an accidental head tie.
export const CAPTURE_MS_US = us("2026-10-10T12:00:00.000Z");
export const REVIEW_MS_US = us("2026-10-10T12:00:01.000Z");
export const CAPTURED_US = CAPTURE_MS_US + 500n;
export const EXTRACTED_US = REVIEW_MS_US + 501n;
export const REVIEWED_US = REVIEW_MS_US + 502n;
export const PUBLISHED_US = REVIEW_MS_US + 502n;
export const CONFIRMED_US = REVIEW_MS_US + 503n;
export const CUT_US = REVIEW_MS_US + 503n;

export function makeScopesForPeriod(period: "S1" | "S2") {
  const north: OfferScope = {
    ...scope,
    offerId: `offer-north-${period.toLowerCase()}`,
    siteId: "north",
    period,
  };
  const south: OfferScope = {
    ...scope,
    offerId: `offer-south-${period.toLowerCase()}`,
    siteId: "south",
    period,
  };
  return { north, south } as const;
}

export const NORTH_S1 = makeScopesForPeriod("S1").north;
export const SOUTH_S1 = makeScopesForPeriod("S1").south;
export const NORTH_S2 = makeScopesForPeriod("S2").north;
export const SOUTH_S2 = makeScopesForPeriod("S2").south;

export const IDS = {
  northAnnexSource: "src-annex-north",
  northAnnexCapture: "cap-annex-north",
  northAnnexExtraction: "ext-annex-north",
  northAnnexReview: "rev-annex-north-head",
  northGuideSource: "src-guide-north",
  northGuideCapture: "cap-guide-north",
  northGuideExtraction: "ext-guide-north",
  northGuideReview: "rev-guide-north-head",
  northEdition: "ed-north-s1",
  northCourse: "course-north",

  southAnnexSource: "src-annex-south",
  southAnnexCapture: "cap-annex-south",
  southAnnexExtraction: "ext-annex-south",
  southAnnexReview: "rev-annex-south-head",
  southGuideSource: "src-guide-south",
  southGuideCapture: "cap-guide-south",
  southGuideExtraction: "ext-guide-south",
  southGuideReview: "rev-guide-south-head",
  southEdition: "ed-south-s2",
  southCourse: "course-south",
} as const;

export const REQUESTED_CAPTURES = [
  IDS.northAnnexCapture,
  IDS.northGuideCapture,
  IDS.southAnnexCapture,
  IDS.southGuideCapture,
] as const;

export function requestsForPeriod(period: "S1" | "S2") {
  const { north, south } = makeScopesForPeriod(period);
  return [
    { scope: north, selection: [IDS.northEdition] },
    { scope: south, selection: [IDS.southEdition] },
  ] as const;
}

export const TWO_OFFER_REQUESTS = requestsForPeriod("S1");

export const FILE_KEY = `captures/${"a".repeat(64)}`;
export const TEXT_SHA = "b".repeat(64);

function floorMsDate(micros: bigint): Date {
  return new Date(Number((micros < 0n ? micros - 999n : micros) / 1_000n));
}

function makeAnnexOffer(
  offerId: string,
  siteId: string,
  sourceUrl: string,
  scopeQuote: string,
) {
  return {
    ...offer(),
    id: offerId,
    destinationCentreId: siteId,
    sourceUrl,
    sourceQuote: scopeQuote,
    callSourceUrl: sourceUrl,
    agreementSourceUrl: sourceUrl,
    callDeadlines: offer().callDeadlines.map((d) => ({ ...d, sourceUrl })),
  };
}

function requireQuote(value: string | undefined, label: string): string {
  if (typeof value !== "string") throw new Error(`Missing ${label}`);
  return value;
}

function makeAnnexCondition(
  offerScope: OfferScope,
  offerRow: ReturnType<typeof makeAnnexOffer>,
  extractionId: string,
  sourceUrl: string,
  prefix: string,
  scopeQuote: string,
) {
  const base = review();
  const firstDeadline = base.deadlines[0];
  if (!firstDeadline?.citation) throw new Error("Missing fixture deadline");
  const cite = (suffix: string, quote: string) => ({
    extractionId,
    fragmentId: `${prefix}-${suffix}`,
    reviewed: true,
    sourceUrl,
    sourceQuote: quote,
  });
  return {
    scope: offerScope,
    offer: offerRow,
    scopeCitation: cite("scope", scopeQuote),
    agreementCitation: cite(
      "agreement",
      requireQuote(base.agreementCitation?.sourceQuote, "agreement"),
    ),
    callCitation: cite(
      "call",
      requireQuote(base.callCitation?.sourceQuote, "call"),
    ),
    deadlines: [
      {
        key: firstDeadline.key,
        relation: "independent" as const,
        citation: cite("item", firstDeadline.citation.sourceQuote),
      },
    ],
  };
}

function makeAnnexFragments(
  extractionId: string,
  captureId: string,
  prefix: string,
  scopeQuote: string,
  linkFragmentId: string,
  linkQuote: string,
) {
  const base = review();
  const firstDeadline = base.deadlines[0];
  if (!firstDeadline?.citation) throw new Error("Missing fixture deadline");
  const rows = [
    { id: `${prefix}-scope`, field: "section", text: scopeQuote },
    {
      id: `${prefix}-agreement`,
      field: "section",
      text: requireQuote(base.agreementCitation?.sourceQuote, "agreement"),
    },
    {
      id: `${prefix}-call`,
      field: "section",
      text: requireQuote(base.callCitation?.sourceQuote, "call"),
    },
    {
      id: `${prefix}-item`,
      field: "section",
      text: firstDeadline.citation.sourceQuote,
    },
    { id: linkFragmentId, field: "section", text: linkQuote },
  ];
  return rows.map((f, index) => ({
    id: f.id,
    extraction_id: extractionId,
    capture_id: captureId,
    field: f.field,
    text: f.text,
    order_index: index,
  }));
}

function resolveOfferReference(
  condition: ReturnType<typeof makeAnnexCondition>,
  offerRow: ReturnType<typeof makeAnnexOffer>,
  sourceId: string,
  captureId: string,
  extractionId: string,
  sourceUrl: string,
  fragments: readonly { id: string; field: string; text: string }[],
) {
  const checked = createOfferConditionsVerifier(
    [condition],
    [
      {
        ...capture(),
        sourceId,
        captureId,
        extractionId,
        sourceUrl,
        extractedAt: new Date("2026-07-01"),
        reviewDecidedAt: new Date("2026-08-01"),
        fragments: [...fragments],
      },
    ],
  )(condition.scope, {
    context: {
      ...context,
      period: condition.scope.period,
    },
    offers: [offerRow],
    asOf: "2026-10-10",
  });
  if (checked.status !== "accredited") {
    throw new Error(`Fixture condition failed: ${checked.reason}`);
  }
  return checked.reference;
}

export type TwoSiteSqlFixture = {
  requestedCaptureIds: string[];
  sqlRows: OfferCaptureHistorySqlRowMutable[];
  caller: CallerEditorialSnapshotParts;
};

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export type OfferCaptureHistorySqlRowMutable = Mutable<
  Omit<SourcesSqlRow, "reviews" | "extractions">
> & {
  reviews: Mutable<OfferCaptureReviewSqlRow>[];
  extractions: {
    extraction_id: string;
    capture_id: string;
    extracted_at_us: string;
    private_course_catalogue: boolean;
    fragments: {
      id: string;
      extraction_id: string;
      capture_id: string;
      field: string;
      text: string;
      order_index: number;
    }[];
  }[];
};

/**
 * Builds a complete, two-site synthetic SQL fixture (`north` and `south`) for
 * either period (`S1` or `S2`), where every timestamp is exact to 1 µs inside
 * the same millisecond window.
 */
export function buildTwoSiteSqlFixture(
  period: "S1" | "S2" = "S1",
  northGuideYear: "2026-27" | "2025-26" = "2026-27",
): TwoSiteSqlFixture {
  const { north: northScope, south: southScope } = makeScopesForPeriod(period);
  const pTag = period.toLowerCase();
  const northAnnexUrl = `https://example.org/annex-north-${pTag}`;
  const southAnnexUrl = `https://example.org/annex-south-${pTag}`;
  const northGuideUrl = `https://example.org/guide-north-${pTag}`;
  const southGuideUrl = `https://example.org/guide-south-${pTag}`;

  const northScopeQuote = `Plazas 2026-27. Grado A, sede Norte, ${period}. Dos plazas.`;
  const southScopeQuote = `Plazas 2026-27. Grado A, sede Sur, ${period}. Tres plazas.`;
  const northLinkQuote = `Sede Norte ${period} de 2026-27 incluye N1.`;
  const southLinkQuote = `Sede Sur ${period} de 2026-27 incluye SM1.`;

  const northOffer = makeAnnexOffer(
    northScope.offerId,
    northScope.siteId,
    northAnnexUrl,
    northScopeQuote,
  );
  const southOffer = makeAnnexOffer(
    southScope.offerId,
    southScope.siteId,
    southAnnexUrl,
    southScopeQuote,
  );

  const northCondition = makeAnnexCondition(
    northScope,
    northOffer,
    IDS.northAnnexExtraction,
    northAnnexUrl,
    "north",
    northScopeQuote,
  );
  const southCondition = makeAnnexCondition(
    southScope,
    southOffer,
    IDS.southAnnexExtraction,
    southAnnexUrl,
    "south",
    southScopeQuote,
  );

  const northAnnexFrags = makeAnnexFragments(
    IDS.northAnnexExtraction,
    IDS.northAnnexCapture,
    "north",
    northScopeQuote,
    "north-link",
    northLinkQuote,
  );
  const southAnnexFrags = makeAnnexFragments(
    IDS.southAnnexExtraction,
    IDS.southAnnexCapture,
    "south",
    southScopeQuote,
    "south-link",
    southLinkQuote,
  );

  const northRef = resolveOfferReference(
    northCondition,
    northOffer,
    IDS.northAnnexSource,
    IDS.northAnnexCapture,
    IDS.northAnnexExtraction,
    northAnnexUrl,
    northAnnexFrags,
  );
  const southRef = resolveOfferReference(
    southCondition,
    southOffer,
    IDS.southAnnexSource,
    IDS.southAnnexCapture,
    IDS.southAnnexExtraction,
    southAnnexUrl,
    southAnnexFrags,
  );

  const northVersion = {
    editionId: IDS.northEdition,
    courseId: IDS.northCourse,
    academicYear: northGuideYear,
    publishedAt: PUBLISHED_US,
    institutionId: "destination",
    periodNormalized: northScope.period,
    status: "published" as const,
    code: "N1",
    title: "Materia ficticia Norte",
    sourceUrl: northGuideUrl,
    extractionId: IDS.northGuideExtraction,
    fieldFragmentRefs: { code: ["code-north"] },
  };
  const southVersion = {
    editionId: IDS.southEdition,
    courseId: IDS.southCourse,
    academicYear: "2026-27",
    publishedAt: PUBLISHED_US,
    institutionId: "destination",
    periodNormalized: southScope.period,
    status: "published" as const,
    code: "SM1",
    title: "Materia ficticia Sur",
    sourceUrl: southGuideUrl,
    extractionId: IDS.southGuideExtraction,
    fieldFragmentRefs: { code: ["code-south"] },
  };

  const makeReview = (
    id: string,
    captureId: string,
    decision: "in_review" | "published" | "rejected" = "published",
    decidedAtUs: bigint = REVIEWED_US,
  ): Mutable<OfferCaptureReviewSqlRow> => ({
    id,
    capture_id: captureId,
    decision,
    decided_at_us: decidedAtUs.toString(),
  });

  const makeRow = (opts: {
    sourceId: string;
    institutionId: string;
    sourceUrl: string;
    captureId: string;
    extractionId: string;
    headReviewId: string;
    fragments: OfferCaptureHistorySqlRowMutable["extractions"][number]["fragments"];
  }): OfferCaptureHistorySqlRowMutable => {
    const head = makeReview(
      opts.headReviewId,
      opts.captureId,
      "published",
      REVIEWED_US,
    );
    return {
      requested_capture_id: opts.captureId,
      observed_at_us: CUT_US.toString(),
      capture_present: true,
      source_id: opts.sourceId,
      institution_id: opts.institutionId,
      source_status: "active",
      robots_status: "allowed",
      tdm_reservation: "none",
      capture_id: opts.captureId,
      capture_source_id: opts.sourceId,
      capture_source_url: opts.sourceUrl,
      capture_status: "downloaded",
      file_key: FILE_KEY,
      normalized_text_sha256: TEXT_SHA,
      captured_at_us: CAPTURED_US.toString(),
      purged_at_us: null,
      review_count: "1",
      head_review: { ...head },
      reviews: [head],
      extractions: [
        {
          extraction_id: opts.extractionId,
          capture_id: opts.captureId,
          extracted_at_us: EXTRACTED_US.toString(),
          private_course_catalogue: false,
          fragments: opts.fragments,
        },
      ],
    };
  };

  const sqlRows: OfferCaptureHistorySqlRowMutable[] = [
    makeRow({
      sourceId: IDS.northAnnexSource,
      institutionId: "origin",
      sourceUrl: northAnnexUrl,
      captureId: IDS.northAnnexCapture,
      extractionId: IDS.northAnnexExtraction,
      headReviewId: IDS.northAnnexReview,
      fragments: northAnnexFrags,
    }),
    makeRow({
      sourceId: IDS.northGuideSource,
      institutionId: "destination",
      sourceUrl: northGuideUrl,
      captureId: IDS.northGuideCapture,
      extractionId: IDS.northGuideExtraction,
      headReviewId: IDS.northGuideReview,
      fragments: [
        {
          id: "code-north",
          extraction_id: IDS.northGuideExtraction,
          capture_id: IDS.northGuideCapture,
          field: "code",
          text: "N1",
          order_index: 0,
        },
      ],
    }),
    makeRow({
      sourceId: IDS.southAnnexSource,
      institutionId: "origin",
      sourceUrl: southAnnexUrl,
      captureId: IDS.southAnnexCapture,
      extractionId: IDS.southAnnexExtraction,
      headReviewId: IDS.southAnnexReview,
      fragments: southAnnexFrags,
    }),
    makeRow({
      sourceId: IDS.southGuideSource,
      institutionId: "destination",
      sourceUrl: southGuideUrl,
      captureId: IDS.southGuideCapture,
      extractionId: IDS.southGuideExtraction,
      headReviewId: IDS.southGuideReview,
      fragments: [
        {
          id: "code-south",
          extraction_id: IDS.southGuideExtraction,
          capture_id: IDS.southGuideCapture,
          field: "code",
          text: "SM1",
          order_index: 0,
        },
      ],
    }),
  ];

  const reviewedDate = floorMsDate(REVIEWED_US);
  const northGuideCitation = {
    sourceId: IDS.northGuideSource,
    sourceUrl: northGuideUrl,
    captureId: IDS.northGuideCapture,
    extractionId: IDS.northGuideExtraction,
    textFingerprint: TEXT_SHA,
    reviewDecidedAt: reviewedDate,
    fragmentId: "code-north",
    fragmentField: "code",
    sourceQuote: "N1",
  };
  const southGuideCitation = {
    sourceId: IDS.southGuideSource,
    sourceUrl: southGuideUrl,
    captureId: IDS.southGuideCapture,
    extractionId: IDS.southGuideExtraction,
    textFingerprint: TEXT_SHA,
    reviewDecidedAt: reviewedDate,
    fragmentId: "code-south",
    fragmentField: "code",
    sourceQuote: "SM1",
  };

  const caller: CallerEditorialSnapshotParts = {
    authorization: {
      authorizationVerified: true,
      action: "student.screening.read",
    },
    context: {
      ...context,
      period,
      centreId: null,
      studyPlanId: null,
    },
    offers: [northOffer, southOffer],
    conditions: [northCondition, southCondition],
    editions: [
      { ...northVersion, languages: [], periodRaw: period },
      { ...southVersion, languages: [], periodRaw: period },
    ],
    publications: [
      {
        version: northVersion,
        supersededByEditionId: null,
        citation: {
          extractionId: IDS.northGuideExtraction,
          sourceUrl: northGuideUrl,
          fragmentId: "code-north",
          sourceQuote: "N1",
          reviewed: true,
        },
      },
      {
        version: southVersion,
        supersededByEditionId: null,
        citation: {
          extractionId: IDS.southGuideExtraction,
          sourceUrl: southGuideUrl,
          fragmentId: "code-south",
          sourceQuote: "SM1",
          reviewed: true,
        },
      },
    ],
    links: [
      {
        reference: northRef,
        courseId: IDS.northCourse,
        editionId: IDS.northEdition,
        guideExtractionId: IDS.northGuideExtraction,
        citation: {
          extractionId: IDS.northAnnexExtraction,
          fragmentId: "north-link",
          sourceUrl: northAnnexUrl,
          sourceQuote: northLinkQuote,
          reviewed: true,
        },
      },
      {
        reference: southRef,
        courseId: IDS.southCourse,
        editionId: IDS.southEdition,
        guideExtractionId: IDS.southGuideExtraction,
        citation: {
          extractionId: IDS.southAnnexExtraction,
          fragmentId: "south-link",
          sourceUrl: southAnnexUrl,
          sourceQuote: southLinkQuote,
          reviewed: true,
        },
      },
    ],
    catalog: {
      observedAt: CUT_US,
      bindings: [
        {
          editionId: IDS.northEdition,
          head: "cat-north-1",
          revision: "cat-north-1",
          status: "confirmed",
          evidence: {
            institutionId: "destination",
            courseId: IDS.northCourse,
            guideYear: northGuideYear,
            publishedAt: PUBLISHED_US,
            confirmedAt: CONFIRMED_US,
            guideReview: { id: IDS.northGuideReview, decidedAt: REVIEWED_US },
            guideCitation: northGuideCitation,
          },
        },
        {
          editionId: IDS.southEdition,
          head: "cat-south-1",
          revision: "cat-south-1",
          status: "confirmed",
          evidence: {
            institutionId: "destination",
            courseId: IDS.southCourse,
            guideYear: "2026-27",
            publishedAt: PUBLISHED_US,
            confirmedAt: CONFIRMED_US,
            guideReview: { id: IDS.southGuideReview, decidedAt: REVIEWED_US },
            guideCitation: southGuideCitation,
          },
        },
      ],
    },
    editorial: {
      observedAt: CUT_US,
      editions: [
        {
          reference: northRef,
          id: IDS.northEdition,
          head: "ed-link-north-1",
          revision: "ed-link-north-1",
          status: "confirmed",
          evidence: {
            courseId: IDS.northCourse,
            guideYear: northGuideYear,
            publishedAt: PUBLISHED_US,
            confirmedAt: CONFIRMED_US,
            guideReview: { id: IDS.northGuideReview, decidedAt: REVIEWED_US },
            linkReview: { id: IDS.northAnnexReview, decidedAt: REVIEWED_US },
            catalogRevision: "cat-north-1",
            guideCitation: northGuideCitation,
            citation: {
              sourceId: IDS.northAnnexSource,
              sourceUrl: northAnnexUrl,
              captureId: IDS.northAnnexCapture,
              extractionId: IDS.northAnnexExtraction,
              textFingerprint: TEXT_SHA,
              reviewDecidedAt: reviewedDate,
              fragmentId: "north-link",
              fragmentField: "section",
              sourceQuote: northLinkQuote,
            },
          },
        },
        {
          reference: southRef,
          id: IDS.southEdition,
          head: "ed-link-south-1",
          revision: "ed-link-south-1",
          status: "confirmed",
          evidence: {
            courseId: IDS.southCourse,
            guideYear: "2026-27",
            publishedAt: PUBLISHED_US,
            confirmedAt: CONFIRMED_US,
            guideReview: { id: IDS.southGuideReview, decidedAt: REVIEWED_US },
            linkReview: { id: IDS.southAnnexReview, decidedAt: REVIEWED_US },
            catalogRevision: "cat-south-1",
            guideCitation: southGuideCitation,
            citation: {
              sourceId: IDS.southAnnexSource,
              sourceUrl: southAnnexUrl,
              captureId: IDS.southAnnexCapture,
              extractionId: IDS.southAnnexExtraction,
              textFingerprint: TEXT_SHA,
              reviewDecidedAt: reviewedDate,
              fragmentId: "south-link",
              fragmentField: "section",
              sourceQuote: southLinkQuote,
            },
          },
        },
      ],
    },
  };

  return {
    requestedCaptureIds: [...REQUESTED_CAPTURES],
    sqlRows,
    caller,
  };
}

/**
 * Simulates the broken legacy path that routes SQL timestamps through JS `Date`
 * (millisecond truncation) before calling the exact microsecond verifier.
 * Used exclusively in tests to demonstrate the RED precision-loss bug.
 */
export function runLossyDateTruncatedPipeline(
  fixture: TwoSiteSqlFixture,
  requests: Parameters<
    typeof inspectEditorialEvidenceFromSqlRows
  >[1] = TWO_OFFER_REQUESTS,
) {
  const truncateUs = (raw: string | null): string | null => {
    if (raw === null) return null;
    const ms = new Date(Math.floor(Number(raw) / 1000)).getTime();
    return (BigInt(ms) * 1_000n).toString();
  };
  const truncateRequiredUs = (raw: string): string => {
    const out = truncateUs(raw);
    if (out === null) throw new Error("Expected timestamp");
    return out;
  };
  const lossyRows: SourcesSqlRow[] = fixture.sqlRows.map((row) => ({
    ...row,
    observed_at_us: truncateRequiredUs(row.observed_at_us),
    captured_at_us: truncateUs(row.captured_at_us),
    purged_at_us: truncateUs(row.purged_at_us),
    head_review: row.head_review
      ? {
          ...row.head_review,
          decided_at_us: truncateRequiredUs(row.head_review.decided_at_us),
        }
      : null,
    reviews: row.reviews.map((r) => ({
      ...r,
      decided_at_us: truncateRequiredUs(r.decided_at_us),
    })),
    extractions: row.extractions.map((e) => ({
      ...e,
      extracted_at_us: truncateRequiredUs(e.extracted_at_us),
    })),
  }));
  const truncBigInt = (usVal: bigint) =>
    BigInt(new Date(Math.floor(Number(usVal) / 1000)).getTime()) * 1_000n;
  const lossyCaller: CallerEditorialSnapshotParts = {
    ...fixture.caller,
    editions: fixture.caller.editions.map((e) => ({
      ...e,
      publishedAt: e.publishedAt === null ? null : truncBigInt(e.publishedAt),
    })),
    publications: fixture.caller.publications.map((p) => ({
      ...p,
      version: {
        ...p.version,
        publishedAt:
          p.version.publishedAt === null
            ? null
            : truncBigInt(p.version.publishedAt),
      },
    })),
    catalog: fixture.caller.catalog
      ? {
          observedAt: truncBigInt(fixture.caller.catalog.observedAt),
          bindings: fixture.caller.catalog.bindings.map((b) =>
            b.status === "confirmed"
              ? {
                  ...b,
                  evidence: {
                    ...b.evidence,
                    publishedAt: truncBigInt(b.evidence.publishedAt),
                    confirmedAt: truncBigInt(b.evidence.confirmedAt),
                    guideReview: {
                      ...b.evidence.guideReview,
                      decidedAt: truncBigInt(b.evidence.guideReview.decidedAt),
                    },
                  },
                }
              : b,
          ),
        }
      : null,
    editorial: fixture.caller.editorial
      ? {
          observedAt: truncBigInt(fixture.caller.editorial.observedAt),
          editions: fixture.caller.editorial.editions.map((ed) =>
            ed.status === "confirmed"
              ? {
                  ...ed,
                  evidence: {
                    ...ed.evidence,
                    publishedAt: truncBigInt(ed.evidence.publishedAt),
                    confirmedAt: truncBigInt(ed.evidence.confirmedAt),
                    guideReview: {
                      ...ed.evidence.guideReview,
                      decidedAt: truncBigInt(ed.evidence.guideReview.decidedAt),
                    },
                    linkReview: {
                      ...ed.evidence.linkReview,
                      decidedAt: truncBigInt(ed.evidence.linkReview.decidedAt),
                    },
                  },
                }
              : ed,
          ),
        }
      : null,
  };
  return inspectEditorialEvidenceFromSqlRows(
    {
      requestedCaptureIds: fixture.requestedCaptureIds,
      sqlRows: lossyRows,
      caller: lossyCaller,
    },
    requests,
  );
}

// Re-export ref for convenience in assertions.
export { type EditorialEvidenceSnapshot, ref };
