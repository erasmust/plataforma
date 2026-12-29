import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildUamGuideUrl,
  UAM_CONNECTOR_ID,
  UAM_EPS_OFFER_CONNECTOR_ID,
  UAM_LEGAL_NOTICE_URL,
  UAM_MIN_INTERVAL_SECONDS,
  UAM_NORMALIZER_VERSION,
  type UamDiscoveredGuide,
  URJC_CONNECTOR_ID,
} from "@ea/sources";
import { describe, expect, it } from "vitest";
import { parseSourceSyncTargets } from "./source-sync.ts";
import {
  checkUamSourcePolicy,
  computeHostCooldownRemainingMs,
  detectGuidePiiLeaks,
  EXPECTED_UAM_EXTRACTOR_VERSION,
  type GuideInspection,
  planGuideAction,
  UAM_BATCH_SPEC,
  UamBatchError,
  validateBatchDatabaseUrl,
  validateDiscoveredUamGuides,
} from "./uam-pilot-batch.ts";

it("reuses retained UAM normalizers but never raw bytes as normalized captures", () => {
  expect(UAM_BATCH_SPEC.retainedCaptureNormalizerVersions).toEqual([
    "uam-sigma-html-norm@1.3.0",
    "uam-sigma-html-norm@1.4.0",
    "uam-sigma-html-norm@1.4.1",
    "uam-sigma-html-norm@1.4.2",
  ]);
  expect(UAM_BATCH_SPEC.normalizerVersion).toBe("uam-sigma-html-norm@1.4.3");
  expect(EXPECTED_UAM_EXTRACTOR_VERSION).toMatch(/uam-sigma-html@1\.7\.0$/);
});

function makeDiscoveredGuide(
  code: string,
  overrides: Partial<Record<string, string>> = {},
): UamDiscoveredGuide {
  const formFields: Record<string, string> = {
    _anoAcademico: "2026",
    _centroDesc: "350",
    _codAsignatura: code,
    _codigoCurso: "1",
    _codigoPlan: "771",
    _estudioDesc: "2061",
    _numGrupos: "711,7110",
    entradaPublica: "true",
    idiomaPais: "es.ES",
    incomingStudent: "N",
    ...overrides,
  };
  return {
    code,
    title: `ASIGNATURA ${code}`,
    courseYear: "1",
    credits: "6.0",
    period: "Primer semestre",
    language: null,
    formFields,
    guideUrl: buildUamGuideUrl({ formFields }),
  };
}

function makeInspection(
  overrides: Partial<GuideInspection> = {},
): GuideInspection {
  return {
    code: "20054",
    discoveredTitle: "ÁLGEBRA LINEAL",
    courseYear: "1",
    discoveredCredits: "6.0",
    discoveredPeriod: "Primer semestre",
    guideUrl: makeDiscoveredGuide("20054").guideUrl,
    host: "secretaria-virtual.uam.es",
    registered: true,
    sourceId: "11111111-1111-4111-8111-111111111111",
    sourceStatus: {
      status: "active",
      minIntervalSeconds: 5,
      robotsStatus: "missing",
      robotsCheckedAt: null,
      tdmReservation: "none",
      legalNoticeUrl: UAM_LEGAL_NOTICE_URL,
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

describe("uam-pilot-batch guards and planners", () => {
  it("enforces ea_app role and sslmode=verify-full for remote databases", () => {
    expect(() =>
      validateBatchDatabaseUrl(
        "postgresql://eaadmin:pw@ea-pruebas-pg-abc.postgres.database.azure.com:5432/erasmus?sslmode=verify-full",
        false,
      ),
    ).toThrow(UamBatchError);

    expect(() =>
      validateBatchDatabaseUrl(
        "postgresql://ea_app:pw@ea-pruebas-pg-abc.postgres.database.azure.com:5432/erasmus",
        false,
      ),
    ).toThrow(UamBatchError);

    expect(() =>
      validateBatchDatabaseUrl(
        "postgresql://ea_app:pw@ea-pruebas-pg-abc.postgres.database.azure.com:5432/erasmus?sslmode=verify-full",
        true,
      ),
    ).toThrow(UamBatchError);

    const remote = validateBatchDatabaseUrl(
      "postgresql://ea_app:pw@ea-pruebas-pg-abc.postgres.database.azure.com:5432/erasmus?sslmode=verify-full",
      false,
    );
    expect(remote).toEqual({
      mode: "pruebas_or_remote",
      host: "ea-pruebas-pg-abc.postgres.database.azure.com",
      port: "5432",
      database: "erasmus",
      sslmode: "verify-full",
    });

    const local = validateBatchDatabaseUrl(
      "postgres://ea_app:pw@127.0.0.1:5432/ea_test",
      true,
    );
    expect(local.mode).toBe("local_test");
  });

  it("rejects non-Spanish, foreign-plan, or duplicate discovered UAM guides", () => {
    const valid = validateDiscoveredUamGuides(
      [makeDiscoveredGuide("20074"), makeDiscoveredGuide("20054")],
      { academicYear: "2026-27", centreCode: "350", planCode: "771" },
    );
    expect(valid.map((g) => g.code)).toEqual(["20054", "20074"]);

    expect(() =>
      validateDiscoveredUamGuides(
        [makeDiscoveredGuide("20054", { idiomaPais: "en.GB" })],
        { academicYear: "2026-27", centreCode: "350", planCode: "771" },
      ),
    ).toThrow(UamBatchError);

    expect(() =>
      validateDiscoveredUamGuides(
        [makeDiscoveredGuide("20054", { _codigoPlan: "999" })],
        { academicYear: "2026-27", centreCode: "350", planCode: "771" },
      ),
    ).toThrow(UamBatchError);

    expect(() =>
      validateDiscoveredUamGuides(
        [makeDiscoveredGuide("20054"), makeDiscoveredGuide("20054")],
        { academicYear: "2026-27", centreCode: "350", planCode: "771" },
      ),
    ).toThrow(UamBatchError);
  });

  it("checks FU-02 source policy strictly", () => {
    const instId = "72ac2cb6-e818-4d8c-a442-1852f95eb13b";
    expect(
      checkUamSourcePolicy(
        {
          institutionId: instId,
          kind: "html",
          connector: UAM_CONNECTOR_ID,
          status: "active",
          tdmReservation: "none",
          robotsStatus: "missing",
          minIntervalSeconds: UAM_MIN_INTERVAL_SECONDS,
          legalNoticeUrl: UAM_LEGAL_NOTICE_URL,
        },
        instId,
      ),
    ).toEqual({ ok: true, issues: [] });

    const broken = checkUamSourcePolicy(
      {
        institutionId: instId,
        kind: "pdf",
        connector: "other",
        status: "paused",
        tdmReservation: "reserved",
        robotsStatus: "disallowed",
        minIntervalSeconds: 2,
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
        "min_interval_below_floor_2_lt_5",
        "legal_notice_url_mismatch",
      ]),
    );
  });

  it("detects PII leaks and English tab disclaimers in fragments", () => {
    const leaks = detectGuidePiiLeaks([
      {
        id: "f1",
        field: "contents",
        text: "Tema 1: Álgebra matricial y autovalores.",
      },
      {
        id: "f2",
        field: "contents",
        text: "Contacto: docente.ficticio@uam.test y https://autoservicio.uam.es/paginas-blancas/123",
      },
      {
        id: "f3",
        field: "learningOutcomes",
        text: "This is a non-sworn machine translation of the Spanish version.",
      },
      {
        id: "f4",
        field: "learningOutcomes",
        text: "Objetivo.\nNombre y apellidos: Marcador Privado",
      },
      {
        id: "f5",
        field: "contents",
        text: "Tema.\nDocente / Lecturer: Marcador Privado",
      },
    ]);
    expect(leaks.map((l) => `${l.fragmentId}:${l.rule}`)).toEqual([
      "f2:email",
      "f2:uam_paginas_blancas",
      "f3:uam_english_tab_disclaimer",
      "f4:uam_labeled_name",
      "f5:uam_labeled_name",
    ]);
  });

  it("distinguishes academic instructions from coordinator labels", () => {
    const fragments = [
      "Pida al coordinador de la asignatura que indique el plazo.",
      "Trabajo revisado por el coordinador de la asignatura y la comisión.",
      "Envíe al Coordinador de la asignatura el informe.",
      "Consúltelo con el coordinador de la asignatura. Después de la sesión podrá entregar la memoria.",
      "El profesor coordinador de la asignatura de prácticas de grado, en su caso, evaluará el trabajo.",
      "Informe al coordinador de la asignatura, en el plazo indicado.",
      "Remítalo al coordinador de la asignatura, junto con la memoria.",
    ].map((text, index) => ({
      id: String(index),
      field: index === 0 ? "learningOutcomes" : "contents",
      text,
    }));
    expect(detectGuidePiiLeaks(fragments)).toEqual([]);
  });

  it.each([
    "1.11. Coordinador",
    "1.11.2. Coordinadora de grupo",
    "Coordinador/a de la asignatura",
    "Ficha: coordinadora de la asignatura — [dato]",
    "Diríjase al coordinador de la asignatura: [dato]",
    "Diríjase al coordinador de la asignatura [dato]",
    "Informe al coordinador de la asignatura\n[dato]",
    "El profesor coordinador de la asignatura de prácticas: [dato]",
    "Consulte con el coordinador de la asignatura. [dato]",
    "Consulte con el coordinador de la asignatura. Contacto reservado.",
    "Pida al coordinador de la asignatura el\n[dato]",
    "Consulte con el coordinador de la asignatura. Nombre de la Fuente",
    "Escriba al coordinador de la asignatura el Dr. Ejemplo",
    "Pida al coordinador de la asignatura que Juan Ejemplo responda",
    "Pida al coordinador de la asignatura el dr. Ejemplo",
    "Revisado por el coordinador de la asignatura y la Dra. Ejemplo",
    "Consulte al coordinador de la asignatura, en el Dr. Ejemplo",
  ])("keeps a suspicious label alongside academic prose (%s)", (label) => {
    const text = `Pida al coordinador de la asignatura que confirme.\n${label}`;
    expect(detectGuidePiiLeaks([{ id: "f", field: "contents", text }])).toEqual(
      [{ fragmentId: "f", field: "contents", rule: "uam_section_1_11" }],
    );
  });

  it("keeps independent checks and treats metadata conservatively", () => {
    const text = "Pida al coordinador de la asignatura que confirme.";
    expect(
      detectGuidePiiLeaks([
        { id: "a", field: "title", text },
        { id: "b", field: "contents", text: `${text} contacto@example.test` },
      ]).map((finding) => finding.rule),
    ).toEqual(["uam_section_1_11", "email"]);
  });

  it("computes cross-guide global host cooldown accurately", () => {
    const now = 100_000;
    const remaining = computeHostCooldownRemainingMs(
      [
        {
          source: {
            url: "https://secretaria-virtual.uam.es/doa/consultaPublica/a",
            minIntervalSeconds: 5,
          },
          lastAttempt: { attemptedAt: new Date(97_500) },
        },
        {
          source: {
            url: "https://servicios.urjc.es/guiasdocentes/b",
            minIntervalSeconds: 10,
          },
          lastAttempt: { attemptedAt: new Date(99_900) },
        },
      ],
      "secretaria-virtual.uam.es",
      5,
      now,
    );
    expect(remaining).toBe(2_500);
  });

  it("plans safe idempotent actions across fresh, extracted, interrupted, reviewed, failed, and blocked states", () => {
    const fresh = makeInspection();
    expect(
      planGuideAction(fresh, {
        retryFailed: false,
        retryUnavailable: false,
        refresh: false,
      }).action,
    ).toBe("enqueue_fetch");

    const downloadedNoExtraction = makeInspection({
      capture: {
        captureId: "22222222-2222-4222-8222-222222222222",
        status: "downloaded",
        capturedAt: "2026-12-10T10:00:00.000Z",
        httpStatus: 200,
        contentType: "text/html",
        fileSizeBytes: 1200,
        fileKey: `captures/${"a".repeat(64)}`,
        fileSha256: "a".repeat(64),
        normalizedTextSha256: "b".repeat(64),
        normalizerVersion: UAM_NORMALIZER_VERSION,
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
      planGuideAction(downloadedNoExtraction, {
        retryFailed: false,
        retryUnavailable: false,
        refresh: false,
      }).action,
    ).toBe("enqueue_extract");

    const ready = makeInspection({
      capture: downloadedNoExtraction.capture,
      extraction: {
        extractionId: "55555555-5555-4555-8555-555555555555",
        extractorVersion: EXPECTED_UAM_EXTRACTOR_VERSION,
        profileId: UAM_CONNECTOR_ID,
        extractedAt: "2026-12-10T10:00:05.000Z",
        code: "20054",
        title: "ÁLGEBRA LINEAL",
        credits: { value: "6.0", system: "ECTS", raw: "6.0" },
        period: "Primer semestre",
        languages: ["Español"],
        contentsLength: 120,
        learningOutcomesLength: 80,
        piiRemovedCount: 1,
        piiBreakdown: { sections: 1 },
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
      planGuideAction(ready, {
        retryFailed: false,
        retryUnavailable: false,
        refresh: false,
      }).action,
    ).toBe("already_captured_and_extracted");
    if (!ready.extraction) throw new Error("Missing synthetic extraction");
    expect(
      planGuideAction(
        {
          ...ready,
          extraction: {
            ...ready.extraction,
            extractorVersion: "rules@1.0.0+uam-sigma-html@1.3.0",
          },
        },
        { retryFailed: false, retryUnavailable: false, refresh: false },
      ).action,
    ).toBe("enqueue_extract");
    expect(
      planGuideAction(ready, {
        retryFailed: false,
        retryUnavailable: false,
        refresh: true,
      }).action,
    ).toBe("enqueue_fetch");

    const reviewed = makeInspection({
      capture: downloadedNoExtraction.capture,
      review: {
        latestDecision: "published",
        inReviewQueue: false,
        decidedAt: "2026-12-10T11:00:00.000Z",
        reviewUrlPath: "/equipo/revision?captura=x",
      },
      batchStatus: "reviewed",
    });
    expect(
      planGuideAction(reviewed, {
        retryFailed: true,
        retryUnavailable: true,
        refresh: false,
      }).action,
    ).toBe("already_reviewed");

    const failed = makeInspection({
      attemptCount: 1,
      lastAttempt: {
        id: "33333333-3333-4333-8333-333333333333",
        attemptedAt: "2026-12-10T10:00:00.000Z",
        outcome: "failed",
        httpStatus: 503,
        attemptNumber: 3,
        errorCode: "HTTP_503",
        durationMs: 400,
        captureId: null,
        host: "secretaria-virtual.uam.es",
      },
    });
    expect(
      planGuideAction(failed, {
        retryFailed: false,
        retryUnavailable: false,
        refresh: false,
      }),
    ).toEqual({ action: "already_attempted", retryEligible: true });
    expect(
      planGuideAction(failed, {
        retryFailed: true,
        retryUnavailable: false,
        refresh: false,
      }),
    ).toEqual({ action: "enqueue_fetch", retryEligible: true });

    const reserved = makeInspection({
      attemptCount: 1,
      lastAttempt: {
        id: "44444444-4444-4444-8444-444444444444",
        attemptedAt: "2026-12-10T10:00:00.000Z",
        outcome: "reserved",
        httpStatus: 200,
        attemptNumber: 1,
        errorCode: "TDM_RESERVED",
        durationMs: 100,
        captureId: null,
        host: "secretaria-virtual.uam.es",
      },
    });
    expect(
      planGuideAction(reserved, {
        retryFailed: true,
        retryUnavailable: true,
        refresh: false,
      }).action,
    ).toBe("blocked_by_policy");
  });

  it("validates SOURCE_SYNC_TARGETS strictly and accepts infra/worker.parameters.json", () => {
    expect(parseSourceSyncTargets(undefined)).toEqual([]);
    expect(parseSourceSyncTargets("   ")).toEqual([]);

    const paramsPath = resolve(
      import.meta.dirname,
      "../../../infra/worker.parameters.json",
    );
    const params = JSON.parse(readFileSync(paramsPath, "utf8")) as {
      parameters: { sourceSyncTargetsJson?: { value: string } };
    };
    const parsed = parseSourceSyncTargets(
      params.parameters.sourceSyncTargetsJson?.value,
    );
    expect(parsed).toEqual([
      {
        connector: UAM_CONNECTOR_ID,
        academicYear: "2026-27",
        centreCode: "350",
        planCode: "771",
        institutionId: undefined,
        expectedCount: 40,
        maxNewFetchesPerRun: 40,
        recheckAfterDays: 30,
        retryFailed: true,
        retryUnavailable: false,
      },
      {
        connector: URJC_CONNECTOR_ID,
        academicYear: "2026-27",
        planCode: "2034",
        institutionId: undefined,
        expectedCount: 40,
        maxNewFetchesPerRun: 15,
        recheckAfterDays: 30,
        retryFailed: true,
        retryUnavailable: false,
      },
      {
        connector: UAM_EPS_OFFER_CONNECTOR_ID,
        academicYear: "2027-28",
        sheetName: "GCID",
        institutionId: undefined,
        expectedRowCount: 16,
        retryFailed: true,
        retryUnavailable: false,
        revalidateConditional: true,
      },
    ]);

    expect(() =>
      parseSourceSyncTargets(
        JSON.stringify([
          {
            connector: UAM_CONNECTOR_ID,
            academicYear: "2026-27",
            centreCode: "350",
            planCode: "771",
            baseUrl: "https://evil.example.com",
          },
        ]),
      ),
    ).toThrow(UamBatchError);

    expect(() =>
      parseSourceSyncTargets(
        JSON.stringify([
          {
            connector: "other-connector",
            academicYear: "2026-27",
            centreCode: "350",
            planCode: "771",
          },
        ]),
      ),
    ).toThrow(UamBatchError);

    expect(() =>
      parseSourceSyncTargets(
        JSON.stringify([
          {
            connector: UAM_CONNECTOR_ID,
            academicYear: "2026-27",
            centreCode: "350",
            planCode: "771",
            maxNewFetchesPerRun: 999,
          },
        ]),
      ),
    ).toThrow(UamBatchError);
  });
});
