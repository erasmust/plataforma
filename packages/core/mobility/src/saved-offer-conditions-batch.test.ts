import { randomUUID } from "node:crypto";
import type { Actor } from "@ea/identity";
import type { RuleRecord } from "@ea/institutions";
import { expect, it, vi } from "vitest";
import {
  application,
  capture,
  context,
  independent,
  offer,
  ref,
  review,
  scope,
} from "../../../../tests/fixtures/offer-conditions.ts";
import {
  assignmentDigests,
  createInMemorySavedOfferStore,
} from "../../../../tests/fixtures/saved-offer-exact-instants.ts";
import {
  createOfferConditionsVerifier,
  type OfferConditionReview,
} from "./offer-conditions.ts";
import {
  createOfferEditionVerifier,
  type OfferEditionData,
} from "./offer-edition.ts";
import { createOfferRuleEvidenceVerifier } from "./offer-rule-evidence.ts";
import { type OfferReference, resolveOfferScope } from "./offer-scope.ts";
import {
  createSavedOfferService,
  createSavedOfferTrial,
} from "./saved-offer.ts";
import type { savedOffer } from "./schema.ts";

vi.mock("@ea/audit", () => ({ recordAuditEvent: vi.fn() }));
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), listOffers: vi.fn() }));
vi.mock("@ea/db", async (load) => ({
  ...(await load<typeof import("@ea/db")>()),
  getDb: mocks.getDb,
}));
vi.mock("@ea/institutions", async (load) => ({
  ...(await load<typeof import("@ea/institutions")>()),
  listOffers: mocks.listOffers,
}));

const owner = {
  kind: "user",
  userId: "owner",
  mfaEnabled: false,
  memberships: [
    {
      role: "student",
      scopeType: "global",
      scopeId: null,
      validFrom: new Date("2026-01-01"),
      validUntil: null,
      revokedAt: null,
    },
  ],
} satisfies Actor;

it("reads one batch for two sites and preserves the legacy missing_scope response", async () => {
  const originals = [
    { scope, revision: "a".repeat(64) },
    { scope: { ...scope, siteId: "south" }, revision: "b".repeat(64) },
  ];
  const rows = originals.map(({ scope, revision }, index) => ({
    ...scope,
    revision,
    userId: owner.userId,
    id: String(index),
    createdAt: new Date("2026-10-01"),
  }));
  const tx = {
    select: () => ({
      from: () => ({
        where: () => ({
          for: () => [context],
          orderBy: () => rows,
        }),
      }),
    }),
  };
  mocks.getDb.mockReturnValue({
    transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  });
  mocks.listOffers.mockResolvedValue([offer()]);
  const trial = createSavedOfferService({
    reviews: [review()],
    captures: [capture()],
  });
  const legacy = createSavedOfferService(async () => []);
  const midnight = new Date("2026-10-31T23:00:00Z");
  const expected = (reasons: string[]) => ({
    ok: true,
    selections: originals.map((original, i) => ({
      id: String(i),
      original,
      reason: reasons[i],
    })),
  });

  expect(
    await trial.list(owner, new Date("2026-10-31T22:59:59Z")),
  ).toStrictEqual(expected(["changed", "missing_review"]));
  expect(mocks.listOffers).toHaveBeenCalledExactlyOnceWith(
    { offerIds: [scope.offerId] },
    tx,
  );
  expect(await trial.list(owner, midnight)).toStrictEqual(
    expected(["expired", "missing_review"]),
  );
  expect(await legacy.list(owner, midnight)).toStrictEqual(
    expected(["missing_scope", "missing_scope"]),
  );
  for (const [deadline, reason] of [
    [application, "conflicting_application_dates"],
    [{ ...independent, relation: null }, "unknown_deadline_relation"],
  ] as const) {
    const pending = createSavedOfferService({
      reviews: [review({ deadlines: [deadline] })],
      captures: [capture()],
    });
    expect(await pending.list(owner, midnight)).toStrictEqual(
      expected([reason, "missing_review"]),
    );
  }
});

const before = new Date("2026-09-20T12:00:00Z");
const midnight = new Date("2026-09-30T22:00:00Z");
const identified = {
  ...independent,
  citation: { ...independent.citation, procedureId: "registration" },
};
const selector = {
  ...scope,
  originInstitutionId: randomUUID(),
  destinationInstitutionId: randomUUID(),
  degreeId: randomUUID(),
  offerId: randomUUID(),
  siteId: randomUUID(),
};
const institutionId = selector.originInstitutionId;
const profile = { ...context, institutionId, degreeId: selector.degreeId };
const call = "Solicitud desde el 1 de septiembre. Plazos en el anexo.";
const snapshot = {
  ...offer(),
  id: selector.offerId,
  originInstitutionId: institutionId,
  destinationInstitutionId: selector.destinationInstitutionId,
  degreeId: selector.degreeId,
  destinationCentreId: selector.siteId,
  applicationClosesAt: null,
  callSourceQuote: call,
};
const source = { ...capture(), institutionId };
for (const fragment of source.fragments)
  if (fragment.id === "call") fragment.text = call;

function readers(
  deadline: OfferConditionReview["deadlines"][number],
  current = snapshot,
  trial = createSavedOfferTrial(),
) {
  const conditions = {
    reviews: [
      review({
        scope: selector,
        offer: current,
        callCitation: { ...ref("call"), sourceQuote: call },
        deadlines: [deadline],
      }),
    ],
    captures: [source],
  };
  const verify = createOfferConditionsVerifier(
    conditions.reviews,
    conditions.captures,
  );
  const data = { context: profile, offers: [current], asOf: "2026-09-20" };
  const checked = verify(selector, data);
  if (checked.status !== "accredited") throw Error(checked.reason);
  return {
    trial,
    conditions,
    data,
    reference: checked.reference,
    full: trial(conditions),
    // Project exactly the same accredited citation, without deadline evidence.
    partial: trial(async () => [
      {
        scope: selector,
        evidence: {
          ...checked.citation,
          excerpt: checked.citation.sourceQuote,
          reviewed: true,
          public: true,
        },
      },
    ]),
  };
}

type Row = typeof savedOffer.$inferSelect;
type Service = ReturnType<typeof createSavedOfferService>;

// One selected row per transaction. Keep the actual insert payload across
// readers and model ON CONFLICT DO NOTHING on every retry.
function storage(rows: Row[] = [], activeProfile = profile) {
  const tx = {
    select: () => ({
      from: () => ({
        where: () =>
          Object.assign([...rows], {
            for: () => [activeProfile],
            orderBy: () => rows,
          }),
      }),
    }),
    delete: () => ({ where: () => ({ returning: () => rows.splice(0, 1) }) }),
    insert: () => ({
      values: (values: Omit<Row, "id">) => ({
        onConflictDoNothing: () => ({
          returning: () => {
            if (rows.length) return [];
            rows.push({ ...values, id: randomUUID() });
            return rows;
          },
        }),
      }),
    }),
  };
  mocks.getDb.mockReturnValue({
    transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  });
  mocks.listOffers.mockResolvedValue([snapshot]);
  return rows;
}

async function save(service: Service, actor = owner) {
  const result = await service.save(actor, selector, before);
  if (!result.ok) throw Error(result.error);
  expect(result.selection.reason).toBeNull();
  return result.selection;
}

async function check(
  service: Service,
  saved: { id: string; original: OfferReference },
  reason: string | null,
  date = before,
  actor = owner,
) {
  const selection = { ...saved, reason };
  expect
    .soft(await service.get(actor, saved.id, date))
    .toStrictEqual({ ok: true, selection });
  expect
    .soft(await service.list(actor, date))
    .toStrictEqual({ ok: true, selections: [selection] });
  expect
    .soft(await service.save(actor, selector, date))
    .toStrictEqual(
      reason === "expired"
        ? { ok: false, error: "unavailable" }
        : { ok: true, selection },
    );
}

it("projects only the eight D39 scope fields from an extended row", async () => {
  const { full, reference } = readers(application);
  const rows = storage();
  const original = await save(full);
  expect(original.original).toStrictEqual(reference);
  const row = rows[0];
  if (!row) throw Error("missing selection");
  expect(row.deadlineBaseRevision).toBe(reference.revision);
  expect(row.deadlineAssignmentsV1).toBe(assignmentDigests.application);
  Object.assign(row, { futureInternalColumn: "private" });
  await check(full, original, null);
});

it.each([application, identified])(
  "distinguishes partial evidence from a changed $relation deadline in both directions",
  async (deadline) => {
    const { full, partial, reference } = readers(deadline);
    const rows = storage();
    const complete = await save(full);
    expect(complete.original).toStrictEqual(reference);
    await check(partial, complete, "unknown_deadline_relation");
    await check(full, complete, null);
    expect(rows[0]?.revision).toBe(reference.revision);
    await check(
      readers(deadline).partial,
      complete,
      "unknown_deadline_relation",
    );
    await check(readers(deadline).full, complete, null);

    storage();
    const limited = await save(partial);
    await check(full, limited, "unknown_saved_deadline_relation");
    await check(partial, limited, null);
    await check(
      readers(deadline).full,
      limited,
      "unknown_saved_deadline_relation",
    );
    await check(readers(deadline).partial, limited, null);
  },
);

it("preserves both directions of reassignment and gives current expiry priority", async () => {
  const binding = readers(application);
  const separate = readers(independent, snapshot, binding.trial);
  expect(binding.reference).toEqual(separate.reference);
  const first = storage();
  const original = await save(binding.full);
  await check(separate.full, original, "changed", midnight);
  await check(binding.full, original, "expired", midnight);

  const other = { ...owner, userId: "other" };
  storage();
  const second = await save(separate.full, other);
  await check(binding.full, second, "changed", before, other);
  await check(separate.full, second, null, midnight, other);
  storage(first);
  await check(binding.full, original, null);
  await check(separate.full, original, "changed");
  await check(
    readers(identified, snapshot, binding.trial).full,
    original,
    "changed",
  );
  // Reopen with separate readers and only the persisted values.
  storage(structuredClone(first));
  await check(readers(application).full, original, null);
  await check(readers(independent).full, original, "changed");
  await check(binding.full, original, null);
});

it("keeps the committed assignment when the save reply is lost, only until removal", async () => {
  const other = { ...owner, userId: "other" };
  const store = createInMemorySavedOfferStore({
    [owner.userId]: profile,
    [other.userId]: profile,
  });
  mocks.listOffers.mockResolvedValue([snapshot]);
  const lost = new Error("reply lost after commit");
  mocks.getDb.mockReturnValue(store.db).mockReturnValueOnce({
    async transaction(run: (tx: unknown) => Promise<unknown>) {
      await store.db.transaction(run);
      throw lost;
    },
  });
  const initial = readers(application);
  await expect(initial.full.save(owner, selector, before)).rejects.toBe(lost);
  expect(store.rows).toHaveLength(1);
  const row = store.rows[0];
  if (!row) throw Error("missing selection");
  const original = { id: row.id, original: initial.reference };
  const theirs = await save(readers(independent).full, other);
  await check(readers(independent).full, original, "changed");
  await check(readers(application).full, original, null);
  expect(store.rows).toHaveLength(2);
  expect(
    await readers(independent).full.remove(owner, row.id, before),
  ).toStrictEqual({
    ok: true,
    id: row.id,
  });
  expect(store.rows.map((r) => r.id)).toEqual([theirs.id]);
  const next = await save(readers(independent).full);
  expect(next.id).not.toBe(row.id);
  expect(next.original).toStrictEqual(original.original);
  await check(initial.full, next, "changed");
  await check(readers(independent).full, next, null);
  await check(readers(independent).full, theirs, null, before, other);
});

it("does not backfill a historical relation from a matching citation or new identity", async () => {
  const { reference, full, partial } = readers(application);
  const id = randomUUID();
  storage([
    {
      ...selector,
      revision: reference.revision,
      deadlineBaseRevision: null,
      deadlineAssignmentsV1: null,
      userId: owner.userId,
      id,
      createdAt: before,
    },
  ]);
  const saved = { id, original: reference };
  for (const service of [
    full,
    readers(independent).full,
    readers(identified).full,
    partial,
  ])
    await check(service, saved, "unknown_saved_deadline_relation");
  await check(full, saved, "expired", midnight);

  const changed = { ...snapshot, places: 3 };
  mocks.listOffers.mockResolvedValue([changed]);
  await check(readers(application, changed).full, saved, "changed");
});

it("compares the shared fields even when a partial reader cannot check procedure IDs", async () => {
  storage();
  const initial = readers(identified);
  const saved = await save(initial.full);
  await check(
    readers(independent, snapshot, initial.trial).full,
    saved,
    "changed",
  );
  const changed = { ...snapshot, places: 3 };
  mocks.listOffers.mockResolvedValue([changed]);
  const { full, partial } = readers(identified, changed, initial.trial);
  await check(full, saved, "changed");
  await check(partial, saved, "changed");
});

it("still compares historical procedure identities when D39 recorded them", async () => {
  const { full, partial, reference } = readers(identified);
  const id = randomUUID();
  storage([
    {
      ...selector,
      revision: reference.revision,
      deadlineBaseRevision: null,
      deadlineAssignmentsV1: null,
      userId: owner.userId,
      id,
      createdAt: before,
    },
  ]);
  const saved = { id, original: reference };
  await check(partial, saved, "unknown_deadline_relation");
  await check(full, saved, null);
  const other = {
    ...identified,
    citation: { ...identified.citation, procedureId: "other" },
  };
  await check(readers(other).full, saved, "changed");
  await check(readers(independent).full, saved, "changed");
});

it("denies a foreign selection before consulting deadline evidence", async () => {
  storage();
  const { full, partial } = readers(application);
  const saved = await save(full);
  mocks.listOffers.mockClear();
  const other = { ...owner, userId: "other" };
  for (const service of [full, partial]) {
    expect(await service.get(other, saved.id, before)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await service.list(other, before)).toEqual({
      ok: false,
      error: "forbidden",
    });
  }
  expect(mocks.listOffers).not.toHaveBeenCalled();
});

it.each([independent, identified])(
  "keeps the original usable as both an edition and a rule reference (%#)",
  async (deadline) => {
    storage();
    const { full, conditions, data } = readers(deadline);
    const { original: reference } = await save(full);

    const guide = {
      ...capture(),
      institutionId: selector.destinationInstitutionId,
      sourceId: "guide-source",
      captureId: "guide-copy",
      extractionId: "guide",
      sourceUrl: "https://example.org/guide",
      fragments: [
        { id: "code", field: "code", text: "M1" },
        { id: "title", field: "title", text: "Materia de ensayo" },
      ],
    };
    const version = {
      courseId: "course",
      editionId: "edition",
      institutionId: guide.institutionId,
      academicYear: selector.academicYear,
      periodNormalized: selector.period,
      status: "published",
      code: "M1",
      title: "Materia de ensayo",
      publishedAt: new Date("2026-08-08"),
      extractionId: guide.extractionId,
      sourceUrl: guide.sourceUrl,
      fieldFragmentRefs: { code: ["code"], title: ["title"] },
    } satisfies OfferEditionData["editions"][number];
    const citation = {
      ...ref("scope"),
      fragmentId: "entry",
      sourceQuote:
        "Grado A, sede Norte, S1. Incluye la edición de M1 y exige acreditar todos los idiomas.",
    };
    const listing = {
      ...source,
      fragments: [
        ...source.fragments,
        {
          id: citation.fragmentId,
          field: "section",
          text: citation.sourceQuote,
        },
      ],
    };
    const evidence = {
      conditions: conditions.reviews,
      captures: [listing, guide],
    };
    const result = createOfferEditionVerifier({
      ...evidence,
      editions: [version],
      publications: [
        {
          version,
          supersededByEditionId: null,
          citation: {
            reviewed: true,
            sourceUrl: guide.sourceUrl,
            extractionId: guide.extractionId,
            fragmentId: "code",
            sourceQuote: version.code,
          },
        },
      ],
      links: [
        {
          reference,
          courseId: version.courseId,
          editionId: version.editionId,
          guideExtractionId: guide.extractionId,
          citation,
        },
      ],
    })(selector, data);
    if (result.status !== "ready") throw Error(result.reason);
    expect(result.resolve(version.editionId)).toMatchObject({
      status: "accredited",
      reference,
    });

    const rule: RuleRecord = {
      id: "languages",
      institutionId,
      centreId: null,
      degreeId: selector.degreeId,
      studyPlanId: null,
      previousId: null,
      status: "published",
      type: "language",
      params: { evidence: "accredited", match: "all" },
      validFrom: "2026-09-01",
      validUntil: null,
      sourceUrl: citation.sourceUrl,
      sourceQuote: citation.sourceQuote,
    };
    const verify = createOfferRuleEvidenceVerifier({
      ...evidence,
      reviews: [{ reference, rule, citation, linkCitation: citation }],
    });
    expect(
      verify(
        selector,
        { ...data, context: { ...profile, centreId: null, studyPlanId: null } },
        rule,
        { ruleIds: [rule.id], asOf: data.asOf, replacements: [] },
      ),
    ).toMatchObject({ status: "accredited", reference });
  },
);

it.each(["conditions", "claims"])(
  "blocks a UUID alias on save and flags it on reread without blocking removal (%s)",
  async (reader) => {
    const originInstitutionId = "aaaa0000-0000-4000-8000-000000000001";
    const destinationInstitutionId = originInstitutionId.toUpperCase();
    const key = { ...selector, originInstitutionId, destinationInstitutionId };
    const active = { ...profile, institutionId: originInstitutionId } as const;
    const row = {
      ...snapshot,
      originInstitutionId,
      destinationInstitutionId,
      callDeadlines: [],
      callSourceQuote: offer().callSourceQuote,
      applicationClosesAt: offer().applicationClosesAt,
    };
    const quote = ref("scope");
    const claims = [
      {
        scope: key,
        evidence: { ...quote, public: true, excerpt: quote.sourceQuote },
      },
    ];
    const service = createSavedOfferTrial()(
      reader === "conditions"
        ? {
            reviews: [review({ scope: key, offer: row, deadlines: [] })],
            captures: [{ ...capture(), institutionId: originInstitutionId }],
          }
        : async () => claims,
    );
    const rows = storage([], active);
    mocks.listOffers.mockResolvedValue([row]);
    const refused = { ok: false, error: "unavailable" };
    expect.soft(await service.save(owner, key, before)).toStrictEqual(refused);
    expect.soft(rows).toHaveLength(0);

    // Seed a synthetic original independently of the write guard.
    const checked = resolveOfferScope(key, {
      context: active,
      offers: [row],
      claims,
      asOf: "2026-09-20",
    });
    if (checked.status !== "accredited") throw Error(checked.reason);
    const original = checked.reference;
    const id = randomUUID();
    const stored = {
      ...key,
      userId: owner.userId,
      id,
      revision: original.revision,
      deadlineBaseRevision: null,
      deadlineAssignmentsV1: null,
      createdAt: before,
    };
    storage([stored], active);
    mocks.listOffers.mockResolvedValue([row]);
    const selection = { id, original, reason: "invalid_condition_identity" };
    expect
      .soft(await service.get(owner, id, before))
      .toStrictEqual({ ok: true, selection });
    expect
      .soft(await service.list(owner, before))
      .toStrictEqual({ ok: true, selections: [selection] });
    expect.soft(await service.save(owner, key, before)).toStrictEqual(refused);
    expect(await service.remove(owner, id, before)).toStrictEqual({
      ok: true,
      id,
    });
    expect(await service.list(owner, before)).toStrictEqual({
      ok: true,
      selections: [],
    });
  },
);

it("retries a serialization failure with the original owner, membership, time and form", async () => {
  const { full, reference } = readers(application);
  const rows = storage();
  const actor = structuredClone(owner);
  const now = new Date(before);
  const form = { ...selector };
  const conflict = new Error("serialization failure", {
    cause: { code: "40001" },
  });
  mocks.listOffers.mockClear().mockImplementationOnce(async () => {
    actor.userId = "other";
    for (const membership of actor.memberships)
      membership.validFrom.setUTCFullYear(2027);
    now.setTime(midnight.getTime());
    form.siteId = randomUUID();
    throw conflict;
  });

  expect(await full.save(actor, form, now)).toStrictEqual({
    ok: true,
    selection: { id: expect.any(String), original: reference, reason: null },
  });
  expect(mocks.listOffers).toHaveBeenCalledTimes(2);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    ...selector,
    userId: owner.userId,
    createdAt: before,
    revision: reference.revision,
  });
});

it("retries a read only once and propagates an uncertain outcome", async () => {
  storage();
  const { full } = readers(independent);
  const saved = await save(full);
  const conflict = { code: "40001", attempt: 1 };
  const again = { code: "40001", attempt: 2 };
  const disconnected = new Error("connection lost");
  mocks.listOffers
    .mockClear()
    .mockRejectedValueOnce(conflict)
    .mockRejectedValueOnce(again);
  await expect(full.get(owner, saved.id, before)).rejects.toBe(again);
  expect(mocks.listOffers).toHaveBeenCalledTimes(2);
  mocks.listOffers.mockRejectedValueOnce(disconnected);
  await expect(full.list(owner, before)).rejects.toBe(disconnected);
  expect(mocks.listOffers).toHaveBeenCalledTimes(3);
});
