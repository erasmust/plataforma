import type { Db } from "@ea/db";
import { describe, expect, it, vi } from "vitest";
import {
  adaptOfferCaptureHistorySqlToEditorialSnapshot,
  type CallerEditorialSnapshotParts,
  inspectEditorialEvidenceFromSqlRows,
} from "../packages/core/mobility/src/offer-editorial-sql-adapter.ts";
import * as provider from "../packages/core/mobility/src/offer-evidence-provider.ts";
import {
  type OfferCaptureHistorySqlRow,
  parseOfferCaptureHistorySqlRows,
  readOfferCaptureHistoryFromDb,
} from "../packages/core/sources/src/offer-capture-history-reader.ts";
import {
  buildTwoSiteSqlFixture,
  CAPTURED_US,
  CUT_US,
  EXTRACTED_US,
  IDS,
  makeScopesForPeriod,
  NORTH_S2,
  type OfferCaptureHistorySqlRowMutable,
  PUBLISHED_US,
  REQUESTED_CAPTURES,
  REVIEWED_US,
  requestsForPeriod,
  runLossyDateTruncatedPipeline,
  SQL_WIRE_CONTRACT_COMPATIBLE,
  TWO_OFFER_REQUESTS,
} from "./fixtures/offer-editorial-sql-fixture.ts";

const UNREVIEWED = {
  status: "not_analyzed",
  reason: "unreviewed_source",
} as const;
const MISSING_GUIDE_CITATION = {
  status: "not_analyzed",
  reason: "missing_guide_citation",
} as const;
const MISSING_SOURCE = {
  status: "not_analyzed",
  reason: "missing_source",
} as const;
const HELD = {
  status: "not_analyzed",
  reason: "missing_editorial_confirmation",
} as const;

function requireAt<T>(items: readonly T[], index: number, label: string): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Missing ${label} at ${index}`);
  return item;
}

function requireRow(
  rows: OfferCaptureHistorySqlRowMutable[],
  captureId: string,
): OfferCaptureHistorySqlRowMutable {
  const row = rows.find((item) => item.requested_capture_id === captureId);
  if (!row) throw new Error(`Missing SQL row for ${captureId}`);
  return row;
}

function inspectFixture(
  fixture: ReturnType<typeof buildTwoSiteSqlFixture>,
  requests: Parameters<
    typeof inspectEditorialEvidenceFromSqlRows
  >[1] = TWO_OFFER_REQUESTS,
) {
  const before = structuredClone(fixture);
  const out = inspectEditorialEvidenceFromSqlRows(fixture, requests);
  // Adapter and verifier must never mutate inputs.
  expect(fixture).toStrictEqual(before);
  return out;
}

function getReadyRows(
  out: ReturnType<typeof inspectFixture>,
  expectedRead: "ready" | "partial" = "ready",
) {
  expect(out.adapted.status).toBe(expectedRead);
  expect(out.inspection.status).toBe("inspected");
  if (out.inspection.status !== "inspected") {
    throw new Error(`Expected inspected, got ${out.inspection.status}`);
  }
  expect(out.inspection.coverage).toBeNull();
  return out.inspection.rows;
}

function getEntryResult(
  row: ReturnType<typeof getReadyRows>[number] | undefined,
) {
  if (row?.status !== "ready") {
    throw new Error(`Expected ready row, got ${JSON.stringify(row)}`);
  }
  expect(row.coverage).toBeNull();
  expect(row.selectionOnly).toBe(true);
  const [entry] = row.entries;
  if (!entry) throw new Error("Missing entry");
  return entry.result;
}

function assertNoPrivateProofLeak(inspection: unknown) {
  const serialized = JSON.stringify(inspection);
  expect(serialized).not.toMatch(
    /rev-guide-north-head|rev-annex-north-head|rev-guide-south-head|rev-annex-south-head|cat-north-1|cat-south-1|ed-link-north-1|ed-link-south-1|reviewId|confirmedAt|publishedAt|purgedAt|authorizationVerified/,
  );
}

describe("M7-01 SQL capture-history to offer-editorial-at integration", () => {
  it("keeps @ea/sources and @ea/mobility SQL wire contracts structurally identical", () => {
    expect(SQL_WIRE_CONTRACT_COMPATIBLE).toBe(true);
  });

  it("demonstrates RED precision loss via Date/Number truncation and GREEN exact µs behavior", () => {
    // 1) Pre-capture historical review at capturedAt - 1 µs (same millisecond as capturedAt).
    const preCapture = buildTwoSiteSqlFixture("S1", "2026-27");
    const northGuide = requireRow(preCapture.sqlRows, IDS.northGuideCapture);
    northGuide.reviews.push({
      id: "rev-pre-capture",
      capture_id: IDS.northGuideCapture,
      decision: "in_review",
      decided_at_us: (CAPTURED_US - 1n).toString(),
    });
    northGuide.review_count = "2";

    // RED: lossy Date truncation collapses capturedAt - 1 µs to capturedAt's ms
    // and falsely accredits the invalid north offer.
    const lossyPre = runLossyDateTruncatedPipeline(preCapture);
    const lossyPreRows = getReadyRows(lossyPre);
    expect(getEntryResult(lossyPreRows[0])).toMatchObject({
      status: "accredited",
    });

    // GREEN: exact SQL decimal µs -> BigInt withholds north while keeping south intact.
    const exactPre = inspectFixture(preCapture);
    const exactPreRows = getReadyRows(exactPre);
    expect(getEntryResult(exactPreRows[0])).toStrictEqual(UNREVIEWED);
    expect(getEntryResult(exactPreRows[1])).toMatchObject({
      status: "accredited",
    });

    // 2) Post-cutoff decision at cut + 1 µs (same millisecond as cut).
    const postCut = buildTwoSiteSqlFixture("S1", "2026-27");
    const postGuide = requireRow(postCut.sqlRows, IDS.northGuideCapture);
    const afterCut = CUT_US + 1n;
    postGuide.head_review = {
      id: IDS.northGuideReview,
      capture_id: IDS.northGuideCapture,
      decision: "published",
      decided_at_us: afterCut.toString(),
    };
    postGuide.reviews = [{ ...postGuide.head_review }];
    if (!postCut.caller.catalog || !postCut.caller.editorial) {
      throw new Error("Missing catalog or editorial");
    }
    const northBinding = requireAt(
      postCut.caller.catalog.bindings,
      0,
      "binding",
    );
    const northApproval = requireAt(
      postCut.caller.editorial.editions,
      0,
      "approval",
    );
    if (
      northBinding.status !== "confirmed" ||
      northApproval.status !== "confirmed"
    ) {
      throw new Error("Expected confirmed decisions");
    }
    northBinding.evidence.guideReview.decidedAt = afterCut;
    northApproval.evidence.guideReview.decidedAt = afterCut;

    // RED: Date truncation collapses cut + 1 µs to cut's ms and falsely accredits.
    const lossyPost = runLossyDateTruncatedPipeline(postCut);
    const lossyPostRows = getReadyRows(lossyPost);
    expect(getEntryResult(lossyPostRows[0])).toMatchObject({
      status: "accredited",
    });

    // GREEN: exact microsecond pipeline withholds post-cut review.
    const exactPost = inspectFixture(postCut);
    const exactPostRows = getReadyRows(exactPost);
    expect(getEntryResult(exactPostRows[0])).toStrictEqual(UNREVIEWED);
    expect(getEntryResult(exactPostRows[1])).toMatchObject({
      status: "accredited",
    });
  });

  for (const period of ["S1", "S2"] as const) {
    for (const year of ["2026-27", "2025-26"] as const) {
      it(`verifies two sites in ${period} (${year}) with unprovable coverage and no proof leak`, () => {
        const fixture = buildTwoSiteSqlFixture(period, year);
        const requests = requestsForPeriod(period);
        const out = inspectFixture(fixture, requests);
        const rows = getReadyRows(out);
        expect(out.adapted.status).toBe("ready");
        if (out.adapted.status !== "ready") throw new Error("Expected ready");
        expect(out.adapted.inventory.coverageProvable).toBe(false);
        expect(out.adapted.inventory.completeCaptureIds).toEqual(
          REQUESTED_CAPTURES,
        );
        expect(out.adapted.inventory.presentWithDecisionsCaptureIds).toEqual(
          REQUESTED_CAPTURES,
        );
        expect(out.adapted.inventory.absentCaptureIds).toEqual([]);
        expect(out.adapted.inventory.presentWithoutDecisionsCaptureIds).toEqual(
          [],
        );
        expect(getEntryResult(rows[0])).toMatchObject(
          year === "2025-26"
            ? {
                status: "not_analyzed",
                reason: "guide_year_mismatch",
                guideYear: "2025-26",
              }
            : { status: "accredited" },
        );
        expect(getEntryResult(rows[1])).toMatchObject({ status: "accredited" });
        if (year === "2025-26") {
          expect(JSON.stringify(rows[0])).not.toContain("course-north");
        }
        assertNoPrivateProofLeak(out.inspection);
      });
    }
  }

  it("isolates periods so requesting S2 under an S1 context fails without affecting S1 neighbors", () => {
    const s1 = buildTwoSiteSqlFixture("S1", "2026-27");
    const s2 = buildTwoSiteSqlFixture("S2", "2026-27");
    const baseline = inspectFixture(s1, TWO_OFFER_REQUESTS);
    const baseRows = getReadyRows(baseline);

    // Co-locate an S2 offer & its own SQL annex capture in the same single SQL read,
    // keeping S1 as the active student context -> S2 hits context_changed, S1 neighbors stay identical.
    const s2Offer = requireAt(s2.caller.offers, 0, "s2 offer");
    const s2AnnexSrc = requireRow(s2.sqlRows, IDS.northAnnexCapture);
    const s2CapId = "cap-annex-north-s2";
    const s2ExtId = "ext-annex-north-s2";
    const s2RevId = "rev-annex-north-s2-head";
    const s2AnnexRow: OfferCaptureHistorySqlRowMutable = {
      ...structuredClone(s2AnnexSrc),
      requested_capture_id: s2CapId,
      capture_id: s2CapId,
      source_id: "src-annex-north-s2",
      capture_source_id: "src-annex-north-s2",
      head_review: {
        id: s2RevId,
        capture_id: s2CapId,
        decision: "published",
        decided_at_us: REVIEWED_US.toString(),
      },
      reviews: [
        {
          id: s2RevId,
          capture_id: s2CapId,
          decision: "published",
          decided_at_us: REVIEWED_US.toString(),
        },
      ],
      extractions: s2AnnexSrc.extractions.map((ext) => ({
        ...structuredClone(ext),
        extraction_id: s2ExtId,
        capture_id: s2CapId,
        fragments: ext.fragments.map((f) => ({
          ...f,
          id: `s2-${f.id}`,
          extraction_id: s2ExtId,
          capture_id: s2CapId,
        })),
      })),
    };
    const rawS2Cond = requireAt(s2.caller.conditions, 0, "s2 condition");
    const rebindRef = <
      T extends { extractionId: string; fragmentId: string } | null,
    >(
      item: T,
    ): T =>
      item
        ? {
            ...item,
            extractionId: s2ExtId,
            fragmentId: `s2-${item.fragmentId}`,
          }
        : item;
    const s2Condition = {
      ...rawS2Cond,
      scopeCitation: rebindRef(rawS2Cond.scopeCitation),
      agreementCitation: rebindRef(rawS2Cond.agreementCitation),
      callCitation: rebindRef(rawS2Cond.callCitation),
      deadlines: rawS2Cond.deadlines.map((d) => ({
        ...d,
        citation: rebindRef(d.citation),
      })),
    };
    const mixedPeriod: typeof s1 = {
      requestedCaptureIds: [...s1.requestedCaptureIds, s2CapId],
      sqlRows: [...s1.sqlRows, s2AnnexRow],
      caller: {
        ...s1.caller,
        offers: [...s1.caller.offers, s2Offer],
        conditions: [...s1.caller.conditions, s2Condition],
      },
    };
    const out = inspectFixture(mixedPeriod, [
      ...TWO_OFFER_REQUESTS,
      { scope: NORTH_S2, selection: [IDS.northEdition] },
    ]);
    const rows = getReadyRows(out);
    expect(rows[0]).toStrictEqual(baseRows[0]);
    expect(rows[1]).toStrictEqual(baseRows[1]);
    expect(rows[2]).toStrictEqual({
      status: "not_analyzed",
      reason: "context_changed",
    });
  });

  it.each([-1n, 0n, 1n])(
    "enforces -1/0/+1 µs boundary on historical decision relative to capturedAt (%s µs)",
    (delta) => {
      const baseline = getReadyRows(
        inspectFixture(buildTwoSiteSqlFixture("S1", "2026-27")),
      );
      const fixture = buildTwoSiteSqlFixture("S1", "2026-27");
      const northGuide = requireRow(fixture.sqlRows, IDS.northGuideCapture);
      northGuide.reviews.push({
        id: "rev-hist-boundary",
        capture_id: IDS.northGuideCapture,
        decision: "in_review",
        decided_at_us: (CAPTURED_US + delta).toString(),
      });
      northGuide.review_count = "2";
      const rows = getReadyRows(inspectFixture(fixture));
      expect(getEntryResult(rows[0])).toMatchObject(
        delta < 0n ? UNREVIEWED : { status: "accredited" },
      );
      // Neighboring south offer stays byte-for-byte identical.
      expect(rows[1]).toStrictEqual(baseline[1]);
    },
  );

  it.each([-1n, 0n, 1n])(
    "enforces -1/0/+1 µs boundary on extractedAt relative to capturedAt (%s µs)",
    (delta) => {
      const baseline = getReadyRows(
        inspectFixture(buildTwoSiteSqlFixture("S1", "2026-27")),
      );
      const fixture = buildTwoSiteSqlFixture("S1", "2026-27");
      const northGuide = requireRow(fixture.sqlRows, IDS.northGuideCapture);
      const ext = requireAt(northGuide.extractions, 0, "north extraction");
      ext.extracted_at_us = (CAPTURED_US + delta).toString();
      const rows = getReadyRows(inspectFixture(fixture));
      expect(getEntryResult(rows[0])).toMatchObject(
        delta < 0n ? UNREVIEWED : { status: "accredited" },
      );
      expect(rows[1]).toStrictEqual(baseline[1]);
    },
  );

  it("is invariant to out-of-order SQL rows and out-of-order review history", () => {
    const ordered = buildTwoSiteSqlFixture("S1", "2026-27");
    const northGuide = requireRow(ordered.sqlRows, IDS.northGuideCapture);
    northGuide.reviews.push(
      {
        id: "rev-old-1",
        capture_id: IDS.northGuideCapture,
        decision: "in_review",
        decided_at_us: CAPTURED_US.toString(),
      },
      {
        id: "rev-old-2",
        capture_id: IDS.northGuideCapture,
        decision: "rejected",
        decided_at_us: EXTRACTED_US.toString(),
      },
    );
    northGuide.review_count = "3";

    const shuffled = structuredClone(ordered);
    shuffled.sqlRows.reverse();
    requireRow(shuffled.sqlRows, IDS.northGuideCapture).reviews.reverse();

    const outOrdered = inspectFixture(ordered);
    const outShuffled = inspectFixture(shuffled);
    expect(outShuffled.inspection).toStrictEqual(outOrdered.inspection);
    expect(getEntryResult(getReadyRows(outShuffled)[0])).toMatchObject({
      status: "accredited",
    });
  });

  it("withholds head timestamp collisions (both rejected and published ties) while allowing an old tie", () => {
    const baseline = getReadyRows(
      inspectFixture(buildTwoSiteSqlFixture("S1", "2026-27")),
    );

    for (const rivalDecision of ["rejected", "published"] as const) {
      const tie = buildTwoSiteSqlFixture("S1", "2026-27");
      const northGuide = requireRow(tie.sqlRows, IDS.northGuideCapture);
      northGuide.reviews.push({
        id: `rev-rival-${rivalDecision}`,
        capture_id: IDS.northGuideCapture,
        decision: rivalDecision,
        decided_at_us: REVIEWED_US.toString(),
      });
      northGuide.review_count = "2";
      // The larger id wins the SQL tie. Keeping the lower head contradicts SQL.
      const wrongHead = getReadyRows(inspectFixture(tie), "partial");
      expect(getEntryResult(wrongHead[0])).toStrictEqual(
        MISSING_GUIDE_CITATION,
      );
      expect(wrongHead[1]).toStrictEqual(baseline[1]);
      northGuide.head_review = {
        ...requireAt(northGuide.reviews, 1, "tie winner"),
      };
      const rows = getReadyRows(inspectFixture(tie));
      expect(getEntryResult(rows[0])).toStrictEqual(UNREVIEWED);
      expect(rows[1]).toStrictEqual(baseline[1]);
    }

    // Benign old tie strictly before the unique head still passes.
    const oldTie = buildTwoSiteSqlFixture("S1", "2026-27");
    const northGuide = requireRow(oldTie.sqlRows, IDS.northGuideCapture);
    northGuide.reviews.push(
      {
        id: "rev-old-tie-a",
        capture_id: IDS.northGuideCapture,
        decision: "in_review",
        decided_at_us: CAPTURED_US.toString(),
      },
      {
        id: "rev-old-tie-b",
        capture_id: IDS.northGuideCapture,
        decision: "in_review",
        decided_at_us: CAPTURED_US.toString(),
      },
    );
    northGuide.review_count = "3";
    const oldTieRows = getReadyRows(inspectFixture(oldTie));
    expect(getEntryResult(oldTieRows[0])).toMatchObject({
      status: "accredited",
    });
    expect(oldTieRows[1]).toStrictEqual(baseline[1]);
  });

  it("handles withdrawal (rejection <= cut, rejection/in_review > cut, retired source, purged original) without rewinding", () => {
    const baseline = getReadyRows(
      inspectFixture(buildTwoSiteSqlFixture("S1", "2026-27")),
    );

    // 1) Withdrawal at cut (rejected after published) and after cut (cut + 1 µs).
    for (const withdrawal of [
      { decision: "rejected" as const, at: CUT_US },
      { decision: "rejected" as const, at: CUT_US + 1n },
      { decision: "in_review" as const, at: CUT_US + 1n },
    ]) {
      const fixture = buildTwoSiteSqlFixture("S1", "2026-27");
      const northGuide = requireRow(fixture.sqlRows, IDS.northGuideCapture);
      const later = {
        id: `rev-later-${withdrawal.decision}`,
        capture_id: IDS.northGuideCapture,
        decision: withdrawal.decision,
        decided_at_us: withdrawal.at.toString(),
      };
      // SQL head moves to the newer decision; earlier published remains in reviews.
      northGuide.head_review = { ...later };
      northGuide.reviews.push(later);
      northGuide.review_count = "2";
      const rows = getReadyRows(inspectFixture(fixture));
      expect(getEntryResult(rows[0])).toStrictEqual(UNREVIEWED);
      expect(rows[1]).toStrictEqual(baseline[1]);
    }

    // 2) Retired source status is preserved verbatim without downgrade.
    const retired = buildTwoSiteSqlFixture("S1", "2026-27");
    requireRow(retired.sqlRows, IDS.northGuideCapture).source_status =
      "retired";
    const retiredRows = getReadyRows(inspectFixture(retired));
    expect(getEntryResult(retiredRows[0])).toStrictEqual({
      status: "not_analyzed",
      reason: "non_public_source",
    });
    expect(retiredRows[1]).toStrictEqual(baseline[1]);

    // 3) Purged original (D18) is explicitly tracked in inventory without leaking to student output.
    const purged = buildTwoSiteSqlFixture("S1", "2026-27");
    requireRow(purged.sqlRows, IDS.northGuideCapture).purged_at_us =
      CUT_US.toString();
    const purgedOut = inspectFixture(purged);
    expect(purgedOut.adapted.status).toBe("ready");
    if (purgedOut.adapted.status !== "ready") throw new Error("Expected ready");
    expect(purgedOut.adapted.inventory.purgedCaptureIds).toEqual([
      IDS.northGuideCapture,
    ]);
    assertNoPrivateProofLeak(purgedOut.inspection);
  });

  it("distinguishes present capture without decisions from absent capture and missing extraction", () => {
    const baseline = getReadyRows(
      inspectFixture(buildTwoSiteSqlFixture("S1", "2026-27")),
    );

    const absentRowFor = (
      captureId: string,
    ): OfferCaptureHistorySqlRowMutable => ({
      requested_capture_id: captureId,
      observed_at_us: CUT_US.toString(),
      capture_present: false,
      source_id: null,
      institution_id: null,
      source_status: null,
      robots_status: null,
      tdm_reservation: null,
      capture_id: null,
      capture_source_id: null,
      capture_source_url: null,
      capture_status: null,
      file_key: null,
      normalized_text_sha256: null,
      captured_at_us: null,
      purged_at_us: null,
      review_count: "0",
      head_review: null,
      reviews: [],
      extractions: [],
    });

    // 1) Present capture with 0 decisions -> present_without_decisions, unreviewed_source.
    const noDecisions = buildTwoSiteSqlFixture("S1", "2026-27");
    const guideNoRev = requireRow(noDecisions.sqlRows, IDS.northGuideCapture);
    guideNoRev.review_count = "0";
    guideNoRev.head_review = null;
    guideNoRev.reviews = [];
    const noDecOut = inspectFixture(noDecisions);
    const noDecRows = getReadyRows(noDecOut);
    if (noDecOut.adapted.status !== "ready") throw new Error("Expected ready");
    expect(
      noDecOut.adapted.inventory.presentWithoutDecisionsCaptureIds,
    ).toEqual([IDS.northGuideCapture]);
    expect(noDecOut.adapted.inventory.absentCaptureIds).toEqual([]);
    expect(
      noDecOut.adapted.inventory.presenceByCaptureId.get(IDS.northGuideCapture),
    ).toBe("present_without_decisions");
    // Coverage is explicit per present capture, never inferred from latestReviews.
    expect(noDecOut.adapted.inventory.completeCaptureIds).toContain(
      IDS.northGuideCapture,
    );
    expect(noDecOut.adapted.snapshot.latestReviews).toHaveLength(3);
    expect(getEntryResult(noDecRows[0])).toStrictEqual(UNREVIEWED);
    expect(noDecRows[1]).toStrictEqual(baseline[1]);

    // 2) Absent guide capture -> absent, excluded from completeCaptureIds, missing_guide_citation.
    const absentGuide = buildTwoSiteSqlFixture("S1", "2026-27");
    absentGuide.sqlRows[1] = absentRowFor(IDS.northGuideCapture);
    const absentOut = inspectFixture(absentGuide);
    const absentRows = getReadyRows(absentOut);
    if (absentOut.adapted.status !== "ready") throw new Error("Expected ready");
    expect(absentOut.adapted.inventory.absentCaptureIds).toEqual([
      IDS.northGuideCapture,
    ]);
    expect(
      absentOut.adapted.inventory.presentWithoutDecisionsCaptureIds,
    ).toEqual([]);
    expect(
      absentOut.adapted.inventory.presenceByCaptureId.get(
        IDS.northGuideCapture,
      ),
    ).toBe("absent");
    expect(absentOut.adapted.inventory.completeCaptureIds).not.toContain(
      IDS.northGuideCapture,
    );
    expect(getEntryResult(absentRows[0])).toStrictEqual(MISSING_GUIDE_CITATION);
    expect(absentRows[1]).toStrictEqual(baseline[1]);

    // 3) Absent annex capture -> offer itself becomes missing_source while south stays identical.
    const absentAnnex = buildTwoSiteSqlFixture("S1", "2026-27");
    absentAnnex.sqlRows[0] = absentRowFor(IDS.northAnnexCapture);
    const absentAnnexOut = inspectFixture(absentAnnex);
    const absentAnnexRows = getReadyRows(absentAnnexOut);
    expect(absentAnnexRows[0]).toStrictEqual(MISSING_SOURCE);
    expect(absentAnnexRows[1]).toStrictEqual(baseline[1]);

    // 4) Present guide capture without extraction -> missing_guide_citation, neighbor unchanged.
    const noExt = buildTwoSiteSqlFixture("S1", "2026-27");
    requireRow(noExt.sqlRows, IDS.northGuideCapture).extractions = [];
    const noExtOut = inspectFixture(noExt);
    const noExtRows = getReadyRows(noExtOut);
    if (noExtOut.adapted.status !== "ready") throw new Error("Expected ready");
    expect(
      noExtOut.adapted.inventory.presentWithoutExtractionsCaptureIds,
    ).toEqual([IDS.northGuideCapture]);
    expect(getEntryResult(noExtRows[0])).toStrictEqual(MISSING_GUIDE_CITATION);
    expect(noExtRows[1]).toStrictEqual(baseline[1]);
  });

  it.each([{ decision: "invalid" }, { decided_at_us: "invalid" }])(
    "keeps a disputed review withheld despite %j",
    (change) => {
      const fixture = buildTwoSiteSqlFixture("S1", "2025-26");
      const baseline = getReadyRows(inspectFixture(fixture));
      const north = requireRow(fixture.sqlRows, IDS.northGuideCapture);
      const rivalId = "cap-rival";
      const head = {
        id: "rev-rival",
        capture_id: rivalId,
        decision: "published",
        decided_at_us: REVIEWED_US.toString(),
      };
      const claim = {
        ...head,
        id: IDS.northGuideReview.toUpperCase(),
        ...change,
      };
      const indirect = {
        scope: makeScopesForPeriod("S1").south,
        selection: [IDS.northEdition],
      };
      for (const history of [true, false]) {
        const rival = {
          ...north,
          requested_capture_id: rivalId,
          capture_id: rivalId,
          extractions: [],
          head_review: history ? head : claim,
          reviews: history ? [head, claim] : [head],
          review_count: history ? 2 : 1,
        };
        for (const requested of [true, false]) {
          const requestedCaptureIds = [...fixture.requestedCaptureIds];
          if (requested) requestedCaptureIds.push(rivalId);
          const rows = [...fixture.sqlRows, rival];
          for (const sqlRows of [rows, rows.toReversed()]) {
            const read = parseOfferCaptureHistorySqlRows(
              requestedCaptureIds,
              sqlRows,
            );
            const out = inspectFixture(
              { ...fixture, requestedCaptureIds, sqlRows },
              [...TWO_OFFER_REQUESTS, indirect],
            );
            const [held, neighbor, other] = getReadyRows(out, "partial");
            if (read.status !== "partial" || out.adapted.status !== "partial")
              throw Error("Expected partial");
            const { inventory, snapshot } = out.adapted;
            expect(read.invalidCaptureIds).toStrictEqual([
              ...(history && requested ? [IDS.northGuideCapture] : []),
              ...(requested ? [rivalId] : []),
            ]);
            expect(read.unexpectedCaptureIds).toEqual(
              requested ? [] : [rivalId],
            );
            expect(read).toMatchObject(inventory);
            expect(read.coverageProvable).toBe(false);
            expect(read.latestReviews.map((r) => r.captureId)).toStrictEqual([
              IDS.northAnnexCapture,
              IDS.southAnnexCapture,
              IDS.southGuideCapture,
            ]);
            expect(snapshot.latestReviews).toStrictEqual(read.latestReviews);
            expect(snapshot.reviewHistory?.decisions).toStrictEqual(
              read.allDecisions,
            );
            expect(
              read.allDecisions.filter((r) => r.captureId === rivalId),
            ).toEqual([
              {
                id: head.id,
                captureId: rivalId,
                decision: "published",
                decidedAt: REVIEWED_US,
              },
            ]);
            expect(getEntryResult(held)).toStrictEqual(
              history && requested ? MISSING_GUIDE_CITATION : UNREVIEWED,
            );
            expect(neighbor).toStrictEqual(baseline[1]);
            expect(other).toMatchObject({ entries: [{ otherOffers: [] }] });
          }
        }
      }
    },
  );

  it("handles foreign IDs, cross-capture review theft, and ownership mismatches without tainting neighbors", () => {
    const baseline = getReadyRows(
      inspectFixture(buildTwoSiteSqlFixture("S1", "2026-27")),
    );

    // 1) Unrequested foreign SQL row claiming north's review ID (cross-capture theft).
    const foreign = buildTwoSiteSqlFixture("S1", "2026-27");
    const northRow = requireRow(foreign.sqlRows, IDS.northGuideCapture);
    foreign.sqlRows.push({
      ...structuredClone(northRow),
      requested_capture_id: "cap-foreign-outside",
      capture_id: "cap-foreign-outside",
      head_review: {
        id: IDS.northGuideReview.toUpperCase(),
        capture_id: "cap-foreign-outside",
        decision: "published",
        decided_at_us: REVIEWED_US.toString(),
      },
      reviews: [
        {
          id: IDS.northGuideReview.toUpperCase(),
          capture_id: "cap-foreign-outside",
          decision: "published",
          decided_at_us: REVIEWED_US.toString(),
        },
      ],
    });
    const foreignOut = inspectFixture(foreign);
    const foreignRows = getReadyRows(foreignOut, "partial");
    if (foreignOut.adapted.status !== "partial") {
      throw new Error("Expected partial");
    }
    expect(foreignOut.adapted.inventory.unexpectedCaptureIds).toEqual([
      "cap-foreign-outside",
    ]);
    expect(foreignOut.adapted.inventory.completeCaptureIds).not.toContain(
      "cap-foreign-outside",
    );
    expect(getEntryResult(foreignRows[0])).toStrictEqual(UNREVIEWED);
    expect(foreignRows[1]).toStrictEqual(baseline[1]);

    // 2) Cross-source mismatch on north capture (capture_source_id !== source_id).
    const crossSource = buildTwoSiteSqlFixture("S1", "2026-27");
    requireRow(crossSource.sqlRows, IDS.northGuideCapture).capture_source_id =
      IDS.southGuideSource;
    const crossOut = inspectFixture(crossSource);
    const crossRows = getReadyRows(crossOut, "partial");
    if (crossOut.adapted.status !== "partial")
      throw new Error("Expected partial");
    expect(crossOut.adapted.inventory.invalidCaptureIds).toEqual([
      IDS.northGuideCapture,
    ]);
    expect(getEntryResult(crossRows[0])).toStrictEqual(MISSING_GUIDE_CITATION);
    expect(crossRows[1]).toStrictEqual(baseline[1]);

    // 3) Cross-capture fragment ownership mismatch on north guide extraction.
    const crossFrag = buildTwoSiteSqlFixture("S1", "2026-27");
    const crossExt = requireAt(
      requireRow(crossFrag.sqlRows, IDS.northGuideCapture).extractions,
      0,
      "north extraction",
    );
    requireAt(crossExt.fragments, 0, "north fragment").capture_id =
      IDS.southGuideCapture;
    const crossFragOut = inspectFixture(crossFrag);
    const crossFragRows = getReadyRows(crossFragOut, "partial");
    if (crossFragOut.adapted.status !== "partial") {
      throw new Error("Expected partial");
    }
    expect(crossFragOut.adapted.inventory.invalidCaptureIds).toEqual([
      IDS.northGuideCapture,
    ]);
    expect(getEntryResult(crossFragRows[0])).toStrictEqual(
      MISSING_GUIDE_CITATION,
    );
    expect(crossFragRows[1]).toStrictEqual(baseline[1]);

    // 4) Dropped review mismatch (review_count !== reviews.length).
    const dropped = buildTwoSiteSqlFixture("S1", "2026-27");
    requireRow(dropped.sqlRows, IDS.northGuideCapture).review_count = "2";
    const droppedOut = inspectFixture(dropped);
    const droppedRows = getReadyRows(droppedOut, "partial");
    if (droppedOut.adapted.status !== "partial") {
      throw new Error("Expected partial");
    }
    expect(droppedOut.adapted.inventory.invalidCaptureIds).toEqual([
      IDS.northGuideCapture,
    ]);
    expect(getEntryResult(droppedRows[0])).toStrictEqual(
      MISSING_GUIDE_CITATION,
    );
    expect(droppedRows[1]).toStrictEqual(baseline[1]);
  });

  it("rejects mixed observations, missing authorization, missing caller parts, and cross-cut catalog/editorial", () => {
    const spy = vi.spyOn(provider, "provideOfferEvidence");
    try {
      // 1) Mixed SQL observation instants (1 µs apart) -> never calls provider.
      const mixed = buildTwoSiteSqlFixture("S1", "2026-27");
      requireRow(mixed.sqlRows, IDS.northGuideCapture).observed_at_us = (
        CUT_US + 1n
      ).toString();
      const mixedOut = inspectFixture(mixed);
      expect(mixedOut.adapted).toEqual({
        status: "mixed_observations",
        observedAtMicros: [CUT_US.toString(), (CUT_US + 1n).toString()],
      });
      expect(mixedOut.inspection).toEqual({
        status: "unverified_instant",
        coverage: null,
      });
      expect(spy).not.toHaveBeenCalled();

      // 2) Missing prior authorization -> rejected before touching provider.
      const unauth = buildTwoSiteSqlFixture("S1", "2026-27");
      const unauthOut = inspectEditorialEvidenceFromSqlRows(
        {
          ...unauth,
          caller: {
            ...unauth.caller,
            authorization: {
              authorizationVerified: false as unknown as true,
              action: "student.screening.read",
            },
          },
        },
        TWO_OFFER_REQUESTS,
      );
      expect(unauthOut.adapted).toEqual({
        status: "unauthorized",
        reason: "pre_authorization_required",
      });
      expect(unauthOut.inspection).toEqual({
        status: "unverified_instant",
        coverage: null,
      });
      expect(spy).not.toHaveBeenCalled();

      // 3) Missing caller parts -> explicitly rejected without fabricating defaults.
      const partialCaller = adaptOfferCaptureHistorySqlToEditorialSnapshot({
        requestedCaptureIds: unauth.requestedCaptureIds,
        sqlRows: unauth.sqlRows,
        caller: {
          authorization: unauth.caller.authorization,
        } as unknown as CallerEditorialSnapshotParts,
      });
      expect(partialCaller).toEqual({
        status: "invalid_caller_parts",
        missingFields: [
          "context",
          "offers",
          "conditions",
          "editions",
          "publications",
          "links",
          "catalog",
          "editorial",
        ],
      });

      // 4) Catalog from a different cut (-1 µs) is preserved verbatim -> held by offer-editorial-at.
      const staleCatalog = buildTwoSiteSqlFixture("S1", "2026-27");
      if (!staleCatalog.caller.catalog) throw new Error("Missing catalog");
      staleCatalog.caller = {
        ...staleCatalog.caller,
        catalog: {
          ...staleCatalog.caller.catalog,
          observedAt: CUT_US - 1n,
        },
      };
      const staleRows = getReadyRows(inspectFixture(staleCatalog));
      expect(getEntryResult(staleRows[0])).toStrictEqual(HELD);
      expect(getEntryResult(staleRows[1])).toStrictEqual(HELD);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("recovers cleanly after failure and composes end-to-end with @ea/sources reader and indirect otherOffers", async () => {
    // 1) Recovery after failure: first read fails (-1 µs pre-capture), second fresh read succeeds.
    const broken = buildTwoSiteSqlFixture("S1", "2026-27");
    const brokenNorth = requireRow(broken.sqlRows, IDS.northGuideCapture);
    brokenNorth.reviews.push({
      id: "rev-bad",
      capture_id: IDS.northGuideCapture,
      decision: "in_review",
      decided_at_us: (CAPTURED_US - 1n).toString(),
    });
    brokenNorth.review_count = "2";
    expect(
      getEntryResult(getReadyRows(inspectFixture(broken))[0]),
    ).toStrictEqual(UNREVIEWED);

    const recovered = buildTwoSiteSqlFixture("S1", "2026-27");
    const recoveredRows = getReadyRows(inspectFixture(recovered));
    expect(getEntryResult(recoveredRows[0])).toMatchObject({
      status: "accredited",
    });
    expect(getEntryResult(recoveredRows[1])).toMatchObject({
      status: "accredited",
    });

    // 2) Indirect otherOffers composition against edb0bd95: asking south about north's edition.
    const { south } = makeScopesForPeriod("S1");
    const indirectReq = [{ scope: south, selection: [IDS.northEdition] }];
    const okIndirect = getReadyRows(inspectFixture(recovered, indirectReq))[0];
    if (okIndirect?.status !== "ready") {
      throw new Error("Expected ready south row");
    }
    expect(okIndirect.entries[0]?.result).toStrictEqual({
      status: "not_analyzed",
      reason: "missing_link",
    });
    expect(okIndirect.entries[0]?.otherOffers).toMatchObject([
      { status: "accredited", reference: { scope: { siteId: "north" } } },
    ]);

    const badIndirect = getReadyRows(inspectFixture(broken, indirectReq))[0];
    if (badIndirect?.status !== "ready") {
      throw new Error("Expected ready south row");
    }
    expect(badIndirect.entries[0]?.otherOffers).toEqual([]);

    // 3) End-to-end composition through @ea/sources DB reader (mocked PG single query) -> adapter -> offer-editorial-at.
    const uuidIds = [
      "00000094-0415-4000-8000-000000000101",
      "00000094-0415-4000-8000-000000000102",
      "00000094-0415-4000-8000-000000000103",
      "00000094-0415-4000-8000-000000000104",
    ] as const;
    const rawRows: OfferCaptureHistorySqlRow[] = recovered.sqlRows.map(
      (row, idx) => {
        const uuid = requireAt(uuidIds, idx, "uuid");
        return {
          ...row,
          requested_capture_id: uuid,
          capture_id: uuid,
          head_review: row.head_review
            ? { ...row.head_review, capture_id: uuid }
            : null,
          reviews: row.reviews.map((r) => ({ ...r, capture_id: uuid })),
          extractions: row.extractions.map((e) => ({
            ...e,
            capture_id: uuid,
            fragments: e.fragments.map((f) => ({
              ...f,
              capture_id: uuid,
            })),
          })),
        };
      },
    );
    const execute = vi.fn(async () => ({ rows: rawRows }));
    const sourcesRead = await readOfferCaptureHistoryFromDb(
      {
        authorization: {
          authorizationVerified: true,
          action: "student.screening.read",
        },
        captureIds: uuidIds,
        cutoffMicros: CUT_US,
      },
      { execute } as unknown as Db,
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(sourcesRead.status).toBe("ready");
    if (sourcesRead.status !== "ready") throw new Error("Expected ready");
    expect(sourcesRead.observedAt).toBe(CUT_US);
    expect(sourcesRead.completeCaptureIds).toEqual(uuidIds);
    expect(sourcesRead.captures[1]?.capturedAt).toBe(CAPTURED_US);
    expect(sourcesRead.captures[1]?.extractions[0]?.extractedAt).toBe(
      EXTRACTED_US,
    );
    expect(sourcesRead.latestReviews[1]?.decidedAt).toBe(REVIEWED_US);
    expect(PUBLISHED_US).toBe(REVIEWED_US);

    // Also verify parser parity on non-UUID synthetic fixture IDs.
    const parsedParity = parseOfferCaptureHistorySqlRows(
      recovered.requestedCaptureIds,
      recovered.sqlRows,
    );
    expect(parsedParity.status).toBe("ready");
  });
});
