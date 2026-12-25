import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildUamGuideUrl, buildUamListingUrl } from "@ea/sources";
import { afterAll, expect, it } from "vitest";
import {
  attachManifestJobs,
  PilotBatchError,
  readManifestReferences,
} from "./pilot-batch-core.ts";
import { validateDiscoveredUamGuides } from "./uam-pilot-batch.ts";

const directory = mkdtempSync(join(tmpdir(), "pilot-manifest-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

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
  fetchJobId: "fetch-example",
};

function read(payload: unknown) {
  const path = join(directory, "manifest.json");
  writeFileSync(path, JSON.stringify(payload));
  return readManifestReferences(path, listingUrl, (guides) =>
    validateDiscoveredUamGuides(guides, scope),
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

it.each([
  ["malformed row", [row, null]],
  ["duplicate row", [row, row]],
  ["duplicate code", [row, withUrl({ _numGrupos: "2" })]],
  ["invalid job ID", [{ ...row, fetchJobId: 7 }]],
  ["wrong code", [{ ...row, code: "444" }]],
  ["wrong source", [withUrl({}, "https://example.invalid")]],
  ["wrong centre", [withUrl({ _centroDesc: "444" })]],
  ["wrong language", [withUrl({ idiomaPais: "en.GB" })]],
])("rejects the entire manifest for a %s", (_, guides) => {
  expect(() => read({ guides })).toThrow(PilotBatchError);
});

it("checks the listing even in a nested manifest and preserves verification metadata without it", () => {
  const verification = {
    guides: [
      {
        code: row.code,
        guideUrl: row.guideUrl,
        discoveredTitle: "Example",
        discoveredCredits: "6",
        jobs: { fetchJob: { jobId: row.fetchJobId } },
      },
    ],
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
