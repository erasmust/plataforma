import { recordAuditEvent } from "@ea/audit";
import { type Db, type DbTransaction, getDb } from "@ea/db";
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { SaveResult } from "./registry.ts";
import {
  agreement,
  type CallDeadline,
  call,
  centre,
  institution,
  offer,
  programme,
} from "./schema.ts";
import {
  agreementInput,
  callInput,
  entryId,
  offerInput,
  programmeInput,
} from "./validation.ts";

export type { CallDeadline };
export type ProgrammeRecord = typeof programme.$inferSelect;
export type CallRecord = typeof call.$inferSelect;
export type AgreementRecord = typeof agreement.$inferSelect;
export type OfferRecord = typeof offer.$inferSelect;

export type ListCallsFilter = {
  institutionId?: string;
  programmeId?: string;
  academicYear?: string;
};

export type ListAgreementsFilter = {
  originInstitutionId?: string;
  destinationInstitutionId?: string;
  programmeId?: string;
};

export type ListOffersFilter = {
  offerIds?: readonly string[];
  callId?: string;
  programmeId?: string;
  degreeId?: string;
  originInstitutionId?: string;
  destinationInstitutionId?: string;
  academicYear?: string;
  /** ISO date (YYYY-MM-DD): when set, keeps only offers whose agreement is valid on this date. */
  asOf?: string;
};

export type OfferDetail = {
  id: string;
  callId: string;
  agreementId: string;
  degreeId: string;
  originInstitutionId: string;
  programmeId: string;
  programmeCode: string;
  programmeName: string;
  academicYear: string;
  callTitle: string;
  applicationOpensAt: string | null;
  applicationClosesAt: string | null;
  callDeadlines: CallDeadline[];
  callSourceUrl: string;
  callSourceQuote: string;
  destinationInstitutionId: string;
  destinationInstitutionCode: string;
  destinationInstitutionName: string;
  destinationInstitutionCountry: string;
  destinationCentreId: string | null;
  destinationCentreName: string | null;
  agreementCode: string | null;
  iscedCode: string | null;
  agreementValidFrom: string;
  agreementValidUntil: string | null;
  agreementSourceUrl: string;
  agreementSourceQuote: string;
  places: number;
  months: string | null;
  level: string | null;
  languages: string[];
  languageRequirement: string | null;
  notes: string | null;
  sourceUrl: string;
  sourceQuote: string;
};

function mapPgError(error: unknown): SaveResult | null {
  if (
    error instanceof Error &&
    error.cause &&
    typeof error.cause === "object" &&
    "code" in error.cause
  ) {
    if (error.cause.code === "23503") return { ok: false, error: "reference" };
    if (error.cause.code === "23505") return { ok: false, error: "conflict" };
    if (error.cause.code === "23514") return { ok: false, error: "invalid" };
  }
  return null;
}

/** Lists all registered mobility programmes ordered by code. */
export async function listProgrammes(): Promise<ProgrammeRecord[]> {
  return getDb()
    .select()
    .from(programme)
    .orderBy(asc(programme.code), asc(programme.id));
}

/**
 * Creates or updates a mobility programme with mandatory public source and
 * quote, writing an audit event in the same transaction.
 * The caller must authorize the global team action before calling this API.
 */
export async function saveProgramme(
  id: string | null,
  input: unknown,
  actorUserId: string,
): Promise<SaveResult> {
  const parsed = programmeInput.safeParse(input);
  if (!parsed.success || (id !== null && !entryId.safeParse(id).success)) {
    return { ok: false, error: "invalid" };
  }

  try {
    return await getDb().transaction(async (tx) => {
      const [saved] =
        id === null
          ? await tx
              .insert(programme)
              .values(parsed.data)
              .returning({ id: programme.id })
          : await tx
              .update(programme)
              .set(parsed.data)
              .where(eq(programme.id, id))
              .returning({ id: programme.id });

      if (!saved) return { ok: false, error: "missing" };
      await recordAuditEvent(
        {
          actorUserId,
          action: id === null ? "institutions.created" : "institutions.updated",
          subjectType: "programme",
          subjectId: saved.id,
        },
        tx,
      );
      return { ok: true, id: saved.id };
    });
  } catch (error) {
    const mapped = mapPgError(error);
    if (mapped) return mapped;
    throw error;
  }
}

/** Lists mobility calls, optionally filtered by institution, programme or academic year. */
export async function listCalls(
  filter: ListCallsFilter = {},
): Promise<CallRecord[]> {
  const conditions: SQL[] = [];
  if (filter.institutionId) {
    conditions.push(eq(call.institutionId, filter.institutionId));
  }
  if (filter.programmeId) {
    conditions.push(eq(call.programmeId, filter.programmeId));
  }
  if (filter.academicYear) {
    conditions.push(eq(call.academicYear, filter.academicYear));
  }

  return getDb()
    .select()
    .from(call)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(call.academicYear), asc(call.title), asc(call.id));
}

/**
 * Creates or updates a mobility call (programme x institution x academic year)
 * with deadlines and mandatory source. On update, parent identifiers and
 * academic year stay fixed.
 * The caller must authorize the global team action before calling this API.
 */
export async function saveCall(
  id: string | null,
  input: unknown,
  actorUserId: string,
): Promise<SaveResult> {
  const parsed = callInput.safeParse(input);
  if (!parsed.success || (id !== null && !entryId.safeParse(id).success)) {
    return { ok: false, error: "invalid" };
  }

  try {
    return await getDb().transaction(async (tx) => {
      const [saved] =
        id === null
          ? await tx.insert(call).values(parsed.data).returning({ id: call.id })
          : await tx
              .update(call)
              .set({
                title: parsed.data.title,
                applicationOpensAt: parsed.data.applicationOpensAt,
                applicationClosesAt: parsed.data.applicationClosesAt,
                deadlines: parsed.data.deadlines,
                sourceUrl: parsed.data.sourceUrl,
                sourceQuote: parsed.data.sourceQuote,
              })
              .where(eq(call.id, id))
              .returning({ id: call.id });

      if (!saved) return { ok: false, error: "missing" };
      await recordAuditEvent(
        {
          actorUserId,
          action: id === null ? "institutions.created" : "institutions.updated",
          subjectType: "call",
          subjectId: saved.id,
        },
        tx,
      );
      return { ok: true, id: saved.id };
    });
  } catch (error) {
    const mapped = mapPgError(error);
    if (mapped) return mapped;
    throw error;
  }
}

/** Lists inter-institutional mobility agreements with optional scope filters. */
export async function listAgreements(
  filter: ListAgreementsFilter = {},
): Promise<AgreementRecord[]> {
  const conditions: SQL[] = [];
  if (filter.originInstitutionId) {
    conditions.push(
      eq(agreement.originInstitutionId, filter.originInstitutionId),
    );
  }
  if (filter.destinationInstitutionId) {
    conditions.push(
      eq(agreement.destinationInstitutionId, filter.destinationInstitutionId),
    );
  }
  if (filter.programmeId) {
    conditions.push(eq(agreement.programmeId, filter.programmeId));
  }

  return getDb()
    .select()
    .from(agreement)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(agreement.validFrom), asc(agreement.id));
}

/**
 * Creates or updates an inter-institutional agreement with validity window and
 * mandatory source. On update, programme and origin/destination institutions
 * remain fixed.
 * The caller must authorize the global team action before calling this API.
 */
export async function saveAgreement(
  id: string | null,
  input: unknown,
  actorUserId: string,
): Promise<SaveResult> {
  const parsed = agreementInput.safeParse(input);
  if (!parsed.success || (id !== null && !entryId.safeParse(id).success)) {
    return { ok: false, error: "invalid" };
  }

  try {
    return await getDb().transaction(async (tx) => {
      const [saved] =
        id === null
          ? await tx
              .insert(agreement)
              .values(parsed.data)
              .returning({ id: agreement.id })
          : await tx
              .update(agreement)
              .set({
                originCentreId: parsed.data.originCentreId,
                destinationCentreId: parsed.data.destinationCentreId,
                code: parsed.data.code,
                iscedCode: parsed.data.iscedCode,
                validFrom: parsed.data.validFrom,
                validUntil: parsed.data.validUntil,
                sourceUrl: parsed.data.sourceUrl,
                sourceQuote: parsed.data.sourceQuote,
              })
              .where(eq(agreement.id, id))
              .returning({ id: agreement.id });

      if (!saved) return { ok: false, error: "missing" };
      await recordAuditEvent(
        {
          actorUserId,
          action: id === null ? "institutions.created" : "institutions.updated",
          subjectType: "agreement",
          subjectId: saved.id,
        },
        tx,
      );
      return { ok: true, id: saved.id };
    });
  } catch (error) {
    const mapped = mapPgError(error);
    if (mapped) return mapped;
    throw error;
  }
}

/**
 * Creates or updates an offer entry (places per agreement, degree and call)
 * with mandatory source. Derives `originInstitutionId` and `programmeId` from
 * the call so PostgreSQL's composite FKs guarantee call, agreement and degree
 * all belong to the same origin institution and programme.
 * The caller must authorize the global team action before calling this API.
 */
export async function saveOffer(
  id: string | null,
  input: unknown,
  actorUserId: string,
): Promise<SaveResult> {
  const parsed = offerInput.safeParse(input);
  if (!parsed.success || (id !== null && !entryId.safeParse(id).success)) {
    return { ok: false, error: "invalid" };
  }

  try {
    return await getDb().transaction(async (tx) => {
      let saved: { id: string } | undefined;
      if (id === null) {
        const [parentCall] = await tx
          .select({
            institutionId: call.institutionId,
            programmeId: call.programmeId,
          })
          .from(call)
          .where(eq(call.id, parsed.data.callId));
        if (!parentCall) return { ok: false, error: "reference" };

        [saved] = await tx
          .insert(offer)
          .values({
            ...parsed.data,
            originInstitutionId: parentCall.institutionId,
            programmeId: parentCall.programmeId,
          })
          .returning({ id: offer.id });
      } else {
        [saved] = await tx
          .update(offer)
          .set({
            places: parsed.data.places,
            months: parsed.data.months,
            level: parsed.data.level,
            languages: parsed.data.languages,
            languageRequirement: parsed.data.languageRequirement,
            notes: parsed.data.notes,
            sourceUrl: parsed.data.sourceUrl,
            sourceQuote: parsed.data.sourceQuote,
          })
          .where(eq(offer.id, id))
          .returning({ id: offer.id });
      }

      if (!saved) return { ok: false, error: "missing" };
      await recordAuditEvent(
        {
          actorUserId,
          action: id === null ? "institutions.created" : "institutions.updated",
          subjectType: "offer",
          subjectId: saved.id,
        },
        tx,
      );
      return { ok: true, id: saved.id };
    });
  } catch (error) {
    const mapped = mapPgError(error);
    if (mapped) return mapped;
    throw error;
  }
}

/**
 * Lists mobility offers joined with their programme, call deadlines, agreement
 * and destination institution/centre details.
 */
export async function listOffers(
  filter: ListOffersFilter = {},
  executor: Db | DbTransaction = getDb(),
): Promise<OfferDetail[]> {
  if (filter.offerIds?.length === 0) return [];
  const destinationInstitution = alias(institution, "destination_institution");
  const destinationCentre = alias(centre, "destination_centre");

  const conditions: SQL[] = [];
  if (filter.offerIds) conditions.push(inArray(offer.id, [...filter.offerIds]));
  if (filter.callId) conditions.push(eq(offer.callId, filter.callId));
  if (filter.programmeId) {
    conditions.push(eq(offer.programmeId, filter.programmeId));
  }
  if (filter.degreeId) conditions.push(eq(offer.degreeId, filter.degreeId));
  if (filter.originInstitutionId) {
    conditions.push(eq(offer.originInstitutionId, filter.originInstitutionId));
  }
  if (filter.destinationInstitutionId) {
    conditions.push(
      eq(agreement.destinationInstitutionId, filter.destinationInstitutionId),
    );
  }
  if (filter.academicYear) {
    conditions.push(eq(call.academicYear, filter.academicYear));
  }
  if (filter.asOf) {
    conditions.push(lte(agreement.validFrom, filter.asOf));
    const untilValid = or(
      isNull(agreement.validUntil),
      gte(agreement.validUntil, filter.asOf),
    );
    if (untilValid) conditions.push(untilValid);
  }

  const rows = await executor
    .select({
      id: offer.id,
      callId: offer.callId,
      agreementId: offer.agreementId,
      degreeId: offer.degreeId,
      originInstitutionId: offer.originInstitutionId,
      programmeId: offer.programmeId,
      programmeCode: programme.code,
      programmeName: programme.name,
      academicYear: call.academicYear,
      callTitle: call.title,
      applicationOpensAt: call.applicationOpensAt,
      applicationClosesAt: call.applicationClosesAt,
      callDeadlines: call.deadlines,
      callSourceUrl: call.sourceUrl,
      callSourceQuote: call.sourceQuote,
      destinationInstitutionId: agreement.destinationInstitutionId,
      destinationInstitutionCode: destinationInstitution.code,
      destinationInstitutionName: destinationInstitution.name,
      destinationInstitutionCountry: destinationInstitution.country,
      destinationCentreId: agreement.destinationCentreId,
      destinationCentreName: destinationCentre.name,
      agreementCode: agreement.code,
      iscedCode: agreement.iscedCode,
      agreementValidFrom: agreement.validFrom,
      agreementValidUntil: agreement.validUntil,
      agreementSourceUrl: agreement.sourceUrl,
      agreementSourceQuote: agreement.sourceQuote,
      places: offer.places,
      months: offer.months,
      level: offer.level,
      languages: offer.languages,
      languageRequirement: offer.languageRequirement,
      notes: offer.notes,
      sourceUrl: offer.sourceUrl,
      sourceQuote: offer.sourceQuote,
    })
    .from(offer)
    .innerJoin(call, eq(offer.callId, call.id))
    .innerJoin(programme, eq(offer.programmeId, programme.id))
    .innerJoin(agreement, eq(offer.agreementId, agreement.id))
    .innerJoin(
      destinationInstitution,
      eq(agreement.destinationInstitutionId, destinationInstitution.id),
    )
    .leftJoin(
      destinationCentre,
      eq(agreement.destinationCentreId, destinationCentre.id),
    )
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(
      asc(call.academicYear),
      asc(destinationInstitution.name),
      asc(offer.id),
    );

  return rows;
}

export type DestinationReferenceInput = {
  originInstitutionId: string;
  destinationInstitutionId: string;
  offerId: string | null;
};

export type ResolvedDestinationReference =
  | {
      valid: true;
      destinationInstitutionId: string;
      offerId: string | null;
    }
  | { valid: false };

/**
 * Verifies that `destinationInstitutionId` exists (and differs from
 * `originInstitutionId`) and, when an `offerId` is provided, that the offer
 * exists, belongs to `originInstitutionId`, and its agreement targets
 * `destinationInstitutionId`.
 */
export async function resolveDestinationReference(
  input: DestinationReferenceInput,
  executor: Db | DbTransaction = getDb(),
): Promise<ResolvedDestinationReference> {
  if (input.originInstitutionId === input.destinationInstitutionId) {
    return { valid: false };
  }

  const [dest] = await executor
    .select({ id: institution.id })
    .from(institution)
    .where(eq(institution.id, input.destinationInstitutionId));
  if (!dest) return { valid: false };

  if (input.offerId !== null) {
    const [matchedOffer] = await executor
      .select({ id: offer.id })
      .from(offer)
      .innerJoin(agreement, eq(offer.agreementId, agreement.id))
      .where(
        and(
          eq(offer.id, input.offerId),
          eq(offer.originInstitutionId, input.originInstitutionId),
          eq(
            agreement.destinationInstitutionId,
            input.destinationInstitutionId,
          ),
        ),
      );
    if (!matchedOffer) return { valid: false };
  }

  return {
    valid: true,
    destinationInstitutionId: input.destinationInstitutionId,
    offerId: input.offerId,
  };
}
