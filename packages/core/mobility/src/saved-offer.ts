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
  sameOfferInstitution,
} from "./offer-scope.ts";
import {
  compareSavedOffer,
  createSavedOfferReview,
  type DeadlineEvidence,
  type SavedOfferConditions,
} from "./saved-offer-conditions.ts";
import { savedOffer, studentContext } from "./schema.ts";

type Row = typeof savedOffer.$inferSelect;
type ReadClaims = (
  offers: readonly OfferDetail[],
) => Promise<OfferScopeData["claims"]>;
// Fixed fixtures and legacy claims remain supported. A live review must
// read its entire batch (including history) through this transaction.
type Evidence =
  | ReadClaims
  | SavedOfferConditions
  | {
      readConditions: (
        tx: DbTransaction,
        offerIds: readonly string[],
      ) => Promise<SavedOfferConditions>;
    };
const isolation = { isolationLevel: "repeatable read" } as const;

// ON CONFLICT and row locks can raise 40001 when another writer wins.
// Retry the whole operation once, never a statement or an uncertain commit.
async function retrySerialization<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const cause = error instanceof Error ? (error.cause ?? error) : error;
    if (
      cause &&
      typeof cause === "object" &&
      "code" in cause &&
      cause.code === "40001"
    )
      return run();
    throw error;
  }
}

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
  return context ? { ...context } : null;
}

// Retain the trial factory for existing callers. Each reader relies on SQL alone.
export function createSavedOfferTrial() {
  return createSavedOfferService;
}

type Review = ReturnType<ReturnType<typeof createSavedOfferReview>>;
type Accredited = {
  status: "accredited";
  reference: OfferReference;
  deadlines: DeadlineEvidence | undefined;
};
type Verify = (scope: OfferScope) => Review | Accredited;

function originalSelection(row: Row, verify: Verify, saved?: Accredited) {
  const { id, revision } = row;
  const scope: OfferScope = {
    offerId: row.offerId,
    destinationInstitutionId: row.destinationInstitutionId,
    originInstitutionId: row.originInstitutionId,
    degreeId: row.degreeId,
    siteType: row.siteType,
    siteId: row.siteId,
    academicYear: row.academicYear,
    period: row.period,
  };
  const original = { scope, revision };
  // Only reuse the accreditation from this write for the exact saved key.
  const current =
    saved && offerScopeKey(saved.reference.scope) === offerScopeKey(scope)
      ? saved
      : verify(scope);
  if (current.status === "not_analyzed")
    return { id, original, reason: current.reason };
  const evidence = row.deadlineBaseRevision
    ? {
        baseRevision: row.deadlineBaseRevision,
        assignments: row.deadlineAssignmentsV1,
      }
    : undefined;
  return {
    id,
    original,
    reason: compareSavedOffer(original, current, evidence),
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
export function createSavedOfferService(evidence: Evidence) {
  const reader =
    typeof evidence === "function" || "readConditions" in evidence
      ? evidence
      : { verify: createSavedOfferReview(evidence) };

  async function resolveData(
    tx: DbTransaction,
    offerIds: string[],
    context: OfferScopeData["context"],
    now: Date,
  ): Promise<Verify> {
    const offers = structuredClone(await listOffers({ offerIds }, tx));
    const data = { offers, context, asOf: madrid.format(now) };
    if (typeof reader !== "function") {
      const verify =
        "readConditions" in reader
          ? createSavedOfferReview(await reader.readConditions(tx, offerIds))
          : reader.verify;
      return (scope) => verify(scope, data, now.getTime());
    }
    const claims = structuredClone(await reader(structuredClone(offers)));
    return (scope) => {
      const current = resolveOfferScope(scope, { ...data, claims });
      if (current.status !== "accredited") return current;
      if (sameOfferInstitution(scope))
        return {
          status: "not_analyzed",
          reason: "invalid_condition_identity",
        } as const;
      const hasDeadlines = offers.find((o) => o.id === scope.offerId)
        ?.callDeadlines.length;
      return {
        status: current.status,
        reference: current.reference,
        deadlines: hasDeadlines
          ? { baseRevision: current.reference.revision, assignments: null }
          : undefined,
      };
    };
  }

  async function save(actor: Actor, input: unknown, now = new Date()) {
    if (actor.kind !== "user") return anonymous;
    const observed = new Date(now);
    const owner = structuredClone(actor);
    // A caller may reuse the form while the transaction waits or retries.
    const parsed = selector.safeParse(input);
    return retrySerialization(() => saveAttempt(owner, parsed, observed));
  }

  async function saveAttempt(
    actor: Extract<Actor, { kind: "user" }>,
    parsed: ReturnType<typeof selector.safeParse>,
    now: Date,
  ) {
    return getDb().transaction(async (tx) => {
      if (!(await lockAccountForWrite(tx, actor.userId))) return denied;
      const context = await currentContext(tx, actor.userId);
      if (!context || !allowed(actor, actor.userId, context.institutionId, now))
        return denied;
      if (!parsed.success) return { ok: false, error: "invalid" } as const;
      const s = parsed.data;
      if (sameOfferInstitution(s)) return unavailable;
      const verify = await resolveData(tx, [s.offerId], context, now);
      const resolved = verify(s);
      if (resolved.status !== "accredited") return unavailable;
      const { scope, revision } = resolved.reference;
      const [created] = await tx
        .insert(savedOffer)
        .values({
          userId: actor.userId,
          ...scope,
          revision,
          deadlineBaseRevision: resolved.deadlines?.baseRevision ?? revision,
          deadlineAssignmentsV1: resolved.deadlines?.assignments ?? null,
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
          selection: {
            id: created.id,
            original: resolved.reference,
            reason: null,
          },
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
            selection: originalSelection(existing, verify, resolved),
          } as const)
        : unavailable;
    }, isolation);
  }

  async function read(actor: Actor, now: Date, id?: string) {
    const observed = new Date(now);
    const owner = structuredClone(actor);
    return retrySerialization(() => readAttempt(owner, observed, id));
  }

  async function readAttempt(actor: Actor, now: Date, id?: string) {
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
      const verify = await resolveData(
        tx,
        [...new Set(rows.map((r) => r.offerId))],
        context,
        now,
      );
      return {
        ok: true,
        selections: rows.map((row) => originalSelection(row, verify)),
      } as const;
    }, isolation);
  }

  async function get(actor: Actor, id: string, now = new Date()) {
    if (actor.kind !== "user") return anonymous;
    if (!z.uuid().safeParse(id).success) return denied;
    const result = await read(actor, now, id);
    if (!result.ok) return result;
    const [selection] = result.selections;
    return selection ? ({ ok: true, selection } as const) : denied;
  }

  async function remove(caller: Actor, id: string, at = new Date()) {
    if (caller.kind !== "user") return anonymous;
    if (!z.uuid().safeParse(id).success) return denied;
    const actor = structuredClone(caller);
    const now = new Date(at);
    return getDb().transaction(async (tx) => {
      if (!(await lockAccountForWrite(tx, actor.userId))) return denied;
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
