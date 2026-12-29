import type { Db } from "@ea/db";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import {
  buildOfferCaptureHistorySqlQuery,
  formatMicrosAsPgTimestamptz,
  OFFER_CAPTURE_HISTORY_PG17_SQL,
  type OfferCaptureHistorySqlRow,
  parseExactMicros,
  parseOfferCaptureHistorySqlRows,
  readOfferCaptureHistoryFromDb,
} from "./offer-capture-history-reader.ts";

const CAP_A = "00000094-0415-4000-8000-000000000003";
const CAP_B = "00000094-0415-4000-8000-000000000013";
const SRC_A = "00000094-0415-4000-8000-000000000002";
const EXT_A = "00000094-0415-4000-8000-000000000004";
const REV_1 = "00000094-0415-4000-8000-000000000009";
const REV_2 = "00000094-0415-4000-8000-000000000005";

// 2040-01-01 00:00:00.123400+00 in exact epoch microseconds (matching cut.sql).
const BASE_US = 2_208_988_800_123_400n;
const CUT_US = BASE_US + 3n;

function presentRow(
  overrides: Partial<OfferCaptureHistorySqlRow> = {},
): OfferCaptureHistorySqlRow {
  const head = {
    id: REV_2,
    capture_id: CAP_A,
    decision: "published",
    decided_at_us: (BASE_US + 2n).toString(),
  };
  const prior = {
    id: REV_1,
    capture_id: CAP_A,
    decision: "in_review",
    decided_at_us: BASE_US.toString(),
  };
  return {
    requested_capture_id: CAP_A,
    observed_at_us: CUT_US.toString(),
    capture_present: true,
    source_id: SRC_A,
    institution_id: "00000094-0415-4000-8000-000000000001",
    source_status: "active",
    robots_status: "allowed",
    tdm_reservation: "none",
    capture_id: CAP_A,
    capture_source_id: SRC_A,
    capture_source_url: "https://example.org/guide-a",
    capture_status: "downloaded",
    file_key: `captures/${"a".repeat(64)}`,
    normalized_text_sha256: "b".repeat(64),
    captured_at_us: BASE_US.toString(),
    purged_at_us: null,
    review_count: "2",
    head_review: head,
    reviews: [head, prior],
    extractions: [
      {
        extraction_id: EXT_A,
        capture_id: CAP_A,
        extracted_at_us: (BASE_US + 1n).toString(),
        private_course_catalogue: false,
        fragments: [
          {
            id: "00000094-0415-4000-8000-000000000006",
            extraction_id: EXT_A,
            capture_id: CAP_A,
            field: "code",
            text: "N1",
            order_index: 0,
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe("offer-capture-history-reader (private @ea/sources SQL)", () => {
  it("formats exact microsecond timestamps without Date or Number loss", () => {
    expect(formatMicrosAsPgTimestamptz(CUT_US)).toBe(
      "2040-01-01 00:00:00.123403+00",
    );
    expect(formatMicrosAsPgTimestamptz(0n)).toBe(
      "1970-01-01 00:00:00.000000+00",
    );
    expect(formatMicrosAsPgTimestamptz(-1n)).toBe(
      "1969-12-31 23:59:59.999999+00",
    );
    expect(parseExactMicros(CUT_US.toString())).toBe(CUT_US);
    expect(parseExactMicros(123456)).toBeNull();
    expect(parseExactMicros("123.456")).toBeNull();
  });

  it("compiles a single read-only query against the real @ea/sources schema", () => {
    const dialect = new PgDialect();
    const compiled = dialect.sqlToQuery(
      buildOfferCaptureHistorySqlQuery([CAP_A, CAP_B], CUT_US),
    );
    const text = compiled.sql;
    expect(text).toMatch(/^WITH\s+clock AS/i);
    expect(text).not.toMatch(/;/);
    expect(text).not.toMatch(
      /\b(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|DROP|ALTER|GRANT|REVOKE)\b/i,
    );
    for (const table of [
      '"sources"."capture"',
      '"sources"."source"',
      '"sources"."capture_purge"',
      '"sources"."capture_review"',
      '"sources"."extraction"',
      '"sources"."fragment"',
    ]) {
      expect(text).toContain(table);
    }
    // Even a missing capture yields one row per requested id.
    for (const query of [text, OFFER_CAPTURE_HISTORY_PG17_SQL]) {
      expect(query).toContain("FROM requested req");
      expect(query).toContain("LEFT JOIN cap c ON c.id = req.capture_id");
      expect(query).toContain("(c.id IS NOT NULL) AS capture_present");
    }
    // Fragment join enforces both extraction_id and capture_id.
    expect(text).toContain('"sources"."fragment"."extraction_id"');
    expect(text).toContain('"sources"."fragment"."capture_id"');
    // Exact microsecond extraction matching cut.sql; review history unfiltered by cutoff.
    expect(text).toContain("(EXTRACT(EPOCH FROM");
    expect(text).toContain("* 1000000)::bigint::text");
    expect(text).toContain("origin AS MATERIALIZED");
    expect(compiled.params).toEqual([
      "2040-01-01 00:00:00.123403+00",
      CAP_A,
      CAP_B,
    ]);

    // Standalone PG17 query matches the same read-only contract.
    expect(OFFER_CAPTURE_HISTORY_PG17_SQL).not.toMatch(
      /\b(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|DROP|ALTER)\b/i,
    );
    expect(OFFER_CAPTURE_HISTORY_PG17_SQL).toContain("unnest($1::uuid[])");
    expect(OFFER_CAPTURE_HISTORY_PG17_SQL).toContain(
      "COALESCE($2::timestamptz, transaction_timestamp())",
    );
  });

  it("distinguishes present captures without decisions from absent captures", () => {
    const withoutDecisions = presentRow({
      requested_capture_id: CAP_A,
      capture_id: CAP_A,
      review_count: "0",
      head_review: null,
      reviews: [],
    });
    const absent: OfferCaptureHistorySqlRow = {
      requested_capture_id: CAP_B,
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
    const parsed = parseOfferCaptureHistorySqlRows(
      [CAP_A, CAP_B],
      [withoutDecisions, absent],
    );
    expect(parsed.status).toBe("ready");
    if (parsed.status !== "ready") throw Error("Expected ready");
    expect(parsed.observedAt).toBe(CUT_US);
    expect(parsed.presentWithoutDecisionsCaptureIds).toEqual([CAP_A]);
    expect(parsed.absentCaptureIds).toEqual([CAP_B]);
    expect(parsed.completeCaptureIds).toEqual([CAP_A]);
    expect(parsed.presenceByCaptureId.get(CAP_A)).toBe(
      "present_without_decisions",
    );
    expect(parsed.presenceByCaptureId.get(CAP_B)).toBe("absent");
    expect(parsed.latestReviews).toEqual([]);
    expect(parsed.coverageProvable).toBe(false);
  });

  it("rejects mixed observation instants and requires prior authorization", async () => {
    const mixed = parseOfferCaptureHistorySqlRows(
      [CAP_A, CAP_B],
      [
        presentRow(),
        presentRow({
          requested_capture_id: CAP_B,
          capture_id: CAP_B,
          observed_at_us: (CUT_US + 1n).toString(),
          head_review: null,
          reviews: [],
          review_count: "0",
          extractions: [],
        }),
      ],
    );
    expect(mixed).toEqual({
      status: "mixed_observations",
      observedAtMicros: [CUT_US.toString(), (CUT_US + 1n).toString()],
    });

    const execute = vi.fn(async () => ({ rows: [presentRow()] }));
    const mockDb = { execute } as unknown as Db;

    await expect(
      readOfferCaptureHistoryFromDb(
        {
          authorization: {
            authorizationVerified: false as unknown as true,
            action: "student.screening.read",
          },
          captureIds: [CAP_A],
        },
        mockDb,
      ),
    ).rejects.toThrow("pre_authorization_required");
    expect(execute).not.toHaveBeenCalled();

    const ok = await readOfferCaptureHistoryFromDb(
      {
        authorization: {
          authorizationVerified: true,
          action: "student.screening.read",
        },
        captureIds: [CAP_A],
        cutoffMicros: CUT_US,
      },
      mockDb,
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(ok.status).toBe("ready");
  });

  describe("database observation cutoff", () => {
    const authorization = {
      authorizationVerified: true as const,
      action: "student.screening.read",
    };
    function executor(rows: OfferCaptureHistorySqlRow[]) {
      return { execute: async () => ({ rows }) } as unknown as Db;
    }

    it.each([-1n, 1n])("rejects a uniform offset of %s µs", async (offset) => {
      const observed = (CUT_US + offset).toString();
      const db = executor([presentRow({ observed_at_us: observed })]);
      for (const captureIds of [[CAP_A], [CAP_A, CAP_B]]) {
        await expect(
          readOfferCaptureHistoryFromDb(
            { authorization, captureIds, cutoffMicros: CUT_US },
            db,
          ),
        ).resolves.toStrictEqual({
          status: "mixed_observations",
          observedAtMicros: [observed],
        });
      }
    });

    it("keeps the original inventory and cutoff across execution", async () => {
      const input = {
        authorization,
        captureIds: [CAP_A],
        cutoffMicros: CUT_US,
      };
      const pending = readOfferCaptureHistoryFromDb(
        input,
        executor([presentRow()]),
      );
      input.captureIds[0] = CAP_B;
      input.cutoffMicros++;
      await expect(pending).resolves.toMatchObject({
        status: "ready",
        observedAt: CUT_US,
        completeCaptureIds: [CAP_A],
      });
    });

    it("preserves partial reads at exact and implicit cutoffs", async () => {
      const input = { authorization, captureIds: [CAP_A, CAP_B] };
      const db = executor([presentRow()]);
      for (const request of [
        input,
        { ...input, cutoffMicros: null },
        { ...input, cutoffMicros: CUT_US },
      ]) {
        await expect(
          readOfferCaptureHistoryFromDb(request, db),
        ).resolves.toMatchObject({
          status: "partial",
          observedAt: CUT_US,
          completeCaptureIds: [CAP_A],
          invalidCaptureIds: [CAP_B],
        });
      }
    });

    it("does not supply an observation for an empty read", async () => {
      await expect(
        readOfferCaptureHistoryFromDb(
          { authorization, captureIds: [CAP_A], cutoffMicros: CUT_US },
          executor([]),
        ),
      ).resolves.toStrictEqual({
        status: "empty_read",
        requestedCaptureIds: [CAP_A],
      });
    });
  });

  it("canonicalizes unambiguous lowercase, uppercase and mixed-case UUID requests identically", async () => {
    const capAnnex = "00000092-0415-4000-8000-00000000001a";
    const capGuide = "aabbccdd-0415-4000-8000-0000000000ef";
    const capNoRev = "00000092-0415-4000-8000-00000000005e";
    const capAbsent = "00000092-0415-4000-8000-00000000006f";

    const pgRows: OfferCaptureHistorySqlRow[] = [
      presentRow({
        requested_capture_id: capAnnex,
        capture_id: capAnnex,
        head_review: {
          id: REV_2,
          capture_id: capAnnex,
          decision: "published",
          decided_at_us: (BASE_US + 2n).toString(),
        },
        reviews: [
          {
            id: REV_2,
            capture_id: capAnnex,
            decision: "published",
            decided_at_us: (BASE_US + 2n).toString(),
          },
        ],
        review_count: "1",
        extractions: [],
      }),
      presentRow({
        requested_capture_id: capGuide,
        capture_id: capGuide,
        head_review: {
          id: REV_1,
          capture_id: capGuide,
          decision: "published",
          decided_at_us: (BASE_US + 2n).toString(),
        },
        reviews: [
          {
            id: REV_1,
            capture_id: capGuide,
            decision: "published",
            decided_at_us: (BASE_US + 2n).toString(),
          },
        ],
        review_count: "1",
        extractions: [],
      }),
      presentRow({
        requested_capture_id: capNoRev,
        capture_id: capNoRev,
        review_count: "0",
        head_review: null,
        reviews: [],
        extractions: [],
      }),
      {
        requested_capture_id: capAbsent,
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
      },
    ];

    const lowerIds = [capAnnex, capGuide, capNoRev, capAbsent];
    const upperIds = lowerIds.map((id) => id.toUpperCase());
    const mixedIds = [
      "00000092-0415-4000-8000-00000000001A",
      "AaBbCcDd-0415-4000-8000-0000000000Ef",
      capNoRev,
      "00000092-0415-4000-8000-00000000006F",
    ];

    const dialect = new PgDialect();
    const compiledLower = dialect.sqlToQuery(
      buildOfferCaptureHistorySqlQuery(lowerIds, CUT_US),
    );
    const compiledUpper = dialect.sqlToQuery(
      buildOfferCaptureHistorySqlQuery(upperIds, CUT_US),
    );
    const compiledMixed = dialect.sqlToQuery(
      buildOfferCaptureHistorySqlQuery(mixedIds, CUT_US),
    );
    expect(compiledUpper).toStrictEqual(compiledLower);
    expect(compiledMixed).toStrictEqual(compiledLower);

    const parsedLower = parseOfferCaptureHistorySqlRows(lowerIds, pgRows);
    const parsedUpper = parseOfferCaptureHistorySqlRows(upperIds, pgRows);
    const parsedMixed = parseOfferCaptureHistorySqlRows(mixedIds, pgRows);
    expect(parsedUpper).toStrictEqual(parsedLower);
    expect(parsedMixed).toStrictEqual(parsedLower);

    expect(parsedLower.status).toBe("ready");
    if (parsedLower.status !== "ready") throw Error("Expected ready");
    expect(parsedLower.requestedCaptureIds).toEqual(lowerIds);
    expect(parsedLower.completeCaptureIds).toEqual([
      capAnnex,
      capGuide,
      capNoRev,
    ]);
    expect(parsedLower.presentWithoutDecisionsCaptureIds).toEqual([capNoRev]);
    expect(parsedLower.absentCaptureIds).toEqual([capAbsent]);
    expect(parsedLower.unexpectedCaptureIds).toEqual([]);
    expect(parsedLower.invalidCaptureIds).toEqual([]);
    expect(parsedLower.coverageProvable).toBe(false);

    const mockDb = {
      execute: vi.fn(async () => ({ rows: pgRows })),
    } as unknown as Db;
    const auth = {
      authorizationVerified: true as const,
      action: "student.screening.read",
    };
    const dbLower = await readOfferCaptureHistoryFromDb(
      { authorization: auth, captureIds: lowerIds, cutoffMicros: CUT_US },
      mockDb,
    );
    const dbUpper = await readOfferCaptureHistoryFromDb(
      { authorization: auth, captureIds: upperIds, cutoffMicros: CUT_US },
      mockDb,
    );
    const dbMixed = await readOfferCaptureHistoryFromDb(
      { authorization: auth, captureIds: mixedIds, cutoffMicros: CUT_US },
      mockDb,
    );
    expect(dbUpper).toStrictEqual(dbLower);
    expect(dbMixed).toStrictEqual(dbLower);
  });

  it("rejects duplicate-by-casing inventory, respects literal non-UUIDs, and isolates collisions or foreign rows", async () => {
    const capUuid = "00000092-0415-4000-8000-00000000001a";
    const sisterUuid = "00000092-0415-4000-8000-00000000002b";
    const foreignUuid = "00000092-0415-4000-8000-00000000003c";

    // 1) Duplicate by casing rejected across parser, builder, and DB reader.
    expect(
      parseOfferCaptureHistorySqlRows([capUuid, capUuid.toUpperCase()], []),
    ).toEqual({
      status: "invalid_inventory",
      reason: "duplicate_capture_id",
    });
    expect(
      parseOfferCaptureHistorySqlRows(["cap-literal", "CAP-LITERAL"], []),
    ).toEqual({
      status: "invalid_inventory",
      reason: "duplicate_capture_id",
    });
    expect(() =>
      buildOfferCaptureHistorySqlQuery([capUuid, capUuid.toUpperCase()]),
    ).toThrow("invalid_capture_inventory:duplicate_capture_id");

    // 2) Ambiguous non-standard UUID-like forms are rejected by DB query builder and never canonicalized.
    const compactHex = "0000009204154000800000000000001A";
    const bracedUuid = `{${capUuid.toUpperCase()}}`;
    expect(() => buildOfferCaptureHistorySqlQuery([compactHex])).toThrow(
      "invalid_capture_inventory:invalid_capture_id",
    );
    expect(() => buildOfferCaptureHistorySqlQuery([bracedUuid])).toThrow(
      "invalid_capture_inventory:invalid_capture_id",
    );

    // 3) Literal non-UUID IDs keep exact casing and reject case mismatches as unexpected/invalid.
    const literalExact = parseOfferCaptureHistorySqlRows(
      ["Cap-Annex-North"],
      [
        presentRow({
          requested_capture_id: "Cap-Annex-North",
          capture_id: "Cap-Annex-North",
          head_review: {
            id: REV_2,
            capture_id: "Cap-Annex-North",
            decision: "published",
            decided_at_us: (BASE_US + 2n).toString(),
          },
          reviews: [
            {
              id: REV_2,
              capture_id: "Cap-Annex-North",
              decision: "published",
              decided_at_us: (BASE_US + 2n).toString(),
            },
          ],
          review_count: "1",
          extractions: [],
        }),
      ],
    );
    expect(literalExact.status).toBe("ready");
    if (literalExact.status !== "ready") throw Error("Expected ready");
    expect(literalExact.requestedCaptureIds).toEqual(["Cap-Annex-North"]);
    expect(literalExact.completeCaptureIds).toEqual(["Cap-Annex-North"]);

    const literalMismatch = parseOfferCaptureHistorySqlRows(
      ["cap-annex-north"],
      [
        presentRow({
          requested_capture_id: "CAP-ANNEX-NORTH",
          capture_id: "CAP-ANNEX-NORTH",
          review_count: "0",
          head_review: null,
          reviews: [],
          extractions: [],
        }),
      ],
    );
    expect(literalMismatch.status).toBe("partial");
    if (literalMismatch.status !== "partial") throw Error("Expected partial");
    expect(literalMismatch.completeCaptureIds).toEqual([]);
    expect(literalMismatch.absentCaptureIds).toEqual([]);
    expect(literalMismatch.invalidCaptureIds).toEqual(["cap-annex-north"]);
    expect(literalMismatch.presenceByCaptureId).toStrictEqual(
      new Map([["cap-annex-north", "invalid"]]),
    );
    expect(literalMismatch.captures).toEqual([]);
    expect(literalMismatch.unexpectedCaptureIds).toEqual(["CAP-ANNEX-NORTH"]);

    // 4) Duplicate SQL rows differing by UUID casing collide as invalid without tainting sister capture.
    const makeSimpleRow = (reqId: string, capId = reqId) =>
      presentRow({
        requested_capture_id: reqId,
        capture_id: capId,
        review_count: "0",
        head_review: null,
        reviews: [],
        extractions: [],
      });
    const dupRowCollision = parseOfferCaptureHistorySqlRows(
      [capUuid.toUpperCase(), sisterUuid.toUpperCase()],
      [
        makeSimpleRow(capUuid),
        makeSimpleRow(capUuid.toUpperCase(), capUuid),
        makeSimpleRow(sisterUuid),
      ],
    );
    expect(dupRowCollision.status).toBe("partial");
    if (dupRowCollision.status !== "partial") throw Error("Expected partial");
    expect(dupRowCollision.invalidCaptureIds).toEqual([capUuid]);
    expect(dupRowCollision.presenceByCaptureId.get(capUuid)).toBe("invalid");
    expect(dupRowCollision.completeCaptureIds).toEqual([sisterUuid]);
    expect(dupRowCollision.coverageProvable).toBe(false);

    // 5) Single non-canonical uppercase SQL wire row is rejected as invalid, not silently accepted.
    const nonCanonicalWire = parseOfferCaptureHistorySqlRows(
      [capUuid.toUpperCase(), sisterUuid],
      [
        makeSimpleRow(capUuid.toUpperCase(), capUuid),
        makeSimpleRow(sisterUuid),
      ],
    );
    expect(nonCanonicalWire.status).toBe("partial");
    if (nonCanonicalWire.status !== "partial") throw Error("Expected partial");
    expect(nonCanonicalWire.invalidCaptureIds).toEqual([capUuid]);
    expect(nonCanonicalWire.completeCaptureIds).toEqual([sisterUuid]);

    // 6) Genuinely foreign UUID row stays in unexpectedCaptureIds without mixing sister captures.
    const withForeign = parseOfferCaptureHistorySqlRows(
      [capUuid.toUpperCase()],
      [
        makeSimpleRow(capUuid),
        presentRow({
          requested_capture_id: foreignUuid,
          capture_id: foreignUuid,
          head_review: {
            id: REV_2,
            capture_id: foreignUuid,
            decision: "published",
            decided_at_us: (BASE_US + 2n).toString(),
          },
          reviews: [
            {
              id: REV_2,
              capture_id: foreignUuid,
              decision: "published",
              decided_at_us: (BASE_US + 2n).toString(),
            },
          ],
          review_count: "1",
          extractions: [],
        }),
      ],
    );
    expect(withForeign.status).toBe("partial");
    if (withForeign.status !== "partial") throw Error("Expected partial");
    expect(withForeign.completeCaptureIds).toEqual([capUuid]);
    expect(withForeign.unexpectedCaptureIds).toEqual([foreignUuid]);
    expect(withForeign.allDecisions).toHaveLength(1);
    expect(withForeign.allDecisions[0]?.captureId).toBe(foreignUuid);
  });
});
