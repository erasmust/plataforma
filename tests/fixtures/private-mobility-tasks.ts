import { type Actor, authorize, type UserResource } from "@ea/identity";

const resource: UserResource = {
  kind: "user",
  ownerUserId: "owner-462",
  institutionId: "origin-462",
};

const steps = {
  choice: ["compare-options", "application"],
  arrival: ["prepare-documents", "registration"],
  incident: ["collect-evidence", "resolution"],
  return: ["review-documents", "closure"],
} as const;

type Stage = keyof typeof steps;
type Change =
  { kind: "complete" } | { kind: "reopen" | "schedule"; remindAt: number };

type TaskVersion = Readonly<{
  stayId: symbol;
  stage: Stage;
  revision: number;
}>;

type Operation = TaskVersion & { readonly change: Readonly<Change> };

type Task = {
  completedAt: number | null;
  remindAt: number | null;
  revision: number;
};

type Instruction = {
  sourceUrl: string;
  quote: string;
  officialDeadline: string | null;
};

export function privateMobilityTasks(
  verifiedInstructions: Partial<Record<Stage, Instruction>> = {},
) {
  const instructions = structuredClone(verifiedInstructions);
  // Identidad local de esta estancia, incluso si dos estancias comparten ámbito.
  const stayId = Symbol("stay");
  const tasks = new Map<Stage, Task>();
  const readings = new WeakMap<TaskVersion, TaskVersion>();
  const issued = new WeakSet<Operation>();

  function access(actor: Actor, stage: Stage, now: Date) {
    if (!authorize(actor, "student.context.manage", resource, now).allowed) {
      throw new Error("forbidden");
    }
    return (
      tasks.get(stage) ?? { completedAt: null, remindAt: null, revision: 0 }
    );
  }

  return {
    // El reintento usa la operación original. Solo se vuelven a tomar el actor y la hora.
    prepare(snapshot: TaskVersion, change: Change) {
      const original = readings.get(snapshot);
      if (!original) return null;
      const operation = Object.freeze({
        ...original,
        change: Object.freeze({ ...change }),
      });
      issued.add(operation);
      return operation;
    },
    read(actor: Actor, stage: Stage, now: Date) {
      const task = access(actor, stage, now);
      const [action, procedure] = steps[stage];
      const evidence = instructions[stage] ?? null;
      const snapshot = {
        stage,
        stayId,
        action,
        evidence: structuredClone(evidence),
        responsible: resource.ownerUserId,
        ...task,
        reminderDue: task.remindAt !== null && task.remindAt <= now.getTime(),
        pending: {
          procedure,
          confirmedByCentre: null,
          officialDeadline: evidence?.officialDeadline ?? null,
        },
      };
      readings.set(snapshot, { stayId, stage, revision: task.revision });
      return snapshot;
    },

    update(actor: Actor, stage: Stage, now: Date, operation: Operation | null) {
      const task = access(actor, stage, now);
      if (
        !operation ||
        !issued.has(operation) ||
        operation.stayId !== stayId ||
        operation.stage !== stage ||
        operation.revision !== task.revision
      )
        return "stale";
      const { change, revision } = operation;
      if ((task.completedAt !== null) !== (change.kind === "reopen")) {
        return "invalid";
      }
      if (change.kind === "complete") {
        tasks.set(stage, {
          completedAt: now.getTime(),
          remindAt: null,
          revision: revision + 1,
        });
      } else {
        if (
          !Number.isSafeInteger(change.remindAt) ||
          change.remindAt <= now.getTime()
        ) {
          return "invalid";
        }
        tasks.set(stage, {
          completedAt: null,
          remindAt: change.remindAt,
          revision: revision + 1,
        });
      }
      return "updated";
    },
  };
}
