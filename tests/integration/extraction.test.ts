import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listAuditEvents } from "@ea/audit";
import { closeDb, getDb } from "@ea/db";
import { fileKeyOf, localFileStore } from "@ea/files";
import {
  bergenExtractionProfile,
  CaptureNotExtractableError,
  type ConnectorExtractionProfile,
  extractCapture,
  extractCaptureWithConnector,
  getLatestCaptureReview,
  getLatestExtractionForCapture,
  listFragmentsForExtraction,
  registerSource,
  sha256Hex,
  URJC_CONNECTOR_ID,
  urjcExtractionProfile,
} from "@ea/sources";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSyntheticPdf } from "../../packages/core/sources/src/extraction/test-pdf.ts";
import { closeSql, sql } from "./helpers.ts";

let filesDir = "";

beforeAll(async () => {
  filesDir = await mkdtemp(join(tmpdir(), "ea-extract-it-"));
});

afterAll(async () => {
  await rm(filesDir, { recursive: true, force: true });
  await closeDb();
  await closeSql();
});

const htmlProfile: ConnectorExtractionProfile = {
  profileId: "it-fictitious-html",
  version: "1.0.0",
  format: "html",
  pii: {
    sectionSelectors: [".faculty-box"],
    sectionHeadingPatterns: [/^Teaching staff$/i],
    inlineLabelPatterns: [/^Coordinator$/i],
  },
  fields: {
    code: [{ labelPattern: /^Code$/i }],
    title: [{ selector: "h1" }],
    credits: [{ labelPattern: /^Credits$/i, defaultCreditSystem: "ECTS" }],
    period: [{ labelPattern: /^Period$/i }],
    languages: [{ labelPattern: /^Language$/i }],
    contents: [
      { selector: "#guide-contents" },
      { sectionHeadingPattern: /^Contents$/i },
    ],
    learningOutcomes: [{ sectionHeadingPattern: /^Learning outcomes$/i }],
  },
};

async function insertDownloadedCapture(params: {
  sourceId: string;
  sourceUrl: string;
  bytes: Uint8Array;
  contentType: string;
  store: ReturnType<typeof localFileStore>;
}): Promise<string> {
  const fileKey = await params.store.put(params.bytes, { space: "captures" });
  const digest = sha256Hex(params.bytes);
  expect(fileKey).toBe(fileKeyOf(params.bytes, "captures"));
  const { rows } = await sql().query<{ id: string }>(
    `INSERT INTO sources.capture
       (source_id, source_url, status, http_status, content_type, file_sha256, file_size_bytes, file_key, normalized_text_sha256, normalizer_version)
     VALUES ($1, $2, 'downloaded', 200, $3, $4, $5, $6, $4, 'raw-bytes@1')
     RETURNING id`,
    [
      params.sourceId,
      params.sourceUrl,
      params.contentType,
      digest,
      params.bytes.byteLength,
      fileKey,
    ],
  );
  return rows[0]?.id as string;
}

describe("capture extraction, PII stripping and quality review (I1-06)", () => {
  it("persists more than one PostgreSQL bind's worth of citations atomically", async () => {
    const count = 11_000;
    const store = localFileStore(filesDir);
    const src = await registerSource({
      institutionId: randomUUID(),
      url: `https://synthetic-${randomUUID()}.example.test/guide`,
      kind: "html",
      connector: bergenExtractionProfile.profileId,
    });
    const captureId = await insertDownloadedCapture({
      sourceId: src.id,
      sourceUrl: src.url,
      bytes: new TextEncoder().encode(
        `<html><body><h1>Test</h1><dl><dt>Course code</dt><dd>EX1</dd>${"<dt>Teaching semesters</dt><dd>Autumn</dd>".repeat(count)}</dl></body></html>`,
      ),
      contentType: "text/html; charset=utf-8",
      store,
    });
    const input = { captureId, profile: bergenExtractionProfile, files: store };
    const rollback = new Error("rollback after the final batch");
    let completed = false;
    try {
      await getDb().transaction(async (tx) => {
        const result = await extractCapture(input, tx);
        const citations = result.fragments.filter((f) => f.field === "period");
        expect(citations).toHaveLength(count);
        expect(new Set(citations.map((f) => f.orderIndex)).size).toBe(count);
        expect(
          (await listFragmentsForExtraction(result.extraction.id, tx)).length,
        ).toBe(result.output.fragments.length);
        completed = true;
        throw rollback;
      });
    } catch (error) {
      if (error !== rollback) {
        // Avoid printing an entire bind statement if the driver rejects it.
        if (error instanceof Error && error.cause instanceof Error)
          throw new Error(error.cause.message.slice(0, 128));
        throw error;
      }
    }
    expect(completed).toBe(true);
    expect(await getLatestExtractionForCapture(captureId)).toBeNull();
    expect(await getLatestCaptureReview(captureId)).toBeNull();
    const persisted = await extractCapture(input);
    const readback = await listFragmentsForExtraction(persisted.extraction.id);
    expect(readback.map((f) => f.orderIndex)).toEqual(
      persisted.output.fragments.map((f) => f.orderIndex),
    );
    expect(
      readback.filter((f) => f.field === "period" && f.text === "Autumn"),
    ).toHaveLength(count);
  }, 30_000);

  it("re-extracts a retained URJC PDF into a new revision and records only a review request", async () => {
    const store = localFileStore(filesDir);
    const src = await registerSource({
      institutionId: randomUUID(),
      url: `https://ficticia-${randomUUID()}.example.test/guides/pdf`,
      kind: "pdf",
      connector: URJC_CONNECTOR_ID,
    });
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "GUÍA DOCENTE",
          "TFG FICTICIO",
          "GRADO FICTICIO",
          "I.-Identificación de la asignatura",
          "Código: 99000001",
          "Créditos: 6 ECTS",
          "Idioma: Inglés si procede",
          "Tutorías:",
        ],
        ["NOMBRE DOCENTE FICTICIO", "IV.-Contenidos", "No procede."],
      ],
    });
    const captureId = await insertDownloadedCapture({
      sourceId: src.id,
      sourceUrl: src.url,
      bytes,
      contentType: "application/pdf",
      store,
    });
    const previousProfile = {
      ...urjcExtractionProfile,
      version: "1.1.0",
      pii: {
        ...urjcExtractionProfile.pii,
        continueInlineAcrossPages: false,
      },
      placeholderPatterns: [],
    };
    delete previousProfile.conditionalLanguagePattern;
    delete previousProfile.pdfRepeatedMargins;
    const previous = await extractCapture({
      captureId,
      profile: previousProfile,
      files: store,
    });
    const result = await extractCaptureWithConnector(captureId, {
      files: store,
    });

    expect(result.extraction.id).not.toBe(previous.extraction.id);
    expect(result.extraction.extractorVersion).toMatch(
      /urjc-guias-pdf@1\.13\.0$/,
    );
    expect(result.extraction.extractedFields).toMatchObject({
      languages: [],
      contents: null,
    });
    expect(result.extraction.qualityReport.reasons).toEqual(
      expect.arrayContaining([
        "doubtful:languages:conditional_language",
        "doubtful:contents:placeholder",
      ]),
    );
    expect(result.review).toMatchObject({
      decision: "in_review",
      decidedBy: null,
    });
    expect(JSON.stringify(result.fragments)).not.toContain(
      "NOMBRE DOCENTE FICTICIO",
    );
    expect(await listFragmentsForExtraction(previous.extraction.id)).toEqual(
      previous.fragments,
    );
    expect(await store.get(fileKeyOf(bytes, "captures"))).toEqual(bytes);

    const retry = await extractCaptureWithConnector(captureId, {
      files: store,
    });
    expect(retry).toMatchObject({
      reused: true,
      extraction: { id: result.extraction.id },
    });
  });

  it("stores separate tutoring citations at their clean offsets on re-extraction", async () => {
    const store = localFileStore(filesDir);
    const src = await registerSource({
      institutionId: randomUUID(),
      url: `https://ficticia-${randomUUID()}.example.test/tutoring.pdf`,
      kind: "pdf",
      connector: URJC_CONNECTOR_ID,
    });
    const heading = "IV.-Contenidos";
    const exercise = "Se documentarán las medidas.";
    const assignment = [
      exercise,
      "Tutoría",
      "Durante el período de prácticas, al alumno se le asignará un tutor docente y un",
      "apoyo para sus ejercicios.",
    ];
    const bytes = buildSyntheticPdf({
      pages: [
        [
          "Asignatura: Proyecto sintético",
          "Código: 990001",
          "Créditos: 6 ECTS",
          heading,
          ...assignment,
          "Dra. Fictiluna",
          exercise,
        ],
      ],
    });
    const captureId = await insertDownloadedCapture({
      sourceId: src.id,
      sourceUrl: src.url,
      bytes,
      contentType: "application/pdf",
      store,
    });
    const previous = await extractCapture({
      captureId,
      files: store,
      profile: {
        ...urjcExtractionProfile,
        version: "1.6.0",
        pii: {
          ...urjcExtractionProfile.pii,
          pdfAnonymousAssignment: undefined,
        },
      },
    });
    const current = await extractCaptureWithConnector(captureId, {
      files: store,
    });
    expect(current.extraction.id).not.toBe(previous.extraction.id);
    expect(current.review).toMatchObject({
      decision: "in_review",
      decidedBy: null,
    });
    expect(current.extraction.qualityReport.reasons).toContain(
      "ambiguous_name_boundary",
    );
    const body = assignment.join("\n");
    const clean = `${body}\n${exercise}`;
    const saved = await getLatestExtractionForCapture(captureId);
    expect(saved?.extractedFields.contents).toBe(clean);
    const fragments = await listFragmentsForExtraction(current.extraction.id);
    expect(fragments.filter((f) => f.field === "contents")).toMatchObject([
      {
        text: body,
        locator: {
          page: 1,
          section: heading,
          startOffset: 0,
          endOffset: body.length,
        },
      },
      {
        text: exercise,
        locator: {
          page: 1,
          section: heading,
          startOffset: body.length + 1,
          endOffset: clean.length,
        },
      },
    ]);
    expect(JSON.stringify([saved, fragments])).not.toContain("Fictiluna");
    expect(await listFragmentsForExtraction(previous.extraction.id)).toEqual(
      previous.fragments,
    );
    expect(
      await extractCaptureWithConnector(captureId, { files: store }),
    ).toMatchObject({
      reused: true,
      extraction: { id: current.extraction.id },
    });
  });

  it("persists extraction and PII-free fragments, records PII count and audits without PII", async () => {
    const store = localFileStore(filesDir);
    const src = await registerSource({
      institutionId: randomUUID(),
      url: `https://ficticia-${randomUUID()}.example.test/guides/cs201`,
      kind: "html",
      connector: "it-fictitious-html",
    });

    const html = `<!DOCTYPE html>
<html>
<head><meta name="author" content="Prof. Meta Ficticio"></head>
<body>
  <h1>Distributed Databases Fictitious</h1>
  <p>Code: CS-201</p>
  <p>Credits: 4,35 ECTS</p>
  <p>Period: Semester 1</p>
  <p>Language: English</p>
  <p>Coordinator:</p><p>Dr. Persona Ficticia</p>
  <div class="faculty-box">
    <p>Dr. Docente Ficticio - docente@ficticia.test - +34 91 555 22 33</p>
  </div>
  <section id="guide-contents">
    <h2>Teaching staff</h2><p>Dr. En Cabecera Ficticio</p>
    <h2>Contents</h2>
    <p>Transactions, MVCC and replication. Contact: ayuda [at] ficticia [dot] test.</p>
  </section>
  <h2>Learning outcomes</h2>
  <p>Analyze isolation levels and query plans.</p>
</body>
</html>`;

    const captureId = await insertDownloadedCapture({
      sourceId: src.id,
      sourceUrl: src.url,
      bytes: new TextEncoder().encode(html),
      contentType: "text/html; charset=utf-8",
      store,
    });

    const res = await extractCapture({
      captureId,
      profile: htmlProfile,
      files: store,
    });

    expect(res.review).toBeNull();
    expect(res.extraction.piiRemovedCount).toBe(5); // metadata + 2 sections + inline + email
    expect(res.extraction.extractedFields.credits).toEqual({
      value: "4.35",
      system: "ECTS",
      raw: "4,35 ECTS",
    });
    expect(res.extraction.qualityReport.needsReview).toBe(false);

    const latest = await getLatestExtractionForCapture(captureId);
    expect(latest?.id).toBe(res.extraction.id);

    const fragments = await listFragmentsForExtraction(res.extraction.id);
    expect(fragments.length).toBeGreaterThanOrEqual(5);
    expect(fragments.map((f) => f.orderIndex)).toEqual(
      fragments.map((_, i) => i),
    );

    // Verify directly in PostgreSQL that zero PII survived in sources.fragment.
    const { rows: dbFragments } = await sql().query<{ text: string }>(
      "SELECT text FROM sources.fragment WHERE extraction_id = $1",
      [res.extraction.id],
    );
    const allFragmentText = dbFragments.map((r) => r.text).join("\n");
    for (const forbidden of [
      "Meta Ficticio",
      "Persona Ficticia",
      "Docente Ficticio",
      "En Cabecera Ficticio",
      "@ficticia.test",
      "[at]",
      "555 22 33",
    ]) {
      expect(allFragmentText).not.toContain(forbidden);
      expect(JSON.stringify(res.extraction.extractedFields)).not.toContain(
        forbidden,
      );
    }

    // No automatic review row when all critical fields are clean.
    expect(await getLatestCaptureReview(captureId)).toBeNull();

    // Audit event records only identifiers and counts, never PII.
    const events = await listAuditEvents({ subjectId: captureId, limit: 10 });
    const extractEvent = events.find(
      (e) => e.action === "source.capture_extracted",
    );
    expect(extractEvent?.metadata).toMatchObject({
      sourceId: src.id,
      extractionId: res.extraction.id,
      profileId: "it-fictitious-html",
      piiRemovedCount: 5,
      needsReview: false,
    });
  });

  it("appends an in_review capture_review row when critical fields are missing or doubtful without mutating capture", async () => {
    const store = localFileStore(filesDir);
    const src = await registerSource({
      institutionId: randomUUID(),
      url: `https://ficticia-${randomUUID()}.example.test/guides/cs999`,
      kind: "html",
      connector: "it-fictitious-html",
    });

    const html = `<!DOCTYPE html><html><body>
      <h1>Incomplete Fictitious Seminar</h1>
      <p>Code: CS-999</p>
      <p>Credits: 1-4 ECTS</p>
      <h2>Contents</h2>
      <p>NA.</p>
    </body></html>`;

    const captureId = await insertDownloadedCapture({
      sourceId: src.id,
      sourceUrl: src.url,
      bytes: new TextEncoder().encode(html),
      contentType: "text/html; charset=utf-8",
      store,
    });

    const res = await extractCapture({
      captureId,
      profile: htmlProfile,
      files: store,
    });

    expect(res.extraction.qualityReport.needsReview).toBe(true);
    expect(res.review?.decision).toBe("in_review");
    expect(res.review?.notes).toContain("doubtful:credits:credit_range");
    expect(res.review?.notes).toContain("doubtful:contents:placeholder");

    // Capture itself remains untouched (`status = 'downloaded'`).
    const { rows } = await sql().query<{ status: string }>(
      "SELECT status FROM sources.capture WHERE id = $1",
      [captureId],
    );
    expect(rows[0]?.status).toBe("downloaded");
    expect((await getLatestCaptureReview(captureId))?.decision).toBe(
      "in_review",
    );
  });

  it("rejects non-downloaded captures and enforces DB constraints and ON DELETE RESTRICT", async () => {
    const store = localFileStore(filesDir);
    const src = await registerSource({
      institutionId: randomUUID(),
      url: `https://ficticia-${randomUUID()}.example.test/guides/reserved`,
      kind: "html",
      connector: "it-fictitious-html",
      tdmReservation: "reserved",
    });

    const { rows: capRows } = await sql().query<{ id: string }>(
      `INSERT INTO sources.capture (source_id, source_url, status)
       VALUES ($1, $2, 'reserved') RETURNING id`,
      [src.id, src.url],
    );
    const reservedCaptureId = capRows[0]?.id as string;

    await expect(
      extractCapture({
        captureId: reservedCaptureId,
        profile: htmlProfile,
        files: store,
      }),
    ).rejects.toThrow(CaptureNotExtractableError);

    // CHECK constraint rejects negative pii_removed_count.
    await expect(
      sql().query(
        `INSERT INTO sources.extraction
           (capture_id, extractor_version, profile_id, extracted_fields, quality_report, pii_removed_count, pii_breakdown)
         VALUES ($1, 'rules@1', 'p', '{}'::jsonb, '{}'::jsonb, -1, '{}'::jsonb)`,
        [reservedCaptureId],
      ),
    ).rejects.toThrow();

    // Valid extraction + fragment -> CHECK rejects blank fragment and RESTRICT blocks parent deletion.
    const { rows: extRows } = await sql().query<{ id: string }>(
      `INSERT INTO sources.extraction
         (capture_id, extractor_version, profile_id, extracted_fields, quality_report, pii_removed_count, pii_breakdown)
       VALUES ($1, 'rules@1', 'p', '{}'::jsonb, '{}'::jsonb, 0, '{}'::jsonb)
       RETURNING id`,
      [reservedCaptureId],
    );
    const extractionId = extRows[0]?.id as string;

    await expect(
      sql().query(
        `INSERT INTO sources.fragment (extraction_id, capture_id, field, order_index, text, locator)
         VALUES ($1, $2, 'title', 0, '   ', '{}'::jsonb)`,
        [extractionId, reservedCaptureId],
      ),
    ).rejects.toThrow();

    await sql().query(
      `INSERT INTO sources.fragment (extraction_id, capture_id, field, order_index, text, locator)
       VALUES ($1, $2, 'title', 0, 'Valid fragment text', '{}'::jsonb)`,
      [extractionId, reservedCaptureId],
    );

    await expect(
      sql().query(
        `INSERT INTO sources.fragment (extraction_id, capture_id, field, order_index, text, locator)
         VALUES ($1, $2, 'title', 0, 'Duplicate order index', '{}'::jsonb)`,
        [extractionId, reservedCaptureId],
      ),
    ).rejects.toMatchObject({ code: "23505" });

    await expect(
      sql().query("DELETE FROM sources.extraction WHERE id = $1", [
        extractionId,
      ]),
    ).rejects.toThrow();
    await expect(
      sql().query("DELETE FROM sources.capture WHERE id = $1", [
        reservedCaptureId,
      ]),
    ).rejects.toThrow();
  });
});
