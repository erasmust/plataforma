import type { Db } from "@ea/db";
import { describe, expect, it, vi } from "vitest";
import {
  adaptOfferCaptureHistorySqlToEditorialSnapshot,
  inspectEditorialEvidenceFromSqlRows,
} from "../packages/core/mobility/src/offer-editorial-sql-adapter.ts";
import * as provider from "../packages/core/mobility/src/offer-evidence-provider.ts";
import {
  type OfferCaptureHistorySqlRow,
  readOfferCaptureHistoryFromDb,
} from "../packages/core/sources/src/offer-capture-history-reader.ts";
import {
  buildTwoSiteSqlFixture,
  CAPTURED_US,
  CUT_US,
  EXTRACTED_US,
  FILE_KEY,
  IDS,
  type OfferCaptureHistorySqlRowMutable,
  REVIEWED_US,
  TEXT_SHA,
  TWO_OFFER_REQUESTS,
} from "./fixtures/offer-editorial-sql-fixture.ts";

// Synthetic PG17-shaped UUIDs (hex letters a-f) with aligned institution scopes.
const U = {
  instOrigin: "11111111-0415-4000-8000-000000000001",
  instDest: "11111111-0415-4000-8000-000000000002",

  srcNorthAnnex: "00000092-0415-4000-8000-00000000010a",
  capNorthAnnex: "00000092-0415-4000-8000-00000000001a",
  extNorthAnnex: "00000092-0415-4000-8000-00000000020a",
  revNorthAnnex: "00000092-0415-4000-8000-00000000030a",

  srcNorthGuide: "00000092-0415-4000-8000-00000000012b",
  capNorthGuide: "aabbccdd-0415-4000-8000-00000000002b",
  extNorthGuide: "00000092-0415-4000-8000-00000000022b",
  revNorthGuide: "00000092-0415-4000-8000-00000000032b",
  revNorthGuidePrior: "00000092-0415-4000-8000-00000000039b",
  fragNorthGuide: "00000092-0415-4000-8000-00000000042b",

  srcSouthAnnex: "00000092-0415-4000-8000-00000000013c",
  capSouthAnnex: "00000092-0415-4000-8000-00000000003c",
  extSouthAnnex: "00000092-0415-4000-8000-00000000023c",
  revSouthAnnex: "00000092-0415-4000-8000-00000000033c",

  srcSouthGuide: "00000092-0415-4000-8000-00000000014d",
  capSouthGuide: "00000092-0415-4000-8000-00000000004d",
  extSouthGuide: "00000092-0415-4000-8000-00000000024d",
  revSouthGuide: "00000092-0415-4000-8000-00000000034d",
  fragSouthGuide: "00000092-0415-4000-8000-00000000044d",

  capAbsent: "00000092-0415-4000-8000-00000000006f",
  capForeign: "00000092-0415-4000-8000-00000000007e",
  srcForeign: "00000092-0415-4000-8000-00000000017e",
  revForeign: "00000092-0415-4000-8000-00000000037e",
} as const;

const NORTH_ANNEX_FRAGS = [
  "00000092-0415-4000-8000-000000000501",
  "00000092-0415-4000-8000-000000000502",
  "00000092-0415-4000-8000-000000000503",
  "00000092-0415-4000-8000-000000000504",
  "00000092-0415-4000-8000-000000000505",
] as const;

const SOUTH_ANNEX_FRAGS = [
  "00000092-0415-4000-8000-000000000601",
  "00000092-0415-4000-8000-000000000602",
  "00000092-0415-4000-8000-000000000603",
  "00000092-0415-4000-8000-000000000604",
  "00000092-0415-4000-8000-000000000605",
] as const;

function remapStrings<T>(value: T, map: ReadonlyMap<string, string>): T {
  if (typeof value === "string") {
    return (map.get(value) ?? value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => remapStrings(item, map)) as T;
  }
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = remapStrings(v, map);
    }
    return out as T;
  }
  return value;
}

function buildPg17UuidFixture() {
  const base = buildTwoSiteSqlFixture("S1", "2026-27");
  const northAnnexRow = base.sqlRows[0];
  const southAnnexRow = base.sqlRows[2];
  if (!northAnnexRow || !southAnnexRow) {
    throw new Error("Missing annex rows in base fixture");
  }
  const northFrags = northAnnexRow.extractions[0]?.fragments ?? [];
  const southFrags = southAnnexRow.extractions[0]?.fragments ?? [];

  const map = new Map<string, string>([
    ["origin", U.instOrigin],
    ["destination", U.instDest],

    [IDS.northAnnexSource, U.srcNorthAnnex],
    [IDS.northAnnexCapture, U.capNorthAnnex],
    [IDS.northAnnexExtraction, U.extNorthAnnex],
    [IDS.northAnnexReview, U.revNorthAnnex],

    [IDS.northGuideSource, U.srcNorthGuide],
    [IDS.northGuideCapture, U.capNorthGuide],
    [IDS.northGuideExtraction, U.extNorthGuide],
    [IDS.northGuideReview, U.revNorthGuide],
    ["code-north", U.fragNorthGuide],

    [IDS.southAnnexSource, U.srcSouthAnnex],
    [IDS.southAnnexCapture, U.capSouthAnnex],
    [IDS.southAnnexExtraction, U.extSouthAnnex],
    [IDS.southAnnexReview, U.revSouthAnnex],

    [IDS.southGuideSource, U.srcSouthGuide],
    [IDS.southGuideCapture, U.capSouthGuide],
    [IDS.southGuideExtraction, U.extSouthGuide],
    [IDS.southGuideReview, U.revSouthGuide],
    ["code-south", U.fragSouthGuide],
  ]);

  northFrags.forEach((frag, idx) => {
    const mapped = NORTH_ANNEX_FRAGS[idx];
    if (mapped) map.set(frag.id, mapped);
  });
  southFrags.forEach((frag, idx) => {
    const mapped = SOUTH_ANNEX_FRAGS[idx];
    if (mapped) map.set(frag.id, mapped);
  });

  return {
    fixture: remapStrings(base, map),
    requests: remapStrings(TWO_OFFER_REQUESTS, map),
  };
}

function absentPgRow(captureId: string): OfferCaptureHistorySqlRowMutable {
  return {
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
  };
}

describe("M7-01 PG17 UUID casing normalization across reader and adapter", () => {
  it("produces identical positive accredited results for lowercase, uppercase and mixed-case UUID requests", async () => {
    const { fixture, requests } = buildPg17UuidFixture();
    const lowerIds = [...fixture.requestedCaptureIds];
    const upperIds = lowerIds.map((id) => id.toUpperCase());
    const mixedIds = [
      U.capNorthAnnex.toUpperCase(),
      "AaBbCcDd-0415-4000-8000-00000000002B",
      U.capSouthAnnex,
      U.capSouthGuide.toUpperCase(),
    ];

    const outLower = inspectEditorialEvidenceFromSqlRows(
      { ...fixture, requestedCaptureIds: lowerIds },
      requests,
    );
    const outUpper = inspectEditorialEvidenceFromSqlRows(
      { ...fixture, requestedCaptureIds: upperIds },
      requests,
    );
    const outMixed = inspectEditorialEvidenceFromSqlRows(
      { ...fixture, requestedCaptureIds: mixedIds },
      requests,
    );

    expect(outUpper).toStrictEqual(outLower);
    expect(outMixed).toStrictEqual(outLower);
    expect(outLower.adapted.status).toBe("ready");
    if (outLower.adapted.status !== "ready") throw Error("Expected ready");
    expect(outLower.adapted.inventory.requestedCaptureIds).toEqual(lowerIds);
    expect(outLower.adapted.inventory.completeCaptureIds).toEqual(lowerIds);
    expect(outLower.adapted.inventory.absentCaptureIds).toEqual([]);
    expect(outLower.adapted.inventory.unexpectedCaptureIds).toEqual([]);
    expect(outLower.adapted.inventory.coverageProvable).toBe(false);

    expect(outLower.inspection.status).toBe("inspected");
    if (outLower.inspection.status !== "inspected") {
      throw Error("Expected inspected");
    }
    expect(outLower.inspection.coverage).toBeNull();
    const [northRow, southRow] = outLower.inspection.rows;
    expect(northRow?.status).toBe("ready");
    expect(southRow?.status).toBe("ready");
    if (northRow?.status !== "ready" || southRow?.status !== "ready") {
      throw Error("Expected ready rows");
    }
    expect(northRow.entries[0]?.result).toMatchObject({ status: "accredited" });
    expect(southRow.entries[0]?.result).toMatchObject({ status: "accredited" });

    // Real DB reader path (with mocked PG17 lowercase rows) agrees identically across casings.
    const execute = vi.fn(async () => ({
      rows: fixture.sqlRows as readonly OfferCaptureHistorySqlRow[],
    }));
    const auth = {
      authorizationVerified: true as const,
      action: "student.screening.read",
    };
    const dbLower = await readOfferCaptureHistoryFromDb(
      { authorization: auth, captureIds: lowerIds, cutoffMicros: CUT_US },
      { execute } as unknown as Db,
    );
    const dbMixed = await readOfferCaptureHistoryFromDb(
      { authorization: auth, captureIds: mixedIds, cutoffMicros: CUT_US },
      { execute } as unknown as Db,
    );
    expect(dbMixed).toStrictEqual(dbLower);
    expect(dbLower.status).toBe("ready");
    if (dbLower.status !== "ready") throw Error("Expected ready");
    expect(dbLower.completeCaptureIds).toEqual(lowerIds);
    expect(dbLower.coverageProvable).toBe(false);
  });

  it.each([-1n, 0n, 1n])(
    "preserves exact -1/0/+1 µs decision boundary identically across lowercase, uppercase and mixed UUID requests (%s µs)",
    (delta) => {
      const { fixture, requests } = buildPg17UuidFixture();
      const northGuide = fixture.sqlRows[1];
      if (!northGuide) throw Error("Missing north guide row");
      northGuide.reviews.push({
        id: U.revNorthGuidePrior,
        capture_id: U.capNorthGuide,
        decision: "in_review",
        decided_at_us: (CAPTURED_US + delta).toString(),
      });
      northGuide.review_count = "2";

      const lowerIds = [...fixture.requestedCaptureIds];
      const upperIds = lowerIds.map((id) => id.toUpperCase());
      const mixedIds = [
        U.capNorthAnnex.toUpperCase(),
        "AaBbCcDd-0415-4000-8000-00000000002B",
        U.capSouthAnnex,
        U.capSouthGuide.toUpperCase(),
      ];

      const lower = inspectEditorialEvidenceFromSqlRows(
        { ...fixture, requestedCaptureIds: lowerIds },
        requests,
      );
      const upper = inspectEditorialEvidenceFromSqlRows(
        { ...fixture, requestedCaptureIds: upperIds },
        requests,
      );
      const mixed = inspectEditorialEvidenceFromSqlRows(
        { ...fixture, requestedCaptureIds: mixedIds },
        requests,
      );
      expect(upper).toStrictEqual(lower);
      expect(mixed).toStrictEqual(lower);

      if (lower.inspection.status !== "inspected") {
        throw Error("Expected inspected");
      }
      const [northRow, southRow] = lower.inspection.rows;
      if (northRow?.status !== "ready" || southRow?.status !== "ready") {
        throw Error("Expected ready rows");
      }
      expect(northRow.entries[0]?.result).toMatchObject(
        delta < 0n
          ? { status: "not_analyzed", reason: "unreviewed_source" }
          : { status: "accredited" },
      );
      expect(southRow.entries[0]?.result).toMatchObject({
        status: "accredited",
      });
      expect(lower.inspection.coverage).toBeNull();
    },
  );

  it("handles absent and present-without-decisions UUIDs identically across casings without marking coverage provable", () => {
    const { fixture, requests } = buildPg17UuidFixture();
    const northGuide = fixture.sqlRows[1];
    if (!northGuide) throw Error("Missing north guide row");
    northGuide.review_count = "0";
    northGuide.head_review = null;
    northGuide.reviews = [];

    const withAbsentIds = [...fixture.requestedCaptureIds, U.capAbsent];
    const withAbsentRows = [...fixture.sqlRows, absentPgRow(U.capAbsent)];

    const lower = inspectEditorialEvidenceFromSqlRows(
      {
        ...fixture,
        requestedCaptureIds: withAbsentIds,
        sqlRows: withAbsentRows,
      },
      requests,
    );
    const upper = inspectEditorialEvidenceFromSqlRows(
      {
        ...fixture,
        requestedCaptureIds: withAbsentIds.map((id) => id.toUpperCase()),
        sqlRows: withAbsentRows,
      },
      requests,
    );
    expect(upper).toStrictEqual(lower);
    expect(lower.adapted.status).toBe("ready");
    if (lower.adapted.status !== "ready") throw Error("Expected ready");
    expect(lower.adapted.inventory.presentWithoutDecisionsCaptureIds).toEqual([
      U.capNorthGuide,
    ]);
    expect(lower.adapted.inventory.absentCaptureIds).toEqual([U.capAbsent]);
    expect(lower.adapted.inventory.unexpectedCaptureIds).toEqual([]);
    expect(lower.adapted.inventory.coverageProvable).toBe(false);
  });

  it("rejects duplicate-by-casing inventory, respects literal non-UUIDs, catches row collisions, and isolates foreign rows", () => {
    const { fixture, requests } = buildPg17UuidFixture();
    const spy = vi.spyOn(provider, "provideOfferEvidence");

    try {
      // 1) Duplicate by casing in requestedCaptureIds fails before calling provider.
      const dup = inspectEditorialEvidenceFromSqlRows(
        {
          ...fixture,
          requestedCaptureIds: [U.capNorthAnnex, U.capNorthAnnex.toUpperCase()],
        },
        requests,
      );
      expect(dup.adapted).toEqual({
        status: "invalid_inventory",
        reason: "duplicate_capture_id",
      });
      expect(dup.inspection).toEqual({
        status: "unverified_instant",
        coverage: null,
      });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }

    // 2) Literal non-UUID identifiers are never canonicalized.
    const literalBase = buildTwoSiteSqlFixture("S1", "2026-27");
    const literalMismatch = structuredClone(literalBase);
    const firstRow = literalMismatch.sqlRows[0];
    if (!firstRow) throw Error("Missing first row");
    firstRow.requested_capture_id = firstRow.requested_capture_id.toUpperCase();
    const literalAdapted =
      adaptOfferCaptureHistorySqlToEditorialSnapshot(literalMismatch);
    expect(literalAdapted.status).toBe("partial");
    if (literalAdapted.status !== "partial") throw Error("Expected partial");
    expect(literalAdapted.inventory.absentCaptureIds).toEqual([]);
    expect(literalAdapted.inventory.invalidCaptureIds).toEqual([
      IDS.northAnnexCapture,
    ]);
    expect(literalAdapted.inventory.unexpectedCaptureIds).toEqual([
      IDS.northAnnexCapture.toUpperCase(),
    ]);

    expect(
      literalAdapted.inventory.presenceByCaptureId.get(IDS.northAnnexCapture),
    ).toBe("invalid");
    expect(literalAdapted.inventory.completeCaptureIds).toStrictEqual(
      literalBase.requestedCaptureIds.slice(1),
    );
    const literalOk = inspectEditorialEvidenceFromSqlRows(
      literalBase,
      TWO_OFFER_REQUESTS,
    );
    const literalHeld = inspectEditorialEvidenceFromSqlRows(
      literalMismatch,
      TWO_OFFER_REQUESTS,
    );
    if (
      literalOk.inspection.status !== "inspected" ||
      literalHeld.inspection.status !== "inspected"
    ) {
      throw Error("Expected inspected");
    }
    expect(literalHeld.inspection.rows[0]).toStrictEqual({
      status: "not_analyzed",
      reason: "missing_source",
    });
    expect(literalHeld.inspection.rows[1]).toStrictEqual(
      literalOk.inspection.rows[1],
    );

    // 3) Duplicate SQL rows differing only in UUID casing collide as invalid without tainting south.
    const baseline = inspectEditorialEvidenceFromSqlRows(fixture, requests);
    if (baseline.inspection.status !== "inspected") {
      throw Error("Expected inspected");
    }
    const colliding = structuredClone(fixture);
    colliding.sqlRows.push(absentPgRow(U.capNorthGuide.toUpperCase()));
    const collisionOut = inspectEditorialEvidenceFromSqlRows(
      {
        ...colliding,
        requestedCaptureIds: colliding.requestedCaptureIds.map((id) =>
          id.toUpperCase(),
        ),
      },
      requests,
    );
    expect(collisionOut.adapted.status).toBe("partial");
    if (collisionOut.adapted.status !== "partial")
      throw Error("Expected partial");
    expect(collisionOut.adapted.inventory.invalidCaptureIds).toEqual([
      U.capNorthGuide,
    ]);
    expect(collisionOut.adapted.inventory.completeCaptureIds).not.toContain(
      U.capNorthGuide,
    );
    if (collisionOut.inspection.status !== "inspected") {
      throw Error("Expected inspected");
    }
    const [northCollisionRow, southCollisionRow] = collisionOut.inspection.rows;
    expect(northCollisionRow?.status).toBe("ready");
    if (northCollisionRow?.status !== "ready") throw Error("Expected ready");
    expect(northCollisionRow.entries[0]?.result).toEqual({
      status: "not_analyzed",
      reason: "missing_guide_citation",
    });
    expect(southCollisionRow).toStrictEqual(baseline.inspection.rows[1]);

    // 4) Genuinely foreign UUID row stays in unexpectedCaptureIds without mixing sister captures.
    const withForeign = structuredClone(fixture);
    withForeign.sqlRows.push({
      requested_capture_id: U.capForeign,
      observed_at_us: CUT_US.toString(),
      capture_present: true,
      source_id: U.srcForeign,
      institution_id: U.instDest,
      source_status: "active",
      robots_status: "allowed",
      tdm_reservation: "none",
      capture_id: U.capForeign,
      capture_source_id: U.srcForeign,
      capture_source_url: "https://example.org/foreign-guide",
      capture_status: "downloaded",
      file_key: FILE_KEY,
      normalized_text_sha256: TEXT_SHA,
      captured_at_us: CAPTURED_US.toString(),
      purged_at_us: null,
      review_count: "1",
      head_review: {
        id: U.revForeign,
        capture_id: U.capForeign,
        decision: "published",
        decided_at_us: REVIEWED_US.toString(),
      },
      reviews: [
        {
          id: U.revForeign,
          capture_id: U.capForeign,
          decision: "published",
          decided_at_us: REVIEWED_US.toString(),
        },
      ],
      extractions: [
        {
          extraction_id: "00000092-0415-4000-8000-00000000027e",
          capture_id: U.capForeign,
          extracted_at_us: EXTRACTED_US.toString(),
          private_course_catalogue: false,
          fragments: [],
        },
      ],
    });
    const foreignOut = inspectEditorialEvidenceFromSqlRows(
      {
        ...withForeign,
        requestedCaptureIds: withForeign.requestedCaptureIds.map((id) =>
          id.toUpperCase(),
        ),
      },
      requests,
    );
    expect(foreignOut.adapted.status).toBe("partial");
    if (foreignOut.adapted.status !== "partial")
      throw Error("Expected partial");
    expect(foreignOut.adapted.inventory.unexpectedCaptureIds).toEqual([
      U.capForeign,
    ]);
    expect(foreignOut.adapted.inventory.completeCaptureIds).toEqual(
      fixture.requestedCaptureIds,
    );
    expect(foreignOut.adapted.inventory.coverageProvable).toBe(false);
    expect(foreignOut.inspection).toStrictEqual(baseline.inspection);
  });
});
