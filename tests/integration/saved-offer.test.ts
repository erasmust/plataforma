import { randomUUID } from "node:crypto";
import { closeDb } from "@ea/db";
import type { ActiveMembership, Actor } from "@ea/identity";
import { getAuth, registerAccountDeletionCleanup } from "@ea/identity";
import {
  type OfferDetail,
  saveAgreement,
  saveCall,
  saveEntry,
  saveOffer,
  saveProgramme,
} from "@ea/institutions";
import {
  addDestinationInterest,
  deleteStudentContext,
  listDestinationInterests,
  purgeMutableStudentDataForUser,
  registerMobilityAccountDeletionCleanup,
  saveStudentContext,
} from "@ea/mobility";
import { afterAll, describe, expect, it } from "vitest";
import {
  createOfferConditionsVerifier,
  type OfferConditionReview,
} from "../../packages/core/mobility/src/offer-conditions.ts";
import type {
  OfferScope,
  OfferScopeData,
} from "../../packages/core/mobility/src/offer-scope.ts";
import { createSavedOfferService } from "../../packages/core/mobility/src/saved-offer.ts";
import {
  application,
  capture,
  independent,
  item,
  offer,
  quotes,
  review,
  sourceUrl,
} from "../fixtures/offer-conditions.ts";
import {
  closeSql,
  cookieHeaders,
  newEmail,
  PASSWORD,
  sql,
  verificationTokenFor,
} from "./helpers.ts";

const now = new Date("2026-10-01T10:00:00Z");
const source = {
  sourceUrl: "https://example.test/guardados",
  sourceQuote: "Convocatoria ficticia de movilidad para el curso 2026-27.",
};
const teamActor = "synthetic-saved-offer-setup";
const studentMembership: ActiveMembership = {
  role: "student",
  scopeType: "global",
  scopeId: null,
  validFrom: new Date("2026-01-01T00:00:00Z"),
  validUntil: null,
  revokedAt: null,
};

function student(
  userId: string = randomUUID(),
): Extract<Actor, { kind: "user" }> {
  return {
    kind: "user",
    userId,
    memberships: [studentMembership],
    mfaEnabled: false,
  };
}

async function persistedStudent() {
  const actor = student();
  await sql().query(
    'INSERT INTO identity."user" (id, name, email) VALUES ($1, $2, $3)',
    [actor.userId, "", newEmail()],
  );
  return actor;
}

async function signedInStudent() {
  const email = newEmail();
  const { user } = await getAuth().api.signUpEmail({
    body: { email, password: PASSWORD, name: "" },
  });
  await getAuth().api.verifyEmail({
    query: { token: verificationTokenFor(email) },
  });
  const signed = await getAuth().api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  return { owner: student(user.id), headers: cookieHeaders(signed.headers) };
}

function deleteAccount(headers: Headers) {
  return getAuth().api.deleteUser({ body: { password: PASSWORD }, headers });
}

function waitForBlockedQuery(query: string, blockerPid: number | null = null) {
  return expect
    .poll(
      async () => {
        const result = await sql().query(
          `SELECT 1 FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'
             AND query ILIKE $1
             AND ($2::integer IS NULL OR $2 = ANY(pg_blocking_pids(pid)))
             AND cardinality(pg_blocking_pids(pid)) > 0`,
          [query, blockerPid],
        );
        return result.rowCount;
      },
      { timeout: 5000 },
    )
    .toBe(1);
}

async function expectNoSavedOffers(userId: string) {
  const result = await sql().query(
    "SELECT 1 FROM mobility.saved_offer WHERE user_id = $1",
    [userId],
  );
  expect(result.rowCount).toBe(0);
}

async function savedId(
  promise: Promise<{ ok: true; id: string } | { ok: false; error: string }>,
) {
  const result = await promise;
  expect(result).toMatchObject({ ok: true });
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

async function setContext(actor: Actor, scope: OfferScope) {
  expect(
    await saveStudentContext(
      actor,
      {
        institutionId: scope.originInstitutionId,
        degreeId: scope.degreeId,
        academicYear: scope.academicYear,
        period: scope.period,
        languages: [],
        originCourseIds: [],
      },
      {},
      now,
    ),
  ).toMatchObject({ ok: true });
}

async function seedOffer() {
  const suffix = randomUUID();
  const originInstitutionId = await savedId(
    saveEntry(
      "institution",
      null,
      {
        code: `SAVE-ORIG-${suffix}`,
        name: "Universidad de origen ficticia",
        country: "España",
        website: "https://origen.example.test",
        ...source,
      },
      teamActor,
    ),
  );
  const degreeId = await savedId(
    saveEntry(
      "degree",
      null,
      {
        institutionId: originInstitutionId,
        name: "Grado ficticio de origen",
        level: "Grado",
        ...source,
      },
      teamActor,
    ),
  );
  const destinationInstitutionId = await savedId(
    saveEntry(
      "institution",
      null,
      {
        code: `SAVE-DEST-${suffix}`,
        name: "Universidad de destino ficticia",
        country: "Francia",
        website: "https://destino.example.test",
        ...source,
      },
      teamActor,
    ),
  );
  const centreId = await savedId(
    saveEntry(
      "centre",
      null,
      {
        institutionId: destinationInstitutionId,
        name: "Centro de destino ficticio",
        ...source,
      },
      teamActor,
    ),
  );
  const programmeId = await savedId(
    saveProgramme(
      null,
      {
        code: `SAVE-PROG-${suffix}`,
        name: "Programa ficticio de movilidad",
        ...source,
      },
      teamActor,
    ),
  );
  const academicYear = "2026-27";
  const callId = await savedId(
    saveCall(
      null,
      {
        programmeId,
        institutionId: originInstitutionId,
        academicYear,
        title: "Convocatoria ficticia de movilidad",
        applicationOpensAt: "2026-09-01",
        applicationClosesAt: "2026-10-31",
        ...source,
      },
      teamActor,
    ),
  );
  const agreement = {
    programmeId,
    originInstitutionId,
    destinationInstitutionId,
    destinationCentreId: centreId,
    validFrom: "2026-09-01",
    validUntil: "2027-08-31",
    ...source,
  };
  const agreementId = await savedId(saveAgreement(null, agreement, teamActor));
  const input = { callId, agreementId, degreeId, places: 2, ...source };
  const offerId = await savedId(saveOffer(null, input, teamActor));
  const centre: OfferScope = {
    offerId,
    destinationInstitutionId,
    siteType: "centre",
    siteId: centreId,
    originInstitutionId,
    degreeId,
    academicYear,
    period: "S1",
  };
  const campus: OfferScope = {
    ...centre,
    siteType: "campus",
    siteId: randomUUID(),
  };
  const secondPeriod: OfferScope = { ...campus, period: "S2" };
  const claims = [centre, campus, secondPeriod].map(scopeClaim);
  const service = createSavedOfferService(
    async (
      offers: readonly OfferDetail[],
    ): Promise<OfferScopeData["claims"]> => {
      const offerIds = new Set(offers.map(({ id }) => id));
      return claims.filter(({ scope }) => offerIds.has(scope.offerId));
    },
  );
  return {
    service,
    centre,
    campus,
    secondPeriod,
    input,
    agreement,
    claims,
    suffix,
  };
}

function scopeClaim(scope: OfferScope) {
  const site = scope.siteType === "centre" ? "el Centro" : "el Campus";
  const sourceQuote = `La oferta ficticia incluye ${site} en ${scope.period}.`;
  return {
    scope,
    evidence: {
      public: true,
      reviewed: true,
      sourceUrl: source.sourceUrl,
      sourceQuote,
      excerpt: `Sedes de la convocatoria. ${sourceQuote}`,
    },
  };
}

type Service = ReturnType<typeof createSavedOfferService>;

async function saveSelection(
  service: Service,
  actor: Actor,
  scope: OfferScope,
) {
  const result = await service.save(actor, scope, now);
  expect(result).toMatchObject({
    ok: true,
    selection: { original: { scope }, reason: null },
  });
  if (!result.ok) throw new Error(result.error);
  expect(result.selection.original.revision).toMatch(/^[a-f0-9]{64}$/);
  return result.selection;
}

async function expectReview(
  service: Service,
  owner: Actor,
  saved: Awaited<ReturnType<typeof saveSelection>>,
  reason: typeof saved.reason,
  asOf = now,
) {
  const selection = { ...saved, reason };
  expect(await service.get(owner, saved.id, asOf)).toEqual({
    ok: true,
    selection,
  });
  expect(await service.list(owner, asOf)).toEqual({
    ok: true,
    selections: [selection],
  });
}

async function trackDestination(owner: Actor, scope: OfferScope) {
  expect(
    await addDestinationInterest(
      owner,
      { destinationInstitutionId: scope.destinationInstitutionId },
      now,
    ),
  ).toMatchObject({ ok: true });
  const original = await listDestinationInterests(owner, {}, now);
  expect(original).toMatchObject({
    ok: true,
    interests: [{ destinationInstitutionId: scope.destinationInstitutionId }],
  });
  return async () => {
    expect(await listDestinationInterests(owner, {}, now)).toEqual(original);
  };
}

afterAll(closeDb);
afterAll(closeSql);

describe("saved offers in PostgreSQL (M7-07)", () => {
  it("only passes supported conditions to the saved-offer port and preserves the original", async () => {
    const { centre, input, agreement, suffix } = await seedOffer();
    const owner = await persistedStudent();
    await setContext(owner, centre);
    await savedId(
      saveCall(
        input.callId,
        {
          programmeId: agreement.programmeId,
          institutionId: centre.originInstitutionId,
          academicYear: centre.academicYear,
          title: "Convocatoria ficticia de movilidad",
          applicationOpensAt: "2026-09-01",
          applicationClosesAt: "2026-10-31",
          deadlines: [item],
          sourceUrl,
          sourceQuote: quotes.call,
        },
        teamActor,
      ),
    );
    await savedId(
      saveAgreement(
        input.agreementId,
        {
          ...agreement,
          sourceUrl,
          sourceQuote: quotes.agreement,
        },
        teamActor,
      ),
    );
    await savedId(
      saveOffer(
        centre.offerId,
        {
          ...input,
          languages: ["en", "fr"],
          sourceUrl,
          sourceQuote: quotes.scope,
        },
        teamActor,
      ),
    );

    // Independent fixture + generated identities, never a copy of the rows
    // supplied to the reader. The test fixes the same day and profile as save.
    const institutionId = centre.originInstitutionId;
    const snapshot = {
      ...offer(),
      id: centre.offerId,
      originInstitutionId: institutionId,
      degreeId: centre.degreeId,
      destinationInstitutionId: centre.destinationInstitutionId,
      destinationCentreId: centre.siteId,
      destinationInstitutionCode: `SAVE-DEST-${suffix}`,
      programmeCode: `SAVE-PROG-${suffix}`,
      programmeId: agreement.programmeId,
      callId: input.callId,
      agreementId: input.agreementId,
    };
    function serviceFor(deadlines: OfferConditionReview["deadlines"]) {
      const verify = createOfferConditionsVerifier(
        [review({ scope: centre, offer: snapshot, deadlines })],
        [{ ...capture(), institutionId }],
      );
      return createSavedOfferService(async (offers) => {
        const result = verify(centre, {
          offers,
          asOf: "2026-10-01",
          context: {
            institutionId,
            degreeId: centre.degreeId,
            academicYear: centre.academicYear,
            period: centre.period,
          },
        });
        if (result.status !== "accredited") return [];
        return [
          {
            scope: result.reference.scope,
            evidence: {
              ...result.citation,
              excerpt: result.citation.sourceQuote,
              public: true,
              reviewed: true,
            },
          },
        ];
      });
    }

    const pending = [
      serviceFor([application]),
      serviceFor([{ ...independent, relation: null }]),
    ];
    for (const service of pending) {
      expect(await service.save(owner, centre, now)).toEqual({
        ok: false,
        error: "unavailable",
      });
    }
    await expectNoSavedOffers(owner.userId);
    const supported = serviceFor([independent]);
    const saved = await saveSelection(supported, owner, centre);
    for (const service of pending)
      await expectReview(service, owner, saved, "missing_scope");
    await expectReview(supported, owner, saved, null);
  });

  it("rejects malformed selectors before consulting scope evidence", async () => {
    const { centre } = await seedOffer();
    const owner = await persistedStudent();
    await setContext(owner, centre);
    const service = createSavedOfferService(async () => {
      throw new Error("malformed selector reached the evidence reader");
    });

    for (const fields of [
      { academicYear: "2026-28" },
      { academicYear: "2026-27\n" },
      { offerId: "not-an-id" },
      { destinationInstitutionId: null },
      { originInstitutionId: "" },
      { degreeId: undefined },
      { siteType: "institution" },
      { period: "annual" },
    ]) {
      expect(await service.save(owner, { ...centre, ...fields }, now)).toEqual({
        ok: false,
        error: "invalid",
      });
    }

    expect(
      await service.save(
        owner,
        { ...centre, destinationInstitutionId: centre.originInstitutionId },
        now,
      ),
    ).toEqual({ ok: false, error: "unavailable" });
    await expectNoSavedOffers(owner.userId);
  });

  it("rolls back identity and the final purge together if a finalizer fails", async () => {
    const { owner, headers } = await signedInStudent();
    const { centre, service } = await seedOffer();
    const unregister = registerMobilityAccountDeletionCleanup();
    let savedId: string | undefined;
    let reachedFinalizer = false;
    const simulateFailure = registerAccountDeletionCleanup(
      "synthetic-finalizer-failure",
      async (id) => {
        if (id !== owner.userId) return;
        await setContext(owner, centre);
        savedId = (await saveSelection(service, owner, centre)).id;
        expect(await deleteStudentContext(owner, {}, now)).toMatchObject({
          ok: true,
          deleted: true,
        });
      },
      async (id) => {
        if (id !== owner.userId) return;
        reachedFinalizer = true;
        throw new Error("synthetic finalizer failure");
      },
    );
    try {
      await expect(deleteAccount(headers)).rejects.toThrow();
      expect(reachedFinalizer).toBe(true);
      expect(savedId).toBeDefined();
      expect((await getAuth().api.getSession({ headers }))?.user.id).toBe(
        owner.userId,
      );
      const restored = await sql().query(
        `SELECT 1 FROM identity.account a JOIN mobility.saved_offer o
           ON o.user_id = a.user_id WHERE a.user_id = $1 AND o.id = $2`,
        [owner.userId, savedId],
      );
      expect(restored.rowCount).toBe(1);
      simulateFailure();
      expect((await deleteAccount(headers)).success).toBe(true);
      await expectNoSavedOffers(owner.userId);
    } finally {
      simulateFailure();
      unregister();
    }
  });

  it.each([true, false])(
    "serializes saves during account deletion (replacement context still present: %s)",
    async (replacement) => {
      const { owner, headers } = await signedInStudent();
      const { centre, service } = await seedOffer();
      await setContext(owner, centre);
      await saveSelection(service, owner, centre);
      const other = await persistedStudent();
      await setContext(other, centre);
      const original = await saveSelection(service, other, centre);

      const barrier = await sql().connect();
      const {
        rows: [backend],
      } = await barrier.query<{ pid: number }>(
        "SELECT pg_backend_pid() AS pid",
      );
      const locked = Promise.withResolvers<void>();
      const unregister = registerMobilityAccountDeletionCleanup();
      let attempted = false;
      const afterPurge = registerAccountDeletionCleanup(
        "synthetic-offer-race",
        async (id) => {
          if (id !== owner.userId) return;
          await expectNoSavedOffers(id);
          await setContext(owner, centre);
          attempted = true;
          const saved = await saveSelection(service, owner, centre);
          if (!replacement) {
            expect(await deleteStudentContext(owner, {}, now)).toMatchObject({
              ok: true,
              deleted: true,
            });
          }
          // Keep the final purge waiting while the account row is locked.
          await barrier.query("BEGIN");
          await barrier.query(
            "SELECT 1 FROM mobility.saved_offer WHERE id = $1 FOR UPDATE",
            [saved.id],
          );
          locked.resolve();
        },
      );
      const deleting = deleteAccount(headers);
      let saving: ReturnType<Service["save"]> | undefined;
      try {
        if (!backend)
          throw new Error("PostgreSQL did not return the blocker PID");
        await Promise.race([
          deleting.then(() => {
            throw new Error("account deletion bypassed the final purge");
          }),
          locked.promise.then(() =>
            waitForBlockedQuery("delete%mobility%saved_offer%", backend.pid),
          ),
        ]);
        saving = service.save(owner, centre, now);
        await Promise.race([
          saving.then(() => {
            throw new Error("save bypassed the account lock");
          }),
          waitForBlockedQuery("select%identity%user%for key share%"),
        ]);

        await barrier.query("COMMIT");
        const denied = { ok: false, error: "forbidden" };
        if (replacement) {
          await expect(deleting).rejects.toThrow();
          expect((await getAuth().api.getSession({ headers }))?.user.id).toBe(
            owner.userId,
          );
          expect(await saving).toMatchObject({ ok: true });
          afterPurge();
          expect((await deleteAccount(headers)).success).toBe(true);
        } else {
          expect((await deleting).success).toBe(true);
          expect(await saving).toEqual(denied);
        }
        expect(attempted).toBe(true);
        expect(await service.save(owner, centre, now)).toEqual(denied);
        expect(await service.get(other, original.id, now)).toEqual({
          ok: true,
          selection: original,
        });
        const account = await sql().query(
          'SELECT 1 FROM identity."user" WHERE id = $1',
          [owner.userId],
        );
        expect(account.rowCount).toBe(0);
        await expectNoSavedOffers(owner.userId);
        const contexts = await sql().query(
          "SELECT 1 FROM mobility.student_context WHERE user_id = $1",
          [owner.userId],
        );
        expect(contexts.rowCount).toBe(0);
      } finally {
        await barrier.query("ROLLBACK");
        await Promise.allSettled([deleting, saving]);
        barrier.release();
        afterPurge();
        unregister();
      }
    },
  );

  it("waits for an in-flight save before deleting the account and purging just the owner", async () => {
    const { claims, centre, service } = await seedOffer();
    const { owner, headers } = await signedInStudent();
    const control = await persistedStudent();
    await setContext(owner, centre);
    await setContext(control, centre);
    const other = await saveSelection(service, control, centre);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const paused = createSavedOfferService(async () => {
      entered.resolve();
      await release.promise;
      return claims;
    });
    let purged:
      | Awaited<ReturnType<typeof purgeMutableStudentDataForUser>>
      | undefined;
    const unregister = registerAccountDeletionCleanup(
      "mobility",
      async (id) => {
        purged = await purgeMutableStudentDataForUser(id);
      },
    );
    const saving = saveSelection(paused, owner, centre);
    let deleting: ReturnType<typeof deleteAccount> | undefined;
    try {
      await Promise.race([
        entered.promise,
        saving.then(() => {
          throw new Error("save did not consult the evidence reader");
        }),
      ]);
      deleting = deleteAccount(headers);
      await Promise.race([
        deleting.then(() => {
          throw new Error("cleanup bypassed the context lock");
        }),
        waitForBlockedQuery("delete%student_context%"),
      ]);
      release.resolve();
      const saved = await saving;
      expect((await deleting).success).toBe(true);
      expect(purged).toMatchObject({ studentContexts: 1, savedOffers: 1 });
      expect(await service.get(owner, saved.id, now)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await service.save(owner, centre, now)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await service.get(control, other.id, now)).toEqual({
        ok: true,
        selection: other,
      });
    } finally {
      release.resolve();
      await Promise.allSettled([saving, deleting]);
      unregister();
    }
  });

  it("deduplicates concurrent saves and recovers distinct sites and periods", async () => {
    const { service, centre, campus, secondPeriod } = await seedOffer();
    const owner = await persistedStudent();
    await setContext(owner, centre);

    for (const extra of [
      { userId: randomUUID() },
      { revision: "0".repeat(64) },
      { evidence: source },
    ]) {
      expect(await service.save(owner, { ...campus, ...extra }, now)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(await service.save(owner, { ...campus, siteId: "?" }, now)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(
      await service.save(owner, { ...campus, siteId: randomUUID() }, now),
    ).toEqual({ ok: false, error: "unavailable" });

    const [savedCentre, concurrent] = await Promise.all([
      saveSelection(service, owner, centre),
      saveSelection(service, owner, centre),
    ]);
    expect(concurrent).toEqual(savedCentre);
    expect(await saveSelection(service, owner, centre)).toEqual(savedCentre);
    expect(await service.list(owner, now)).toEqual({
      ok: true,
      selections: [savedCentre],
    });

    const savedCampus = await saveSelection(service, owner, campus);
    await setContext(owner, secondPeriod);
    const savedSecondPeriod = await saveSelection(service, owner, secondPeriod);
    expect(
      new Set([savedCentre.id, savedCampus.id, savedSecondPeriod.id]).size,
    ).toBe(3);

    for (const previous of [savedCentre, savedCampus]) {
      expect(await service.get(owner, previous.id, now)).toEqual({
        ok: true,
        selection: { ...previous, reason: "context_changed" },
      });
    }
    expect(await service.get(owner, savedSecondPeriod.id, now)).toEqual({
      ok: true,
      selection: savedSecondPeriod,
    });
    const listed = await service.list(owner, now);
    expect(listed).toMatchObject({ ok: true });
    if (!listed.ok) throw new Error(listed.error);
    expect(listed.selections).toHaveLength(3);
    expect(listed.selections).toEqual(
      expect.arrayContaining([
        { ...savedCentre, reason: "context_changed" },
        { ...savedCampus, reason: "context_changed" },
        savedSecondPeriod,
      ]),
    );
  });

  it("retains the original and the existing destination when the offer changes or expires", async () => {
    const { service, centre, input } = await seedOffer();
    const owner = await persistedStudent();
    await setContext(owner, centre);
    expect(
      await addDestinationInterest(
        owner,
        { destinationInstitutionId: centre.destinationInstitutionId },
        now,
      ),
    ).toMatchObject({ ok: true });
    const destinations = await listDestinationInterests(owner, {}, now);
    expect(destinations).toMatchObject({
      ok: true,
      interests: [
        { destinationInstitutionId: centre.destinationInstitutionId },
      ],
    });
    const saved = await saveSelection(service, owner, centre);

    expect(
      await savedId(
        saveOffer(centre.offerId, { ...input, places: 3 }, teamActor),
      ),
    ).toBe(centre.offerId);
    const changed = { ...saved, reason: "changed" };
    expect(await service.save(owner, centre, now)).toEqual({
      ok: true,
      selection: changed,
    });
    expect(await service.get(owner, saved.id, now)).toEqual({
      ok: true,
      selection: changed,
    });
    expect(await service.list(owner, now)).toEqual({
      ok: true,
      selections: [changed],
    });
    const lastValidDay = new Date("2026-10-31T12:00:00Z");
    const expiredDay = new Date("2026-11-01T12:00:00Z");
    expect(await service.get(owner, saved.id, lastValidDay)).toEqual({
      ok: true,
      selection: changed,
    });
    expect(await service.list(owner, expiredDay)).toEqual({
      ok: true,
      selections: [{ ...saved, reason: "expired" }],
    });
    expect(await service.save(owner, centre, expiredDay)).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(await listDestinationInterests(owner, {}, now)).toEqual(
      destinations,
    );
  });

  it("reviews withdrawn, ambiguous and revised scope evidence without replacing the original", async () => {
    const { service, centre, claims } = await seedOffer();
    const owner = await persistedStudent();
    await setContext(owner, centre);
    const expectDestinationUnchanged = await trackDestination(owner, centre);
    const saved = await saveSelection(service, owner, centre);
    const claim = scopeClaim(centre);
    const revisedQuote = "El Centro figura en la oferta ficticia para S1.";
    const afterClose = new Date("2026-11-01T12:00:00Z");
    const checks = [
      [
        [{ ...claim, evidence: { ...claim.evidence, reviewed: false } }],
        "invalid_scope_evidence",
      ],
      [
        [{ ...claim, evidence: { ...claim.evidence, public: false } }],
        "invalid_scope_evidence",
      ],
      [
        [{ ...claim, evidence: { ...claim.evidence, excerpt: revisedQuote } }],
        "invalid_scope_evidence",
      ],
      [[claim, claim], "ambiguous_scope"],
      [[], "missing_scope"],
      [
        [
          {
            ...claim,
            evidence: {
              ...claim.evidence,
              sourceQuote: revisedQuote,
              excerpt: revisedQuote,
            },
          },
        ],
        "changed",
      ],
      [[claim], null],
    ] as const;
    for (const [currentClaims, reason] of checks) {
      // Keep the sibling claims available when the exact one is withdrawn.
      claims.splice(0, 1, ...currentClaims);
      await expectReview(service, owner, saved, reason);
      await expectReview(
        service,
        owner,
        saved,
        reason === null || reason === "changed" ? "expired" : reason,
        afterClose,
      );
      await expectDestinationUnchanged();
      claims.splice(0, currentClaims.length, claim);
    }
  });

  it("distinguishes a future agreement, agreement expiry, application expiry and an invalid offer source", async () => {
    const { service, centre, input, agreement } = await seedOffer();
    const owner = await persistedStudent();
    await setContext(owner, centre);
    const expectDestinationUnchanged = await trackDestination(owner, centre);
    const saved = await saveSelection(service, owner, centre);

    await savedId(
      saveAgreement(
        input.agreementId,
        { ...agreement, validFrom: "2026-10-02" },
        teamActor,
      ),
    );
    await expectReview(service, owner, saved, "not_yet_valid");
    await expectDestinationUnchanged();

    await savedId(
      saveAgreement(
        input.agreementId,
        { ...agreement, validUntil: "2026-10-01" },
        teamActor,
      ),
    );
    await expectReview(
      service,
      owner,
      saved,
      "changed",
      new Date("2026-10-01T21:59:59Z"),
    );
    await expectReview(
      service,
      owner,
      saved,
      "expired",
      new Date("2026-10-01T22:00:00Z"),
    );

    await expectDestinationUnchanged();
    await savedId(saveAgreement(input.agreementId, agreement, teamActor));
    await expectReview(
      service,
      owner,
      saved,
      null,
      new Date("2026-10-31T22:59:59Z"),
    );
    await expectReview(
      service,
      owner,
      saved,
      "expired",
      new Date("2026-10-31T23:00:00Z"),
    );

    await expectDestinationUnchanged();
    await savedId(
      saveOffer(centre.offerId, { ...input, sourceQuote: "…" }, teamActor),
    );
    await expectReview(service, owner, saved, "invalid_offer_source");
    await expectDestinationUnchanged();
  });

  it("denies privileges outside the active student membership", async () => {
    const { service, centre } = await seedOffer();
    const owner = await persistedStudent();
    await setContext(owner, centre);
    const saved = await saveSelection(service, owner, centre);
    const denied = { ok: false, error: "forbidden" };
    const team = { ...studentMembership, role: "team" } as const;
    const coordinator: ActiveMembership = {
      ...studentMembership,
      scopeType: "institution",
      scopeId: centre.originInstitutionId,
      // @ts-expect-error Production memberships do not include the rehearsal coordinator role.
      role: "coordinator",
    };
    const variants: readonly [string, ActiveMembership, boolean][] = [
      ["team without MFA", team, false],
      ["team with MFA", team, true],
      ["coordinator", coordinator, true],
      [
        "expired student",
        { ...studentMembership, validUntil: new Date("2026-09-30T00:00:00Z") },
        false,
      ],
      [
        "future student",
        { ...studentMembership, validFrom: new Date("2026-10-02T00:00:00Z") },
        false,
      ],
      [
        "student at another institution",
        {
          ...studentMembership,
          scopeType: "institution",
          scopeId: centre.destinationInstitutionId,
        },
        false,
      ],
    ];
    for (const [label, membership, mfaEnabled] of variants) {
      const actor = { ...owner, memberships: [membership], mfaEnabled };
      expect(await service.save(actor, centre, now), label).toEqual(denied);
      expect(await service.list(actor, now), label).toEqual(denied);
      expect(await service.get(actor, saved.id, now), label).toEqual(denied);
      expect(await service.remove(actor, saved.id, now), label).toEqual(denied);
    }

    expect(await service.get(owner, "not-a-uuid", now)).toEqual(denied);
    expect(await service.remove(owner, "not-a-uuid", now)).toEqual(denied);
    await expectReview(service, owner, saved, null);
  });

  it("authorizes institution-scoped retrieval and removal by the original institution after a context change", async () => {
    const { service, centre, campus } = await seedOffer();
    const owner = await persistedStudent();
    const scoped = (scopeId: string) => ({
      ...owner,
      memberships: [
        { ...studentMembership, scopeType: "institution" as const, scopeId },
      ],
    });
    const originalMember = scoped(centre.originInstitutionId);
    const newMember = scoped(centre.destinationInstitutionId);
    await setContext(owner, centre);
    expect(await service.list(originalMember, now)).toEqual({
      ok: true,
      selections: [],
    });
    const expectDestinationUnchanged = await trackDestination(owner, centre);
    const saved = await saveSelection(service, originalMember, centre);
    await expectReview(service, originalMember, saved, null);

    for (const institutionId of [
      centre.originInstitutionId,
      centre.destinationInstitutionId,
    ]) {
      const degreeId = await savedId(
        saveEntry(
          "degree",
          null,
          {
            institutionId,
            name: "Otro grado ficticio",
            level: "Grado",
            ...source,
          },
          teamActor,
        ),
      );
      await setContext(owner, {
        ...centre,
        originInstitutionId: institutionId,
        degreeId,
      });
      await expectReview(service, originalMember, saved, "context_changed");
      await expectDestinationUnchanged();
    }
    const denied = { ok: false, error: "forbidden" };
    expect(await service.save(originalMember, campus, now)).toEqual(denied);
    expect(await service.get(newMember, saved.id, now)).toEqual(denied);
    expect(await service.list(newMember, now)).toEqual(denied);
    expect(await service.remove(newMember, saved.id, now)).toEqual(denied);

    expect(await deleteStudentContext(owner, {}, now)).toMatchObject({
      ok: true,
      deleted: true,
    });
    await expectReview(service, originalMember, saved, "context_changed");
    expect(await service.save(originalMember, campus, now)).toEqual(denied);
    expect(await service.get(newMember, saved.id, now)).toEqual(denied);
    expect(await service.list(newMember, now)).toEqual(denied);
    expect(await service.remove(newMember, saved.id, now)).toEqual(denied);
    await expectDestinationUnchanged();

    expect(await service.remove(originalMember, saved.id, now)).toEqual({
      ok: true,
      id: saved.id,
    });
    expect(await service.list(originalMember, now)).toEqual(denied);
    expect(await service.list(owner, now)).toEqual({
      ok: true,
      selections: [],
    });
    await expectDestinationUnchanged();
  });

  it("keeps sibling offers and their owners separate across removal and account deletion", async () => {
    const { service, centre, secondPeriod, input, agreement, claims } =
      await seedOffer();
    const siblingAgreementId = await savedId(
      saveAgreement(
        null,
        {
          ...agreement,
          destinationCentreId: null,
        },
        teamActor,
      ),
    );
    const sibling = {
      ...secondPeriod,
      offerId: await savedId(
        saveOffer(
          null,
          { ...input, agreementId: siblingAgreementId },
          teamActor,
        ),
      ),
    };
    claims.push(scopeClaim(sibling));
    const { owner, headers } = await signedInStudent();
    const other = await persistedStudent();
    await setContext(owner, centre);
    await setContext(other, centre);
    const ownerCentre = await saveSelection(service, owner, centre);
    const otherCentre = await saveSelection(service, other, centre);
    await setContext(owner, sibling);
    await setContext(other, sibling);
    const ownerCampus = await saveSelection(service, owner, sibling);
    const otherCampus = await saveSelection(service, other, sibling);

    const checkedCentre = { ...otherCentre, reason: "context_changed" };
    expect(await service.get(owner, ownerCentre.id, now)).toEqual({
      ok: true,
      selection: { ...ownerCentre, reason: "context_changed" },
    });
    expect(await service.get(owner, ownerCampus.id, now)).toEqual({
      ok: true,
      selection: ownerCampus,
    });
    const otherList = {
      ok: true,
      selections: [checkedCentre, otherCampus].sort((a, b) =>
        a.id.localeCompare(b.id),
      ),
    };
    expect(await service.list(other, now)).toEqual(otherList);

    expect(await service.remove(owner, otherCampus.id, now)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await service.remove(owner, ownerCentre.id, now)).toEqual({
      ok: true,
      id: ownerCentre.id,
    });
    await expectReview(service, owner, ownerCampus, null);
    expect(await service.list(other, now)).toEqual(otherList);
    // Leave both sibling offers saved when the owner deletes the account.
    await setContext(owner, centre);
    await saveSelection(service, owner, centre);
    const unregister = registerMobilityAccountDeletionCleanup();
    try {
      expect((await deleteAccount(headers)).success).toBe(true);
      await expectNoSavedOffers(owner.userId);
      expect(await service.list(other, now)).toEqual(otherList);
      expect(await service.get(other, otherCampus.id, now)).toEqual({
        ok: true,
        selection: otherCampus,
      });
    } finally {
      unregister();
    }
  });

  it("isolates both owners and denies visitors and users without an active student role", async () => {
    const { service, centre } = await seedOffer();
    const first = await persistedStudent();
    const second = await persistedStudent();
    await setContext(first, centre);
    await setContext(second, centre);
    const firstSaved = await saveSelection(service, first, centre);
    expect(await service.list(second, now)).toEqual({
      ok: true,
      selections: [],
    });
    const secondSaved = await saveSelection(service, second, centre);
    expect(secondSaved.id).not.toBe(firstSaved.id);
    const missingId = randomUUID();
    const inaccessible = { ok: false, error: "forbidden" };
    for (const id of [firstSaved.id, missingId]) {
      expect(await service.get(second, id, now)).toEqual(inaccessible);
      expect(await service.remove(second, id, now)).toEqual(inaccessible);
    }

    const deniedActors = [
      [{ kind: "visitor" }, "unauthenticated"],
      [{ ...first, memberships: [] }, "forbidden"],
      [
        {
          ...first,
          memberships: [{ ...studentMembership, revokedAt: now }],
        },
        "forbidden",
      ],
    ] as const satisfies readonly (readonly [Actor, string])[];
    for (const [actor, error] of deniedActors) {
      const denied = { ok: false, error };
      expect(await service.save(actor, centre, now)).toEqual(denied);
      expect(await service.list(actor, now)).toEqual(denied);
      expect(await service.get(actor, firstSaved.id, now)).toEqual(denied);
      expect(await service.remove(actor, firstSaved.id, now)).toEqual(denied);
    }

    expect(await service.list(first, now)).toEqual({
      ok: true,
      selections: [firstSaved],
    });
    expect(await service.remove(first, firstSaved.id, now)).toEqual({
      ok: true,
      id: firstSaved.id,
    });
    expect(await service.get(first, firstSaved.id, now)).toEqual(inaccessible);
    expect(await service.remove(first, firstSaved.id, now)).toEqual(
      inaccessible,
    );
    expect(await service.list(first, now)).toEqual({
      ok: true,
      selections: [],
    });
    expect(await service.list(second, now)).toEqual({
      ok: true,
      selections: [secondSaved],
    });
    expect(await service.get(second, secondSaved.id, now)).toEqual({
      ok: true,
      selection: secondSaved,
    });
  });
});
