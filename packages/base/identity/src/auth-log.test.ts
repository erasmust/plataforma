import { createLogger } from "better-auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logAuthEvent } from "./auth-log.ts";

const RECEIVED = "synthetic-received-value";
const logger = createLogger({ log: logAuthEvent });

describe("the log of Better Auth", () => {
  const lines: string[] = [];

  beforeEach(() => {
    lines.length = 0;
    for (const level of ["debug", "info", "log", "warn", "error"] as const)
      vi.spyOn(console, level).mockImplementation((...args) => {
        lines.push([level, ...args.map(String)].join(" "));
      });
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["Invalid origin", `Invalid origin: https://${RECEIVED}.test`],
    ["Invalid callbackURL", `Invalid callbackURL: https://x.test/${RECEIVED}`],
    ["Invalid redirectURL", `Invalid redirectURL: ${RECEIVED}`],
    ["Other message", `Something new about ${RECEIVED}`],
    ["Other message", RECEIVED],
  ])("keeps the category %s without the value", (category, message) => {
    logger.error(message, { value: RECEIVED }, RECEIVED);
    expect(lines).toEqual([`error [Better Auth] ${category}`]);
  });

  it("keeps the level, and stays silent below warnings", () => {
    logger.warn("Invalid password");
    logger.info(`Sign-up attempt for existing email: ${RECEIVED}@x.test`);
    logger.debug(RECEIVED);
    expect(lines).toEqual(["warn [Better Auth] Invalid password"]);
  });

  it("says which error it was without its message", () => {
    const cause = Object.assign(new Error(RECEIVED), { code: "57014" });
    const query = new Error(RECEIVED, { cause });
    const api = Object.assign(new TypeError(RECEIVED), {
      status: "INTERNAL_SERVER_ERROR",
      statusCode: 500,
      code: `${RECEIVED} with spaces`,
      body: { message: RECEIVED },
    });
    logger.error("Failed to run background task:", query);
    logger.error("INTERNAL_SERVER_ERROR", api);
    // `@ea/db` names its errors: Better Auth passes that name as the message.
    query.name = "DatabaseQueryError";
    logger.error(query.name, query);
    expect(lines).toEqual([
      "error [Better Auth] Failed to run background task: Error 57014",
      "error [Better Auth] INTERNAL_SERVER_ERROR: TypeError INTERNAL_SERVER_ERROR 500",
      "error [Better Auth] DatabaseQueryError: DatabaseQueryError 57014",
    ]);
  });
});
