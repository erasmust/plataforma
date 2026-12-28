import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import * as catalog from "@ea/catalog";
import {
  createCourseDraft,
  type FieldFragmentRefs,
  listCurrentEditionsForInstitutions,
  type Period,
  publishCourseEdition,
  resolveCourse,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import * as engine from "@ea/engine";
import {
  type DestinationScreeningReport,
  screenDestinationsForStudent,
} from "@ea/engine";
import { type Actor, getActor, getAuth, grantTeamRole } from "@ea/identity";
import * as institutions from "@ea/institutions";
import {
  saveAgreement,
  saveCall,
  saveEntry,
  saveOffer,
  saveProgramme,
  saveRule,
} from "@ea/institutions";
import { addDestinationInterest } from "@ea/mobility";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  recordCaptureReview,
  registerSource,
} from "@ea/sources";
import { afterAll, describe, expect, it, vi } from "vitest";
import { PUT as putContextRoute } from "../../apps/web/src/app/api/estudiante/contexto/route.ts";
import { GET as getScreeningRoute } from "../../apps/web/src/app/api/estudiante/cribado/route.ts";
import { getStudentHome } from "../../apps/web/src/app/estudiante/_home/get-student-home.ts";
import type { ExplorerView } from "../../apps/web/src/app/estudiante/comparar/_explorer/explorer.ts";
import { loadAgenda } from "../../apps/web/src/app/estudiante/plazos/load-agenda.ts";
import { madridDate } from "../../apps/web/src/lib/madrid-date.ts";
import {
  closeSql,
  cookieHeaders,
  newEmail,
  PASSWORD,
  pageHeaders,
  sql,
  verificationTokenFor,
} from "./helpers.ts";

const teamActor = "synthetic-screening-team";
const source = {
  sourceUrl: "https://screening.example.test/fuente-publica",
  sourceQuote: "Fuente académica ficticia para pruebas de cribado I3-04.",
};
const FORBIDDEN_ACADEMIC_WORDS =
  /aprobad|convalidad|reconocid|convalidaci|reconocimiento|aprobaci/i;

const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-screening-guide",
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
  if (!res.ok) throw new Error(`Save failed: ${res.error}`);
  return res.id;
}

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
  method: "GET" | "PUT",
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

async function seedDestinationCourse(params: {
  institutionId: string;
  code: string;
  title: string;
  academicYear: string;
  credits: string;
  periodLabel: string;
  periodNormalized: Period;
  languageLabel: string;
  contents?: string;
  outcomes?: string;
  publish?: boolean;
}) {
  const course = await resolveCourse(
    {
      institutionId: params.institutionId,
      code: params.code,
      title: params.title,
    },
    teamActor,
  );
  const srcRecord = await registerSource({
    institutionId: params.institutionId,
    url: `https://screening.example.test/guides/${course.id}/${randomUUID()}`,
    kind: "html",
    connector: profile.profileId,
  });

  const parts = [
    `<h1>${params.title}</h1>`,
    `<p>Code: ${params.code}</p>`,
    `<p>Credits: ${params.credits}</p>`,
    params.periodLabel ? `<p>Period: ${params.periodLabel}</p>` : "",
    params.languageLabel ? `<p>Language: ${params.languageLabel}</p>` : "",
    params.contents ? `<p id="contents">${params.contents}</p>` : "",
    params.outcomes ? `<p id="outcomes">${params.outcomes}</p>` : "",
  ];
  const bytes = Buffer.from(parts.join("\n"));
  const captureId = randomUUID();
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  await sql().query(
    `INSERT INTO sources.capture (id, source_id, source_url, status, content_type, file_key, captured_at)
     VALUES ($1, $2, $3, 'downloaded', 'text/html', $4, now())`,
    [captureId, srcRecord.id, srcRecord.url, `captures/${sha256}`],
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
    decidedBy: teamActor,
  });

  const fieldFragmentRefs: FieldFragmentRefs = {};
  for (const fragment of extracted.fragments) {
    if (fragment.field === "section") continue;
    const ids = fieldFragmentRefs[fragment.field];
    if (ids) ids.push(fragment.id);
    else fieldFragmentRefs[fragment.field] = [fragment.id];
  }

  const draft = await createCourseDraft(
    {
      courseId: course.id,
      academicYear: params.academicYear,
      extractionId: extracted.extraction.id,
      fieldFragmentRefs,
      periodNormalized: params.periodNormalized,
    },
    teamActor,
  );

  if (params.publish === false) {
    return { courseId: course.id, editionId: draft.id };
  }

  const published = await publishCourseEdition(draft.id, teamActor);
  return { courseId: course.id, editionId: published.edition.id };
}

/** Exercise Home against the same snapshot as the full API report (M6-27). */
async function checkHomeScreening(
  actor: Actor,
  full: DestinationScreeningReport,
  now: Date,
  savedOfferId: string,
  expired: { destinationInstitutionId: string; offerId: string },
) {
  const [alpha, beta] = full.destinations;
  if (actor.kind !== "user" || !alpha || !beta)
    throw new Error("Missing fixture");
  const followed = alpha.destinationInstitutionId;
  const query = { destinationId: beta.destinationInstitutionId };
  using offers = vi.spyOn(institutions, "listOffers");
  using editions = vi.spyOn(catalog, "listCurrentEditionsForInstitutions");
  using screen = vi.spyOn(engine, "screenDestinationsForStudent");

  expect((await getStudentHome(actor, query, now)).destinations).toEqual([]);
  expect(screen).not.toHaveBeenCalled();
  expect(offers).not.toHaveBeenCalled();
  expect(editions).not.toHaveBeenCalled();

  // An expired preference must not pull in any editions or substitute another offer.
  await expect(addDestinationInterest(actor, expired)).resolves.toMatchObject({
    ok: true,
  });
  await expect(
    addDestinationInterest(actor, {
      destinationInstitutionId: followed,
      offerId: savedOfferId,
      priority: 2,
    }),
  ).resolves.toMatchObject({ ok: true });
  const home = await getStudentHome(actor, query, now);
  expect(editions).toHaveBeenCalledExactlyOnceWith([followed]);
  expect(await screen.mock.results[0]?.value).toEqual({
    ok: true,
    screening: {
      ...full,
      destinations: full.destinations.filter(
        (d) => d.destinationInstitutionId === followed,
      ),
    },
  });
  expect(home.destinations.map((d) => [d.institutionId, d.coverage])).toEqual([
    [followed, alpha.coverage.status],
    [expired.destinationInstitutionId, null],
  ]);
  expect(home.deadlines).toEqual([]);
  screen.mockResolvedValueOnce({ ok: true, screening: full });
  expect(await getStudentHome(actor, query, now)).toEqual(home);

  // Interest order differs from screening order. Both agreements survive.
  await expect(
    addDestinationInterest(actor, {
      destinationInstitutionId: beta.destinationInstitutionId,
      priority: 1,
    }),
  ).resolves.toMatchObject({ ok: true });
  screen.mockClear();
  await getStudentHome(actor, {}, now);
  expect(await screen.mock.results[0]?.value).toEqual({
    ok: true,
    screening: full,
  });
}

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("destination screening end-to-end and UserResource authorization (I3-04)", () => {
  it("screens destinations deterministically via GET /api/estudiante/cribado and enforces negative authorization for all actors", async () => {
    const validFrom = "2020-01-01";
    const validUntilFuture = "2099-12-31";
    const validUntilPast = "2021-12-31";

    // 1. Seed origin institution, centre, degree, plan, and another unrelated institution.
    const originInst = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `SCR-ORIG-${randomUUID().slice(0, 8)}`,
          name: "Universidad Origen Cribado",
          country: "España",
          website: "https://origin-scr.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const originCentre = await requireSavedId(
      saveEntry(
        "centre",
        null,
        {
          institutionId: originInst,
          name: "Escuela Superior Cribado",
          ...source,
        },
        teamActor,
      ),
    );
    const originDegree = await requireSavedId(
      saveEntry(
        "degree",
        null,
        {
          institutionId: originInst,
          centreId: originCentre,
          name: "Grado en Ingeniería Cribado",
          level: "Grado",
          ...source,
        },
        teamActor,
      ),
    );
    const originPlan = await requireSavedId(
      saveEntry(
        "studyPlan",
        null,
        {
          degreeId: originDegree,
          code: "PLAN-SCR-2026",
          validFrom,
          ...source,
        },
        teamActor,
      ),
    );

    const otherInst = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `SCR-OTHER-${randomUUID().slice(0, 8)}`,
          name: "Universidad Ajena",
          country: "España",
          website: "https://other-scr.example.test",
          ...source,
        },
        teamActor,
      ),
    );

    // 2. Seed three destination institutions: A (guides + 2 offers), B (no guides), C (expired agreement).
    const destA = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `SCR-DEST-A-${randomUUID().slice(0, 6)}`,
          name: "Universidad Destino Alpha",
          country: "Noruega",
          website: "https://alpha.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const destB = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `SCR-DEST-B-${randomUUID().slice(0, 6)}`,
          name: "Universidad Destino Beta Sin Guías",
          country: "Polonia",
          website: "https://beta.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const destC = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `SCR-DEST-C-${randomUUID().slice(0, 6)}`,
          name: "Universidad Destino Gamma Caducada",
          country: "Italia",
          website: "https://gamma.example.test",
          ...source,
        },
        teamActor,
      ),
    );

    // 3. Seed programmes, calls, agreements and offers.
    const prog1 = await requireSavedId(
      saveProgramme(
        null,
        {
          code: `SCR-KA131-${randomUUID().slice(0, 6)}`,
          name: "Erasmus+ Estudios Cribado",
          ...source,
        },
        teamActor,
      ),
    );
    const prog2 = await requireSavedId(
      saveProgramme(
        null,
        {
          code: `SCR-BILAT-${randomUUID().slice(0, 6)}`,
          name: "Convenio Bilateral Cribado",
          ...source,
        },
        teamActor,
      ),
    );

    const call1 = await requireSavedId(
      saveCall(
        null,
        {
          programmeId: prog1,
          institutionId: originInst,
          academicYear: "2026-27",
          title: "Convocatoria Erasmus+ 2026-27",
          applicationOpensAt: "2026-11-01",
          applicationClosesAt: "2026-12-15",
          deadlines: [
            {
              key: "solicitud",
              label: "Plazo de solicitud",
              startsAt: "2026-11-01",
              endsAt: "2026-12-15",
              sourceUrl: "https://origin-scr.example.test/plazos",
              sourceQuote:
                "Solicitud abierta del 1 de noviembre al 15 de diciembre.",
            },
          ],
          ...source,
        },
        teamActor,
      ),
    );
    const call2 = await requireSavedId(
      saveCall(
        null,
        {
          programmeId: prog2,
          institutionId: originInst,
          academicYear: "2026-27",
          title: "Convocatoria Bilateral 2026-27",
          applicationClosesAt: "2099-01-15",
          deadlines: [
            {
              key: "solicitud",
              label: "Solicitud",
              endsAt: "2099-01-16",
              ...source,
            },
          ],
          ...source,
        },
        teamActor,
      ),
    );

    const campus = (name: string) =>
      requireSavedId(
        saveEntry(
          "centre",
          null,
          { institutionId: destA, name, ...source },
          teamActor,
        ),
      );
    const agrA1 = await requireSavedId(
      saveAgreement(
        null,
        {
          programmeId: prog1,
          originInstitutionId: originInst,
          originCentreId: originCentre,
          destinationInstitutionId: destA,
          destinationCentreId: await campus("Campus Norte"),
          code: "AGR-A1",
          validFrom,
          validUntil: validUntilFuture,
          ...source,
        },
        teamActor,
      ),
    );
    const agrA2 = await requireSavedId(
      saveAgreement(
        null,
        {
          programmeId: prog2,
          originInstitutionId: originInst,
          destinationInstitutionId: destA,
          destinationCentreId: await campus("Campus Sur"),
          code: "AGR-A2",
          validFrom,
          validUntil: validUntilFuture,
          ...source,
        },
        teamActor,
      ),
    );
    const agrB = await requireSavedId(
      saveAgreement(
        null,
        {
          programmeId: prog1,
          originInstitutionId: originInst,
          destinationInstitutionId: destB,
          code: "AGR-B",
          validFrom,
          validUntil: validUntilFuture,
          ...source,
        },
        teamActor,
      ),
    );
    const agrCExpired = await requireSavedId(
      saveAgreement(
        null,
        {
          programmeId: prog1,
          originInstitutionId: originInst,
          destinationInstitutionId: destC,
          code: "AGR-C-OLD",
          validFrom,
          validUntil: validUntilPast,
          ...source,
        },
        teamActor,
      ),
    );

    await requireSavedId(
      saveOffer(
        null,
        {
          callId: call1,
          agreementId: agrA1,
          degreeId: originDegree,
          places: 2,
          months: "5",
          level: "Grado",
          languages: ["English"],
          languageRequirement: "B2 English",
          sourceUrl: "https://origin-scr.example.test/oferta-a1",
          sourceQuote:
            "2 plazas de 5 meses en Universidad Destino Alpha (KA131).",
        },
        teamActor,
      ),
    );
    const offerA2 = await requireSavedId(
      saveOffer(
        null,
        {
          callId: call2,
          agreementId: agrA2,
          degreeId: originDegree,
          places: 3,
          months: "9",
          level: "Grado",
          languages: ["English"],
          sourceUrl: "https://origin-scr.example.test/oferta-a2",
          sourceQuote:
            "3 plazas de 9 meses en Universidad Destino Alpha (Bilateral).",
        },
        teamActor,
      ),
    );
    await requireSavedId(
      saveOffer(
        null,
        {
          callId: call1,
          agreementId: agrB,
          degreeId: originDegree,
          places: 1,
          months: "5",
          level: "Grado",
          languages: ["English"],
          sourceUrl: "https://origin-scr.example.test/oferta-b",
          sourceQuote: "1 plaza en Universidad Destino Beta.",
        },
        teamActor,
      ),
    );
    const expiredOffer = await requireSavedId(
      saveOffer(
        null,
        {
          callId: call1,
          agreementId: agrCExpired,
          degreeId: originDegree,
          places: 4,
          months: "5",
          level: "Grado",
          languages: ["English"],
          ...source,
        },
        teamActor,
      ),
    );

    // 4. Publish rules: centre-scoped period rule, institution-scoped language rule, and strict credit rule (must NOT filter single courses).
    const periodRuleId = await requireSavedId(
      saveRule(
        null,
        {
          institutionId: originInst,
          centreId: originCentre,
          degreeId: null,
          studyPlanId: null,
          type: "period",
          params: {
            compatible: {
              S1: ["S1"],
              S2: ["S2"],
              anual: ["S1", "S2", "anual"],
            },
          },
          status: "published",
          validFrom,
          validUntil: null,
          sourceUrl: "https://origin-scr.example.test/norma-periodo",
          sourceQuote:
            "Estancias S1 solo admiten asignaturas de primer cuatrimestre.",
        },
        teamActor,
      ),
    );
    const languageRuleId = await requireSavedId(
      saveRule(
        null,
        {
          institutionId: originInst,
          centreId: null,
          degreeId: null,
          studyPlanId: null,
          type: "language",
          params: { evidence: "declared_or_accredited", match: "any" },
          status: "published",
          validFrom,
          validUntil: null,
          sourceUrl: "https://origin-scr.example.test/norma-idioma",
          sourceQuote:
            "El idioma de impartición debe coincidir con uno declarado.",
        },
        teamActor,
      ),
    );
    await requireSavedId(
      saveRule(
        null,
        {
          institutionId: originInst,
          centreId: null,
          degreeId: null,
          studyPlanId: null,
          type: "block_credits",
          params: { system: "ECTS", tolerance: "0" },
          status: "published",
          validFrom,
          validUntil: null,
          sourceUrl: "https://origin-scr.example.test/norma-creditos",
          sourceQuote: "Coincidencia exacta de créditos por bloque.",
        },
        teamActor,
      ),
    );

    // 5. Seed published current editions for DEST-A (plus a superseded version and a draft).
    // Course 1: first published with 4 ECTS, then superseded with 3 ECTS (S1, English, contents + outcomes).
    await seedDestinationCourse({
      institutionId: destA,
      code: "ALF-101",
      title: "Algorithms",
      academicYear: "2026-27",
      credits: "4 ECTS",
      periodLabel: "First term",
      periodNormalized: "S1",
      languageLabel: "English",
      contents: "Old syllabus.",
      outcomes: "Old outcomes.",
    });
    await seedDestinationCourse({
      institutionId: destA,
      code: "ALF-101",
      title: "Algorithms",
      academicYear: "2026-27",
      credits: "3 ECTS",
      periodLabel: "First term",
      periodNormalized: "S1",
      languageLabel: "English",
      contents: "Graphs and dynamic programming.",
      outcomes: "Design efficient algorithms.",
    });
    // Course 2: unknown period (no period in guide -> 'desconocido'), English -> kept as no_confirmado!
    await seedDestinationCourse({
      institutionId: destA,
      code: "ALF-102",
      title: "Data Ethics",
      academicYear: "2025-26",
      credits: "6 ECTS",
      periodLabel: "",
      periodNormalized: "desconocido",
      languageLabel: "English",
      contents: "Privacy and algorithmic fairness.",
    });
    // Course 3: incompatible period (Second term -> S2), English -> excluded by period rule!
    await seedDestinationCourse({
      institutionId: destA,
      code: "ALF-103",
      title: "Spring Compilers",
      academicYear: "2026-27",
      credits: "6 ECTS",
      periodLabel: "Second term",
      periodNormalized: "S2",
      languageLabel: "English",
      contents: "Parsing and code generation.",
    });
    // Course 4: compatible period (S1), incompatible language (German) -> excluded by language rule!
    await seedDestinationCourse({
      institutionId: destA,
      code: "ALF-104",
      title: "Betriebssysteme",
      academicYear: "2026-27",
      credits: "6 ECTS",
      periodLabel: "First term",
      periodNormalized: "S1",
      languageLabel: "German",
      contents: "Kernels and scheduling.",
    });
    // Course 5: DRAFT only (must never be counted in screening!).
    await seedDestinationCourse({
      institutionId: destA,
      code: "ALF-DRAFT",
      title: "Unpublished Draft",
      academicYear: "2026-27",
      credits: "6 ECTS",
      periodLabel: "First term",
      periodNormalized: "S1",
      languageLabel: "English",
      contents: "Draft syllabus.",
      publish: false,
    });

    // 6. Create real authenticated users.
    const studentA = await signUpVerified();
    const studentB = await signUpVerified();
    const teamUser = await signUpVerified();
    await grantTeamRole({ email: teamUser.email });
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1 AND role = 'student'",
      [teamUser.userId],
    );

    const otherInstStudent = await signUpVerified();
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1 AND role = 'student'",
      [otherInstStudent.userId],
    );
    await sql().query(
      `INSERT INTO identity.membership (user_id, role, scope_type, scope_id, valid_from)
       VALUES ($1, 'student', 'institution', $2, now() - interval '1 day')`,
      [otherInstStudent.userId, otherInst],
    );

    const headersA = await signInHeaders(studentA.email);
    const headersB = await signInHeaders(studentB.email);
    const headersTeam = await signInHeaders(teamUser.email);
    await sql().query(
      'UPDATE identity."user" SET two_factor_enabled = true WHERE id = $1',
      [teamUser.userId],
    );
    const headersOtherInst = await signInHeaders(otherInstStudent.email);

    // 7. Student A saves their academic context.
    const ctxRes = await putContextRoute(
      makeRequest("/api/estudiante/contexto", "PUT", headersA, {
        institutionId: originInst,
        degreeId: originDegree,
        studyPlanId: originPlan,
        academicYear: "2026-27",
        period: "S1",
        languages: ["English"],
      }),
    );
    expect(ctxRes.status).toBe(201);
    const { context: contextA } = (await ctxRes.json()) as {
      context: { id: string };
    };

    // 8. Student A requests screening -> 200 with accurate AR-12 counts, citations, and multi-offer grouping.
    // Freeze the clock to the current instant so the Madrid-day assertion is deterministic without branching.
    const fixedNow = new Date();
    let screeningRes: Response;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(fixedNow);
      screeningRes = await getScreeningRoute(
        makeRequest(
          `/api/estudiante/cribado?scope=followed&followedDestinationIds=${destA}`,
          "GET",
          headersA,
        ),
      );
    } finally {
      vi.useRealTimers();
    }
    expect(screeningRes.status).toBe(200);
    expect(screeningRes.headers.get("cache-control")).toBe("private, no-store");
    const { screening } = (await screeningRes.json()) as {
      screening: DestinationScreeningReport;
    };

    expect(screening.aiUsed).toBe(false);
    expect(screening.asOf).toBe(madridDate(fixedNow));
    expect(screening.contextId).toBe(contextA.id);
    expect(screening.evaluatedRuleIds).toEqual(
      [languageRuleId, periodRuleId].sort(),
    );
    // DEST-C (expired agreement) must NOT appear; only DEST-A and DEST-B.
    expect(screening.destinations).toHaveLength(2);
    expect(
      screening.destinations.map((d) => d.destinationInstitutionId),
    ).toEqual([destA, destB]);

    const alpha = screening.destinations[0];
    expect(alpha?.totalPlaces).toBe(5);
    expect(alpha?.offers).toHaveLength(2);
    expect(alpha?.coverage).toEqual({
      status: "disponible",
      totalCurrentEditions: 4,
      editionsWithContents: 4,
      editionsWithLearningOutcomes: 1,
      editionsWithAcademicDetails: 4,
    });
    // ALF-101 (3 ECTS, S1, English) -> candidata; ALF-102 (unknown period) -> no_confirmado;
    // ALF-103 (S2) -> excluida_por_norma; ALF-104 (German) -> excluida_por_norma.
    expect(alpha?.candidateCount).toBe(2);
    expect(alpha?.confirmedCandidateCount).toBe(1);
    expect(alpha?.unconfirmedCount).toBe(1);
    expect(alpha?.excludedByRuleCount).toBe(2);
    expect(alpha?.period.status).toBe("compatible");
    expect(alpha?.period.citations[0]?.ruleId).toBe(periodRuleId);
    expect(alpha?.language.status).toBe("compatible");
    expect(alpha?.language.citations[0]?.ruleId).toBe(languageRuleId);
    expect(alpha?.courses.find((c) => c.code === "ALF-101")?.creditsValue).toBe(
      "3",
    );
    expect(alpha?.courses.find((c) => c.code === "ALF-102")?.status).toBe(
      "no_confirmado",
    );
    expect(alpha?.courses.find((c) => c.code === "ALF-103")?.status).toBe(
      "excluida_por_norma",
    );
    expect(alpha?.courses.find((c) => c.code === "ALF-104")?.status).toBe(
      "excluida_por_norma",
    );

    const beta = screening.destinations[1];
    expect(beta?.coverage.status).toBe("sin_guias");
    expect(beta?.screeningStatus).toBe("sin_guias");
    expect(beta?.candidateCount).toBe(0);
    // The offer names a language. Without a guide there is no evidence
    // that any particular course is taught in it.
    expect(beta?.offers[0]?.languages).toEqual(["English"]);
    expect(beta?.language.status).toBe("desconocido");
    expect(beta?.guideEvidence).toEqual({
      requestedAcademicYear: "2026-27",
      guideAcademicYears: [],
      mismatchedEditionIds: null,
      teachingLanguages: [],
      editionsWithoutTeachingLanguage: 0,
    });
    expect(screening.checks).toEqual({
      dimensions: ["period", "teaching_language"],
      offerAccessChecked: false,
      languageCertificateChecked: false,
    });

    // Product rule guard: zero forbidden academic words anywhere in payload.
    expect(JSON.stringify(screening)).not.toMatch(FORBIDDEN_ACADEMIC_WORDS);

    expect(alpha?.guideEvidence.guideAcademicYears).toEqual([
      "2025-26",
      "2026-27",
    ]);
    expect(alpha?.offers.map((o) => o.destinationCentreName).sort()).toEqual([
      "Campus Norte",
      "Campus Sur",
    ]);
    await checkHomeScreening(
      await getActor(headersA),
      screening,
      fixedNow,
      offerA2,
      {
        destinationInstitutionId: destC,
        offerId: expiredOffer,
      },
    );

    // 9. Optional callId & programmeId filters + validation.
    const byProg2Res = await getScreeningRoute(
      makeRequest(
        `/api/estudiante/cribado?programmeId=${prog2}`,
        "GET",
        headersA,
      ),
    );
    expect(byProg2Res.status).toBe(200);
    const byProg2Body = (await byProg2Res.json()) as {
      screening: DestinationScreeningReport;
    };
    expect(byProg2Body.screening.destinations).toHaveLength(1);
    expect(byProg2Body.screening.destinations[0]?.totalPlaces).toBe(3);

    const byCall1Res = await getScreeningRoute(
      makeRequest(`/api/estudiante/cribado?callId=${call1}`, "GET", headersA),
    );
    expect(byCall1Res.status).toBe(200);
    const byCall1Body = (await byCall1Res.json()) as {
      screening: DestinationScreeningReport;
    };
    expect(byCall1Body.screening.destinations).toHaveLength(2);
    expect(byCall1Body.screening.destinations[0]?.totalPlaces).toBe(2);

    expect(
      (
        await getScreeningRoute(
          makeRequest(
            "/api/estudiante/cribado?callId=not-a-uuid",
            "GET",
            headersA,
          ),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await getScreeningRoute(
          makeRequest("/api/estudiante/cribado?programmeId=", "GET", headersA),
        )
      ).status,
    ).toBe(400);

    // 10. Negative tests across EVERY actor and tampered identifiers (zero existence leak).
    {
      using offers = vi.spyOn(institutions, "listOffers");
      const ids = new Set([destA]);
      const visitor = await getActor(new Headers());
      const other = await getActor(headersB);
      const target = { ownerUserId: studentA.userId };
      expect(
        await screenDestinationsForStudent(visitor, {}, fixedNow, ids),
      ).toEqual({ ok: false, error: "unauthenticated" });
      expect(
        await screenDestinationsForStudent(other, target, fixedNow, ids),
      ).toEqual({ ok: false, error: "forbidden" });
      expect(offers).not.toHaveBeenCalled();
    }

    // Visitor -> 401
    const visitorRes = await getScreeningRoute(
      makeRequest("/api/estudiante/cribado", "GET"),
    );
    expect(visitorRes.status).toBe(401);
    expect(visitorRes.headers.get("cache-control")).toBe("private, no-store");

    // Another student with tampered ownerUserId / victim contextId / random contextId -> 403
    expect(
      (
        await getScreeningRoute(
          makeRequest(
            `/api/estudiante/cribado?ownerUserId=${encodeURIComponent(studentA.userId)}`,
            "GET",
            headersB,
          ),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await getScreeningRoute(
          makeRequest(
            `/api/estudiante/cribado?contextId=${contextA.id}`,
            "GET",
            headersB,
          ),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await getScreeningRoute(
          makeRequest(
            `/api/estudiante/cribado?contextId=${randomUUID()}`,
            "GET",
            headersB,
          ),
        )
      ).status,
    ).toBe(403);

    // Student B cleanly without a saved context -> 200 with { screening: null }
    const emptyBRes = await getScreeningRoute(
      makeRequest("/api/estudiante/cribado", "GET", headersB),
    );
    expect(emptyBRes.status).toBe(200);
    expect(await emptyBRes.json()).toEqual({ screening: null });

    // Team member WITH 2FA (without student role or consent) -> 403
    expect(
      (
        await getScreeningRoute(
          makeRequest("/api/estudiante/cribado", "GET", headersTeam),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await getScreeningRoute(
          makeRequest(
            `/api/estudiante/cribado?ownerUserId=${encodeURIComponent(studentA.userId)}`,
            "GET",
            headersTeam,
          ),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await getScreeningRoute(
          makeRequest(
            `/api/estudiante/cribado?contextId=${contextA.id}`,
            "GET",
            headersTeam,
          ),
        )
      ).status,
    ).toBe(403);

    // Institution-scoped student from another institution -> 403 on Student A's context
    expect(
      (
        await getScreeningRoute(
          makeRequest(
            `/api/estudiante/cribado?contextId=${contextA.id}`,
            "GET",
            headersOtherInst,
          ),
        )
      ).status,
    ).toBe(403);

    // Owner whose membership was replaced by another institution -> 403 (UserResource institution mismatch!)
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1 AND role = 'student'",
      [studentA.userId],
    );
    await sql().query(
      `INSERT INTO identity.membership (user_id, role, scope_type, scope_id, valid_from)
       VALUES ($1, 'student', 'institution', $2, now() - interval '1 day')`,
      [studentA.userId, otherInst],
    );
    expect(
      (
        await getScreeningRoute(
          makeRequest("/api/estudiante/cribado", "GET", headersA),
        )
      ).status,
    ).toBe(403);

    // Owner with expired membership -> 403
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1 AND role = 'student'",
      [studentA.userId],
    );
    await sql().query(
      `INSERT INTO identity.membership (user_id, role, scope_type, scope_id, valid_from, valid_until)
       VALUES ($1, 'student', 'global', NULL, now() - interval '2 days', now() - interval '1 hour')`,
      [studentA.userId],
    );
    expect(
      (
        await getScreeningRoute(
          makeRequest("/api/estudiante/cribado", "GET", headersA),
        )
      ).status,
    ).toBe(403);

    // Owner with future membership -> 403
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1 AND role = 'student'",
      [studentA.userId],
    );
    await sql().query(
      `INSERT INTO identity.membership (user_id, role, scope_type, scope_id, valid_from)
       VALUES ($1, 'student', 'global', NULL, now() + interval '1 day')`,
      [studentA.userId],
    );
    expect(
      (
        await getScreeningRoute(
          makeRequest("/api/estudiante/cribado", "GET", headersA),
        )
      ).status,
    ).toBe(403);

    // Owner with all memberships revoked -> 403
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1 AND role = 'student'",
      [studentA.userId],
    );
    expect(
      (
        await getScreeningRoute(
          makeRequest("/api/estudiante/cribado", "GET", headersA),
        )
      ).status,
    ).toBe(403);

    // 11. Verify PII-free audit trail for screening evaluations.
    const { rows: auditRows } = await sql().query(
      `SELECT action, subject_type, subject_id, actor_user_id, metadata
       FROM audit.event
       WHERE subject_id = $1 AND action = 'engine.screening_evaluated'
       ORDER BY occurred_at`,
      [contextA.id],
    );
    const metadata = auditRows.map((row) => row.metadata);
    const common = { asOf: screening.asOf, aiUsed: false };
    expect(metadata).toHaveLength(5);
    expect(metadata).toContainEqual({
      ...common,
      scope: "full",
      destinationsCount: 2,
      offersCount: 3,
    });
    expect(metadata).toContainEqual({
      ...common,
      scope: "followed",
      destinationsCount: 1,
      offersCount: 2,
    });
    expect(metadata).toContainEqual({
      ...common,
      scope: "followed",
      destinationsCount: 2,
      offersCount: 3,
    });
    expect(metadata).toContainEqual(
      expect.objectContaining({ scope: "full", programmeId: prog2 }),
    );
    expect(metadata).toContainEqual(
      expect.objectContaining({ scope: "full", callId: call1 }),
    );
    for (const row of auditRows) {
      expect(row.actor_user_id).toBe(studentA.userId);
      expect(row.subject_type).toBe("student_context");
      expect(row.metadata).toMatchObject({ aiUsed: false });
      expect(JSON.stringify(row)).not.toContain(studentA.email);
    }
  });

  it("reports no_se_puede_comprobar and discards zero courses when no sourced rules exist for the origin institution", async () => {
    const noRulesInst = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `SCR-NORULES-${randomUUID().slice(0, 8)}`,
          name: "Universidad Sin Normas",
          country: "España",
          website: "https://norules.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const noRulesDegree = await requireSavedId(
      saveEntry(
        "degree",
        null,
        {
          institutionId: noRulesInst,
          name: "Grado Sin Normas",
          level: "Grado",
          ...source,
        },
        teamActor,
      ),
    );
    const destNoRules = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `SCR-DEST-NR-${randomUUID().slice(0, 6)}`,
          name: "Universidad Destino Sin Normas",
          country: "Suecia",
          website: "https://dest-nr.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const prog = await requireSavedId(
      saveProgramme(
        null,
        {
          code: `SCR-NR-P-${randomUUID().slice(0, 6)}`,
          name: "Programa Sin Normas",
          ...source,
        },
        teamActor,
      ),
    );
    const callId = await requireSavedId(
      saveCall(
        null,
        {
          programmeId: prog,
          institutionId: noRulesInst,
          academicYear: "2026-27",
          title: "Convocatoria Sin Normas 2026-27",
          ...source,
        },
        teamActor,
      ),
    );
    const agreementId = await requireSavedId(
      saveAgreement(
        null,
        {
          programmeId: prog,
          originInstitutionId: noRulesInst,
          destinationInstitutionId: destNoRules,
          validFrom: "2020-01-01",
          validUntil: "2099-12-31",
          ...source,
        },
        teamActor,
      ),
    );
    await requireSavedId(
      saveOffer(
        null,
        {
          callId,
          agreementId,
          degreeId: noRulesDegree,
          places: 2,
          months: "5",
          languages: ["Swedish"],
          ...source,
        },
        teamActor,
      ),
    );
    await seedDestinationCourse({
      institutionId: destNoRules,
      code: "NR-101",
      title: "Spring Swedish Systems",
      academicYear: "2026-27",
      credits: "7.5 hp",
      periodLabel: "Second term",
      periodNormalized: "S2",
      languageLabel: "Swedish",
      contents: "Systems programming.",
    });

    const student = await signUpVerified();
    const headers = await signInHeaders(student.email);
    const saveRes = await putContextRoute(
      makeRequest("/api/estudiante/contexto", "PUT", headers, {
        institutionId: noRulesInst,
        degreeId: noRulesDegree,
        academicYear: "2026-27",
        period: "S1",
        languages: ["English"],
      }),
    );
    expect(saveRes.status).toBe(201);

    const res = await getScreeningRoute(
      makeRequest("/api/estudiante/cribado", "GET", headers),
    );
    expect(res.status).toBe(200);
    const { screening } = (await res.json()) as {
      screening: DestinationScreeningReport;
    };
    expect(screening.destinations).toHaveLength(1);
    const dest = screening.destinations[0];
    expect(dest?.period).toEqual({
      status: "no_se_puede_comprobar",
      citations: [],
      reason: "no_applicable_sourced_rule",
    });
    expect(dest?.language).toEqual({
      status: "no_se_puede_comprobar",
      citations: [],
      reason: "no_applicable_sourced_rule",
    });
    expect(dest?.candidateCount).toBe(1);
    expect(dest?.unconfirmedCount).toBe(1);
    expect(dest?.excludedByRuleCount).toBe(0);
    expect(dest?.screeningStatus).toBe("sin_normas_verificables");
    const actor = await getActor(headers);
    const now = new Date();
    const options = { asOf: screening.asOf };
    expect(
      await screenDestinationsForStudent(actor, options, now, new Set()),
    ).toEqual({
      ok: true,
      screening: { ...screening, destinations: [] },
    });
    await expect(
      addDestinationInterest(actor, { destinationInstitutionId: destNoRules }),
    ).resolves.toMatchObject({ ok: true });
    const ids = new Set([destNoRules]);
    expect(
      await screenDestinationsForStudent(actor, options, now, ids),
    ).toEqual({ ok: true, screening });
  });
});

function findExplorerView(
  node: unknown,
  sectionComponent: unknown,
): ExplorerView | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findExplorerView(child, sectionComponent);
      if (found) return found;
    }
    return null;
  }
  const element = node as {
    type?: unknown;
    props?: { view?: ExplorerView; children?: unknown };
  };
  if (element.type === sectionComponent && element.props?.view) {
    return element.props.view;
  }
  return element.props?.children
    ? findExplorerView(element.props.children, sectionComponent)
    : null;
}

function extractExplorerView(
  tree: unknown,
  sectionComponent: unknown,
): ExplorerView {
  const view = findExplorerView(tree, sectionComponent);
  if (!view) {
    throw new Error(
      "ExplorerViewSection was not rendered by StudentExplorerPage",
    );
  }
  return view;
}

async function loadExplorerPageWithNextContext(nextContext: {
  headers: Headers;
}) {
  const webRequire = createRequire(
    new URL("../../apps/web/package.json", import.meta.url),
  );
  vi.doMock(webRequire.resolve("next/headers"), () => ({
    headers: async () => nextContext.headers,
  }));
  vi.doMock(webRequire.resolve("next/navigation"), () => ({
    redirect: (url: string) => {
      throw new Error(`Unexpected redirect: ${url}`);
    },
    forbidden: () => {
      throw new Error("Unexpected forbidden");
    },
    useRouter: vi.fn(),
    useSearchParams: vi.fn(),
  }));
  vi.doMock(webRequire.resolve("next-intl/server"), () => ({
    getTranslations: async () => (key: string) => key,
  }));
  const [{ default: StudentExplorerPage }, { ExplorerViewSection }] =
    await Promise.all([
      import("../../apps/web/src/app/estudiante/comparar/page.tsx"),
      import(
        "../../apps/web/src/app/estudiante/comparar/_explorer/explorer-view.tsx"
      ),
    ]);
  return { StudentExplorerPage, ExplorerViewSection };
}

describe("Madrid day agreement validity across Inicio, Plazos, Explorador and GET /api/estudiante/cribado (#361)", () => {
  it("aligns all four reads on Europe/Madrid midnight across winter, summer and New Year with inclusive agreement bounds", async () => {
    const nextContext = { headers: new Headers() };
    const { StudentExplorerPage, ExplorerViewSection } =
      await loadExplorerPageWithNextContext(nextContext);
    const originInst = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `MAD-ORIG-${randomUUID().slice(0, 8)}`,
          name: "Universidad Origen Medianoche",
          country: "España",
          website: "https://origin-mad.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const originDegree = await requireSavedId(
      saveEntry(
        "degree",
        null,
        {
          institutionId: originInst,
          name: "Grado Ficticio Medianoche",
          level: "Grado",
          ...source,
        },
        teamActor,
      ),
    );
    const agreementSpecs = [
      {
        key: "winterExpiring",
        name: "Destino Invierno Caduca 15",
        validFrom: "2026-01-01",
        validUntil: "2026-01-15",
        label: "winter before Madrid midnight (CET)",
        instant: "2026-01-15T22:59:59Z",
        expectedDay: "2026-01-15",
      },
      {
        key: "winterEntering",
        name: "Destino Invierno Entra 16",
        validFrom: "2026-01-16",
        validUntil: "2026-01-31",
        label: "winter at Madrid midnight (CET)",
        instant: "2026-01-15T23:00:00Z",
        expectedDay: "2026-01-16",
      },
      {
        key: "summerExpiring",
        name: "Destino Verano Caduca 15",
        validFrom: "2026-07-01",
        validUntil: "2026-07-15",
        label: "summer before Madrid midnight (CEST)",
        instant: "2026-07-15T21:59:59Z",
        expectedDay: "2026-07-15",
      },
      {
        key: "summerEntering",
        name: "Destino Verano Entra 16",
        validFrom: "2026-07-16",
        validUntil: "2026-07-31",
        label: "summer at Madrid midnight (CEST)",
        instant: "2026-07-15T22:00:00Z",
        expectedDay: "2026-07-16",
      },
      {
        key: "newYearExpiring",
        name: "Destino Año Viejo Caduca 31",
        validFrom: "2026-12-01",
        validUntil: "2026-12-31",
        label: "New Year Eve before Madrid midnight (CET)",
        instant: "2026-12-31T22:59:59Z",
        expectedDay: "2026-12-31",
      },
      {
        key: "newYearEntering",
        name: "Destino Año Nuevo Entra 1",
        validFrom: "2027-01-01",
        validUntil: null,
        label: "New Year Day at Madrid midnight (CET)",
        instant: "2026-12-31T23:00:00Z",
        expectedDay: "2027-01-01",
      },
    ] as const;

    type AgreementKey = (typeof agreementSpecs)[number]["key"];
    const seeded = {} as Record<
      AgreementKey,
      { destId: string; offerId: string; deadlineLabel: string }
    >;

    for (const spec of agreementSpecs) {
      const programmeId = await requireSavedId(
        saveProgramme(
          null,
          {
            code: `MAD-${spec.key.slice(0, 6).toUpperCase()}-${randomUUID().slice(0, 6)}`,
            name: `Programa ${spec.name}`,
            ...source,
          },
          teamActor,
        ),
      );
      const destId = await requireSavedId(
        saveEntry(
          "institution",
          null,
          {
            code: `MAD-${spec.key.slice(0, 8).toUpperCase()}-${randomUUID().slice(0, 6)}`,
            name: spec.name,
            country: "Países Bajos",
            website: `https://${spec.key.toLowerCase()}.example.test`,
            ...source,
          },
          teamActor,
        ),
      );
      const deadlineLabel = `Trámite ${spec.name}`;
      const callId = await requireSavedId(
        saveCall(
          null,
          {
            programmeId,
            institutionId: originInst,
            academicYear: "2026-27",
            title: `Convocatoria ${spec.name}`,
            deadlines: [
              {
                key: `hito_${spec.key.toLowerCase()}`,
                label: deadlineLabel,
                startsAt: "2025-12-01",
                endsAt: "2028-06-30",
                sourceUrl: `https://origin-mad.example.test/${spec.key}`,
                sourceQuote: `Cita ficticia de plazo para ${spec.name}.`,
              },
            ],
            ...source,
          },
          teamActor,
        ),
      );
      const agreementId = await requireSavedId(
        saveAgreement(
          null,
          {
            programmeId,
            originInstitutionId: originInst,
            destinationInstitutionId: destId,
            code: `AGR-${spec.key.toUpperCase()}`,
            validFrom: spec.validFrom,
            validUntil: spec.validUntil,
            ...source,
          },
          teamActor,
        ),
      );
      const offerId = await requireSavedId(
        saveOffer(
          null,
          {
            callId,
            agreementId,
            degreeId: originDegree,
            places: 2,
            months: "5",
            level: "Grado",
            languages: ["English"],
            sourceUrl: `https://origin-mad.example.test/oferta/${spec.key}`,
            sourceQuote: `Oferta ficticia para ${spec.name}.`,
          },
          teamActor,
        ),
      );
      seeded[spec.key] = { destId, offerId, deadlineLabel };
    }

    const student = await signUpVerified();
    const headers = await signInHeaders(student.email);
    await sql().query(
      `UPDATE identity.membership
       SET valid_from = '2020-01-01T00:00:00Z', valid_until = NULL
       WHERE user_id = $1 AND role = 'student'`,
      [student.userId],
    );

    const ctxRes = await putContextRoute(
      makeRequest("/api/estudiante/contexto", "PUT", headers, {
        institutionId: originInst,
        degreeId: originDegree,
        academicYear: "2026-27",
        period: "S1",
        languages: ["English"],
      }),
    );
    expect(ctxRes.status).toBe(201);

    const realActor = await getActor(headers);
    expect(realActor.kind).toBe("user");
    for (const spec of agreementSpecs) {
      const added = await addDestinationInterest(realActor, {
        destinationInstitutionId: seeded[spec.key].destId,
      });
      expect(added.ok).toBe(true);
    }

    const alignSessionToClock = async (at: Date) => {
      const expiresAt = new Date(at.getTime() + 7 * 24 * 60 * 60 * 1000);
      await sql().query(
        `UPDATE identity.session
         SET created_at = $2, updated_at = $2, expires_at = $3
         WHERE user_id = $1`,
        [student.userId, at, expiresAt],
      );
    };

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      nextContext.headers = headers;

      for (const spec of agreementSpecs) {
        const at = new Date(spec.instant);
        vi.setSystemTime(at);
        await alignSessionToClock(at);

        const actor = await getActor(headers);
        expect(actor.kind, `${spec.label}: session must stay valid`).toBe(
          "user",
        );
        if (actor.kind !== "user") throw new Error("unreachable");

        const expected = seeded[spec.key];

        // 1. Inicio
        const home = await getStudentHome(actor);
        expect(home.asOf, `${spec.label}: Inicio asOf`).toBe(spec.expectedDay);
        expect(
          home.destinations
            .filter((d) => d.coverage !== null)
            .map((d) => [d.institutionId, d.coverage]),
          `${spec.label}: Inicio active destination`,
        ).toEqual([[expected.destId, "sin_guias"]]);
        expect(
          home.deadlines.map((d) => d.label),
          `${spec.label}: Inicio deadlines`,
        ).toEqual([expected.deadlineLabel]);

        // 2. Plazos
        const agenda = await loadAgenda(actor);
        expect(agenda.state, `${spec.label}: Plazos state`).toBe("agenda");
        if (agenda.state !== "agenda") throw new Error("unreachable");
        expect(agenda.today, `${spec.label}: Plazos today`).toBe(
          spec.expectedDay,
        );
        expect(
          agenda.destinations
            .filter((d) => d.offers.length > 0)
            .map((d) => [d.id, d.offers.map((o) => o.offerId)]),
          `${spec.label}: Plazos active destination offers`,
        ).toEqual([[expected.destId, [expected.offerId]]]);

        // 3. Explorador
        const explorerTree = await StudentExplorerPage({
          searchParams: Promise.resolve({}),
        });
        const explorer = extractExplorerView(explorerTree, ExplorerViewSection);
        expect(explorer.rows).toHaveLength(agreementSpecs.length);
        expect(
          explorer.rows
            .filter((r) => r.offers.length > 0 || r.status !== "sin_oferta")
            .map((r) => [r.id, r.status, r.offers.map((o) => o.offerId)]),
          `${spec.label}: Explorador active destination`,
        ).toEqual([[expected.destId, "sin_guias", [expected.offerId]]]);

        // 4. GET /api/estudiante/cribado
        const screeningRes = await getScreeningRoute(
          makeRequest("/api/estudiante/cribado", "GET", headers),
        );
        expect(screeningRes.status, `${spec.label}: cribado HTTP`).toBe(200);
        const { screening } = (await screeningRes.json()) as {
          screening: DestinationScreeningReport;
        };
        expect(screening.asOf, `${spec.label}: cribado asOf`).toBe(
          spec.expectedDay,
        );
        expect(
          screening.destinations.map((d) => [
            d.destinationInstitutionId,
            d.offers.map((o) => o.offerId),
          ]),
          `${spec.label}: cribado active destinations`,
        ).toEqual([[expected.destId, [expected.offerId]]]);
      }

      // HTTP route must NOT open an asOf query parameter, while explicit programmatic asOf remains supported.
      const afterWinterMidnight = new Date("2026-01-15T23:00:00Z");
      vi.setSystemTime(afterWinterMidnight);
      await alignSessionToClock(afterWinterMidnight);

      const tamperedHttpRes = await getScreeningRoute(
        makeRequest("/api/estudiante/cribado?asOf=2026-01-15", "GET", headers),
      );
      expect(tamperedHttpRes.status).toBe(200);
      const { screening: tamperedScreening } =
        (await tamperedHttpRes.json()) as {
          screening: DestinationScreeningReport;
        };
      expect(tamperedScreening.asOf).toBe("2026-01-16");
      expect(
        tamperedScreening.destinations.map((d) => d.destinationInstitutionId),
      ).toEqual([seeded.winterEntering.destId]);

      const actorAtMidnight = await getActor(headers);
      expect(actorAtMidnight.kind).toBe("user");
      const explicitResult = await screenDestinationsForStudent(
        actorAtMidnight,
        { asOf: "2026-01-15" },
        afterWinterMidnight,
      );
      expect(explicitResult.ok).toBe(true);
      if (!explicitResult.ok || !explicitResult.screening) {
        throw new Error("unreachable");
      }
      expect(explicitResult.screening.asOf).toBe("2026-01-15");
      expect(
        explicitResult.screening.destinations.map(
          (d) => d.destinationInstitutionId,
        ),
      ).toEqual([seeded.winterExpiring.destId]);
    } finally {
      nextContext.headers = new Headers();
      vi.useRealTimers();
    }
  });

  it("tells a guide with text from a blank one, however long it is and however it is stored", async () => {
    const institutionId = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `SCR-BLANK-${randomUUID().slice(0, 8)}`,
          name: "Universidad Destino Textos",
          country: "Italia",
          website: "https://textos-scr.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const { editionId } = await seedDestinationCourse({
      institutionId,
      code: "TXT-1",
      title: "Texts",
      academicYear: "2026-27",
      credits: "6 ECTS",
      periodLabel: "First term",
      periodNormalized: "S1",
      languageLabel: "English",
      contents: "Any syllabus.",
    });
    const admin = await sql().connect();
    try {
      // Reading the stored size is only a safe answer while PostgreSQL tries to
      // compress these texts before moving them out of the row ("extended").
      const { rows: storage } = await admin.query(
        "select distinct attstorage from pg_attribute where attrelid = 'catalog.course_edition'::regclass and attname in ('contents', 'learning_outcomes')",
      );
      expect(storage).toEqual([{ attstorage: "x" }]);
      const long = randomBytes(6_000).toString("hex");
      for (const [text, says, other = text] of [
        ["Temario", true],
        [long, true],
        ["ñ".repeat(20_000), true],
        // Only the spaces at the start fit in what is read first.
        [`${" ".repeat(20_000)}Temario`, true],
        [`${" ".repeat(64)}T`, true],
        ["", false],
        [null, false],
        // Spaces alone, stored plain or compressed beside a longer text.
        ...[1, 64, 501, 1_900, 2_100, 20_000].flatMap((size) => [
          [" ".repeat(size), false] as const,
          [" ".repeat(size), false, long] as const,
        ]),
      ] as [string | null, boolean, (string | null)?][]) {
        await admin.query("begin");
        // Published texts never change: this skips that guard, only here.
        await admin.query("set local session_replication_role = replica");
        await admin.query(
          "update catalog.course_edition set contents = $1, learning_outcomes = $2 where id = $3",
          [text, other, editionId],
        );
        await admin.query("commit");
        expect(
          await listCurrentEditionsForInstitutions([institutionId]),
          `${text?.length} characters`,
        ).toMatchObject([
          {
            editionId,
            hasContents: says,
            hasLearningOutcomes: says || other === long,
          },
        ]);
      }
    } finally {
      admin.release();
    }
  });
});
