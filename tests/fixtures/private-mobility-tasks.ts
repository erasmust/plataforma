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
  const tasks = new Map<Stage, Task>();

  function access(actor: Actor, stage: Stage, now: Date) {
    if (!authorize(actor, "student.context.manage", resource, now).allowed) {
      throw new Error("forbidden");
    }
    return (
      tasks.get(stage) ?? { completedAt: null, remindAt: null, revision: 0 }
    );
  }

  return {
    read(actor: Actor, stage: Stage, now: Date) {
      const task = access(actor, stage, now);
      const [action, procedure] = steps[stage];
      const evidence = instructions[stage] ?? null;
      return {
        stage,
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
    },

    update(
      actor: Actor,
      stage: Stage,
      now: Date,
      revision: number,
      change: Change,
    ) {
      const task = access(actor, stage, now);
      if (revision !== task.revision) return "stale";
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
