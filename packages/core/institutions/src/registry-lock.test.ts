import type { DbTransaction } from "@ea/db";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  getDb: vi.fn(),
  recordAuditEvent: vi.fn(async () => undefined),
}));

vi.mock("@ea/db", () => ({
  getDb: hoisted.getDb,
}));

vi.mock("@ea/audit", () => ({
  recordAuditEvent: hoisted.recordAuditEvent,
}));

import {
  type CurrentStudyPlanRecord,
  lockCurrentStudyPlan,
  lockCurrentStudyPlans,
  saveEntry,
} from "./registry.ts";

const dialect = new PgDialect();

function createMockTransaction(options: {
  currentRows?: CurrentStudyPlanRecord[];
  existingDegreeId?: string;
  insertedId?: string;
}) {
  const operations: {
    kind: "execute" | "select" | "insert";
    sql?: string;
    params?: unknown[];
  }[] = [];

  const tx = {
    execute: async (query: SQL) => {
      const built = dialect.sqlToQuery(query);
      operations.push({
        kind: "execute",
        sql: built.sql,
        params: built.params,
      });
      return { rows: [] };
    },
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          innerJoin: () => ({
            leftJoin: () => ({
              where: () => ({
                orderBy: async () => {
                  operations.push({ kind: "select" });
                  return options.currentRows ?? [];
                },
              }),
            }),
          }),
        }),
        where: () => {
          if (!options.existingDegreeId) return {};
          operations.push({ kind: "select" });
          return Promise.resolve([{ degreeId: options.existingDegreeId }]);
        },
      }),
    }),
    insert: () => ({
      values: () => ({
        returning: async () => {
          operations.push({ kind: "insert" });
          return options.insertedId ? [{ id: options.insertedId }] : [];
        },
      }),
    }),
  } as unknown as DbTransaction;

  return { tx, operations };
}

describe("study plan transactional advisory lock serialization (#456/#457)", () => {
  const idLow = "11111111-2222-4333-8444-555555555555";
  const idHigh = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const degreeId = "33333333-3333-4333-8333-333333333333";
  const successorId = "44444444-4444-4444-8444-444444444444";

  it("returns null or empty without issuing queries for invalid or empty IDs", async () => {
    const { tx, operations } = createMockTransaction({});
    expect(await lockCurrentStudyPlan("not-a-uuid", tx)).toBeNull();
    expect(await lockCurrentStudyPlans([], tx)).toEqual([]);
    expect(await lockCurrentStudyPlans(["not-a-uuid"], tx)).toEqual([]);
    expect(operations).toEqual([]);
  });

  it("acquires shared advisory locks in canonical sorted UUID order before reading current heads", async () => {
    const record: CurrentStudyPlanRecord = {
      id: idLow,
      institutionId: "22222222-2222-4222-8222-222222222222",
      institutionWebsite: "https://example.test",
      institutionCode: "TEST",
      institutionName: "Universidad de Ejemplo",
      degreeName: "Grado Ejemplo",
      centreId: null,
      centreName: null,
      degreeId,
      code: "841",
      previousId: null,
      validFrom: null,
      validUntil: null,
      validAcademicYear: "2026-27",
      sourceUrl: "https://example.test/plan-841",
      sourceQuote: "Plan 841 vigente en el curso 2026/27.",
    };
    const { tx, operations } = createMockTransaction({ currentRows: [record] });

    const result = await lockCurrentStudyPlans(
      [idHigh.toUpperCase(), "bad-id", idLow.toUpperCase(), idLow],
      tx,
    );

    expect(result).toEqual([record]);
    expect(operations).toHaveLength(3);
    expect(operations[0]).toEqual({
      kind: "execute",
      sql: "select pg_advisory_xact_lock_shared(hashtextextended('institutions.study_plan:' || $1::uuid::text, 0))",
      params: [idLow],
    });
    expect(operations[1]).toEqual({
      kind: "execute",
      sql: "select pg_advisory_xact_lock_shared(hashtextextended('institutions.study_plan:' || $1::uuid::text, 0))",
      params: [idHigh],
    });
    expect(operations[2]).toEqual({ kind: "select" });
  });

  it("returns null from lockCurrentStudyPlan when the plan is missing or superseded", async () => {
    const { tx, operations } = createMockTransaction({ currentRows: [] });

    const result = await lockCurrentStudyPlan(idLow.toUpperCase(), tx);

    expect(result).toBeNull();
    expect(operations).toHaveLength(2);
    expect(operations[0]?.kind).toBe("execute");
    expect(operations[0]?.params).toEqual([idLow]);
    expect(operations[1]?.kind).toBe("select");
  });

  it("does not compile an edit without the marker of what was read", () => {
    const edits = [
      // @ts-expect-error The marker is missing.
      () => saveEntry("institution", idLow, {}, "synthetic-team-actor"),
      (id: string | null) =>
        // @ts-expect-error The call could be an edit, so it must say so.
        saveEntry("institution", id, {}, "synthetic-team-actor"),
      () => saveEntry("institution", null, {}, "synthetic-team-actor"),
      () => saveEntry("studyPlan", idLow, {}, "synthetic-team-actor"),
    ];
    expect(edits).toHaveLength(4);
  });

  it("serializes registering a studyPlan successor with an exclusive advisory lock on the same key before reading", async () => {
    const { tx, operations } = createMockTransaction({
      existingDegreeId: degreeId,
      insertedId: successorId,
    });
    hoisted.getDb.mockReturnValue({
      transaction: async <T>(callback: (txArg: DbTransaction) => Promise<T>) =>
        callback(tx),
    });

    const saved = await saveEntry(
      "studyPlan",
      idLow,
      {
        degreeId,
        code: "841",
        validAcademicYear: "2026-27",
        sourceUrl: "https://example.test/plan-841",
        sourceQuote: "Plan 841 del curso 2026/27.",
      },
      "synthetic-team-actor",
    );

    expect(saved).toEqual({ ok: true, id: successorId });
    expect(operations).toEqual([
      {
        kind: "execute",
        sql: "select pg_advisory_xact_lock(hashtextextended('institutions.study_plan:' || $1::uuid::text, 0))",
        params: [idLow],
      },
      { kind: "select" },
      { kind: "insert" },
    ]);
    expect(hoisted.recordAuditEvent).toHaveBeenCalledWith(
      {
        actorUserId: "synthetic-team-actor",
        action: "institutions.updated",
        subjectType: "study_plan",
        subjectId: successorId,
      },
      tx,
    );
  });
});
