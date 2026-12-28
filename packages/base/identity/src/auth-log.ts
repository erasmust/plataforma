import type { BetterAuthOptions } from "better-auth";

type Log = NonNullable<NonNullable<BetterAuthOptions["logger"]>["log"]>;

/** Ours: the answer hides the cause, so only the log can tell it. */
export const STORAGE_FAILURE = "Authentication storage operation failed";
/** Name that `@ea/db` gives to its errors. */
const DATABASE_ERROR = "DatabaseQueryError";

/**
 * Start of the messages of Better Auth that we want to tell apart. What comes
 * after it can quote the request, so only this text is written.
 */
const CATEGORIES = [
  "Invalid origin",
  "Invalid callbackURL",
  "Invalid redirectURL",
  "Invalid errorCallbackURL",
  "Invalid newUserCallbackURL",
  "Blocked cross-site navigation login attempt (CSRF protection)",
  "Rate limiting could not determine a client IP",
  "Error pruning rate limit rows",
  "Reset Password: User not found",
  "Reset Password: a verification hook vetoed the reset token",
  "User not found",
  "Password not found",
  "Invalid password",
  "Password is too short",
  "Password is too long",
  "Verification email isn't enabled",
  "Failed to create user",
  "Failed to create session",
  "Failed to read session from database",
  "Failed to delete session from database",
  "Failed to send the sign-up verification email",
  "Failed to run background task",
  "Failed to run an after-commit hook",
  "INTERNAL_SERVER_ERROR",
  STORAGE_FAILURE,
  DATABASE_ERROR,
  "[better-auth] Base URL is not set",
  "[better-auth] Misconfiguration detected",
  "[better-auth] Warning: your BETTER_AUTH_SECRET",
  "[better-auth] Warning: the current secret",
] as const;

const IDENTIFIER = /^\w{1,63}$/;

/** What an error is, never its message: it can quote what was received. */
function describeError(error: Error): string {
  const { status, statusCode, code, cause } = error as Error & {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
  };
  const inner = (cause as { code?: unknown } | undefined)?.code;
  const details = [status, statusCode, code, inner].filter(
    (value) =>
      typeof value === "number" ||
      (typeof value === "string" && IDENTIFIER.test(value)),
  );
  const name =
    error.name === DATABASE_ERROR ? DATABASE_ERROR : error.constructor.name;
  return [name, ...details].join(" ");
}

/** Logs the kind of problem without the values of the request (S-07). */
export const logAuthEvent: Log = (level, message, ...args) => {
  const text = String(message);
  const category =
    CATEGORIES.find((known) => text.startsWith(known)) ?? "Other message";
  const errors = [message, ...args].filter((value) => value instanceof Error);
  console[level](
    [`[Better Auth] ${category}`, ...errors.map(describeError)].join(": "),
  );
};
