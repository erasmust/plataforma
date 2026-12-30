import { randomUUID } from "node:crypto";
import { createAiPort, FakeAiAdapter } from "@ea/ai-port";
import {
  associatePlanCourse,
  createCourseDraft,
  type FieldFragmentRefs,
  type Period,
  publishCourseEdition,
  resolveCourse,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { runDestinationAnalysis } from "@ea/engine";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  recordCaptureReview,
  registerSource,
} from "@ea/sources";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { ACTOR_TEAM, saveRecord } from "./student-catalog-seed.ts";

// Fictitious guides for «¿Cabe de verdad?» (M6-38): what resembles the course
// most is taught in the other semester, or in a language nobody declared.

const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-e2e-fit",
  version: "1",
  format: "html",
  includeSectionFragments: true,
  fields: {
    code: [{ labelPattern: /^Code$/ }],
    title: [{ selector: "h1" }],
    credits: [{ labelPattern: /^Credits$/ }],
    period: [{ labelPattern: /^Semester$/ }],
    languages: [{ labelPattern: /^Language$/ }],
    contents: [{ selector: "#contents" }],
    learningOutcomes: [{ selector: "#outcomes" }],
  },
};

type Guide = {
  title: string;
  /** Null when the guide does not say it. */
  period: [text: string, normalized: Period] | null;
  language: string | null;
  contents: string;
  outcomes: string;
  /** A section with its own heading, as «Required previous knowledge». */
  section?: [heading: string, text: string];
};

const ORIGIN = {
  databases: {
    title: "Bases de Datos",
    period: ["Primer semestre", "S1"],
    language: "Español",
    contents:
      "Bases de datos relacionales, SQL, normalización, modelado y transacciones.",
    outcomes: "Diseñar bases de datos.",
  },
  networks: {
    title: "Redes de Computadores",
    period: ["Primer semestre", "S1"],
    language: "Español",
    contents:
      "Redes de computadores, TCP/IP, encaminamiento y capa de transporte.",
    outcomes: "Analizar protocolos de red.",
  },
} satisfies Record<string, Guide>;

const DESTINATION = {
  spring: {
    title: "Databases",
    period: ["Spring", "S2"],
    language: "English",
    contents:
      "Relational databases, SQL, normalisation, modelling and transactions.",
    outcomes: "Design databases.",
  },
  autumn: {
    title: "Databases in Practice",
    period: ["Autumn", "S1"],
    language: "English",
    contents: "Databases for web projects. Reports and administration.",
    outcomes: "Run a small project.",
    section: ["Recommended previous knowledge", "Basic programming in Python."],
  },
  networks: {
    title: "Computer Networks",
    period: ["Spring", "S2"],
    language: "Norwegian",
    contents: "Computer networks, TCP/IP, routing and the transport layer.",
    outcomes: "Analyse network protocols.",
    section: ["Required previous knowledge", "Operating systems."],
  },
  history: {
    title: "Medieval History",
    period: ["Autumn", "S1"],
    language: "English",
    contents: "Feudal society, church and crown.",
    outcomes: "Read medieval sources.",
  },
  silent: {
    title: "Academic Writing",
    period: null,
    language: null,
    contents: "Paragraphs, argument and references.",
    outcomes: "Write an essay.",
  },
} satisfies Record<string, Guide>;

async function publish(
  sql: pg.Pool,
  institutionId: string,
  code: string,
  guide: Guide,
  studyPlanId?: string,
) {
  const source = await registerSource({
    institutionId,
    url: `https://example.test/cabe/${randomUUID()}`,
    kind: "html",
    connector: profile.profileId,
  });
  const course = await resolveCourse(
    { institutionId, code, title: guide.title },
    ACTOR_TEAM,
  );
  if (studyPlanId)
    await associatePlanCourse({ studyPlanId, courseId: course.id }, ACTOR_TEAM);
  const captureId = randomUUID();
  await sql.query(
    `INSERT INTO sources.capture (id, source_id, source_url, status, content_type, file_key, captured_at)
     VALUES ($1, $2, $3, 'downloaded', 'text/html', $4, now())`,
    [captureId, source.id, source.url, `captures/${randomUUID()}`],
  );
  const html = [
    `<h1>${guide.title}</h1><p>Code: ${code}</p><p>Credits: 6 ECTS</p>`,
    guide.period ? `<p>Semester: ${guide.period[0]}</p>` : "",
    guide.language ? `<p>Language: ${guide.language}</p>` : "",
    `<p id="contents">${guide.contents}</p>`,
    `<p id="outcomes">${guide.outcomes}</p>`,
    guide.section
      ? `<h2>${guide.section[0]}</h2><p>${guide.section[1]}</p>`
      : "",
  ].join("\n");
  const { extraction, fragments } = await extractCapture({
    captureId,
    profile,
    files: {
      get: async () => Buffer.from(html),
      put: async () => {
        throw new Error("Unexpected file write");
      },
      exists: async () => true,
    },
  });
  const refs: FieldFragmentRefs = {};
  for (const fragment of fragments) {
    if (fragment.field === "section") continue;
    refs[fragment.field] = [...(refs[fragment.field] ?? []), fragment.id];
  }
  const draft = await createCourseDraft(
    {
      courseId: course.id,
      academicYear: "2026-27",
      extractionId: extraction.id,
      fieldFragmentRefs: refs,
      periodNormalized: guide.period?.[1] ?? "desconocido",
    },
    ACTOR_TEAM,
  );
  await recordCaptureReview({
    captureId,
    decision: "published",
    decidedBy: ACTOR_TEAM,
  });
  const { edition } = await publishCourseEdition(draft.id, ACTOR_TEAM);
  const contents = fragments.find((f) => f.field === "contents");
  if (!contents) throw new Error("contents");
  return {
    courseId: course.id,
    editionId: edition.id,
    contentsFragmentId: contents.id,
    contents: guide.contents,
    title: guide.title,
  };
}

/** Two universities without any rule of the student's own one. */
export async function seedFitScenario() {
  const tag = `t${randomUUID().slice(0, 8)}`;
  const destinationName = `Universidad del Fiordo ${tag}`;
  const originId = await saveRecord("institution", {
    code: `CABE-O-${tag}`,
    name: `Universidad de Origen ${tag}`,
    country: "ES",
    website: "https://example.test/cabe",
  });
  const destinationId = await saveRecord("institution", {
    code: `CABE-D-${tag}`,
    name: destinationName,
    country: "NO",
    website: "https://example.test/cabe",
  });
  const degreeId = await saveRecord("degree", {
    institutionId: originId,
    name: `Grado ${tag}`,
    level: "Grado",
  });
  const studyPlanId = await saveRecord("studyPlan", {
    degreeId,
    code: `PLAN-${tag}`,
    validFrom: "2026-09-01",
  });
  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  try {
    const own = (key: keyof typeof ORIGIN) =>
      publish(sql, originId, `${key}-${tag}`, ORIGIN[key], studyPlanId);
    const theirs = (key: keyof typeof DESTINATION) =>
      publish(sql, destinationId, `${key}-${tag}`, DESTINATION[key]);
    return {
      destinationId,
      destinationName,
      profile: {
        institutionId: originId,
        degreeId,
        studyPlanId,
        academicYear: "2026-27",
      },
      origin: {
        databases: await own("databases"),
        networks: await own("networks"),
      },
      destination: {
        spring: await theirs("spring"),
        autumn: await theirs("autumn"),
        networks: await theirs("networks"),
        history: await theirs("history"),
        silent: await theirs("silent"),
      },
    };
  } finally {
    await sql.end();
  }
}

type Scenario = Awaited<ReturnType<typeof seedFitScenario>>;

/** The profile and a finished analysis, with or without automatic reading. */
export async function analyseFit(
  page: Page,
  scenario: Scenario,
  {
    reading,
    period = "S1",
    languages = ["Español", "Inglés"],
  }: { reading: boolean; period?: string; languages?: string[] },
): Promise<string> {
  const { origin, destination } = scenario;
  const saved = await page.request.put("/api/estudiante/contexto", {
    data: {
      ...scenario.profile,
      period,
      languages,
      originCourseIds: [origin.databases.courseId, origin.networks.courseId],
    },
  });
  expect(saved.ok()).toBe(true);
  const requested = await page.request.post("/api/estudiante/analisis", {
    data: { destinationInstitutionId: scenario.destinationId },
  });
  expect(requested.status()).toBe(201);
  const { analysis } = await requested.json();
  const block = (
    from: Scenario["origin"]["databases"],
    to: Scenario["origin"]["databases"],
  ) => ({
    originCourseEditionIds: [from.editionId],
    destinationCourseEditionIds: [to.editionId],
    proposedStatus: "recomendada",
    claims: [
      {
        fragmentId: to.contentsFragmentId,
        quotedText: to.contents,
        rationale: "Los dos temarios tratan lo mismo.",
      },
    ],
    doubts: [],
  });
  try {
    await runDestinationAnalysis(analysis.id, {
      aiPort: createAiPort({
        adapter: new FakeAiAdapter({
          provider: "fake-e2e-fit",
          onGenerateStructured: () => ({
            blocks: [
              block(origin.databases, destination.spring),
              block(origin.networks, destination.networks),
            ],
            doubts: [],
          }),
        }),
        config: {
          aiEnabled: reading,
          monthlyBudgetMicroEur: reading ? 1_000_000 : 0,
          budgetWarningRatio: 0.8,
        },
      }),
    });
  } finally {
    await closeDb();
  }
  return `/estudiante/analisis/${analysis.id}`;
}
