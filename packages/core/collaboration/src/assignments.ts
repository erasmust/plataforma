import {
  authorize,
  type CaseResource,
  type RehearsalActor,
} from "@ea/identity";

export type MobilityCase = Omit<CaseResource, "kind" | "assignment"> & {
  code: string;
  destinationId: string;
  academicYear: string;
  period: string;
};

type InboxQuery = {
  destinationId?: string;
  academicYear?: string;
  offset?: number;
  limit?: number;
};

type AccessAction =
  | "rehearsal.read"
  | "rehearsal.inbox"
  | "rehearsal.history"
  | "rehearsal.send"
  | "rehearsal.card.preview"
  | "rehearsal.card.grant"
  | "rehearsal.card.withdraw"
  | "rehearsal.card.read";

type Segment = NonNullable<CaseResource["assignment"]> & { revision: number };
type Allocation = {
  coordinatorId: string;
  validFrom: number;
  validUntil: number;
};
type Change = {
  code: string;
  expectedRevision: number;
  replacement: Allocation | null;
};
type RecordState = {
  mobility: MobilityCase;
  revision: number;
  segments: Segment[];
  lastChange?: { by: string; command: Change };
};
type Directory = (userId: string) => RehearsalActor | undefined;

function sameChange(last: Change, next: Change) {
  return (
    last.expectedRevision === next.expectedRevision &&
    last.replacement?.coordinatorId === next.replacement?.coordinatorId &&
    last.replacement?.validFrom === next.replacement?.validFrom &&
    last.replacement?.validUntil === next.replacement?.validUntil
  );
}

/** One isolated test store. The directory and clock belong to the fixture, never to a command. */
export class Assignments {
  readonly #cases = new Map<string, RecordState>();
  readonly #resolve: Directory;
  readonly #clock: () => number;

  constructor(
    cases: readonly MobilityCase[],
    resolve: Directory,
    clock: () => number,
  ) {
    this.#resolve = resolve;
    this.#clock = clock;
    for (const mobility of cases) {
      if (!mobility.code || !mobility.ownerId || this.#cases.has(mobility.code))
        throw new Error("Invalid rehearsal case");
      this.#cases.set(mobility.code, {
        mobility: structuredClone(mobility),
        revision: 0,
        segments: [],
      });
    }
  }

  #actor(id: string) {
    const actor = this.#resolve(id);
    return actor?.kind === "rehearsal" && actor.userId === id
      ? actor
      : undefined;
  }

  #dispatcher(id: string, code: string, at: number) {
    const row = this.#cases.get(code);
    const actor = this.#actor(id);
    if (
      !row ||
      !actor ||
      !authorize(
        actor,
        "rehearsal.assign",
        { ...row.mobility, kind: "rehearsalCase", assignment: null },
        new Date(at),
      ).allowed
    )
      return;
    return row;
  }

  allocation(id: string, code: string) {
    const at = this.#clock();
    const row = this.#dispatcher(id, code, at);
    if (!row) return null;
    const { centreId, institutionId, validFrom, validUntil } = row.mobility;
    return {
      code,
      centreId,
      institutionId,
      validFrom,
      validUntil,
      revision: row.revision,
      assignments: row.segments
        .filter((segment) => segment.validUntil > at)
        .map(({ coordinatorId, validFrom, validUntil }) => ({
          coordinatorId,
          validFrom,
          validUntil,
        })),
    };
  }

  /** Compare and replace synchronously. A scheduled handover preserves the incumbent until the boundary. */
  change(id: string, command: Change) {
    const at = this.#clock();
    const row = this.#dispatcher(id, command.code, at);
    if (!row) return "denied";
    if (
      row.lastChange?.by === id &&
      sameChange(row.lastChange.command, command)
    )
      return "unchanged";
    if (command.expectedRevision !== row.revision) return "conflict";
    const { replacement } = command;
    const revision = row.revision + 1;
    const segment =
      replacement && this.#eligible(row.mobility, replacement, revision, at);
    if (replacement !== null && !segment) return "denied";
    const lastChange = { by: id, command: structuredClone(command) };
    const end = segment?.validFrom ?? at;
    row.segments = row.segments
      .filter((s) => s.validFrom < end)
      .map((s) => ({ ...s, validUntil: Math.min(s.validUntil, end) }));
    if (segment) row.segments.push(segment);
    row.revision = revision;
    row.lastChange = lastChange;
    return "changed";
  }

  #eligible(
    mobility: MobilityCase,
    replacement: Allocation,
    revision: number,
    at: number,
  ) {
    const { coordinatorId, validFrom, validUntil } = replacement;
    const actor = this.#actor(coordinatorId);
    if (!actor) return;
    const segment = {
      coordinatorId,
      validFrom,
      validUntil,
      revision,
      membershipId: actor.membershipId,
    };
    const resource = {
      ...mobility,
      kind: "rehearsalCase" as const,
      assignment: segment,
    };
    return authorize(actor, "rehearsal.receive", resource, new Date(at)).allowed
      ? segment
      : undefined;
  }

  #read(id: string, code: string, at: number, action: AccessAction) {
    const actor = this.#actor(id);
    const row = this.#cases.get(code);
    if (!row || !actor) return;
    const active = row.segments.find(
      (s) => s.validFrom <= at && at < s.validUntil,
    );
    const member = active && this.#actor(active.coordinatorId);
    const candidate = {
      ...row.mobility,
      kind: "rehearsalCase" as const,
      assignment: active ?? null,
    };
    const assignment =
      active &&
      member &&
      authorize(member, "rehearsal.assigned", candidate, new Date(at)).allowed
        ? active
        : null;
    const resource = { ...candidate, assignment };
    if (!authorize(actor, action, resource, new Date(at)).allowed) return;
    return structuredClone({ actor, mobility: row.mobility, assignment, at });
  }

  protected access(
    id: string,
    code: string,
    action: AccessAction = "rehearsal.read",
  ) {
    return this.#read(id, code, this.#clock(), action);
  }

  #summary(id: string, code: string, at: number) {
    const access = this.#read(id, code, at, "rehearsal.inbox");
    if (!access) return null;
    const { destinationId, academicYear, period } = access.mobility;
    return { code, destinationId, academicYear, period };
  }

  detail(id: string, code: string) {
    return this.#summary(id, code, this.#clock());
  }

  inbox(id: string, query: InboxQuery = {}) {
    const { destinationId, academicYear, offset = 0, limit = 10 } = query;
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1
    )
      return null;
    const at = this.#clock();
    const visible = [];
    for (const code of this.#cases.keys()) {
      const row = this.#summary(id, code, at);
      if (
        !row ||
        (destinationId !== undefined && row.destinationId !== destinationId) ||
        (academicYear !== undefined && row.academicYear !== academicYear)
      )
        continue;
      visible.push(row);
    }
    return {
      total: visible.length,
      items: visible.slice(offset, offset + limit),
    };
  }

  current(id: string, code: string) {
    const access = this.access(id, code);
    if (!access) return null;
    const { assignment } = access;
    return {
      code,
      coordinatorId: assignment?.coordinatorId ?? null,
      revision: assignment?.revision ?? null,
    };
  }
}
