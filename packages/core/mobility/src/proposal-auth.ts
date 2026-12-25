import { type Actor, authorize, type UserResource } from "@ea/identity";

export type ProposalAuthError =
  "unauthenticated" | "forbidden" | "mfa_required";

export function resourceFromProposalRow(row: {
  userId: string;
  originInstitutionId: string;
}): UserResource {
  return {
    kind: "user",
    ownerUserId: row.userId,
    institutionId: row.originInstitutionId,
  };
}

/**
 * Checks whether an authenticated actor has an active student membership
 * covering their own proposals when no proposal rows exist yet.
 */
export function canManageOwnEmptyProposals(
  actor: Extract<Actor, { kind: "user" }>,
  now: Date,
): boolean {
  const globalDecision = authorize(
    actor,
    "student.proposals.manage",
    { kind: "user", ownerUserId: actor.userId, institutionId: null },
    now,
  );
  if (globalDecision.allowed) return true;

  return actor.memberships.some((m) => {
    if (m.role !== "student" || m.scopeType !== "institution" || !m.scopeId) {
      return false;
    }
    return authorize(
      actor,
      "student.proposals.manage",
      { kind: "user", ownerUserId: actor.userId, institutionId: m.scopeId },
      now,
    ).allowed;
  });
}

export function pgErrorCode(error: unknown): string | null {
  if (
    error instanceof Error &&
    error.cause &&
    typeof error.cause === "object" &&
    "code" in error.cause &&
    typeof error.cause.code === "string"
  ) {
    return error.cause.code;
  }
  return null;
}
