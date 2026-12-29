import { describe, expect, it } from "vitest";
import {
  adaptOfferCaptureHistorySqlToEditorialSnapshot,
  inspectEditorialEvidenceFromSqlRows,
} from "../packages/core/mobility/src/offer-editorial-sql-adapter.ts";
import {
  OFFER_CAPTURE_HISTORY_PG17_SQL,
  parseOfferCaptureHistorySqlRows,
} from "../packages/core/sources/src/offer-capture-history-reader.ts";
import {
  buildTwoSiteSqlFixture,
  CUT_US,
  IDS,
  type OfferCaptureHistorySqlRowMutable,
  TWO_OFFER_REQUESTS,
} from "./fixtures/offer-editorial-sql-fixture.ts";

// Synthetic PG17-shaped UUIDs aligned with Probe A (lectord09-logs/01-replay-d09-probe.json).
const U = {
  instOrigin: "11111111-0415-4000-8000-000000000001",
  instDest: "11111111-0415-4000-8000-000000000002",

  srcNorthAnnex: "00000092-0415-4000-8000-00000000010a",
  capNorthAnnex: "00000092-0415-4000-8000-00000000001a",
  extNorthAnnex: "00000092-0415-4000-8000-00000000020a",
  revNorthAnnex: "00000092-0415-4000-8000-00000000030a",

  srcNorthGuide: "00000092-0415-4000-8000-00000000012b",
  capNorthGuide: "00000092-0415-4000-8000-00000000002b",
  extNorthGuide: "00000092-0415-4000-8000-00000000022b",
  revNorthGuide: "00000092-0415-4000-8000-00000000032b",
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

  capExplicitAbsent: "00000092-0415-4000-8000-00000000006f",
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
  if (typeof value === "string") return (map.get(value) ?? value) as T;
  if (Array.isArray(value))
    return value.map((item) => remapStrings(item, map)) as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = remapStrings(v, map);
    return out as T;
  }
  return value;
}

function buildProbeAFixture() {
  const base = buildTwoSiteSqlFixture("S1", "2026-27");
  const northAnnexRow = base.sqlRows[0];
  const southAnnexRow = base.sqlRows[2];
  if (!northAnnexRow || !southAnnexRow) {
    throw new Error("Missing annex rows in base fixture");
  }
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
  (northAnnexRow.extractions[0]?.fragments ?? []).forEach((frag, idx) => {
    const mapped = NORTH_ANNEX_FRAGS[idx];
    if (mapped) map.set(frag.id, mapped);
  });
  (southAnnexRow.extractions[0]?.fragments ?? []).forEach((frag, idx) => {
    const mapped = SOUTH_ANNEX_FRAGS[idx];
    if (mapped) map.set(frag.id, mapped);
  });
  return {
    fixture: remapStrings(base, map),
    requests: remapStrings(TWO_OFFER_REQUESTS, map),
  };
}

function explicitAbsentRow(
  captureId: string,
): OfferCaptureHistorySqlRowMutable {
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

describe("M7-01 D09 Defect 1 · omitted SQL row vs explicit LEFT JOIN absent", () => {
  it("Probe A reader: classifies an omitted SQL row as invalid, distinct from explicit absent, across UUID casings", () => {
    const { fixture } = buildProbeAFixture();
    const northAnnexRow = fixture.sqlRows[0];
    if (!northAnnexRow) throw new Error("Missing north annex row");

    const requestedLower = [U.capNorthAnnex, U.capNorthGuide];
    const requestedUpper = requestedLower.map((id) => id.toUpperCase());

    const omittedLower = parseOfferCaptureHistorySqlRows(requestedLower, [
      northAnnexRow,
    ]);
    const omittedUpper = parseOfferCaptureHistorySqlRows(requestedUpper, [
      northAnnexRow,
    ]);
    const explicitAbsent = parseOfferCaptureHistorySqlRows(requestedLower, [
      northAnnexRow,
      explicitAbsentRow(U.capNorthGuide),
    ]);

    expect(omittedUpper).toStrictEqual(omittedLower);
    expect(omittedLower).not.toStrictEqual(explicitAbsent);

    expect(omittedLower.status).toBe("partial");
    if (omittedLower.status !== "partial") throw new Error("Expected partial");
    expect(omittedLower.invalidCaptureIds).toEqual([U.capNorthGuide]);
    expect(omittedLower.absentCaptureIds).toEqual([]);
    expect(omittedLower.presenceByCaptureId.get(U.capNorthGuide)).toBe(
      "invalid",
    );
    expect(omittedLower.completeCaptureIds).toEqual([U.capNorthAnnex]);
    expect(omittedLower.coverageProvable).toBe(false);

    expect(explicitAbsent.status).toBe("ready");
    if (explicitAbsent.status !== "ready") throw new Error("Expected ready");
    expect(explicitAbsent.absentCaptureIds).toEqual([U.capNorthGuide]);
    expect(explicitAbsent.invalidCaptureIds).toEqual([]);
    expect(explicitAbsent.presenceByCaptureId.get(U.capNorthGuide)).toBe(
      "absent",
    );
    expect(explicitAbsent.completeCaptureIds).toEqual([U.capNorthAnnex]);
    expect(explicitAbsent.coverageProvable).toBe(false);
    expect(OFFER_CAPTURE_HISTORY_PG17_SQL).toContain(
      "LEFT JOIN cap c ON c.id = req.capture_id",
    );
  });

  it("Probe A adapter & end-to-end: marks omitted row invalid, retains affected offer, and preserves explicit absent and neighbors", () => {
    const { fixture, requests } = buildProbeAFixture();
    const baseline = inspectEditorialEvidenceFromSqlRows(fixture, requests);
    if (baseline.inspection.status !== "inspected") {
      throw new Error("Expected inspected baseline");
    }

    // 1) Probe A: request [1a, 2b] while delivering only [row(1a)] -> invalid (not equal to explicit absent).
    const northAnnexRow = fixture.sqlRows[0];
    if (!northAnnexRow) throw new Error("Missing north annex row");
    const omittedPairAdapter = adaptOfferCaptureHistorySqlToEditorialSnapshot({
      requestedCaptureIds: [U.capNorthAnnex, U.capNorthGuide],
      sqlRows: [northAnnexRow],
      caller: fixture.caller,
    });
    const explicitPairAdapter = adaptOfferCaptureHistorySqlToEditorialSnapshot({
      requestedCaptureIds: [U.capNorthAnnex, U.capNorthGuide],
      sqlRows: [northAnnexRow, explicitAbsentRow(U.capNorthGuide)],
      caller: fixture.caller,
    });
    expect(omittedPairAdapter).not.toStrictEqual(explicitPairAdapter);
    expect(explicitPairAdapter).toMatchObject({
      status: "ready",
      inventory: {
        absentCaptureIds: [U.capNorthGuide],
        invalidCaptureIds: [],
        unexpectedCaptureIds: [],
        coverageProvable: false,
      },
    });
    expect(omittedPairAdapter.status).toBe("partial");
    if (omittedPairAdapter.status !== "partial") {
      throw new Error("Expected partial");
    }
    expect(omittedPairAdapter.inventory.invalidCaptureIds).toEqual([
      U.capNorthGuide,
    ]);
    expect(omittedPairAdapter.inventory.absentCaptureIds).toEqual([]);
    expect(
      omittedPairAdapter.inventory.presenceByCaptureId.get(U.capNorthGuide),
    ).toBe("invalid");
    expect(omittedPairAdapter.inventory.coverageProvable).toBe(false);

    // 2) Full batch with north guide row omitted (plus explicit absent UUID & mixed casing):
    //    omitted -> invalid + retained, explicit absent -> absent, south neighbor -> unchanged.
    const batchIdsMixed = [
      U.capNorthAnnex.toUpperCase(),
      U.capNorthGuide.toUpperCase(),
      U.capSouthAnnex,
      U.capSouthGuide.toUpperCase(),
      U.capExplicitAbsent.toUpperCase(),
    ];
    const rowsWithoutNorthGuide = [
      ...fixture.sqlRows.filter(
        (row) => row.requested_capture_id !== U.capNorthGuide,
      ),
      explicitAbsentRow(U.capExplicitAbsent),
    ];
    const omittedGuideOut = inspectEditorialEvidenceFromSqlRows(
      {
        requestedCaptureIds: batchIdsMixed,
        sqlRows: rowsWithoutNorthGuide,
        caller: fixture.caller,
      },
      requests,
    );
    expect(omittedGuideOut.adapted.status).toBe("partial");
    if (omittedGuideOut.adapted.status !== "partial") {
      throw new Error("Expected partial");
    }
    expect(omittedGuideOut.adapted.inventory.invalidCaptureIds).toEqual([
      U.capNorthGuide,
    ]);
    expect(omittedGuideOut.adapted.inventory.absentCaptureIds).toEqual([
      U.capExplicitAbsent,
    ]);
    expect(
      omittedGuideOut.adapted.inventory.presenceByCaptureId.get(
        U.capNorthGuide,
      ),
    ).toBe("invalid");
    expect(
      omittedGuideOut.adapted.inventory.presenceByCaptureId.get(
        U.capExplicitAbsent,
      ),
    ).toBe("absent");
    expect(omittedGuideOut.adapted.inventory.completeCaptureIds).not.toContain(
      U.capNorthGuide,
    );
    expect(omittedGuideOut.adapted.inventory.coverageProvable).toBe(false);

    expect(omittedGuideOut.inspection.status).toBe("inspected");
    if (omittedGuideOut.inspection.status !== "inspected") {
      throw new Error("Expected inspected");
    }
    expect(omittedGuideOut.inspection.coverage).toBeNull();
    const [northRow, southRow] = omittedGuideOut.inspection.rows;
    expect(northRow?.status).toBe("ready");
    if (northRow?.status !== "ready") throw new Error("Expected ready north");
    expect(northRow.entries[0]?.result).toStrictEqual({
      status: "not_analyzed",
      reason: "missing_guide_citation",
    });
    expect(southRow).toStrictEqual(baseline.inspection.rows[1]);

    // 3) Full batch with north annex row omitted -> invalid + offer retained as missing_source, south unchanged.
    const rowsWithoutNorthAnnex = fixture.sqlRows.filter(
      (row) => row.requested_capture_id !== U.capNorthAnnex,
    );
    const omittedAnnexOut = inspectEditorialEvidenceFromSqlRows(
      {
        requestedCaptureIds: fixture.requestedCaptureIds,
        sqlRows: rowsWithoutNorthAnnex,
        caller: fixture.caller,
      },
      requests,
    );
    expect(omittedAnnexOut.adapted.status).toBe("partial");
    if (omittedAnnexOut.adapted.status !== "partial") {
      throw new Error("Expected partial");
    }
    expect(omittedAnnexOut.adapted.inventory.invalidCaptureIds).toEqual([
      U.capNorthAnnex,
    ]);
    expect(omittedAnnexOut.adapted.inventory.absentCaptureIds).toEqual([]);
    expect(
      omittedAnnexOut.adapted.inventory.presenceByCaptureId.get(
        U.capNorthAnnex,
      ),
    ).toBe("invalid");
    expect(omittedAnnexOut.inspection.status).toBe("inspected");
    if (omittedAnnexOut.inspection.status !== "inspected") {
      throw new Error("Expected inspected");
    }
    expect(omittedAnnexOut.inspection.rows[0]).toStrictEqual({
      status: "not_analyzed",
      reason: "missing_source",
    });
    expect(omittedAnnexOut.inspection.rows[1]).toStrictEqual(
      baseline.inspection.rows[1],
    );
  });
});

describe("M7-01 SQL row integrity across reader and adapter", () => {
  const { fixture, requests } = buildProbeAFixture();
  const north = fixture.sqlRows[1];
  if (!north?.head_review) throw Error("Missing north guide");
  const head = north.head_review;
  const absent = explicitAbsentRow(U.capNorthGuide);
  const baseline = inspectEditorialEvidenceFromSqlRows(fixture, requests);

  function expectInvalidGuide(row: OfferCaptureHistorySqlRowMutable) {
    const sqlRows = fixture.sqlRows.with(1, row).reverse();
    const read = parseOfferCaptureHistorySqlRows(
      fixture.requestedCaptureIds,
      sqlRows,
    );
    const { adapted, inspection } = inspectEditorialEvidenceFromSqlRows(
      { ...fixture, sqlRows },
      requests,
    );
    expect([read.status, adapted.status]).toStrictEqual(["partial", "partial"]);
    if (read.status !== "partial" || adapted.status !== "partial")
      throw Error("Expected partial");
    for (const inventory of [read, adapted.inventory]) {
      expect(inventory.invalidCaptureIds).toStrictEqual([U.capNorthGuide]);
      expect(inventory.presenceByCaptureId.get(U.capNorthGuide)).toBe(
        "invalid",
      );
      expect(inventory.absentCaptureIds).toStrictEqual([]);
      expect(inventory.unexpectedCaptureIds).toStrictEqual([]);
      expect(inventory.completeCaptureIds).toStrictEqual([
        U.capNorthAnnex,
        U.capSouthAnnex,
        U.capSouthGuide,
      ]);
      expect(inventory.coverageProvable).toBe(false);
    }
    expect(adapted.snapshot.latestReviews).toStrictEqual(read.latestReviews);
    expect(adapted.snapshot.reviewHistory?.decisions).toStrictEqual(
      read.allDecisions,
    );
    for (const rows of [
      read.latestReviews,
      read.captures,
      adapted.snapshot.data.captures,
    ]) {
      expect(rows.map((item) => item.captureId)).not.toContain(U.capNorthGuide);
    }
    if (
      inspection.status !== "inspected" ||
      baseline.inspection.status !== "inspected"
    ) {
      throw Error("Expected inspected");
    }
    expect(inspection.coverage).toBeNull();
    const [held, neighbor] = inspection.rows;
    if (held?.status !== "ready") throw Error("Expected north row");
    expect(held.entries[0]?.result).toStrictEqual({
      status: "not_analyzed",
      reason: "missing_guide_citation",
    });
    expect(neighbor).toStrictEqual(baseline.inspection.rows[1]);
    return read.allDecisions.filter((d) => d.captureId === U.capNorthGuide);
  }

  it.each([
    "source_id",
    "institution_id",
    "source_status",
    "robots_status",
    "tdm_reservation",
    "capture_id",
    "capture_source_id",
    "capture_source_url",
    "capture_status",
    "file_key",
    "normalized_text_sha256",
    "captured_at_us",
    "purged_at_us",
    "head_review",
    "reviews",
    "extractions",
    "review_count",
  ] as const)("rejects an absent row with residual %s", (key) => {
    expectInvalidGuide({ ...absent, [key]: north[key] ?? CUT_US.toString() });
  });

  it.each([
    { capture_present: null },
    { capture_present: 0 },
    { reviews: null },
    { extractions: {} },
    { review_count: "invalid" },
    { review_count: null },
  ])(
    "requires an explicit boolean, zero count and empty arrays (%j)",
    (change) => {
      expectInvalidGuide({
        ...absent,
        ...change,
      } as OfferCaptureHistorySqlRowMutable);
    },
  );

  it.each([
    { id: "missing-head" },
    { decision: "rejected" },
    { decided_at_us: (BigInt(head.decided_at_us) + 1n).toString() },
  ])("rejects a head that differs from its history (%j)", (change) => {
    expectInvalidGuide({ ...north, head_review: { ...head, ...change } });
  });

  it("retains a later rejection after the cut even when the head still claims publication", () => {
    const later = {
      ...head,
      id: "00000092-0415-4000-8000-00000000033b",
      decision: "rejected",
      decided_at_us: (CUT_US + 10n).toString(),
    };
    const claims = expectInvalidGuide({
      ...north,
      reviews: [head, later],
      review_count: "2",
    });
    expect(claims.map((d) => [d.id, d.decision, d.decidedAt])).toStrictEqual([
      [head.id, "published", BigInt(head.decided_at_us)],
      [later.id, "rejected", CUT_US + 10n],
    ]);
  });

  it("rejects both histories claiming one decision across captures before selection", () => {
    const rows = structuredClone(fixture.sqlRows);
    const south = rows[3];
    if (!south?.head_review) throw Error("Missing south guide");
    south.head_review = { ...south.head_review, id: head.id.toUpperCase() };
    south.reviews = [{ ...south.head_review }];
    const read = parseOfferCaptureHistorySqlRows(
      fixture.requestedCaptureIds,
      rows,
    );
    const { adapted, inspection } = inspectEditorialEvidenceFromSqlRows(
      { ...fixture, sqlRows: rows.toReversed() },
      requests.slice(0, 1),
    );
    expect([read.status, adapted.status]).toStrictEqual(["partial", "partial"]);
    if (read.status !== "partial" || adapted.status !== "partial")
      throw Error("Expected partial");
    for (const inventory of [read, adapted.inventory]) {
      expect(inventory.invalidCaptureIds).toStrictEqual([
        U.capNorthGuide,
        U.capSouthGuide,
      ]);
      expect(inventory.completeCaptureIds).toStrictEqual([
        U.capNorthAnnex,
        U.capSouthAnnex,
      ]);
    }
    expect(read.allDecisions).toHaveLength(4);
    expect(adapted.snapshot.reviewHistory?.decisions).toStrictEqual(
      read.allDecisions,
    );
    expect(inspection).toMatchObject({
      status: "inspected",
      coverage: null,
      rows: [
        {
          entries: [
            {
              result: {
                status: "not_analyzed",
                reason: "missing_guide_citation",
              },
            },
          ],
        },
      ],
    });
  });

  it("rejects duplicate review ids even when the count matches", () => {
    expectInvalidGuide({
      ...north,
      reviews: [head, { ...head, id: head.id.toUpperCase() }],
      review_count: 2,
    });
  });
});
