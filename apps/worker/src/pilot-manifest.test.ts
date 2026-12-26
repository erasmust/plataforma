import {
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "@ea/db";
import { listInstitutionsByIds } from "@ea/institutions";
import { closeJobs, getJobInfo } from "@ea/jobs";
import {
  buildUamGuideUrl,
  buildUamListingUrl,
  listCapturesForSource,
  listFetchAttemptsForSource,
  listReviewQueue,
  listSourceSummaries,
  UAM_CONNECTOR_ID,
  UAM_LEGAL_NOTICE_URL,
} from "@ea/sources";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import { parseUamPilotBatchArgs } from "./commands/uam-pilot-batch-args.ts";
import {
  attachManifestJobs,
  PilotBatchError,
  readManifestReferences,
  writeOptionalBatchOutputs,
} from "./pilot-batch-core.ts";
import {
  executeUamPilotBatch,
  UAM_BATCH_SPEC,
  validateDiscoveredUamGuides,
} from "./uam-pilot-batch.ts";

vi.mock(import("@ea/institutions"), async (importOriginal) => ({
  ...(await importOriginal()),
  listInstitutionsByIds: vi.fn(),
}));
vi.mock(import("@ea/sources"), async (importOriginal) => ({
  ...(await importOriginal()),
  listCapturesForSource: vi.fn(),
  listFetchAttemptsForSource: vi.fn(),
  listReviewQueue: vi.fn(),
  listSourceSummaries: vi.fn(),
}));
vi.mock(import("@ea/jobs"), async (importOriginal) => ({
  ...(await importOriginal()),
  closeJobs: vi.fn(),
  getJobInfo: vi.fn(),
}));
vi.mock(import("@ea/db"), async (importOriginal) => ({
  ...(await importOriginal()),
  closeDb: vi.fn(),
  getDb: () => {
    throw new Error("Unexpected database access");
  },
}));

const directory = mkdtempSync(join(tmpdir(), "pilot-manifest-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const scope = { academicYear: "2026-27", centreCode: "111", planCode: "222" };
const listingUrl = buildUamListingUrl(scope);
const fields = {
  _anoAcademico: "2026",
  _centroDesc: scope.centreCode,
  _codigoPlan: scope.planCode,
  _codAsignatura: "333",
  entradaPublica: "true",
  idiomaPais: "es.ES",
};
const row = {
  code: fields._codAsignatura,
  guideUrl: buildUamGuideUrl({ formFields: fields }),
  fetchJobId: "00000000-0000-4000-8000-00000000000a",
};
const retryJobId = "00000000-0000-4000-8000-000000000002";
const secondRow = {
  code: "444",
  guideUrl: buildUamGuideUrl({
    formFields: { ...fields, _codAsignatura: "444" },
  }),
  fetchJobId: "00000000-0000-4000-8000-000000000003",
};

function writeManifest(payload: unknown) {
  const path = join(directory, "manifest.json");
  writeFileSync(path, JSON.stringify(payload));
  return path;
}

it("keeps enqueue outputs separate even when paths alias at write time", () => {
  const manifestPath = join(directory, "enqueue.json");
  function write(summaryMarkdownPath: string) {
    writeOptionalBatchOutputs({
      mode: "enqueue",
      manifestPath,
      summaryMarkdownPath,
      payload: { command: "enqueue" },
      summaryMarkdown: "### Encolado\n",
    });
  }
  expect(() => write(manifestPath)).toThrow(PilotBatchError);
  expect(() => write(join(directory, "ENQUEUE.json"))).toThrow(PilotBatchError);
  expect(existsSync(manifestPath)).toBe(false);
  const alias = join(directory, "alias");
  symlinkSync(directory, alias, "junction");
  expect(() => write(join(alias, "enqueue.json"))).toThrow(PilotBatchError);
  expect(existsSync(manifestPath)).toBe(false);

  writeFileSync(manifestPath, "{}\n");
  const linked = join(directory, "linked.md");
  linkSync(manifestPath, linked);
  expect(() => write(linked)).toThrow(PilotBatchError);
  expect(readFileSync(manifestPath, "utf8")).toBe("{}\n");
});

function read(payload: unknown) {
  return readManifestReferences(
    writeManifest(payload),
    {
      ...scope,
      listingUrl,
      policyId: "FU-02",
      connector: UAM_CONNECTOR_ID,
      sigmaAcademicYear: fields._anoAcademico,
    },
    (guides) => validateDiscoveredUamGuides(guides, scope),
  );
}

function withUrl(overrides: Record<string, string>, baseUrl?: string) {
  return {
    ...row,
    guideUrl: buildUamGuideUrl({
      baseUrl,
      formFields: { ...fields, ...overrides },
    }),
  };
}

function verificationGuide(
  guide: typeof row,
  fetchJobId: string | null = guide.fetchJobId,
) {
  return {
    code: guide.code,
    guideUrl: guide.guideUrl,
    discoveredTitle: "Example",
    discoveredCredits: "6",
    jobs: {
      fetchJob: fetchJobId
        ? {
            jobId: fetchJobId,
            status: "done",
            retryCount: 1,
            completedOn: "2026-12-25T00:00:00.000Z",
          }
        : null,
      extractJob: null,
    },
  };
}

function runManifest(verificationGuides = [verificationGuide(row)]) {
  const manifestScope = { ...scope, listingUrl };
  return {
    schemaVersion: 1,
    command: "run",
    enqueue: { guides: [row], scope: { ...manifestScope } },
    verification: {
      command: "run",
      guides: verificationGuides,
      scope: manifestScope,
    },
  };
}

const institutionId = "00000000-0000-4000-8000-000000000004";
const firstSourceId = "00000000-0000-4000-8000-000000000005";
const secondSourceId = "00000000-0000-4000-8000-000000000006";
const timestamp = new Date("2026-12-25T00:00:00.000Z");

function offlineVerifyArgs(payload: unknown, year = scope.academicYear) {
  vi.stubEnv("DATABASE_URL", "postgresql://ea_app:fixture@localhost/fixture");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("Unexpected fetch")),
  );
  vi.mocked(listInstitutionsByIds).mockResolvedValue([
    {
      id: institutionId,
      code: "fixture",
      name: "Synthetic institution",
      country: "ES",
      website: UAM_LEGAL_NOTICE_URL,
      erasmusCode: null,
      sourceUrl: "https://example.invalid",
      sourceQuote: "Synthetic fixture",
    },
  ]);
  vi.mocked(listSourceSummaries).mockResolvedValue([]);
  vi.mocked(listReviewQueue).mockResolvedValue([]);
  vi.mocked(listFetchAttemptsForSource).mockResolvedValue([]);
  vi.mocked(listCapturesForSource).mockResolvedValue([]);
  vi.mocked(getJobInfo).mockResolvedValue(null);
  return [
    "verify",
    "--offline",
    "--allow-local-test",
    "--institution-id",
    institutionId,
    "--academic-year",
    year,
    "--centre",
    scope.centreCode,
    "--plan",
    scope.planCode,
    "--manifest",
    writeManifest(payload),
  ];
}

function sourceSummary(guide: typeof row, id: string) {
  return {
    source: {
      id,
      institutionId,
      url: guide.guideUrl,
      kind: UAM_BATCH_SPEC.sourceKind,
      connector: UAM_BATCH_SPEC.connectorId,
      status: "active",
      minIntervalSeconds: UAM_BATCH_SPEC.minIntervalSeconds,
      robotsStatus: "allowed",
      robotsCheckedAt: timestamp,
      robotsRules: null,
      legalNoticeUrl: UAM_LEGAL_NOTICE_URL,
      legalNoticeSummary: null,
      tdmReservation: "none",
      createdAt: timestamp,
      updatedAt: timestamp,
    } as const,
    lastAttempt: null,
    captureCount: 0,
  };
}

it.each([
  ["malformed row", [row, null]],
  ["duplicate row", [row, row]],
  ["duplicate code", [row, withUrl({ _numGrupos: "2" })]],
  ["invalid job ID", [{ ...row, fetchJobId: 7 }]],
  ["non-UUID fetch job ID", [{ ...row, fetchJobId: "fetch-example" }]],
  ["non-UUID extraction job ID", [{ ...row, extractJobId: "extract-example" }]],
  [
    "fetch job ID shared between distinct guides",
    [row, { ...secondRow, fetchJobId: row.fetchJobId.toUpperCase() }],
  ],
  ["wrong code", [{ ...row, code: "444" }]],
  ["wrong source", [withUrl({}, "https://example.invalid")]],
  ["wrong centre", [withUrl({ _centroDesc: "444" })]],
  ["wrong language", [withUrl({ idiomaPais: "en.GB" })]],
])("rejects the entire manifest for a %s", (_, guides) => {
  expect(() => read({ guides })).toThrow(PilotBatchError);
});

it("checks the listing even in a nested manifest and preserves verification metadata without it", () => {
  const verification = {
    guides: [verificationGuide(row)],
  };
  expect(() =>
    read({
      enqueue: { guides: [row], scope: { listingUrl } },
      verification: {
        ...verification,
        scope: { listingUrl: "https://example.invalid" },
      },
    }),
  ).toThrow(PilotBatchError);
  expect(read({ verification })).toMatchObject({
    listingUrl,
    guides: [{ ...row, title: "Example", credits: "6" }],
  });
});

it.each(["fetchJob", "extractJob"])(
  "rejects a non-UUID in verification jobs.%s",
  (kind) => {
    const guide = verificationGuide(row);
    expect(() =>
      read({
        schemaVersion: 1,
        command: "verify",
        guides: [
          {
            ...guide,
            jobs: {
              ...guide.jobs,
              [kind]: { ...guide.jobs.fetchJob, jobId: "invalid-job-id" },
            },
          },
        ],
      }),
    ).toThrow(PilotBatchError);
  },
);

it("reads the guide metadata from a standalone verify report with no job data", () => {
  const { jobs: _jobs, ...guide } = verificationGuide(row);
  expect(
    read({
      schemaVersion: 1,
      command: "verify",
      scope: { ...scope, listingUrl },
      guides: [guide],
    }),
  ).toMatchObject({
    listingUrl,
    guides: [{ ...row, fetchJobId: null, title: "Example", credits: "6" }],
  });
});

it("rejects a run when verification changes a valid URL for the same code", () => {
  const otherUrl = withUrl({ _numGrupos: "2" });
  expect(read({ guides: [otherUrl] }).guides[0]?.guideUrl).toBe(
    otherUrl.guideUrl,
  );
  expect(() => read(runManifest([verificationGuide(otherUrl)]))).toThrow(
    PilotBatchError,
  );
});

it("rejects a run with a guide omitted from verification", () => {
  const manifest = runManifest();
  manifest.enqueue.guides.push(secondRow);
  expect(() => read(manifest)).toThrow(PilotBatchError);
});

it("rejects a run with different valid guide codes in enqueue and verification", () => {
  expect(() => read(runManifest([verificationGuide(secondRow)]))).toThrow(
    PilotBatchError,
  );
});

it("rejects a job ID assigned to different guides across run sections", () => {
  const manifest = runManifest([
    verificationGuide(row, retryJobId),
    verificationGuide(secondRow, row.fetchJobId),
  ]);
  manifest.enqueue.guides.push(secondRow);
  expect(() => read(manifest)).toThrow(PilotBatchError);
});

it("prefers the recovery fetch job for the same guide despite a different row order", () => {
  const manifest = runManifest([
    verificationGuide(secondRow),
    verificationGuide(row, retryJobId),
  ]);
  manifest.enqueue.guides.push(secondRow);
  const recoveredRun = {
    ...manifest,
    drainPasses: [
      { pass: 1, reason: "initial", retriedCodes: [], completed: 1, failed: 1 },
      {
        pass: 2,
        reason: "transient_recovery",
        retriedCodes: [row.code],
        completed: 1,
        failed: 0,
      },
    ],
  };
  expect(read(recoveredRun).guides).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ ...row, fetchJobId: retryJobId }),
      expect.objectContaining(secondRow),
    ]),
  );
});

it.each([
  ["2026", "2026-27"],
  ["2026-27", "2026"],
])("matches UAM year %s against %s", async (stored, requested) => {
  const manifest = runManifest();
  manifest.enqueue.scope.academicYear = stored;
  const options = parseUamPilotBatchArgs(
    offlineVerifyArgs(manifest, requested),
  );
  await expect(executeUamPilotBatch(options)).resolves.toMatchObject({
    payload: { scope: { academicYear: requested } },
  });
});

it.each([
  { planCode: "999" },
  { academicYear: "2026-28" },
  { academicYear: "2025-26" },
  { centreCode: "998" },
  { sigmaAcademicYear: "2025" },
  { connector: "other" },
  { policyId: "other" },
])(
  "rejects an enqueue scope that contradicts the request (%#)",
  async (change) => {
    const manifest = runManifest();
    Object.assign(manifest.enqueue.scope, change);
    const options = parseUamPilotBatchArgs(offlineVerifyArgs(manifest));
    await expect(executeUamPilotBatch(options)).rejects.toThrow(
      PilotBatchError,
    );
  },
);

it.each(["without a link", "linked to another guide"])(
  "does not attribute a fetch job %s during offline verification",
  async (relation) => {
    const options = parseUamPilotBatchArgs(
      offlineVerifyArgs({
        schemaVersion: 1,
        command: "enqueue",
        scope: { ...scope, listingUrl },
        guides: [
          { ...row, sourceId: firstSourceId },
          { ...secondRow, sourceId: secondSourceId, fetchJobId: null },
        ],
      }),
    );
    vi.mocked(listSourceSummaries).mockResolvedValue([
      sourceSummary(row, firstSourceId),
      sourceSummary(secondRow, secondSourceId),
    ]);
    vi.mocked(getJobInfo).mockResolvedValue({
      id: row.fetchJobId,
      status: "done",
      retryCount: 1,
      startAfter: timestamp,
      completedOn: timestamp,
    });
    if (relation === "linked to another guide") {
      vi.mocked(listFetchAttemptsForSource).mockImplementation(async (id) =>
        id === secondSourceId
          ? [
              {
                id: row.fetchJobId,
                sourceId: secondSourceId,
                targetUrl: secondRow.guideUrl,
                host: new URL(secondRow.guideUrl).hostname,
                outcome: "failed",
                httpStatus: 503,
                attemptNumber: 1,
                captureId: null,
                errorCode: "http_503",
                durationMs: 1,
                attemptedAt: timestamp,
              },
            ]
          : [],
      );
    }

    const { payload } = await executeUamPilotBatch(options);
    if (payload.command !== "verify") throw new Error("Expected verify output");
    const verified = payload.guides.find((guide) => guide.code === row.code);
    expect(verified?.sourceId).toBe(firstSourceId);
    expect(verified?.jobs?.fetchJob ?? null).toBeNull();
  },
);

it("keeps arbitrary manifest codes out of CLI stderr", async () => {
  const marker = "MARCADOR";
  const args = offlineVerifyArgs({ guides: [{ ...row, code: marker }] });
  vi.mocked(closeJobs).mockResolvedValue(undefined);
  vi.mocked(closeDb).mockResolvedValue(undefined);
  const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const originalArgv = process.argv;
  const originalExitCode = process.exitCode;
  try {
    process.argv = [process.execPath, "uam-pilot-batch", ...args];
    await import("./commands/uam-pilot-batch.ts");
    expect(process.exitCode).toBe(1);
    const diagnostic = stderr.mock.calls
      .map(([chunk]) => String(chunk))
      .join("");
    expect(diagnostic).toContain('"level":"error"');
    expect(diagnostic).not.toContain(marker);
  } finally {
    process.argv = originalArgv;
    process.exitCode = originalExitCode;
  }
});

it("attaches jobs only to the same canonical guide, keeping live metadata", () => {
  const { guides } = read({
    enqueue: { guides: [row], scope: { listingUrl } },
  });
  const live = {
    code: row.code,
    guideUrl: row.guideUrl,
    title: "Live",
    courseYear: null,
    credits: null,
    period: null,
    language: null,
  };
  const changed = { ...live, guideUrl: withUrl({ _numGrupos: "2" }).guideUrl };
  expect(attachManifestJobs([live], guides)).toMatchObject([
    { ...live, fetchJobId: row.fetchJobId },
  ]);
  expect(attachManifestJobs([changed], guides)).toEqual([changed]);
});
