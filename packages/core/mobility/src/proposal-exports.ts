import { recordAuditEvent } from "@ea/audit";
import { getDb } from "@ea/db";
import { assertExportKey, type FileStore, getFileStore } from "@ea/files";
import { type Actor, authorize, lockAccountForWrite } from "@ea/identity";
import { and, eq } from "drizzle-orm";
import {
  type ProposalAuthError,
  resourceFromProposalRow,
} from "./proposal-auth.ts";
import { renderProposalPdf } from "./proposal-pdf.ts";
import { renderReadableProposalPdf } from "./proposal-pdf-readable.ts";
import { ProposalPdfTooLargeError } from "./proposal-pdf-text.ts";
import type { ProposalSnapshot } from "./proposal-types.ts";
import type { ProposalVersionRecord } from "./proposal-versions.ts";
import { proposalExport, proposalVersion } from "./schema.ts";
import { versionIdSchema } from "./validation.ts";

/** The SDK would wait and retry with no limit, with the account locked. */
const UPLOAD_TIMEOUT_MS = 10_000;

export type ProposalExportRecord = typeof proposalExport.$inferSelect;

export type ExportProposalVersionOptions = {
  files?: FileStore;
  now?: Date;
};

export type ExportProposalVersionResult =
  | {
      ok: true;
      exportRecord: ProposalExportRecord;
      version: ProposalVersionRecord;
      bytes: Uint8Array;
      created: boolean;
    }
  | { ok: false; error: ProposalAuthError | "invalid" | "too_large" };

export type GetProposalVersionExportResult =
  | {
      ok: true;
      exportRecord: ProposalExportRecord;
      version: ProposalVersionRecord;
      bytes: Uint8Array;
    }
  | { ok: false; error: ProposalAuthError | "invalid" | "not_found" };

/**
 * Reads the PDF export of an immutable saved version WITHOUT any persistent
 * effect: it never renders, never writes to `@ea/files`, never inserts a row
 * and never records an audit event (S-17). Only `exportProposalVersion` creates
 * exports.
 *
 * `not_found` means "this version has no export yet" and is only returned to
 * the version's owner. A version that does not exist and a version of another
 * user are indistinguishable: both are `forbidden`.
 */
export async function getProposalVersionExport(
  actor: Actor,
  versionId: string,
  options: { files?: FileStore; now?: Date } = {},
): Promise<GetProposalVersionExportResult> {
  const now = options.now ?? new Date();
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  if (!versionIdSchema.safeParse(versionId).success) {
    return { ok: false, error: "invalid" };
  }

  const db = getDb();
  const [version] = await db
    .select()
    .from(proposalVersion)
    .where(eq(proposalVersion.id, versionId));
  if (!version) {
    return { ok: false, error: "forbidden" };
  }

  const decision = authorize(
    actor,
    "student.proposals.manage",
    resourceFromProposalRow(version),
    now,
  );
  if (!decision.allowed) {
    return { ok: false, error: decision.reason };
  }

  const [existing] = await db
    .select()
    .from(proposalExport)
    .where(
      and(
        eq(proposalExport.versionId, version.id),
        eq(proposalExport.format, "pdf"),
      ),
    );
  if (!existing) {
    return { ok: false, error: "not_found" };
  }

  assertExportKey(existing.fileKey);
  const bytes = await (options.files ?? getFileStore()).get(existing.fileKey);
  return { ok: true, exportRecord: existing, version, bytes };
}

/**
 * A PDF is kept forever, so a schema that this release does not know, saved by
 * a newer one, is refused instead of written in a layout that is not its own.
 */
function rendererOf({ schemaVersion }: ProposalSnapshot) {
  switch (schemaVersion) {
    case 1:
    case 2:
      return renderProposalPdf;
    case 3:
    case 4:
      return renderReadableProposalPdf;
    default:
      throw new Error(
        `Cannot export a proposal of schemaVersion ${schemaVersion satisfies never}`,
      );
  }
}

/**
 * Exports an immutable saved proposal version as a deterministic "NO OFICIAL"
 * PDF stored in `@ea/files` under the `exports/` space (ADR-013, D18, D19).
 *
 * Idempotent per `(versionId, "pdf")`: repeated exports return the stored
 * record and integrity-verified bytes from `@ea/files`.
 */
export async function exportProposalVersion(
  actor: Actor,
  versionId: string,
  options: ExportProposalVersionOptions = {},
): Promise<ExportProposalVersionResult> {
  const now = options.now ?? new Date();
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  if (!versionIdSchema.safeParse(versionId).success) {
    return { ok: false, error: "invalid" };
  }

  const db = getDb();
  const [version] = await db
    .select()
    .from(proposalVersion)
    .where(eq(proposalVersion.id, versionId));

  if (!version) {
    // Unknown id: same answer as another user's version id (no existence leak).
    return { ok: false, error: "forbidden" };
  }
  const decision = authorize(
    actor,
    "student.proposals.manage",
    resourceFromProposalRow(version),
    now,
  );
  if (!decision.allowed) {
    return { ok: false, error: decision.reason };
  }

  const files = options.files ?? getFileStore();

  const [existing] = await db
    .select()
    .from(proposalExport)
    .where(
      and(
        eq(proposalExport.versionId, version.id),
        eq(proposalExport.format, "pdf"),
      ),
    );

  if (existing) {
    assertExportKey(existing.fileKey);
    const bytes = await files.get(existing.fileKey);
    return {
      ok: true,
      exportRecord: existing,
      version,
      bytes,
      created: false,
    };
  }

  // Render strictly from the immutable snapshot so source edits never alter exports.
  // The schema of the snapshot fixes its layout, even on a first download.
  let pdfBytes: Uint8Array;
  try {
    pdfBytes = await rendererOf(version.snapshot)(
      version.snapshot,
      version.versionNumber,
    );
  } catch (error) {
    if (error instanceof ProposalPdfTooLargeError)
      return { ok: false, error: "too_large" };
    throw error;
  }

  return db.transaction(async (tx) => {
    if (!(await lockAccountForWrite(tx, actor.userId)))
      return { ok: false, error: "unauthenticated" };
    // With the account locked: an export cannot be deleted, and its key may
    // belong to several records, so it is only stored if the account exists.
    const fileKey = await files.put(pdfBytes, {
      space: "exports",
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
    assertExportKey(fileKey);
    const [inserted] = await tx
      .insert(proposalExport)
      .values({
        versionId: version.id,
        userId: version.userId,
        originInstitutionId: version.originInstitutionId,
        format: "pdf",
        fileKey,
        sizeBytes: pdfBytes.byteLength,
        createdAt: now,
      })
      .onConflictDoNothing({
        target: [proposalExport.versionId, proposalExport.format],
      })
      .returning();

    if (inserted) {
      await recordAuditEvent(
        {
          actorUserId: actor.userId,
          action: "mobility.proposal_exported",
          subjectType: "proposal_export",
          subjectId: inserted.id,
          metadata: {
            versionId: version.id,
            format: inserted.format,
            sizeBytes: inserted.sizeBytes,
          },
        },
        tx,
      );

      return {
        ok: true,
        exportRecord: inserted,
        version,
        bytes: pdfBytes,
        created: true,
      };
    }

    const [concurrent] = await tx
      .select()
      .from(proposalExport)
      .where(
        and(
          eq(proposalExport.versionId, version.id),
          eq(proposalExport.format, "pdf"),
        ),
      );
    if (!concurrent) {
      throw new Error("proposal_export missing after conflict");
    }

    assertExportKey(concurrent.fileKey);
    const bytes = await files.get(concurrent.fileKey);
    return {
      ok: true,
      exportRecord: concurrent,
      version,
      bytes,
      created: false,
    };
  });
}
