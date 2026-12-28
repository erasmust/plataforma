import { recordAuditEvent } from "@ea/audit";
import { type Db, type DbTransaction, getDb } from "@ea/db";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  lte,
  type SQL,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import type { SaveResult } from "./registry.ts";
import type { RuleType } from "./rule-parameters.ts";
import { rule, studyPlan } from "./schema.ts";
import { entryId, ruleInput, ruleScope } from "./validation.ts";

export type RuleRecord = typeof rule.$inferSelect;

// The caller authorizes the global team action before using these APIs.
export async function listRules(): Promise<RuleRecord[]> {
  return getDb()
    .select()
    .from(rule)
    .orderBy(
      asc(rule.institutionId),
      asc(rule.centreId),
      asc(rule.degreeId),
      asc(rule.studyPlanId),
      desc(rule.validFrom),
      asc(rule.id),
    );
}

/**
 * Fetches exact rule versions by ID for immutable proposal snapshots (I2-10).
 */
export async function listRulesByIds(
  ids: readonly string[],
  executor: Db | DbTransaction = getDb(),
): Promise<RuleRecord[]> {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) return [];
  return executor
    .select()
    .from(rule)
    .where(inArray(rule.id, uniqueIds))
    .orderBy(asc(rule.id));
}

/**
 * Lists published rule versions for an institution (and optional rule types)
 * including historical successors so `evaluateRules` resolves superseding
 * accurately without reviving expired predecessors.
 */
export async function listPublishedRulesForInstitution(
  institutionId: string,
  types?: readonly RuleType[],
): Promise<RuleRecord[]> {
  if (types && types.length === 0) return [];
  const conditions: SQL[] = [
    eq(rule.institutionId, institutionId),
    eq(rule.status, "published"),
  ];
  if (types && types.length > 0) {
    conditions.push(inArray(rule.type, [...new Set(types)]));
  }
  return getDb()
    .select()
    .from(rule)
    .where(and(...conditions))
    .orderBy(desc(rule.validFrom), asc(rule.id));
}

function ruleVersionLock(id: string | SQLWrapper) {
  return sql`hashtextextended('institutions.rule:' || ${id}::uuid::text, 0)`;
}

/**
 * A published successor takes over on validFrom. Its own expiry never
 * revives the version it replaced (the same rule as evaluateRules).
 * Scope and type cannot change along a version chain.
 */
export async function listEffectiveRuleReplacements(
  ruleIds: readonly string[],
  asOf: string,
  executor: Db | DbTransaction = getDb(),
) {
  if (!ruleIds.length) return [];
  const rows = await executor
    .select({
      previousRuleId: rule.previousId,
      newRuleId: rule.id,
    })
    .from(rule)
    .where(
      and(
        inArray(rule.previousId, [...new Set(ruleIds)]),
        eq(rule.status, "published"),
        lte(rule.validFrom, asOf),
      ),
    )
    .orderBy(asc(rule.previousId));
  return rows.flatMap(({ previousRuleId, newRuleId }) =>
    previousRuleId ? [{ previousRuleId, newRuleId }] : [],
  );
}

/** Serialize only the final dependency check and registration with publication. */
export async function lockAndFindRuleReplacements(
  ruleIds: readonly string[],
  reviewDay: () => string,
  tx: DbTransaction,
) {
  if (!ruleIds.length) return [];
  await tx
    .select({
      lock: sql`pg_advisory_xact_lock_shared(${ruleVersionLock(rule.id)})`,
    })
    .from(rule)
    .where(inArray(rule.id, [...new Set(ruleIds)]))
    .orderBy(asc(rule.id));
  // Both the READ COMMITTED snapshot and the UTC day must follow the wait.
  return listEffectiveRuleReplacements(ruleIds, reviewDay(), tx);
}

export type SaveRuleHooks = {
  onRuleVersionPublished?: (
    event: {
      previousRuleId: string;
      newRuleId: string;
      validFrom: string;
      actorUserId: string;
    },
    tx: DbTransaction,
  ) => Promise<void>;
};

export async function saveRule(
  previousId: string | null,
  input: unknown,
  actorUserId: string,
  hooks?: SaveRuleHooks,
  /** Reserved by a form, so that sending it twice adds one rule. */
  newId?: string,
): Promise<SaveResult> {
  const values = ruleInput.safeParse(input);
  const scope = ruleScope.safeParse(input);
  if (
    !values.success ||
    (previousId === null && !scope.success) ||
    [previousId, newId].some(
      (value) => value != null && !entryId.safeParse(value).success,
    )
  ) {
    return { ok: false, error: "invalid" };
  }

  let inserted = false;
  try {
    return await getDb().transaction(async (tx) => {
      const [previous] =
        previousId === null
          ? []
          : await tx.select().from(rule).where(eq(rule.id, previousId));
      if (previousId !== null && !previous)
        return { ok: false, error: "missing" };
      if (
        previous &&
        (previous.type !== values.data.type ||
          previous.validFrom > values.data.validFrom ||
          (previous.status === "published" && values.data.status === "draft"))
      ) {
        return { ok: false, error: "invalid" };
      }
      const target = previous ?? scope.data;
      if (!target) return { ok: false, error: "invalid" };
      const { institutionId, centreId, studyPlanId } = target;
      let { degreeId } = target;
      if (studyPlanId && degreeId === null) {
        const [plan] = await tx
          .select({ degreeId: studyPlan.degreeId })
          .from(studyPlan)
          .where(eq(studyPlan.id, studyPlanId));
        if (!plan) return { ok: false, error: "reference" };
        degreeId = plan.degreeId;
      }

      if (
        previous?.status === "published" &&
        values.data.status === "published"
      ) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(${ruleVersionLock(previous.id)})`,
        );
      }

      const [saved] = await tx
        .insert(rule)
        .values({
          ...values.data,
          institutionId,
          centreId,
          degreeId,
          studyPlanId,
          previousId,
          ...(newId !== undefined && { id: newId }),
        })
        .returning({ id: rule.id });
      if (!saved) throw new Error("Rule insert returned no row");
      inserted = true;
      await recordAuditEvent(
        {
          actorUserId,
          action:
            previousId === null
              ? "institutions.created"
              : "institutions.versioned",
          subjectType: "rule",
          subjectId: saved.id,
        },
        tx,
      );
      if (
        previous &&
        previous.status === "published" &&
        values.data.status === "published" &&
        hooks?.onRuleVersionPublished
      ) {
        await hooks.onRuleVersionPublished(
          {
            previousRuleId: previous.id,
            newRuleId: saved.id,
            validFrom: values.data.validFrom,
            actorUserId,
          },
          tx,
        );
      }
      return { ok: true, id: saved.id };
    });
  } catch (error) {
    // Constraints from auditing or memory are not rule form validation errors.
    if (inserted) throw error;
    if (
      error instanceof Error &&
      error.cause &&
      typeof error.cause === "object" &&
      "code" in error.cause
    ) {
      if (error.cause.code === "23503")
        return { ok: false, error: "reference" };
      if (error.cause.code === "23505") return { ok: false, error: "conflict" };
    }
    throw error;
  }
}
