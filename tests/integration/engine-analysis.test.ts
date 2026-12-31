import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { promisify } from "node:util";
import { createAiPort, FakeAiAdapter } from "@ea/ai-port";
import * as catalog from "@ea/catalog";
import {
  associatePlanCourse,
  createCourseDraft,
  type FieldFragmentRefs,
  listEditionSnapshotsByIds,
  listOriginCatalogCoursesForStudyPlans,
  type Period,
  publishCourseEdition,
  resolveCourse,
} from "@ea/catalog";
import { closeDb, getDb } from "@ea/db";
import {
  ANALYSIS_DISCLAIMER,
  AnalysisContextMissingError,
  engineAnalyzeDestinationJob,
  getDestinationAnalysis,
  listDestinationAnalyses,
  reconcileAbandonedAnalyses,
  requestDestinationAnalysis,
  requeueStrandedAnalyses,
  runDestinationAnalysis,
} from "@ea/engine";
import { type ActiveMembership, type Actor, getAuth } from "@ea/identity";
import * as institutions from "@ea/institutions";
import { type EntryKind, saveEntry, saveRule } from "@ea/institutions";
import * as jobs from "@ea/jobs";
import { closeJobs, drain, getJobInfo } from "@ea/jobs";
import * as memory from "@ea/memory";
import * as mobility from "@ea/mobility";
import {
  getStudentContext,
  saveStudentContext,
  saveStudentOriginCourses,
} from "@ea/mobility";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  listFragmentsByIds,
  recordCaptureReview,
  recordSyntheticCapture,
  registerSource,
} from "@ea/sources";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { createHandlers } from "../../apps/worker/src/handlers.ts";
import { settleRetries } from "../../apps/worker/src/settle-retries.ts";
import { getBoss } from "../../packages/base/jobs/src/queue.ts";
import * as evaluation from "../../packages/core/engine/src/analysis-evaluation.ts";
import { addDestinationEditions } from "../fixtures/analysis-capacity.ts";
import {
  closeSql,
  persistAccount,
  sql,
  verificationTokenFor,
} from "./helpers.ts";

const teamActorId = "synthetic-engine-team";
const sourceMeta = {
  sourceUrl: "https://engine-test.example.test/fuente-publica",
  sourceQuote: "Fuente académica ficticia para pruebas de análisis I2-06a.",
};
const FORBIDDEN_ACADEMIC_WORDS =
  /\b(?:aprobad[oa]s?|convalidad[oa]s?|reconocid[oa]s?)\b/i;

const extractionProfile: ConnectorExtractionProfile = {
  profileId: "synthetic-engine-guide",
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

// Keep all 32 random bits without producing phone-like course codes in prompts.
function syntheticSuffix(hex: string) {
  return Array.from(hex, (digit) =>
    "abcdefghijklmnop".charAt(Number.parseInt(digit, 16)),
  ).join("");
}

// A random UUID can start with one of the fixed regression seeds.
function randomSyntheticSuffix(hex = randomUUID().slice(0, 8)) {
  return `r${syntheticSuffix(hex)}`;
}

function makeActor(
  userId: string,
  memberships: ActiveMembership[],
  mfaEnabled = false,
): Extract<Actor, { kind: "user" }> {
  return { kind: "user", userId, mfaEnabled, memberships };
}

function makeMembership(
  role: "student" | "team",
  overrides: Partial<ActiveMembership> = {},
): ActiveMembership {
  return {
    role,
    scopeType: "global",
    scopeId: null,
    validFrom: new Date("2025-01-01T00:00:00Z"),
    validUntil: null,
    revokedAt: null,
    ...overrides,
  };
}

async function requireSavedId(
  promise: Promise<{ ok: true; id: string } | { ok: false; error: string }>,
): Promise<string> {
  const res = await promise;
  if (!res.ok) throw new Error(`Save failed: ${res.error}`);
  return res.id;
}

async function seedCourseDraft(params: {
  institutionId: string;
  code: string;
  title: string;
  academicYear: string;
  credits: string;
  periodLabel: string;
  periodNormalized: Period;
  languageLabel: string;
  contents: string;
  outcomes: string;
}) {
  const course = await resolveCourse(
    {
      institutionId: params.institutionId,
      code: params.code,
      title: params.title,
    },
    teamActorId,
  );
  const srcRecord = await registerSource({
    institutionId: params.institutionId,
    url: `https://engine-test.example.test/guides/${course.id}/${randomUUID()}`,
    kind: "html",
    connector: extractionProfile.profileId,
  });

  const html = [
    `<h1>${params.title}</h1>`,
    `<p>Code: ${params.code}</p>`,
    `<p>Credits: ${params.credits}</p>`,
    `<p>Period: ${params.periodLabel}</p>`,
    `<p>Language: ${params.languageLabel}</p>`,
    `<p id="contents">${params.contents}</p>`,
    `<p id="outcomes">${params.outcomes}</p>`,
  ].join("\n");
  const { captureId } = await recordSyntheticCapture({
    sourceId: srcRecord.id,
    bytes: Buffer.from(html),
    contentType: "text/html",
  });
  const extracted = await extractCapture({
    captureId,
    profile: extractionProfile,
  });

  await recordCaptureReview({
    captureId,
    decision: "published",
    decidedBy: teamActorId,
    notes: "Published synthetic engine fixture",
  });

  const refs: FieldFragmentRefs = {};
  for (const frag of extracted.fragments) {
    if (frag.field === "section") continue;
    const field = frag.field as keyof FieldFragmentRefs;
    const existing = refs[field];
    if (existing) existing.push(frag.id);
    else refs[field] = [frag.id];
  }

  const draft = await createCourseDraft(
    {
      courseId: course.id,
      extractionId: extracted.extraction.id,
      academicYear: params.academicYear,
      periodNormalized: params.periodNormalized,
      fieldFragmentRefs: refs,
    },
    teamActorId,
  );

  const contentsFragment = extracted.fragments.find(
    (f) => f.field === "contents",
  );
  if (!contentsFragment) {
    throw new Error(`Expected contents fragment for ${params.code}`);
  }

  return {
    courseId: course.id,
    draftId: draft.id,
    extractionId: extracted.extraction.id,
    contentsFragment,
    sourceUrl: srcRecord.url,
  };
}

async function seedPublishedCourse(
  params: Parameters<typeof seedCourseDraft>[0],
) {
  const { draftId, ...course } = await seedCourseDraft(params);
  const published = await publishCourseEdition(draftId, teamActorId);
  return { ...course, editionId: published.edition.id };
}

afterAll(async () => {
  await closeJobs();
  await closeDb();
  await closeSql();
});

describe("published origin editions from the student selector (I1-17)", () => {
  it("feeds the real engine the selected plan editions for a degree and a double degree at two synthetic issuers", async () => {
    const academicYear = "2026-27";
    const asOf = "2026-10-15";
    const adapter = new FakeAiAdapter();
    const aiPort = createAiPort({
      adapter,
      config: {
        aiEnabled: false,
        monthlyBudgetMicroEur: 0,
        budgetWarningRatio: 0.8,
      },
    });

    function save(kind: EntryKind, fields: object) {
      return requireSavedId(
        saveEntry(kind, null, { ...fields, ...sourceMeta }, teamActorId),
      );
    }

    function institution(code: string, country: string) {
      return save("institution", {
        code: `I1-17-${code}`,
        name: `Universidad ficticia ${code}`,
        country,
        website: sourceMeta.sourceUrl,
      });
    }

    function guide(
      input: Pick<
        Parameters<typeof seedPublishedCourse>[0],
        "institutionId" | "code" | "title" | "credits" | "contents"
      >,
    ) {
      return seedPublishedCourse({
        ...input,
        academicYear,
        periodLabel: "S1",
        periodNormalized: "S1",
        languageLabel: "Español",
        outcomes: "Interpretar resultados de un proyecto de análisis de datos.",
      });
    }

    const shared = {
      code: "EST-100",
      title: "Estadística Aplicada",
      credits: "4,35 ECTS",
      contents:
        "Regresión lineal, intervalos de confianza y contraste de hipótesis.",
    };
    const lab = {
      title: "Laboratorio de datos",
      contents:
        "Procesamiento reproducible de datos, validación y visualización.",
    };
    const destinationInstitutionId = await institution("Destino", "PT");
    const destinationStatistics = await guide({
      ...shared,
      institutionId: destinationInstitutionId,
      code: "DST-EST",
    });
    const destinationLab = await guide({
      ...lab,
      institutionId: destinationInstitutionId,
      code: "DST-LAB",
      credits: "2 ECTS",
    });

    async function seedOrigin(campus: string) {
      const institutionId = await institution(campus, "ES");
      const sharedGuide = await guide({ ...shared, institutionId });
      const plans = [];
      for (const plan of [
        {
          level: "Grado",
          name: "Grado en Ciencia de Datos",
          code: "G",
          credits: "1,1 ECTS",
          exact: "1.1",
        },
        {
          level: "Doble grado",
          name: "Doble Grado en Ciencia de Datos e Ingeniería Informática",
          code: "DG",
          credits: "2,45 ECTS",
          exact: "2.45",
        },
      ]) {
        const degreeId = await save("degree", {
          institutionId,
          name: plan.name,
          level: plan.level,
        });
        const studyPlanId = await save("studyPlan", {
          degreeId,
          code: plan.code,
          validFrom: "2026-09-01",
        });
        const labGuide = await guide({
          ...lab,
          institutionId,
          code: `LAB-${plan.code}`,
          credits: plan.credits,
        });
        for (const course of [sharedGuide, labGuide]) {
          await associatePlanCourse(
            { studyPlanId, courseId: course.courseId, yearOfStudy: 1 },
            teamActorId,
          );
        }
        plans.push({ degreeId, studyPlanId, labGuide, exact: plan.exact });
      }
      return { institutionId, sharedGuide, plans };
    }

    const a = await seedOrigin("A");
    const b = await seedOrigin("B");
    for (const [{ institutionId, sharedGuide, plans }, foreign] of [
      [a, b],
      [b, a],
    ] as const) {
      for (const plan of plans) {
        const { degreeId, studyPlanId, labGuide } = plan;
        const sibling = plans.find((otherPlan) => otherPlan !== plan);
        if (!sibling) throw new Error("Missing synthetic sibling plan");

        const courses = await listOriginCatalogCoursesForStudyPlans({
          institutionId,
          studyPlanIds: [studyPlanId],
          academicYear,
        });
        expect(courses.map((course) => course.editionId).toSorted()).toEqual(
          [sharedGuide.editionId, labGuide.editionId].toSorted(),
        );

        const student = await persistAccount(
          makeActor(`synthetic-i1-17-${randomUUID()}`, [
            makeMembership("student"),
          ]),
        );
        const context = await saveStudentContext(student, {
          institutionId,
          degreeId,
          studyPlanId,
          academicYear,
          period: "S1",
          languages: ["Español"],
          originCourseIds: [],
        });
        if (!context.ok)
          throw new Error(`Save context failed: ${context.error}`);
        const selection = {
          expectedUpdatedAt: context.context.updatedAt.toISOString(),
          originCourseIds: courses.map((course) => course.courseId),
        };
        for (const outside of [sibling.labGuide, foreign.sharedGuide]) {
          await expect(
            saveStudentOriginCourses(student, {
              ...selection,
              originCourseIds: [...selection.originCourseIds, outside.courseId],
            }),
          ).resolves.toEqual({ ok: false, error: "reference" });
        }
        await expect(
          saveStudentOriginCourses(student, selection),
        ).resolves.toMatchObject({
          ok: true,
          context: { originCourseIds: selection.originCourseIds },
        });

        const request = await requestDestinationAnalysis(
          student,
          { destinationInstitutionId, academicYear, asOf },
          { enqueueJob: false },
        );
        if (!request.ok)
          throw new Error(`Analysis request failed: ${request.error}`);
        await runDestinationAnalysis(request.analysis.id, {
          aiPort,
          asOf,
          academicYear,
        });
        const loaded = await getDestinationAnalysis(
          student,
          request.analysis.id,
        );
        if (!loaded.ok)
          throw new Error(`Analysis read failed: ${loaded.error}`);
        expect(loaded.analysis).toMatchObject({
          status: "completed",
          isPartial: true,
          ruleVerdicts: [
            {
              type: "minimum_load",
              ruleId: null,
              verdict: "no_se_puede_comprobar",
            },
          ],
        });
        expect(loaded.analysis.inputEditionIds?.toSorted()).toEqual(
          [
            sharedGuide.editionId,
            labGuide.editionId,
            destinationStatistics.editionId,
            destinationLab.editionId,
          ].toSorted(),
        );
        expect(loaded.analysis.blocks).toHaveLength(2);
        for (const [chosen, exact] of [
          [sharedGuide, "4.35"],
          [labGuide, plan.exact],
        ] as const) {
          expect(loaded.analysis.blocks).toContainEqual(
            expect.objectContaining({
              originCourseEditionIds: [chosen.editionId],
              originCreditsTotal: exact,
              creditsSystem: "ECTS",
              status: "sin_evaluar",
              claims: [],
            }),
          );
        }

        const [edition] = await listEditionSnapshotsByIds([
          sharedGuide.editionId,
        ]);
        expect(edition).toMatchObject({
          status: "published",
          academicYear,
          institutionId,
          sourceUrl: sharedGuide.sourceUrl,
        });
        const [citation] = await listFragmentsByIds(
          edition?.fieldFragmentRefs.contents ?? [],
        );
        expect(citation).toMatchObject({
          id: sharedGuide.contentsFragment.id,
          extractionId: edition?.extractionId,
          text: shared.contents,
          locator: { selector: "p#contents" },
          sourceUrl: edition?.sourceUrl,
          textFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
        });
      }
    }
    expect(adapter.callCount).toBe(0);
  });
});

describe("engine analysis core end-to-end (I2-06a)", () => {
  it("runs partial mode when AI is off, never reuses partial as complete, verifies literal citations, prevents double counting, reuses complete via @ea/memory, and enforces UserResource authorization", async () => {
    const suffix = randomSyntheticSuffix();
    const academicYear = "2026-27";
    const asOf = "2026-10-15";

    // 1. Seed origin and destination institutions, degree, study plan, courses and rules.
    const originInstId = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `ORIG-${suffix}`,
          name: `Origin University ${suffix}`,
          country: "ES",
          website: "https://origin.example.test",
          ...sourceMeta,
        },
        teamActorId,
      ),
    );
    const destInstId = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `DEST-${suffix}`,
          name: `Destination University ${suffix}`,
          country: "DE",
          website: "https://dest.example.test",
          ...sourceMeta,
        },
        teamActorId,
      ),
    );
    const otherInstId = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `OTHR-${suffix}`,
          name: `Other University ${suffix}`,
          country: "FR",
          website: "https://other.example.test",
          ...sourceMeta,
        },
        teamActorId,
      ),
    );
    const degreeId = await requireSavedId(
      saveEntry(
        "degree",
        null,
        {
          institutionId: originInstId,
          name: `Data Engineering ${suffix}`,
          level: "Grado",
          ...sourceMeta,
        },
        teamActorId,
      ),
    );
    const studyPlanId = await requireSavedId(
      saveEntry(
        "studyPlan",
        null,
        {
          degreeId,
          code: `PLAN-${suffix}`,
          validFrom: "2026-01-01",
          ...sourceMeta,
        },
        teamActorId,
      ),
    );

    const origAlgo = await seedPublishedCourse({
      institutionId: originInstId,
      code: `ALG-${suffix}`,
      title: "Algoritmos y Estructuras de Datos",
      academicYear,
      credits: "6 ECTS",
      periodLabel: "S1",
      periodNormalized: "S1",
      languageLabel: "Español",
      contents: "Grafos, programación dinámica y análisis de complejidad.",
      outcomes: "Diseñar algoritmos eficientes.",
    });
    const origStats = await seedPublishedCourse({
      institutionId: originInstId,
      code: `EST-${suffix}`,
      title: "Estadística Aplicada",
      academicYear,
      credits: "4.35 ECTS",
      periodLabel: "S1",
      periodNormalized: "S1",
      languageLabel: "Español",
      contents:
        "Inferencia estadística, regresión lineal y contraste de hipótesis.",
      outcomes: "Aplicar modelos estadísticos.",
    });
    const otherPlanId = await requireSavedId(
      saveEntry(
        "studyPlan",
        null,
        {
          degreeId,
          code: `OTHER-PLAN-${suffix}`,
          validFrom: "2026-01-01",
          ...sourceMeta,
        },
        teamActorId,
      ),
    );
    const outsidePlan = await seedPublishedCourse({
      institutionId: originInstId,
      code: `OUTSIDE-${suffix}`,
      title: "Materia de otro plan del mismo grado",
      academicYear,
      credits: "6 ECTS",
      periodLabel: "S1",
      periodNormalized: "S1",
      languageLabel: "Español",
      contents: "Grafos, programación dinámica y análisis de complejidad.",
      outcomes: "Diseñar algoritmos eficientes.",
    });
    const foreign = await seedPublishedCourse({
      institutionId: otherInstId,
      code: `ALG-${suffix}`,
      title: "Materia de otra institución con el mismo código",
      academicYear,
      credits: "6 ECTS",
      periodLabel: "S1",
      periodNormalized: "S1",
      languageLabel: "Español",
      contents: "Grafos, programación dinámica y análisis de complejidad.",
      outcomes: "Diseñar algoritmos eficientes.",
    });
    for (const courseId of [origAlgo.courseId, origStats.courseId]) {
      await associatePlanCourse({ studyPlanId, courseId }, teamActorId);
      await associatePlanCourse(
        { studyPlanId: otherPlanId, courseId },
        teamActorId,
      );
    }
    await associatePlanCourse(
      { studyPlanId: otherPlanId, courseId: outsidePlan.courseId },
      teamActorId,
    );
    await expect(
      associatePlanCourse(
        { studyPlanId, courseId: foreign.courseId },
        teamActorId,
      ),
    ).rejects.toMatchObject({ reason: "plan_issuer_mismatch" });
    // Even inconsistent historical membership must not cross issuer boundaries.
    await sql().query(
      "insert into catalog.plan_course (study_plan_id, course_id) values ($1, $2)",
      [studyPlanId, foreign.courseId],
    );

    // Destination offers two 3 ECTS courses forming an N:M (1:2) block = 6 ECTS,
    // one 4.35 ECTS course, and one S2 course excluded by period rule.
    const destAlgoPartA = await seedPublishedCourse({
      institutionId: destInstId,
      code: `DALG1-${suffix}`,
      title: "Graph Algorithms",
      academicYear,
      credits: "3 ECTS",
      periodLabel: "S1",
      periodNormalized: "S1",
      languageLabel: "Inglés",
      contents:
        "Shortest paths, graph traversal, greedy algorithms and complexity analysis.",
      outcomes: "Analyze asymptotic complexity of graph algorithms.",
    });
    const destAlgoPartB = await seedPublishedCourse({
      institutionId: destInstId,
      code: `DALG2-${suffix}`,
      title: "Dynamic Programming Lab",
      academicYear,
      credits: "3 ECTS",
      periodLabel: "S1",
      periodNormalized: "S1",
      languageLabel: "Inglés",
      contents:
        "Memoization, dynamic programming optimization and NP-completeness.",
      outcomes: "Implement dynamic programming solutions.",
    });
    const destStats = await seedPublishedCourse({
      institutionId: destInstId,
      code: `DEST-${suffix}`,
      title: "Statistical Inference",
      academicYear,
      credits: "4.35 ECTS",
      periodLabel: "S1",
      periodNormalized: "S1",
      languageLabel: "Inglés",
      contents:
        "Hypothesis testing, linear regression and Bayesian estimation.",
      outcomes: "Perform statistical inference on datasets.",
    });
    const destSpring = await seedPublishedCourse({
      institutionId: destInstId,
      code: `DS2-${suffix}`,
      title: "Spring Only Seminar",
      academicYear,
      credits: "6 ECTS",
      periodLabel: "S2",
      periodNormalized: "S2",
      languageLabel: "Inglés",
      contents: "Graph traversal and dynamic programming in spring.",
      outcomes: "Excluded because period is S2.",
    });

    // Institutional rules (I2-04) with mandatory public sources.
    await requireSavedId(
      saveRule(
        null,
        {
          institutionId: originInstId,
          centreId: null,
          degreeId,
          studyPlanId: null,
          type: "block_credits",
          status: "published",
          params: { system: "ECTS", tolerance: "0" },
          validFrom: "2026-01-01",
          validUntil: null,
          ...sourceMeta,
        },
        teamActorId,
      ),
    );
    await requireSavedId(
      saveRule(
        null,
        {
          institutionId: originInstId,
          centreId: null,
          degreeId,
          studyPlanId: null,
          type: "minimum_load",
          status: "published",
          params: { mode: "credits", system: "ECTS", minimum: "6" },
          validFrom: "2026-01-01",
          validUntil: null,
          ...sourceMeta,
        },
        teamActorId,
      ),
    );
    await requireSavedId(
      saveRule(
        null,
        {
          institutionId: originInstId,
          centreId: null,
          degreeId,
          studyPlanId: null,
          type: "period",
          status: "published",
          params: { compatible: { S1: ["S1"], anual: ["S1", "S2", "anual"] } },
          validFrom: "2026-01-01",
          validUntil: null,
          ...sourceMeta,
        },
        teamActorId,
      ),
    );
    await requireSavedId(
      saveRule(
        null,
        {
          institutionId: originInstId,
          centreId: null,
          degreeId,
          studyPlanId: null,
          type: "language",
          status: "published",
          params: { evidence: "declared_or_accredited", match: "any" },
          validFrom: "2026-01-01",
          validUntil: null,
          ...sourceMeta,
        },
        teamActorId,
      ),
    );

    const studentA = await persistAccount(
      makeActor(`student-a-${suffix}`, [makeMembership("student")]),
    );
    const studentB = await persistAccount(
      makeActor(`student-b-${suffix}`, [makeMembership("student")]),
    );

    const profileA = {
      institutionId: originInstId,
      degreeId,
      studyPlanId: otherPlanId,
      academicYear,
      period: "S1",
      languages: ["Inglés"],
      originCourseIds: [
        origAlgo.courseId,
        origStats.courseId,
        outsidePlan.courseId,
      ],
    };
    const previous = await saveStudentContext(studentA, profileA);
    if (!previous.ok)
      throw new Error(`Failed to save student A context: ${previous.error}`);
    const ctxA = await saveStudentContext(studentA, {
      ...profileA,
      studyPlanId,
      expectedUpdatedAt: previous.context.updatedAt.toISOString(),
    });
    if (!ctxA.ok)
      throw new Error(`Failed to change student A plan: ${ctxA.error}`);
    expect(ctxA.context.originCourseIds).toEqual(profileA.originCourseIds);

    // Historical inconsistent data may also contain an ID from another issuer.
    const historicalSelection = [
      ...ctxA.context.originCourseIds,
      foreign.courseId,
    ];
    await sql().query(
      "update mobility.student_context set origin_course_ids = $1 where id = $2",
      [historicalSelection, ctxA.context.id],
    );

    const ctxB = await saveStudentContext(studentB, {
      institutionId: originInstId,
      degreeId,
      studyPlanId,
      academicYear,
      period: "S1",
      languages: ["Inglés"],
      originCourseIds: [origAlgo.courseId, origStats.courseId],
    });
    expect(ctxB.ok).toBe(true);

    // 2. Partial mode with AI disabled via worker job `engine.analyze_destination`.
    const disabledAdapter = new FakeAiAdapter();
    const disabledPort = createAiPort({
      adapter: disabledAdapter,
      config: {
        aiEnabled: false,
        monthlyBudgetMicroEur: 0,
        budgetWarningRatio: 0.8,
      },
    });

    const partialRequest = await requestDestinationAnalysis(
      studentA,
      {
        destinationInstitutionId: destInstId,
        academicYear,
        asOf,
      },
      { enqueueJob: true },
    );
    expect(partialRequest.ok).toBe(true);
    if (!partialRequest.ok) throw new Error("Partial request failed");
    expect(partialRequest.reused).toBe(false);
    expect(partialRequest.enqueued).toBe(true);
    expect(partialRequest.analysis.status).toBe("queued");

    const partialHandlers = createHandlers({
      engineAnalysis: {
        aiPort: disabledPort,
        asOf,
        academicYear,
      },
    }).filter((h) => h.job.name === "engine.analyze_destination");
    const drainedPartial = await drain(partialHandlers, { maxJobs: 10 });
    expect(drainedPartial.completed).toBeGreaterThanOrEqual(1);
    expect(drainedPartial.failed).toBe(0);
    expect(disabledAdapter.callCount).toBe(0);

    const loadedPartial = await getDestinationAnalysis(
      studentA,
      partialRequest.analysis.id,
    );
    expect(loadedPartial.ok).toBe(true);
    if (!loadedPartial.ok) throw new Error("Load partial failed");
    expect(loadedPartial.analysis.status).toBe("completed");
    expect(loadedPartial.analysis.isPartial).toBe(true);
    expect(loadedPartial.analysis.llmModelVersion).toBeNull();
    expect(loadedPartial.analysis.promptVersion).toBeNull();
    expect(loadedPartial.analysis.disclaimer).toBe(ANALYSIS_DISCLAIMER);
    expect(loadedPartial.analysis.inputEditionIds?.toSorted()).toEqual(
      [
        origAlgo.editionId,
        origStats.editionId,
        destAlgoPartA.editionId,
        destAlgoPartB.editionId,
        destStats.editionId,
        destSpring.editionId,
      ].toSorted(),
    );
    await expect(getStudentContext(studentA)).resolves.toMatchObject({
      ok: true,
      context: {
        originCourseIds: historicalSelection,
        updatedAt: ctxA.context.updatedAt,
      },
    });
    expect(loadedPartial.analysis.blocks.length).toBeGreaterThan(0);
    for (const block of loadedPartial.analysis.blocks) {
      expect(block.status).toBe("sin_evaluar");
      expect(block.claims).toEqual([]);
      expect(block.ruleVerdicts.length).toBeGreaterThan(0);
    }
    expect(
      loadedPartial.analysis.doubts.some((d) =>
        d.message.toLowerCase().includes("parecido de temario, sin evaluar"),
      ),
    ).toBe(true);

    // Partial memory record exists with its own partial fingerprint and dependencies.
    const partialMemory = await memory.getAnalysisMemory(
      partialRequest.analysis.id,
    );
    expect(partialMemory?.isPartial).toBe(true);
    const partialDeps = await memory.listAnalysisDependencies(
      partialRequest.analysis.id,
    );
    expect(partialDeps.some((d) => d.dependencyKind === "course_edition")).toBe(
      true,
    );
    expect(partialDeps.some((d) => d.dependencyKind === "rule")).toBe(true);

    // Worker idempotency: running the already completed analysis again does nothing.
    const idempotentRerun = await runDestinationAnalysis(
      partialRequest.analysis.id,
      { aiPort: disabledPort, asOf, academicYear },
    );
    expect(idempotentRerun.alreadyCompleted).toBe(true);
    expect(idempotentRerun.analysis.blocks).toHaveLength(
      loadedPartial.analysis.blocks.length,
    );

    // 3. Turn AI on: the prior partial analysis MUST NEVER be reused as complete (AR-12).
    const activeAdapter = new FakeAiAdapter({
      structuredCostMicroEur: 500,
      onGenerateStructured: () => ({
        blocks: [
          {
            // N:M block (1:2): 6 ECTS origin <-> 3 + 3 = 6 ECTS destination.
            originCourseEditionIds: [origAlgo.editionId],
            destinationCourseEditionIds: [
              destAlgoPartA.editionId,
              destAlgoPartB.editionId,
            ],
            proposedStatus: "recomendada",
            claims: [
              {
                fragmentId: destAlgoPartA.contentsFragment.id,
                quotedText: "graph traversal, greedy algorithms",
                rationale:
                  "El temario cubre recorrido de grafos y algoritmos voraces.",
              },
              {
                // Hallucinated quote -> must be discarded!
                fragmentId: destAlgoPartA.contentsFragment.id,
                quotedText: "quantum blockchain hypervisors",
                rationale: "Texto alucinado.",
              },
            ],
          },
          {
            // Only a fabricated quote -> must abstain as sin_evaluar!
            originCourseEditionIds: [origStats.editionId],
            destinationCourseEditionIds: [destStats.editionId],
            proposedStatus: "recomendada",
            claims: [
              {
                fragmentId: destStats.contentsFragment.id,
                quotedText: "non-existent citation text",
                rationale: "Cita inventada.",
              },
            ],
          },
          {
            // Attempts to double-count destAlgoPartA -> must be dropped!
            originCourseEditionIds: [origStats.editionId],
            destinationCourseEditionIds: [destAlgoPartA.editionId],
            proposedStatus: "recomendada",
            claims: [
              {
                fragmentId: destAlgoPartA.contentsFragment.id,
                quotedText: "graph traversal",
                rationale: "Doble conteo ilegal.",
              },
            ],
          },
        ],
        doubts: [],
      }),
    });
    const activePort = createAiPort({
      adapter: activeAdapter,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 5_000_000,
        budgetWarningRatio: 0.8,
      },
    });

    const completeRequest = await requestDestinationAnalysis(
      studentA,
      {
        destinationInstitutionId: destInstId,
        academicYear,
        asOf,
      },
      { enqueueJob: true, aiPort: activePort },
    );
    const queuedBeforeShutdown = await requestDestinationAnalysis(
      studentA,
      { destinationInstitutionId: destInstId, academicYear, asOf },
      { enqueueJob: false, aiPort: activePort },
    );
    if (!queuedBeforeShutdown.ok || queuedBeforeShutdown.reused)
      throw new Error("Expected an independent pending request");
    expect(completeRequest.ok).toBe(true);
    if (!completeRequest.ok) throw new Error("Complete request failed");
    // Partial analysis was NOT reused as complete!
    expect(completeRequest.reused).toBe(false);
    expect(completeRequest.analysis.id).not.toBe(partialRequest.analysis.id);

    const activeHandlers = createHandlers({
      engineAnalysis: {
        aiPort: activePort,
        asOf,
        academicYear,
      },
    }).filter((h) => h.job.name === "engine.analyze_destination");
    const drainedActive = await drain(activeHandlers, { maxJobs: 10 });
    expect(drainedActive.completed).toBeGreaterThanOrEqual(1);
    expect(drainedActive.failed).toBe(0);
    expect(activeAdapter.callCount).toBe(1);

    const loadedComplete = await getDestinationAnalysis(
      studentA,
      completeRequest.analysis.id,
    );
    expect(loadedComplete.ok).toBe(true);
    if (!loadedComplete.ok) throw new Error("Load complete failed");
    const complete = loadedComplete.analysis;
    expect(complete.status).toBe("completed");
    expect(complete.isPartial).toBe(false);
    expect(complete.disclaimer).toBe(ANALYSIS_DISCLAIMER);
    expect(complete.blocks).toHaveLength(2);

    // Block 0: 1:2 N:M block, 6 ECTS exact, 1 literal verified claim (hallucination discarded), recomendada.
    const block0 = complete.blocks[0];
    expect(block0?.originCourseEditionIds).toEqual([origAlgo.editionId]);
    expect(block0?.destinationCourseEditionIds).toEqual([
      destAlgoPartA.editionId,
      destAlgoPartB.editionId,
    ]);
    expect(block0?.originCreditsTotal).toBe("6");
    expect(block0?.destinationCreditsTotal).toBe("6");
    expect(block0?.status).toBe("recomendada");
    expect(block0?.claims).toHaveLength(1);
    expect(block0?.claims[0]?.quotedText).toBe(
      "graph traversal, greedy algorithms",
    );

    // Block 1: hallucinated citation discarded -> abstained as sin_evaluar, exact 4.35 ECTS.
    const block1 = complete.blocks[1];
    expect(block1?.originCreditsTotal).toBe("4.35");
    expect(block1?.destinationCreditsTotal).toBe("4.35");
    expect(block1?.status).toBe("sin_evaluar");
    expect(block1?.claims).toEqual([]);

    // Duplicate-edition attempt was caught and flagged.
    expect(
      complete.doubts.some((d) => d.code === "duplicate_edition_prevented"),
    ).toBe(true);

    // Zero forbidden academic endorsement words anywhere in persisted output.
    const serializedComplete = JSON.stringify(complete);
    expect(FORBIDDEN_ACADEMIC_WORDS.test(serializedComplete)).toBe(false);

    // 4. Memory reuse: same student and another student both reuse complete analysis with 0 new AI calls.
    const reuseSameStudent = await requestDestinationAnalysis(
      studentA,
      { destinationInstitutionId: destInstId, academicYear, asOf },
      { enqueueJob: true, aiPort: activePort },
    );
    expect(reuseSameStudent.ok).toBe(true);
    if (reuseSameStudent.ok) {
      expect(reuseSameStudent.reused).toBe(true);
      expect(reuseSameStudent.enqueued).toBe(false);
      expect(reuseSameStudent.analysis.id).toBe(complete.id);
    }

    const reuseOtherStudent = await requestDestinationAnalysis(
      studentB,
      { destinationInstitutionId: destInstId, academicYear, asOf },
      { enqueueJob: true, aiPort: activePort },
    );
    expect(reuseOtherStudent.ok).toBe(true);
    if (!reuseOtherStudent.ok) throw new Error("Student B reuse failed");
    expect(reuseOtherStudent.reused).toBe(true);
    expect(reuseOtherStudent.enqueued).toBe(false);
    expect(reuseOtherStudent.analysis.id).not.toBe(complete.id);
    expect(reuseOtherStudent.analysis.userId).toBe(studentB.userId);
    expect(reuseOtherStudent.analysis.blocks).toHaveLength(2);
    // AI adapter was still only called ONCE total!
    expect(activeAdapter.callCount).toBe(1);

    // Both entry points must honour the current switch, even with a complete
    // result for the exact same inputs already in memory.
    const offRequest = await requestDestinationAnalysis(
      studentA,
      { destinationInstitutionId: destInstId, academicYear, asOf },
      { enqueueJob: false, aiPort: disabledPort },
    );
    expect.soft(offRequest).toMatchObject({
      ok: true,
      reused: false,
      analysis: { status: "queued", blocks: [] },
    });
    const offRun = await runDestinationAnalysis(
      queuedBeforeShutdown.analysis.id,
      {
        aiPort: disabledPort,
        asOf,
        academicYear,
      },
    );
    expect.soft(offRun.reused).toBe(false);
    expect.soft(offRun.analysis.isPartial).toBe(true);
    expect.soft(offRun.analysis.blocks).toHaveLength(2);
    for (const block of offRun.analysis.blocks) {
      expect.soft(block.status).toBe("sin_evaluar");
      expect.soft(block.claims).toEqual([]);
    }
    expect(disabledAdapter.callCount).toBe(0);
    const memoryAfterShutdown = await memory.getAnalysisMemory(
      offRun.analysis.id,
    );
    expect.soft(memoryAfterShutdown?.isPartial).toBe(true);

    // Two internal deliveries can overlap. Let the other one finish between
    // this delivery's initial read and its observation of a changed context.
    if (!offRequest.ok) throw new Error("Missing queued analysis");
    const queuedId = offRequest.analysis.id;
    const options = { aiPort: disabledPort, asOf, academicYear };
    const readContext = mobility.getStudentContextByIdForOwner;
    using contextReads = vi.spyOn(mobility, "getStudentContextByIdForOwner");
    contextReads.mockImplementationOnce(async (...args) => {
      const currentContext = await readContext(...args);
      if (!currentContext) throw new Error("Missing synthetic context");
      const winner = await runDestinationAnalysis(queuedId, options);
      expect(winner.alreadyCompleted).toBe(false);
      expect(winner.analysis.status).toBe("completed");
      return { ...currentContext, institutionId: destInstId };
    });
    await expect
      .soft(runDestinationAnalysis(queuedId, options))
      .resolves.toMatchObject({
        alreadyCompleted: true,
        reused: false,
        analysis: { id: queuedId, status: "completed", isPartial: true },
      });
    const retained = await getDestinationAnalysis(studentA, queuedId);
    expect.soft(retained).toMatchObject({
      ok: true,
      analysis: {
        status: "completed",
        blocks: [expect.anything(), expect.anything()],
      },
    });
    expect((await memory.getAnalysisMemory(queuedId))?.isPartial).toBe(true);

    const orphan = await requestDestinationAnalysis(
      studentA,
      { destinationInstitutionId: destInstId, academicYear, asOf },
      { enqueueJob: false, aiPort: disabledPort },
    );
    if (!orphan.ok) throw new Error("Missing queued analysis");
    contextReads.mockResolvedValueOnce(null);
    await expect(
      runDestinationAnalysis(orphan.analysis.id, options),
    ).rejects.toThrow(AnalysisContextMissingError);
    expect(
      await getDestinationAnalysis(studentA, orphan.analysis.id),
    ).toMatchObject({
      ok: true,
      analysis: { status: "failed", completedAt: expect.any(Date), blocks: [] },
    });
    expect(await memory.getAnalysisMemory(orphan.analysis.id)).toBeNull();
    expect(disabledAdapter.callCount).toBe(0);

    // 5. Negative authorization checks per actor (UserResource).
    using eventReads = vi.spyOn(memory, "getAnalysisReviewSnapshot");
    using legacyReads = vi.spyOn(memory, "listInvalidationEvents");
    expect(
      await getDestinationAnalysis({ kind: "visitor" }, complete.id),
    ).toEqual({ ok: false, error: "unauthenticated" });
    expect(await getDestinationAnalysis(studentB, complete.id)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(
      await getDestinationAnalysis(
        makeActor(`team-no-mfa-${suffix}`, [makeMembership("team")], false),
        complete.id,
      ),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(
      await getDestinationAnalysis(
        makeActor(`team-mfa-${suffix}`, [makeMembership("team")], true),
        complete.id,
      ),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(
      await getDestinationAnalysis(
        makeActor(studentA.userId, [
          makeMembership("student", {
            scopeType: "institution",
            scopeId: otherInstId,
          }),
        ]),
        complete.id,
      ),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(
      await getDestinationAnalysis(
        makeActor(studentA.userId, [
          makeMembership("student", {
            revokedAt: new Date("2025-06-01T00:00:00Z"),
          }),
        ]),
        complete.id,
      ),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(await getDestinationAnalysis(studentA, randomUUID())).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(eventReads).not.toHaveBeenCalled();
    expect(legacyReads).not.toHaveBeenCalled();

    // Tampered contextId or foreign ownerUserId on request/list is denied.
    expect(
      await requestDestinationAnalysis(studentB, {
        destinationInstitutionId: destInstId,
        contextId: ctxA.context.id,
      }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(
      await listDestinationAnalyses(studentB, { ownerUserId: studentA.userId }),
    ).toEqual({ ok: false, error: "forbidden" });

    // 6. Memory invalidation transitions analysis view to needs_review.
    await memory.markCourseEditionSuperseded({
      previousEditionId: destAlgoPartA.editionId,
      newEditionId: randomUUID(),
      actorUserId: teamActorId,
    });
    const afterInvalidation = await getDestinationAnalysis(
      studentA,
      complete.id,
    );
    expect(afterInvalidation.ok).toBe(true);
    expect(eventReads).toHaveBeenCalledExactlyOnceWith(
      complete.id,
      expect.anything(),
    );
    expect(legacyReads).not.toHaveBeenCalled();
    if (afterInvalidation.ok) {
      expect(afterInvalidation.analysis.status).toBe("needs_review");
    }

    // 7. Audit events contain only opaque identifiers (no emails or user free text).
    const { rows: auditRows } = await sql().query<{
      action: string;
      metadata: Record<string, unknown>;
    }>(
      `SELECT action, metadata FROM audit.event
       WHERE subject_id IN ($1, $2, $3)
       ORDER BY occurred_at`,
      [partialRequest.analysis.id, complete.id, reuseOtherStudent.analysis.id],
    );
    expect(auditRows.length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(auditRows)).not.toContain("@");
  });
});

async function seedSingleAnalysisPair(suffix = randomSyntheticSuffix()) {
  const academicYear = "2026-27";
  const asOf = "2026-10-15";

  async function seedInstitution(prefix: string, country: string) {
    return requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `${prefix}-${suffix}`,
          name: `Synthetic ${prefix} ${suffix}`,
          country,
          website: "https://engine-test.example.test",
          ...sourceMeta,
        },
        teamActorId,
      ),
    );
  }

  const originInstitutionId = await seedInstitution("ORIG", "ES");
  const destinationInstitutionId = await seedInstitution("DEST", "DE");
  const degreeId = await requireSavedId(
    saveEntry(
      "degree",
      null,
      {
        institutionId: originInstitutionId,
        name: `Synthetic Engineering ${suffix}`,
        level: "Grado",
        ...sourceMeta,
      },
      teamActorId,
    ),
  );
  const studyPlanId = await requireSavedId(
    saveEntry(
      "studyPlan",
      null,
      {
        degreeId,
        code: `PLAN-${suffix}`,
        validFrom: "2026-01-01",
        ...sourceMeta,
      },
      teamActorId,
    ),
  );
  const courseFields = {
    academicYear,
    credits: "6 ECTS",
    periodLabel: "S1",
    periodNormalized: "S1" as const,
    title: "Graph Algorithms",
    contents: "Graph traversal and greedy algorithms.",
    outcomes: "Compare graph search methods.",
  };
  const originFields = {
    ...courseFields,
    institutionId: originInstitutionId,
    code: `ORG-${suffix}`,
    languageLabel: "Español",
  };
  const origin = await seedPublishedCourse(originFields);
  const destinationFields = {
    ...courseFields,
    institutionId: destinationInstitutionId,
    code: `DST-${suffix}`,
    languageLabel: "Inglés",
  };
  const destination = await seedPublishedCourse(destinationFields);
  await associatePlanCourse(
    { studyPlanId, courseId: origin.courseId },
    teamActorId,
  );
  return {
    suffix,
    origin,
    originFields,
    destination,
    destinationFields,
    input: { destinationInstitutionId, academicYear, asOf },
    profile: {
      institutionId: originInstitutionId,
      degreeId,
      studyPlanId,
      academicYear,
      period: "S1",
      languages: ["Inglés"],
      originCourseIds: [origin.courseId],
    },
  };
}

it("rejects a request without chosen origin courses and creates nothing", async () => {
  const { suffix, profile, input } = await seedSingleAnalysisPair();
  const student = await persistAccount(
    makeActor(`synthetic-no-courses-${suffix}`, [makeMembership("student")]),
  );
  const saved = await saveStudentContext(
    student,
    { ...profile, originCourseIds: [] },
    {},
  );
  if (!saved.ok) throw new Error("Missing synthetic context");
  expect(await requestDestinationAnalysis(student, input)).toEqual({
    ok: false,
    error: "origin_courses_required",
  });
  // Someone else's profile is still denied before any reason about it.
  const stranger = makeActor(`synthetic-stranger-${suffix}`, [
    makeMembership("student"),
  ]);
  expect(
    await requestDestinationAnalysis(stranger, {
      ...input,
      contextId: saved.context.id,
    }),
  ).toEqual({ ok: false, error: "forbidden" });
  const { rows } = await sql().query(
    "SELECT id FROM engine.analysis WHERE user_id = $1",
    [student.userId],
  );
  expect(rows).toEqual([]);
});

it("does not leave an analysis waiting when its job cannot be queued", async () => {
  const { suffix, profile, input } = await seedSingleAnalysisPair();
  const student = await persistAccount(
    makeActor(`synthetic-queue-${suffix}`, [makeMembership("student")]),
  );
  const now = new Date(`${input.asOf}T12:00:00Z`);
  const saved = await saveStudentContext(student, profile, {}, now);
  if (!saved.ok) throw new Error("Missing synthetic context");
  {
    using enqueue = vi
      .spyOn(jobs, "enqueue")
      .mockRejectedValueOnce(new Error("synthetic queue outage"));
    await expect(
      requestDestinationAnalysis(student, input, { now }),
    ).rejects.toThrow("synthetic queue outage");
    expect(enqueue).toHaveBeenCalledOnce();
  }
  const { rows } = await sql().query(
    "SELECT id, status, completed_at FROM engine.analysis WHERE user_id = $1",
    [student.userId],
  );
  // The home only tells the student about failures that have a date.
  expect(rows).toEqual([
    { id: expect.any(String), status: "failed", completed_at: now },
  ]);
  // A job that did reach the queue can still finish the same analysis.
  const run = await runDestinationAnalysis(rows[0].id, { now });
  expect(run.analysis.status).toBe("completed");
});

it("keeps an analysis waiting when its job is queued despite the error", async () => {
  const { suffix, profile, input } = await seedSingleAnalysisPair();
  const student = await persistAccount(
    makeActor(`synthetic-queued-anyway-${suffix}`, [makeMembership("student")]),
  );
  const now = new Date(`${input.asOf}T12:00:00Z`);
  const saved = await saveStudentContext(student, profile, {}, now);
  if (!saved.ok) throw new Error("Missing synthetic context");
  const queueJob = jobs.enqueue;
  {
    using _enqueue = vi
      .spyOn(jobs, "enqueue")
      .mockImplementationOnce(async (...args) => {
        await queueJob(...args);
        throw new Error("synthetic lost answer");
      });
    await expect(
      requestDestinationAnalysis(student, input, { now }),
    ).rejects.toThrow("synthetic lost answer");
  }
  const row = async () =>
    (
      await sql().query(
        "SELECT status, completed_at FROM engine.analysis WHERE user_id = $1",
        [student.userId],
      )
    ).rows;
  expect(await row()).toEqual([{ status: "queued", completed_at: null }]);
  const handlers = createHandlers({ engineAnalysis: { now } }).filter(
    (handler) => handler.job.name === engineAnalyzeDestinationJob.name,
  );
  expect(await drain(handlers)).toMatchObject({ failed: 0 });
  expect(await row()).toMatchObject([{ status: "completed" }]);
});

it("queues again, once, a recent analysis whose job was lost with the database", async () => {
  const { suffix, profile, input } = await seedSingleAnalysisPair();
  const student = await persistAccount(
    makeActor(`synthetic-stranded-${suffix}`, [makeMembership("student")]),
  );
  const now = new Date(`${input.asOf}T12:00:00Z`);
  const saved = await saveStudentContext(student, profile, {}, now);
  if (!saved.ok) throw new Error("Missing synthetic context");
  // Neither the job nor the `failed` mark got in.
  const lost = await requestDestinationAnalysis(student, input, {
    now,
    enqueueJob: false,
  });
  if (!lost.ok) throw new Error("Missing synthetic analysis");
  const jobsOf = async () =>
    (
      await sql().query<{ n: number }>(
        "SELECT count(*)::int AS n FROM jobs.job WHERE data->>'analysisId' = $1",
        [lost.analysis.id],
      )
    ).rows[0]?.n;
  const after = (minutes: number) => ({
    now: new Date(now.getTime() + minutes * 60_000),
  });

  // The request may still be queueing it, or nobody waits for it any more.
  await requeueStrandedAnalyses(after(5));
  await requeueStrandedAnalyses(after(49 * 60));
  expect(await jobsOf()).toBe(0);
  await requeueStrandedAnalyses(after(11));
  expect(await jobsOf()).toBe(1);
  await requeueStrandedAnalyses(after(12));
  expect(await jobsOf()).toBe(1);

  await runDestinationAnalysis(lost.analysis.id, { now });
  await sql().query("DELETE FROM jobs.job WHERE data->>'analysisId' = $1", [
    lost.analysis.id,
  ]);
  await requeueStrandedAnalyses(after(13));
  expect(await jobsOf()).toBe(0);
});

describe("analyses that need no job any more, or cannot get one", () => {
  afterEach(async () => {
    // Later tests run whatever is queued.
    await sql().query("DELETE FROM jobs.job WHERE name = $1", [
      engineAnalyzeDestinationJob.name,
    ]);
  });

  async function seedStranded(minutes: number[]) {
    const { suffix, profile, input } = await seedSingleAnalysisPair();
    const student = await persistAccount(
      makeActor(`synthetic-stranded-${suffix}`, [makeMembership("student")]),
    );
    const start = new Date(`${input.asOf}T12:00:00Z`).getTime();
    const at = (minute: number) => new Date(start + minute * 60_000);
    const saved = await saveStudentContext(student, profile, {}, at(0));
    if (!saved.ok) throw new Error("Missing synthetic context");
    const ids: string[] = [];
    for (const minute of minutes) {
      const lost = await requestDestinationAnalysis(student, input, {
        now: at(minute),
        enqueueJob: false,
      });
      if (!lost.ok) throw new Error("Missing synthetic analysis");
      ids.push(lost.analysis.id);
    }
    return { student, ids, now: at(60) };
  }
  const stateOf = async (ids: string[]) =>
    (
      await sql().query<{ status: string; jobs: number }>(
        `SELECT a.status, (SELECT count(*)::int FROM jobs.job j
           WHERE j.data->>'analysisId' = a.id::text) AS jobs
         FROM engine.analysis a WHERE a.id = ANY($1::uuid[]) ORDER BY a.created_at`,
        [ids],
      )
    ).rows;

  it("queues only the last of several for the same destination", async () => {
    const { ids, now } = await seedStranded([0, 5]);
    expect((await requeueStrandedAnalyses({ now })).errors).toEqual([]);
    expect(await stateOf(ids)).toEqual([
      { status: "queued", jobs: 0 },
      { status: "queued", jobs: 1 },
    ]);
  });

  it("queues none when a later one already has a result", async () => {
    const { ids, now } = await seedStranded([0, 5]);
    await runDestinationAnalysis(ids[1] as string, { now });
    await requeueStrandedAnalyses({ now });
    expect(await stateOf(ids)).toEqual([
      { status: "queued", jobs: 0 },
      { status: "completed", jobs: 0 },
    ]);
  });

  it("closes as failed, without a job, one whose context is gone", async () => {
    const { student, ids, now } = await seedStranded([0]);
    await sql().query(
      "DELETE FROM mobility.student_context WHERE user_id = $1",
      [student.userId],
    );
    await requeueStrandedAnalyses({ now });
    expect(await stateOf(ids)).toEqual([{ status: "failed", jobs: 0 }]);
  });

  it("goes on with the next when one cannot be queued, and says so", async () => {
    const first = await seedStranded([0]);
    const second = await seedStranded([1]);
    const outage = new Error("synthetic queue outage");
    const real = jobs.enqueue;
    using _enqueue = vi
      .spyOn(jobs, "enqueue")
      .mockImplementation(async (job, payload, options) => {
        if ("analysisId" in payload && payload.analysisId === first.ids[0])
          throw outage;
        return real(job, payload, options);
      });
    const result = await requeueStrandedAnalyses({ now: second.now });
    expect(result.errors).toEqual([outage]);
    expect(result.queued).toBeGreaterThanOrEqual(1);
    expect(await stateOf([...first.ids, ...second.ids])).toEqual([
      { status: "queued", jobs: 0 },
      { status: "queued", jobs: 1 },
    ]);

    // It waits for the next pass instead of being closed as abandoned.
    expect(result.unqueued).toEqual(first.ids);
    const { now } = second;
    for (const unqueued of [result.unqueued, "unknown"] as const) {
      await reconcileAbandonedAnalyses({ now, unqueued });
      expect((await stateOf(first.ids))[0]?.status).toBe("queued");
    }
    _enqueue.mockRestore();
    await requeueStrandedAnalyses({ now });
    expect(await stateOf(first.ids)).toEqual([{ status: "queued", jobs: 1 }]);
  });

  it("closes one without a job that nobody left for the next pass", async () => {
    const { ids, now } = await seedStranded([0]);
    await reconcileAbandonedAnalyses({ now });
    expect(await stateOf(ids)).toEqual([{ status: "failed", jobs: 0 }]);
  });
});

it("adds no result to an analysis whose account is deleted meanwhile", async () => {
  const { suffix, profile, input } = await seedSingleAnalysisPair();
  const student = await persistAccount(
    makeActor(`synthetic-deleted-${suffix}`, [makeMembership("student")]),
  );
  const now = new Date(`${input.asOf}T12:00:00Z`);
  const saved = await saveStudentContext(student, profile, {}, now);
  if (!saved.ok) throw new Error("Missing synthetic context");
  const deleteAccount = () =>
    sql().query('DELETE FROM identity."user" WHERE id = $1', [student.userId]);
  const readEditions = catalog.listCurrentAnalysisEditions;

  const requested = await requestDestinationAnalysis(student, input, {
    now,
    enqueueJob: false,
  });
  if (!requested.ok) throw new Error(requested.error);
  {
    // The context has already been read when the editions are.
    using _editions = vi
      .spyOn(catalog, "listCurrentAnalysisEditions")
      .mockImplementationOnce(async (...args) => {
        await deleteAccount();
        return readEditions(...args);
      });
    await expect(
      runDestinationAnalysis(requested.analysis.id, { now }),
    ).rejects.toThrow(AnalysisContextMissingError);
  }
  expect(await requestDestinationAnalysis(student, input, { now })).toEqual({
    ok: false,
    error: "unauthenticated",
  });

  const { rows } = await sql().query(
    `SELECT status, (SELECT count(*)::int FROM engine.analysis_block b
       WHERE b.analysis_id = a.id) AS blocks
     FROM engine.analysis a WHERE user_id = $1`,
    [student.userId],
  );
  expect(rows).toEqual([{ status: "failed", blocks: 0 }]);
});

it("accepts 499 and 500 editions, rejects 501 after authorization and stops a queued run without retry", async () => {
  const { suffix, profile, input, destination } =
    await seedSingleAnalysisPair();
  const student = await persistAccount(
    makeActor(`synthetic-capacity-${suffix}`, [makeMembership("student")]),
  );
  const now = new Date(`${input.asOf}T12:00:00Z`);
  const saved = await saveStudentContext(student, profile, {}, now);
  if (!saved.ok) throw new Error("Missing synthetic context");
  const options = { now, aiPort: { aiEnabled: true } };
  const grow = (count: number) =>
    addDestinationEditions(sql(), destination.editionId, count);

  await grow(498);
  const below = await requestDestinationAnalysis(student, input, {
    ...options,
    enqueueJob: false,
  });
  if (!below.ok) throw new Error(below.error);
  await grow(1);
  const limit = await requestDestinationAnalysis(student, input, options);
  if (!limit.ok || !limit.jobId)
    throw new Error("Expected a queued analysis at capacity");
  expect(limit.analysis.inputFingerprint).not.toBe(
    below.analysis.inputFingerprint,
  );

  await grow(1);
  using editions = vi.spyOn(catalog, "listCurrentAnalysisEditions");
  const outsideScope = makeActor(student.userId, [
    makeMembership("student", {
      scopeType: "institution",
      scopeId: input.destinationInstitutionId,
    }),
  ]);
  const denied = { ok: false, error: "forbidden" };
  expect(
    await requestDestinationAnalysis(outsideScope, input, options),
  ).toEqual(denied);
  expect(
    await requestDestinationAnalysis(
      student,
      { ...input, ownerUserId: "another-student" },
      options,
    ),
  ).toEqual(denied);
  expect(editions).not.toHaveBeenCalled();

  const counts = async () =>
    (
      await sql().query(
        `SELECT (SELECT count(*) FROM engine.analysis WHERE user_id = $1) AS analyses,
            (SELECT count(*) FROM jobs.job WHERE name = $2) AS jobs`,
        [student.userId, engineAnalyzeDestinationJob.name],
      )
    ).rows[0];
  const before = await counts();
  using fingerprint = vi.spyOn(memory, "computeAnalysisFingerprint");
  using lookup = vi.spyOn(memory, "findReusableAnalysis");
  expect(await requestDestinationAnalysis(student, input, options)).toEqual({
    ok: false,
    error: "analysis_capacity_exceeded",
  });
  expect(await counts()).toEqual(before);

  const handlers = createHandlers({ engineAnalysis: { now } }).filter(
    (handler) => handler.job.name === engineAnalyzeDestinationJob.name,
  );
  expect(await drain(handlers)).toMatchObject({ failed: 0 });
  expect(
    await getJobInfo(engineAnalyzeDestinationJob, limit.jobId),
  ).toMatchObject({
    status: "done",
    retryCount: 0,
  });
  expect(
    await getDestinationAnalysis(student, limit.analysis.id, now),
  ).toMatchObject({
    ok: true,
    analysis: { status: "failed", completedAt: now, blocks: [], doubts: [] },
  });
  expect(await memory.getAnalysisMemory(limit.analysis.id)).toBeNull();
  expect(fingerprint).not.toHaveBeenCalled();
  expect(lookup).not.toHaveBeenCalled();
});

describe("queued analyses that can no longer be run", () => {
  const readContext = mobility.getStudentContextByIdForOwner;

  async function seedQueuedAnalysis() {
    const { suffix, profile, input } = await seedSingleAnalysisPair();
    const student = await persistAccount(
      makeActor(`synthetic-unrunnable-${suffix}`, [makeMembership("student")]),
    );
    const now = new Date(`${input.asOf}T12:00:00Z`);
    const later = (ms: number) => new Date(now.getTime() + ms);
    const saved = await saveStudentContext(student, profile, {}, now);
    if (!saved.ok) throw new Error("Missing synthetic context");
    const requested = await requestDestinationAnalysis(student, input, {
      now: later(1000),
    });
    if (!requested.ok || !requested.jobId)
      throw new Error("Expected a queued analysis");
    let expectedUpdatedAt = saved.context.updatedAt.toISOString();
    const select = async (originCourseIds: string[], at: Date) => {
      const result = await saveStudentOriginCourses(
        student,
        { expectedUpdatedAt, originCourseIds },
        {},
        at,
      );
      if (!result.ok) throw new Error("Cannot change the selection");
      expectedUpdatedAt = result.context.updatedAt.toISOString();
    };
    const finishedAt = later(3000);
    const handler = createHandlers({
      engineAnalysis: { now: finishedAt },
    }).find(({ job }) => job.name === engineAnalyzeDestinationJob.name);
    if (!handler) throw new Error("Missing analysis handler");
    const id = requested.analysis.id;
    return {
      student,
      input,
      later,
      id,
      jobId: requested.jobId,
      handler,
      finishedAt,
      chosen: profile.originCourseIds,
      select,
      deliver: (attempt = 0) =>
        handler.handle({ analysisId: id }, { jobId: randomUUID(), attempt }),
      read: async () => {
        const result = await getDestinationAnalysis(student, id, finishedAt);
        if (!result.ok) throw new Error(result.error);
        return result.analysis;
      },
    };
  }

  it("fails for good, without a result, when the selection was emptied while it waited", async () => {
    const seeded = await seedQueuedAnalysis();
    const { student, input, later, id, jobId, handler, finishedAt } = seeded;
    await seeded.select([], later(2000));

    // With the AI on, a run that got any further would look for a result.
    const active = createHandlers({
      engineAnalysis: {
        now: finishedAt,
        aiPort: createAiPort({
          adapter: new FakeAiAdapter(),
          config: {
            aiEnabled: true,
            monthlyBudgetMicroEur: 1_000_000,
            budgetWarningRatio: 0.8,
          },
        }),
      },
    }).filter(({ job }) => job.name === engineAnalyzeDestinationJob.name);
    using lookup = vi.spyOn(memory, "findReusableAnalysis");
    expect(await drain(active)).toEqual({ completed: 1, failed: 0 });
    expect(lookup).not.toHaveBeenCalled();
    expect(await getJobInfo(engineAnalyzeDestinationJob, jobId)).toMatchObject({
      status: "done",
      retryCount: 0,
    });
    expect(await seeded.read()).toMatchObject({
      status: "failed",
      completedAt: finishedAt,
      blocks: [],
      doubts: [],
    });
    expect(await memory.getAnalysisMemory(id)).toBeNull();

    // Choosing courses again asks for a new analysis instead of this one.
    await seeded.select(seeded.chosen, later(4000));
    const again = await requestDestinationAnalysis(student, input, {
      now: later(5000),
    });
    if (!again.ok) throw new Error(again.error);
    expect(again).toMatchObject({ reused: false, enqueued: true });
    expect(again.analysis.id).not.toBe(id);
    expect(await drain([handler])).toEqual({ completed: 1, failed: 0 });
    expect(
      await getDestinationAnalysis(student, again.analysis.id, later(6000)),
    ).toMatchObject({ ok: true, analysis: { status: "completed" } });
    expect((await seeded.read()).status).toBe("failed");
  });

  it("does not retry an analysis whose context is gone", async () => {
    const { student, id, jobId, handler } = await seedQueuedAnalysis();
    await sql().query('DELETE FROM identity."user" WHERE id = $1', [
      student.userId,
    ]);
    expect(await drain([handler])).toEqual({ completed: 1, failed: 0 });
    expect(await getJobInfo(engineAnalyzeDestinationJob, jobId)).toMatchObject({
      status: "done",
      retryCount: 0,
    });
    const { rows } = await sql().query(
      `SELECT status, (SELECT count(*)::int FROM engine.analysis_block b
         WHERE b.analysis_id = a.id) AS blocks
       FROM engine.analysis a WHERE id = $1`,
      [id],
    );
    expect(rows).toEqual([{ status: "failed", blocks: 0 }]);
  });

  it("keeps the result that another delivery saved before the selection was emptied", async () => {
    const { id, handler, later, finishedAt, select, deliver, read } =
      await seedQueuedAnalysis();
    let stored: Awaited<ReturnType<typeof read>> | undefined;
    {
      // This delivery has started when another one finishes the analysis.
      using _context = vi
        .spyOn(mobility, "getStudentContextByIdForOwner")
        .mockImplementationOnce(async (...args) => {
          await runDestinationAnalysis(id, { now: finishedAt });
          stored = await read();
          await select([], later(4000));
          return readContext(...args);
        });
      await deliver();
    }
    expect(stored).toMatchObject({ status: "completed" });
    expect(stored?.blocks).not.toEqual([]);
    expect(await read()).toEqual(stored);
    // Nor does a delivery that starts once the result is there.
    expect(await drain([handler])).toEqual({ completed: 1, failed: 0 });
    expect(await read()).toEqual(stored);
  });

  it("still retries a passing failure", async () => {
    const { handler, deliver, read } = await seedQueuedAnalysis();
    {
      using _context = vi
        .spyOn(mobility, "getStudentContextByIdForOwner")
        .mockRejectedValueOnce(new Error("synthetic outage"));
      await expect(deliver()).rejects.toThrow("synthetic outage");
    }
    expect((await read()).status).toBe("running");
    expect(await drain([handler])).toEqual({ completed: 1, failed: 0 });
    expect((await read()).status).toBe("completed");
  });
});

it("maps each hexadecimal fixture digit to a distinct letter", () => {
  expect(syntheticSuffix("01234567")).toBe("abcdefgh");
  expect(syntheticSuffix("89abcdef")).toBe("ijklmnop");
});

async function prepareCodeAnalysis(suffix: string) {
  const { input, profile } = await seedSingleAnalysisPair(suffix);
  const student = await persistAccount(
    makeActor(`synthetic-code-${suffix}`, [makeMembership("student")]),
  );
  const now = new Date(`${input.asOf}T12:00:00Z`);
  const saved = await saveStudentContext(student, profile, {}, now);
  if (!saved.ok) throw new Error(`Fixture context failed: ${saved.error}`);

  const adapter = new FakeAiAdapter({
    onGenerateStructured: () => ({ blocks: [] }),
  });
  const aiPort = createAiPort({
    adapter,
    config: {
      aiEnabled: true,
      monthlyBudgetMicroEur: 1_000_000,
      budgetWarningRatio: 0.8,
    },
  });
  const request = await requestDestinationAnalysis(student, input, {
    aiPort,
    now,
    enqueueJob: false,
  });
  if (!request.ok || request.reused)
    throw new Error("Expected a fresh analysis");
  const run = () =>
    runDestinationAnalysis(request.analysis.id, {
      aiPort,
      now,
      academicYear: input.academicYear,
      asOf: input.asOf,
    });
  return { adapter, run };
}

it.each([
  ["00123456", "aabcdefg"],
  ["0012345a", "aabcdefk"],
])(
  "sends both synthetic course codes seeded with %s to analysis",
  async (hex, expected) => {
    const suffix = syntheticSuffix(hex);
    expect(suffix).toBe(expected);
    expect(randomSyntheticSuffix(hex)).toBe(`r${expected}`);
    const { adapter, run } = await prepareCodeAnalysis(suffix);
    const { analysis } = await run();
    expect(analysis).toMatchObject({ status: "completed", isPartial: false });
    expect(adapter.structuredCalls).toHaveLength(1);
    const payload = adapter.structuredCalls[0]?.prompt.userPayload;
    expect(payload).toContain(`origin:ORG-${expected}`);
    expect(payload).toContain(`code: ORG-${expected}`);
    expect(payload).toContain(`destination:DST-${expected}`);
    expect(payload).toContain(`code: DST-${expected}`);
  },
);

it.each(["00123456", "0012345a"])(
  "blocks unencoded course codes containing %s before calling the adapter",
  async (hex) => {
    const { adapter, run } = await prepareCodeAnalysis(hex);
    using estimate = vi.spyOn(adapter, "estimateStructuredMaxCostMicroEur");
    await expect(run()).rejects.toMatchObject({
      code: "AI_PII_DETECTED",
      violations: [
        { kind: "phone", path: "structured_generation.documents[0].label" },
        { kind: "phone", path: "structured_generation.documents[0].content" },
        { kind: "phone", path: "structured_generation.documents[1].label" },
        { kind: "phone", path: "structured_generation.documents[1].content" },
      ],
    });
    expect(estimate).not.toHaveBeenCalled();
    expect(adapter.callCount).toBe(0);
  },
);

it("repeats an analysis made with another candidate order and still opens it", async () => {
  const { suffix, input, profile } = await seedSingleAnalysisPair();
  const { academicYear, asOf } = input;
  const now = new Date(`${asOf}T12:00:00Z`);
  const student = await persistAccount(
    makeActor(`synthetic-order-${suffix}`, [makeMembership("student")]),
  );
  const saved = await saveStudentContext(
    student,
    profile,
    {},
    new Date(now.getTime() - 1),
  );
  if (!saved.ok) throw new Error(`Fixture context failed: ${saved.error}`);
  const adapter = new FakeAiAdapter({
    onGenerateStructured: () => ({ blocks: [] }),
  });
  const aiPort = createAiPort({
    adapter,
    config: {
      aiEnabled: true,
      monthlyBudgetMicroEur: 1_000_000,
      budgetWarningRatio: 0.8,
    },
  });
  const request = () =>
    requestDestinationAnalysis(student, input, {
      aiPort,
      now,
      enqueueJob: false,
    });
  const analyze = async () => {
    const requested = await request();
    if (!requested.ok || requested.reused)
      throw new Error("Expected a fresh analysis");
    const { id } = requested.analysis;
    await runDestinationAnalysis(id, { aiPort, now, academicYear, asOf });
    return id;
  };

  let earlier: string;
  {
    // Stands for the digest of the previous order over the same inputs.
    using _digest = vi
      .spyOn(evaluation, "analysisEvaluationDigest")
      .mockReturnValue("0".repeat(64));
    earlier = await analyze();
    expect(await request()).toMatchObject({
      reused: true,
      analysis: { id: earlier },
    });
  }
  const before = await getDestinationAnalysis(student, earlier, now);
  expect(before).toMatchObject({ ok: true, analysis: { status: "completed" } });

  const current = await analyze();
  expect(current).not.toBe(earlier);
  expect(await getDestinationAnalysis(student, earlier, now)).toEqual(before);
  expect(await request()).toMatchObject({
    reused: true,
    analysis: { id: current },
  });
});

it.each(["i2-06a.v3", "i2-06a.v2", "i2-06a.v1"])(
  "runs a queued %s analysis with the current default prompt and keeps the historical result",
  async (legacyPromptVersion) => {
    const { suffix, origin, destination, input, profile } =
      await seedSingleAnalysisPair();
    const { academicYear, asOf } = input;
    const now = new Date(`${asOf}T12:00:00Z`);
    const student = await persistAccount(
      makeActor(`synthetic-prompt-upgrade-${suffix}`, [
        makeMembership("student"),
      ]),
    );
    const saved = await saveStudentContext(
      student,
      profile,
      {},
      new Date(now.getTime() - 1),
    );
    if (!saved.ok) throw new Error(`Fixture context failed: ${saved.error}`);

    const adapter = new FakeAiAdapter({
      onGenerateStructured: () => ({
        blocks: [
          {
            originCourseEditionIds: [origin.editionId],
            destinationCourseEditionIds: [destination.editionId],
            proposedStatus: "recomendada",
            claims: [origin.contentsFragment, destination.contentsFragment].map(
              (fragment) => ({
                fragmentId: fragment.id,
                quotedText: fragment.text,
                rationale: "Coinciden los contenidos de recorrido de grafos.",
              }),
            ),
          },
        ],
      }),
    });
    const aiPort = createAiPort({
      adapter,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    });
    const requestOptions = { aiPort, now };
    const workerOptions = { aiPort, now, academicYear, asOf };
    const queued = await requestDestinationAnalysis(student, input, {
      ...requestOptions,
      promptVersion: legacyPromptVersion,
    });
    if (!queued.ok || !queued.jobId) throw new Error("Missing queued job");
    expect(queued).toMatchObject({
      reused: false,
      enqueued: true,
      analysis: { status: "queued", promptVersion: legacyPromptVersion },
    });

    // Complete a matching analysis under the old prompt before dispatching the job.
    const historical = await requestDestinationAnalysis(student, input, {
      ...requestOptions,
      enqueueJob: false,
      promptVersion: legacyPromptVersion,
    });
    if (!historical.ok || historical.reused)
      throw new Error("Expected a fresh historical analysis");
    const historicalId = historical.analysis.id;
    const legacy = await runDestinationAnalysis(historicalId, {
      ...workerOptions,
      promptVersion: legacyPromptVersion,
    });
    expect(legacy.analysis).toMatchObject({
      status: "completed",
      isPartial: false,
      promptVersion: legacyPromptVersion,
    });
    expect(legacy.analysis.blocks).toHaveLength(1);
    expect(adapter.structuredCalls).toMatchObject([
      { schemaVersion: legacyPromptVersion },
    ]);
    const legacyMemory = await memory.getAnalysisMemory(historicalId);
    expect(legacyMemory).toMatchObject({
      inputFingerprint: queued.analysis.inputFingerprint,
      reviewStatus: "current",
      isPartial: false,
    });
    const legacyDetail = await getDestinationAnalysis(
      student,
      historicalId,
      now,
    );
    expect(legacyDetail.ok).toBe(true);

    const handlers = createHandlers({ engineAnalysis: workerOptions }).filter(
      (handler) => handler.job.name === "engine.analyze_destination",
    );
    const completedJobIds: string[] = [];
    const drained = await drain(handlers, {
      maxJobs: 10,
      onJobDone(event) {
        if (event.outcome === "completed") completedJobIds.push(event.jobId);
      },
    });
    expect(drained.failed).toBe(0);
    expect(completedJobIds).toContain(queued.jobId);

    const worked = await getDestinationAnalysis(
      student,
      queued.analysis.id,
      now,
    );
    expect(worked).toMatchObject({
      ok: true,
      analysis: {
        status: "completed",
        isPartial: false,
        promptVersion: "i2-06a.v4",
        // The row identifies the original request, including its legacy prompt.
        inputFingerprint: queued.analysis.inputFingerprint,
      },
    });
    // The eligibility key, on the other hand, must match a fresh v4 request.
    // Bypass reuse for this control without dispatching another job.
    const fresh = await requestDestinationAnalysis(student, input, {
      now,
      enqueueJob: false,
      aiPort: { aiEnabled: false },
    });
    if (!fresh.ok || fresh.reused) throw new Error("Missing fresh v4 request");
    expect(fresh.analysis.promptVersion).toBe("i2-06a.v4");
    expect(fresh.analysis.inputFingerprint).not.toBe(
      queued.analysis.inputFingerprint,
    );
    expect(await memory.getAnalysisMemory(queued.analysis.id)).toMatchObject({
      inputFingerprint: fresh.analysis.inputFingerprint,
      isPartial: false,
      reviewStatus: "current",
    });
    expect(adapter.structuredCalls).toMatchObject([
      { schemaVersion: legacyPromptVersion },
      { schemaVersion: "i2-06a.v4" },
    ]);

    const repeated = await requestDestinationAnalysis(
      student,
      input,
      requestOptions,
    );
    expect(repeated).toMatchObject({
      ok: true,
      reused: true,
      enqueued: false,
      analysis: { id: queued.analysis.id, promptVersion: "i2-06a.v4" },
    });
    expect(adapter.structuredCalls).toHaveLength(2);
    expect(await getDestinationAnalysis(student, historicalId, now)).toEqual(
      legacyDetail,
    );
    expect(await memory.getAnalysisMemory(historicalId)).toEqual(legacyMemory);
  },
);

it("uses the current declared language in request and worker memory reuse", async () => {
  const { suffix, origin, destination, input, profile } =
    await seedSingleAnalysisPair();
  const { academicYear, asOf } = input;
  const now = new Date(`${asOf}T12:00:00Z`);
  const afterEdit = new Date(now.getTime() + 1_000);
  const ruleId = await requireSavedId(
    saveRule(
      null,
      {
        institutionId: profile.institutionId,
        centreId: null,
        degreeId: profile.degreeId,
        studyPlanId: null,
        type: "language",
        status: "published",
        params: { evidence: "declared_or_accredited", match: "any" },
        validFrom: "2026-01-01",
        validUntil: null,
        sourceUrl: sourceMeta.sourceUrl,
        sourceQuote:
          "El idioma de docencia debe constar como declarado o acreditado.",
      },
      teamActorId,
    ),
  );

  const student = await persistAccount(
    makeActor(`synthetic-memory-${suffix}`, [makeMembership("student")]),
  );
  const saved = await saveStudentContext(student, profile, {}, now);
  if (!saved.ok) throw new Error(`Fixture context failed: ${saved.error}`);

  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const adapter = new FakeAiAdapter({
    async onGenerateStructured() {
      entered.resolve();
      await release.promise;
      return {
        blocks: [
          {
            originCourseEditionIds: [origin.editionId],
            destinationCourseEditionIds: [destination.editionId],
            proposedStatus: "recomendada",
            claims: [
              {
                fragmentId: destination.contentsFragment.id,
                quotedText: "Graph traversal and greedy algorithms.",
                rationale: "Coinciden los contenidos de recorrido de grafos.",
              },
            ],
          },
        ],
      };
    },
  });
  const aiPort = createAiPort({
    adapter,
    config: {
      aiEnabled: true,
      monthlyBudgetMicroEur: 1_000_000,
      budgetWarningRatio: 0.8,
    },
  });
  const workerOptions = { aiPort, now: afterEdit, academicYear, asOf };
  const original = await requestDestinationAnalysis(student, input, {
    aiPort,
    now,
    enqueueJob: false,
  });
  if (!original.ok)
    throw new Error(`Baseline request failed: ${original.error}`);
  const originalRun = runDestinationAnalysis(original.analysis.id, {
    ...workerOptions,
    now,
  });
  // Release the adapter on test failure as well, so no work remains pending.
  let queued: Awaited<ReturnType<typeof requestDestinationAnalysis>>;
  try {
    await Promise.race([
      entered.promise,
      originalRun.then(() => {
        throw new Error("The English fixture never reached the fake adapter");
      }),
    ]);
    const updated = await saveStudentContext(
      student,
      {
        ...profile,
        languages: ["Español"],
        expectedUpdatedAt: saved.context.updatedAt.toISOString(),
      },
      {},
      afterEdit,
    );
    if (!updated.ok) throw new Error(`Fixture update failed: ${updated.error}`);
    expect(updated.context.id).toBe(saved.context.id);
    expect(updated.context.languages).toEqual(["Español"]);
    queued = await requestDestinationAnalysis(student, input, {
      aiPort,
      now: afterEdit,
    });
    if (!queued.ok) throw new Error(`Worker request failed: ${queued.error}`);
    expect(queued).toMatchObject({
      reused: false,
      enqueued: true,
      analysis: { status: "queued" },
    });
  } finally {
    release.resolve();
    await originalRun;
  }

  const baseline = (await originalRun).analysis;
  expect(baseline.isPartial).toBe(false);
  expect(baseline.blocks).toMatchObject([
    {
      destinationCourseEditionIds: [destination.editionId],
      ruleVerdicts: expect.arrayContaining([
        expect.objectContaining({
          ruleId,
          type: "language",
          verdict: "cumple",
        }),
      ]),
    },
  ]);

  // Another owner must never receive the first student's language verdict.
  const peer = await persistAccount(
    makeActor(`synthetic-peer-${suffix}`, [makeMembership("student")]),
  );
  const peerContext = await saveStudentContext(
    peer,
    { ...profile, languages: ["Español"] },
    {},
    afterEdit,
  );
  if (!peerContext.ok) throw new Error("Expected a second student context");
  const peerRequest = await requestDestinationAnalysis(peer, input, {
    aiPort,
    now: afterEdit,
    enqueueJob: false,
  });
  expect(peerRequest).toMatchObject({
    ok: true,
    reused: false,
    analysis: { status: "queued", blocks: [] },
  });
  expect(await getDestinationAnalysis(peer, baseline.id, afterEdit)).toEqual({
    ok: false,
    error: "forbidden",
  });
  // An isolated memory key exercises the full Spanish calculation as a control.
  const promptVersion = "analysis-memory-language-control";
  const control = await requestDestinationAnalysis(student, input, {
    aiPort,
    now: afterEdit,
    enqueueJob: false,
    promptVersion,
  });
  if (!control.ok || control.reused)
    throw new Error("Expected a fresh control");
  const computed = await runDestinationAnalysis(
    control.analysis.id,
    workerOptions,
  );
  expect(computed.reused).toBe(false);
  expect(computed.analysis.isPartial).toBe(false);
  expect(computed.analysis.blocks).toEqual([]);
  expect(computed.analysis.doubts.map((doubt) => doubt.code)).toContain(
    "no_eligible_candidates",
  );
  expect(adapter.callCount).toBe(1);

  const repeated = await requestDestinationAnalysis(student, input, {
    aiPort,
    now: afterEdit,
    enqueueJob: false,
  });
  if (!repeated.ok)
    throw new Error(`Repeated request failed: ${repeated.error}`);

  const handlers = createHandlers({ engineAnalysis: workerOptions }).filter(
    (handler) => handler.job.name === "engine.analyze_destination",
  );
  const completedJobIds: string[] = [];
  const drained = await drain(handlers, {
    maxJobs: 10,
    onJobDone(event) {
      if (event.outcome === "completed") completedJobIds.push(event.jobId);
    },
  });
  expect(drained.failed).toBe(0);
  expect(completedJobIds).toContain(queued.jobId);
  const worked = await getDestinationAnalysis(
    student,
    queued.analysis.id,
    afterEdit,
  );
  if (!worked.ok) throw new Error(`Worked analysis failed: ${worked.error}`);
  expect(worked.analysis.status).toBe("completed");

  // Both entry points must respect the same change to the authorized context.
  expect
    .soft(repeated.reused, "request reused the previous-language analysis")
    .toBe(false);
  expect.soft(repeated.analysis.blocks).toEqual(computed.analysis.blocks);
  expect(worked.analysis.blocks).toEqual(computed.analysis.blocks);
  expect(worked.analysis.doubts.map((doubt) => doubt.code)).toContain(
    "no_eligible_candidates",
  );
});

it("keeps an in-flight analysis for review when its edition is superseded", async () => {
  const {
    suffix,
    origin,
    originFields,
    destination,
    destinationFields,
    input,
    profile,
  } = await seedSingleAnalysisPair();
  const { academicYear, asOf } = input;
  const now = new Date(`${asOf}T12:00:00Z`);
  const student = await persistAccount(
    makeActor(`synthetic-supersession-${suffix}`, [makeMembership("student")]),
  );
  const saved = await saveStudentContext(student, profile, {}, now);
  if (!saved.ok) throw new Error(`Fixture context failed: ${saved.error}`);

  const successor = await seedCourseDraft({
    ...destinationFields,
    credits: "7 ECTS",
  });
  const otherSuccessor = await seedCourseDraft({
    ...originFields,
    credits: "8 ECTS",
  });
  const controlPrompt = "edition-supersession-control";
  const overlapPrompt = "edition-supersession-overlap";
  const entered = Promise.withResolvers<string>();
  const release = Promise.withResolvers<void>();
  const claim = {
    fragmentId: destination.contentsFragment.id,
    quotedText: destinationFields.contents,
    rationale: "Coinciden los contenidos de recorrido de grafos.",
  };
  const adapter = new FakeAiAdapter({
    async onGenerateStructured({ prompt, schemaVersion }) {
      if (schemaVersion === overlapPrompt) {
        entered.resolve(prompt.userPayload);
        await release.promise;
      }
      return {
        blocks: [
          {
            originCourseEditionIds: [origin.editionId],
            destinationCourseEditionIds: [destination.editionId],
            proposedStatus: "recomendada",
            claims: [claim],
          },
        ],
      };
    },
  });
  const aiPort = createAiPort({
    adapter,
    config: {
      aiEnabled: true,
      monthlyBudgetMicroEur: 1_000_000,
      budgetWarningRatio: 0.8,
    },
  });
  const workerOptions = { aiPort, now, academicYear, asOf };

  async function queueAnalysis(promptVersion: string) {
    const requested = await requestDestinationAnalysis(student, input, {
      aiPort,
      now,
      enqueueJob: false,
      promptVersion,
    });
    if (!requested.ok || requested.reused) {
      throw new Error(`Expected a fresh analysis for ${promptVersion}`);
    }
    expect(requested.analysis.status).toBe("queued");
    return requested.analysis.id;
  }

  const controlId = await queueAnalysis(controlPrompt);
  await runDestinationAnalysis(controlId, workerOptions);
  expect(await memory.getAnalysisMemory(controlId)).toMatchObject({
    reviewStatus: "current",
    isPartial: false,
  });

  const overlapId = await queueAnalysis(overlapPrompt);
  const running = runDestinationAnalysis(overlapId, workerOptions);
  const change = {
    kind: "course_edition_superseded",
    previousVersionId: destination.editionId,
    newVersionId: successor.draftId,
  };
  const originChange = {
    kind: "course_edition_superseded",
    previousVersionId: origin.editionId,
    newVersionId: otherSuccessor.draftId,
  };
  const both = expect.arrayContaining([
    expect.objectContaining(change),
    expect.objectContaining(originChange),
  ]);

  try {
    const payload = await Promise.race([
      entered.promise,
      running.then(() => {
        throw new Error(
          "The in-flight analysis never reached the fake adapter",
        );
      }),
    ]);
    expect(payload).toContain(destination.editionId);
    expect(payload).not.toContain(successor.draftId);
    expect(await memory.getAnalysisMemory(overlapId)).toBeNull();

    const peer = await persistAccount(
      makeActor(`synthetic-supersession-peer-${suffix}`, [
        makeMembership("student"),
      ]),
    );
    expect((await saveStudentContext(peer, profile, {}, now)).ok).toBe(true);
    // Let publication also win after a memory hit but just before the clone.
    const check = catalog.lockAndFindEditionReplacements;
    using checks = vi.spyOn(catalog, "lockAndFindEditionReplacements");
    checks.mockImplementationOnce(async (...args) => {
      const published = await getDb().transaction(async (tx) => {
        await tx.execute("set local lock_timeout = '5s'");
        return publishCourseEdition(successor.draftId, teamActorId, tx, {
          onEditionSuperseded: async (event, publicationTx) => {
            await memory.markCourseEditionSuperseded(event, publicationTx);
          },
        });
      });
      expect(published).toMatchObject({
        changed: true,
        edition: {
          id: successor.draftId,
          supersedesEditionId: destination.editionId,
        },
      });
      return check(...args);
    });
    const peerRequest = await requestDestinationAnalysis(peer, input, {
      aiPort,
      now,
      enqueueJob: false,
      promptVersion: controlPrompt,
    });
    expect(checks).toHaveBeenCalledOnce();
    expect(peerRequest).toMatchObject({
      ok: true,
      reused: false,
      analysis: { status: "queued", blocks: [], userId: peer.userId },
    });
    const firstMark = (await memory.getAnalysisMemory(controlId))
      ?.markedForReviewAt;
    expect(firstMark).toBeInstanceOf(Date);
    const second = await publishCourseEdition(
      otherSuccessor.draftId,
      teamActorId,
      getDb(),
      {
        onEditionSuperseded: async (event, tx) => {
          await memory.markCourseEditionSuperseded(event, tx);
        },
      },
    );
    expect(second.changed).toBe(true);
    const control = await getDestinationAnalysis(student, controlId, now);
    expect(
      (await memory.getAnalysisMemory(controlId))?.markedForReviewAt,
    ).toEqual(firstMark);
    expect.soft(control).toMatchObject({
      ok: true,
      analysis: { status: "needs_review", changes: both },
    });
  } finally {
    release.resolve();
    await running;
  }

  const result = await getDestinationAnalysis(student, overlapId, now);
  if (!result.ok) throw new Error(`Analysis read failed: ${result.error}`);
  expect(adapter.structuredCalls).toHaveLength(2);
  expect(result.analysis).toMatchObject({
    isPartial: false,
    inputEditionIds: [origin.editionId, destination.editionId].sort(),
    blocks: [
      { destinationCourseEditionIds: [destination.editionId], claims: [claim] },
    ],
  });
  expect.soft(await memory.getAnalysisMemory(overlapId)).toMatchObject({
    reviewStatus: "needs_review",
    needsReviewReason: change.kind,
  });
  expect.soft(result.analysis.status).toBe("needs_review");
  expect.soft(result.analysis.changes).toEqual(both);
  expect((await running).analysis.status).toBe("needs_review");
  expect(await runDestinationAnalysis(overlapId, workerOptions)).toMatchObject({
    alreadyCompleted: true,
    analysis: { status: "needs_review" },
  });
  expect(await memory.listInvalidationEvents(overlapId)).toHaveLength(2);
});

it("keeps an in-flight analysis for review when its rule is superseded", async () => {
  const { suffix, origin, destination, input, profile, destinationFields } =
    await seedSingleAnalysisPair();
  const { academicYear, asOf } = input;
  const now = new Date(`${asOf}T12:00:00Z`);
  const student = await persistAccount(
    makeActor(`synthetic-rule-supersession-${suffix}`, [
      makeMembership("student"),
    ]),
  );
  const saved = await saveStudentContext(student, profile, {}, now);
  if (!saved.ok) throw new Error(`Fixture context failed: ${saved.error}`);

  const ruleV1Quote =
    "El idioma de docencia debe constar como declarado o acreditado.";
  const ruleV1Id = await requireSavedId(
    saveRule(
      null,
      {
        institutionId: profile.institutionId,
        centreId: null,
        degreeId: profile.degreeId,
        studyPlanId: null,
        type: "language",
        status: "published",
        params: { evidence: "declared_or_accredited", match: "any" },
        validFrom: "2026-01-01",
        validUntil: null,
        ...sourceMeta,
        sourceQuote: ruleV1Quote,
      },
      teamActorId,
    ),
  );

  const overlapPrompt = "rule-supersession-overlap";
  const entered = Promise.withResolvers<string>();
  const release = Promise.withResolvers<void>();
  const claim = {
    fragmentId: destination.contentsFragment.id,
    quotedText: destinationFields.contents,
    rationale: "Coinciden los contenidos de recorrido de grafos.",
  };
  const adapter = new FakeAiAdapter({
    async onGenerateStructured({ prompt, schemaVersion }) {
      if (schemaVersion === overlapPrompt) {
        entered.resolve(prompt.userPayload);
        await release.promise;
      }
      return {
        blocks: [
          {
            originCourseEditionIds: [origin.editionId],
            destinationCourseEditionIds: [destination.editionId],
            proposedStatus: "recomendada",
            claims: [claim],
          },
        ],
      };
    },
  });
  const aiPort = createAiPort({
    adapter,
    config: {
      aiEnabled: true,
      monthlyBudgetMicroEur: 1_000_000,
      budgetWarningRatio: 0.8,
    },
  });
  const workerOptions = { aiPort, now, academicYear, asOf };

  async function queueAnalysis(promptVersion: string) {
    const requested = await requestDestinationAnalysis(student, input, {
      aiPort,
      now,
      enqueueJob: false,
      promptVersion,
    });
    if (!requested.ok || requested.reused) {
      throw new Error(`Expected a fresh analysis for ${promptVersion}`);
    }
    expect(requested.analysis.status).toBe("queued");
    return requested.analysis.id;
  }

  const controlId = await queueAnalysis("rule-supersession-control");
  const control = await runDestinationAnalysis(controlId, workerOptions);
  expect(control.analysis).toMatchObject({
    status: "completed",
    isPartial: false,
  });
  expect(await memory.getAnalysisMemory(controlId)).toMatchObject({
    reviewStatus: "current",
  });

  const overlapId = await queueAnalysis(overlapPrompt);
  const running = runDestinationAnalysis(overlapId, workerOptions);
  let ruleV2Id: string;
  try {
    const payload = await Promise.race([
      entered.promise,
      running.then(() => {
        throw new Error(
          "The in-flight analysis never reached the fake adapter",
        );
      }),
    ]);
    expect(payload).toContain(`ruleId: ${ruleV1Id}`);
    expect(payload).toContain(ruleV1Quote);
    expect(await memory.getAnalysisMemory(overlapId)).toBeNull();

    ruleV2Id = await requireSavedId(
      saveRule(
        ruleV1Id,
        {
          type: "language",
          status: "published",
          params: { evidence: "accredited", match: "any" },
          validFrom: "2026-10-01",
          validUntil: null,
          ...sourceMeta,
          sourceQuote: "El idioma de docencia debe constar como acreditado.",
        },
        teamActorId,
        {
          onRuleVersionPublished: async (event, tx) => {
            await memory.markRuleVersionPublished(event, tx);
          },
        },
      ),
    );
    expect(await memory.getAnalysisMemory(controlId)).toMatchObject({
      reviewStatus: "needs_review",
      needsReviewReason: "rule_version_published",
    });
  } finally {
    release.resolve();
    await running;
  }

  const change = {
    triggerKind: "rule_version_published",
    previousVersionId: ruleV1Id,
    newVersionId: ruleV2Id,
  };
  expect(await memory.listInvalidationEvents(controlId)).toMatchObject([
    change,
  ]);

  // Check late registration before replaying the publication event.
  expect(await memory.getAnalysisMemory(overlapId)).toMatchObject({
    reviewStatus: "needs_review",
    needsReviewReason: change.triggerKind,
  });
  const changes = await memory.listInvalidationEvents(overlapId);
  expect(changes).toMatchObject([change]);

  const event = {
    previousRuleId: ruleV1Id,
    newRuleId: ruleV2Id,
    actorUserId: teamActorId,
  };
  await memory.markRuleVersionPublished(event);
  await memory.markRuleVersionPublished(event);
  expect(await memory.listInvalidationEvents(overlapId)).toEqual(changes);

  const result = await getDestinationAnalysis(student, overlapId, now);
  expect(result).toMatchObject({
    ok: true,
    analysis: {
      status: "needs_review",
      isPartial: false,
      changes: [
        {
          kind: change.triggerKind,
          previousVersionId: ruleV1Id,
          newVersionId: ruleV2Id,
        },
      ],
      blocks: [
        {
          claims: [claim],
          ruleVerdicts: expect.arrayContaining([
            expect.objectContaining({
              ruleId: ruleV1Id,
              type: "language",
              verdict: "cumple",
              sourceUrl: sourceMeta.sourceUrl,
              sourceQuote: ruleV1Quote,
            }),
          ]),
        },
      ],
    },
  });
  const dependencies = await memory.listAnalysisDependencies(overlapId);
  expect(
    dependencies
      .filter(({ dependencyKind }) => dependencyKind === "rule")
      .map(({ dependencyId }) => dependencyId),
  ).toEqual([ruleV1Id]);
});

async function seedRuleTransition() {
  const { suffix, profile, input, destinationFields, destination, origin } =
    await seedSingleAnalysisPair();
  const now = new Date(`${input.asOf}T12:00:00Z`);
  const student = await persistAccount(
    makeActor(`synthetic-rule-${suffix}`, [makeMembership("student")]),
  );
  const peer = await persistAccount(
    makeActor(`synthetic-peer-${suffix}`, [makeMembership("student")]),
  );
  for (const owner of [student, peer]) {
    expect(
      (
        await saveStudentContext(
          owner,
          profile,
          {},
          new Date(now.getTime() - 1),
        )
      ).ok,
    ).toBe(true);
  }
  const fields = {
    ...sourceMeta,
    type: "language",
    params: { evidence: "declared_or_accredited", match: "any" },
    validFrom: "2026-01-01",
    status: "published",
    institutionId: profile.institutionId,
    degreeId: profile.degreeId,
    studyPlanId: profile.studyPlanId,
  };
  const id = await requireSavedId(saveRule(null, fields, teamActorId));
  const options = {
    now,
    asOf: input.asOf,
    enqueueJob: false,
    aiPort: createAiPort({
      adapter: new FakeAiAdapter({
        onGenerateStructured: async () => ({
          blocks: [
            {
              originCourseEditionIds: [origin.editionId],
              destinationCourseEditionIds: [destination.editionId],
              proposedStatus: "recomendada",
              claims: [
                {
                  fragmentId: destination.contentsFragment.id,
                  quotedText: destinationFields.contents,
                  rationale: "Coinciden los ejercicios de grafos.",
                },
              ],
            },
          ],
        }),
      }),
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    }),
  };
  const request = await requestDestinationAnalysis(student, input, options);
  if (!request.ok || request.reused) throw new Error("Missing fresh analysis");
  return {
    student,
    peer,
    input,
    options,
    id,
    fields,
    analysisId: request.analysis.id,
  };
}

it("reuses the evidence with a new date after restoring the same selection (D20)", async () => {
  const { student, peer, input, options, analysisId } =
    await seedRuleTransition();
  await runDestinationAnalysis(analysisId, options);
  const original = await getDestinationAnalysis(
    student,
    analysisId,
    options.now,
  );
  const saved = await getStudentContext(student);
  if (!original.ok || !saved.ok || !saved.context)
    throw new Error("Missing fixture");
  const later = (ms: number) => new Date(options.now.getTime() + ms);
  const empty = await saveStudentOriginCourses(
    student,
    {
      expectedUpdatedAt: saved.context.updatedAt.toISOString(),
      originCourseIds: [],
    },
    {},
    later(1000),
  );
  if (!empty.ok) throw new Error("Cannot clear selection");
  const restored = await saveStudentOriginCourses(
    student,
    {
      expectedUpdatedAt: empty.context.updatedAt.toISOString(),
      originCourseIds: saved.context.originCourseIds,
    },
    {},
    later(2000),
  );
  if (!restored.ok) throw new Error("Cannot restore selection");
  const request = () =>
    requestDestinationAnalysis(student, input, {
      ...options,
      now: later(3000),
    });
  const refreshed = await request();
  if (!refreshed.ok || !refreshed.reused)
    throw new Error("Expected immediate reuse");
  expect(refreshed.enqueued).toBe(false);
  expect(refreshed.analysis.id).not.toBe(analysisId);
  expect(refreshed.analysis.createdAt.getTime()).toBeGreaterThan(
    restored.context.updatedAt.getTime(),
  );
  const detail = await getDestinationAnalysis(
    student,
    refreshed.analysis.id,
    later(3000),
  );
  if (!detail.ok) throw new Error("Missing reused detail");
  expect(detail.analysis.inputEditionIds?.toSorted()).toEqual(
    original.analysis.inputEditionIds?.toSorted(),
  );
  expect(detail.analysis.blocks[0]?.claims.map((c) => c.quotedText)).toEqual(
    original.analysis.blocks[0]?.claims.map((c) => c.quotedText),
  );
  expect(await request()).toMatchObject({
    reused: true,
    analysis: { id: refreshed.analysis.id },
  });
  expect(
    await getDestinationAnalysis(student, analysisId, later(3000)),
  ).toEqual(original);
  expect(
    await getDestinationAnalysis(peer, refreshed.analysis.id, later(3000)),
  ).toEqual({ ok: false, error: "forbidden" });
});

it.each(["owner", "peer"] as const)(
  "rechecks a %s hit against a concurrent rule replacement before returning or copying it",
  async (who) => {
    const { student, peer, input, options, id, fields, analysisId } =
      await seedRuleTransition();
    expect(
      (await runDestinationAnalysis(analysisId, options)).analysis.isPartial,
    ).toBe(false);
    const originalCheck = institutions.lockAndFindRuleReplacements;
    using check = vi.spyOn(institutions, "lockAndFindRuleReplacements");
    check.mockImplementationOnce(async (...args) => {
      // The dependency fence must also work if the optional invalidation hook
      // has not yet been consumed.
      await requireSavedId(
        saveRule(id, { ...fields, validFrom: input.asOf }, teamActorId),
      );
      return originalCheck(...args);
    });
    const result = await requestDestinationAnalysis(
      who === "owner" ? student : peer,
      input,
      options,
    );
    expect(check).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      ok: true,
      reused: false,
      analysis: { status: "queued" },
    });
  },
);

it("keeps a future rule inactive until its UTC date and reconciles only authorized analysis reads", async () => {
  const { student, peer, input, options, id, fields, analysisId } =
    await seedRuleTransition();
  const tomorrow = "2026-10-16";
  const then = new Date(`${tomorrow}T00:00:00Z`);
  const successor = await requireSavedId(
    saveRule(
      id,
      {
        ...fields,
        validFrom: tomorrow,
        validUntil: tomorrow,
      },
      teamActorId,
    ),
  );
  const independentlyUsed = await requireSavedId(
    saveRule(
      null,
      {
        ...fields,
        studyPlanId: null,
      },
      teamActorId,
    ),
  );
  const late = new Date("2026-10-17T00:00:00Z");
  const completed = await runDestinationAnalysis(analysisId, options);
  expect(completed.analysis.status).toBe("completed");
  const mine = await requestDestinationAnalysis(student, input, options);
  expect(mine).toMatchObject({
    ok: true,
    reused: true,
    analysis: { id: analysisId },
  });
  const copy = await requestDestinationAnalysis(peer, input, options);
  if (!copy.ok || !copy.reused)
    throw new Error("Expected an isolated reusable copy");
  const cloneId = copy.analysis.id;
  expect(cloneId).not.toBe(analysisId);
  expect(
    await getDestinationAnalysis(
      student,
      analysisId,
      new Date(then.getTime() - 1),
    ),
  ).toMatchObject({
    ok: true,
    analysis: { status: "completed", changes: [] },
  });
  expect(await getDestinationAnalysis(peer, analysisId, then)).toEqual({
    ok: false,
    error: "forbidden",
  });
  expect(
    await listDestinationAnalyses(peer, { ownerUserId: student.userId }, then),
  ).toEqual({ ok: false, error: "forbidden" });
  expect(await memory.listInvalidationEvents(analysisId)).toHaveLength(0);
  expect(await listDestinationAnalyses(student, {}, then)).toMatchObject({
    ok: true,
    analyses: [{ id: analysisId, status: "needs_review" }],
  });
  expect((await memory.getAnalysisMemory(cloneId))?.reviewStatus).toBe(
    "current",
  );
  const change = {
    kind: "rule_version_published",
    previousVersionId: id,
    newVersionId: successor,
  };
  for (const [actor, target] of [
    [student, analysisId],
    [peer, cloneId],
  ] as const) {
    // Expiring the successor cannot revive the superseded version.
    const reloaded = await Promise.all(
      [0, 1].map(() => getDestinationAnalysis(actor, target, late)),
    );
    for (const detail of reloaded)
      expect(detail).toMatchObject({
        ok: true,
        analysis: { status: "needs_review", changes: [change] },
      });
    const used = await memory.listAnalysisDependencies(target);
    expect(
      used
        .filter((d) => d.dependencyKind === "rule")
        .map((d) => d.dependencyId)
        .sort(),
    ).toEqual([id, independentlyUsed].sort());
    expect(await memory.listInvalidationEvents(target)).toHaveLength(1);
  }
});

it("prevents a rule publisher from missing an analysis that is registering its dependencies", async () => {
  const { options, analysisId, id, fields, input } = await seedRuleTransition();
  const register = memory.registerAnalysisMemory;
  const entered = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  using registrations = vi.spyOn(memory, "registerAnalysisMemory");
  registrations.mockImplementationOnce(async (data, tx) => {
    if (!tx) throw new Error("Missing registration transaction");
    const result = await tx.execute("select pg_backend_pid() as pid");
    entered.resolve(Number(result.rows[0]?.pid));
    await release.promise;
    return register(data, tx);
  });
  const running = runDestinationAnalysis(analysisId, options);
  const publisher = async () =>
    requireSavedId(
      saveRule(
        id,
        {
          ...fields,
          validFrom: input.asOf,
        },
        teamActorId,
        {
          onRuleVersionPublished: async (event, tx) => {
            await memory.markRuleVersionPublished(event, tx);
          },
        },
      ),
    );
  let published: Promise<string> | undefined;
  try {
    const pid = await Promise.race([
      entered.promise,
      running.then(() => {
        throw new Error("Expected an open registration transaction");
      }),
    ]);
    published = publisher();
    await Promise.race([
      published.then(() => {
        throw new Error("Publication raced past registration");
      }),
      expect
        .poll(
          async () => {
            const { rows } = await sql().query(
              `select pid from pg_stat_activity where datname = current_database()
           and wait_event_type = 'Lock' and wait_event = 'advisory'
           and $1::integer = any(pg_blocking_pids(pid))`,
              [pid],
            );
            return rows.length;
          },
          { timeout: 5000 },
        )
        .toBe(1),
    ]);
  } finally {
    release.resolve();
    await Promise.allSettled([running, published]);
  }
  expect((await running).analysis.status).toBe("completed");
  const successor = await published;
  expect(successor).toBeTruthy();
  expect((await memory.getAnalysisMemory(analysisId))?.reviewStatus).toBe(
    "needs_review",
  );
  expect(await memory.listInvalidationEvents(analysisId)).toMatchObject([
    { previousVersionId: id, newVersionId: successor },
  ]);
});

it("recomputes a worker hit invalidated by a new rule before persisting a copy", async () => {
  const { student, peer, input, options, analysisId, id, fields } =
    await seedRuleTransition();
  const queued = await requestDestinationAnalysis(peer, input, options);
  if (!queued.ok || queued.reused)
    throw new Error("Expected queued peer analysis");
  expect(
    (await runDestinationAnalysis(analysisId, options)).analysis.isPartial,
  ).toBe(false);
  const lock = institutions.lockAndFindRuleReplacements;
  using check = vi.spyOn(institutions, "lockAndFindRuleReplacements");
  let successor: string | undefined;
  check.mockImplementationOnce(async (...args) => {
    successor = await requireSavedId(
      saveRule(
        id,
        {
          ...fields,
          validFrom: input.asOf,
          sourceQuote: "El idioma requiere acreditación verificable.",
          params: { evidence: "accredited", match: "any" },
        },
        teamActorId,
        {
          onRuleVersionPublished: async (event, tx) => {
            await memory.markRuleVersionPublished(event, tx);
          },
        },
      ),
    );
    return lock(...args);
  });
  const current = await runDestinationAnalysis(queued.analysis.id, options);
  expect(current.reused).toBe(false);
  expect(current.analysis.status).toBe("completed");
  expect(current.analysis.userId).not.toBe(student.userId);
  expect(successor).toBeTruthy();
  expect(
    (await memory.listAnalysisDependencies(queued.analysis.id))
      .filter((d) => d.dependencyKind === "rule")
      .map((d) => d.dependencyId),
  ).toEqual([successor]);
  expect((await memory.getAnalysisMemory(analysisId))?.reviewStatus).toBe(
    "needs_review",
  );
  expect(await memory.listInvalidationEvents(queued.analysis.id)).toEqual([]);
});

it.each(
  (["new", "owner", "peer", "worker"] as const).flatMap((mode) => [
    { mode, timing: "crosses midnight" },
    { mode, timing: "targets a future day" },
  ]),
)(
  "checks the applicable day when a $mode analysis $timing",
  async ({ mode, timing }) => {
    const { student, peer, input, options, analysisId, id, fields } =
      await seedRuleTransition();
    const day = "2026-10-16";
    const publish = () =>
      requireSavedId(saveRule(id, { ...fields, validFrom: day }, teamActorId));
    const future = timing === "targets a future day";
    let successor = future ? undefined : await publish();
    const date = future ? { asOf: day } : {};
    const liveOptions = { aiPort: options.aiPort, enqueueJob: false, ...date };
    const liveInput = {
      destinationInstitutionId: input.destinationInstitutionId,
      ...date,
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-10-15T23:59:59.999Z"));
      let pending = analysisId;
      if (mode === "worker") {
        const queued = await requestDestinationAnalysis(
          peer,
          liveInput,
          liveOptions,
        );
        if (!queued.ok || queued.reused) throw new Error("Missing queued copy");
        pending = queued.analysis.id;
      }
      if (mode !== "new") {
        expect(
          (await runDestinationAnalysis(analysisId, liveOptions)).analysis
            .status,
        ).toBe("completed");
      }
      const original = institutions.lockAndFindRuleReplacements;
      using check = vi.spyOn(institutions, "lockAndFindRuleReplacements");
      check.mockImplementationOnce(async (...args) => {
        if (future) successor = await publish();
        else vi.setSystemTime(new Date("2026-10-16T00:00:00.000Z"));
        return original(...args);
      });
      if (mode === "owner" || mode === "peer") {
        const requested = await requestDestinationAnalysis(
          mode === "owner" ? student : peer,
          liveInput,
          liveOptions,
        );
        expect(check).toHaveBeenCalledOnce();
        expect(requested).toMatchObject({
          ok: true,
          reused: false,
          analysis: { status: "queued" },
        });
      } else {
        const worked = await runDestinationAnalysis(pending, liveOptions);
        expect(check).toHaveBeenCalled();
        expect(worked.reused).toBe(false);
        expect(worked.analysis.status).toBe(
          mode === "new" ? "needs_review" : "completed",
        );
        const versions = (await memory.listAnalysisDependencies(pending))
          .filter((d) => d.dependencyKind === "rule")
          .map((d) => d.dependencyId);
        expect(versions).toEqual([mode === "new" ? id : successor]);
        const events = await memory.listInvalidationEvents(pending);
        if (mode === "new")
          expect(events).toMatchObject([
            { previousVersionId: id, newVersionId: successor },
          ]);
        else expect(events).toHaveLength(0);
      }
      expect(successor).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  },
);

it.each(["status", "events"] as const)(
  "returns a consistent detail when publication overlaps the %s read",
  async (first) => {
    const { student, options, analysisId, id, fields, input } =
      await seedRuleTransition();
    await runDestinationAnalysis(analysisId, options);
    const publish = () =>
      requireSavedId(
        saveRule(id, { ...fields, validFrom: input.asOf }, teamActorId, {
          onRuleVersionPublished: async (event, tx) => {
            await memory.markRuleVersionPublished(event, tx);
          },
        }),
      );
    // Force publication between the two legacy statements in either order.
    // A single snapshot must instead agree on both sides of the commit.
    const readStatus = memory.getAnalysisMemory;
    const readEvents = memory.listInvalidationEvents;
    const committed = Promise.withResolvers<void>();
    let publication: Promise<string> | undefined;
    async function barrier<T>(which: typeof first, read: () => Promise<T>) {
      if (first === which) {
        const result = await read();
        publication = publish();
        try {
          await publication;
        } finally {
          committed.resolve();
        }
        return result;
      }
      await committed.promise;
      return read();
    }
    using status = vi
      .spyOn(memory, "getAnalysisMemory")
      .mockImplementationOnce((...args) =>
        barrier("status", () => readStatus(...args)),
      );
    using events = vi
      .spyOn(memory, "listInvalidationEvents")
      .mockImplementationOnce((...args) =>
        barrier("events", () => readEvents(...args)),
      );
    const snapshot = memory.getAnalysisReviewSnapshot;
    using snapshots = vi
      .spyOn(memory, "getAnalysisReviewSnapshot")
      .mockImplementationOnce(async (...args) => {
        const before = first === "status" ? await snapshot(...args) : null;
        publication = publish();
        await publication;
        return before ?? snapshot(...args);
      });
    const response = await getDestinationAnalysis(
      student,
      analysisId,
      options.now,
    );
    expect(snapshots).toHaveBeenCalledOnce();
    expect(events).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
    status.mockRestore();
    events.mockRestore();
    if (!publication) throw new Error("Missing concurrent publication");
    const successor = await publication;
    if (!response.ok) throw new Error("Missing authorized detail");
    const change = { previousVersionId: id, newVersionId: successor };
    if (first === "status") {
      expect(response.analysis.status).toBe("completed");
      expect(response.analysis.changes).toEqual([]);
    } else
      expect(response.analysis).toMatchObject({
        status: "needs_review",
        changes: [change],
      });
    expect(
      await getDestinationAnalysis(student, analysisId, options.now),
    ).toMatchObject({
      ok: true,
      analysis: { status: "needs_review", changes: [change] },
    });
  },
);

it("fences the last dependency write and rolls back an unregistered result", async () => {
  const { suffix, destination, input, profile, destinationFields } =
    await seedSingleAnalysisPair();
  const now = new Date(`${input.asOf}T12:00:00Z`);
  const student = await persistAccount(
    makeActor(`synthetic-commit-${suffix}`, [makeMembership("student")]),
  );
  expect((await saveStudentContext(student, profile, {}, now)).ok).toBe(true);
  const aiPort = createAiPort({
    adapter: new FakeAiAdapter(),
    config: {
      aiEnabled: false,
      monthlyBudgetMicroEur: 0,
      budgetWarningRatio: 0.8,
    },
  });
  const request = await requestDestinationAnalysis(student, input, {
    aiPort,
    now,
    enqueueJob: false,
  });
  if (!request.ok) throw new Error("Missing synthetic analysis");
  const id = request.analysis.id;
  const run = () =>
    runDestinationAnalysis(id, { aiPort, now, asOf: input.asOf });
  const register = memory.registerAnalysisMemory;
  using registrations = vi.spyOn(memory, "registerAnalysisMemory");
  registrations.mockResolvedValueOnce({ ok: false, error: "invalid" });
  await expect(run()).rejects.toThrow("Cannot register analysis memory");
  expect(await getDestinationAnalysis(student, id, now)).toMatchObject({
    ok: true,
    analysis: { status: "running", blocks: [] },
  });
  expect(await memory.getAnalysisMemory(id)).toBeNull();

  const handler = createHandlers({
    engineAnalysis: { aiPort, now, asOf: input.asOf },
  }).find(({ job }) => job.name === "engine.analyze_destination");
  if (!handler) throw new Error("Missing analysis handler");
  const jobId = randomUUID();
  for (const remaining of [1, 0]) {
    registrations.mockResolvedValueOnce({ ok: false, error: "invalid" });
    await expect(
      handler.handle(
        { analysisId: id },
        {
          jobId,
          attempt: handler.job.retry.retryLimit - remaining,
        },
      ),
    ).rejects.toThrow("Cannot register analysis memory");
    expect(await getDestinationAnalysis(student, id, now)).toMatchObject({
      ok: true,
      analysis: { status: remaining ? "running" : "failed", blocks: [] },
    });
    expect(await memory.getAnalysisMemory(id)).toBeNull();
  }

  const draft = await seedCourseDraft({
    ...destinationFields,
    credits: "7 ECTS",
  });
  const publish = () =>
    getDb().transaction(async (tx) => {
      await tx.execute("set local lock_timeout = '250ms'");
      return publishCourseEdition(draft.draftId, teamActorId, tx, {
        onEditionSuperseded: async (event, publicationTx) => {
          await memory.markCourseEditionSuperseded(event, publicationTx);
        },
      });
    });
  registrations.mockImplementationOnce(async (...args) => {
    // Publication cannot slip between a successful check and registration.
    await expect(publish()).rejects.toMatchObject({ cause: { code: "55P03" } });
    return register(...args);
  });
  expect((await run()).analysis.status).toBe("completed");
  expect(registrations).toHaveBeenCalledTimes(4);
  expect((await memory.getAnalysisMemory(id))?.reviewStatus).toBe("current");
  expect((await publish()).changed).toBe(true);
  expect(await getDestinationAnalysis(student, id, now)).toMatchObject({
    ok: true,
    analysis: {
      status: "needs_review",
      isPartial: true,
      changes: [
        {
          previousVersionId: destination.editionId,
          newVersionId: draft.draftId,
        },
      ],
    },
  });
});

describe("analyses that nobody will finish", () => {
  const handlers = createHandlers().filter(
    (handler) => handler.job.name === engineAnalyzeDestinationJob.name,
  );

  async function seedStudent(label: string) {
    const { suffix, profile, input } = await seedSingleAnalysisPair();
    const student = await persistAccount(
      makeActor(`synthetic-${label}-${suffix}`, [makeMembership("student")]),
    );
    const saved = await saveStudentContext(student, profile, {});
    if (!saved.ok) throw new Error("Missing synthetic context");
    const request = async (actor = student) => {
      const result = await requestDestinationAnalysis(actor, input);
      if (!result.ok) throw new Error(result.error);
      return result;
    };
    return { student, profile, input, request, suffix };
  }

  /** As if everything about the analysis had happened that long ago. */
  async function age(analysisId: string, interval: string) {
    await sql().query(
      "UPDATE engine.analysis SET created_at = now() - $2::interval WHERE id = $1",
      [analysisId, interval],
    );
  }

  const rowOf = async (analysisId: string) =>
    (
      await sql().query(
        "SELECT status, completed_at FROM engine.analysis WHERE id = $1",
        [analysisId],
      )
    ).rows[0];

  /** The process dies in the middle of an attempt that began that long ago. */
  async function dieDuringAttempt(
    jobId: string,
    analysisId: string,
    startedAgo = "1 hour",
  ) {
    const boss = await getBoss();
    await sql().query(
      "UPDATE jobs.job SET start_after = now() - interval '1 minute' WHERE id = $1",
      [jobId],
    );
    const [fetched] = await boss.fetch(engineAnalyzeDestinationJob.name, {
      batchSize: 1,
    });
    expect(fetched?.id).toBe(jobId);
    await sql().query(
      "UPDATE engine.analysis SET status = 'running' WHERE id = $1",
      [analysisId],
    );
    await sql().query(
      "UPDATE jobs.job SET started_on = now() - $2::interval WHERE id = $1",
      [jobId, startedAgo],
    );
    await sql().query(
      "UPDATE jobs.queue SET monitor_on = NULL, monitor_claim_on = NULL WHERE name = $1",
      [engineAnalyzeDestinationJob.name],
    );
  }

  it("fails an analysis whose process died on every attempt, and only then", async () => {
    await drain(handlers);
    const { request } = await seedStudent("stuck");
    const queued = await request();
    if (!queued.jobId) throw new Error("Missing job");
    await age(queued.analysis.id, "2 days");
    const { retryLimit } = engineAnalyzeDestinationJob.retry;
    for (let attempt = 0; attempt <= retryLimit; attempt += 1) {
      await dieDuringAttempt(queued.jobId, queued.analysis.id);
      await reconcileAbandonedAnalyses();
      // While the queue still has an attempt left, the analysis goes on.
      expect(await rowOf(queued.analysis.id)).toEqual(
        attempt < retryLimit
          ? { status: "running", completed_at: null }
          : { status: "failed", completed_at: expect.any(Date) },
      );
    }
    // The student can ask again and this one ends.
    const again = await request();
    expect(again).toMatchObject({ reused: false, enqueued: true });
    expect(again.analysis.id).not.toBe(queued.analysis.id);
    expect((await drain(handlers)).failed).toBe(0);
    expect((await rowOf(again.analysis.id)).status).toBe("completed");
  });

  it("leaves an analysis that has waited for days in the queue alone", async () => {
    const { request } = await seedStudent("daily-worker");
    const queued = await request();
    await age(queued.analysis.id, "3 days");
    await reconcileAbandonedAnalyses();
    expect((await rowOf(queued.analysis.id)).status).toBe("queued");
    expect((await drain(handlers)).failed).toBe(0);
    expect((await rowOf(queued.analysis.id)).status).toBe("completed");
  });

  it("fails a queued analysis that never got its job, after a margin", async () => {
    const { student, input, request } = await seedStudent("orphan");
    const orphan = await requestDestinationAnalysis(student, input, {
      enqueueJob: false,
    });
    if (!orphan.ok) throw new Error(orphan.error);
    // Its request could still be about to queue the job.
    await reconcileAbandonedAnalyses();
    expect((await rowOf(orphan.analysis.id)).status).toBe("queued");

    await age(orphan.analysis.id, "1 hour");
    // Asking again closes it too, without waiting for the worker.
    const again = await request();
    expect(again).toMatchObject({ reused: false, enqueued: true });
    expect(await rowOf(orphan.analysis.id)).toEqual({
      status: "failed",
      completed_at: expect.any(Date),
    });
    await drain(handlers);
  });

  it("does not touch the abandoned analysis of another student on a request", async () => {
    const { student, profile, input, suffix, request } =
      await seedStudent("owner");
    const orphan = await requestDestinationAnalysis(student, input, {
      enqueueJob: false,
    });
    if (!orphan.ok) throw new Error(orphan.error);
    await age(orphan.analysis.id, "1 hour");
    const peer = await persistAccount(
      makeActor(`synthetic-peer-${suffix}`, [makeMembership("student")]),
    );
    if (!(await saveStudentContext(peer, profile, {})).ok)
      throw new Error("Missing peer context");
    const own = await request(peer);
    expect(own).toMatchObject({ reused: false, enqueued: true });
    expect(own.analysis.id).not.toBe(orphan.analysis.id);
    expect((await rowOf(orphan.analysis.id)).status).toBe("queued");
    await drain(handlers);
  });

  it("shares one analysis and one job between equal simultaneous requests", async () => {
    await drain(handlers);
    const { student, profile, request } = await seedStudent("tabs");
    const results = await Promise.all([request(), request(), request()]);
    expect(new Set(results.map((r) => r.analysis.id)).size).toBe(1);
    expect(results.filter((r) => r.enqueued)).toHaveLength(1);
    expect(results.filter((r) => r.reused)).toHaveLength(2);

    // Another selection is another analysis, even with one in the queue.
    const saved = await saveStudentContext(student, {
      ...profile,
      languages: ["Inglés", "Alemán"],
      period: "S2",
    });
    if (!saved.ok) throw new Error("Cannot change the selection");
    const other = await request();
    expect(other).toMatchObject({ reused: false, enqueued: true });
    expect(await drain(handlers)).toEqual({ completed: 2, failed: 0 });
  });

  /** One scheduled run of the worker, as a separate process. */
  const workerPass = () =>
    promisify(execFile)(
      join(import.meta.dirname, "../../apps/worker/node_modules/.bin/tsx"),
      [join(import.meta.dirname, "../../apps/worker/src/main.ts")],
      {
        env: { ...process.env, SENTRY_DSN: "", SOURCE_SYNC_TARGETS: "" },
        timeout: 90_000,
      },
    );

  it("repeats a lost attempt in the same worker pass", async () => {
    await drain(handlers);
    const { request } = await seedStudent("same-pass");
    const queued = await request();
    if (!queued.jobId) throw new Error("Missing job");
    await dieDuringAttempt(queued.jobId, queued.analysis.id);
    await workerPass();
    expect((await rowOf(queued.analysis.id)).status).toBe("completed");
  }, 120_000);

  it("queues again, instead of closing, a recent analysis without a job", async () => {
    await drain(handlers);
    const { student, input } = await seedStudent("stranded-pass");
    const lost = async (ago: string) => {
      const requested = await requestDestinationAnalysis(student, input, {
        enqueueJob: false,
      });
      if (!requested.ok) throw new Error(requested.error);
      await age(requested.analysis.id, ago);
      return requested.analysis.id;
    };
    const repeated = await lost("2 hours");
    const recent = await lost("1 hour");
    await workerPass();
    expect((await rowOf(recent)).status).toBe("completed");
    // The student asked again after it, so nobody waits for this one.
    expect(await rowOf(repeated)).toEqual({
      status: "failed",
      completed_at: expect.any(Date),
    });
  }, 120_000);

  it("does not wait for a retry that is due after the deadline", async () => {
    await drain(handlers);
    const { request } = await seedStudent("deadline");
    const queued = await request();
    if (!queued.jobId) throw new Error("Missing job");
    await dieDuringAttempt(queued.jobId, queued.analysis.id);
    await reconcileAbandonedAnalyses();
    const startedAt = Date.now();
    await settleRetries(handlers, {
      deadline: startedAt + 1_000,
      signal: new AbortController().signal,
    });
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    // The next pass still finds it.
    expect(
      (await getJobInfo(engineAnalyzeDestinationJob, queued.jobId))?.status,
    ).toBe("retrying");
    await sql().query("UPDATE jobs.job SET start_after = now() WHERE id = $1", [
      queued.jobId,
    ]);
    await drain(handlers);
  });

  it("queues the missing job of an analysis it shares", async () => {
    await drain(handlers);
    const { student, input, request } = await seedStudent("shared-orphan");
    // The process died between saving the row and queuing its job.
    const orphan = await requestDestinationAnalysis(student, input, {
      enqueueJob: false,
    });
    if (!orphan.ok) throw new Error(orphan.error);
    const shared = await request();
    expect(shared).toMatchObject({ reused: true, enqueued: true });
    expect(shared.analysis.id).toBe(orphan.analysis.id);
    // With its job in the queue, asking again adds nothing.
    expect(await request()).toMatchObject({
      reused: true,
      enqueued: false,
      jobId: null,
    });
    expect(await drain(handlers)).toEqual({ completed: 1, failed: 0 });
    expect((await rowOf(orphan.analysis.id)).status).toBe("completed");
  });

  it("does not fail the last attempt while the worker may still be running it", async () => {
    await drain(handlers);
    const { request } = await seedStudent("slow");
    const queued = await request();
    if (!queued.jobId) throw new Error("Missing job");
    await age(queued.analysis.id, "2 days");
    await sql().query("UPDATE jobs.job SET retry_limit = 0 WHERE id = $1", [
      queued.jobId,
    ]);
    // The worker may run for 30 minutes (infra/worker.bicep).
    await dieDuringAttempt(queued.jobId, queued.analysis.id, "30 minutes");
    await reconcileAbandonedAnalyses();
    expect((await rowOf(queued.analysis.id)).status).toBe("running");
    await sql().query(
      "UPDATE jobs.job SET started_on = now() - interval '1 hour' WHERE id = $1",
      [queued.jobId],
    );
    await sql().query(
      "UPDATE jobs.queue SET monitor_on = NULL, monitor_claim_on = NULL WHERE name = $1",
      [engineAnalyzeDestinationJob.name],
    );
    await reconcileAbandonedAnalyses();
    expect((await rowOf(queued.analysis.id)).status).toBe("failed");
  });

  it("keeps the analysis that the demo shows as unfinished", async () => {
    const email = `synthetic-demo-${randomUUID()}@example.test`;
    await getAuth().api.signUpEmail({
      body: { name: "Synthetic", email, password: `demo-${randomUUID()}` },
    });
    await getAuth().api.verifyEmail({
      query: { token: verificationTokenFor(email) },
    });
    const { userId } = await seedDemo(email);
    const statuses = async () =>
      (
        await sql().query(
          "SELECT id, status FROM engine.analysis WHERE user_id = $1 AND status <> 'completed'",
          [userId],
        )
      ).rows;
    const [waiting, ...others] = await statuses();
    expect(others).toEqual([]);
    expect(waiting.status).toBe("queued");
    await age(waiting.id, "3 days");
    await reconcileAbandonedAnalyses();
    await drain(handlers);
    expect(await statuses()).toEqual([waiting]);
  });
});
