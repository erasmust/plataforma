import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { hideQueryDetails, toSafeQueryError } from "./query-errors.ts";

const PRIVATE = "nota privada ficticia";

function driverError() {
  return Object.assign(new Error(`invalid value "${PRIVATE}"`), {
    code: "23505",
    constraint: "destination_interest_user_destination_unique",
    schema: "mobility",
    table: "destination_interest",
    detail: `Key (notes)=(${PRIVATE}) already exists.`,
    where: `parameter $1 = '${PRIVATE}'`,
  });
}

/** Everything a logger could print: own fields, nested causes and the stack. */
function printed(error: unknown): string {
  const parts: string[] = [];
  for (let e = error; e instanceof Error; e = e.cause)
    parts.push(
      String(e.stack),
      JSON.stringify(
        Object.fromEntries(
          Object.getOwnPropertyNames(e)
            .filter((key) => key !== "cause")
            .map((key) => [
              key,
              (e as unknown as Record<string, unknown>)[key],
            ]),
        ),
      ),
    );
  return parts.join("\n");
}

describe("query errors", () => {
  const pool = new pg.Pool();
  pool.query = (() => Promise.reject(driverError())) as typeof pool.query;
  const db = drizzle(pool);
  hideQueryDetails();
  hideQueryDetails(); // Idempotent: every pool calls it.
  afterAll(() => pool.end());

  it.each([
    ["execute", () => db.execute(sql`select ${PRIVATE} as private_column`)],
    [
      "select",
      () =>
        db
          .select({ value: sql`private_column` })
          .from(sql`private_table`)
          .where(sql`note = ${PRIVATE}`),
    ],
  ])("carry no statement, values or driver text (%s)", async (_, run) => {
    const error = await run().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toMatchObject({
      name: "DatabaseQueryError",
      message: "Database query failed (23505)",
      cause: {
        code: "23505",
        constraint: "destination_interest_user_destination_unique",
        schema: "mobility",
        table: "destination_interest",
      },
    });
    const text = printed(error);
    expect(text).not.toContain(PRIVATE);
    expect(text).not.toContain("private_");
  });

  it("keep only identifiers, even if the driver reports something else", () => {
    const error = toSafeQueryError({
      cause: { code: `23505 ${PRIVATE}`, table: PRIVATE, column: 7 },
    });
    expect(error.message).toBe("Database query failed");
    expect(printed(error)).not.toContain(PRIVATE);
    expect(Object.keys(error.cause as object)).toEqual([]);
  });

  it.each([
    "Connection terminated unexpectedly",
    "timeout exceeded when trying to connect",
  ])("keep the fixed text of a connection failure (%s)", (message) => {
    const error = toSafeQueryError({ cause: new Error(message) });
    expect(error.message).toBe(`Database query failed: ${message}`);
    expect(error.cause).toMatchObject({ name: "Error", message });
  });

  it("keep the class of an error without a code, never its text", () => {
    const cause = new TypeError(`cannot convert "${PRIVATE}"`);
    // Without a wrapper it is the driver that fails.
    for (const error of [
      toSafeQueryError({ cause }),
      toSafeQueryError(cause),
    ]) {
      expect(error.cause).toMatchObject({ name: "TypeError" });
      expect(printed(error)).not.toContain(PRIVATE);
    }
    const renamed = Object.assign(new Error(PRIVATE), { name: PRIVATE });
    expect(printed(toSafeQueryError({ cause: renamed }))).not.toContain(
      PRIVATE,
    );
  });

  it("keep network codes, which help to tell an outage from a bad query", () => {
    expect(
      toSafeQueryError({ cause: { code: "ECONNREFUSED" } }).cause,
    ).toMatchObject({ code: "ECONNREFUSED" });
  });
});
