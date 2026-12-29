import { randomUUID } from "node:crypto";
import { closeDb } from "@ea/db";
import {
  type ActiveMembership,
  type Actor,
  getAuth,
  grantTeamRole,
  loadUserActorByEmail,
} from "@ea/identity";
import {
  saveAgreement,
  saveCall,
  saveEntry,
  saveOffer,
  saveProgramme,
} from "@ea/institutions";
import {
  addDestinationInterest,
  clearDestinationInterests,
  getDestinationInterest,
  isFinalist,
  listDestinationInterests,
  removeDestinationInterest,
  saveProposalDraft,
  saveStudentContext,
  updateDestinationInterest,
} from "@ea/mobility";
import { afterAll, describe, expect, it } from "vitest";
import { PUT as putContextRoute } from "../../apps/web/src/app/api/estudiante/contexto/route.ts";
import {
  DELETE as deleteDestinationByIdRoute,
  GET as getDestinationByIdRoute,
  PATCH as patchDestinationByIdRoute,
} from "../../apps/web/src/app/api/estudiante/destinos/[interestId]/route.ts";
import {
  POST as addDestinationRoute,
  DELETE as clearDestinationsRoute,
  GET as listDestinationsRoute,
} from "../../apps/web/src/app/api/estudiante/destinos/route.ts";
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

const teamActor = "synthetic-dest-setup-team";
const source = {
  sourceUrl: "https://example.test/dest-setup",
  sourceQuote: "Fuente académica ficticia para pruebas de destinos en estudio.",
};

async function requireSavedId(
  promise: Promise<{ ok: true; id: string } | { ok: false; error: string }>,
): Promise<string> {
  const res = await promise;
  if (!res.ok) throw new Error(res.error);
  return res.id;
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

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("destination interest service in PostgreSQL (I3-03)", () => {
  it("enforces context_required, offer coherence, uniqueness, priority ordering, self-deletion, membership states and PII-free auditing", async () => {
    const suffix = randomUUID().slice(0, 8);
    const originA = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `DEST-ORIG-A-${suffix}`,
          name: "Universidad Origen A",
          country: "España",
          website: "https://orig-a.example.test",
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
          institutionId: originA,
          name: `Grado A ${suffix}`,
          level: "Grado",
          ...source,
        },
        teamActor,
      ),
    );

    const originB = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `DEST-ORIG-B-${suffix}`,
          name: "Universidad Origen B",
          country: "España",
          website: "https://orig-b.example.test",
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
          institutionId: originB,
          name: `Grado B ${suffix}`,
          level: "Grado",
          ...source,
        },
        teamActor,
      ),
    );

    const dest1 = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `DEST-HOST-1-${suffix}`,
          name: "Universidad Destino 1",
          country: "Noruega",
          website: "https://dest1.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const dest2 = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `DEST-HOST-2-${suffix}`,
          name: "Universidad Destino 2",
          country: "Polonia",
          website: "https://dest2.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const dest3 = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `DEST-HOST-3-${suffix}`,
          name: "Universidad Destino 3",
          country: "Alemania",
          website: "https://dest3.example.test",
          ...source,
        },
        teamActor,
      ),
    );

    const programmeId = await requireSavedId(
      saveProgramme(
        null,
        {
          code: `DEST-PROG-${suffix}`,
          name: "Programa Movilidad Ficticio",
          ...source,
        },
        teamActor,
      ),
    );
    const callA = await requireSavedId(
      saveCall(
        null,
        {
          programmeId,
          institutionId: originA,
          academicYear: "2026-27",
          title: "Convocatoria A 2026-27",
          deadlines: [],
          ...source,
        },
        teamActor,
      ),
    );
    const callB = await requireSavedId(
      saveCall(
        null,
        {
          programmeId,
          institutionId: originB,
          academicYear: "2026-27",
          title: "Convocatoria B 2026-27",
          deadlines: [],
          ...source,
        },
        teamActor,
      ),
    );

    const agrA1 = await requireSavedId(
      saveAgreement(
        null,
        {
          programmeId,
          originInstitutionId: originA,
          destinationInstitutionId: dest1,
          validFrom: "2026-09-01",
          ...source,
        },
        teamActor,
      ),
    );
    const agrA2 = await requireSavedId(
      saveAgreement(
        null,
        {
          programmeId,
          originInstitutionId: originA,
          destinationInstitutionId: dest2,
          validFrom: "2026-09-01",
          ...source,
        },
        teamActor,
      ),
    );
    const agrB1 = await requireSavedId(
      saveAgreement(
        null,
        {
          programmeId,
          originInstitutionId: originB,
          destinationInstitutionId: dest1,
          validFrom: "2026-09-01",
          ...source,
        },
        teamActor,
      ),
    );

    const offerA1 = await requireSavedId(
      saveOffer(
        null,
        {
          callId: callA,
          agreementId: agrA1,
          degreeId: degreeA,
          places: 3,
          months: "5",
          languages: ["Inglés"],
          ...source,
        },
        teamActor,
      ),
    );
    const offerA2 = await requireSavedId(
      saveOffer(
        null,
        {
          callId: callA,
          agreementId: agrA2,
          degreeId: degreeA,
          places: 2,
          months: "5",
          languages: ["Inglés"],
          ...source,
        },
        teamActor,
      ),
    );
    const offerB1 = await requireSavedId(
      saveOffer(
        null,
        {
          callId: callB,
          agreementId: agrB1,
          degreeId: degreeB,
          places: 2,
          months: "5",
          languages: ["Inglés"],
          ...source,
        },
        teamActor,
      ),
    );

    const userId = `synthetic-student-svc-${suffix}`;
    const actor = await persistAccount(
      makeActor(userId, [globalStudentMembership()]),
    );
    const now = new Date("2026-10-01T10:00:00Z");

    // 1. Before creating a student context, listing is empty and adding returns `context_required`.
    expect(await listDestinationInterests(actor, {}, now)).toEqual({
      ok: true,
      interests: [],
    });
    expect(
      await addDestinationInterest(
        actor,
        { destinationInstitutionId: dest1 },
        now,
      ),
    ).toEqual({ ok: false, error: "context_required" });

    // 2. Create student context under originA.
    const ctxRes = await saveStudentContext(
      actor,
      {
        institutionId: originA,
        degreeId: degreeA,
        period: "S1",
        languages: ["Inglés"],
        originCourseIds: [],
      },
      {},
      now,
    );
    expect(ctxRes.ok).toBe(true);

    // 3. Rejects self-destination, missing institution, mismatched destination offer, and mismatched origin offer.
    expect(
      await addDestinationInterest(
        actor,
        { destinationInstitutionId: originA },
        now,
      ),
    ).toEqual({ ok: false, error: "reference" });
    expect(
      await addDestinationInterest(
        actor,
        { destinationInstitutionId: randomUUID() },
        now,
      ),
    ).toEqual({ ok: false, error: "reference" });
    expect(
      await addDestinationInterest(
        actor,
        { destinationInstitutionId: dest1, offerId: offerA2 },
        now,
      ),
    ).toEqual({ ok: false, error: "reference" });
    expect(
      await addDestinationInterest(
        actor,
        { destinationInstitutionId: dest1, offerId: offerB1 },
        now,
      ),
    ).toEqual({ ok: false, error: "reference" });

    // 4. Add three destinations: dest2 (priority 2), dest3 (no priority), dest1 (priority 1 + offerA1).
    const secretNote =
      "Nota privada con detalle personal que no va a auditoria";
    const added2 = await addDestinationInterest(
      actor,
      {
        destinationInstitutionId: dest2,
        priority: 2,
        notes: "Segunda opción",
      },
      new Date("2026-10-01T10:01:00Z"),
    );
    expect(added2.ok).toBe(true);
    if (!added2.ok) throw new Error(added2.error);

    const added3 = await addDestinationInterest(
      actor,
      { destinationInstitutionId: dest3 },
      new Date("2026-10-01T10:02:00Z"),
    );
    expect(added3.ok).toBe(true);
    if (!added3.ok) throw new Error(added3.error);

    const added1 = await addDestinationInterest(
      actor,
      {
        destinationInstitutionId: dest1,
        offerId: offerA1,
        priority: 1,
        notes: secretNote,
      },
      new Date("2026-10-01T10:03:00Z"),
    );
    expect(added1.ok).toBe(true);
    if (!added1.ok) throw new Error(added1.error);
    expect(added1.interest.originInstitutionId).toBe(originA);
    expect(added1.interest.offerId).toBe(offerA1);

    // 5. Duplicate destination returns `conflict` (one entry per destination, no dossier per destination).
    expect(
      await addDestinationInterest(
        actor,
        { destinationInstitutionId: dest1, priority: 3 },
        now,
      ),
    ).toEqual({ ok: false, error: "conflict" });

    // 6. List is ordered by priority ASC (1, 2, null).
    const listRes = await listDestinationInterests(actor, {}, now);
    expect(listRes.ok).toBe(true);
    if (!listRes.ok) throw new Error(listRes.error);
    expect(listRes.interests.map((i) => i.destinationInstitutionId)).toEqual([
      dest1,
      dest2,
      dest3,
    ]);

    // 7. Get single entry; an unknown id is forbidden, like another user's id.
    const getRes = await getDestinationInterest(actor, added1.interest.id, now);
    expect(getRes).toEqual({ ok: true, interest: added1.interest });
    expect(await getDestinationInterest(actor, randomUUID(), now)).toEqual({
      ok: false,
      error: "forbidden",
    });

    // 8. Partial update preserves untouched fields, validates offer coherence, and clears nullable fields.
    expect(
      await updateDestinationInterest(
        actor,
        added1.interest.id,
        { offerId: offerA2 },
        now,
      ),
    ).toEqual({ ok: false, error: "reference" });

    const updated1 = await updateDestinationInterest(
      actor,
      added1.interest.id,
      { priority: 5 },
      new Date("2026-10-01T10:05:00Z"),
    );
    expect(updated1.ok).toBe(true);
    if (!updated1.ok) throw new Error(updated1.error);
    expect(updated1.interest.priority).toBe(5);
    expect(updated1.interest.offerId).toBe(offerA1);
    expect(updated1.interest.notes).toBe(secretNote);

    const clearedFields = await updateDestinationInterest(
      actor,
      added1.interest.id,
      { offerId: null, notes: "" },
      new Date("2026-10-01T10:06:00Z"),
    );
    expect(clearedFields.ok).toBe(true);
    if (!clearedFields.ok) throw new Error(clearedFields.error);
    expect(clearedFields.interest.offerId).toBeNull();
    expect(clearedFields.interest.notes).toBeNull();
    expect(clearedFields.interest.priority).toBe(5);

    // 9. Membership lifecycle & institution-scope negative checks directly against stored rows.
    const expiredActor = makeActor(userId, [
      globalStudentMembership({ validUntil: new Date("2026-09-30T00:00:00Z") }),
    ]);
    const revokedActor = makeActor(userId, [
      globalStudentMembership({ revokedAt: new Date("2026-09-30T00:00:00Z") }),
    ]);
    const futureActor = makeActor(userId, [
      globalStudentMembership({ validFrom: new Date("2026-11-01T00:00:00Z") }),
    ]);
    const wrongInstActor = makeActor(userId, [
      {
        role: "student",
        scopeType: "institution",
        scopeId: originB,
        validFrom: new Date("2025-01-01T00:00:00Z"),
        validUntil: null,
        revokedAt: null,
      },
    ]);

    for (const deniedActor of [
      expiredActor,
      revokedActor,
      futureActor,
      wrongInstActor,
    ]) {
      expect(await listDestinationInterests(deniedActor, {}, now)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(
        await getDestinationInterest(deniedActor, added1.interest.id, now),
      ).toEqual({ ok: false, error: "forbidden" });
      expect(
        await updateDestinationInterest(
          deniedActor,
          added1.interest.id,
          { priority: 1 },
          now,
        ),
      ).toEqual({ ok: false, error: "forbidden" });
      expect(
        await removeDestinationInterest(deniedActor, added1.interest.id, now),
      ).toEqual({ ok: false, error: "forbidden" });
      expect(await clearDestinationInterests(deniedActor, {}, now)).toEqual({
        ok: false,
        error: "forbidden",
      });
    }

    // 10. Remove one entry, then clear remaining entries.
    expect(
      await removeDestinationInterest(actor, added2.interest.id, now),
    ).toEqual({
      ok: true,
      deleted: true,
      id: added2.interest.id,
      interest: added2.interest,
    });

    const cleared = await clearDestinationInterests(actor, {}, now);
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) throw new Error(cleared.error);
    expect(cleared.deletedCount).toBe(2);
    expect(cleared.ids.sort()).toEqual(
      [added1.interest.id, added3.interest.id].sort(),
    );

    expect(await listDestinationInterests(actor, {}, now)).toEqual({
      ok: true,
      interests: [],
    });

    // 11. Audit trail stores only opaque identifiers — zero notes or PII.
    const { rows: auditRows } = await sql().query<{
      action: string;
      subject_type: string;
      subject_id: string;
      actor_user_id: string;
      metadata: string;
    }>(
      "SELECT action, subject_type, subject_id, actor_user_id, metadata::text AS metadata FROM audit.event WHERE subject_id = $1 ORDER BY occurred_at",
      [added1.interest.id],
    );
    expect(auditRows).toEqual([
      {
        action: "mobility.destination_added",
        subject_type: "destination_interest",
        subject_id: added1.interest.id,
        actor_user_id: userId,
        metadata: "{}",
      },
      {
        action: "mobility.destination_updated",
        subject_type: "destination_interest",
        subject_id: added1.interest.id,
        actor_user_id: userId,
        metadata: "{}",
      },
      {
        action: "mobility.destination_updated",
        subject_type: "destination_interest",
        subject_id: added1.interest.id,
        actor_user_id: userId,
        metadata: "{}",
      },
      {
        action: "mobility.destination_removed",
        subject_type: "destination_interest",
        subject_id: added1.interest.id,
        actor_user_id: userId,
        metadata: "{}",
      },
    ]);
    expect(JSON.stringify(auditRows)).not.toContain(secretNote);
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
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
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

describe("finalists among the saved destinations (M6-25)", () => {
  it("keeps at most three, also with two requests at once, and only for their owner", async () => {
    const suffix = randomUUID().slice(0, 8);
    const institution = (code: string) =>
      requireSavedId(
        saveEntry(
          "institution",
          null,
          {
            code: `${code}-${suffix}`,
            name: `Universidad ficticia ${code}`,
            country: "España",
            website: "https://finalists.example.test",
            ...source,
          },
          teamActor,
        ),
      );
    const [origin, ...hosts] = await Promise.all(
      ["FIN-O", "FIN-1", "FIN-2", "FIN-3", "FIN-4", "FIN-5"].map(institution),
    );
    if (!origin) throw new Error("origin missing");
    const degreeId = await requireSavedId(
      saveEntry(
        "degree",
        null,
        {
          institutionId: origin,
          name: `Grado finalistas ${suffix}`,
          level: "Grado",
          ...source,
        },
        teamActor,
      ),
    );
    const now = new Date("2026-10-01T10:00:00Z");
    const actor = await persistAccount(
      makeActor(`synthetic-finalists-${suffix}`, [globalStudentMembership()]),
    );
    const saved = await saveStudentContext(
      actor,
      {
        institutionId: origin,
        degreeId,
        period: "S1",
        languages: ["Inglés"],
        originCourseIds: [],
      },
      {},
      now,
    );
    expect(saved.ok).toBe(true);
    const ids: string[] = [];
    for (const destinationInstitutionId of hosts) {
      const added = await addDestinationInterest(
        actor,
        { destinationInstitutionId, notes: "Nota propia" },
        now,
      );
      if (!added.ok) throw new Error(added.error);
      ids.push(added.interest.id);
    }
    const [a = "", b = "", c = "", d = "", e = ""] = ids;
    const set = (id: string, input: unknown, who: Actor = actor) =>
      updateDestinationInterest(who, id, input, now);
    const finalists = async () => {
      const list = await listDestinationInterests(actor, {}, now);
      if (!list.ok) throw new Error(list.error);
      return list.interests.filter(isFinalist).map((i) => [i.id, i.priority]);
    };

    expect(await set(a, { finalist: true })).toMatchObject({
      ok: true,
      interest: { priority: 1, notes: "Nota propia" },
    });
    await set(b, { finalist: true });
    // Asking again keeps its place.
    expect(await set(a, { finalist: true })).toMatchObject({
      interest: { priority: 1 },
    });

    // One place left and three requests: exactly one gets it.
    const race = await Promise.all(
      [c, d, e].map((id) => set(id, { finalist: true })),
    );
    expect(race.filter((r) => r.ok)).toHaveLength(1);
    expect(race.filter((r) => !r.ok)).toEqual([
      { ok: false, error: "limit" },
      { ok: false, error: "limit" },
    ]);
    expect(await finalists()).toHaveLength(3);
    const out = [c, d, e].filter((_, i) => !race[i]?.ok);

    // Nor through a number, and a later order is not a finalist.
    expect(await set(out[0] ?? "", { priority: 2 })).toEqual({
      ok: false,
      error: "limit",
    });
    expect(await set(out[0] ?? "", { priority: 9 })).toMatchObject({
      ok: true,
    });
    expect(await set(out[0] ?? "", { finalist: false })).toMatchObject({
      interest: { priority: 9 },
    });

    // The freed place is the one given next.
    expect(await set(a, { finalist: false })).toMatchObject({
      interest: { priority: null, notes: "Nota propia" },
    });
    expect(await set(out[1] ?? "", { finalist: true })).toMatchObject({
      interest: { priority: 1 },
    });

    // A place that somebody else holds is not given twice.
    const [taken] = await finalists();
    const leaver = (await finalists())[2]?.[0] as string;
    const gone = await removeDestinationInterest(actor, leaver, now);
    if (!gone.ok) throw new Error(gone.error);
    const back = await addDestinationInterest(
      actor,
      {
        destinationInstitutionId: gone.interest.destinationInstitutionId,
        priority: taken?.[1],
        notes: gone.interest.notes,
      },
      now,
    );
    expect(back).toMatchObject({
      ok: true,
      interest: { notes: "Nota propia" },
    });
    expect((await finalists()).map(([, place]) => place)).toEqual([1, 2, 3]);

    // Nor to one that is already a finalist, also with two requests at once.
    const [first, second, third] = (await finalists()).map(([id]) => id);
    await set(String(first), { priority: 2 });
    expect((await finalists()).map(([, place]) => place)).toEqual([1, 2, 3]);
    await set(String(third), { finalist: false });
    const moved = await Promise.all(
      [first, second].map((id) => set(String(id), { priority: 3 })),
    );
    expect(moved.every((r) => r.ok)).toBe(true);
    const places = (await finalists()).map(([, place]) => place);
    expect(places).toHaveLength(2);
    expect(places[1]).toBe(3);
    expect(places[0]).not.toBe(3);
    await set(String(third), { finalist: true });
    expect((await finalists()).map(([, place]) => place)).toEqual([1, 2, 3]);

    // Contradictory or malformed input changes nothing.
    for (const input of [
      { finalist: true, priority: 1 },
      { finalist: "yes" },
      { finalist: null },
    ])
      expect(await set(a, input)).toEqual({ ok: false, error: "invalid" });

    // A new destination cannot be a fourth finalist either.
    await removeDestinationInterest(actor, a, now);
    const again = { destinationInstitutionId: hosts[0] };
    expect(
      await addDestinationInterest(actor, { ...again, finalist: true }, now),
    ).toEqual({ ok: false, error: "limit" });
    expect(
      await addDestinationInterest(actor, { ...again, priority: 3 }, now),
    ).toEqual({ ok: false, error: "limit" });

    // Someone else, a visitor and an unknown id get no way in.
    const other = await persistAccount(
      makeActor(`synthetic-finalists-other-${suffix}`, [
        globalStudentMembership(),
      ]),
    );
    const before = await finalists();
    expect(await set(b, { finalist: false }, other)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await set(randomUUID(), { finalist: true })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await set(b, { finalist: false }, { kind: "anonymous" })).toEqual({
      ok: false,
      error: "unauthenticated",
    });
    expect(await finalists()).toEqual(before);

    // One that another request deletes meanwhile is like any that is not there.
    const added = await addDestinationInterest(actor, again, now);
    if (!added.ok) throw new Error(added.error);
    const client = await sql().connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "DELETE FROM mobility.destination_interest WHERE id = $1",
        [added.interest.id],
      );
      const late = set(added.interest.id, { notes: "Tarde" }).catch(String);
      await expect
        .poll(async () => {
          const { rows } = await sql().query(
            "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE 'update%destination_interest%' AND datname = current_database()",
          );
          return rows.length;
        })
        .toBe(1);
      await client.query("COMMIT");
      expect(await late).toEqual({ ok: false, error: "forbidden" });
    } finally {
      client.release();
    }
  });
});

describe("destination interest route handlers and UserResource tampering protection (I3-03)", () => {
  it("enforces UserResource auth across all actors, rejects tampering/dossier fields, sets private no-store headers and audits without PII", async () => {
    const suffix = randomUUID().slice(0, 8);
    const originA = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `HDLR-ORIG-A-${suffix}`,
          name: "Universidad Origen Handler A",
          country: "España",
          website: "https://hdlr-orig-a.example.test",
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
          institutionId: originA,
          name: `Grado Handler A ${suffix}`,
          level: "Grado",
          ...source,
        },
        teamActor,
      ),
    );
    const originB = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `HDLR-ORIG-B-${suffix}`,
          name: "Universidad Origen Handler B",
          country: "España",
          website: "https://hdlr-orig-b.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const dest1 = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `HDLR-DEST-1-${suffix}`,
          name: "Destino Handler 1",
          country: "Chequia",
          website: "https://hdlr-dest1.example.test",
          ...source,
        },
        teamActor,
      ),
    );
    const dest2 = await requireSavedId(
      saveEntry(
        "institution",
        null,
        {
          code: `HDLR-DEST-2-${suffix}`,
          name: "Destino Handler 2",
          country: "Suecia",
          website: "https://hdlr-dest2.example.test",
          ...source,
        },
        teamActor,
      ),
    );

    const programmeId = await requireSavedId(
      saveProgramme(
        null,
        {
          code: `HDLR-PROG-${suffix}`,
          name: "Programa Handler Ficticio",
          ...source,
        },
        teamActor,
      ),
    );
    const callA = await requireSavedId(
      saveCall(
        null,
        {
          programmeId,
          institutionId: originA,
          academicYear: "2026-27",
          title: "Convocatoria Handler A 2026-27",
          deadlines: [],
          ...source,
        },
        teamActor,
      ),
    );
    const agrA1 = await requireSavedId(
      saveAgreement(
        null,
        {
          programmeId,
          originInstitutionId: originA,
          destinationInstitutionId: dest1,
          validFrom: "2026-09-01",
          ...source,
        },
        teamActor,
      ),
    );
    const agrA2 = await requireSavedId(
      saveAgreement(
        null,
        {
          programmeId,
          originInstitutionId: originA,
          destinationInstitutionId: dest2,
          validFrom: "2026-09-01",
          ...source,
        },
        teamActor,
      ),
    );
    const offerA1 = await requireSavedId(
      saveOffer(
        null,
        {
          callId: callA,
          agreementId: agrA1,
          degreeId: degreeA,
          places: 4,
          months: "5",
          languages: ["Inglés"],
          ...source,
        },
        teamActor,
      ),
    );
    const offerA2 = await requireSavedId(
      saveOffer(
        null,
        {
          callId: callA,
          agreementId: agrA2,
          degreeId: degreeA,
          places: 2,
          months: "5",
          languages: ["Inglés"],
          ...source,
        },
        teamActor,
      ),
    );

    // Create real authenticated actors.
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

    const scopedStudent = await signUpVerified();
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1 AND role = 'student'",
      [scopedStudent.userId],
    );
    await sql().query(
      `INSERT INTO identity.membership (user_id, role, scope_type, scope_id, valid_from)
       VALUES ($1, 'student', 'institution', $2, now() - interval '1 day')`,
      [scopedStudent.userId, originA],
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
    const headersScoped = await signInHeaders(scopedStudent.email);
    const headersExpired = await signInHeaders(expiredStudent.email);
    const headersRevoked = await signInHeaders(revokedStudent.email);
    const headersFuture = await signInHeaders(futureStudent.email);

    // 1. Visitor receives 401 and `cache-control: private, no-store` on every endpoint.
    const randomId = randomUUID();
    for (const res of [
      await listDestinationsRoute(
        makeRequest("/api/estudiante/destinos", "GET"),
      ),
      await addDestinationRoute(
        makeRequest("/api/estudiante/destinos", "POST", undefined, {
          destinationInstitutionId: dest1,
        }),
      ),
      await clearDestinationsRoute(
        makeRequest("/api/estudiante/destinos", "DELETE"),
      ),
      await getDestinationByIdRoute(
        makeRequest(`/api/estudiante/destinos/${randomId}`, "GET"),
        { params: Promise.resolve({ interestId: randomId }) },
      ),
      await patchDestinationByIdRoute(
        makeRequest(
          `/api/estudiante/destinos/${randomId}`,
          "PATCH",
          undefined,
          {
            priority: 1,
          },
        ),
        { params: Promise.resolve({ interestId: randomId }) },
      ),
      await deleteDestinationByIdRoute(
        makeRequest(`/api/estudiante/destinos/${randomId}`, "DELETE"),
        { params: Promise.resolve({ interestId: randomId }) },
      ),
    ]) {
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }

    // 2. Adding a destination before creating student context returns 409 `context_required`.
    const noCtxRes = await addDestinationRoute(
      makeRequest("/api/estudiante/destinos", "POST", headersA, {
        destinationInstitutionId: dest1,
      }),
    );
    expect(noCtxRes.status).toBe(409);
    expect(noCtxRes.headers.get("cache-control")).toBe("private, no-store");
    expect(await noCtxRes.json()).toEqual({ error: "context_required" });

    // 3. Student A saves academic context under originA, then adds dest1 and dest2.
    const ctxRes = await putContextRoute(
      makeRequest("/api/estudiante/contexto", "PUT", headersA, {
        institutionId: originA,
        degreeId: degreeA,
        period: "S1",
        languages: ["Inglés"],
      }),
    );
    expect(ctxRes.status).toBe(201);

    const add1Res = await addDestinationRoute(
      makeRequest("/api/estudiante/destinos", "POST", headersA, {
        destinationInstitutionId: dest1,
        offerId: offerA1,
        priority: 1,
        notes: "Nota privada del estudiante A sobre horarios",
      }),
    );
    expect(add1Res.status).toBe(201);
    expect(add1Res.headers.get("cache-control")).toBe("private, no-store");
    const { interest: interestA1 } = (await add1Res.json()) as {
      interest: {
        id: string;
        userId: string;
        originInstitutionId: string;
        destinationInstitutionId: string;
        offerId: string | null;
        priority: number | null;
        notes: string | null;
      };
    };
    expect(interestA1.userId).toBe(studentA.userId);
    expect(interestA1.originInstitutionId).toBe(originA);
    expect(interestA1.destinationInstitutionId).toBe(dest1);
    expect(interestA1.offerId).toBe(offerA1);

    const add2Res = await addDestinationRoute(
      makeRequest("/api/estudiante/destinos", "POST", headersA, {
        destinationInstitutionId: dest2,
        priority: 2,
      }),
    );
    expect(add2Res.status).toBe(201);
    const { interest: interestA2 } = (await add2Res.json()) as {
      interest: { id: string };
    };

    // 4. Duplicate destination -> 409; dossier/tampered fields -> 400; incoherent offer -> 400.
    const dupRes = await addDestinationRoute(
      makeRequest("/api/estudiante/destinos", "POST", headersA, {
        destinationInstitutionId: dest1,
      }),
    );
    expect(dupRes.status).toBe(409);
    expect(dupRes.headers.get("cache-control")).toBe("private, no-store");
    expect(await dupRes.json()).toEqual({ error: "conflict" });

    for (const badBody of [
      { destinationInstitutionId: dest2, files: ["expediente.pdf"] },
      { destinationInstitutionId: dest2, grades: [9.5] },
      { destinationInstitutionId: dest2, expediente: "PDF" },
      { destinationInstitutionId: dest2, ownerUserId: studentB.userId },
      { destinationInstitutionId: dest2, originInstitutionId: originB },
    ]) {
      const badRes = await addDestinationRoute(
        makeRequest("/api/estudiante/destinos", "POST", headersA, badBody),
      );
      expect(badRes.status).toBe(400);
      expect(badRes.headers.get("cache-control")).toBe("private, no-store");
    }

    const badOfferRes = await patchDestinationByIdRoute(
      makeRequest(
        `/api/estudiante/destinos/${interestA1.id}`,
        "PATCH",
        headersA,
        { offerId: offerA2 },
      ),
      { params: Promise.resolve({ interestId: interestA1.id }) },
    );
    expect(badOfferRes.status).toBe(400);
    expect(badOfferRes.headers.get("cache-control")).toBe("private, no-store");

    // 5. Negative actors: Student B, Team+2FA (no student), Team+2FA+Student targeting Student A's interest.
    for (const foreignHeaders of [
      headersB,
      headersTeamOnly,
      headersTeamAndStudent,
    ]) {
      const getForeign = await getDestinationByIdRoute(
        makeRequest(
          `/api/estudiante/destinos/${interestA1.id}`,
          "GET",
          foreignHeaders,
        ),
        { params: Promise.resolve({ interestId: interestA1.id }) },
      );
      expect(getForeign.status).toBe(403);
      expect(getForeign.headers.get("cache-control")).toBe("private, no-store");

      // Even with an invalid body on PATCH, foreign actor receives 403 (never leaks existence).
      const patchForeignValid = await patchDestinationByIdRoute(
        makeRequest(
          `/api/estudiante/destinos/${interestA1.id}`,
          "PATCH",
          foreignHeaders,
          { priority: 99 },
        ),
        { params: Promise.resolve({ interestId: interestA1.id }) },
      );
      expect(patchForeignValid.status).toBe(403);

      const patchForeignInvalid = await patchDestinationByIdRoute(
        makeRequest(
          `/api/estudiante/destinos/${interestA1.id}`,
          "PATCH",
          foreignHeaders,
          { files: ["tampered.pdf"] },
        ),
        { params: Promise.resolve({ interestId: interestA1.id }) },
      );
      expect(patchForeignInvalid.status).toBe(403);

      const deleteForeign = await deleteDestinationByIdRoute(
        makeRequest(
          `/api/estudiante/destinos/${interestA1.id}`,
          "DELETE",
          foreignHeaders,
        ),
        { params: Promise.resolve({ interestId: interestA1.id }) },
      );
      expect(deleteForeign.status).toBe(403);
      // Nothing of the other student's note, place or offer.
      expect(await deleteForeign.json()).toEqual({ error: "forbidden" });

      const listTamperedOwner = await listDestinationsRoute(
        makeRequest(
          `/api/estudiante/destinos?ownerUserId=${encodeURIComponent(studentA.userId)}`,
          "GET",
          foreignHeaders,
        ),
      );
      expect(listTamperedOwner.status).toBe(403);

      const clearTamperedOwner = await clearDestinationsRoute(
        makeRequest(
          `/api/estudiante/destinos?ownerUserId=${encodeURIComponent(studentA.userId)}`,
          "DELETE",
          foreignHeaders,
        ),
      );
      expect(clearTamperedOwner.status).toBe(403);
    }

    // 5b. Unknown ids answer exactly like another user's id (S-17): 403
    // `forbidden`, even for the owner's own session, so no UUID can be probed.
    const unknownId = randomUUID();
    const unknownParams = {
      params: Promise.resolve({ interestId: unknownId }),
    };
    for (const [label, probeHeaders] of [
      ["student A", headersA],
      ["student B", headersB],
      ["team+student with MFA", headersTeamAndStudent],
    ] as Array<[string, Headers]>) {
      for (const res of [
        await getDestinationByIdRoute(
          makeRequest(
            `/api/estudiante/destinos/${unknownId}`,
            "GET",
            probeHeaders,
          ),
          unknownParams,
        ),
        await patchDestinationByIdRoute(
          makeRequest(
            `/api/estudiante/destinos/${unknownId}`,
            "PATCH",
            probeHeaders,
            { priority: 3 },
          ),
          unknownParams,
        ),
        await patchDestinationByIdRoute(
          makeRequest(
            `/api/estudiante/destinos/${unknownId}`,
            "PATCH",
            probeHeaders,
            { files: ["tampered.pdf"] },
          ),
          unknownParams,
        ),
        await deleteDestinationByIdRoute(
          makeRequest(
            `/api/estudiante/destinos/${unknownId}`,
            "DELETE",
            probeHeaders,
          ),
          unknownParams,
        ),
      ]) {
        expect(res.status, label).toBe(403);
        expect(res.headers.get("cache-control"), label).toBe(
          "private, no-store",
        );
        expect(await res.json(), label).toEqual({ error: "forbidden" });
      }
    }

    // 6. Negative actors: Team without student role, expired, revoked, and future memberships on own endpoints.
    for (const deniedHeaders of [
      headersTeamOnly,
      headersExpired,
      headersRevoked,
      headersFuture,
    ]) {
      expect(
        (
          await listDestinationsRoute(
            makeRequest("/api/estudiante/destinos", "GET", deniedHeaders),
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await addDestinationRoute(
            makeRequest("/api/estudiante/destinos", "POST", deniedHeaders, {
              destinationInstitutionId: dest1,
            }),
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await clearDestinationsRoute(
            makeRequest("/api/estudiante/destinos", "DELETE", deniedHeaders),
          )
        ).status,
      ).toBe(403);
    }

    // 7. Institution-scoped student succeeds on originA, then loses access if scoped to originB.
    expect(
      (
        await putContextRoute(
          makeRequest("/api/estudiante/contexto", "PUT", headersScoped, {
            institutionId: originA,
            degreeId: degreeA,
            period: "S2",
          }),
        )
      ).status,
    ).toBe(201);
    const scopedAdd = await addDestinationRoute(
      makeRequest("/api/estudiante/destinos", "POST", headersScoped, {
        destinationInstitutionId: dest1,
      }),
    );
    expect(scopedAdd.status).toBe(201);
    const { interest: scopedInterest } = (await scopedAdd.json()) as {
      interest: { id: string };
    };

    // Re-scope student to originB: existing originA interest and originA context become forbidden.
    await sql().query(
      "UPDATE identity.membership SET scope_id = $2 WHERE user_id = $1 AND role = 'student' AND revoked_at IS NULL",
      [scopedStudent.userId, originB],
    );
    expect(
      (
        await listDestinationsRoute(
          makeRequest("/api/estudiante/destinos", "GET", headersScoped),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await getDestinationByIdRoute(
          makeRequest(
            `/api/estudiante/destinos/${scopedInterest.id}`,
            "GET",
            headersScoped,
          ),
          { params: Promise.resolve({ interestId: scopedInterest.id }) },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await addDestinationRoute(
          makeRequest("/api/estudiante/destinos", "POST", headersScoped, {
            destinationInstitutionId: dest2,
          }),
        )
      ).status,
    ).toBe(403);

    // 8. Student A updates, reads, deletes one item, and clears the shortlist cleanly.
    const patchRes = await patchDestinationByIdRoute(
      makeRequest(
        `/api/estudiante/destinos/${interestA1.id}`,
        "PATCH",
        headersA,
        { priority: 3, notes: "Prioridad actualizada" },
      ),
      { params: Promise.resolve({ interestId: interestA1.id }) },
    );
    expect(patchRes.status).toBe(200);
    expect(patchRes.headers.get("cache-control")).toBe("private, no-store");

    const listAfterPatch = await listDestinationsRoute(
      makeRequest("/api/estudiante/destinos", "GET", headersA),
    );
    expect(listAfterPatch.status).toBe(200);
    expect(listAfterPatch.headers.get("cache-control")).toBe(
      "private, no-store",
    );
    const { interests: listed } = (await listAfterPatch.json()) as {
      interests: Array<{ id: string; priority: number | null }>;
    };
    expect(listed.map((i) => i.id)).toEqual([interestA2.id, interestA1.id]);

    // Student B has a proposal for the same destination: it is not A's.
    expect(
      (
        await putContextRoute(
          makeRequest("/api/estudiante/contexto", "PUT", headersB, {
            institutionId: originA,
            degreeId: degreeA,
            period: "S1",
          }),
        )
      ).status,
    ).toBe(201);
    const actorB = await loadUserActorByEmail(studentB.email);
    const draftB = await saveProposalDraft(actorB, {
      destinationInstitutionId: dest2,
      period: "S1",
      title: "Propuesta de otra cuenta",
    });
    expect(draftB.ok).toBe(true);

    const delOne = await deleteDestinationByIdRoute(
      makeRequest(
        `/api/estudiante/destinos/${interestA2.id}`,
        "DELETE",
        headersA,
      ),
      { params: Promise.resolve({ interestId: interestA2.id }) },
    );
    expect(delOne.status).toBe(200);
    // With what was deleted, so undoing brings back that and not an older copy.
    expect(await delOne.json()).toEqual({
      deleted: true,
      id: interestA2.id,
      interest: listed.find((i) => i.id === interestA2.id),
      hasProposal: false,
    });

    const getDeleted = await getDestinationByIdRoute(
      makeRequest(`/api/estudiante/destinos/${interestA2.id}`, "GET", headersA),
      { params: Promise.resolve({ interestId: interestA2.id }) },
    );
    expect(getDeleted.status).toBe(403);
    expect(getDeleted.headers.get("cache-control")).toBe("private, no-store");

    const clearRes = await clearDestinationsRoute(
      makeRequest("/api/estudiante/destinos", "DELETE", headersA),
    );
    expect(clearRes.status).toBe(200);
    expect(clearRes.headers.get("cache-control")).toBe("private, no-store");
    expect(await clearRes.json()).toEqual({
      deletedCount: 1,
      ids: [interestA1.id],
    });

    // 9. Verify audit trail for interestA1 contains only opaque identifiers (zero notes/emails).
    const { rows: auditRows } = await sql().query(
      "SELECT action, subject_type, subject_id, actor_user_id, metadata::text AS metadata FROM audit.event WHERE subject_id = $1 ORDER BY occurred_at",
      [interestA1.id],
    );
    expect(auditRows).toEqual([
      {
        action: "mobility.destination_added",
        subject_type: "destination_interest",
        subject_id: interestA1.id,
        actor_user_id: studentA.userId,
        metadata: "{}",
      },
      {
        action: "mobility.destination_updated",
        subject_type: "destination_interest",
        subject_id: interestA1.id,
        actor_user_id: studentA.userId,
        metadata: "{}",
      },
      {
        action: "mobility.destination_removed",
        subject_type: "destination_interest",
        subject_id: interestA1.id,
        actor_user_id: studentA.userId,
        metadata: "{}",
      },
    ]);
    const serializedAudit = JSON.stringify(auditRows);
    expect(serializedAudit).not.toContain("Nota privada");
    expect(serializedAudit).not.toContain("Prioridad actualizada");
    expect(serializedAudit).not.toContain(studentA.email);
  });
});
