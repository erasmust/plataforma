import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAiPort, FakeAiAdapter } from "@ea/ai-port";
import {
  associatePlanCourse,
  createCourseDraft,
  type FieldFragmentRefs,
  publishCourseEdition,
  resolveCourse,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { requestDestinationAnalysis } from "@ea/engine";
import { type FileStore, localFileStore } from "@ea/files";
import type { ActiveMembership, Actor } from "@ea/identity";
import {
  saveAgreement,
  saveCall,
  saveEntry,
  saveOffer,
  saveProgramme,
} from "@ea/institutions";
import { closeJobs, drain } from "@ea/jobs";
import { addDestinationInterest, saveStudentContext } from "@ea/mobility";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  recordCaptureReview,
  recordSyntheticCapture,
  registerSource,
} from "@ea/sources";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  getStudentHome,
  StudentHomeLoadError,
} from "../../apps/web/src/app/estudiante/_home/get-student-home.ts";
import { createHandlers } from "../../apps/worker/src/handlers.ts";
import { closeSql, persistAccount } from "./helpers.ts";

// Synthetic institutions, courses and students only (M6-03).
const team = "synthetic-student-home-team";
const source = {
  sourceUrl: "https://example.test/student-home",
  sourceQuote: "Fuente ficticia para la prueba del inicio del estudiante.",
};
const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-student-home",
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

const ACADEMIC_YEAR = "2026-27";
const NOW = new Date("2026-10-15T09:00:00Z");
const AS_OF = "2026-10-15";

function student(userId: string): Extract<Actor, { kind: "user" }> {
  const membership: ActiveMembership = {
    role: "student",
    scopeType: "global",
    scopeId: null,
    validFrom: new Date("2025-01-01T00:00:00Z"),
    validUntil: null,
    revokedAt: null,
  };
  return { kind: "user", userId, mfaEnabled: false, memberships: [membership] };
}

async function id(
  promise: Promise<{ ok: true; id: string } | { ok: false; error: string }>,
): Promise<string> {
  const result = await promise;
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

async function publishedCourse(
  institutionId: string,
  code: string,
  title: string,
  credits: string,
  contents: string,
) {
  const course = await resolveCourse({ institutionId, code, title }, team);
  const registered = await registerSource({
    institutionId,
    url: `https://student-home.example.test/${course.id}/${randomUUID()}`,
    kind: "html",
    connector: profile.profileId,
  });
  const bytes = Buffer.from(
    [
      `<h1>${title}</h1>`,
      `<p>Code: ${code}</p>`,
      `<p>Credits: ${credits} ECTS</p>`,
      "<p>Period: S2</p>",
      "<p>Language: English</p>",
      `<p id="contents">${contents}</p>`,
      '<p id="outcomes">Aplicar los contenidos.</p>',
    ].join("\n"),
  );
  const { captureId } = await recordSyntheticCapture({
    sourceId: registered.id,
    bytes,
    contentType: "text/html",
    files,
    env: {},
  });
  const extracted = await extractCapture({ captureId, profile, files });
  await recordCaptureReview({
    captureId,
    decision: "published",
    decidedBy: team,
    notes: "Synthetic fixture for M6-03",
  });
  const refs: FieldFragmentRefs = {};
  for (const fragment of extracted.fragments) {
    if (fragment.field === "section") continue;
    const field = fragment.field as keyof FieldFragmentRefs;
    const list = refs[field];
    if (list) list.push(fragment.id);
    else refs[field] = [fragment.id];
  }
  const draft = await createCourseDraft(
    {
      courseId: course.id,
      extractionId: extracted.extraction.id,
      academicYear: ACADEMIC_YEAR,
      periodNormalized: "S2",
      fieldFragmentRefs: refs,
    },
    team,
  );
  const published = await publishCourseEdition(draft.id, team);
  const contentsFragment = extracted.fragments.find(
    (f) => f.field === "contents",
  );
  if (!contentsFragment) throw new Error(`No contents fragment for ${code}`);
  return {
    courseId: course.id,
    editionId: published.edition.id,
    contentsFragment,
  };
}

let files: FileStore;
let filesDir: string;

beforeAll(async () => {
  filesDir = await mkdtemp(join(tmpdir(), "ea-student-home-it-"));
  files = localFileStore(filesDir);
});

afterAll(async () => {
  await rm(filesDir, { recursive: true, force: true });
  await closeJobs();
  await closeDb();
  await closeSql();
});

describe("student home loader in PostgreSQL (M6-03)", () => {
  it("combines context, destinations, analyses and deadlines for the owner only", async () => {
    const suffix = randomUUID().slice(0, 8);

    // Institutions, degree and plan.
    const origin = await id(
      saveEntry(
        "institution",
        null,
        {
          code: `HOME-ORIG-${suffix}`,
          name: "Universidad Origen Ficticia",
          country: "ES",
          website: "https://orig.example.test",
          ...source,
        },
        team,
      ),
    );
    const destA = await id(
      saveEntry(
        "institution",
        null,
        {
          code: `HOME-DA-${suffix}`,
          name: "Università Ficticia A",
          country: "IT",
          website: "https://dest-a.example.test",
          ...source,
        },
        team,
      ),
    );
    const destB = await id(
      saveEntry(
        "institution",
        null,
        {
          code: `HOME-DB-${suffix}`,
          name: "Technische Universität Ficticia B",
          country: "DE",
          website: "https://dest-b.example.test",
          ...source,
        },
        team,
      ),
    );
    const degree = await id(
      saveEntry(
        "degree",
        null,
        {
          institutionId: origin,
          name: "Grado ficticio en Informática",
          level: "Grado",
          ...source,
        },
        team,
      ),
    );
    const plan = await id(
      saveEntry(
        "studyPlan",
        null,
        {
          degreeId: degree,
          code: `HOME-PLAN-${suffix}`,
          validFrom: "2026-01-01",
          ...source,
        },
        team,
      ),
    );

    // Courses: three at origin, two at destination A.
    const est = await publishedCourse(
      origin,
      `EST-${suffix}`,
      "Estadística II",
      "6",
      "Inferencia estadística y regresión lineal.",
    );
    const ia = await publishedCourse(
      origin,
      `IA-${suffix}`,
      "Inteligencia Artificial",
      "6",
      "Razonamiento probabilístico y aprendizaje automático.",
    );
    const red = await publishedCourse(
      origin,
      `RED-${suffix}`,
      "Redes I",
      "6",
      "Arquitectura TCP/IP y enrutamiento.",
    );
    for (const c of [est, ia, red]) {
      await associatePlanCourse(
        { studyPlanId: plan, courseId: c.courseId },
        team,
      );
    }
    const learning = await publishedCourse(
      destA,
      `SL-${suffix}`,
      "Statistical Learning",
      "12",
      "Statistical inference, linear regression and supervised learning.",
    );
    const networks = await publishedCourse(
      destA,
      `NET-${suffix}`,
      "Computer Networks",
      "6",
      "TCP/IP architecture and routing protocols.",
    );

    // Offer with a sourced deadline ten days ahead.
    const programme = await id(
      saveProgramme(
        null,
        { code: `HOME-PROG-${suffix}`, name: "Programa ficticio", ...source },
        team,
      ),
    );
    const call = await id(
      saveCall(
        null,
        {
          programmeId: programme,
          institutionId: origin,
          academicYear: ACADEMIC_YEAR,
          title: "Convocatoria ficticia 2026-27",
          deadlines: [
            {
              key: "learning-agreement",
              label: "Learning Agreement",
              startsAt: null,
              endsAt: "2026-10-25",
              ...source,
            },
          ],
          ...source,
        },
        team,
      ),
    );
    for (const destination of [destA, destB]) {
      const agreement = await id(
        saveAgreement(
          null,
          {
            programmeId: programme,
            originInstitutionId: origin,
            destinationInstitutionId: destination,
            validFrom: "2026-09-01",
            ...source,
          },
          team,
        ),
      );
      await id(
        saveOffer(
          null,
          {
            callId: call,
            agreementId: agreement,
            degreeId: degree,
            places: 2,
            months: "5",
            languages: ["Inglés"],
            ...source,
          },
          team,
        ),
      );
    }

    // The student: context, two destinations in study, one analysis.
    const owner = await persistAccount(
      student(`synthetic-home-owner-${suffix}`),
    );
    const saved = await saveStudentContext(owner, {
      institutionId: origin,
      degreeId: degree,
      studyPlanId: plan,
      academicYear: ACADEMIC_YEAR,
      period: "S2",
      languages: ["Inglés"],
      originCourseIds: [est.courseId, ia.courseId, red.courseId],
    });
    expect(saved.ok).toBe(true);
    expect(
      (
        await addDestinationInterest(owner, {
          destinationInstitutionId: destA,
          priority: 1,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await addDestinationInterest(owner, {
          destinationInstitutionId: destB,
          priority: 2,
        })
      ).ok,
    ).toBe(true);

    const adapter = new FakeAiAdapter({
      structuredCostMicroEur: 100,
      onGenerateStructured: () => ({
        blocks: [
          {
            // N:M: two origin courses against one destination course.
            originCourseEditionIds: [est.editionId, ia.editionId],
            destinationCourseEditionIds: [learning.editionId],
            proposedStatus: "recomendada",
            claims: [
              {
                fragmentId: learning.contentsFragment.id,
                quotedText: "Statistical inference, linear regression",
                rationale: "Cubre inferencia y regresión.",
              },
            ],
          },
          {
            originCourseEditionIds: [red.editionId],
            destinationCourseEditionIds: [networks.editionId],
            proposedStatus: "recomendada",
            claims: [
              {
                fragmentId: networks.contentsFragment.id,
                quotedText: "TCP/IP architecture",
                rationale: "Misma arquitectura de red.",
              },
            ],
          },
        ],
        doubts: [],
      }),
    });
    const requested = await requestDestinationAnalysis(
      owner,
      {
        destinationInstitutionId: destA,
        academicYear: ACADEMIC_YEAR,
        asOf: AS_OF,
      },
      { enqueueJob: true },
    );
    expect(requested.ok).toBe(true);
    const handlers = createHandlers({
      engineAnalysis: {
        aiPort: createAiPort({
          adapter,
          config: {
            aiEnabled: true,
            monthlyBudgetMicroEur: 5_000_000,
            budgetWarningRatio: 0.8,
          },
        }),
        asOf: AS_OF,
        academicYear: ACADEMIC_YEAR,
      },
    }).filter((h) => h.job.name === "engine.analyze_destination");
    expect((await drain(handlers, { maxJobs: 5 })).failed).toBe(0);

    // --- the home of the owner
    const home = await getStudentHome(owner, {}, NOW);
    expect(home.state).toBe("en_marcha");
    expect(home.origin?.creditsTotal).toBe("18");
    expect(home.destinations.map((d) => d.institutionId)).toEqual([
      destA,
      destB,
    ]);
    expect(home.destinations[0]?.analysis?.status).toBe("completed");
    expect(home.destinations[1]?.analysis).toBeNull();

    const totals = home.destinations[0]?.totals;
    expect(totals).not.toBeNull();
    const counted = [
      "recomendada",
      "condicional",
      "sinEvaluar",
      "sinBloque",
    ] as const;
    expect(counted.reduce((acc, key) => acc + Number(totals?.[key]), 0)).toBe(
      18,
    );

    const estRow = home.matrix.find(
      (row) => row.course.courseId === est.courseId,
    );
    expect(estRow?.cells[0]).toMatchObject({
      kind: "bloque",
      siblingCourseIds: [ia.courseId],
    });
    expect(estRow?.cells[1]).toEqual({
      kind: "sin_analisis",
      destinationId: destB,
    });

    expect(home.deadlines[0]).toMatchObject({
      label: "Learning Agreement",
      daysLeft: 10,
    });
    expect(home.alerts[0]).toMatchObject({ kind: "plazo" });
    // The deadline is a dated alert; the step is something to do here (M6-29).
    expect(home.nextStep).toMatchObject({
      rule: "resolver_condicional",
      destinationId: destA,
    });

    const focused = await getStudentHome(
      owner,
      { destinationId: destA, courseId: est.courseId },
      NOW,
    );
    expect(focused.evidence?.origin.map((c) => c.editionId).sort()).toEqual(
      [est.editionId, ia.editionId].sort(),
    );
    for (const citation of focused.evidence?.citations ?? []) {
      expect(citation.side).toBe("destino");
    }

    // --- negative cases: nobody else sees it
    const stranger = await persistAccount(
      student(`synthetic-home-stranger-${suffix}`),
    );
    const strangerHome = await getStudentHome(
      stranger,
      { destinationId: destA },
      NOW,
    );
    expect(strangerHome.state).toBe("sin_contexto");
    expect(strangerHome.destinations).toEqual([]);
    expect(strangerHome.matrix).toEqual([]);

    const teamOnly: Extract<Actor, { kind: "user" }> = {
      kind: "user",
      userId: `synthetic-home-team-${suffix}`,
      mfaEnabled: true,
      memberships: [
        {
          role: "team",
          scopeType: "global",
          scopeId: null,
          validFrom: new Date("2025-01-01T00:00:00Z"),
          validUntil: null,
          revokedAt: null,
        },
      ],
    };
    await expect(getStudentHome(teamOnly, {}, NOW)).rejects.toBeInstanceOf(
      StudentHomeLoadError,
    );

    // --- post-profile course availability check (M6-12)
    const emptyOrigin = await id(
      saveEntry(
        "institution",
        null,
        {
          code: `HEMPTY-${suffix}`,
          name: `Universidad Sin Ediciones ${suffix}`,
          country: "ES",
          website: "https://empty-origin.example.test",
          ...source,
        },
        team,
      ),
    );
    const emptyDegree = await id(
      saveEntry(
        "degree",
        null,
        {
          institutionId: emptyOrigin,
          name: `Grado Sin Ediciones ${suffix}`,
          level: "Grado",
          ...source,
        },
        team,
      ),
    );

    const studentWithCatalog = await persistAccount(
      student(`synthetic-home-cat-${suffix}`),
    );
    await saveStudentContext(studentWithCatalog, {
      institutionId: origin,
      degreeId: degree,
      period: "S1",
      languages: ["Inglés"],
      originCourseIds: [],
    });
    const homeWithCatalog = await getStudentHome(studentWithCatalog, {}, NOW);
    expect(homeWithCatalog.state).toBe("sin_asignaturas");
    expect(homeWithCatalog.originCatalogAvailable).toBe(true);

    const studentWithoutCatalog = await persistAccount(
      student(`synthetic-home-nocat-${suffix}`),
    );
    await saveStudentContext(studentWithoutCatalog, {
      institutionId: emptyOrigin,
      degreeId: emptyDegree,
      period: "S1",
      languages: [],
      originCourseIds: [],
    });
    const homeWithoutCatalog = await getStudentHome(
      studentWithoutCatalog,
      {},
      NOW,
    );
    expect(homeWithoutCatalog.state).toBe("sin_asignaturas");
    expect(homeWithoutCatalog.originCatalogAvailable).toBe(false);

    // Another degree at the SAME institution without plan-course associations
    // must NOT inherit courses from a different degree (M6-13).
    const otherDegreeSameOrigin = await id(
      saveEntry(
        "degree",
        null,
        {
          institutionId: origin,
          name: `Otro Grado Sin Plan ${suffix}`,
          level: "Grado",
          ...source,
        },
        team,
      ),
    );
    const studentSameUniOtherDegree = await persistAccount(
      student(`synthetic-home-otherdeg-${suffix}`),
    );
    await saveStudentContext(studentSameUniOtherDegree, {
      institutionId: origin,
      degreeId: otherDegreeSameOrigin,
      period: "S1",
      languages: [],
      originCourseIds: [],
    });
    const homeOtherDegree = await getStudentHome(
      studentSameUniOtherDegree,
      {},
      NOW,
    );
    expect(homeOtherDegree.state).toBe("sin_asignaturas");
    expect(homeOtherDegree.originCatalogAvailable).toBe(false);
  });
});
