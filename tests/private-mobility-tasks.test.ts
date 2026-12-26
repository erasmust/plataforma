import type { ActiveMembership, Actor } from "@ea/identity";
import { describe, expect, it } from "vitest";
import { privateMobilityTasks } from "./fixtures/private-mobility-tasks.ts";

const start = new Date("2031-02-01T00:00:00Z");
const due = new Date("2031-02-02T00:00:00Z");
const end = new Date("2031-02-03T00:00:00Z");
const complete = { kind: "complete" } as const;
const schedule = { kind: "schedule", remindAt: due.getTime() } as const;

function user(
  overrides: Partial<ActiveMembership>,
  userId = "owner-462",
): Actor {
  return {
    kind: "user",
    userId,
    mfaEnabled: true,
    memberships: [
      {
        role: "student",
        scopeType: "institution",
        scopeId: "origin-462",
        validFrom: start,
        validUntil: end,
        revokedAt: null,
        ...overrides,
      },
    ],
  };
}
const owner = user({});

describe("M5-05 · seguimiento privado ficticio", () => {
  it("aísla la evidencia por etapa y conserva el plazo oficial al reabrir", () => {
    const instruction = {
      sourceUrl: "https://example.test/arrival",
      quote: "Registro antes del 2 de febrero de 2031.",
      officialDeadline: "2031-02-02",
    };
    const { prepare, read, update } = privateMobilityTasks({
      arrival: instruction,
    });
    const forged = {
      ...schedule,
      officialDeadline: "2031-04-04",
      confirmedByCentre: true,
    };
    expect(
      update(
        owner,
        "arrival",
        start,
        prepare(read(owner, "arrival", start), forged),
      ),
    ).toBe("updated");
    expect(
      update(
        owner,
        "arrival",
        due,
        prepare(read(owner, "arrival", due), complete),
      ),
    ).toBe("updated");
    const completed = read(owner, "arrival", due);
    expect(completed.evidence).toEqual(instruction);
    expect(completed.pending.officialDeadline).toBe("2031-02-02");
    expect(completed.pending.confirmedByCentre).toBeNull();
    instruction.quote = "Cambio posterior";
    if (completed.evidence) completed.evidence.quote = "Alteración externa";
    expect(
      update(
        owner,
        "arrival",
        due,
        prepare(read(owner, "arrival", due), {
          kind: "reopen",
          remindAt: due.getTime() + 1000,
        }),
      ),
    ).toBe("updated");
    const reopened = read(owner, "arrival", due);
    expect(reopened.evidence?.quote).toBe(
      "Registro antes del 2 de febrero de 2031.",
    );
    expect(reopened.pending.officialDeadline).toBe("2031-02-02");
    expect(read(owner, "return", due).evidence).toBeNull();
  });

  it.each(["choice", "arrival", "incident", "return"] as const)(
    "permite programar, completar y reabrir en %s sin confirmar el trámite",
    (stage) => {
      const { prepare, read, update } = privateMobilityTasks();
      const initial = read(owner, stage, start);
      expect(initial.pending).toEqual({
        procedure: expect.any(String),
        confirmedByCentre: null,
        officialDeadline: null,
      });
      expect(
        update(
          owner,
          stage,
          start,
          prepare(read(owner, stage, start), schedule),
        ),
      ).toBe("updated");
      expect(read(owner, stage, new Date(due.getTime() - 1)).reminderDue).toBe(
        false,
      );
      expect(read(owner, stage, due).reminderDue).toBe(true);
      const finish = prepare(read(owner, stage, due), complete);
      expect(update(owner, stage, due, finish)).toBe("updated");
      expect(read(owner, stage, due)).toEqual({
        ...initial,
        completedAt: due.getTime(),
        revision: 2,
      });
      const reopen = {
        kind: "reopen",
        remindAt: due.getTime() + 1000,
      } as const;
      expect(
        update(owner, stage, due, prepare(read(owner, stage, due), reopen)),
      ).toBe("updated");
      expect(update(owner, stage, due, finish)).toBe("stale");
      expect(read(owner, stage, due)).toEqual({
        ...initial,
        remindAt: reopen.remindAt,
        revision: 3,
      });
    },
  );

  it("al cambiar de etapa conserva el recordatorio anterior y aísla los reintentos", () => {
    const { prepare, read, update } = privateMobilityTasks();
    const reminder = prepare(read(owner, "arrival", start), schedule);
    expect(update(owner, "arrival", start, reminder)).toBe("updated");
    expect(
      update(
        owner,
        "incident",
        start,
        prepare(read(owner, "incident", start), complete),
      ),
    ).toBe("updated");
    expect(update(owner, "arrival", start, reminder)).toBe("stale");
    expect(read(owner, "arrival", due)).toMatchObject({
      action: "prepare-documents",
      responsible: "owner-462",
      reminderDue: true,
      completedAt: null,
      revision: 1,
      pending: { procedure: "registration" },
    });
    expect(read(owner, "incident", due)).toMatchObject({
      reminderDue: false,
      completedAt: start.getTime(),
      pending: { procedure: "resolution" },
    });
  });

  it("rechaza recordatorios pasados y reaperturas de una tarea abierta", () => {
    const { prepare, read, update } = privateMobilityTasks();
    expect(
      update(
        owner,
        "return",
        due,
        prepare(read(owner, "return", due), schedule),
      ),
    ).toBe("invalid");
    expect(
      update(
        owner,
        "return",
        start,
        prepare(read(owner, "return", start), {
          ...schedule,
          kind: "reopen",
        }),
      ),
    ).toBe("invalid");
    expect(read(owner, "return", due).revision).toBe(0);
  });

  const denied: Record<string, Actor> = {
    visitante: { kind: "visitor" },
    compañero: user({}, "peer-462"),
    "otro centro": user({ scopeId: "other-462" }),
    "equipo global": user(
      { role: "team", scopeType: "global", scopeId: null },
      "team-462",
    ),
    "equipo del centro": user({ role: "team" }),
    revocado: user({ revokedAt: start }),
  };
  it.each(Object.entries(denied))(
    "deniega consulta y modificación a %s",
    (_, actor) => {
      const { prepare, read, update } = privateMobilityTasks();
      update(
        owner,
        "arrival",
        start,
        prepare(read(owner, "arrival", start), schedule),
      );
      expect(() => read(actor, "arrival", due)).toThrow("forbidden");
      const finish = prepare(read(owner, "arrival", due), complete);
      expect(() => update(actor, "arrival", due, finish)).toThrow("forbidden");
      expect(read(owner, "arrival", due).reminderDue).toBe(true);
    },
  );

  it("revalida el permiso al vencer, incluso al reintentar o reabrir", () => {
    const { prepare, read, update } = privateMobilityTasks();
    const before = new Date(end.getTime() - 1);
    const finish = prepare(read(owner, "return", before), complete);
    expect(update(owner, "return", before, finish)).toBe("updated");
    expect(() => read(owner, "return", end)).toThrow("forbidden");
    expect(() => update(owner, "return", end, finish)).toThrow("forbidden");
    expect(() =>
      update(
        owner,
        "return",
        end,
        prepare(read(owner, "return", before), {
          kind: "reopen",
          remindAt: end.getTime() + 1000,
        }),
      ),
    ).toThrow("forbidden");
    expect(read(user({ validUntil: null }), "return", end).completedAt).toBe(
      before.getTime(),
    );
  });
});

describe("M5-05 · reintentos de una operación ya preparada", () => {
  it.each([
    ["arrival", "return"],
    ["return", "arrival"],
  ] as const)(
    "reintentar en %s no cambia %s con el mismo contador inicial",
    (stage, other) => {
      const a = privateMobilityTasks();
      const b = privateMobilityTasks();
      const source = a.read(owner, stage, start);
      const otherStage = a.read(owner, other, start);
      const otherStay = b.read(owner, stage, start);
      expect(source.revision).toBe(otherStage.revision);
      expect(source.revision).toBe(otherStay.revision);
      const operation = a.prepare(source, complete);
      expect(a.update(owner, other, start, operation)).toBe("stale");
      expect(b.update(owner, stage, start, operation)).toBe("stale");
      expect(a.update(owner, stage, start, operation)).toBe("updated");
      expect(a.update(owner, stage, due, operation)).toBe("stale");
      expect(a.update(owner, other, due, operation)).toBe("stale");
      expect(b.update(owner, stage, due, operation)).toBe("stale");
      expect(a.read(owner, other, due)).toStrictEqual(otherStage);
      expect(b.read(owner, stage, due)).toStrictEqual(otherStay);
      expect(a.read(owner, stage, due)).toMatchObject({
        completedAt: start.getTime(),
        revision: 1,
        pending: { confirmedByCentre: null, officialDeadline: null },
      });
      expect(a.update(owner, other, due, a.prepare(otherStage, complete))).toBe(
        "updated",
      );
      expect(b.update(owner, stage, due, b.prepare(otherStay, complete))).toBe(
        "updated",
      );
    },
  );

  it("conserva el cambio inicial y rechaza una copia alterada o una lectura antigua", () => {
    const a = privateMobilityTasks();
    const b = privateMobilityTasks();
    const before = a.read(owner, "arrival", start);
    const change = { ...schedule };
    const operation = a.prepare(before, change);
    if (!operation) throw new Error("Falta la operación de llegada");
    change.remindAt = end.getTime();
    expect(
      a.update(owner, "arrival", start, { ...operation, change: complete }),
    ).toBe("stale");
    expect(
      a.update(owner, "arrival", start, a.prepare({ ...before }, complete)),
    ).toBe("stale");
    expect(b.prepare(before, complete)).toBeNull();
    expect(a.read(owner, "arrival", start)).toStrictEqual(before);
    expect(a.update(owner, "arrival", start, operation)).toBe("updated");
    expect(a.update(owner, "arrival", due, a.prepare(before, complete))).toBe(
      "stale",
    );
    expect(a.read(owner, "arrival", due)).toMatchObject({
      revision: 1,
      remindAt: due.getTime(),
      reminderDue: true,
      completedAt: null,
      pending: {
        procedure: "registration",
        confirmedByCentre: null,
        officialDeadline: null,
      },
    });
  });
});
