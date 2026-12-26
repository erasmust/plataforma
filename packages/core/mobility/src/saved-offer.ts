import { recordAuditEvent } from "@ea/audit";
import { type DbTransaction, getDb } from "@ea/db";
import { type Actor, authorize, lockAccountForWrite } from "@ea/identity";
import {
  isCanonicalAcademicYear,
  listOffers,
  type OfferDetail,
} from "@ea/institutions";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  type OfferReference,
  type OfferScope,
  type OfferScopeData,
  offerScopeKey,
  resolveOfferScope,
  reviewOfferReference,
} from "./offer-scope.ts";
import {
  createSavedOfferConditions,
  type SavedOfferConditions,
} from "./saved-offer-conditions.ts";
import { savedOffer, studentContext } from "./schema.ts";

type Row = typeof savedOffer.$inferSelect;
type ReadClaims = (
  offers: readonly OfferDetail[],
) => Promise<OfferScopeData["claims"]>;
const selector = z.strictObject({
  offerId: z.uuid(),
  destinationInstitutionId: z.uuid(),
  originInstitutionId: z.uuid(),
  degreeId: z.uuid(),
  siteType: z.enum(["campus", "centre"]),
  siteId: z.uuid(),
  academicYear: z.string().refine(isCanonicalAcademicYear),
  period: z.enum(["S1", "S2"]),
});
const denied = { ok: false, error: "forbidden" } as const;
const anonymous = { ok: false, error: "unauthenticated" } as const;
const unavailable = { ok: false, error: "unavailable" } as const;
const madrid = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function allowed(
  actor: Actor,
  ownerUserId: string,
  institutionId: string | null,
  now: Date,
) {
  return authorize(
    actor,
    "student.destinations.manage",
    {
      kind: "user",
      ownerUserId,
      institutionId,
    },
    now,
  ).allowed;
}

async function currentContext(tx: DbTransaction, userId: string) {
  const [context] = await tx
    .select({
      institutionId: studentContext.institutionId,
      degreeId: studentContext.degreeId,
      academicYear: studentContext.academicYear,
      period: studentContext.period,
    })
    .from(studentContext)
    .where(eq(studentContext.userId, userId))
    .for("share");
  return context ?? null;
}

type ConditionsVerifier = ReturnType<typeof createSavedOfferConditions>;
type ReviewData =
  | OfferScopeData
  | { verify: (scope: OfferScope) => ReturnType<ConditionsVerifier> };

function originalSelection(row: Row, data: ReviewData, saved?: OfferReference) {
  const {
    id,
    userId: _userId,
    createdAt: _createdAt,
    revision,
    ...scope
  } = row;
  const original = { scope, revision };
  if ("claims" in data) return { id, ...reviewOfferReference(original, data) };

  // Only reuse the accreditation from this write for the exact saved key.
  const current =
    saved && offerScopeKey(saved.scope) === offerScopeKey(scope)
      ? ({ status: "accredited", reference: saved } as const)
      : data.verify(scope);
  if (current.status === "not_analyzed")
    return { id, original, reason: current.reason };
  return {
    id,
    original,
    reason: current.reference.revision === revision ? null : "changed",
  } as const;
}

function ownerScope(userId: string, s: OfferScope) {
  return and(
    eq(savedOffer.userId, userId),
    eq(savedOffer.offerId, s.offerId),
    eq(savedOffer.destinationInstitutionId, s.destinationInstitutionId),
    eq(savedOffer.siteId, s.siteId),
    eq(savedOffer.siteType, s.siteType),
    eq(savedOffer.originInstitutionId, s.originInstitutionId),
    eq(savedOffer.degreeId, s.degreeId),
    eq(savedOffer.academicYear, s.academicYear),
    eq(savedOffer.period, s.period),
  );
}

// Internal port only. Evidence comes from an editorial server reader, never
// from the student's input. No real reader is enabled by this module.
export function createSavedOfferService(
  evidence: ReadClaims | SavedOfferConditions,
) {
  const reader =
    typeof evidence === "function"
      ? evidence
      : { verify: createSavedOfferConditions(evidence) };

  async function resolveData(
    tx: DbTransaction,
    offerIds: string[],
    context: OfferScopeData["context"],
    now: Date,
  ): Promise<ReviewData> {
    const offers = await listOffers({ offerIds }, tx);
    const data = { offers, context, asOf: madrid.format(now) };
    if (typeof reader === "function")
      return { ...data, claims: await reader(offers) };
    return { verify: (scope) => reader.verify(scope, data) };
  }

  async function save(actor: Actor, input: unknown, now = new Date()) {
    if (actor.kind !== "user") return anonymous;
    return getDb().transaction(async (tx) => {
      if (!(await lockAccountForWrite(tx, actor.userId))) return denied;
      const context = await currentContext(tx, actor.userId);
      if (!context || !allowed(actor, actor.userId, context.institutionId, now))
        return denied;
      const parsed = selector.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" } as const;
      const s = parsed.data;
      if (s.originInstitutionId === s.destinationInstitutionId)
        return unavailable;
      const data = await resolveData(tx, [s.offerId], context, now);
      const resolved =
        "claims" in data ? resolveOfferScope(s, data) : data.verify(s);
      if (resolved.status !== "accredited") return unavailable;
      const { scope, revision } = resolved.reference;
      const [created] = await tx
        .insert(savedOffer)
        .values({
          userId: actor.userId,
          ...scope,
          revision,
          createdAt: now,
        })
        .onConflictDoNothing()
        .returning();
      if (created) {
        await recordAuditEvent(
          {
            actorUserId: actor.userId,
            action: "mobility.offer_saved",
            subjectType: "saved_offer",
            subjectId: created.id,
          },
          tx,
        );
        return {
          ok: true,
          selection: originalSelection(created, data, resolved.reference),
        } as const;
      }
      // A retry never refreshes the original revision, even if terms changed.
      const [existing] = await tx
        .select()
        .from(savedOffer)
        .where(ownerScope(actor.userId, scope));
      return existing
        ? ({
            ok: true,
            selection: originalSelection(existing, data, resolved.reference),
          } as const)
        : unavailable;
    });
  }

  async function read(actor: Actor, now: Date, id?: string) {
    if (actor.kind !== "user") return anonymous;
    return getDb().transaction(async (tx) => {
      const context = await currentContext(tx, actor.userId);
      const rows = await tx
        .select()
        .from(savedOffer)
        .where(
          and(
            eq(savedOffer.userId, actor.userId),
            id ? eq(savedOffer.id, id) : undefined,
          ),
        )
        .orderBy(asc(savedOffer.createdAt), asc(savedOffer.id));
      if (!rows.length) {
        if (
          id ||
          !allowed(actor, actor.userId, context?.institutionId ?? null, now)
        )
          return denied;
        return { ok: true, selections: [] } as const;
      }
      if (
        rows.some(
          (row) => !allowed(actor, row.userId, row.originInstitutionId, now),
        )
      )
        return denied;
      const data = await resolveData(
        tx,
        [...new Set(rows.map((r) => r.offerId))],
        context,
        now,
      );
      return {
        ok: true,
        selections: rows.map((row) => originalSelection(row, data)),
      } as const;
    });
  }

  async function get(actor: Actor, id: string, now = new Date()) {
    if (actor.kind !== "user") return anonymous;
    if (!z.uuid().safeParse(id).success) return denied;
    const result = await read(actor, now, id);
    if (!result.ok) return result;
    const [selection] = result.selections;
    return selection ? ({ ok: true, selection } as const) : denied;
  }

  async function remove(actor: Actor, id: string, now = new Date()) {
    if (actor.kind !== "user") return anonymous;
    if (!z.uuid().safeParse(id).success) return denied;
    return getDb().transaction(async (tx) => {
      const owned = and(
        eq(savedOffer.userId, actor.userId),
        eq(savedOffer.id, id),
      );
      const [row] = await tx.select().from(savedOffer).where(owned);
      if (!row || !allowed(actor, row.userId, row.originInstitutionId, now))
        return denied;
      const [removed] = await tx
        .delete(savedOffer)
        .where(
          and(
            owned,
            eq(savedOffer.originInstitutionId, row.originInstitutionId),
          ),
        )
        .returning({ id: savedOffer.id });
      if (!removed) return denied;
      await recordAuditEvent(
        {
          actorUserId: actor.userId,
          action: "mobility.offer_removed",
          subjectType: "saved_offer",
          subjectId: row.id,
        },
        tx,
      );
      return { ok: true, id: removed.id } as const;
    });
  }

  return {
    save,
    get,
    remove,
    list: (actor: Actor, now = new Date()) => read(actor, now),
  };
}
