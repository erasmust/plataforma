import { randomUUID } from "node:crypto";
import { closeDb } from "@ea/db";
import type { ActiveMembership, Actor } from "@ea/identity";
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
  listDestinationInterests,
  purgeMutableStudentDataForUser,
  saveStudentContext,
} from "@ea/mobility";
import { afterAll, describe, expect, it } from "vitest";
import type {
  OfferScope,
  OfferScopeData,
} from "../../packages/core/mobility/src/offer-scope.ts";
import { createSavedOfferService } from "../../packages/core/mobility/src/saved-offer.ts";
import { closeSql, sql } from "./helpers.ts";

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

function student(): Extract<Actor, { kind: "user" }> {
  return {
    kind: "user",
    userId: randomUUID(),
    memberships: [studentMembership],
    mfaEnabled: false,
  };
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
  const agreementId = await savedId(
    saveAgreement(
      null,
      {
        programmeId,
        originInstitutionId,
        destinationInstitutionId,
        destinationCentreId: centreId,
        validFrom: "2026-09-01",
        validUntil: "2027-08-31",
        ...source,
      },
      teamActor,
    ),
  );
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
  const claims: OfferScopeData["claims"] = [centre, campus, secondPeriod].map(
    (scope) => {
      const sourceQuote = `La oferta ficticia incluye ${scope.siteType === "centre" ? "el Centro" : "el Campus"} en ${scope.period}.`;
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
    },
  );
  const service = createSavedOfferService(
    async (
      offers: readonly OfferDetail[],
    ): Promise<OfferScopeData["claims"]> => {
      const offerIds = new Set(offers.map(({ id }) => id));
      return claims.filter(({ scope }) => offerIds.has(scope.offerId));
    },
  );
  return { service, centre, campus, secondPeriod, input, claims };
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

afterAll(closeDb);
afterAll(closeSql);

describe("saved offers in PostgreSQL (M7-07)", () => {
  it("waits for an in-flight save before purging just the owner", async () => {
    const { claims, centre, service } = await seedOffer();
    const owner = student();
    const control = student();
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
    const saving = saveSelection(paused, owner, centre);
    let purge: ReturnType<typeof purgeMutableStudentDataForUser> | undefined;
    try {
      await Promise.race([
        entered.promise,
        saving.then(() => {
          throw new Error("save did not consult the evidence reader");
        }),
      ]);
      purge = purgeMutableStudentDataForUser(owner.userId);
      await Promise.race([
        purge.then(() => {
          throw new Error("cleanup bypassed the context lock");
        }),
        expect
          .poll(
            async () => {
              const result = await sql().query(`
            SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND query ILIKE 'delete%student_context%'
              AND cardinality(pg_blocking_pids(pid)) > 0
          `);
              return result.rowCount;
            },
            { timeout: 5000 },
          )
          .toBe(1),
      ]);
      release.resolve();
      const saved = await saving;
      expect(await purge).toMatchObject({ studentContexts: 1, savedOffers: 1 });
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
      await Promise.allSettled([saving, purge]);
    }
  });

  it("deduplicates concurrent saves and recovers distinct sites and periods", async () => {
    const { service, centre, campus, secondPeriod } = await seedOffer();
    const owner = student();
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
    const owner = student();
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

  it("isolates both owners and denies visitors and users without an active student role", async () => {
    const { service, centre } = await seedOffer();
    const first = student();
    const second = student();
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
