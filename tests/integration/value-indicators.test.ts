import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { closeDb } from "@ea/db";
import { closeJobs, drain, enqueue, getJobInfo } from "@ea/jobs";
import {
  buildValueIndicatorsJobPayload,
  generateValueIndicatorsReport,
  InvalidValueIndicatorsOptionsError,
  mobilityValueIndicatorsReportJob,
  type ValueIndicatorsReport,
} from "@ea/mobility";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHandlers } from "../../apps/worker/src/handlers.ts";
import { closeSql, sql } from "./helpers.ts";

// Dedicated synthetic academic year isolates exact group/suppression counts
// from rows seeded by earlier integration test files in the shared database.
const TEST_ACADEMIC_YEAR = "2094-95";
const BASE_TIME = new Date("2027-02-01T08:00:00.000Z");

const originInstitutionId = randomUUID();
const destInstitutionId = randomUUID();
const publishedDegreeId = randomUUID();
const suppressedDegreeId = randomUUID();

const forbiddenSecrets: string[] = [destInstitutionId, suppressedDegreeId];

function hoursAfter(hours: number): Date {
  return new Date(BASE_TIME.getTime() + hours * 3_600_000);
}

async function countAuditEvents(): Promise<number> {
  const { rows } = await sql().query<{ count: string }>(
    "SELECT count(*)::text AS count FROM audit.event",
  );
  return Number.parseInt(rows[0]?.count ?? "0", 10);
}

async function seedStudentProposal(params: {
  label: string;
  degreeId: string;
  includeDraft: boolean;
  versions: Array<{
    hoursFromBase: number;
    doubts: Array<{ id: string; resolved: boolean }>;
  }>;
}): Promise<void> {
  const userId = `synthetic-i2-13-${params.label}-${randomUUID()}`;
  const email = `fictitious-${params.label}-${randomUUID()}@example.test`;
  const draftId = randomUUID();
  const title = `Propuesta privada de ${email}`;

  forbiddenSecrets.push(userId, email, draftId, title);

  await sql().query(
    `INSERT INTO mobility.student_context
       (user_id, institution_id, degree_id, academic_year, period, languages, origin_course_ids)
     VALUES ($1, $2, $3, $4, 'S1', '{}'::text[], '{}'::uuid[])`,
    [userId, originInstitutionId, params.degreeId, TEST_ACADEMIC_YEAR],
  );

  if (params.includeDraft) {
    await sql().query(
      `INSERT INTO mobility.proposal_draft
         (id, user_id, origin_institution_id, destination_institution_id,
          academic_year, period, title, revision, blocks, doubts, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'S1', $6, 1, '[]'::jsonb, '[]'::jsonb, $7, $7)`,
      [
        draftId,
        userId,
        originInstitutionId,
        destInstitutionId,
        TEST_ACADEMIC_YEAR,
        title,
        BASE_TIME,
      ],
    );
  }

  for (let i = 0; i < params.versions.length; i += 1) {
    const versionSpec = params.versions[i];
    if (!versionSpec) continue;
    const versionId = randomUUID();
    forbiddenSecrets.push(versionId);

    const snapshotDoubts = versionSpec.doubts.map((doubt) => {
      const doubtText = `Duda secreta ${doubt.id} de ${email}`;
      forbiddenSecrets.push(doubtText);
      return {
        id: doubt.id,
        text: doubtText,
        resolved: doubt.resolved,
        blockId: null,
        sourceUrl: null,
      };
    });

    const snapshot = {
      schemaVersion: 1,
      unofficialMark: "NO OFICIAL",
      notice: "Esto es una recomendación. Decide tu universidad.",
      savedAt: hoursAfter(versionSpec.hoursFromBase).toISOString(),
      academicYear: TEST_ACADEMIC_YEAR,
      period: "S1",
      title,
      blocks: [],
      editions: [],
      rules: [],
      analyses: [],
      fragments: [],
      doubts: snapshotDoubts,
    };

    await sql().query(
      `INSERT INTO mobility.proposal_version
         (id, draft_id, user_id, origin_institution_id, destination_institution_id,
          version_number, idempotency_key, snapshot, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
      [
        versionId,
        draftId,
        userId,
        originInstitutionId,
        destInstitutionId,
        i + 1,
        `i2-13-idem-${userId}-v${i + 1}`,
        JSON.stringify(snapshot),
        hoursAfter(versionSpec.hoursFromBase),
      ],
    );
  }
}

function assertContainsNoSecrets(serialized: string): void {
  for (const secret of forbiddenSecrets) {
    expect(serialized).not.toContain(secret);
  }
  expect(serialized).not.toMatch(/@example\.test/);
}

beforeAll(async () => {
  // Published group: 5 distinct fictitious students (meets k >= 5).
  await seedStudentProposal({
    label: "pub-1",
    degreeId: publishedDegreeId,
    includeDraft: true,
    versions: [
      {
        hoursFromBase: 2,
        doubts: [
          { id: "d1", resolved: false },
          { id: "d2", resolved: false },
        ],
      },
      {
        hoursFromBase: 5,
        doubts: [
          { id: "d1", resolved: true },
          { id: "d2", resolved: false },
        ],
      },
      {
        hoursFromBase: 8,
        doubts: [
          { id: "d1", resolved: true },
          { id: "d2", resolved: true },
        ],
      },
    ],
  });

  await seedStudentProposal({
    label: "pub-2",
    degreeId: publishedDegreeId,
    includeDraft: true,
    versions: [
      {
        hoursFromBase: 4,
        doubts: [
          { id: "d1", resolved: false },
          { id: "d2", resolved: false },
        ],
      },
      {
        hoursFromBase: 6,
        doubts: [
          { id: "d1", resolved: true },
          { id: "d2", resolved: false },
          { id: "d3", resolved: false },
        ],
      },
    ],
  });

  await seedStudentProposal({
    label: "pub-3",
    degreeId: publishedDegreeId,
    includeDraft: true,
    versions: [
      {
        hoursFromBase: 6,
        doubts: [{ id: "d1", resolved: false }],
      },
    ],
  });

  await seedStudentProposal({
    label: "pub-4",
    degreeId: publishedDegreeId,
    includeDraft: true,
    versions: [
      {
        hoursFromBase: 10,
        doubts: [{ id: "d1", resolved: false }],
      },
      {
        hoursFromBase: 12,
        doubts: [],
      },
    ],
  });

  // 5th student deleted their draft after saving v1: omitted from duration sample without failing.
  await seedStudentProposal({
    label: "pub-5-deleted-draft",
    degreeId: publishedDegreeId,
    includeDraft: false,
    versions: [
      {
        hoursFromBase: 14,
        doubts: [{ id: "d1", resolved: true }],
      },
    ],
  });

  // Suppressed group: 3 distinct fictitious students (< 5).
  for (let i = 1; i <= 3; i += 1) {
    await seedStudentProposal({
      label: `sup-${i}`,
      degreeId: suppressedDegreeId,
      includeDraft: true,
      versions: [
        {
          hoursFromBase: i * 3,
          doubts: [{ id: "d1", resolved: false }],
        },
      ],
    });
  }
});

afterAll(async () => {
  await closeJobs();
  await closeDb();
  await closeSql();
});

describe("I2-13 value indicators report against PostgreSQL (ea_app) and worker", () => {
  it("computes k-anonymous metrics, suppresses small groups, leaks zero PII and writes zero audit events", async () => {
    const auditBefore = await countAuditEvents();

    const report = await generateValueIndicatorsReport({
      academicYear: TEST_ACADEMIC_YEAR,
    });

    const auditAfter = await countAuditEvents();
    expect(auditAfter).toBe(auditBefore);

    expect(report.schemaVersion).toBe(2);
    expect(report.academicYearFilter).toBe(TEST_ACADEMIC_YEAR);
    expect(report.minGroupSize).toBe(5);
    expect(report.publishedGroupsCount).toBe(1);
    for (const key of [
      "suppressedGroupsCount",
      "suppressedProposalsCount",
      "omittedWithoutContextProposalsCount",
    ]) {
      expect(report).not.toHaveProperty(key);
    }
    expect(report.groups).toHaveLength(1);

    const group = report.groups[0];
    expect(group).toEqual({
      institutionId: originInstitutionId,
      degreeId: publishedDegreeId,
      academicYear: TEST_ACADEMIC_YEAR,
      studentCountBand: "5-9",
      draftToFirstVersionHours: null,
      versionsPerProposal: null,
      openDoubtsFirstVersion: null,
      openDoubtsFinalVersion: null,
      openDoubtsAcrossAllVersions: null,
      doubtsClosedBeforeFinal: null,
      returnedWithChanges: {
        status: "unavailable_until_external_fact_or_i5",
        count: null,
      },
    });

    assertContainsNoSecrets(JSON.stringify(report));
  });

  it("excludes suppressed groups and leaks zero PII in unfiltered reports", async () => {
    const auditBefore = await countAuditEvents();
    const report = await generateValueIndicatorsReport();
    expect(await countAuditEvents()).toBe(auditBefore);

    const published = report.groups.find(
      (g) =>
        g.institutionId === originInstitutionId &&
        g.degreeId === publishedDegreeId &&
        g.academicYear === TEST_ACADEMIC_YEAR,
    );
    expect(published?.studentCountBand).toBe("5-9");

    const suppressed = report.groups.find(
      (g) => g.degreeId === suppressedDegreeId,
    );
    expect(suppressed).toBeUndefined();

    assertContainsNoSecrets(JSON.stringify(report));
  });

  it("runs mobility.value_indicators_report idempotently through the worker with zero PII logs and zero audit events", async () => {
    const auditBefore = await countAuditEvents();
    const capturedReports: ValueIndicatorsReport[] = [];
    const loggedLines: string[] = [];

    const stdoutSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((chunk: string | Uint8Array) => {
        loggedLines.push(
          typeof chunk === "string"
            ? chunk
            : Buffer.from(chunk).toString("utf8"),
        );
        return true;
      });

    try {
      const payload = buildValueIndicatorsJobPayload({
        academicYear: TEST_ACADEMIC_YEAR,
      });
      const firstQueue = await enqueue(
        mobilityValueIndicatorsReportJob,
        payload,
      );
      expect(firstQueue.enqueued).toBe(true);
      if (!firstQueue.enqueued) return;

      // Duplicate payload while pending must be deduplicated by pg-boss.
      const duplicateQueue = await enqueue(
        mobilityValueIndicatorsReportJob,
        payload,
      );
      expect(duplicateQueue).toEqual({ enqueued: false, reason: "duplicate" });

      const allHandlers = createHandlers({
        onValueIndicatorsReport: (report) => {
          capturedReports.push(report);
        },
      });
      const reportHandler = allHandlers.find(
        (handler) => handler.job.name === mobilityValueIndicatorsReportJob.name,
      );
      expect(reportHandler).toBeDefined();
      if (!reportHandler) return;

      const firstDrain = await drain([reportHandler]);
      expect(firstDrain).toEqual({ completed: 1, failed: 0 });
      expect(
        (await getJobInfo(mobilityValueIndicatorsReportJob, firstQueue.jobId))
          ?.status,
      ).toBe("done");

      // Re-run once finished to verify idempotency.
      const secondQueue = await enqueue(
        mobilityValueIndicatorsReportJob,
        payload,
      );
      expect(secondQueue.enqueued).toBe(true);
      const secondDrain = await drain([reportHandler]);
      expect(secondDrain).toEqual({ completed: 1, failed: 0 });
    } finally {
      stdoutSpy.mockRestore();
    }

    expect(await countAuditEvents()).toBe(auditBefore);
    expect(capturedReports).toHaveLength(2);
    expect(capturedReports[0]?.groups).toEqual(capturedReports[1]?.groups);
    expect(capturedReports[0]?.groups).toHaveLength(1);
    expect(capturedReports[0]).not.toHaveProperty("suppressedGroupsCount");
    expect(capturedReports[0]).not.toHaveProperty("suppressedProposalsCount");

    const workerLogText = loggedLines.join("");
    expect(workerLogText).not.toContain(
      "mobility.value_indicators_report group",
    );
    for (const hidden of [
      publishedDegreeId,
      originInstitutionId,
      TEST_ACADEMIC_YEAR,
    ]) {
      expect(workerLogText).not.toContain(hidden);
    }
    const summaries = loggedLines.filter((line) =>
      line.includes("mobility.value_indicators_report done"),
    );
    expect(summaries).toHaveLength(2);
    for (const summary of summaries) {
      expect(JSON.parse(summary)).toStrictEqual({
        time: expect.any(String),
        level: "info",
        service: "worker",
        message: "mobility.value_indicators_report done",
        jobId: expect.any(String),
        attempt: expect.any(Number),
      });
    }
    assertContainsNoSecrets(workerLogText);
  });

  it("never prints a live report, even when comparing a populated and an empty year", async () => {
    const auditBefore = await countAuditEvents();
    for (const year of [TEST_ACADEMIC_YEAR, "2095-96"]) {
      const { stdout } = await promisify(execFile)(process.execPath, [
        "--experimental-transform-types",
        "apps/worker/src/commands/value-indicators.ts",
        "--academic-year",
        year,
      ]);
      expect(JSON.parse(stdout)).toStrictEqual({
        time: expect.any(String),
        level: "info",
        service: "worker",
        message: "value indicators calculation done",
      });
    }
    expect(await countAuditEvents()).toBe(auditBefore);
  });

  it("adding a fourth hidden contributor leaves the report unchanged", async () => {
    const options = {
      academicYear: TEST_ACADEMIC_YEAR,
      generatedAt: BASE_TIME,
    };
    const before = await generateValueIndicatorsReport(options);
    await seedStudentProposal({
      label: "sup-4",
      degreeId: suppressedDegreeId,
      includeDraft: true,
      versions: [
        { hoursFromBase: 100, doubts: [{ id: "hidden", resolved: false }] },
      ],
    });
    const after = await generateValueIndicatorsReport(options);
    expect(after).toStrictEqual(before);
    assertContainsNoSecrets(JSON.stringify(after));
  });

  it.each([4, 6, 10])(
    "refuses minGroupSize %i in both direct generation and job enqueue",
    async (minGroupSize) => {
      await expect(
        generateValueIndicatorsReport({ minGroupSize }),
      ).rejects.toThrow(InvalidValueIndicatorsOptionsError);

      await expect(
        enqueue(mobilityValueIndicatorsReportJob, {
          academicYear: TEST_ACADEMIC_YEAR,
          minGroupSize,
        }),
      ).rejects.toThrow();
    },
  );
});
