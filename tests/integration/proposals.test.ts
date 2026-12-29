import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import {
  associatePlanCourse,
  createCourseDraft,
  type FieldFragmentRefs,
  publishCourseEdition,
  resolveCourse,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { fileKeyOf, localFileStore } from "@ea/files";
import {
  type ActiveMembership,
  type Actor,
  getAuth,
  grantTeamRole,
} from "@ea/identity";
import { saveEntry, saveRule } from "@ea/institutions";
import {
  containsForbiddenAcademicStatusTerm,
  deleteProposalDraft,
  exportProposalVersion,
  getProposalDraft,
  getProposalVersion,
  getProposalVersionExport,
  listProposalDrafts,
  listProposalVersions,
  saveProposalDraft,
  saveProposalVersion,
  saveStudentContext,
} from "@ea/mobility";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  recordCaptureReview,
  registerSource,
} from "@ea/sources";
import { afterAll, describe, expect, it } from "vitest";
import { PUT as putContextRoute } from "../../apps/web/src/app/api/estudiante/contexto/route.ts";
import {
  DELETE as deleteDraftByIdRoute,
  GET as getDraftByIdRoute,
  PUT as putDraftByIdRoute,
} from "../../apps/web/src/app/api/estudiante/propuestas/borradores/[draftId]/route.ts";
import {
  GET as listDraftsRoute,
  PUT as saveDraftRoute,
} from "../../apps/web/src/app/api/estudiante/propuestas/borradores/route.ts";
import {
  GET as getExportPdfRoute,
  POST as postExportPdfRoute,
} from "../../apps/web/src/app/api/estudiante/propuestas/versiones/[versionId]/exportar/route.ts";
import { GET as getVersionByIdRoute } from "../../apps/web/src/app/api/estudiante/propuestas/versiones/[versionId]/route.ts";
import {
  POST as createVersionRoute,
  GET as listVersionsRoute,
} from "../../apps/web/src/app/api/estudiante/propuestas/versiones/route.ts";
import { readText } from "../../packages/core/mobility/src/proposal-pdf-reader-fixture.ts";
import { revisionOf } from "../fixtures/entry-revision.ts";
import {
  closeSql,
  cookieHeaders,
  newEmail,
  PASSWORD,
  pageHeaders,
  persistAccount,
  sql,
  verificationTokenFor,
} from "./helpers.ts";

const teamActor = "synthetic-proposal-setup-team";
const sourceMeta = {
  sourceUrl: "https://example.test/proposal-setup",
  sourceQuote: "Fuente académica ficticia para pruebas de propuesta.",
};

const guideProfile: ConnectorExtractionProfile = {
  profileId: "synthetic-proposal-guide",
  version: "1",
  format: "html",
  fields: {
    code: [{ labelPattern: /^Code$/ }],
    title: [{ selector: "h1" }],
    credits: [{ labelPattern: /^Credits$/ }],
    period: [{ labelPattern: /^Period$/ }],
    languages: [{ labelPattern: /^Language$/ }],
    contents: [{ selector: "#contents" }],
    learningOutcomes: [{ selector: "#outcomes" }],
  },
};

async function requireSavedId(
  promise: Promise<{ ok: true; id: string } | { ok: false; error: string }>,
): Promise<string> {
  const res = await promise;
  if (!res.ok) throw new Error(res.error);
  return res.id;
}

/** Files in the directory the HTTP routes use as their file store. */
async function countStoredFiles(): Promise<number> {
  try {
    const entries = await readdir(process.env.FILES_LOCAL_DIR ?? "", {
      recursive: true,
      withFileTypes: true,
    });
    return entries.filter((entry) => entry.isFile()).length;
  } catch {
    return 0;
  }
}

/** Persistent effects that exporting a version leaves behind. */
async function exportEffectsFor(versionId: string) {
  const { rows } = await sql().query(
    `SELECT
       (SELECT count(*)::int FROM mobility.proposal_export
         WHERE version_id = $1::uuid) AS rows,
       (SELECT count(*)::int FROM audit.event
         WHERE action = 'mobility.proposal_exported'
           AND metadata->>'versionId' = $1::text) AS "auditEvents"`,
    [versionId],
  );
  return rows[0] as { rows: number; auditEvents: number };
}

function makeActor(
  userId: string,
  memberships: ActiveMembership[],
  mfaEnabled = false,
): Extract<Actor, { kind: "user" }> {
  return { kind: "user", userId, mfaEnabled, memberships };
}

function globalStudentMembership(
  overrides: Partial<ActiveMembership> = {},
): ActiveMembership {
  return {
    role: "student",
    scopeType: "global",
    scopeId: null,
    validFrom: new Date("2025-01-01T00:00:00Z"),
    validUntil: null,
    revokedAt: null,
    ...overrides,
  };
}

async function seedPublishedEdition(input: {
  institutionId: string;
  code: string;
  title: string;
  credits: string;
  contents: string;
  sourceUrl: string;
  capturedAt: Date;
  sourceId?: string;
}) {
  const courseRecord = await resolveCourse(
    {
      institutionId: input.institutionId,
      code: input.code,
      title: input.title,
    },
    teamActor,
  );
  const srcId =
    input.sourceId ??
    (
      await registerSource({
        institutionId: input.institutionId,
        url: input.sourceUrl,
        kind: "html",
        connector: guideProfile.profileId,
      })
    ).id;

  const htmlBytes = Buffer.from(
    `<h1>${input.title}</h1><p>Code: ${input.code}</p><p>Credits: ${input.credits}</p>` +
      `<p>Period: First term</p><p>Language: English</p>` +
      `<p id="contents">${input.contents}</p><p id="outcomes">Resultados verificables.</p>`,
  );
  const captureId = randomUUID();
  const fakeSha = fileKeyOf(htmlBytes);
  await sql().query(
    `INSERT INTO sources.capture
       (id, source_id, source_url, status, content_type, file_sha256, normalized_text_sha256, file_key, captured_at)
     VALUES ($1, $2, $3, 'downloaded', 'text/html', $4, $4, $5, $6)`,
    [
      captureId,
      srcId,
      input.sourceUrl,
      fakeSha,
      `captures/${fakeSha}`,
      input.capturedAt,
    ],
  );

  const extracted = await extractCapture({
    captureId,
    profile: guideProfile,
    files: {
      get: async () => htmlBytes,
      put: async () => {
        throw new Error("Unexpected write");
      },
      exists: async () => true,
    },
  });
  await recordCaptureReview({
    captureId,
    decision: "published",
    decidedBy: teamActor,
  });

  const fieldFragmentRefs: FieldFragmentRefs = {};
  for (const frag of extracted.fragments) {
    if (frag.field === "section") continue;
    const list = fieldFragmentRefs[frag.field];
    if (list) list.push(frag.id);
    else fieldFragmentRefs[frag.field] = [frag.id];
  }

  const draftEdition = await createCourseDraft(
    {
      courseId: courseRecord.id,
      academicYear: "2026-27",
      extractionId: extracted.extraction.id,
      fieldFragmentRefs,
      periodNormalized: "S1",
    },
    teamActor,
  );
  const published = await publishCourseEdition(draftEdition.id, teamActor);
  const contentsFragment = extracted.fragments.find(
    (f) => f.field === "contents",
  );
  if (!contentsFragment) throw new Error("Expected contents fragment");
  const sectionFragment = extracted.fragments.find(
    (f) => f.field === "section",
  );

  return {
    sourceId: srcId,
    courseId: courseRecord.id,
    edition: published.edition,
    contentsFragment,
    sectionFragment,
    fragments: extracted.fragments,
  };
}

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("proposal draft, immutable version and PDF export services (I2-10)", () => {
  it("enforces optimistic draft conflict detection, idempotent versioning, snapshot immutability after source/edition/rule changes, exports/ isolation and PII-free auditing", async () => {
    const suffix = randomUUID().slice(0, 8);
    await mkdir(".tmp", { recursive: true });
    const tempFilesDir = await mkdtemp(
      resolve(".tmp", `proposal-export-${suffix}-`),
    );
    const files = localFileStore(tempFilesDir);

    try {
      const originId = await requireSavedId(
        saveEntry(
          "institution",
          null,
          {
            code: `PROP-ORIG-${suffix}`,
            name: "Universidad Origen Inicial España",
            country: "España",
            website: "https://orig-v1.example.test",
            ...sourceMeta,
            sourceUrl: "https://orig-v1.example.test/institucion",
            sourceQuote: "Institución pública de origen versión 1.",
          },
          teamActor,
        ),
      );
      const degreeName = `Grado Ingeniería ${suffix}`;
      const degreeId = await requireSavedId(
        saveEntry(
          "degree",
          null,
          {
            institutionId: originId,
            name: degreeName,
            level: "Grado",
            ...sourceMeta,
          },
          teamActor,
        ),
      );
      const studyPlanId = await requireSavedId(
        saveEntry(
          "studyPlan",
          null,
          {
            degreeId,
            code: `PROP-${suffix}`,
            validFrom: "2026-09-01",
            ...sourceMeta,
          },
          teamActor,
        ),
      );
      const dest1Id = await requireSavedId(
        saveEntry(
          "institution",
          null,
          {
            code: `PROP-DEST1-${suffix}`,
            name: "Universidad Destino Uno",
            country: "Noruega",
            website: "https://dest1-v1.example.test",
            ...sourceMeta,
            sourceUrl: "https://dest1-v1.example.test/institucion",
            sourceQuote: "Catálogo público destino versión 1.",
          },
          teamActor,
        ),
      );
      const dest2Id = await requireSavedId(
        saveEntry(
          "institution",
          null,
          {
            code: `PROP-DEST2-${suffix}`,
            name: "Universidad Destino Dos",
            country: "Suecia",
            website: "https://dest2.example.test",
            ...sourceMeta,
          },
          teamActor,
        ),
      );

      // Seed published origin and destination editions + a published rule.
      // Use recent capture dates so shared-DB retention tests (originals-retention.test.ts)
      // do not classify these synthetic captures as >90 days expired.
      const dayMs = 86_400_000;
      const originEdV1 = await seedPublishedEdition({
        institutionId: originId,
        code: `ALG-${suffix}`,
        title: "Algoritmos y Diseño v1",
        credits: "4.35 ECTS",
        contents: "Contenidos originales v1 sobre grafos y optimización.",
        sourceUrl: `https://orig-v1.example.test/guia-${suffix}`,
        capturedAt: new Date(Date.now() - 2 * dayMs),
      });
      await associatePlanCourse(
        { studyPlanId, courseId: originEdV1.courseId },
        teamActor,
      );
      const leftOut = await seedPublishedEdition({
        institutionId: originId,
        code: `RED-${suffix}`,
        title: "Redes Ficticias",
        credits: "6 ECTS",
        contents: "Contenidos sobre redes.",
        sourceUrl: `https://orig-v1.example.test/guia-redes-${suffix}`,
        capturedAt: new Date(Date.now() - 2 * dayMs),
      });
      await associatePlanCourse(
        { studyPlanId, courseId: leftOut.courseId },
        teamActor,
      );
      const destEdV1 = await seedPublishedEdition({
        institutionId: dest1Id,
        code: `INF-${suffix}`,
        title: "Algorithms v1",
        credits: "6 ECTS",
        contents: "Original host syllabus v1 covering dynamic programming.",
        sourceUrl: `https://dest1-v1.example.test/guia-${suffix}`,
        capturedAt: new Date(Date.now() - dayMs),
      });
      const ruleV1Id = await requireSavedId(
        saveRule(
          null,
          {
            institutionId: originId,
            type: "block_credits",
            params: { system: "ECTS", tolerance: "1" },
            validFrom: "2026-09-01",
            status: "published",
            sourceUrl: "https://orig-v1.example.test/normativa-v1",
            sourceQuote: "Excepción máxima de ±1 ECTS por bloque (versión 1).",
          },
          teamActor,
        ),
      );

      const userId = `synthetic-proposal-student-${suffix}`;
      const actor = await persistAccount(
        makeActor(userId, [globalStudentMembership()]),
      );
      const now = new Date("2026-10-15T10:00:00.000Z");

      // 1. Without context, creating a draft returns context_required.
      expect(
        await saveProposalDraft(
          actor,
          {
            destinationInstitutionId: dest1Id,
            period: "S1",
            title: "Borrador sin contexto",
          },
          { now },
        ),
      ).toEqual({ ok: false, error: "context_required" });

      // Create student context under originId.
      const ctxRes = await saveStudentContext(
        actor,
        {
          institutionId: originId,
          degreeId,
          period: "S1",
          languages: ["Inglés"],
          originCourseIds: [originEdV1.courseId, leftOut.courseId],
        },
        {},
        now,
      );
      expect(ctxRes.ok).toBe(true);
      if (!ctxRes.ok) throw new Error(ctxRes.error);

      // 2. Rejects cross-institution edition mismatches (origin edition placed in destination side).
      expect(
        await saveProposalDraft(
          actor,
          {
            destinationInstitutionId: dest1Id,
            period: "S1",
            title: "Borrador con referencia cruzada",
            blocks: [
              {
                id: "b-bad",
                status: "sin_evaluar",
                originItems: [
                  {
                    editionId: destEdV1.edition.id,
                    code: "WRONG",
                    title: "Wrong side",
                    creditsValue: "6",
                    creditsSystem: "ECTS",
                    period: "S1",
                  },
                ],
                destinationItems: [
                  {
                    editionId: destEdV1.edition.id,
                    code: "INF",
                    title: "Algorithms v1",
                    creditsValue: "6",
                    creditsSystem: "ECTS",
                    period: "S1",
                  },
                ],
              },
            ],
          },
          { now },
        ),
      ).toEqual({ ok: false, error: "reference" });

      // 3. Create valid draft (revision 1).
      const secretDraftNote =
        "Nota privada de estudiante que no debe aparecer en audit.event";
      const analysisId = randomUUID();
      const createdDraftRes = await saveProposalDraft(
        actor,
        {
          destinationInstitutionId: dest1Id,
          academicYear: "2026-27",
          period: "S1",
          title: "Propuesta inicial de otoño — Destino Uno",
          blocks: [
            {
              id: "bloque-1",
              status: "recomendada",
              originItems: [
                {
                  editionId: originEdV1.edition.id,
                  code: `ALG-${suffix}`,
                  title: "Algoritmos y Diseño v1",
                  creditsValue: "4.35",
                  creditsSystem: "ECTS",
                  period: "S1",
                },
              ],
              destinationItems: [
                {
                  editionId: destEdV1.edition.id,
                  code: `INF-${suffix}`,
                  title: "Algorithms v1",
                  creditsValue: "6",
                  creditsSystem: "ECTS",
                  period: "S1",
                },
              ],
              analysisId,
              ruleIds: [ruleV1Id],
              citations: [
                {
                  fragmentId: destEdV1.contentsFragment.id,
                  quote:
                    "Original host syllabus v1 covering dynamic programming.",
                  sourceUrl: `https://dest1-v1.example.test/guia-${suffix}`,
                  locator: "Sección Contenidos",
                },
              ],
              notes: secretDraftNote,
            },
          ],
          doubts: [
            {
              id: "duda-1",
              text: "¿Hay prácticas obligatorias presenciales en septiembre?",
              resolved: false,
              blockId: "bloque-1",
              sourceUrl: `https://dest1-v1.example.test/guia-${suffix}`,
            },
          ],
        },
        { now },
      );
      expect(createdDraftRes.ok).toBe(true);
      if (!createdDraftRes.ok) throw new Error(createdDraftRes.error);
      expect(createdDraftRes.created).toBe(true);
      expect(createdDraftRes.draft.revision).toBe(1);
      const draftId = createdDraftRes.draft.id;

      // 4. Optimistic concurrency conflict detection:
      // Updating with revision 1 succeeds -> revision becomes 2.
      const updatedRev2 = await saveProposalDraft(
        actor,
        {
          academicYear: "2026-27",
          period: "S1",
          title: "Propuesta revisada en ventana A",
          expectedRevision: 1,
          blocks: createdDraftRes.draft.blocks,
          doubts: createdDraftRes.draft.doubts,
        },
        { draftId, now: new Date("2026-10-15T10:05:00.000Z") },
      );
      expect(updatedRev2.ok).toBe(true);
      if (!updatedRev2.ok) throw new Error(updatedRev2.error);
      expect(updatedRev2.draft.revision).toBe(2);

      // Stale window B tries to save with expectedRevision: 1 -> conflict (currentRevision: 2) WITHOUT overwriting!
      const staleConflict = await saveProposalDraft(
        actor,
        {
          academicYear: "2026-27",
          period: "S1",
          title: "Sobrescritura obsoleta de ventana B",
          expectedRevision: 1,
          blocks: createdDraftRes.draft.blocks,
          doubts: createdDraftRes.draft.doubts,
        },
        { draftId, now: new Date("2026-10-15T10:06:00.000Z") },
      );
      expect(staleConflict).toEqual({
        ok: false,
        error: "conflict",
        currentRevision: 2,
      });

      // Missing expectedRevision on existing draft also triggers conflict.
      const missingRevConflict = await saveProposalDraft(
        actor,
        {
          destinationInstitutionId: dest1Id,
          academicYear: "2026-27",
          period: "S1",
          title: "Sin revision esperada",
          blocks: [],
          doubts: [],
        },
        { now: new Date("2026-10-15T10:07:00.000Z") },
      );
      expect(missingRevConflict).toEqual({
        ok: false,
        error: "conflict",
        currentRevision: 2,
      });

      // Confirm draft still holds window A's data untouched.
      const rereadDraft = await getProposalDraft(actor, draftId, now);
      expect(rereadDraft.ok).toBe(true);
      if (!rereadDraft.ok) throw new Error(rereadDraft.error);
      expect(rereadDraft.draft?.title).toBe("Propuesta revisada en ventana A");
      expect(rereadDraft.draft?.revision).toBe(2);

      // 5. Save immutable version with idempotencyKey.
      const saveTime = new Date("2026-10-15T11:00:00.000Z");
      // What it keeps of the profile is never taken from the request.
      expect(
        await saveProposalVersion(
          actor,
          draftId,
          {
            idempotencyKey: `idem-${suffix}-forged`,
            expectedRevision: 2,
            context: { degree: "Grado Falso", outside: [] },
          },
          saveTime,
        ),
      ).toEqual({ ok: false, error: "invalid" });
      const v1Res = await saveProposalVersion(
        actor,
        draftId,
        { idempotencyKey: `idem-${suffix}-v1`, expectedRevision: 2 },
        saveTime,
      );
      expect(v1Res.ok).toBe(true);
      if (!v1Res.ok) throw new Error(v1Res.error);
      expect(v1Res.created).toBe(true);
      expect(v1Res.version.versionNumber).toBe(1);
      expect(v1Res.version.snapshot.originInstitution.name).toBe(
        "Universidad Origen Inicial España",
      );
      expect(v1Res.version.snapshot.editions).toHaveLength(2);
      expect(v1Res.version.snapshot.rules).toHaveLength(1);
      expect(v1Res.version.snapshot.fragments).toHaveLength(1);
      expect(v1Res.version.snapshot.analyses).toEqual([
        { analysisId, blockIds: ["bloque-1"] },
      ]);

      // The degree and what is left out, and nothing else of the profile.
      expect(v1Res.version.snapshot.schemaVersion).toBe(4);
      expect(v1Res.version.snapshot.context).toEqual({
        degree: degreeName,
        outside: [
          {
            code: `RED-${suffix}`,
            title: "Redes Ficticias",
            creditsValue: "6",
            creditsSystem: "ECTS",
          },
        ],
      });
      const { rows: people } = await sql().query<{ email: string }>(
        `SELECT email FROM identity."user" WHERE id = $1`,
        [userId],
      );
      const stored = JSON.stringify(v1Res.version.snapshot);
      for (const personal of [userId, people[0]?.email, ctxRes.context.id])
        expect(stored).not.toContain(personal);

      // Retry with same idempotencyKey and same draftId returns exact same version (created: false).
      const v1Replay = await saveProposalVersion(
        actor,
        draftId,
        { idempotencyKey: `idem-${suffix}-v1`, expectedRevision: 2 },
        new Date("2026-10-15T11:01:00.000Z"),
      );
      expect(v1Replay.ok).toBe(true);
      if (!v1Replay.ok) throw new Error(v1Replay.error);
      expect(v1Replay.created).toBe(false);
      expect(v1Replay.version.id).toBe(v1Res.version.id);

      // Reusing the same idempotencyKey on a DIFFERENT draft returns conflict.
      const secondDraft = await saveProposalDraft(
        actor,
        {
          destinationInstitutionId: dest2Id,
          period: "S2",
          title: "Segundo borrador Destino Dos",
        },
        { now: saveTime },
      );
      expect(secondDraft.ok).toBe(true);
      if (!secondDraft.ok) throw new Error(secondDraft.error);
      expect(
        await saveProposalVersion(
          actor,
          secondDraft.draft.id,
          { idempotencyKey: `idem-${suffix}-v1`, expectedRevision: 1 },
          saveTime,
        ),
      ).toEqual({ ok: false, error: "conflict" });

      // 6. IMMUTABILITY TEST: mutate institutions, supersede course edition, version rule, AND delete the draft!
      const updatedInst = await saveEntry(
        "institution",
        originId,
        {
          code: `PROP-ORIG-${suffix}`,
          name: "Universidad Origen RENOMBRADA v2",
          country: "España",
          website: "https://orig-v2.example.test",
          sourceUrl: "https://orig-v2.example.test/institucion",
          sourceQuote: "Institución pública de origen versión 2.",
        },
        teamActor,
        { expectedRevision: await revisionOf("institution", originId) },
      );
      expect(updatedInst.ok).toBe(true);

      // Supersede origin course edition with different credits (7.5 ECTS instead of 4.35).
      await seedPublishedEdition({
        institutionId: originId,
        code: `ALG-${suffix}`,
        title: "Algoritmos y Diseño v2 CAMBIADA",
        credits: "7.5 ECTS",
        contents: "Contenidos modificados v2.",
        sourceUrl: `https://orig-v1.example.test/guia-${suffix}`,
        sourceId: originEdV1.sourceId,
        capturedAt: new Date(),
      });

      // Create successor version of the rule with different quote and params.
      const ruleV2 = await saveRule(
        ruleV1Id,
        {
          type: "block_credits",
          params: { system: "ECTS", tolerance: "2" },
          validFrom: "2026-10-20",
          status: "published",
          sourceUrl: "https://orig-v2.example.test/normativa-v2",
          sourceQuote: "Nueva norma v2 con ±2 ECTS.",
        },
        teamActor,
      );
      expect(ruleV2.ok).toBe(true);

      // The student no longer has the course that was left out.
      await sql().query(
        `UPDATE mobility.student_context SET origin_course_ids = '{}' WHERE user_id = $1`,
        [userId],
      );

      // Delete the originating draft completely!
      const deletedDraft = await deleteProposalDraft(
        actor,
        draftId,
        { expectedRevision: 2 },
        saveTime,
      );
      expect(deletedDraft).toEqual({ ok: true, deleted: true, id: draftId });

      // Re-reading the saved version MUST return the exact original frozen snapshot!
      const frozenRead = await getProposalVersion(
        actor,
        v1Res.version.id,
        new Date("2026-11-01T10:00:00.000Z"),
      );
      expect(frozenRead.ok).toBe(true);
      if (!frozenRead.ok) throw new Error(frozenRead.error);
      expect(frozenRead.version?.snapshot).toEqual(v1Res.version.snapshot);
      expect(frozenRead.version?.snapshot.originInstitution.name).toBe(
        "Universidad Origen Inicial España",
      );
      expect(
        frozenRead.version?.snapshot.blocks[0]?.originItems[0]?.creditsValue,
      ).toBe("4.35");
      expect(frozenRead.version?.snapshot.rules[0]?.sourceQuote).toBe(
        "Excepción máxima de ±1 ECTS por bloque (versión 1).",
      );

      // 7. Export PDF from the frozen version: stored under `exports/` (never `captures/`),
      // deterministic, contains old frozen values, NO OFICIAL mark, and zero forbidden terms.
      const export1 = await exportProposalVersion(actor, v1Res.version.id, {
        files,
        now: new Date("2026-11-01T10:05:00.000Z"),
      });
      expect(export1.ok).toBe(true);
      if (!export1.ok) throw new Error(export1.error);
      expect(export1.created).toBe(true);
      expect(export1.exportRecord.format).toBe("pdf");
      expect(export1.exportRecord.fileKey).toMatch(/^exports\/[0-9a-f]{64}$/);
      expect(export1.exportRecord.fileKey.startsWith("captures/")).toBe(false);
      expect(await files.exists(export1.exportRecord.fileKey)).toBe(true);

      const pdfLatin1 = Buffer.from(export1.bytes).toString("latin1");
      expect(pdfLatin1.startsWith("%PDF-1.4\n")).toBe(true);
      expect(pdfLatin1.endsWith("%%EOF\n")).toBe(true);
      const pdfText = readText(export1.bytes);
      expect(pdfText).toContain("NO OFICIAL");
      expect(pdfText).toContain(
        "Esto es una recomendación. Decide tu universidad.",
      );
      expect(pdfText).toContain("Universidad Origen Inicial España");
      expect(pdfText).toContain(`Titulación: ${degreeName}.`);
      expect(pdfText).toContain(
        `Asignaturas elegidas que quedan fuera: Redes Ficticias (RED-${suffix}), 6 ECTS.`,
      );
      expect(pdfText).not.toContain("RENOMBRADA v2");
      expect(pdfText).toContain("4,35 ECTS");
      expect(pdfText).not.toContain("7,5 ECTS");
      expect(pdfText).toContain("Excepción máxima de ±1 ECTS por bloque");
      expect(pdfText).not.toContain("Nueva norma v2");
      expect(pdfText).toContain("¿Hay prácticas obligatorias presenciales");
      expect(containsForbiddenAcademicStatusTerm(pdfText)).toBe(false);

      // Exporting the same version again is idempotent and returns identical bytes & record.
      const export2 = await exportProposalVersion(actor, v1Res.version.id, {
        files,
        now: new Date("2026-11-01T10:06:00.000Z"),
      });
      expect(export2.ok).toBe(true);
      if (!export2.ok) throw new Error(export2.error);
      expect(export2.created).toBe(false);
      expect(export2.exportRecord.id).toBe(export1.exportRecord.id);
      expect(export2.bytes).toEqual(export1.bytes);

      // List drafts & versions returns expected items.
      const remainingDrafts = await listProposalDrafts(actor, {}, now);
      expect(remainingDrafts.ok).toBe(true);
      if (remainingDrafts.ok) {
        expect(remainingDrafts.drafts.map((d) => d.id)).toEqual([
          secondDraft.draft.id,
        ]);
      }
      const versionsList = await listProposalVersions(
        actor,
        { destinationInstitutionId: dest1Id },
        now,
      );
      expect(versionsList.ok).toBe(true);
      if (versionsList.ok) {
        expect(versionsList.versions.map((v) => v.id)).toEqual([
          v1Res.version.id,
        ]);
      }

      // 8. Verify audit events exist with opaque IDs only (zero notes, titles or PII).
      const { rows: auditRows } = await sql().query<{
        action: string;
        subject_type: string;
        subject_id: string;
        metadata: Record<string, unknown> | null;
      }>(
        `SELECT action, subject_type, subject_id, metadata
         FROM audit.event
         WHERE actor_user_id = $1 AND action LIKE 'mobility.proposal%'
         ORDER BY occurred_at ASC`,
        [userId],
      );
      expect(auditRows.map((r) => r.action)).toEqual([
        "mobility.proposal_draft_created",
        "mobility.proposal_draft_updated",
        "mobility.proposal_version_created",
        "mobility.proposal_draft_created",
        "mobility.proposal_draft_deleted",
        "mobility.proposal_exported",
      ]);
      const serializedAudit = JSON.stringify(auditRows);
      expect(serializedAudit).not.toContain(secretDraftNote);
      expect(serializedAudit).not.toContain("Propuesta revisada");

      // Seed a separate historical snapshot without altering an immutable row.
      const legacyId = randomUUID();
      await sql().query(
        `INSERT INTO mobility.proposal_version
           (id, user_id, origin_institution_id, destination_institution_id,
            version_number, idempotency_key, snapshot, created_at)
         SELECT $1, user_id, origin_institution_id, destination_institution_id,
                12, $2, jsonb_set(snapshot, '{schemaVersion}', '1'), created_at
         FROM mobility.proposal_version WHERE id = $3`,
        [legacyId, randomUUID(), v1Res.version.id],
      );
      const legacy = await exportProposalVersion(actor, legacyId, {
        files,
        now,
      });
      if (!legacy.ok) throw new Error(legacy.error);
      expect(legacy.created).toBe(true);
      expect(Buffer.from(legacy.bytes).toString("latin1")).toContain(
        "/Producer (Erasmus Academic)",
      );
      const download = await getProposalVersionExport(actor, legacyId, {
        files,
        now,
      });
      if (!download.ok) throw new Error(download.error);
      expect(download.exportRecord.id).toBe(legacy.exportRecord.id);
      expect(download.bytes).toEqual(legacy.bytes);

      // One of schema 3, first downloaded now, says nothing that is new.
      const readableId = randomUUID();
      await sql().query(
        `INSERT INTO mobility.proposal_version
           (id, user_id, origin_institution_id, destination_institution_id,
            version_number, idempotency_key, snapshot, created_at)
         SELECT $1, user_id, origin_institution_id, destination_institution_id,
                13, $2, jsonb_set(snapshot, '{schemaVersion}', '3') - 'context', created_at
         FROM mobility.proposal_version WHERE id = $3`,
        [readableId, randomUUID(), v1Res.version.id],
      );
      const readable = await exportProposalVersion(actor, readableId, {
        files,
        now,
      });
      if (!readable.ok) throw new Error(readable.error);
      expect(readText(readable.bytes)).toContain("4,35 ECTS");
      expect(readText(readable.bytes)).not.toMatch(
        /Titulación:|Estado al guardarla|quedan fuera/,
      );

      // Without a selection, or with the profile of another university, the
      // version does not say what it cannot know.
      const second = (key: string) =>
        saveProposalVersion(
          actor,
          secondDraft.draft.id,
          { idempotencyKey: `idem-${suffix}-${key}`, expectedRevision: 1 },
          now,
        );
      const empty = await second("empty");
      if (!empty.ok) throw new Error(empty.error);
      expect(empty.version.snapshot.context).toEqual({
        degree: degreeName,
        outside: null,
      });
      await sql().query(
        `UPDATE mobility.student_context SET institution_id = $2 WHERE user_id = $1`,
        [userId, dest1Id],
      );
      const moved = await second("moved");
      if (!moved.ok) throw new Error(moved.error);
      expect(moved.version.snapshot.context).toEqual({
        degree: null,
        outside: null,
      });
    } finally {
      await rm(tempFilesDir, { recursive: true, force: true });
    }
  });

  it("blocks duplicate editions per side and stale/non-literal catalog fragments while supporting N:M, substitution, idempotency and historical versions (#411)", async () => {
    const suffix = randomUUID().slice(0, 8);
    const originId = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `EV-ORIG-${suffix}`,
          name: "Universidad Origen Evidencia",
          country: "España",
          website: "https://ev-orig.example.test",
          ...sourceMeta,
        },
        teamActor,
      ),
    );
    const degreeId = await requireSavedId(
      saveEntry(
        "degree",
        null,
        {
          institutionId: originId,
          name: `Grado Evidencia ${suffix}`,
          level: "Grado",
          ...sourceMeta,
        },
        teamActor,
      ),
    );
    const destId = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `EV-DEST-${suffix}`,
          name: "Universidad Destino Evidencia",
          country: "Noruega",
          website: "https://ev-dest.example.test",
          ...sourceMeta,
        },
        teamActor,
      ),
    );

    const dayMs = 86_400_000;
    const orig1 = await seedPublishedEdition({
      institutionId: originId,
      code: `EVO1-${suffix}`,
      title: "Algoritmos Origen Uno",
      credits: "4.5 ECTS",
      contents: "Grafos y programación dinámica en origen uno.",
      sourceUrl: `https://ev-orig.example.test/o1-${suffix}`,
      capturedAt: new Date(Date.now() - 3 * dayMs),
    });
    const orig2 = await seedPublishedEdition({
      institutionId: originId,
      code: `EVO2-${suffix}`,
      title: "Estructuras Origen Dos",
      credits: "4.5 ECTS",
      contents: "Árboles balanceados y tablas hash en origen dos.",
      sourceUrl: `https://ev-orig.example.test/o2-${suffix}`,
      capturedAt: new Date(Date.now() - 3 * dayMs),
    });
    const dest1V1 = await seedPublishedEdition({
      institutionId: destId,
      code: `EVD1-${suffix}`,
      title: "Host Algorithms v1",
      credits: "6 ECTS",
      contents: "Graph traversal and dynamic programming v1.",
      sourceUrl: `https://ev-dest.example.test/d1-${suffix}`,
      capturedAt: new Date(Date.now() - 2 * dayMs),
    });
    const dest1V2 = await seedPublishedEdition({
      institutionId: destId,
      code: `EVD1-${suffix}`,
      title: "Host Algorithms v2",
      credits: "6 ECTS",
      contents: "Network flows and amortized complexity v2.",
      sourceUrl: `https://ev-dest.example.test/d1-${suffix}`,
      sourceId: dest1V1.sourceId,
      capturedAt: new Date(Date.now() - dayMs),
    });
    const dest2 = await seedPublishedEdition({
      institutionId: destId,
      code: `EVD2-${suffix}`,
      title: "Host Optimization",
      credits: "3 ECTS",
      contents: "Linear programming and duality.",
      sourceUrl: `https://ev-dest.example.test/d2-${suffix}`,
      capturedAt: new Date(Date.now() - dayMs),
    });

    const studyPlanId = await requireSavedId(
      saveEntry(
        "studyPlan",
        null,
        {
          degreeId,
          code: `EV-PLAN-${suffix}`,
          validFrom: "2026-09-01",
          ...sourceMeta,
        },
        teamActor,
      ),
    );
    for (const { courseId } of [orig1, orig2]) {
      await associatePlanCourse({ studyPlanId, courseId }, teamActor);
    }

    const userId = `synthetic-proposal-evidence-${suffix}`;
    const actor = await persistAccount(
      makeActor(userId, [globalStudentMembership()]),
    );
    const now = new Date("2026-10-20T10:00:00.000Z");

    const ctx = await saveStudentContext(
      actor,
      {
        institutionId: originId,
        degreeId,
        period: "S1",
        languages: ["Inglés"],
        originCourseIds: [orig1.courseId, orig2.courseId],
      },
      {},
      now,
    );
    expect(ctx.ok).toBe(true);

    // 1. Rejects repeated editions per side (within block and across blocks, mixed UUID casing).
    expect(
      await saveProposalDraft(
        actor,
        {
          destinationInstitutionId: destId,
          period: "S1",
          title: "Borrador con edición repetida",
          blocks: [
            {
              id: "b1",
              status: "recomendada",
              originItems: [
                {
                  editionId: orig1.edition.id,
                  code: `EVO1-${suffix}`,
                  title: "Algoritmos Origen Uno",
                  creditsValue: "4.5",
                  creditsSystem: "ECTS",
                  period: "S1",
                },
                {
                  editionId: orig1.edition.id.toUpperCase(),
                  code: `EVO1-${suffix}`,
                  title: "Algoritmos Origen Uno",
                  creditsValue: "4.5",
                  creditsSystem: "ECTS",
                  period: "S1",
                },
              ],
              destinationItems: [
                {
                  editionId: dest1V1.edition.id,
                  code: `EVD1-${suffix}`,
                  title: "Host Algorithms v1",
                  creditsValue: "6",
                  creditsSystem: "ECTS",
                  period: "S1",
                },
              ],
            },
          ],
        },
        { now },
      ),
    ).toEqual({ ok: false, error: "invalid" });

    // 2. Rejects non-literal quote, section fragment, and fragment from a substituted edition.
    expect(
      await saveProposalDraft(
        actor,
        {
          destinationInstitutionId: destId,
          period: "S1",
          title: "Borrador con cita no literal",
          blocks: [
            {
              id: "b1",
              status: "recomendada",
              originItems: [
                {
                  editionId: orig1.edition.id,
                  code: `EVO1-${suffix}`,
                  title: "Algoritmos Origen Uno",
                  creditsValue: "4.5",
                  creditsSystem: "ECTS",
                  period: "S1",
                },
              ],
              destinationItems: [
                {
                  editionId: dest1V1.edition.id,
                  code: `EVD1-${suffix}`,
                  title: "Host Algorithms v1",
                  creditsValue: "6",
                  creditsSystem: "ECTS",
                  period: "S1",
                },
              ],
              citations: [
                {
                  fragmentId: dest1V1.contentsFragment.id,
                  quote: "Texto parafraseado inexistente en el fragmento.",
                  sourceUrl: `https://ev-dest.example.test/d1-${suffix}`,
                },
              ],
            },
          ],
        },
        { now },
      ),
    ).toEqual({ ok: false, error: "reference" });

    if (dest1V1.sectionFragment) {
      expect(
        await saveProposalDraft(
          actor,
          {
            destinationInstitutionId: destId,
            period: "S1",
            title: "Borrador con fragmento section",
            blocks: [
              {
                id: "b1",
                status: "recomendada",
                originItems: [
                  {
                    editionId: orig1.edition.id,
                    code: `EVO1-${suffix}`,
                    title: "Algoritmos Origen Uno",
                    creditsValue: "4.5",
                    creditsSystem: "ECTS",
                    period: "S1",
                  },
                ],
                destinationItems: [
                  {
                    editionId: dest1V1.edition.id,
                    code: `EVD1-${suffix}`,
                    title: "Host Algorithms v1",
                    creditsValue: "6",
                    creditsSystem: "ECTS",
                    period: "S1",
                  },
                ],
                citations: [
                  {
                    fragmentId: dest1V1.sectionFragment.id,
                    quote: dest1V1.sectionFragment.text,
                    sourceUrl: `https://ev-dest.example.test/d1-${suffix}`,
                  },
                ],
              },
            ],
          },
          { now },
        ),
      ).toEqual({ ok: false, error: "reference" });
    }

    // 3. Create valid N:M draft (2:2) using equivalent uppercase UUIDs + manual citation.
    const validDraft = await saveProposalDraft(
      actor,
      {
        destinationInstitutionId: destId.toUpperCase(),
        academicYear: "2026-27",
        period: "S1",
        title: "Propuesta N:M válida",
        blocks: [
          {
            id: "bloque-nm",
            status: "recomendada",
            originItems: [
              {
                editionId: orig1.edition.id.toUpperCase(),
                code: `EVO1-${suffix}`,
                title: "Algoritmos Origen Uno",
                creditsValue: "4.5",
                creditsSystem: "ECTS",
                period: "S1",
              },
              {
                editionId: orig2.edition.id,
                code: `EVO2-${suffix}`,
                title: "Estructuras Origen Dos",
                creditsValue: "4.5",
                creditsSystem: "ECTS",
                period: "S1",
              },
            ],
            destinationItems: [
              {
                editionId: dest1V1.edition.id,
                code: `EVD1-${suffix}`,
                title: "Host Algorithms v1",
                creditsValue: "6",
                creditsSystem: "ECTS",
                period: "S1",
              },
              {
                editionId: dest2.edition.id.toUpperCase(),
                code: `EVD2-${suffix}`,
                title: "Host Optimization",
                creditsValue: "3",
                creditsSystem: "ECTS",
                period: "S1",
              },
            ],
            citations: [
              {
                fragmentId: dest1V1.contentsFragment.id.toUpperCase(),
                quote: "Graph traversal and dynamic programming v1.",
                sourceUrl: `https://ev-dest.example.test/d1-${suffix}`,
              },
              {
                fragmentId: orig2.contentsFragment.id,
                quote: "Árboles balanceados y tablas hash",
                sourceUrl: `https://ev-orig.example.test/o2-${suffix}`,
              },
              {
                quote: "Nota manual sin fragmento de catálogo.",
                sourceUrl: `https://ev-dest.example.test/d2-${suffix}`,
              },
            ],
          },
        ],
      },
      { now },
    );
    expect(validDraft.ok).toBe(true);
    if (!validDraft.ok) throw new Error(validDraft.error);

    // Save v1 and verify idempotent replay with equivalent uppercase draftId.
    const v1 = await saveProposalVersion(
      actor,
      validDraft.draft.id,
      { idempotencyKey: `ev-v1-${suffix}`, expectedRevision: 1 },
      now,
    );
    expect(v1.ok).toBe(true);
    if (!v1.ok) throw new Error(v1.error);
    expect(v1.created).toBe(true);

    const v1Replay = await saveProposalVersion(
      actor,
      validDraft.draft.id.toUpperCase(),
      { idempotencyKey: `ev-v1-${suffix}`, expectedRevision: 1 },
      now,
    );
    expect(v1Replay.ok).toBe(true);
    if (!v1Replay.ok) throw new Error(v1Replay.error);
    expect(v1Replay.created).toBe(false);
    expect(v1Replay.version.id).toBe(v1.version.id);

    // 4. Substituting dest1V1 -> dest1V2 while leaving dest1V1's fragment is rejected.
    const validBlock0 = validDraft.draft.blocks[0];
    const validDestItem1 = validBlock0?.destinationItems[1];
    if (!validBlock0 || !validDestItem1) {
      throw new Error("Expected saved N:M block");
    }
    expect(
      await saveProposalDraft(
        actor,
        {
          academicYear: "2026-27",
          period: "S1",
          title: "Sustitución con cita obsoleta",
          expectedRevision: validDraft.draft.revision,
          blocks: [
            {
              ...validBlock0,
              destinationItems: [
                {
                  editionId: dest1V2.edition.id,
                  code: `EVD1-${suffix}`,
                  title: "Host Algorithms v2",
                  creditsValue: "6",
                  creditsSystem: "ECTS",
                  period: "S1",
                },
                validDestItem1,
              ],
            },
          ],
        },
        { draftId: validDraft.draft.id, now },
      ),
    ).toEqual({ ok: false, error: "reference" });

    // Updating the citation to dest1V2's fragment succeeds and creates v2.
    const substituted = await saveProposalDraft(
      actor,
      {
        academicYear: "2026-27",
        period: "S1",
        title: "Sustitución con cita actualizada",
        expectedRevision: validDraft.draft.revision,
        blocks: [
          {
            ...validBlock0,
            destinationItems: [
              {
                editionId: dest1V2.edition.id,
                code: `EVD1-${suffix}`,
                title: "Host Algorithms v2",
                creditsValue: "6",
                creditsSystem: "ECTS",
                period: "S1",
              },
              validDestItem1,
            ],
            citations: [
              {
                fragmentId: dest1V2.contentsFragment.id,
                quote: "Network flows and amortized complexity v2.",
                sourceUrl: `https://ev-dest.example.test/d1-${suffix}`,
              },
            ],
          },
        ],
      },
      { draftId: validDraft.draft.id, now },
    );
    expect(substituted.ok).toBe(true);
    if (!substituted.ok) throw new Error(substituted.error);

    const v2 = await saveProposalVersion(
      actor,
      validDraft.draft.id,
      { idempotencyKey: `ev-v2-${suffix}`, expectedRevision: 2 },
      now,
    );
    expect(v2.ok).toBe(true);
    if (!v2.ok) throw new Error(v2.error);
    expect(v2.version.versionNumber).toBe(2);

    // 5. Simulate pre-#411 draft rows in DB: new version creation rejects them,
    // while historical v1 replay and reads continue working untouched.
    const substitutedBlock0 = substituted.draft.blocks[0];
    const substitutedOrigin0 = substitutedBlock0?.originItems[0];
    const substitutedDest0 = substitutedBlock0?.destinationItems[0];
    if (!substitutedBlock0 || !substitutedOrigin0 || !substitutedDest0) {
      throw new Error("Expected substituted N:M block");
    }
    const staleLegacyBlocks = [
      {
        ...substitutedBlock0,
        citations: [
          {
            fragmentId: dest1V1.contentsFragment.id,
            quote: "Graph traversal and dynamic programming v1.",
            sourceUrl: `https://ev-dest.example.test/d1-${suffix}`,
            capturedAt: null,
            locator: null,
            textFingerprint: null,
          },
        ],
      },
    ];
    await sql().query(
      `UPDATE mobility.proposal_draft SET blocks = $1::jsonb WHERE id = $2::uuid`,
      [JSON.stringify(staleLegacyBlocks), validDraft.draft.id],
    );
    expect(
      await saveProposalVersion(
        actor,
        validDraft.draft.id,
        { idempotencyKey: `ev-v3-stale-${suffix}`, expectedRevision: 2 },
        now,
      ),
    ).toEqual({ ok: false, error: "reference" });

    const duplicateLegacyBlocks = [
      substitutedBlock0,
      {
        ...substitutedBlock0,
        id: "bloque-dup",
        originItems: [
          {
            ...substitutedOrigin0,
            editionId: orig1.edition.id.toUpperCase(),
          },
        ],
        destinationItems: [
          {
            ...substitutedDest0,
            editionId: dest1V2.edition.id.toUpperCase(),
          },
        ],
        citations: [],
      },
    ];
    await sql().query(
      `UPDATE mobility.proposal_draft SET blocks = $1::jsonb WHERE id = $2::uuid`,
      [JSON.stringify(duplicateLegacyBlocks), validDraft.draft.id],
    );
    expect(
      await saveProposalVersion(
        actor,
        validDraft.draft.id,
        { idempotencyKey: `ev-v3-dup-${suffix}`, expectedRevision: 2 },
        now,
      ),
    ).toEqual({ ok: false, error: "invalid" });

    // Idempotent replay of v1 still succeeds despite the corrupted legacy draft!
    const replayAfterLegacy = await saveProposalVersion(
      actor,
      validDraft.draft.id,
      { idempotencyKey: `ev-v1-${suffix}`, expectedRevision: 1 },
      now,
    );
    expect(replayAfterLegacy.ok).toBe(true);
    if (!replayAfterLegacy.ok) throw new Error(replayAfterLegacy.error);
    expect(replayAfterLegacy.created).toBe(false);
    expect(replayAfterLegacy.version.id).toBe(v1.version.id);

    // Historical versions v1 and v2 remain readable.
    const readV1 = await getProposalVersion(actor, v1.version.id, now);
    expect(readV1.ok).toBe(true);
    const readV2 = await getProposalVersion(actor, v2.version.id, now);
    expect(readV2.ok).toBe(true);
  });
});

async function signUpVerified(email = newEmail()) {
  const { user } = await getAuth().api.signUpEmail({
    body: { email, password: PASSWORD, name: "" },
  });
  await getAuth().api.verifyEmail({
    query: { token: verificationTokenFor(email) },
  });
  return { email, userId: user.id };
}

async function signInHeaders(email: string): Promise<Headers> {
  const { headers } = await getAuth().api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  return pageHeaders(cookieHeaders(headers));
}

function makeRequest(
  path: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  headers?: Headers,
  body?: unknown,
): Request {
  const reqHeaders = new Headers(headers);
  if (body !== undefined) {
    reqHeaders.set("content-type", "application/json");
  }
  return new Request(`http://localhost:3000${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("proposal route handlers, negative actors and ID tampering protection (I2-10)", () => {
  it("enforces UserResource auth across all actors, rejects tampering and forbidden fields, returns 409 conflicts and serves private PDFs", async () => {
    const suffix = randomUUID().slice(0, 8);
    const originA = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `PH-ORIG-A-${suffix}`,
          name: "Universidad Origen Propuestas A",
          country: "España",
          website: "https://ph-orig-a.example.test",
          ...sourceMeta,
        },
        teamActor,
      ),
    );
    const degreeA = await requireSavedId(
      saveEntry(
        "degree",
        null,
        {
          institutionId: originA,
          name: `Grado Propuestas A ${suffix}`,
          level: "Grado",
          ...sourceMeta,
        },
        teamActor,
      ),
    );
    const originB = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `PH-ORIG-B-${suffix}`,
          name: "Universidad Origen Propuestas B",
          country: "España",
          website: "https://ph-orig-b.example.test",
          ...sourceMeta,
        },
        teamActor,
      ),
    );
    const dest1 = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `PH-DEST-1-${suffix}`,
          name: "Universidad Destino Propuestas 1",
          country: "Noruega",
          website: "https://ph-dest1.example.test",
          ...sourceMeta,
        },
        teamActor,
      ),
    );

    const studentA = await signUpVerified();
    const studentB = await signUpVerified();
    const teamOnly = await signUpVerified();
    await grantTeamRole({ email: teamOnly.email });
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1 AND role = 'student'",
      [teamOnly.userId],
    );
    const teamAndStudent = await signUpVerified();
    await grantTeamRole({ email: teamAndStudent.email });

    const scopedWrongInst = await signUpVerified();
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1 AND role = 'student'",
      [scopedWrongInst.userId],
    );
    await sql().query(
      `INSERT INTO identity.membership (user_id, role, scope_type, scope_id, valid_from)
       VALUES ($1, 'student', 'institution', $2, now() - interval '1 day')`,
      [scopedWrongInst.userId, originB],
    );

    const expiredStudent = await signUpVerified();
    await sql().query(
      "UPDATE identity.membership SET valid_from = now() - interval '2 hours', valid_until = now() - interval '1 hour' WHERE user_id = $1 AND role = 'student'",
      [expiredStudent.userId],
    );
    const revokedStudent = await signUpVerified();
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() - interval '1 hour' WHERE user_id = $1 AND role = 'student'",
      [revokedStudent.userId],
    );
    const futureStudent = await signUpVerified();
    await sql().query(
      "UPDATE identity.membership SET valid_from = now() + interval '1 day' WHERE user_id = $1 AND role = 'student'",
      [futureStudent.userId],
    );

    const headersA = await signInHeaders(studentA.email);
    const headersB = await signInHeaders(studentB.email);
    const headersTeamOnly = await signInHeaders(teamOnly.email);
    await sql().query(
      'UPDATE identity."user" SET two_factor_enabled = true WHERE id = $1',
      [teamOnly.userId],
    );
    const headersTeamAndStudent = await signInHeaders(teamAndStudent.email);
    await sql().query(
      'UPDATE identity."user" SET two_factor_enabled = true WHERE id = $1',
      [teamAndStudent.userId],
    );
    const headersScopedWrong = await signInHeaders(scopedWrongInst.email);
    const headersExpired = await signInHeaders(expiredStudent.email);
    const headersRevoked = await signInHeaders(revokedStudent.email);
    const headersFuture = await signInHeaders(futureStudent.email);

    // 1. Visitor gets 401 + `cache-control: private, no-store` on every endpoint.
    const randomId = randomUUID();
    for (const res of [
      await listDraftsRoute(
        makeRequest("/api/estudiante/propuestas/borradores", "GET"),
      ),
      await saveDraftRoute(
        makeRequest("/api/estudiante/propuestas/borradores", "PUT", undefined, {
          destinationInstitutionId: dest1,
          period: "S1",
          title: "Visitante",
        }),
      ),
      await getDraftByIdRoute(
        makeRequest(`/api/estudiante/propuestas/borradores/${randomId}`, "GET"),
        { params: Promise.resolve({ draftId: randomId }) },
      ),
      await putDraftByIdRoute(
        makeRequest(
          `/api/estudiante/propuestas/borradores/${randomId}`,
          "PUT",
          undefined,
          { period: "S1", title: "Visitante", expectedRevision: 1 },
        ),
        { params: Promise.resolve({ draftId: randomId }) },
      ),
      await deleteDraftByIdRoute(
        makeRequest(
          `/api/estudiante/propuestas/borradores/${randomId}`,
          "DELETE",
        ),
        { params: Promise.resolve({ draftId: randomId }) },
      ),
      await listVersionsRoute(
        makeRequest("/api/estudiante/propuestas/versiones", "GET"),
      ),
      await createVersionRoute(
        makeRequest("/api/estudiante/propuestas/versiones", "POST", undefined, {
          draftId: randomId,
          idempotencyKey: "visitor-key",
        }),
      ),
      await getVersionByIdRoute(
        makeRequest(`/api/estudiante/propuestas/versiones/${randomId}`, "GET"),
        { params: Promise.resolve({ versionId: randomId }) },
      ),
      await postExportPdfRoute(
        makeRequest(
          `/api/estudiante/propuestas/versiones/${randomId}/exportar`,
          "POST",
        ),
        { params: Promise.resolve({ versionId: randomId }) },
      ),
      await getExportPdfRoute(
        makeRequest(
          `/api/estudiante/propuestas/versiones/${randomId}/exportar`,
          "GET",
        ),
        { params: Promise.resolve({ versionId: randomId }) },
      ),
    ]) {
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }

    // 2. Student A creates context and proposal draft (201 -> revision 1).
    const ctxRes = await putContextRoute(
      makeRequest("/api/estudiante/contexto", "PUT", headersA, {
        institutionId: originA,
        degreeId: degreeA,
        period: "S1",
        languages: ["Inglés"],
      }),
    );
    expect(ctxRes.status).toBe(201);

    // Rejects forbidden upload/spoofing fields and forbidden endorsement words with 400.
    for (const badBody of [
      {
        destinationInstitutionId: dest1,
        period: "S1",
        title: "Con archivo",
        files: ["expediente.pdf"],
      },
      {
        destinationInstitutionId: dest1,
        period: "S1",
        title: "Con spoofing",
        ownerUserId: studentB.userId,
      },
      {
        destinationInstitutionId: dest1,
        period: "S1",
        title: "Acuerdo ya aprobado",
      },
    ]) {
      const badRes = await saveDraftRoute(
        makeRequest(
          "/api/estudiante/propuestas/borradores",
          "PUT",
          headersA,
          badBody,
        ),
      );
      expect(badRes.status).toBe(400);
      expect(badRes.headers.get("cache-control")).toBe("private, no-store");
    }

    const createDraftRes = await saveDraftRoute(
      makeRequest("/api/estudiante/propuestas/borradores", "PUT", headersA, {
        destinationInstitutionId: dest1,
        academicYear: "2026-27",
        period: "S1",
        title: "Propuesta orientativa España — Noruega",
        blocks: [
          {
            id: "b1",
            status: "condicional",
            originItems: [
              {
                code: "MAT-101",
                title: "Cálculo Numérico",
                creditsValue: "6",
                creditsSystem: "ECTS",
                period: "S1",
                sourceUrl: "https://ph-orig-a.example.test/mat101",
                sourceDate: "2026-09-01",
              },
            ],
            destinationItems: [
              {
                code: "MATH-201",
                title: "Numerical Analysis",
                creditsValue: "6",
                creditsSystem: "ECTS",
                period: "S1",
                sourceUrl: "https://ph-dest1.example.test/math201",
                sourceDate: "2026-09-02",
              },
            ],
            citations: [
              {
                quote:
                  "Métodos iterativos para sistemas lineales y no lineales.",
                sourceUrl: "https://ph-dest1.example.test/math201",
              },
            ],
          },
        ],
        doubts: [
          {
            id: "d1",
            text: "¿Es compatible el horario de prácticas?",
            resolved: false,
          },
        ],
      }),
    );
    expect(createDraftRes.status).toBe(201);
    expect(createDraftRes.headers.get("cache-control")).toBe(
      "private, no-store",
    );
    const { draft: draftA } = (await createDraftRes.json()) as {
      draft: { id: string; revision: number; title: string };
    };
    expect(draftA.revision).toBe(1);

    // 3. Optimistic update (200 -> revision 2) and stale conflict (409 -> currentRevision: 2).
    const updateOkRes = await putDraftByIdRoute(
      makeRequest(
        `/api/estudiante/propuestas/borradores/${draftA.id}`,
        "PUT",
        headersA,
        {
          academicYear: "2026-27",
          period: "S1",
          title: "Propuesta orientativa v1 revisada",
          expectedRevision: 1,
          blocks: [],
          doubts: [
            {
              id: "d1",
              text: "¿Es compatible el horario de prácticas?",
              resolved: false,
            },
          ],
        },
      ),
      { params: Promise.resolve({ draftId: draftA.id }) },
    );
    expect(updateOkRes.status).toBe(200);
    const { draft: draftARev2 } = (await updateOkRes.json()) as {
      draft: { id: string; revision: number };
    };
    expect(draftARev2.revision).toBe(2);

    const conflictRes = await putDraftByIdRoute(
      makeRequest(
        `/api/estudiante/propuestas/borradores/${draftA.id}`,
        "PUT",
        headersA,
        {
          academicYear: "2026-27",
          period: "S1",
          title: "Intento obsoleto",
          expectedRevision: 1,
        },
      ),
      { params: Promise.resolve({ draftId: draftA.id }) },
    );
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.headers.get("cache-control")).toBe("private, no-store");
    expect(await conflictRes.json()).toEqual({
      error: "conflict",
      currentRevision: 2,
    });

    // 4. Save immutable version (201) + idempotent replay (200).
    const createV1Res = await createVersionRoute(
      makeRequest("/api/estudiante/propuestas/versiones", "POST", headersA, {
        draftId: draftA.id,
        idempotencyKey: `http-idem-${suffix}`,
        expectedRevision: 2,
      }),
    );
    expect(createV1Res.status).toBe(201);
    expect(createV1Res.headers.get("cache-control")).toBe("private, no-store");
    const { version: versionA, created: createdFirst } =
      (await createV1Res.json()) as {
        version: { id: string; versionNumber: number };
        created: boolean;
      };
    expect(createdFirst).toBe(true);
    expect(versionA.versionNumber).toBe(1);

    const replayV1Res = await createVersionRoute(
      makeRequest("/api/estudiante/propuestas/versiones", "POST", headersA, {
        draftId: draftA.id,
        idempotencyKey: `http-idem-${suffix}`,
        expectedRevision: 2,
      }),
    );
    expect(replayV1Res.status).toBe(200);
    const replayPayload = (await replayV1Res.json()) as {
      version: { id: string };
      created: boolean;
    };
    expect(replayPayload.created).toBe(false);
    expect(replayPayload.version.id).toBe(versionA.id);

    // 5a. GET is read-only (S-17): before any POST there is no export, so it
    // answers 404 and writes no blob, no row and no audit event.
    const storedFilesBefore = await countStoredFiles();
    const exportGetEarly = await getExportPdfRoute(
      makeRequest(
        `/api/estudiante/propuestas/versiones/${versionA.id}/exportar`,
        "GET",
        headersA,
      ),
      { params: Promise.resolve({ versionId: versionA.id }) },
    );
    expect(exportGetEarly.status).toBe(404);
    expect(exportGetEarly.headers.get("cache-control")).toBe(
      "private, no-store",
    );
    expect(await exportGetEarly.json()).toEqual({ error: "not_found" });
    expect(await countStoredFiles()).toBe(storedFilesBefore);
    expect(await exportEffectsFor(versionA.id)).toEqual({
      rows: 0,
      auditEvents: 0,
    });

    // 5. Export PDF via POST and GET -> exact security headers & valid PDF bytes.
    const exportPostRes = await postExportPdfRoute(
      makeRequest(
        `/api/estudiante/propuestas/versiones/${versionA.id}/exportar`,
        "POST",
        headersA,
      ),
      { params: Promise.resolve({ versionId: versionA.id }) },
    );
    expect(exportPostRes.status).toBe(200);
    expect(exportPostRes.headers.get("content-type")).toBe("application/pdf");
    expect(exportPostRes.headers.get("content-disposition")).toBe(
      'attachment; filename="propuesta-no-oficial-v1.pdf"',
    );
    expect(exportPostRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(exportPostRes.headers.get("cache-control")).toBe(
      "private, no-store",
    );
    const postBytes = new Uint8Array(await exportPostRes.arrayBuffer());
    const postLatin1 = Buffer.from(postBytes).toString("latin1");
    expect(postLatin1.startsWith("%PDF-1.4\n")).toBe(true);
    expect(postLatin1.endsWith("%%EOF\n")).toBe(true);
    const postText = readText(postBytes);
    expect(postText).toContain("NO OFICIAL");
    expect(containsForbiddenAcademicStatusTerm(postText)).toBe(false);

    const exportGetRes = await getExportPdfRoute(
      makeRequest(
        `/api/estudiante/propuestas/versiones/${versionA.id}/exportar`,
        "GET",
        headersA,
      ),
      { params: Promise.resolve({ versionId: versionA.id }) },
    );
    expect(exportGetRes.status).toBe(200);
    expect(new Uint8Array(await exportGetRes.arrayBuffer())).toEqual(postBytes);
    expect(await exportEffectsFor(versionA.id)).toEqual({
      rows: 1,
      auditEvents: 1,
    });

    // 6. Negative actors + ID tampering MUST receive 403 on all student A resources.
    const negativeActors: Array<[string, Headers]> = [
      ["other student B", headersB],
      ["team-only with MFA", headersTeamOnly],
      ["team+student with MFA", headersTeamAndStudent],
      ["institution-scoped wrong institution", headersScopedWrong],
      ["expired student", headersExpired],
      ["revoked student", headersRevoked],
      ["future student", headersFuture],
    ];

    for (const [label, negHeaders] of negativeActors) {
      const checks = [
        await listDraftsRoute(
          makeRequest(
            `/api/estudiante/propuestas/borradores?ownerUserId=${encodeURIComponent(studentA.userId)}`,
            "GET",
            negHeaders,
          ),
        ),
        await getDraftByIdRoute(
          makeRequest(
            `/api/estudiante/propuestas/borradores/${draftA.id}`,
            "GET",
            negHeaders,
          ),
          { params: Promise.resolve({ draftId: draftA.id }) },
        ),
        await putDraftByIdRoute(
          makeRequest(
            `/api/estudiante/propuestas/borradores/${draftA.id}`,
            "PUT",
            negHeaders,
            { period: "S1", title: "Tampered", expectedRevision: 2 },
          ),
          { params: Promise.resolve({ draftId: draftA.id }) },
        ),
        await deleteDraftByIdRoute(
          makeRequest(
            `/api/estudiante/propuestas/borradores/${draftA.id}?expectedRevision=2`,
            "DELETE",
            negHeaders,
          ),
          { params: Promise.resolve({ draftId: draftA.id }) },
        ),
        await listVersionsRoute(
          makeRequest(
            `/api/estudiante/propuestas/versiones?ownerUserId=${encodeURIComponent(studentA.userId)}`,
            "GET",
            negHeaders,
          ),
        ),
        await createVersionRoute(
          makeRequest(
            "/api/estudiante/propuestas/versiones",
            "POST",
            negHeaders,
            {
              draftId: draftA.id,
              idempotencyKey: `tamper-${label.replace(/\s+/g, "-")}-${suffix}`,
              expectedRevision: 2,
            },
          ),
        ),
        await getVersionByIdRoute(
          makeRequest(
            `/api/estudiante/propuestas/versiones/${versionA.id}`,
            "GET",
            negHeaders,
          ),
          { params: Promise.resolve({ versionId: versionA.id }) },
        ),
        await postExportPdfRoute(
          makeRequest(
            `/api/estudiante/propuestas/versiones/${versionA.id}/exportar`,
            "POST",
            negHeaders,
          ),
          { params: Promise.resolve({ versionId: versionA.id }) },
        ),
        await getExportPdfRoute(
          makeRequest(
            `/api/estudiante/propuestas/versiones/${versionA.id}/exportar`,
            "GET",
            negHeaders,
          ),
          { params: Promise.resolve({ versionId: versionA.id }) },
        ),
      ];
      for (const res of checks) {
        expect(res.status, label).toBe(403);
        expect(res.headers.get("cache-control"), label).toBe(
          "private, no-store",
        );
      }
    }

    // 6b. Unknown ids answer exactly like another user's ids (S-17): 403
    // `forbidden` with the same body, even for the owner's own session, so no
    // UUID of a draft, version or export can be probed.
    const ghostId = randomUUID();
    const ghostDraft = { params: Promise.resolve({ draftId: ghostId }) };
    const ghostVersion = { params: Promise.resolve({ versionId: ghostId }) };
    const probers: Array<[string, Headers]> = [
      ["student A", headersA],
      ["other student B", headersB],
      ["team+student with MFA", headersTeamAndStudent],
    ];
    for (const [label, probeHeaders] of probers) {
      const probes = [
        await getDraftByIdRoute(
          makeRequest(
            `/api/estudiante/propuestas/borradores/${ghostId}`,
            "GET",
            probeHeaders,
          ),
          ghostDraft,
        ),
        await putDraftByIdRoute(
          makeRequest(
            `/api/estudiante/propuestas/borradores/${ghostId}`,
            "PUT",
            probeHeaders,
            { period: "S1", title: "Ghost", expectedRevision: 1 },
          ),
          ghostDraft,
        ),
        await deleteDraftByIdRoute(
          makeRequest(
            `/api/estudiante/propuestas/borradores/${ghostId}`,
            "DELETE",
            probeHeaders,
          ),
          ghostDraft,
        ),
        await createVersionRoute(
          makeRequest(
            "/api/estudiante/propuestas/versiones",
            "POST",
            probeHeaders,
            { draftId: ghostId, idempotencyKey: `ghost-${suffix}-${label}` },
          ),
        ),
        // An invalid body must not turn an unknown draft id into a 400.
        await createVersionRoute(
          makeRequest(
            "/api/estudiante/propuestas/versiones",
            "POST",
            probeHeaders,
            { draftId: ghostId },
          ),
        ),
        await getVersionByIdRoute(
          makeRequest(
            `/api/estudiante/propuestas/versiones/${ghostId}`,
            "GET",
            probeHeaders,
          ),
          ghostVersion,
        ),
        await postExportPdfRoute(
          makeRequest(
            `/api/estudiante/propuestas/versiones/${ghostId}/exportar`,
            "POST",
            probeHeaders,
          ),
          ghostVersion,
        ),
        await getExportPdfRoute(
          makeRequest(
            `/api/estudiante/propuestas/versiones/${ghostId}/exportar`,
            "GET",
            probeHeaders,
          ),
          ghostVersion,
        ),
      ];
      for (const res of probes) {
        expect(res.status, label).toBe(403);
        expect(res.headers.get("cache-control"), label).toBe(
          "private, no-store",
        );
        expect(await res.json(), label).toEqual({ error: "forbidden" });
      }
    }

    // 7. Student A deletes their draft; saved version and PDF export stay readable.
    const deleteRes = await deleteDraftByIdRoute(
      makeRequest(
        `/api/estudiante/propuestas/borradores/${draftA.id}?expectedRevision=2`,
        "DELETE",
        headersA,
      ),
      { params: Promise.resolve({ draftId: draftA.id }) },
    );
    expect(deleteRes.status).toBe(200);

    const versionStillThere = await getVersionByIdRoute(
      makeRequest(
        `/api/estudiante/propuestas/versiones/${versionA.id}`,
        "GET",
        headersA,
      ),
      { params: Promise.resolve({ versionId: versionA.id }) },
    );
    expect(versionStillThere.status).toBe(200);
  });
});
