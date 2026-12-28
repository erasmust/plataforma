import { createHash, randomUUID } from "node:crypto";
import {
  associatePlanCourse,
  createCourseDraft,
  type FieldFragmentRefs,
  publishCourseEdition,
  resolveCourse,
} from "@ea/catalog";
import { type EntryKind, saveEntry } from "@ea/institutions";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  recordCaptureReview,
  registerSource,
} from "@ea/sources";
import pg from "pg";

const REVIEWER = "synthetic-public-catalog-reviewer";
const registryUrl = "https://example.test/registro";
const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-public-catalog",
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

const internal = {
  contents: "Texto íntegro interno ficticio",
  outcomes: "Resultados íntegros internos ficticios",
  review: "Nota interna de revisión ficticia",
  draft: "Edición borrador ficticia",
  superseded: "Edición sustituida ficticia",
  invalid: "Edición con enlace inválido ficticia",
};

const publicFields = {
  creditsSystem: "ECTS",
  periodRaw: "Primer semestre",
  periodNormalized: "S1",
  languages: ["English"],
} as const;

const editions = [
  {
    ...publicFields,
    code: "CAT-PUB-01",
    title: "Álgebra ficticia",
    creditsValue: "1.1",
    capturedAt: new Date("2026-09-10T23:30:00Z"),
    sourceUrl: "https://example.test/originales/algebra",
  },
  {
    ...publicFields,
    code: "CAT-PUB-02",
    title: "Estadística ficticia",
    creditsValue: "4.35",
    capturedAt: new Date("2026-09-12T10:00:00Z"),
    sourceUrl: "https://example.test/originales/estadistica",
  },
] as const;

export async function save(kind: EntryKind, values: object) {
  const result = await saveEntry(
    kind,
    null,
    {
      ...values,
      sourceUrl: registryUrl,
      sourceQuote: "Cita institucional ficticia del catálogo.",
    },
    REVIEWER,
  );
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

/** `actor` is who reviews and publishes the fictitious guides. */
export async function seedPublicCatalog(actor = REVIEWER) {
  // Unique, so tests sharing a database never find each other's.
  const institutionName = `Institución ficticia del catálogo ${randomUUID()}`;
  const degreeName = "Titulación ficticia del catálogo";
  const institutionId = await save("institution", {
    code: randomUUID(),
    name: institutionName,
    country: "País ficticio",
    website: registryUrl,
  });
  const degreeId = await save("degree", {
    institutionId,
    name: degreeName,
    level: "Grado ficticio",
  });
  const studyPlanId = await save("studyPlan", {
    degreeId,
    code: "PLAN-PUB",
    validFrom: "2026-09-01",
  });
  const source = await registerSource({
    institutionId,
    url: `https://example.test/catalogos/${institutionId}`,
    kind: "html",
    connector: profile.profileId,
  });
  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  try {
    const first = editions[0];
    for (const [guide, publish] of [
      [
        {
          ...first,
          title: internal.superseded,
          capturedAt: new Date("2026-09-01"),
          creditsValue: "9.99",
        },
        true,
      ],
      [first, true],
      [
        {
          ...first,
          title: internal.draft,
          capturedAt: new Date("2026-09-15"),
          creditsValue: "8.88",
        },
        false,
      ],
      [editions[1], true],
      [
        {
          ...first,
          code: "CAT-PUB-03",
          title: internal.invalid,
          sourceUrl: "javascript:alert(123)",
          creditsValue: "7.77",
        },
        true,
      ],
    ] as const) {
      const course = await resolveCourse(
        {
          institutionId,
          code: guide.code,
          title: "Título del registro ficticio",
        },
        actor,
      );
      await associatePlanCourse({ studyPlanId, courseId: course.id }, actor);
      const captureId = randomUUID();
      await sql.query(
        `INSERT INTO sources.capture (id, source_id, source_url, status, content_type, file_key, captured_at)
         VALUES ($1, $2, $3, 'downloaded', 'text/html', $4, $5)`,
        [
          captureId,
          source.id,
          guide.sourceUrl,
          // A valid content key: the retention purge parses it.
          `captures/${createHash("sha256").update(randomUUID()).digest("hex")}`,
          guide.capturedAt,
        ],
      );
      const { extraction, fragments } = await extractCapture({
        captureId,
        profile,
        files: {
          get: async () =>
            Buffer.from(
              `<h1>${guide.title}</h1><p>Code: ${guide.code}</p>
            <p>Credits: ${guide.creditsValue} ECTS</p><p>Period: ${guide.periodRaw}</p>
            <p>Language: English</p><p id="contents">${internal.contents}</p>
            <p id="outcomes">${internal.outcomes}</p>`,
            ),
          put: async () => {
            throw new Error("Unexpected file write");
          },
          exists: async () => true,
        },
      });
      const fieldFragmentRefs: FieldFragmentRefs = {};
      for (const { id, field } of fragments) {
        if (field === "section") continue;
        const refs = fieldFragmentRefs[field] ?? [];
        refs.push(id);
        fieldFragmentRefs[field] = refs;
      }
      const draft = await createCourseDraft(
        {
          courseId: course.id,
          academicYear: "2026-27",
          extractionId: extraction.id,
          fieldFragmentRefs,
          periodNormalized: guide.periodNormalized,
        },
        actor,
      );
      if (publish) {
        await recordCaptureReview({
          captureId,
          decision: "published",
          decidedBy: actor,
          notes: internal.review,
        });
        await publishCourseEdition(draft.id, actor);
      }
    }
  } finally {
    await sql.end();
  }
  return {
    institutionName,
    institutionId,
    degreeName,
    degreeId,
    studyPlanId,
    editions,
    privateStrings: [
      ...Object.values(internal),
      actor,
      "contents",
      "learningOutcomes",
      "publishedBy",
      "fieldFragmentRefs",
      "8.88",
      "8,88",
      "9.99",
      "9,99",
      "javascript:alert(123)",
    ],
  };
}
