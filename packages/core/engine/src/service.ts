import { recordAuditEvent } from "@ea/audit";
import { listCurrentEditionsForInstitutions } from "@ea/catalog";
import type { Actor } from "@ea/identity";
import {
  getDegreeCentreId,
  listOffers,
  listPublishedRulesForInstitution,
} from "@ea/institutions";
import { getStudentContextForAction } from "@ea/mobility";
import { screenDestinations } from "./screening.ts";
import type {
  ScreenDestinationsResult,
  ScreeningQueryOptions,
} from "./types.ts";
import { screeningQuerySchema } from "./validation.ts";

/**
 * Runs deterministic, zero-AI destination screening (I3-04) for the
 * authenticated student's academic context.
 *
 * Always loads `student_context` from PostgreSQL and authorizes
 * `student.screening.read` against a `UserResource` built from the database
 * row (denying tampered `ownerUserId` or `contextId` with `forbidden` without
 * leaking existence).
 *
 * Home alone supplies `followedDestinationIds` from the owner's authorized
 * interests. An empty set selects nothing. Query options cannot set this scope.
 */
export async function screenDestinationsForStudent(
  actor: Actor,
  options: ScreeningQueryOptions = {},
  now: Date = new Date(),
  followedDestinationIds?: ReadonlySet<string>,
): Promise<ScreenDestinationsResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }

  const parsed = screeningQuerySchema.safeParse(options);
  if (!parsed.success) {
    return { ok: false, error: "invalid" };
  }

  const contextResult = await getStudentContextForAction(
    actor,
    "student.screening.read",
    {
      contextId: parsed.data.contextId,
      ownerUserId: parsed.data.ownerUserId,
    },
    now,
  );
  if (!contextResult.ok) {
    return { ok: false, error: contextResult.error };
  }

  const context = contextResult.context;
  if (!context) {
    return { ok: true, screening: null };
  }

  const asOf = parsed.data.asOf ?? now.toISOString().slice(0, 10);

  const [eligibleOffers, centreId, rules] = await Promise.all([
    listOffers({
      originInstitutionId: context.institutionId,
      degreeId: context.degreeId,
      callId: parsed.data.callId,
      programmeId: parsed.data.programmeId,
      academicYear: parsed.data.callId
        ? undefined
        : (context.academicYear ?? undefined),
      asOf,
    }),
    getDegreeCentreId(context.institutionId, context.degreeId),
    listPublishedRulesForInstitution(context.institutionId, [
      "period",
      "language",
    ]),
  ]);

  const offers = followedDestinationIds
    ? eligibleOffers.filter((offer) =>
        followedDestinationIds.has(offer.destinationInstitutionId),
      )
    : eligibleOffers;
  const destinationInstitutionIds = [
    ...new Set(offers.map((item) => item.destinationInstitutionId)),
  ];
  const editions = await listCurrentEditionsForInstitutions(
    destinationInstitutionIds,
  );

  const screening = screenDestinations({
    asOf,
    student: {
      contextId: context.id,
      scope: {
        institutionId: context.institutionId,
        centreId,
        degreeId: context.degreeId,
        studyPlanId: context.studyPlanId,
      },
      academicYear: context.academicYear,
      period: context.period,
      languages: context.languages,
    },
    offers,
    editions,
    rules,
  });

  await recordAuditEvent({
    actorUserId: actor.userId,
    action: "engine.screening_evaluated",
    subjectType: "student_context",
    subjectId: context.id,
    metadata: {
      scope: followedDestinationIds ? "followed" : "full",
      asOf,
      destinationsCount: screening.destinations.length,
      offersCount: offers.length,
      aiUsed: false,
      ...(parsed.data.callId ? { callId: parsed.data.callId } : {}),
      ...(parsed.data.programmeId
        ? { programmeId: parsed.data.programmeId }
        : {}),
    },
  });

  return { ok: true, screening };
}
