import { randomUUID } from "node:crypto";
import { associatePlanCourse, resolveCourse } from "@ea/catalog";
import { type FileStore, fileKeyOf } from "@ea/files";
import { type EntryKind, saveEntry } from "@ea/institutions";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  registerSource,
} from "@ea/sources";
import pg from "pg";

export const reviewFixtureActor = "synthetic-review-backoffice";
export const removedEmail = "profesor-ficticio@example.test";

const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-backoffice",
  version: "1",
  format: "html",
  fields: {
    code: [{ labelPattern: /^Code$/ }],
    title: [{ selector: "h1" }],
    credits: [{ labelPattern: /^Credits$/ }],
    period: [{ labelPattern: /^Period$/ }],
    contents: [{ selector: "#contents" }],
  },
  criticalFields: ["code", "title", "credits", "languages"],
};

async function save(
  kind: EntryKind,
  values: object,
  previousId: string | null = null,
) {
  const result = await saveEntry(
    kind,
    previousId,
    {
      sourceUrl: "https://example.test/registro",
      sourceQuote: "Cita institucional ficticia del back-office.",
      ...values,
    },
    reviewFixtureActor,
    // Only study plans are edited here, and their versions need no marker.
    { expectedRevision: undefined },
  );
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

export async function seedReviewPlanVariants(institutionId: string) {
  const degreeName = "Titulación ficticia con varios centros";
  const code = "PLAN-CENTROS";
  const validFrom = "2026-09-01";

  async function plan(centreName: string, slug: string) {
    const centreId = await save("centre", { institutionId, name: centreName });
    const degreeId = await save("degree", {
      institutionId,
      centreId,
      name: degreeName,
      level: "Grado ficticio",
    });
    const validUntil = "2027-08-31";
    const sourceUrl = `https://example.test/registro/plan-centros/${slug}`;
    const sourceQuote = `${centreName} · Plan ficticio hasta el ${validUntil}.`;
    const id = await save("studyPlan", {
      degreeId,
      code,
      validFrom,
      validUntil,
      sourceUrl,
      sourceQuote,
    });
    return { id, degreeId, centreName, validUntil, sourceUrl, sourceQuote };
  }

  const north = await plan("Centro ficticio Norte", "norte");
  const south = await plan("Centro ficticio Sur", "sur");
  const validUntil = "2028-08-31";
  const sourceUrl = `${north.sourceUrl}/revision`;
  const sourceQuote = `${north.centreName} · Revisión ficticia hasta el ${validUntil}.`;
  const revisionId = await save(
    "studyPlan",
    {
      degreeId: north.degreeId,
      code,
      validFrom,
      validUntil,
      sourceUrl,
      sourceQuote,
    },
    north.id,
  );
  const northRevision = {
    ...north,
    id: revisionId,
    validUntil,
    sourceUrl,
    sourceQuote,
  };

  return { degreeName, code, validFrom, north, south, northRevision };
}

export async function seedReviewBackoffice(files: FileStore) {
  const institutionName = "Institución ficticia de revisión";
  const degreeName = "Titulación ficticia de revisión";
  const institutionId = await save("institution", {
    name: institutionName,
    code: randomUUID(),
    country: "País ficticio",
    website: "https://example.test/registro",
  });
  const degreeId = await save("degree", {
    institutionId,
    name: degreeName,
    level: "Grado ficticio",
  });
  const planId = await save("studyPlan", {
    degreeId,
    code: "PLAN-REV",
    validFrom: "2026-09-01",
  });
  const sharedPlanId = await save("studyPlan", {
    degreeId,
    code: "PLAN-COMPARTIDO",
    validFrom: "2026-09-01",
  });
  const otherPlanId = await save("studyPlan", {
    degreeId,
    code: "PLAN-OTRO",
    validFrom: "2026-09-01",
  });
  const source = await registerSource({
    institutionId,
    url: `https://example.test/backoffice/${institutionId}`,
    connector: profile.profileId,
    kind: "html",
    legalNoticeUrl: "https://example.test/condiciones",
    legalNoticeSummary: "Resumen de condiciones ficticio.",
    tdmReservation: "none",
  });
  await registerSource({
    institutionId,
    url: `${source.url}/pausada`,
    connector: profile.profileId,
    kind: "pdf",
    status: "paused",
  });
  const course = await resolveCourse(
    {
      institutionId,
      code: "REV-01",
      title: "Captura ficticia para rechazar",
    },
    reviewFixtureActor,
  );
  await associatePlanCourse(
    { studyPlanId: planId, courseId: course.id, yearOfStudy: 1 },
    reviewFixtureActor,
  );

  const admin = new pg.Pool({
    connectionString: process.env.DATABASE_ADMIN_URL,
  });
  async function seedCapture(
    code: string,
    title: string,
    state: "stored" | "purged" | "absent",
  ) {
    const id = randomUUID();
    const url = `${source.url}/${code}`;
    const content = "Temario ficticio de la guía.";
    const bytes = Buffer.from(
      `<h1 id="${removedEmail}">${title}</h1><p>Code: ${code}</p><p>Credits: 4,35 ECTS</p><p>Period: Primer semestre</p><p id="contents">${content} ${removedEmail}</p><p>${id}</p>`,
    );
    const fileKey =
      state === "absent"
        ? fileKeyOf(bytes, "captures")
        : await files.put(bytes, { space: "captures" });
    await admin.query(
      `insert into sources.capture (id, source_id, source_url, status, content_type, file_key)
      values ($1, $2, $3, 'downloaded', 'text/html', $4)`,
      [id, source.id, url, fileKey],
    );
    const extracted =
      state === "stored"
        ? await extractCapture({ captureId: id, profile, files })
        : null;
    if (state === "purged") {
      // The mark also forbids serving bytes that were subsequently restored.
      await admin.query(
        "insert into sources.capture_purge (capture_id, reason) values ($1, 'retention_expired')",
        [id],
      );
    }
    return { id, url, title, code, bytes, fileKey, content, extracted };
  }
  try {
    const rejected = await seedCapture(
      "REV-01",
      "Captura ficticia para rechazar",
      "stored",
    );
    const published = await seedCapture(
      "REV-02",
      "Captura ficticia para publicar",
      "stored",
    );
    const purged = await seedCapture(
      "REV-03",
      "Captura ficticia purgada",
      "purged",
    );
    const absent = await seedCapture(
      "REV-04",
      "Captura ficticia ausente",
      "absent",
    );
    await admin.query(
      `update sources.source set robots_status = 'allowed', robots_checked_at = clock_timestamp() where id = $1`,
      [source.id],
    );
    await admin.query(
      `insert into sources.fetch_attempt (source_id, target_url, host, outcome, duration_ms, attempted_at)
       values ($1, $2, 'example.test', 'failed', 1, now() - interval '1 minute'),
              ($1, $2, 'example.test', 'downloaded', 1, now())`,
      [source.id, source.url],
    );
    return {
      institutionId,
      institutionName,
      degreeId,
      degreeName,
      planId,
      sharedPlanId,
      otherPlanId,
      source,
      rejected,
      published,
      purged,
      absent,
    };
  } finally {
    await admin.end();
  }
}
