import { describe, expect, it } from "vitest";
import {
  type AssertionEvidenceRef,
  type PublicSourceCaptureRecord,
  verifyPublicReviewedAssertion,
} from "./reviewed-assertion.ts";

const ORIGIN_ID = "10000000-0000-4000-8000-000000000001";
const extractedAt = new Date("2026-09-01T10:00:00Z");
const reviewDecidedAt = new Date("2026-09-02T12:00:00Z");

function makeCapture(
  overrides: Partial<PublicSourceCaptureRecord> = {},
): PublicSourceCaptureRecord {
  return {
    sourceId: "a0000000-0000-4000-8000-000000000001",
    institutionId: ORIGIN_ID,
    sourceUrl: "https://example.org/offers-2026",
    sourceStatus: "active",
    robotsStatus: "allowed",
    tdmReservation: "none",
    captureId: "b0000000-0000-4000-8000-000000000001",
    captureStatus: "downloaded",
    fileKey: `captures/${"a".repeat(64)}`,
    normalizedTextSha256: "b".repeat(64),
    extractionId: "c0000000-0000-4000-8000-000000000001",
    extractedAt,
    privateCourseCatalogue: false,
    reviewDecision: "published",
    reviewDecidedAt,
    fragments: [
      {
        id: "f0000000-0000-4000-8000-000000000001",
        field: "section",
        text: "Oferta Campus Norte S1.",
      },
    ],
    ...overrides,
  };
}

describe("reviewed public assertion", () => {
  it.each([
    "Not covered: SQL.",
    "SQL. This statement was withdrawn.",
    "SQL. SQL.",
  ])("does not accredit a clipped quotation from %s", (text) => {
    const capture = makeCapture({
      fragments: [{ id: "claim", field: "section", text }],
    });
    const result = verifyPublicReviewedAssertion(
      {
        extractionId: capture.extractionId,
        fragmentId: "claim",
        sourceUrl: capture.sourceUrl,
        sourceQuote: "SQL.",
        reviewed: true,
      },
      [capture],
      [ORIGIN_ID],
    );
    expect(result).toEqual({
      status: "unaccredited",
      reason: "incomplete_assertion",
    });
  });

  it("verifies public access, review freshness and verbatim fragments per assertion", () => {
    const capture = makeCapture();
    const validRef: AssertionEvidenceRef = {
      extractionId: capture.extractionId,
      fragmentId: "f0000000-0000-4000-8000-000000000001",
      sourceUrl: capture.sourceUrl,
      sourceQuote: "Oferta Campus Norte S1.",
      reviewed: true,
    };

    const ok = verifyPublicReviewedAssertion(validRef, [capture], [ORIGIN_ID]);
    expect(ok).toMatchObject({
      status: "accredited",
      citation: {
        sourceId: capture.sourceId,
        captureId: capture.captureId,
        extractionId: capture.extractionId,
        fragmentId: validRef.fragmentId,
        textFingerprint: capture.normalizedTextSha256,
        reviewDecidedAt,
      },
    });

    const date = new Date(reviewDecidedAt);
    const copy = verifyPublicReviewedAssertion(
      validRef,
      [{ ...capture, reviewDecidedAt: date }],
      [ORIGIN_ID],
    );
    date.setTime(0);
    expect(copy).toMatchObject({ citation: { reviewDecidedAt } });

    const firstFragment = capture.fragments[0];
    if (!firstFragment) throw new Error("Expected capture fragment");
    const captureFailures: readonly [
      Partial<PublicSourceCaptureRecord>,
      string,
    ][] = [
      [{ privateCourseCatalogue: true }, "non_public_source"],
      [{ sourceStatus: "paused" }, "non_public_source"],
      [{ sourceStatus: "blocked" }, "non_public_source"],
      [{ sourceStatus: "retired" }, "non_public_source"],
      [{ robotsStatus: "disallowed" }, "non_public_source"],
      [{ tdmReservation: "reserved" }, "non_public_source"],
      [{ robotsStatus: "unknown" }, "unverified_public_access"],
      [{ robotsStatus: "error" }, "unverified_public_access"],
      [{ tdmReservation: "unknown" }, "unverified_public_access"],
      [{ captureStatus: "discovered" }, "unverified_capture"],
      [{ fileKey: null }, "unverified_capture"],
      [{ fileKey: "captures/" }, "unverified_capture"],
      [{ fileKey: "captures/../secrets" }, "unverified_capture"],
      [{ fileKey: `exports/${"a".repeat(64)}` }, "unverified_capture"],
      [{ reviewDecision: null }, "unreviewed_source"],
      [{ reviewDecision: "in_review" }, "unreviewed_source"],
      [{ reviewDecision: "rejected" }, "unreviewed_source"],
      [
        { reviewDecidedAt: new Date("2026-09-01T09:59:59Z") },
        "unreviewed_source",
      ],
      [
        {
          fragments: [
            {
              ...firstFragment,
              text: `Contacto prof@example.org. ${validRef.sourceQuote}`,
            },
          ],
        },
        "invalid_citation",
      ],
      [
        {
          fragments: [firstFragment, firstFragment],
        },
        "ambiguous_fragment",
      ],
    ];
    for (const [override, reason] of captureFailures) {
      expect(
        verifyPublicReviewedAssertion(
          validRef,
          [{ ...capture, ...override }],
          [ORIGIN_ID],
        ),
      ).toEqual({ status: "unaccredited", reason });
    }

    expect(verifyPublicReviewedAssertion(validRef, [], [ORIGIN_ID])).toEqual({
      status: "unaccredited",
      reason: "missing_source",
    });
    expect(
      verifyPublicReviewedAssertion(validRef, [capture, capture], [ORIGIN_ID]),
    ).toEqual({
      status: "unaccredited",
      reason: "ambiguous_source",
    });

    expect(
      verifyPublicReviewedAssertion(
        validRef,
        [capture],
        ["99000000-0000-4000-8000-000000000099"],
      ),
    ).toEqual({
      status: "unaccredited",
      reason: "source_institution_mismatch",
    });

    const refFailures: readonly [Partial<AssertionEvidenceRef>, string][] = [
      [{ reviewed: false }, "unreviewed_assertion"],
      [
        { sourceUrl: "https://other.example.org/offers-2026" },
        "source_url_mismatch",
      ],
      [
        { fragmentId: "f0000000-0000-4000-8000-999999999999" },
        "missing_fragment",
      ],
      [
        { sourceQuote: "Texto no literal en el fragmento." },
        "quote_not_in_fragment",
      ],
      [{ sourceQuote: "Contacto docente@example.org" }, "invalid_citation"],
      [{ sourceUrl: "http://127.0.0.1/offers" }, "invalid_citation"],
      [
        { sourceUrl: "https://example.org/?email=a%40b.org" },
        "invalid_citation",
      ],
    ];
    for (const [override, reason] of refFailures) {
      expect(
        verifyPublicReviewedAssertion(
          { ...validRef, ...override },
          [capture],
          [ORIGIN_ID],
        ),
      ).toEqual({ status: "unaccredited", reason });
    }
  });
});
