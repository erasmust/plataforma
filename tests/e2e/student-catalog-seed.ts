import { randomUUID } from "node:crypto";
import {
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
import { expect, type Page } from "@playwright/test";
import type pg from "pg";

export const REGISTRY_URL = "https://example.test/student-profile";
export const ACTOR_TEAM = "synthetic-e2e-context-team";

const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-e2e-context",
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

/** Curated institutional record with a fictitious source. */
export async function saveRecord(
  kind: EntryKind,
  values: object,
): Promise<string> {
  const res = await saveEntry(
    kind,
    null,
    {
      ...values,
      sourceUrl: REGISTRY_URL,
      sourceQuote: "Cita institucional ficticia para pruebas.",
    },
    ACTOR_TEAM,
  );
  if (!res.ok) throw new Error(`Save failed: ${res.error}`);
  return res.id;
}

/** Course with one published edition, read from a fictitious guide. */
export async function seedPublishedCourse(
  sql: pg.Pool,
  input: {
    institutionId: string;
    code: string;
    title: string;
    credits?: string;
    period?: "S1" | "S2";
    language?: string;
    contents?: string;
  },
) {
  const source = await registerSource({
    institutionId: input.institutionId,
    url: `https://example.test/guia/${randomUUID()}`,
    kind: "html",
    connector: profile.profileId,
  });
  const course = await resolveCourse(
    {
      institutionId: input.institutionId,
      code: input.code,
      title: input.title,
    },
    ACTOR_TEAM,
  );
  const captureId = randomUUID();
  await sql.query(
    `INSERT INTO sources.capture (id, source_id, source_url, status, content_type, file_key, captured_at)
     VALUES ($1, $2, $3, 'downloaded', 'text/html', $4, now())`,
    [captureId, source.id, source.url, `captures/${randomUUID()}`],
  );
  const bytes = Buffer.from(
    `<h1>${input.title}</h1><p>Code: ${input.code}</p><p>Credits: ${input.credits ?? "6 ECTS"}</p>
     <p>Period: ${input.period ?? "S1"}</p><p>Language: ${input.language ?? "Español"}</p>
     <p id="contents">${input.contents ?? "Contenidos sintéticos."}</p><p id="outcomes">Resultados sintéticos.</p>`,
  );
  const extracted = await extractCapture({
    captureId,
    profile,
    files: {
      get: async () => bytes,
      put: async () => {
        throw new Error("Unexpected file write");
      },
      exists: async () => true,
    },
  });
  await recordCaptureReview({
    captureId,
    decision: "published",
    decidedBy: ACTOR_TEAM,
  });
  const refs: FieldFragmentRefs = {};
  for (const fragment of extracted.fragments) {
    if (fragment.field === "section") continue;
    const list = refs[fragment.field] ?? [];
    list.push(fragment.id);
    refs[fragment.field] = list;
  }
  const draft = await createCourseDraft(
    {
      courseId: course.id,
      academicYear: "2026-27",
      extractionId: extracted.extraction.id,
      fieldFragmentRefs: refs,
      periodNormalized: input.period ?? "S1",
    },
    ACTOR_TEAM,
  );
  await publishCourseEdition(draft.id, ACTOR_TEAM);
  return course;
}

/** University with one degree, enough for a profile without courses. */
export async function seedStudies(name: string) {
  const institutionId = await saveRecord("institution", {
    code: `ST-${randomUUID().slice(0, 8)}`,
    name,
    country: "ES",
    website: REGISTRY_URL,
  });
  const degreeId = await saveRecord("degree", {
    institutionId,
    centreId: null,
    name: `Grado de ${name}`,
    level: "grado",
  });
  return { institutionId, degreeId };
}

/** Saves the profile of the signed-in student without going through the UI. */
export async function saveProfile(
  page: Page,
  studies: { institutionId: string; degreeId: string },
) {
  const response = await page.request.put("/api/estudiante/contexto", {
    data: {
      ...studies,
      studyPlanId: null,
      planCohortId: null,
      academicYear: null,
      period: "S1",
      languages: [],
      originCourseIds: [],
    },
  });
  expect(response.status()).toBe(201);
}
