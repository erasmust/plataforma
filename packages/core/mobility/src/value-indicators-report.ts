import { getDb } from "@ea/db";
import { sql } from "drizzle-orm";
import { proposalDraft, proposalVersion, studentContext } from "./schema.ts";
import { aggregateValueIndicators } from "./value-indicators-aggregator.ts";
import { resolveValueIndicatorsOptions } from "./value-indicators-options.ts";
import type {
  ValueIndicatorDoubtState,
  ValueIndicatorsReport,
  ValueIndicatorsReportOptions,
} from "./value-indicators-types.ts";

function extractDoubtStates(raw: unknown): ValueIndicatorDoubtState[] {
  if (!Array.isArray(raw)) return [];
  const states: ValueIndicatorDoubtState[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (
      typeof record.id === "string" &&
      record.id.length > 0 &&
      typeof record.resolved === "boolean"
    ) {
      // Retain only opaque doubt id and resolution boolean; drop free text immediately.
      states.push({ id: record.id, resolved: record.resolved });
    }
  }
  return states;
}

/**
 * Generates the internal university value indicators report
 * (I2-13, D17 and D40) exclusively from existing `mobility` tables (`student_context`,
 * `proposal_draft` and `proposal_version`).
 *
 * Strictly read-only under `ea_app`: performs no migrations, writes no rows and
 * emits zero new events in `audit.event`.
 */
export async function generateValueIndicatorsReport(
  options: ValueIndicatorsReportOptions = {},
): Promise<ValueIndicatorsReport> {
  const resolved = resolveValueIndicatorsOptions(options);
  const db = getDb();

  const [contexts, drafts, rawVersions] = await Promise.all([
    db
      .select({
        userId: studentContext.userId,
        institutionId: studentContext.institutionId,
        degreeId: studentContext.degreeId,
        academicYear: studentContext.academicYear,
      })
      .from(studentContext),
    db
      .select({
        id: proposalDraft.id,
        userId: proposalDraft.userId,
        originInstitutionId: proposalDraft.originInstitutionId,
        destinationInstitutionId: proposalDraft.destinationInstitutionId,
        academicYear: proposalDraft.academicYear,
        createdAt: proposalDraft.createdAt,
      })
      .from(proposalDraft),
    db
      .select({
        userId: proposalVersion.userId,
        draftId: proposalVersion.draftId,
        originInstitutionId: proposalVersion.originInstitutionId,
        destinationInstitutionId: proposalVersion.destinationInstitutionId,
        versionNumber: proposalVersion.versionNumber,
        createdAt: proposalVersion.createdAt,
        academicYear: sql<
          string | null
        >`${proposalVersion.snapshot}->>'academicYear'`,
        doubts: sql<unknown>`${proposalVersion.snapshot}->'doubts'`,
      })
      .from(proposalVersion),
  ]);

  const versions = rawVersions.map((row) => ({
    userId: row.userId,
    draftId: row.draftId,
    originInstitutionId: row.originInstitutionId,
    destinationInstitutionId: row.destinationInstitutionId,
    versionNumber: row.versionNumber,
    academicYear:
      typeof row.academicYear === "string" && row.academicYear.length > 0
        ? row.academicYear
        : null,
    doubts: extractDoubtStates(row.doubts),
    createdAt: row.createdAt,
  }));

  return aggregateValueIndicators({ contexts, drafts, versions }, resolved);
}
