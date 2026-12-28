import { NodePgSession } from "drizzle-orm/node-postgres";

/** What PostgreSQL and the driver report as identifiers, never as content. */
const SAFE_FIELDS = {
  code: /^[A-Z0-9_]{1,40}$/,
  schema: /^\w{1,63}$/,
  table: /^\w{1,63}$/,
  column: /^\w{1,63}$/,
  constraint: /^\w{1,63}$/,
} as const;

/**
 * Drizzle errors print the statement with its values, and the driver's own
 * message and detail quote them too. Personal data must never reach the logs
 * (S-07), so only identifiers survive: the code that callers map
 * (`error.cause.code`) and the table or constraint that failed.
 */
export function toSafeQueryError(error: unknown): Error {
  const source = (error as { cause?: unknown } | null)?.cause;
  const cause = new Error("PostgreSQL or driver error");
  if (source && typeof source === "object") {
    for (const [field, format] of Object.entries(SAFE_FIELDS)) {
      const value = (source as Record<string, unknown>)[field];
      if (typeof value === "string" && format.test(value))
        Object.assign(cause, { [field]: value });
    }
  }
  const { code } = cause as { code?: string };
  const safe = new Error(`Database query failed${code ? ` (${code})` : ""}`, {
    cause,
  });
  safe.name = "DatabaseQueryError";
  return safe;
}

type Run = (...values: unknown[]) => Promise<unknown>;

const APPLIED = Symbol.for("ea.db.hideQueryDetails");

/**
 * Makes every Drizzle query of this process fail with a safe error. Drizzle
 * has no hook for this and opens a new session per transaction, so the only
 * single point is the session prototype that all of them share. Idempotent.
 */
export function hideQueryDetails(): void {
  const prototype = NodePgSession.prototype as unknown as {
    [APPLIED]?: true;
    prepareQuery: (...args: unknown[]) => Record<"execute" | "all", Run>;
  };
  if (prototype[APPLIED]) return;
  prototype[APPLIED] = true;
  const prepareQuery = prototype.prepareQuery;
  prototype.prepareQuery = function (this: unknown, ...args) {
    const prepared = prepareQuery.apply(this, args);
    for (const method of ["execute", "all"] as const) {
      const run = prepared[method].bind(prepared);
      prepared[method] = async (...values) => {
        try {
          return await run(...values);
        } catch (error) {
          throw toSafeQueryError(error);
        }
      };
    }
    return prepared;
  };
}
