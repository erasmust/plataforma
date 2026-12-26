import { describe, expect, it } from "vitest";
import { UAM_BATCH_SPEC, URJC_BATCH_SPEC } from "./origin-guide-specs.ts";
import {
  type GuideInspection,
  type PilotBatchConnectorSpec,
  renderVerificationMarkdown,
  summarizeQuality,
} from "./pilot-batch-core.ts";

function report(
  spec: PilotBatchConnectorSpec,
  discoveredCredits: string | null,
  discoveredPeriod: string | null,
  extraction: { period: string | null } | null = { period: "S2" },
) {
  const present = extraction !== null;
  const guide: GuideInspection = {
    code: "FIC-A",
    discoveredTitle: "Curso ficticio",
    courseYear: null,
    discoveredCredits,
    discoveredPeriod,
    guideUrl: "https://example.invalid/FIC-A",
    host: "example.invalid",
    registered: present,
    sourceId: present ? "source-a" : null,
    sourceStatus: null,
    policy: { ok: present, issues: present ? [] : ["source_missing"] },
    attemptCount: Number(present),
    lastAttempt: null,
    captureCount: Number(present),
    latestCapture: null,
    capture: present
      ? {
          captureId: "capture-a",
          status: "pending",
          capturedAt: "2026-01-01T00:00:00Z",
          httpStatus: 200,
          contentType: null,
          fileSizeBytes: null,
          fileKey: null,
          fileSha256: null,
          normalizedTextSha256: null,
          normalizerVersion: null,
          originalPurged: false,
        }
      : null,
    extraction: extraction && {
      extractionId: "extraction-a",
      profileId: spec.connectorId,
      extractorVersion: spec.extractorVersion,
      extractedAt: "2026-01-01T00:00:00Z",
      code: "FIC-A",
      title: "Curso ficticio",
      credits: { value: "9", system: "ECTS", raw: "texto original" },
      period: extraction.period,
      languages: ["es"],
      contentsLength: 10,
      learningOutcomesLength: 10,
      piiRemovedCount: 2,
      piiBreakdown: {},
      qualityReport: {
        missingFields: [],
        doubtfulFields: [],
        needsReview: false,
        reasons: [],
      },
    },
    evidence: present
      ? {
          fragmentCount: 3,
          fragmentsByField: {},
          criticalFieldsCovered: true,
          piiLeakCount: 0,
          piiLeaks: [],
        }
      : null,
    review: present
      ? {
          latestDecision: "pending",
          inReviewQueue: true,
          decidedAt: null,
          reviewUrlPath: "/equipo/revision",
        }
      : null,
    checks: {
      policyOk: present,
      captureOk: present,
      extractionIntegrityOk: present,
      extractionCriticalOk: present,
      piiCleanOk: present,
      reviewQueueOk: present,
    },
    batchStatus: present ? "ready_for_review" : "absent",
    blockingReasons: present ? [] : ["source_not_registered"],
  };
  const input = {
    heading: "### Lote ficticio",
    institution: { id: "test", code: "FIC", name: "Ficticia", website: "" },
    connector: spec.connectorId,
    extractorVersion: spec.extractorVersion,
    normalizerVersion: spec.normalizerVersion,
    guides: [guide],
    counts: {
      discovered: 1,
      expectedCount: 1,
      expectedCountMatches: true,
      registered: Number(present),
      captured: Number(present),
      extracted: Number(present),
      readyForReview: Number(present),
      inReview: 0,
      reviewed: 0,
      extractionInvalid: 0,
      absent: Number(!present),
      inReviewQueue: Number(present),
    },
    duplicates: {
      duplicateDiscoveredCodes: [],
      duplicateGuideUrls: [],
      duplicateSourceIds: [],
      duplicateExtractedCodes: [],
      mismatchedExtractedCodes: [],
      hasDuplicates: false,
    },
    qualitySummary: summarizeQuality([guide]),
  };
  const before = structuredClone(input);
  const markdown = renderVerificationMarkdown(input);
  expect(input).toEqual(before);
  return markdown;
}

describe("pilot verification Markdown", () => {
  it("shows both UAM records without changing status, counts or issues", () => {
    const different = report(UAM_BATCH_SPEC, "6 ECTS", "S1");
    const matching = report(UAM_BATCH_SPEC, "9 ECTS", "S2");
    expect(different).not.toBe(matching);
    expect(different).toContain(
      "| Créditos (listado) | Periodo (listado) | Créditos (extracción) | Periodo (extracción) |",
    );
    expect(different).toContain(
      "| `FIC-A` | `ready_for_review` | Curso ficticio | 6 ECTS | S1 | 9 ECTS | S2 | es | 3 | 2 | `capture-a` | — |",
    );
    expect(different.replace("| 6 ECTS | S1 |", "| 9 ECTS | S2 |")).toBe(
      matching,
    );
  });

  it("keeps the URJC extraction when both listing fields are absent", () => {
    const markdown = report(URJC_BATCH_SPEC, null, null, {
      period: "2 curso, 2Q semestre",
    });
    expect(markdown).toContain("| — | — | 9 ECTS | 2 curso, 2Q semestre |");
    expect(markdown).not.toContain("texto original");
  });

  it("keeps literal formats and never borrows a unit or a missing period", () => {
    expect(report(UAM_BATCH_SPEC, "9.0", "Segundo semestre")).toContain(
      "| 9.0 | Segundo semestre | 9 ECTS | S2 |",
    );
    expect(report(UAM_BATCH_SPEC, " ", "1", { period: null })).toContain(
      "| — | 1 | 9 ECTS | — |",
    );
  });

  it("keeps the listing alone for an unregistered UAM guide", () => {
    expect(report(UAM_BATCH_SPEC, "4,5", "Primer semestre", null)).toContain(
      "| `FIC-A` | `absent` | Curso ficticio | 4,5 | Primer semestre | — | — | — | 0 | 0 | — | source_not_registered |",
    );
  });

  it.each([
    "docente@example.invalid",
    "123456789",
    "Nombre ficticio",
    "6 ECTS | S1\r\n| fila",
    "S1\u2028S2",
    "[enlace](https://example.invalid)",
    "`S1`",
    "<b>6</b>",
  ])("omits untrusted listing text %j without adding rows or cells", (text) => {
    const markdown = report(URJC_BATCH_SPEC, text, text);
    expect(markdown).not.toContain(text);
    expect(markdown).toContain("| Omitido | Omitido | 9 ECTS | S2 |");
    const table = markdown.split("\n").filter((line) => line.startsWith("|"));
    expect(table.map((line) => line.split("|").length)).toEqual([14, 14, 14]);
  });
});
