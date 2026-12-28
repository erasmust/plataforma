import { createHash, randomUUID } from "node:crypto";
import {
  associatePlanCourse,
  createCourseDraft,
  type FieldFragmentRefs,
  publishCourseEdition,
  resolveCourse,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { getAuth, grantTeamRole } from "@ea/identity";
import { saveEntry } from "@ea/institutions";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  recordCaptureReview,
  registerSource,
} from "@ea/sources";
import { afterAll, describe, expect, it } from "vitest";
import { GET as getStudyCoursesRoute } from "../../apps/web/src/app/api/estudiante/asignaturas/route.ts";
import {
  DELETE as deleteByIdRoute,
  GET as getByIdRoute,
  PATCH as patchByIdRoute,
  PUT as putByIdRoute,
} from "../../apps/web/src/app/api/estudiante/contexto/[contextId]/route.ts";
import {
  DELETE as deleteOwnRoute,
  GET as getOwnRoute,
  PATCH as patchOwnRoute,
  PUT as putOwnRoute,
} from "../../apps/web/src/app/api/estudiante/contexto/route.ts";
import {
  closeSql,
  cookieHeaders,
  newEmail,
  PASSWORD,
  pageHeaders,
  sql,
  verificationTokenFor,
} from "./helpers.ts";

const teamActor = "synthetic-context-setup-team";
const source = {
  sourceUrl: "https://example.test/context-setup",
  sourceQuote: "Fuente académica ficticia para pruebas de contexto.",
};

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

async function requireSavedId(
  promise: Promise<{ ok: true; id: string } | { ok: false; error: string }>,
): Promise<string> {
  const res = await promise;
  if (!res.ok) throw new Error(res.error);
  return res.id;
}

function makeRequest(
  path: string,
  method: "GET" | "PUT" | "PATCH" | "DELETE",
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

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("student academic context and UserResource authorization through real route handlers (I2-08)", () => {
  it("enforces owner-only UserResource access, rejects tampered IDs, team without consent, and supports self-deletion", async () => {
    // 1. Seed two synthetic institutions, degrees, plan/cohort and a foreign origin course.
    const instA = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: "CTX-INST-A",
          name: "Universidad Origen A",
          country: "España",
          website: "https://a.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const degreeA = await requireSavedId(
      saveEntry(
        "degree",
        null,
        {
          institutionId: instA,
          name: "Grado A",
          level: "Grado",
          ...source,
        },
        teamActor,
      ),
    );
    const planA = await requireSavedId(
      saveEntry(
        "studyPlan",
        null,
        {
          degreeId: degreeA,
          code: "PLAN-A-2026",
          validFrom: "2026-09-01",
          ...source,
        },
        teamActor,
      ),
    );
    const cohortA = await requireSavedId(
      saveEntry(
        "planCohort",
        null,
        {
          studyPlanId: planA,
          academicYear: "2026-27",
          ...source,
        },
        teamActor,
      ),
    );
    const instB = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: "CTX-INST-B",
          name: "Universidad Origen B",
          country: "España",
          website: "https://b.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const degreeB = await requireSavedId(
      saveEntry(
        "degree",
        null,
        {
          institutionId: instB,
          name: "Grado B",
          level: "Grado",
          ...source,
        },
        teamActor,
      ),
    );
    const courseB1 = await resolveCourse(
      {
        institutionId: instB,
        code: "CTX-201",
        title: "Sistemas Ficticios B",
      },
      teamActor,
    );

    // 2. Create real authenticated users: Student A, Student B, Team Member (with MFA), and Institution-Scoped Student C.
    const studentA = await signUpVerified();
    const studentB = await signUpVerified();
    const teamUser = await signUpVerified();
    await grantTeamRole({ email: teamUser.email });
    // Revoke teamUser's initial student membership so teamUser is pure global team+MFA.
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1 AND role = 'student'",
      [teamUser.userId],
    );

    const scopedStudent = await signUpVerified();
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1 AND role = 'student'",
      [scopedStudent.userId],
    );
    await sql().query(
      `INSERT INTO identity.membership (user_id, role, scope_type, scope_id, valid_from)
       VALUES ($1, 'student', 'institution', $2, now() - interval '1 day')`,
      [scopedStudent.userId, instA],
    );

    const headersA = await signInHeaders(studentA.email);
    const headersB = await signInHeaders(studentB.email);
    const headersTeam = await signInHeaders(teamUser.email);
    await sql().query(
      'UPDATE identity."user" SET two_factor_enabled = true WHERE id = $1',
      [teamUser.userId],
    );
    const headersScoped = await signInHeaders(scopedStudent.email);

    // The published courses of some studies (M6-26) are only for students.
    const studies = `/api/estudiante/asignaturas?${new URLSearchParams({
      institutionId: instA,
      degreeId: degreeA,
    })}`;
    for (const [headers, status] of [
      [undefined, 401],
      [headersTeam, 403],
      [headersScoped, 403],
      [headersA, 200],
    ] as const) {
      const response = await getStudyCoursesRoute(
        makeRequest(studies, "GET", headers),
      );
      expect(response.status).toBe(status);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      if (status !== 200) {
        expect(Object.keys(await response.json())).toEqual(["error"]);
      }
    }

    // 3. Visitor gets 401 across GET/PUT/DELETE.
    expect(
      (await getOwnRoute(makeRequest("/api/estudiante/contexto", "GET")))
        .status,
    ).toBe(401);
    expect(
      (
        await putOwnRoute(
          makeRequest("/api/estudiante/contexto", "PUT", undefined, {
            institutionId: instA,
            degreeId: degreeA,
            period: "S1",
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (await deleteOwnRoute(makeRequest("/api/estudiante/contexto", "DELETE")))
        .status,
    ).toBe(401);

    // 4. Student A creates their own academic context (resolving studyPlanId from planCohortId).
    const createRes = await putOwnRoute(
      makeRequest("/api/estudiante/contexto", "PUT", headersA, {
        institutionId: instA,
        degreeId: degreeA,
        planCohortId: cohortA,
        academicYear: "2026-27",
        period: "S1",
        languages: ["Inglés", "inglés"],
      }),
    );
    expect(createRes.status).toBe(201);
    expect(createRes.headers.get("cache-control")).toBe("private, no-store");
    const createdBody = (await createRes.json()) as {
      created: boolean;
      context: {
        id: string;
        userId: string;
        institutionId: string;
        degreeId: string;
        studyPlanId: string | null;
        planCohortId: string | null;
        period: string;
        languages: string[];
        originCourseIds: string[];
      };
    };
    expect(createdBody.created).toBe(true);
    expect(createdBody.context.userId).toBe(studentA.userId);
    expect(createdBody.context.studyPlanId).toBe(planA);
    expect(createdBody.context.languages).toEqual(["Inglés"]);
    expect(createdBody.context.originCourseIds).toEqual([]);

    const contextIdA = createdBody.context.id;

    // S-20: explicit identifiers must not distinguish missing and private
    // profiles, even for an authenticated student who has no profile yet.
    const missingId = randomUUID();
    const byId = (id: string) => ({
      params: Promise.resolve({ contextId: id }),
    });
    const pathFor = (id: string) => `/api/estudiante/contexto/${id}`;
    const ownRead = await getByIdRoute(
      makeRequest(pathFor(contextIdA), "GET", headersA),
      byId(contextIdA),
    );
    expect(ownRead.status).toBe(200);
    expect(await ownRead.json()).toEqual({ context: createdBody.context });
    for (const headers of [
      headersA,
      headersB,
      headersTeam,
      headersScoped,
      undefined,
    ]) {
      const expected = headers ? "forbidden" : "unauthenticated";
      const inaccessible =
        headers === headersA ? [missingId] : [contextIdA, missingId];
      for (const id of inaccessible) {
        for (const [method, route, body] of [
          ["GET", getByIdRoute],
          ["DELETE", deleteByIdRoute],
          [
            "PATCH",
            patchByIdRoute,
            {
              originCourseIds: [],
              expectedUpdatedAt: new Date().toISOString(),
            },
          ],
          [
            "PUT",
            putByIdRoute,
            { institutionId: instA, degreeId: degreeA, period: "S1" },
          ],
        ] as const) {
          const response = await route(
            makeRequest(pathFor(id), method, headers, body),
            byId(id),
          );
          expect.soft(response.status, method).toBe(headers ? 403 : 401);
          expect
            .soft(await response.json(), method)
            .toEqual({ error: expected });
          expect(response.headers.get("cache-control")).toBe(
            "private, no-store",
          );
        }
      }
    }
    const empty = await getOwnRoute(
      makeRequest("/api/estudiante/contexto", "GET", headersB),
    );
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ context: null });
    const invalid = await getByIdRoute(
      makeRequest(pathFor("invalid"), "GET", headersA),
      byId("invalid"),
    );
    expect(invalid.status).toBe(400);

    // 5. Rejects unknown fields (files/transcripts/grades/ownerUserId spoofing) and mismatched institution references.
    expect(
      (
        await putOwnRoute(
          makeRequest("/api/estudiante/contexto", "PUT", headersA, {
            institutionId: instA,
            degreeId: degreeA,
            period: "S1",
            transcript: "expediente.pdf",
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await putOwnRoute(
          makeRequest("/api/estudiante/contexto", "PUT", headersA, {
            institutionId: instA,
            degreeId: degreeB,
            period: "S1",
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await putOwnRoute(
          makeRequest("/api/estudiante/contexto", "PUT", headersA, {
            institutionId: instA,
            degreeId: degreeA,
            period: "S1",
            originCourseIds: [courseB1.id],
          }),
        )
      ).status,
    ).toBe(400);

    // 6. Negative tests — ANOTHER STUDENT cannot read, overwrite or delete Student A's context via tampered IDs.
    expect(
      (
        await getByIdRoute(
          makeRequest(
            `/api/estudiante/contexto/${contextIdA}`,
            "GET",
            headersB,
          ),
          { params: Promise.resolve({ contextId: contextIdA }) },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await putByIdRoute(
          makeRequest(
            `/api/estudiante/contexto/${contextIdA}`,
            "PUT",
            headersB,
            {
              institutionId: instB,
              degreeId: degreeB,
              period: "S2",
            },
          ),
          { params: Promise.resolve({ contextId: contextIdA }) },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await deleteByIdRoute(
          makeRequest(
            `/api/estudiante/contexto/${contextIdA}`,
            "DELETE",
            headersB,
          ),
          { params: Promise.resolve({ contextId: contextIdA }) },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await getOwnRoute(
          makeRequest(
            `/api/estudiante/contexto?ownerUserId=${encodeURIComponent(studentA.userId)}`,
            "GET",
            headersB,
          ),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await deleteOwnRoute(
          makeRequest(
            `/api/estudiante/contexto?ownerUserId=${encodeURIComponent(studentA.userId)}`,
            "DELETE",
            headersB,
          ),
        )
      ).status,
    ).toBe(403);

    // 7. Negative tests — TEAM MEMBER WITH MFA (without consent) gets 403 on Student A's context.
    expect(
      (
        await getByIdRoute(
          makeRequest(
            `/api/estudiante/contexto/${contextIdA}`,
            "GET",
            headersTeam,
          ),
          { params: Promise.resolve({ contextId: contextIdA }) },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await deleteByIdRoute(
          makeRequest(
            `/api/estudiante/contexto/${contextIdA}`,
            "DELETE",
            headersTeam,
          ),
          { params: Promise.resolve({ contextId: contextIdA }) },
        )
      ).status,
    ).toBe(403);

    // 8. Negative test — INSTITUTION-SCOPED STUDENT (instA) tampering institutionId=instB gets 403,
    // while saving under their own instA succeeds.
    expect(
      (
        await putOwnRoute(
          makeRequest("/api/estudiante/contexto", "PUT", headersScoped, {
            institutionId: instB,
            degreeId: degreeB,
            period: "S1",
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await putOwnRoute(
          makeRequest("/api/estudiante/contexto", "PUT", headersScoped, {
            institutionId: instA,
            degreeId: degreeA,
            period: "S2",
            languages: ["Alemán"],
          }),
        )
      ).status,
    ).toBe(201);

    // 9. Student A updates and then self-deletes their own context cleanly.
    const updateRes = await putByIdRoute(
      makeRequest(`/api/estudiante/contexto/${contextIdA}`, "PUT", headersA, {
        institutionId: instA,
        degreeId: degreeA,
        studyPlanId: planA,
        academicYear: "2027-28",
        period: "anual",
        languages: ["Inglés", "Francés"],
      }),
      { params: Promise.resolve({ contextId: contextIdA }) },
    );
    expect(updateRes.status).toBe(200);

    const readBack = await getOwnRoute(
      makeRequest("/api/estudiante/contexto", "GET", headersA),
    );
    expect(readBack.status).toBe(200);
    const readJson = (await readBack.json()) as {
      context: { period: string; languages: string[] } | null;
    };
    expect(readJson.context?.period).toBe("anual");
    expect(readJson.context?.languages).toEqual(["Inglés", "Francés"]);

    const delRes = await deleteOwnRoute(
      makeRequest("/api/estudiante/contexto", "DELETE", headersA),
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true, id: contextIdA });

    const afterDel = await getOwnRoute(
      makeRequest("/api/estudiante/contexto", "GET", headersA),
    );
    expect(afterDel.status).toBe(200);
    expect(await afterDel.json()).toEqual({ context: null });
    const deletedById = await getByIdRoute(
      makeRequest(pathFor(contextIdA), "GET", headersA),
      byId(contextIdA),
    );
    expect(deletedById.status).toBe(403);
    expect(await deletedById.json()).toEqual({ error: "forbidden" });

    // 10. Audit trail records create, update and delete with opaque IDs only (zero emails or texts).
    const { rows: auditRows } = await sql().query(
      "SELECT action, subject_type, subject_id, actor_user_id, metadata::text AS metadata FROM audit.event WHERE subject_id = $1 ORDER BY occurred_at",
      [contextIdA],
    );
    expect(auditRows).toEqual([
      {
        action: "mobility.context_created",
        subject_type: "student_context",
        subject_id: contextIdA,
        actor_user_id: studentA.userId,
        metadata: "{}",
      },
      {
        action: "mobility.context_updated",
        subject_type: "student_context",
        subject_id: contextIdA,
        actor_user_id: studentA.userId,
        metadata: "{}",
      },
      {
        action: "mobility.context_deleted",
        subject_type: "student_context",
        subject_id: contextIdA,
        actor_user_id: studentA.userId,
        metadata: "{}",
      },
    ]);
  });

  it("applies the same accreditation on PUT and PATCH while preserving prior selections and protecting concurrent edits", async () => {
    const suffix = randomUUID().slice(0, 8);
    const guideProfile: ConnectorExtractionProfile = {
      profileId: `synthetic-ctx-patch-${suffix}`,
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

    async function seedPublished(
      institutionId: string,
      code: string,
      title: string,
    ) {
      const registered = await registerSource({
        institutionId,
        url: `https://example.test/m6-13/${code}/${randomUUID()}`,
        kind: "html",
        connector: guideProfile.profileId,
      });
      const courseRecord = await resolveCourse(
        { institutionId, code, title },
        teamActor,
      );
      const bytes = Buffer.from(
        `<h1>${title}</h1><p>Code: ${code}</p><p>Credits: 6 ECTS</p>
         <p>Period: S1</p><p>Language: Español</p>
         <p id="contents">Contenidos sintéticos.</p><p id="outcomes">Resultados sintéticos.</p>`,
      );
      const captureId = randomUUID();
      const fileKey = `captures/${createHash("sha256").update(bytes).digest("hex")}`;
      await sql().query(
        `INSERT INTO sources.capture (id, source_id, source_url, status, content_type, file_key, captured_at)
         VALUES ($1, $2, $3, 'downloaded', 'text/html', $4, now())`,
        [captureId, registered.id, registered.url, fileKey],
      );
      const extracted = await extractCapture({
        captureId,
        profile: guideProfile,
        files: {
          get: async () => bytes,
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
      const refs: FieldFragmentRefs = {};
      for (const fragment of extracted.fragments) {
        if (fragment.field === "section") continue;
        const list = refs[fragment.field] ?? [];
        list.push(fragment.id);
        refs[fragment.field] = list;
      }
      const draft = await createCourseDraft(
        {
          courseId: courseRecord.id,
          academicYear: "2026-27",
          extractionId: extracted.extraction.id,
          fieldFragmentRefs: refs,
          periodNormalized: "S1",
        },
        teamActor,
      );
      await publishCourseEdition(draft.id, teamActor);
      return courseRecord;
    }

    const inst = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `M613-INST-${suffix}`,
          name: `Universidad M613 ${suffix}`,
          country: "ES",
          website: "https://m613.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const deg1 = await requireSavedId(
      saveEntry(
        "degree",
        null,
        {
          institutionId: inst,
          name: `Grado Uno ${suffix}`,
          level: "Grado",
          ...source,
        },
        teamActor,
      ),
    );
    const deg2 = await requireSavedId(
      saveEntry(
        "degree",
        null,
        {
          institutionId: inst,
          name: `Grado Dos ${suffix}`,
          level: "Grado",
          ...source,
        },
        teamActor,
      ),
    );
    const plan1A = await requireSavedId(
      saveEntry(
        "studyPlan",
        null,
        {
          degreeId: deg1,
          code: `P1A-${suffix}`,
          validFrom: "2026-01-01",
          ...source,
        },
        teamActor,
      ),
    );
    const plan1B = await requireSavedId(
      saveEntry(
        "studyPlan",
        null,
        {
          degreeId: deg1,
          code: `P1B-${suffix}`,
          validFrom: "2026-01-01",
          ...source,
        },
        teamActor,
      ),
    );
    const plan2 = await requireSavedId(
      saveEntry(
        "studyPlan",
        null,
        {
          degreeId: deg2,
          code: `P2-${suffix}`,
          validFrom: "2026-01-01",
          ...source,
        },
        teamActor,
      ),
    );

    const accreditedCourse = await seedPublished(
      inst,
      `P1A-101-${suffix}`,
      "Algoritmos Plan 1A",
    );
    await associatePlanCourse(
      { studyPlanId: plan1A, courseId: accreditedCourse.id, yearOfStudy: 1 },
      teamActor,
    );

    const otherPlanCourse = await seedPublished(
      inst,
      `P1B-101-${suffix}`,
      "Redes Plan 1B",
    );
    await associatePlanCourse(
      { studyPlanId: plan1B, courseId: otherPlanCourse.id, yearOfStudy: 2 },
      teamActor,
    );

    const otherDegreeCourse = await seedPublished(
      inst,
      `P2-101-${suffix}`,
      "Derecho Grado Dos",
    );
    await associatePlanCourse(
      { studyPlanId: plan2, courseId: otherDegreeCourse.id, yearOfStudy: 1 },
      teamActor,
    );

    const unpublishedPlanCourse = await resolveCourse(
      {
        institutionId: inst,
        code: `P1A-UNPUB-${suffix}`,
        title: "Materia sin guía publicada",
      },
      teamActor,
    );
    await associatePlanCourse(
      { studyPlanId: plan1A, courseId: unpublishedPlanCourse.id },
      teamActor,
    );

    // Legacy previously selected course (at same institution, without plan link).
    const legacyUnavailable = await resolveCourse(
      {
        institutionId: inst,
        code: `LEG-${suffix}`,
        title: "Asignatura previa indisponible",
      },
      teamActor,
    );

    const cohort1B = await requireSavedId(
      saveEntry(
        "planCohort",
        null,
        {
          studyPlanId: plan1B,
          academicYear: "2026-27",
          ...source,
        },
        teamActor,
      ),
    );
    // This course legitimately belongs to both degrees.
    await associatePlanCourse(
      { studyPlanId: plan2, courseId: accreditedCourse.id },
      teamActor,
    );

    const owner = await signUpVerified();
    const otherStudent = await signUpVerified();
    const teamUser = await signUpVerified();
    await grantTeamRole({ email: teamUser.email });
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1 AND role = 'student'",
      [teamUser.userId],
    );
    const headersOwner = await signInHeaders(owner.email);
    const headersOther = await signInHeaders(otherStudent.email);
    const headersTeam = await signInHeaders(teamUser.email);
    await sql().query(
      'UPDATE identity."user" SET two_factor_enabled = true WHERE id = $1',
      [teamUser.userId],
    );

    const profile = {
      institutionId: inst,
      degreeId: deg1,
      studyPlanId: plan1A,
      academicYear: "2026-27",
      period: "S1",
      languages: ["Inglés"],
    };
    const put = (data: unknown) =>
      putOwnRoute(
        makeRequest("/api/estudiante/contexto", "PUT", headersOwner, data),
      );

    for (const id of [
      otherPlanCourse.id,
      otherDegreeCourse.id,
      unpublishedPlanCourse.id,
      legacyUnavailable.id,
    ]) {
      const badCreation = await put({ ...profile, originCourseIds: [id] });
      expect(badCreation.status).toBe(400);
      expect(await badCreation.json()).toEqual({ error: "reference" });
    }

    const createdRes = await put(profile);
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as {
      context: { id: string; updatedAt: string };
    };
    const contextId = created.context.id;
    const initialUpdatedAt = created.context.updatedAt;

    // Simulate a selection persisted before plan accreditation was required.
    await sql().query(
      "UPDATE mobility.student_context SET origin_course_ids = $1 WHERE id = $2",
      [[legacyUnavailable.id], contextId],
    );

    // 1. Visitor -> 401; foreign student & team -> 403 on PATCH.
    expect(
      (
        await patchOwnRoute(
          makeRequest("/api/estudiante/contexto", "PATCH", undefined, {
            originCourseIds: [accreditedCourse.id],
            expectedUpdatedAt: initialUpdatedAt,
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await patchByIdRoute(
          makeRequest(
            `/api/estudiante/contexto/${contextId}`,
            "PATCH",
            headersOther,
            {
              originCourseIds: [accreditedCourse.id],
              expectedUpdatedAt: initialUpdatedAt,
            },
          ),
          { params: Promise.resolve({ contextId }) },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await patchByIdRoute(
          makeRequest(
            `/api/estudiante/contexto/${contextId}`,
            "PATCH",
            headersTeam,
            {
              originCourseIds: [accreditedCourse.id],
              expectedUpdatedAt: initialUpdatedAt,
            },
          ),
          { params: Promise.resolve({ contextId }) },
        )
      ).status,
    ).toBe(403);

    // 2. Rejects profile fields on PATCH (strict schema).
    expect(
      (
        await patchOwnRoute(
          makeRequest("/api/estudiante/contexto", "PATCH", headersOwner, {
            originCourseIds: [accreditedCourse.id],
            expectedUpdatedAt: initialUpdatedAt,
            period: "S2",
          }),
        )
      ).status,
    ).toBe(400);

    // 3. Rejects unaccredited courses: other plan of same degree, other degree of same institution, and unpublished course.
    for (const forbiddenCourseId of [
      otherPlanCourse.id,
      otherDegreeCourse.id,
      unpublishedPlanCourse.id,
    ]) {
      const badEdit = await put({
        ...profile,
        originCourseIds: [legacyUnavailable.id, forbiddenCourseId],
        expectedUpdatedAt: initialUpdatedAt,
      });
      expect(badEdit.status).toBe(400);
      expect(await badEdit.json()).toEqual({ error: "reference" });

      const badRes = await patchOwnRoute(
        makeRequest("/api/estudiante/contexto", "PATCH", headersOwner, {
          originCourseIds: [legacyUnavailable.id, forbiddenCourseId],
          expectedUpdatedAt: initialUpdatedAt,
        }),
      );
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toEqual({ error: "reference" });
    }

    // 4. Accepts accredited course while preserving previously selected unavailable course AND profile fields.
    const patchOk = await patchOwnRoute(
      makeRequest("/api/estudiante/contexto", "PATCH", headersOwner, {
        originCourseIds: [legacyUnavailable.id, accreditedCourse.id],
        expectedUpdatedAt: initialUpdatedAt,
      }),
    );
    expect(patchOk.status).toBe(200);
    expect(patchOk.headers.get("cache-control")).toBe("private, no-store");
    const patched = (await patchOk.json()) as {
      context: {
        period: string;
        languages: string[];
        originCourseIds: string[];
        updatedAt: string;
      };
    };
    expect(patched.context.period).toBe("S1");
    expect(patched.context.languages).toEqual(["Inglés"]);
    expect(patched.context.originCourseIds).toEqual([
      legacyUnavailable.id,
      accreditedCourse.id,
    ]);
    expect(patched.context.updatedAt).not.toBe(initialUpdatedAt);

    // 5. Optimistic concurrency: stale expectedUpdatedAt on PUT (Tab A profile edit) gets 409 and does NOT overwrite courses.
    const stalePut = await putOwnRoute(
      makeRequest("/api/estudiante/contexto", "PUT", headersOwner, {
        institutionId: inst,
        degreeId: deg1,
        studyPlanId: plan1A,
        academicYear: "2026-27",
        period: "anual",
        languages: ["Inglés", "Francés"],
        originCourseIds: [legacyUnavailable.id],
        expectedUpdatedAt: initialUpdatedAt,
      }),
    );
    expect(stalePut.status).toBe(409);
    expect(await stalePut.json()).toEqual({ error: "conflict" });

    // A first visit left open in another tab only creates: it never replaces the profile.
    const lateCreation = await putOwnRoute(
      makeRequest("/api/estudiante/contexto", "PUT", headersOwner, {
        institutionId: inst,
        degreeId: deg1,
        period: "anual",
        expectedUpdatedAt: null,
      }),
    );
    expect(lateCreation.status).toBe(409);
    expect(await lateCreation.json()).toEqual({ error: "conflict" });

    // 6. Fresh PUT succeeds and advances updatedAt; stale PATCH then gets 409 without overwriting profile.
    const freshPut = await putOwnRoute(
      makeRequest("/api/estudiante/contexto", "PUT", headersOwner, {
        institutionId: inst,
        degreeId: deg1,
        studyPlanId: plan1A,
        academicYear: "2026-27",
        period: "S2",
        languages: ["Inglés", "Francés"],
        originCourseIds: [legacyUnavailable.id, accreditedCourse.id],
        expectedUpdatedAt: patched.context.updatedAt,
      }),
    );
    expect(freshPut.status).toBe(200);
    const updatedProfile = (await freshPut.json()) as {
      context: { updatedAt: string };
    };

    const stalePatch = await patchOwnRoute(
      makeRequest("/api/estudiante/contexto", "PATCH", headersOwner, {
        originCourseIds: [],
        expectedUpdatedAt: patched.context.updatedAt,
      }),
    );
    expect(stalePatch.status).toBe(409);
    expect(await stalePatch.json()).toEqual({ error: "conflict" });

    // Verify stored row kept both the S2 profile update and both selected courses.
    const checkAfter = await getOwnRoute(
      makeRequest("/api/estudiante/contexto", "GET", headersOwner),
    );
    const finalRow = (await checkAfter.json()) as {
      context: {
        period: string;
        languages: string[];
        originCourseIds: string[];
      };
    };
    expect(finalRow.context.period).toBe("S2");
    expect(finalRow.context.languages).toEqual(["Inglés", "Francés"]);
    expect(finalRow.context.originCourseIds).toEqual([
      legacyUnavailable.id,
      accreditedCourse.id,
    ]);

    // A degree-wide selection accepts courses in either current plan.
    const withoutPlan = await put({
      ...profile,
      studyPlanId: null,
      originCourseIds: [
        legacyUnavailable.id,
        accreditedCourse.id,
        otherPlanCourse.id,
      ],
      expectedUpdatedAt: updatedProfile.context.updatedAt,
    });
    expect(withoutPlan.status).toBe(200);
    const union = (await withoutPlan.json()).context;
    expect(union.studyPlanId).toBeNull();

    // Selecting a cohort resolves its plan before validation. Existing courses,
    // including the one outside the new scope, survive profile edits.
    const cohortProfile = {
      ...profile,
      studyPlanId: null,
      planCohortId: cohort1B,
    };
    const invalidCohortAddition = await put({
      ...cohortProfile,
      originCourseIds: [...union.originCourseIds, otherDegreeCourse.id],
      expectedUpdatedAt: union.updatedAt,
    });
    expect(invalidCohortAddition.status).toBe(400);
    expect(await invalidCohortAddition.json()).toEqual({ error: "reference" });
    const changedPlan = await put({
      ...cohortProfile,
      originCourseIds: union.originCourseIds,
      expectedUpdatedAt: union.updatedAt,
    });
    expect(changedPlan.status).toBe(200);
    const narrowed = (await changedPlan.json()).context;
    expect(narrowed.studyPlanId).toBe(plan1B);
    expect(narrowed.originCourseIds).toEqual(union.originCourseIds);

    const changeDegree = {
      ...profile,
      degreeId: deg2,
      studyPlanId: plan2,
      originCourseIds: [...narrowed.originCourseIds, otherDegreeCourse.id],
      expectedUpdatedAt: narrowed.updatedAt,
    };
    const [first, second] = await Promise.all([
      put(changeDegree),
      put(changeDegree),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const changed = (await (first.ok ? first : second).json()).context;
    expect(changed.originCourseIds).toEqual(changeDegree.originCourseIds);

    const nextInstitution = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `NEXT-${suffix}`,
          name: "Universidad de cambio",
          country: "ES",
          website: "https://next.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const nextDegree = await requireSavedId(
      saveEntry(
        "degree",
        null,
        {
          institutionId: nextInstitution,
          name: "Grado de cambio",
          level: "Grado",
          ...source,
        },
        teamActor,
      ),
    );
    const universityChange = {
      ...profile,
      institutionId: nextInstitution,
      degreeId: nextDegree,
      studyPlanId: null,
      expectedUpdatedAt: changed.updatedAt,
    };
    const carryToOtherInstitution = await put({
      ...universityChange,
      originCourseIds: [accreditedCourse.id],
    });
    expect(carryToOtherInstitution.status).toBe(400);
    expect(await carryToOtherInstitution.json()).toEqual({
      error: "reference",
    });

    // 7. Explicitly removing the unavailable course with fresh expectedUpdatedAt succeeds.
    const removeUnavailable = await patchOwnRoute(
      makeRequest("/api/estudiante/contexto", "PATCH", headersOwner, {
        originCourseIds: [accreditedCourse.id],
        expectedUpdatedAt: changed.updatedAt,
      }),
    );
    expect(removeUnavailable.status).toBe(200);
    const cleaned = (await removeUnavailable.json()) as {
      context: { originCourseIds: string[]; updatedAt: string };
    };
    expect(cleaned.context.originCourseIds).toEqual([accreditedCourse.id]);
    const reAdd = await put({
      degreeId: deg2,
      institutionId: inst,
      studyPlanId: plan2,
      period: "S1",
      originCourseIds: [legacyUnavailable.id, accreditedCourse.id],
      expectedUpdatedAt: cleaned.context.updatedAt,
    });
    expect(reAdd.status).toBe(400);
    expect(await reAdd.json()).toEqual({ error: "reference" });

    const moved = await put({
      ...universityChange,
      expectedUpdatedAt: cleaned.context.updatedAt,
      originCourseIds: [],
    });
    expect(moved.status).toBe(200);
    expect((await moved.json()).context.originCourseIds).toEqual([]);
  });
});
