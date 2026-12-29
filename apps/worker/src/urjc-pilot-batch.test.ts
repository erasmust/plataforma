import {
  buildUrjcGuideUrl,
  RAW_BYTES_NORMALIZER_VERSION,
  UAM_CONNECTOR_ID,
  URJC_CONNECTOR_ID,
  URJC_LEGAL_NOTICE_URL,
  URJC_MIN_INTERVAL_SECONDS,
  URJC_NORMALIZER_VERSION,
  type UrjcDiscoveredGuide,
} from "@ea/sources";
import { describe, expect, it } from "vitest";
import { canRecoverGuideAttempt } from "./pilot-batch-core.ts";
import {
  DEFAULT_URJC_MAX_NEW_FETCHES_PER_RUN,
  MAX_URJC_FETCHES_PER_RUN,
  parseSourceSyncTargets,
} from "./source-sync.ts";
import {
  checkUrjcSourcePolicy,
  computeHostCooldownRemainingMs,
  detectUrjcGuidePiiLeaks,
  EXPECTED_URJC_EXTRACTOR_VERSION,
  type GuideInspection,
  planUrjcGuideAction,
  URJC_BATCH_SPEC,
  UrjcBatchError,
  validateDiscoveredUrjcGuides,
} from "./urjc-pilot-batch.ts";

function makeDiscoveredUrjcGuide(
  code: string,
  overrides: Partial<UrjcDiscoveredGuide> = {},
): UrjcDiscoveredGuide {
  const academicYear = overrides.academicYear ?? "2026-27";
  const planCode = overrides.planCode ?? "2034";
  return {
    code,
    title: `ASIGNATURA ${code}`,
    academicYear,
    planCode,
    status: "Finalizada",
    finalized: true,
    guideUrl: buildUrjcGuideUrl({
      academicYear,
      planCode,
      subjectCode: code,
    }),
    ...overrides,
  };
}

function makeUrjcInspection(
  overrides: Partial<GuideInspection> = {},
): GuideInspection {
  return {
    code: "2034016",
    discoveredTitle: "ANALISIS E INGENIERIA DE REQUISITOS",
    courseYear: null,
    discoveredCredits: null,
    discoveredPeriod: null,
    discoveredStatus: "Finalizada",
    guideUrl: makeDiscoveredUrjcGuide("2034016").guideUrl,
    host: "servicios.urjc.es",
    registered: true,
    sourceId: "11111111-1111-4111-8111-111111111111",
    sourceStatus: {
      status: "active",
      minIntervalSeconds: URJC_MIN_INTERVAL_SECONDS,
      robotsStatus: "missing",
      robotsCheckedAt: null,
      tdmReservation: "none",
      legalNoticeUrl: URJC_LEGAL_NOTICE_URL,
    },
    policy: { ok: true, issues: [] },
    attemptCount: 0,
    lastAttempt: null,
    captureCount: 0,
    latestCapture: null,
    capture: null,
    extraction: null,
    evidence: null,
    review: null,
    checks: {
      policyOk: true,
      captureOk: false,
      extractionIntegrityOk: false,
      extractionCriticalOk: false,
      piiCleanOk: false,
      reviewQueueOk: false,
    },
    batchStatus: "absent",
    blockingReasons: ["capture_missing"],
    ...overrides,
  };
}

describe("urjc-pilot-batch guards, deduplication, and planners (I1-09, FU-01)", () => {
  it("validates finalized URJC guides, deduplicates repeated codes, and rejects drafts, sentinels, wrong hosts, or foreign plans", () => {
    const valid = validateDiscoveredUrjcGuides(
      [
        makeDiscoveredUrjcGuide("2034016"),
        makeDiscoveredUrjcGuide("2034014"),
        makeDiscoveredUrjcGuide("2034016"),
      ],
      { academicYear: "2026-27", planCode: "2034" },
    );
    expect(valid.guides.map((g) => g.code)).toEqual(["2034014", "2034016"]);
    expect(valid.deduplicatedCodes).toEqual(["2034016"]);

    // Rejects non-finalized (Pendiente / Borrador) guides.
    expect(() =>
      validateDiscoveredUrjcGuides(
        [
          makeDiscoveredUrjcGuide("2034016", {
            status: "Pendiente",
            finalized: false,
          }),
        ],
        { academicYear: "2026-27", planCode: "2034" },
      ),
    ).toThrow(UrjcBatchError);

    // Rejects XML sentinel 'Todas'.
    expect(() =>
      validateDiscoveredUrjcGuides([makeDiscoveredUrjcGuide("Todas")], {
        academicYear: "2026-27",
        planCode: "2034",
      }),
    ).toThrow(UrjcBatchError);

    // Rejects non-approved host gestion3.urjc.es (FU-01 uses servicios.urjc.es exclusively).
    expect(() =>
      validateDiscoveredUrjcGuides(
        [
          makeDiscoveredUrjcGuide("2034016", {
            guideUrl:
              "https://gestion3.urjc.es/guiasdocentes/pdfGuia.jsp?txtAsignatura=2034016&txtCursoAcademico=2026-27&txtTitulacion=2034",
          }),
        ],
        { academicYear: "2026-27", planCode: "2034" },
      ),
    ).toThrow(UrjcBatchError);

    // Rejects duplicate txtAsignatura query parameters.
    expect(() =>
      validateDiscoveredUrjcGuides(
        [
          makeDiscoveredUrjcGuide("2034016", {
            guideUrl:
              "https://servicios.urjc.es/guiasdocentes/pdfGuia.jsp?txtAsignatura=2034016&txtAsignatura=2034014&txtCursoAcademico=2026-27&txtTitulacion=2034",
          }),
        ],
        { academicYear: "2026-27", planCode: "2034" },
      ),
    ).toThrow(UrjcBatchError);

    // Rejects foreign plan code.
    expect(() =>
      validateDiscoveredUrjcGuides(
        [makeDiscoveredUrjcGuide("2034016", { planCode: "2327" })],
        { academicYear: "2026-27", planCode: "2034" },
      ),
    ).toThrow(UrjcBatchError);
  });

  it("checks FU-01 source policy strictly (pdf, urjc-guias-pdf, >=10 s, URJC legal notice)", () => {
    const instId = "72ac2cb6-e818-4d8c-a442-1852f95eb13b";
    expect(
      checkUrjcSourcePolicy(
        {
          institutionId: instId,
          kind: "pdf",
          connector: URJC_CONNECTOR_ID,
          status: "active",
          tdmReservation: "none",
          robotsStatus: "missing",
          minIntervalSeconds: URJC_MIN_INTERVAL_SECONDS,
          legalNoticeUrl: URJC_LEGAL_NOTICE_URL,
        },
        instId,
      ),
    ).toEqual({ ok: true, issues: [] });

    const broken = checkUrjcSourcePolicy(
      {
        institutionId: instId,
        kind: "html",
        connector: UAM_CONNECTOR_ID,
        status: "paused",
        tdmReservation: "reserved",
        robotsStatus: "disallowed",
        minIntervalSeconds: 5,
        legalNoticeUrl: "https://example.test/legal",
      },
      instId,
    );
    expect(broken.ok).toBe(false);
    expect(broken.issues).toEqual(
      expect.arrayContaining([
        "kind_mismatch",
        "connector_mismatch",
        "status_paused",
        "tdm_reserved",
        "robots_disallowed",
        "min_interval_below_floor_5_lt_10",
        "legal_notice_url_mismatch",
      ]),
    );
  });

  it("accepts retained originals from previous URJC normalizers", () => {
    expect(URJC_BATCH_SPEC.retainedCaptureNormalizerVersions).toEqual([
      "urjc-guias-pdf-norm@1.1.0",
      "urjc-guias-pdf-norm@1.2.0",
      "urjc-guias-pdf-norm@1.3.0",
      "urjc-guias-pdf-norm@1.4.0",
      "urjc-guias-pdf-norm@1.5.0",
      "urjc-guias-pdf-norm@1.5.0+partial",
      "urjc-guias-pdf-norm@1.6.0",
      "urjc-guias-pdf-norm@1.6.0+partial",
      "urjc-guias-pdf-norm@1.7.0",
      "urjc-guias-pdf-norm@1.7.0+partial",
      "urjc-guias-pdf-norm@1.8.0",
      "urjc-guias-pdf-norm@1.8.0+partial",
      "urjc-guias-pdf-norm@1.9.0",
      "urjc-guias-pdf-norm@1.9.0+partial",
      "urjc-guias-pdf-norm@1.10.0",
      "urjc-guias-pdf-norm@1.10.0+partial",
      "urjc-guias-pdf-norm@1.11.0+partial",
    ]);
    expect(URJC_BATCH_SPEC.normalizerVersion).toBe(
      "urjc-guias-pdf-norm@1.11.0",
    );
    expect(EXPECTED_URJC_EXTRACTOR_VERSION).toMatch(/urjc-guias-pdf@1\.13\.0$/);
  });

  it("detects URJC PII leaks (IX.-Profesorado, PDI URLs, Docentia, emails, phones) and signing footers", () => {
    const leaks = detectUrjcGuidePiiLeaks([
      {
        id: "f1",
        field: "contents",
        text: "Tema 1: Requisitos funcionales y no funcionales.",
      },
      {
        id: "f2",
        field: "contents",
        text: "IX.-Profesorado\nContacto: docente.ficticio@urjc.test https://gestion2.urjc.es/pdi/ver/docente-1 Evaluaciones Docentia: Excelente",
      },
      {
        id: "f3",
        field: "learningOutcomes",
        text: "Fecha firma: 09/12/2026 10:00 | Hash: deadbeef12345678",
      },
      { id: "f4", field: "section", text: "IX.-Professors\nStaff Marker" },
      { id: "f7", field: "contents", text: "Profesores: Marcador Privado" },
      {
        id: "f5",
        field: "section",
        text: "IX.-Tutores académicos\nStaff Marker",
      },
      {
        id: "f6",
        field: "contents",
        text: "Tema.\nNombre y apellidos Staff Marker",
      },
    ]);
    expect(leaks.map((l) => `${l.fragmentId}:${l.rule}`)).toEqual([
      "f2:email",
      "f2:urjc_section_ix_profesorado",
      "f2:urjc_pdi_url",
      "f2:urjc_docentia",
      "f3:urjc_signature_footer",
      "f4:urjc_section_ix_profesorado",
      "f7:urjc_section_ix_profesorado",
      "f5:urjc_section_ix_profesorado",
      "f6:urjc_section_ix_profesorado",
    ]);
  });

  it("enforces 10 s global host cooldown on servicios.urjc.es independently of UAM", () => {
    const now = 100_000;
    const remaining = computeHostCooldownRemainingMs(
      [
        {
          source: {
            url: "https://servicios.urjc.es/guiasdocentes/pdfGuia.jsp?txtAsignatura=2034016&txtCursoAcademico=2026-27&txtTitulacion=2034",
            minIntervalSeconds: 10,
          },
          lastAttempt: { attemptedAt: new Date(94_000) },
        },
        {
          source: {
            url: "https://secretaria-virtual.uam.es/doa/consultaPublica/a",
            minIntervalSeconds: 5,
          },
          lastAttempt: { attemptedAt: new Date(99_900) },
        },
      ],
      "servicios.urjc.es",
      URJC_MIN_INTERVAL_SECONDS,
      now,
    );
    expect(remaining).toBe(4_000);
  });

  it("plans idempotent URJC actions across fresh, interrupted, extracted, reviewed, failed, 404, and reserved states", () => {
    expect(
      planUrjcGuideAction(makeUrjcInspection(), {
        retryFailed: false,
        retryUnavailable: false,
        refresh: false,
      }).action,
    ).toBe("enqueue_fetch");

    const downloadedNoExtraction = makeUrjcInspection({
      capture: {
        captureId: "22222222-2222-4222-8222-222222222222",
        status: "downloaded",
        capturedAt: "2026-12-10T10:00:00.000Z",
        httpStatus: 200,
        contentType: "application/pdf",
        fileSizeBytes: 300_000,
        fileKey: `captures/${"a".repeat(64)}`,
        fileSha256: "a".repeat(64),
        normalizedTextSha256: "b".repeat(64),
        normalizerVersion: URJC_NORMALIZER_VERSION,
        originalPurged: false,
      },
      checks: {
        policyOk: true,
        captureOk: true,
        extractionIntegrityOk: false,
        extractionCriticalOk: false,
        piiCleanOk: false,
        reviewQueueOk: true,
      },
      batchStatus: "extraction_invalid",
    });
    expect(
      planUrjcGuideAction(downloadedNoExtraction, {
        retryFailed: false,
        retryUnavailable: false,
        refresh: false,
      }).action,
    ).toBe("enqueue_extract");

    const ready = makeUrjcInspection({
      capture: downloadedNoExtraction.capture,
      extraction: {
        extractionId: "55555555-5555-4555-8555-555555555555",
        extractorVersion: EXPECTED_URJC_EXTRACTOR_VERSION,
        profileId: URJC_CONNECTOR_ID,
        extractedAt: "2026-12-10T10:00:05.000Z",
        code: "2034016",
        title: "ANALISIS E INGENIERIA DE REQUISITOS",
        credits: { value: "6", system: "ECTS", raw: "6" },
        period: "2 curso, 2Q semestre",
        languages: ["Castellano"],
        contentsLength: 120,
        learningOutcomesLength: 80,
        piiRemovedCount: 2,
        piiBreakdown: { sections: 2 },
        qualityReport: {
          missingFields: [],
          doubtfulFields: [],
          needsReview: false,
          reasons: [],
        },
      },
      checks: {
        policyOk: true,
        captureOk: true,
        extractionIntegrityOk: true,
        extractionCriticalOk: true,
        piiCleanOk: true,
        reviewQueueOk: true,
      },
      batchStatus: "ready_for_review",
    });
    expect(
      planUrjcGuideAction(ready, {
        retryFailed: false,
        retryUnavailable: false,
        refresh: false,
      }).action,
    ).toBe("already_captured_and_extracted");
    expect(
      planUrjcGuideAction(ready, {
        retryFailed: false,
        retryUnavailable: false,
        refresh: true,
      }).action,
    ).toBe("enqueue_fetch");

    const unavailable404 = makeUrjcInspection({
      attemptCount: 1,
      lastAttempt: {
        id: "33333333-3333-4333-8333-333333333333",
        attemptedAt: "2026-12-10T10:00:00.000Z",
        outcome: "unavailable",
        httpStatus: 404,
        attemptNumber: 1,
        errorCode: "HTTP_404",
        durationMs: 120,
        captureId: null,
        host: "servicios.urjc.es",
      },
    });
    expect(
      planUrjcGuideAction(unavailable404, {
        retryFailed: true,
        retryUnavailable: false,
        refresh: false,
      }).action,
    ).toBe("already_attempted");
    expect(
      planUrjcGuideAction(unavailable404, {
        retryFailed: true,
        retryUnavailable: true,
        refresh: false,
      }).action,
    ).toBe("enqueue_fetch");
  });

  it("binds directed recovery to one failed attempt and excludes vetoes, reviewed or superseded originals", () => {
    const attemptId = "22222222-2222-4222-8222-222222222222";
    const captureId = "33333333-3333-4333-8333-333333333333";
    const at = "2026-12-10T10:00:00.000Z";
    const attempt = {
      id: attemptId,
      attemptedAt: at,
      outcome: "failed",
      errorCode: "INVALID_GUIDE_PDF",
      httpStatus: 200,
      attemptNumber: 1,
      durationMs: 42,
      captureId: null,
      host: "servicios.urjc.es",
    };
    const missing = makeUrjcInspection({
      attemptCount: 1,
      lastAttempt: attempt,
    });
    const eligible = (state: GuideInspection) =>
      canRecoverGuideAttempt(state, URJC_CONNECTOR_ID, attemptId);
    expect(eligible(missing)).toBe(true);
    expect(canRecoverGuideAttempt(missing, UAM_CONNECTOR_ID, attemptId)).toBe(
      false,
    );
    expect(eligible({ ...missing, captureCount: 1 })).toBe(false);
    for (const code of ["HTTP_404", "TDM_RESERVED", "BODY_READ_ERROR"]) {
      expect(
        eligible({ ...missing, lastAttempt: { ...attempt, errorCode: code } }),
      ).toBe(false);
    }
    const sha = "a".repeat(64);
    const latest = {
      id: captureId,
      status: "downloaded",
      capturedAt: at,
      httpStatus: 200,
    };
    const raw = {
      captureId,
      status: "downloaded",
      capturedAt: at,
      httpStatus: 200,
      contentType: "application/pdf",
      fileSizeBytes: 0,
      fileSha256: sha,
      fileKey: `captures/${sha}`,
      normalizedTextSha256: sha,
      normalizerVersion: RAW_BYTES_NORMALIZER_VERSION,
      originalPurged: false,
    };
    const review = {
      latestDecision: "pending" as const,
      inReviewQueue: false,
      decidedAt: null,
      reviewUrlPath: "/",
    };
    const downloaded = {
      ...attempt,
      captureId,
      outcome: "downloaded",
      errorCode: null,
    };
    const state = {
      ...missing,
      captureCount: 1,
      latestCapture: latest,
      capture: raw,
      review,
      lastAttempt: downloaded,
    };
    expect(eligible(state)).toBe(true);
    expect(eligible({ ...state, lastAttempt: attempt })).toBe(true);
    expect(canRecoverGuideAttempt(state, URJC_CONNECTOR_ID, captureId)).toBe(
      false,
    );
    for (const latestDecision of [
      "in_review",
      "published",
      "rejected",
    ] as const) {
      expect(
        eligible({ ...state, review: { ...review, latestDecision } }),
      ).toBe(false);
    }
    for (const change of [
      { registered: false },
      { sourceId: null },
      { policy: { ok: false, issues: ["robots_disallowed"] } },
      { review: null },
      { review: { ...review, decidedAt: at } },
      { lastAttempt: null },
      { lastAttempt: { ...downloaded, captureId: attemptId } },
      { captureCount: 2 },
      { latestCapture: { ...latest, id: attemptId } },
      { capture: { ...raw, originalPurged: true } },
      { capture: { ...raw, normalizerVersion: URJC_NORMALIZER_VERSION } },
      { capture: { ...raw, normalizedTextSha256: "b".repeat(64) } },
      { capture: { ...raw, fileKey: null } },
    ]) {
      expect(eligible({ ...state, ...change })).toBe(false);
    }
  });

  it.each(["INVALID_GUIDE_PDF", "GUIDE_TEXT_INDETERMINATE"])(
    "retries transport failures but requires explicit refresh for %s",
    (errorCode) => {
      const inspection = makeUrjcInspection({
        attemptCount: 1,
        lastAttempt: {
          id: "33333333-3333-4333-8333-333333333333",
          attemptedAt: "2026-12-10T10:00:00.000Z",
          outcome: "failed",
          httpStatus: 200,
          attemptNumber: 1,
          errorCode,
          durationMs: 120,
          captureId: null,
          host: "servicios.urjc.es",
        },
      });
      const retry = {
        retryFailed: true,
        retryUnavailable: true,
        refresh: false,
      };
      expect(planUrjcGuideAction(inspection, retry)).toEqual({
        action: "already_attempted",
        retryEligible: false,
      });
      expect(
        planUrjcGuideAction(inspection, { ...retry, refresh: true }).action,
      ).toBe("enqueue_fetch");
      if (!inspection.lastAttempt) throw new Error("expected attempted guide");
      inspection.lastAttempt.errorCode = "BODY_READ_ERROR";
      expect(planUrjcGuideAction(inspection, retry)).toEqual({
        action: "enqueue_fetch",
        retryEligible: true,
      });
    },
  );

  it("validates URJC entries in SOURCE_SYNC_TARGETS and protects the 1800 s worker budget", () => {
    const parsedDefault = parseSourceSyncTargets(
      JSON.stringify([
        {
          connector: URJC_CONNECTOR_ID,
          academicYear: "2026-27",
          planCode: "2034",
          expectedCount: 40,
        },
      ]),
    );
    expect(parsedDefault).toEqual([
      {
        connector: URJC_CONNECTOR_ID,
        academicYear: "2026-27",
        planCode: "2034",
        institutionId: undefined,
        expectedCount: 40,
        maxNewFetchesPerRun: DEFAULT_URJC_MAX_NEW_FETCHES_PER_RUN,
        retryFailed: true,
        retryUnavailable: false,
      },
    ]);

    // Reading guides again is off unless the target says after how many days.
    const recheck = (recheckAfterDays: unknown) =>
      parseSourceSyncTargets(
        JSON.stringify([
          {
            connector: URJC_CONNECTOR_ID,
            academicYear: "2026-27",
            planCode: "2034",
            recheckAfterDays,
          },
        ]),
      );
    expect(recheck(30)).toMatchObject([{ recheckAfterDays: 30 }]);
    for (const days of [0, 6, 366, 30.5, "30", null])
      expect(() => recheck(days)).toThrow(UrjcBatchError);

    // Rejects URJC targets exceeding the per-run cap protecting the 1800 s timeout.
    expect(() =>
      parseSourceSyncTargets(
        JSON.stringify([
          {
            connector: URJC_CONNECTOR_ID,
            academicYear: "2026-27",
            planCode: "2034",
            maxNewFetchesPerRun: MAX_URJC_FETCHES_PER_RUN + 1,
          },
        ]),
      ),
    ).toThrow(UrjcBatchError);

    // Rejects unknown keys (such as centreCode or baseUrl) on URJC targets.
    expect(() =>
      parseSourceSyncTargets(
        JSON.stringify([
          {
            connector: URJC_CONNECTOR_ID,
            academicYear: "2026-27",
            centreCode: "350",
            planCode: "2034",
          },
        ]),
      ),
    ).toThrow(UrjcBatchError);

    // Rejects single-year format on URJC targets.
    expect(() =>
      parseSourceSyncTargets(
        JSON.stringify([
          {
            connector: URJC_CONNECTOR_ID,
            academicYear: "2026",
            planCode: "2034",
          },
        ]),
      ),
    ).toThrow(UrjcBatchError);
  });
});
