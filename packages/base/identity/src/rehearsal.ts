/** D37. These synthetic identities cannot be created by getActor or used as accounts. */
export type RehearsalActor = {
  kind: "rehearsal";
  userId: string;
  role: "student" | "dispatcher" | "coordinator" | "team" | "admin";
  institutionId: string;
  centreId: string;
  membershipId: string;
  validFrom: number;
  validUntil: number;
  revoked: boolean;
  secondFactorVerified: boolean;
};

export type CaseResource = {
  kind: "rehearsalCase";
  institutionId: string;
  centreId: string;
  ownerId: string;
  validFrom: number;
  validUntil: number;
  assignment: {
    coordinatorId: string;
    membershipId: string;
    validFrom: number;
    validUntil: number;
  } | null;
};

function active(window: { validFrom: number; validUntil: number }, at: number) {
  return (
    Number.isFinite(window.validFrom) &&
    Number.isFinite(window.validUntil) &&
    window.validFrom <= at &&
    at < window.validUntil
  );
}

function permitsOwner(
  actor: RehearsalActor,
  action: string,
  resource: CaseResource,
  at: number,
): boolean {
  const segment = resource.assignment;
  if (actor.userId !== resource.ownerId) return false;
  // The owner can still revoke consent after an assignment ends.
  if (action === "rehearsal.read" || action === "rehearsal.card.withdraw")
    return true;
  return (
    (action === "rehearsal.history" ||
      action === "rehearsal.send" ||
      action === "rehearsal.history.unshared" ||
      action === "rehearsal.card.preview" ||
      action === "rehearsal.card.grant") &&
    !!segment &&
    segment.coordinatorId !== actor.userId &&
    active(segment, at)
  );
}

export function permitsCase(
  actor: RehearsalActor,
  action: string,
  resource: CaseResource,
  at: number,
): boolean {
  if (
    !actor.userId ||
    !actor.membershipId ||
    actor.revoked !== false ||
    !actor.institutionId ||
    actor.institutionId !== resource.institutionId ||
    !actor.centreId ||
    actor.centreId !== resource.centreId ||
    !active(actor, at) ||
    !active(resource, at)
  )
    return false;
  if (action === "rehearsal.assign") {
    return actor.role === "dispatcher" && actor.secondFactorVerified === true;
  }
  const segment = resource.assignment;
  const conversation =
    action === "rehearsal.history" || action === "rehearsal.send";
  if (actor.role === "student")
    return permitsOwner(actor, action, resource, at);
  if (
    !segment ||
    actor.role !== "coordinator" ||
    actor.userId !== segment.coordinatorId ||
    actor.userId === resource.ownerId ||
    actor.membershipId !== segment.membershipId
  )
    return false;
  if (action === "rehearsal.assigned") return active(segment, at);
  if (action === "rehearsal.receive") {
    return (
      Number.isFinite(segment.validFrom) &&
      Number.isFinite(segment.validUntil) &&
      at <= segment.validFrom &&
      segment.validFrom < segment.validUntil &&
      segment.validUntil <= Math.min(actor.validUntil, resource.validUntil)
    );
  }
  return (
    (action === "rehearsal.read" ||
      action === "rehearsal.inbox" ||
      action === "rehearsal.card.read" ||
      conversation) &&
    actor.secondFactorVerified === true &&
    active(segment, at)
  );
}
