import {
  type CaseResource,
  permitsCase,
  type RehearsalActor,
} from "./rehearsal.ts";

/**
 * The single authorization decision of the platform.
 *
 * Every operation asks `authorize(actor, action, resource)`: may this actor
 * do this on this? Default deny: anything not explicitly allowed below is
 * forbidden.
 *
 * The resource says whom the target belongs to. Callers build it from data
 * read from the database (the owning module's record), never from the
 * request: an institution id sent by a client must never decide access.
 */

export type MembershipRole = "student" | "team";
export type MembershipScopeType = "global" | "institution";

export type ActiveMembership = {
  role: MembershipRole;
  scopeType: MembershipScopeType;
  scopeId: string | null;
  validFrom: Date;
  validUntil: Date | null;
  revokedAt: Date | null;
};

export type Actor =
  | { kind: "visitor" }
  | {
      kind: "user";
      userId: string;
      mfaEnabled: boolean;
      memberships: ActiveMembership[];
    };

/** Something that belongs to nobody in particular (a whole area, a list). */
export type GlobalResource = { kind: "global" };
/** Something that belongs to one institution. */
export type InstitutionResource = {
  kind: "institution";
  institutionId: string;
};
/** Something that belongs to one user, and to their institution if any. */
export type UserResource = {
  kind: "user";
  ownerUserId: string;
  institutionId: string | null;
};
export type Resource = GlobalResource | InstitutionResource | UserResource;

export const GLOBAL_RESOURCE: GlobalResource = Object.freeze({
  kind: "global",
});

/**
 * Closed map of everything that can be authorized and the resource each
 * action is about. Every new operation must be added here, with its rule in
 * `authorize`.
 */
export type ResourceFor = {
  "rehearsal.assigned": CaseResource;
  "rehearsal.assign": CaseResource;
  "rehearsal.receive": CaseResource;
  "rehearsal.inbox": CaseResource;
  "rehearsal.card.preview": CaseResource;
  "rehearsal.card.grant": CaseResource;
  "rehearsal.card.withdraw": CaseResource;
  "rehearsal.card.read": CaseResource;
  "rehearsal.history": CaseResource;
  "rehearsal.history.unshared": CaseResource;
  "rehearsal.send": CaseResource;
  "rehearsal.read": CaseResource;
  "catalog.public.read": GlobalResource;
  "student.area.enter": GlobalResource;
  "student.analysis.manage": UserResource;
  "student.context.manage": UserResource;
  "student.destinations.manage": UserResource;
  "student.proposals.manage": UserResource;
  "student.screening.read": UserResource;
  "team.backoffice.enter": GlobalResource;
  "team.institutions.manage": GlobalResource;
  "team.rules.manage": GlobalResource;
  "team.sources.read": GlobalResource;
  "team.catalog.review": GlobalResource;
  "team.catalog.publish": GlobalResource;
  "team.ai.cost.read": GlobalResource;
  "account.security.manage": GlobalResource;
};
export type Action = keyof ResourceFor;

const EXPECTED_KIND: { [A in Action]: ResourceFor[A]["kind"] } = {
  "rehearsal.assigned": "rehearsalCase",
  "rehearsal.assign": "rehearsalCase",
  "rehearsal.receive": "rehearsalCase",
  "rehearsal.inbox": "rehearsalCase",
  "rehearsal.card.preview": "rehearsalCase",
  "rehearsal.card.grant": "rehearsalCase",
  "rehearsal.card.withdraw": "rehearsalCase",
  "rehearsal.card.read": "rehearsalCase",
  "rehearsal.history": "rehearsalCase",
  "rehearsal.history.unshared": "rehearsalCase",
  "rehearsal.send": "rehearsalCase",
  "rehearsal.read": "rehearsalCase",
  "catalog.public.read": "global",
  "student.area.enter": "global",
  "student.analysis.manage": "user",
  "student.context.manage": "user",
  "student.destinations.manage": "user",
  "student.proposals.manage": "user",
  "student.screening.read": "user",
  "team.backoffice.enter": "global",
  "team.institutions.manage": "global",
  "team.rules.manage": "global",
  "team.sources.read": "global",
  "team.catalog.review": "global",
  "team.catalog.publish": "global",
  "team.ai.cost.read": "global",
  "account.security.manage": "global",
};

export type Decision =
  | { allowed: true }
  | {
      allowed: false;
      reason: "unauthenticated" | "forbidden" | "mfa_required";
    };

const ALLOW: Decision = { allowed: true };
const FORBIDDEN: Decision = { allowed: false, reason: "forbidden" };

/**
 * A membership counts only inside its validity window and if not revoked.
 * Checked here even if the caller already filtered (defense in depth).
 */
function isActive(m: ActiveMembership, now: Date): boolean {
  return (
    m.revokedAt === null &&
    m.validFrom.getTime() <= now.getTime() &&
    (m.validUntil === null || m.validUntil.getTime() > now.getTime())
  );
}

/**
 * Whether a membership's scope covers a resource. A global membership covers
 * everything its role allows; an institution-scoped one only what belongs to
 * that same institution, never global resources and never things with no
 * institution.
 */
export function membershipCovers(
  m: Pick<ActiveMembership, "scopeType" | "scopeId">,
  resource: Resource,
): boolean {
  if (m.scopeType === "global") return true;
  if (m.scopeId === null) return false;
  switch (resource.kind) {
    case "institution":
    case "user":
      return resource.institutionId === m.scopeId;
    default:
      return false;
  }
}

/** Whether the actor holds an active membership of `role` covering it. */
export function hasActiveMembership(
  actor: Actor,
  role: MembershipRole,
  resource: Resource,
  now: Date,
): boolean {
  return (
    actor.kind === "user" &&
    actor.memberships.some(
      (m) =>
        m.role === role && isActive(m, now) && membershipCovers(m, resource),
    )
  );
}

/** Whether the resource belongs to the signed-in actor. */
export function ownsResource(actor: Actor, resource: Resource): boolean {
  return (
    actor.kind === "user" &&
    resource.kind === "user" &&
    resource.ownerUserId === actor.userId
  );
}

/**
 * Common rule for global team actions (back-office, institutions, etc.):
 * requires an active global `team` membership and enabled MFA so no team
 * action can forget the second-factor check.
 */
function authorizeTeamAction(
  actor: Extract<Actor, { kind: "user" }>,
  resource: GlobalResource,
  now: Date,
): Decision {
  if (!hasActiveMembership(actor, "team", resource, now)) {
    return FORBIDDEN;
  }
  return actor.mfaEnabled ? ALLOW : { allowed: false, reason: "mfa_required" };
}

export function authorize<A extends Action>(
  actor: Actor | RehearsalActor,
  action: A,
  resource: ResourceFor[A],
  now: Date = new Date(),
): Decision {
  if (actor.kind === "rehearsal") {
    return resource?.kind === "rehearsalCase" &&
      permitsCase(actor, action, resource, now.getTime())
      ? ALLOW
      : FORBIDDEN;
  }
  if (resource?.kind === "rehearsalCase") return FORBIDDEN;
  if (actor.kind === "visitor" && action === "catalog.public.read") {
    return resource?.kind === EXPECTED_KIND[action] ? ALLOW : FORBIDDEN;
  }
  if (actor.kind !== "user") {
    return { allowed: false, reason: "unauthenticated" };
  }
  // Defense in depth: the types already tie each action to its resource
  // kind, but a cast at runtime must not widen access.
  if (resource?.kind !== EXPECTED_KIND[action as Action]) return FORBIDDEN;
  switch (action as Action) {
    case "catalog.public.read":
      return ALLOW;
    case "account.security.manage":
      // Every signed-in user manages their own security (2FA), whatever their
      // memberships. This is also where a team member without MFA is sent.
      return ALLOW;
    case "student.area.enter":
      return hasActiveMembership(actor, "student", resource, now)
        ? ALLOW
        : FORBIDDEN;
    case "student.analysis.manage":
    case "student.context.manage":
    case "student.destinations.manage":
    case "student.proposals.manage":
    case "student.screening.read":
      return ownsResource(actor, resource) &&
        hasActiveMembership(actor, "student", resource, now)
        ? ALLOW
        : FORBIDDEN;
    case "team.backoffice.enter":
    case "team.institutions.manage":
    case "team.rules.manage":
    case "team.sources.read":
    case "team.catalog.review":
    case "team.catalog.publish":
    case "team.ai.cost.read":
      return authorizeTeamAction(actor, resource as GlobalResource, now);
    default:
      // Unknown action at runtime (e.g. a cast): deny.
      return FORBIDDEN;
  }
}
