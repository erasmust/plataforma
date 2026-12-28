import { AsyncLocalStorage } from "node:async_hooks";
import { recordAuditEvent } from "@ea/audit";
import { createDb, type DbTransaction, getDb } from "@ea/db";
import { createEmailSender } from "@ea/notifications";
import { betterAuth, type DBTransactionAdapter } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
  isAPIError,
} from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { twoFactor } from "better-auth/plugins";
import { and, eq, relations } from "drizzle-orm";
import {
  finalizeAccountDeletion,
  lockAccountForWrite,
  runAccountDeletionCleanups,
} from "./account-deletion.ts";
import { logAuthEvent, STORAGE_FAILURE } from "./auth-log.ts";
import { readIdentityEnv } from "./env.ts";
import { ensureInitialStudentMembership } from "./memberships.ts";
import {
  deletePendingVerificationsForUser,
  verificationOwner,
} from "./retention.ts";
import * as schema from "./schema.ts";

const MIN_PASSWORD_LENGTH = 10;
const RESET_PASSWORD_TOKEN_EXPIRES_IN = 3600;
const SESSION_ISSUANCE_PREFIX = "session-v1-";
const PASSWORD_SIGN_IN_PATH = "/sign-in/email";
const DISABLE_TWO_FACTOR_PATH = "/two-factor/disable";
const ENABLE_TWO_FACTOR_PATH = "/two-factor/enable";
const VERIFY_TOTP_PATH = "/two-factor/verify-totp";
const CHANGE_PASSWORD_PATH = "/change-password";

const authTables = {
  user: schema.user,
  session: schema.session,
  account: schema.account,
  verification: schema.verification,
  twoFactor: schema.twoFactor,
  rateLimit: schema.rateLimit,
};

const userRelations = relations(schema.user, ({ many }) => ({
  sessions: many(schema.session),
  accounts: many(schema.account),
  twoFactors: many(schema.twoFactor),
}));

const sessionRelations = relations(schema.session, ({ one }) => ({
  user: one(schema.user, {
    fields: [schema.session.userId],
    references: [schema.user.id],
  }),
}));

const accountRelations = relations(schema.account, ({ one }) => ({
  user: one(schema.user, {
    fields: [schema.account.userId],
    references: [schema.user.id],
  }),
}));

const twoFactorRelations = relations(schema.twoFactor, ({ one }) => ({
  user: one(schema.user, {
    fields: [schema.twoFactor.userId],
    references: [schema.user.id],
  }),
}));

const authRelationalSchema = {
  ...authTables,
  userRelations,
  sessionRelations,
  accountRelations,
  twoFactorRelations,
};

// Azure Container Apps terminates TLS at an Envoy ingress proxy that sets
// x-envoy-external-address to the single external client IP (overwriting any
// client-supplied value). Falling back to x-forwarded-for only trusts a
// single-value header: Better Auth ignores multi-IP chains without trustedProxies.
export const CLIENT_IP_HEADERS = [
  "x-envoy-external-address",
  "x-forwarded-for",
] as const;

/**
 * Only authenticator-app TOTP and backup codes are supported for 2FA (S-04).
 * Rejects every email/SMS OTP 2FA request regardless of upstream defaults.
 */
export function isDisabledTwoFactorOtpRequest(
  path: string,
  body: unknown,
): boolean {
  if (path === "/two-factor/send-otp" || path === "/two-factor/verify-otp") {
    return true;
  }
  return (
    path === "/two-factor/enable" &&
    typeof body === "object" &&
    body !== null &&
    (body as { method?: unknown }).method === "otp"
  );
}

/**
 * Self-service account deletion always requires the current password, even on
 * a fresh session, so a stolen session cookie alone cannot delete a user (S-07).
 */
export function isPasswordlessDeleteUserRequest(
  path: string,
  body: unknown,
): boolean {
  if (path !== "/delete-user") return false;
  const password =
    typeof body === "object" && body !== null
      ? (body as { password?: unknown }).password
      : undefined;
  return typeof password !== "string" || password.length === 0;
}

/**
 * Checks whether the Better Auth response from `/two-factor/generate-backup-codes`
 * succeeded before writing the audit event (S-06).
 */
export function isSuccessfulBackupCodesResponse(returned: unknown): boolean {
  return (
    typeof returned === "object" &&
    returned !== null &&
    !(returned instanceof Error) &&
    (returned as { status?: unknown }).status === true &&
    Array.isArray((returned as { backupCodes?: unknown }).backupCodes)
  );
}

/**
 * Checks whether a `user.update` hook corresponds to confirming TOTP
 * enrollment, when every pre-2FA session must be revoked atomically with
 * enabling 2FA before Better Auth creates the replacement verified session
 * (S-20 #334).
 */
export function isTwoFactorActivationUpdate(
  path: string | undefined,
  twoFactorEnabled: unknown,
): boolean {
  return path === VERIFY_TOTP_PATH && twoFactorEnabled === true;
}

/**
 * Extracts the user id and session token required for an atomic 2FA change.
 */
export function extractTwoFactorSession(
  session:
    | {
        user?: { id?: unknown };
        session?: { token?: unknown };
      }
    | null
    | undefined,
): { userId: string; sessionToken: string } | null {
  const userId = session?.user?.id;
  const sessionToken = session?.session?.token;
  if (
    typeof userId !== "string" ||
    userId.length === 0 ||
    typeof sessionToken !== "string" ||
    sessionToken.length === 0
  ) {
    return null;
  }
  return { userId, sessionToken };
}

/**
 * Checks whether an email/password sign-in finished with a stale user snapshot
 * (`twoFactorEnabled !== true`) and must re-read the committed 2FA flag before
 * the twoFactor plugin decides whether to challenge the sign-in (S-20 #334).
 */
export function needsFreshSignInTwoFactorCheck(
  path: string | undefined,
  newSession: { user?: Record<string, unknown> } | null | undefined,
): boolean {
  return (
    path === PASSWORD_SIGN_IN_PATH &&
    newSession != null &&
    newSession.user?.twoFactorEnabled !== true
  );
}

/**
 * Password sign-in is checked by the challenge hook before returning.
 * TOTP and recovery create sessions only after verifying the second factor.
 * A password change can also rotate a session that already passed 2FA.
 */
export function needsFreshSessionTwoFactorCheck(
  path: string | undefined,
  userId: string,
  session: { user?: Record<string, unknown> } | null | undefined,
): boolean {
  if (
    path === PASSWORD_SIGN_IN_PATH ||
    path === VERIFY_TOTP_PATH ||
    path === "/two-factor/verify-backup-code"
  ) {
    return false;
  }
  return !(
    path === CHANGE_PASSWORD_PATH &&
    session?.user?.id === userId &&
    session.user.twoFactorEnabled === true
  );
}

export function isSessionIssuanceAccepted(
  sessionId: unknown,
  twoFactorEnabled: unknown,
): boolean {
  return (
    twoFactorEnabled !== true ||
    (typeof sessionId === "string" &&
      sessionId.startsWith(SESSION_ISSUANCE_PREFIX) &&
      sessionId.length > SESSION_ISSUANCE_PREFIX.length)
  );
}

type UserRow = typeof schema.user.$inferSelect;
type PendingFactor = Pick<
  typeof schema.twoFactor.$inferSelect,
  "id" | "secret"
>;

function authenticationStorageFailure() {
  return new APIError("INTERNAL_SERVER_ERROR", {
    message: STORAGE_FAILURE,
  });
}

async function authStorage<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (isAPIError(error)) throw error;
    // The cause stays here: it can contain live credentials.
    logAuthEvent("error", STORAGE_FAILURE, error);
    throw authenticationStorageFailure();
  }
}

/** Better Auth answers a 403 here as it does for an email it already had. */
function isTakenEmail(error: unknown): boolean {
  const cause = (error as { cause?: Record<string, unknown> } | null)?.cause;
  return cause?.code === "23505" && cause.constraint === "user_email_unique";
}

function authTransaction<T>(
  work: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  return authStorage(() => getDb().transaction(work));
}

const COMMITTED_TWO_FACTOR_USER = Symbol("committedTwoFactorUser");

/**
 * Attaches the committed user row returned by the atomic 2FA
 * transaction onto Better Auth's per-call update payload via a non-serializable
 * symbol, avoiding any shared cross-request state or lingering PII in memory
 * (S-20 #334).
 */
export function attachCommittedTwoFactorUser<T extends Record<string, unknown>>(
  data: T,
  user: UserRow,
): T & { [COMMITTED_TWO_FACTOR_USER]: UserRow } {
  return {
    ...data,
    [COMMITTED_TWO_FACTOR_USER]: user,
  };
}

/**
 * Reads the committed user row attached to an atomic 2FA update payload,
 * or returns undefined for normal updates.
 */
export function readCommittedTwoFactorUser(
  update: unknown,
): UserRow | undefined {
  if (typeof update !== "object" || update === null) return undefined;
  const candidate = (update as Record<PropertyKey, unknown>)[
    COMMITTED_TWO_FACTOR_USER
  ];
  return typeof candidate === "object" && candidate !== null
    ? (candidate as UserRow)
    : undefined;
}

async function readFreshUserTwoFactorState(
  userId: string,
): Promise<{ exists: false } | { exists: true; twoFactorEnabled: boolean }> {
  // Serialize session checks with the user lock taken by 2FA transitions.
  const [row] = await authStorage(async () =>
    getDb()
      .select({ twoFactorEnabled: schema.user.twoFactorEnabled })
      .from(schema.user)
      .where(eq(schema.user.id, userId))
      .for("share"),
  );
  if (!row) return { exists: false };
  return { exists: true, twoFactorEnabled: row.twoFactorEnabled === true };
}

async function lockAndVerifyTwoFactorSession(
  tx: Pick<DbTransaction, "select">,
  userId: string,
  sessionToken: string,
  expectedEnabled: boolean,
): Promise<void> {
  // Lock the user row first so concurrent session inserts (which hold
  // FOR KEY SHARE via the session.user_id foreign key), concurrent
  // activations, and concurrent sign-in checks serialize cleanly.
  const [lockedUser] = await tx
    .select({ twoFactorEnabled: schema.user.twoFactorEnabled })
    .from(schema.user)
    .where(eq(schema.user.id, userId))
    .for("update");

  if (
    !lockedUser ||
    (lockedUser.twoFactorEnabled === true) !== expectedEnabled
  ) {
    throw new APIError("UNAUTHORIZED", {
      code: "UNAUTHORIZED",
      message: "Unauthorized",
    });
  }

  // Lock the session too so revocations and 2FA changes have a definite order.
  const [session] = await tx
    .select({
      id: schema.session.id,
      expiresAt: schema.session.expiresAt,
    })
    .from(schema.session)
    .where(
      and(
        eq(schema.session.token, sessionToken),
        eq(schema.session.userId, userId),
      ),
    )
    .for("update");

  if (
    !session ||
    session.expiresAt.getTime() <= Date.now() ||
    !isSessionIssuanceAccepted(session.id, lockedUser.twoFactorEnabled)
  ) {
    throw new APIError("UNAUTHORIZED", {
      code: "UNAUTHORIZED",
      message: "Unauthorized",
    });
  }
}

async function activateTwoFactorAtomically(
  userId: string,
  sessionToken: string,
  pendingFactor: PendingFactor,
): Promise<UserRow> {
  const now = new Date();
  return authTransaction(async (tx) => {
    await lockAndVerifyTwoFactorSession(tx, userId, sessionToken, false);

    // Confirm the exact pending factor whose TOTP Better Auth verified.
    const [updatedTwoFactor] = await tx
      .update(schema.twoFactor)
      .set({ verified: true })
      .where(
        and(
          eq(schema.twoFactor.id, pendingFactor.id),
          eq(schema.twoFactor.userId, userId),
          eq(schema.twoFactor.secret, pendingFactor.secret),
          eq(schema.twoFactor.verified, false),
        ),
      )
      .returning({ id: schema.twoFactor.id });

    if (!updatedTwoFactor) {
      throw enrollmentChanged();
    }

    // Revoke every pre-2FA session, flip two_factor_enabled = true, mark the
    // TOTP factor verified, and audit mfa.enabled in one atomic transaction.
    // Any failure rolls back the entire transition so no pre-2FA session can
    // ever observe two_factor_enabled = true.
    await tx.delete(schema.session).where(eq(schema.session.userId, userId));

    const [updatedUser] = await tx
      .update(schema.user)
      .set({ twoFactorEnabled: true, updatedAt: now })
      .where(eq(schema.user.id, userId))
      .returning();

    if (!updatedUser) {
      throw new APIError("UNAUTHORIZED", {
        code: "UNAUTHORIZED",
        message: "Unauthorized",
      });
    }

    await recordAuditEvent(
      {
        actorUserId: userId,
        action: "mfa.enabled",
        subjectType: "user",
        subjectId: userId,
      },
      tx,
    );

    return updatedUser;
  });
}

async function disableTwoFactorAtomically(
  userId: string,
  sessionToken: string,
): Promise<UserRow> {
  return authTransaction(async (tx) => {
    await lockAndVerifyTwoFactorSession(tx, userId, sessionToken, true);

    const factors = await tx
      .delete(schema.twoFactor)
      .where(eq(schema.twoFactor.userId, userId))
      .returning({ verified: schema.twoFactor.verified });
    if (!factors.some(({ verified }) => verified !== false)) {
      throw new APIError("UNAUTHORIZED", {
        code: "UNAUTHORIZED",
        message: "Unauthorized",
      });
    }

    await tx
      .delete(schema.session)
      .where(eq(schema.session.token, sessionToken));
    const [updatedUser] = await tx
      .update(schema.user)
      .set({ twoFactorEnabled: false, updatedAt: new Date() })
      .where(eq(schema.user.id, userId))
      .returning();
    if (!updatedUser) {
      throw new APIError("UNAUTHORIZED", {
        code: "UNAUTHORIZED",
        message: "Unauthorized",
      });
    }

    await recordAuditEvent(
      {
        actorUserId: userId,
        action: "mfa.disabled",
        subjectType: "user",
        subjectId: userId,
      },
      tx,
    );
    return updatedUser;
  });
}

async function rejectUnverifiedSessionIfTwoFactorActive(
  sessionId: string,
  userId: string,
): Promise<void> {
  const fresh = await readFreshUserTwoFactorState(userId);
  if (!fresh.exists || fresh.twoFactorEnabled) {
    await authStorage(async () =>
      getDb().delete(schema.session).where(eq(schema.session.id, sessionId)),
    );
    throw new APIError("UNAUTHORIZED", {
      code: "UNAUTHORIZED",
      message: "Unauthorized",
    });
  }
}

export type BackgroundTaskHandler = (task: Promise<unknown>) => void;

let backgroundTaskHandler: BackgroundTaskHandler | undefined;

/**
 * Registers the runtime scheduler (such as Next.js `after()`) used by Better
 * Auth to run background tasks — including password-reset emails — after the
 * HTTP response is sent, preventing latency-based account enumeration (S-05).
 * When unset (for example in direct integration tests), tasks are awaited
 * deterministically.
 */
export function setAuthBackgroundTaskHandler(
  handler: BackgroundTaskHandler | undefined,
): void {
  if (backgroundTaskHandler !== handler) {
    backgroundTaskHandler = handler;
    auth = undefined;
  }
}

function createAuthDb() {
  const db = getDb() as ReturnType<typeof getDb> & {
    $client?: Parameters<typeof createDb>[0];
  };
  if (!db.$client) {
    throw new Error("database client unavailable for relational auth queries");
  }
  return createDb(db.$client, authRelationalSchema);
}

type AuthHookContext = Parameters<
  Parameters<typeof createAuthMiddleware>[0]
>[0];

async function discardPasswordSession(
  ctx: AuthHookContext,
  token: string,
): Promise<void> {
  // Remove Better Auth's pending cookie before any further storage operation.
  deleteSessionCookie(ctx);
  ctx.context.setNewSession(null);
  try {
    await ctx.context.internalAdapter.deleteSession(token);
  } catch {
    // The failed sign-in still returns only expired cookies if storage is down.
  }
}

async function syncSignInTwoFactorState(
  context: AuthHookContext["context"],
): Promise<void> {
  const newSession = context.newSession;
  if (
    !needsFreshSignInTwoFactorCheck(PASSWORD_SIGN_IN_PATH, newSession) ||
    !newSession
  ) {
    return;
  }
  const fresh = await readFreshUserTwoFactorState(newSession.user.id);
  if (!fresh.exists) {
    throw new APIError("UNAUTHORIZED", {
      code: "UNAUTHORIZED",
      message: "Unauthorized",
    });
  }
  if (fresh.twoFactorEnabled) {
    // Refresh newSession before the twoFactor plugin's after hook runs so it
    // revokes the temporary session and emits the 2FA challenge instead of
    // leaking a password-only session (S-20 #334).
    context.setNewSession({
      session: newSession.session,
      user: {
        ...newSession.user,
        twoFactorEnabled: true,
      },
    });
  }
}

function twoFactorWithSignInCleanup(issuer: string) {
  const plugin = twoFactor({ issuer });
  return {
    ...plugin,
    hooks: {
      ...plugin.hooks,
      after: plugin.hooks.after.map((hook) => ({
        ...hook,
        handler: Object.assign(
          async (
            input: Parameters<typeof hook.handler>[0] & {
              path?: string;
              context?: AuthHookContext["context"];
            },
          ) => {
            const context = input.context;
            const session = context?.newSession;
            if (input.path !== PASSWORD_SIGN_IN_PATH || !context || !session) {
              return hook.handler(input);
            }

            try {
              await syncSignInTwoFactorState(context);
              return await hook.handler(input);
            } catch (error) {
              // Let Better Auth merge only the cleanup headers on failure.
              return createAuthMiddleware(async (ctx) => {
                await discardPasswordSession(ctx, session.session.token);
                if (isAPIError(error) && error.status === "UNAUTHORIZED") {
                  throw new APIError("UNAUTHORIZED", {
                    code: "UNAUTHORIZED",
                    message: "Unauthorized",
                  });
                }
                throw authenticationStorageFailure();
              })(input);
            }
          },
          { options: hook.handler.options },
        ),
      })),
    },
  };
}

type AuthAdapter = AuthHookContext["context"]["adapter"];

function protectAuthStorage(
  adapter: DBTransactionAdapter,
): DBTransactionAdapter {
  return {
    ...adapter,
    count: (data) => authStorage(() => adapter.count(data)),
    create: (data) =>
      authStorage(async () => {
        try {
          return await adapter.create(data);
        } catch (error) {
          // Another sign-up with the same email finished first.
          if (data.model === "user" && isTakenEmail(error))
            throw new APIError("FORBIDDEN");
          throw error;
        }
      }),
    async findOne<T>(data: Parameters<AuthAdapter["findOne"]>[0]) {
      const row = await authStorage(() => adapter.findOne<T>(data));
      if (row && data.model === "session" && data.join?.user) {
        // Use the joined account state from the same snapshot as the session.
        const session = row as {
          id?: unknown;
          user?: { twoFactorEnabled?: unknown };
        };
        if (
          !isSessionIssuanceAccepted(session.id, session.user?.twoFactorEnabled)
        ) {
          return null;
        }
      }
      return row;
    },
    findMany: (data) => authStorage(() => adapter.findMany(data)),
    delete: (data) => authStorage(() => adapter.delete(data)),
    deleteMany: (data) => authStorage(() => adapter.deleteMany(data)),
    updateMany: (data) => authStorage(() => adapter.updateMany(data)),
    consumeOne: (data) => authStorage(() => adapter.consumeOne(data)),
    incrementOne: (data) => authStorage(() => adapter.incrementOne(data)),
    async update(data) {
      if (data.model === "user") {
        // Reuse the committed 2FA transition instead of an unguarded update.
        const committedUser = readCommittedTwoFactorUser(data.update);
        if (committedUser) return committedUser as never;
      }
      return authStorage(() => adapter.update(data));
    },
  };
}

function enrollmentChanged() {
  return new APIError("BAD_REQUEST", {
    code: "TOTP_NOT_ENABLED",
    message: "Two-factor enrollment changed",
  });
}

/** Only an inactive account with a live session can write a pending factor. */
function guardPendingEnrollment(
  adapter: AuthAdapter,
  userId: string,
  write: AuthAdapter["transaction"],
): AuthAdapter {
  return {
    ...adapter,
    create(data) {
      if (data.model !== "twoFactor") return adapter.create(data);
      return write(async (tx) => {
        const existing = await tx.findOne({
          model: "twoFactor",
          where: [{ field: "userId", value: userId }],
        });
        if (existing) throw enrollmentChanged();
        return tx.create(data);
      });
    },
    update<T>(data: Parameters<AuthAdapter["update"]>[0]) {
      if (data.model !== "twoFactor") return adapter.update<T>(data);
      return write(async (tx) => {
        const updated = await tx.update<T>({
          ...data,
          where: [
            ...data.where,
            { field: "userId", value: userId },
            { field: "verified", value: false },
          ],
        });
        if (!updated) throw enrollmentChanged();
        return updated;
      });
    },
  };
}

/** Keep the pending factor read by the verifier in this request only. */
function observePendingEnrollment(adapter: AuthAdapter) {
  let pendingFactor: PendingFactor | undefined;
  const scopedAdapter: AuthAdapter = {
    ...adapter,
    async findOne<T>(data: Parameters<AuthAdapter["findOne"]>[0]) {
      const row = await adapter.findOne<T>(data);
      if (
        data.model === "twoFactor" &&
        row &&
        typeof row === "object" &&
        "verified" in row &&
        row.verified === false &&
        "id" in row &&
        typeof row.id === "string" &&
        "secret" in row &&
        typeof row.secret === "string"
      ) {
        pendingFactor = { id: row.id, secret: row.secret };
      }
      return row;
    },
  };
  return {
    adapter: scopedAdapter,
    getPendingTotpFactor: () => pendingFactor,
  };
}

function createAuth() {
  const env = readIdentityEnv();
  // Throws at startup if the transport is invalid (e.g. console in production).
  const email = createEmailSender();
  const authDb = createAuthDb();
  const makeDatabase = (db: Parameters<typeof drizzleAdapter>[0]) =>
    drizzleAdapter(db, {
      provider: "pg",
      // Better Auth model name -> Drizzle table (all in the "identity" schema).
      schema: authTables,
    });
  const baseDatabase = makeDatabase(authDb);
  // Better Auth's internal deleteUser calls transaction on the original
  // adapter. Scope the real transaction to this call, including session and
  // credential deletion, without changing unrelated authentication flows.
  const deletingAccount = new AsyncLocalStorage<string>();
  const database: typeof baseDatabase = (options) => {
    const adapter = baseDatabase(options);
    const protectedAdapter = protectAuthStorage(adapter);
    return {
      ...protectedAdapter,
      create(data) {
        if (data.model !== "verification") return protectedAdapter.create(data);
        // It has no foreign key: lock the account so that none is stored once
        // it is being deleted. Better Auth handles a missing row.
        return authTransaction(async (tx) => {
          const row: Record<string, unknown> = data.data;
          const owner = await verificationOwner(
            { identifier: String(row.identifier), value: String(row.value) },
            tx,
          );
          if (!owner || !(await lockAccountForWrite(tx, owner)))
            return null as never;
          return makeDatabase(tx)(options).create(data);
        });
      },
      transaction: (operation) => {
        const userId = deletingAccount.getStore();
        if (userId !== undefined) {
          return authTransaction(async (tx) => {
            const [account] = await tx
              .select({ email: schema.user.email })
              .from(schema.user)
              .where(eq(schema.user.id, userId))
              .for("update");
            if (!account) throw authenticationStorageFailure();
            // Again, for the ones created since `beforeDelete`.
            await deletePendingVerificationsForUser(userId, account.email, tx);
            const result = await operation(
              protectAuthStorage(makeDatabase(tx)(options)),
            );
            await finalizeAccountDeletion(userId, tx);
            return result;
          });
        }
        return authStorage(() =>
          adapter.transaction((tx) => operation(protectAuthStorage(tx))),
        );
      },
    };
  };

  const instance = betterAuth({
    appName: env.APP_NAME,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database,
    logger: { log: logAuthEvent },
    // We collect no name and no image, so nothing may write them later.
    disabledPaths: ["/update-user"],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      requireEmailVerification: true,
      resetPasswordTokenExpiresIn: RESET_PASSWORD_TOKEN_EXPIRES_IN,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, url }) {
        await email.send({
          to: user.email,
          subject: "Restablece tu contraseña",
          text: [
            "Hola,",
            "",
            `Hemos recibido una solicitud para restablecer la contraseña de tu cuenta en ${env.APP_NAME}. Abre este enlace para elegir una nueva:`,
            "",
            url,
            "",
            "El enlace caduca en una hora. Si no has pedido cambiar tu contraseña, ignora este mensaje.",
          ].join("\n"),
        });
      },
      async onPasswordReset({ user }) {
        await recordAuditEvent({
          actorUserId: user.id,
          action: "password.reset",
          subjectType: "user",
          subjectId: user.id,
        });
      },
    },
    user: {
      deleteUser: {
        enabled: true,
        async beforeDelete(user) {
          await deletePendingVerificationsForUser(user.id, user.email);
          // Data other layers keep for this user (such as mobility, ADR-014)
          // is removed before the account. If a cleanup fails the deletion is
          // aborted and can be retried, so nothing is left behind an account
          // that no longer exists.
          await runAccountDeletionCleanups(user.id);
        },
        async afterDelete(user) {
          // Audit with opaque user id only: once identity.user is deleted,
          // the link to the person's email is permanently broken (S-07).
          await recordAuditEvent({
            actorUserId: user.id,
            action: "user.deleted",
            subjectType: "user",
            subjectId: user.id,
          });
        },
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      // The link in the email proves the address: open the session right away.
      autoSignInAfterVerification: true,
      async sendVerificationEmail({ user, url }) {
        await email.send({
          to: user.email,
          subject: "Confirma tu correo electrónico",
          text: [
            "Hola,",
            "",
            `Para activar tu cuenta en ${env.APP_NAME}, confirma tu correo electrónico abriendo este enlace:`,
            "",
            url,
            "",
            "El enlace caduca en una hora. Si ya no funciona y tu cuenta sigue sin confirmar, entra con tu correo y tu contraseña y te enviaremos otro. Si no has creado una cuenta, ignora este mensaje.",
          ].join("\n"),
        });
      },
    },
    // No social providers: only email and password.
    // Rate limits are stored in the database so several replicas share them.
    rateLimit: { enabled: true, storage: "database" },
    advanced: {
      // Single-query SQL joins ensure session validation reads identity.session
      // and identity.user in one PostgreSQL MVCC snapshot (S-20 #334).
      database: {
        joins: true,
      },
      ipAddress: {
        ipAddressHeaders: [...CLIENT_IP_HEADERS],
      },
      ...(backgroundTaskHandler
        ? { backgroundTasks: { handler: backgroundTaskHandler } }
        : {}),
    },
    // Only TOTP (authenticator app) and backup codes are enabled (S-04).
    plugins: [twoFactorWithSignInCleanup(env.APP_NAME)],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (isDisabledTwoFactorOtpRequest(ctx.path, ctx.body)) {
          throw new APIError("BAD_REQUEST", {
            code: "OTP_NOT_CONFIGURED",
            message: "Two-factor OTP is disabled",
          });
        }
        if (isPasswordlessDeleteUserRequest(ctx.path, ctx.body)) {
          throw new APIError("BAD_REQUEST", {
            code: "PASSWORD_REQUIRED",
            message: "Password is required to delete account",
          });
        }
        if (
          ctx.path === "/delete-user" ||
          ctx.path === "/delete-user/callback"
        ) {
          const internal = ctx.context.internalAdapter;
          const internalAdapter = {
            ...internal,
            deleteUser: (userId: string) =>
              deletingAccount.run(userId, () => internal.deleteUser(userId)),
          };
          return { context: { context: { internalAdapter } } };
        }
        const adapter = ctx.context.adapter;
        if (
          ctx.path === ENABLE_TWO_FACTOR_PATH ||
          ctx.path === CHANGE_PASSWORD_PATH
        ) {
          const current = await getSessionFromCtx(ctx, {
            disableCookieCache: true,
            disableRefresh: true,
          });
          const session = extractTwoFactorSession(current);
          if (!session) {
            throw new APIError("UNAUTHORIZED", {
              code: "UNAUTHORIZED",
              message: "Unauthorized",
            });
          }
          const { userId, sessionToken } = session;
          const rotating = ctx.path === CHANGE_PASSWORD_PATH;
          const expectedEnabled =
            rotating && current?.user.twoFactorEnabled === true;
          // Better Auth deletes the original session before it creates the
          // replacement. Validate it and hold the locks across that transaction.
          const withLockedSession: AuthAdapter["transaction"] = (operation) =>
            authStorage(() =>
              authDb.transaction(async (tx) => {
                await lockAndVerifyTwoFactorSession(
                  tx,
                  userId,
                  sessionToken,
                  expectedEnabled,
                );
                return operation(
                  protectAuthStorage(makeDatabase(tx)(ctx.context.options)),
                );
              }),
            );
          const scopedAdapter = rotating
            ? { ...adapter, transaction: withLockedSession }
            : guardPendingEnrollment(adapter, userId, withLockedSession);
          return { context: { context: { adapter: scopedAdapter } } };
        }
        if (ctx.path === VERIFY_TOTP_PATH) {
          return { context: { context: observePendingEnrollment(adapter) } };
        }
        if (ctx.path === DISABLE_TWO_FACTOR_PATH) {
          return {
            context: {
              context: {
                adapter: {
                  ...adapter,
                  async delete(data: Parameters<typeof adapter.delete>[0]) {
                    // user.update.before already removes the factor under the
                    // user lock. A second delete can remove a new enrollment.
                    if (data.model !== "twoFactor") await adapter.delete(data);
                  },
                },
              },
            },
          };
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        // The answer does not depend on the email, and the form only needs to
        // know that the request was accepted. Server code gets the user.
        if (
          ctx.path === "/sign-up/email" &&
          ctx.request &&
          !isAPIError(ctx.context.returned)
        ) {
          return ctx.json({ success: true });
        }
        const userId = ctx.context.session?.user?.id;
        if (
          ctx.path === "/two-factor/generate-backup-codes" &&
          userId &&
          isSuccessfulBackupCodesResponse(ctx.context.returned)
        ) {
          await recordAuditEvent({
            actorUserId: userId,
            action: "mfa.backup_codes_regenerated",
            subjectType: "user",
            subjectId: userId,
          });
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          // We collect no name and no image.
          before: async () => ({ data: { name: "", image: null } }),
          after: async (user) => {
            // Keep the sign-up audit event and initial student membership atomic (S-08).
            await getDb().transaction(async (tx) => {
              await recordAuditEvent(
                {
                  actorUserId: user.id,
                  action: "user.signed_up",
                  subjectType: "user",
                  subjectId: user.id,
                },
                tx,
              );
              await ensureInitialStudentMembership(
                user.id,
                { repaired: false },
                tx,
              );
            });
          },
        },
        update: {
          before: async (data, ctx) => {
            const activating = isTwoFactorActivationUpdate(
              ctx?.path,
              data.twoFactorEnabled,
            );
            const disabling =
              ctx?.path === DISABLE_TWO_FACTOR_PATH &&
              data.twoFactorEnabled === false;
            if (!activating && !disabling) return;

            const requestSession = ctx?.context.session;
            const session = extractTwoFactorSession(requestSession);
            if (
              !session ||
              (disabling && requestSession?.user.twoFactorEnabled !== true)
            ) {
              throw new APIError("UNAUTHORIZED", {
                code: "UNAUTHORIZED",
                message: "Unauthorized",
              });
            }
            let updatedUser: UserRow;
            if (disabling) {
              updatedUser = await disableTwoFactorAtomically(
                session.userId,
                session.sessionToken,
              );
            } else {
              const enrollmentContext = ctx?.context as
                | { getPendingTotpFactor?: () => PendingFactor | undefined }
                | undefined;
              const pendingFactor = enrollmentContext?.getPendingTotpFactor?.();
              if (!pendingFactor) throw enrollmentChanged();
              updatedUser = await activateTwoFactorAtomically(
                session.userId,
                session.sessionToken,
                pendingFactor,
              );
            }
            return {
              data: attachCommittedTwoFactorUser(data, updatedUser),
            };
          },
        },
      },
      session: {
        create: {
          before: async (
            _session,
            ctx,
          ): Promise<{
            data: { id: string; ipAddress: null; userAgent: null };
          }> => {
            // Version the stored row ID using Better Auth's native generator.
            const context = ctx?.context ?? (await instance.$context);
            const id = context.generateId({ model: "session" });
            if (!id) {
              throw new APIError("INTERNAL_SERVER_ERROR", {
                message: "Failed to generate session ID",
              });
            }
            return {
              data: {
                id: SESSION_ISSUANCE_PREFIX + id,
                ipAddress: null,
                userAgent: null,
              },
            };
          },
          after: async (session, ctx) => {
            // Check after insertion and before cookie issuance. Activation
            // either observes and revokes this row, or this check observes 2FA.
            if (
              needsFreshSessionTwoFactorCheck(
                ctx?.path,
                session.userId,
                ctx?.context.session,
              )
            ) {
              await rejectUnverifiedSessionIfTwoFactorActive(
                session.id,
                session.userId,
              );
            }
            // Repair accounts left without any membership after an interrupted
            // sign-up (S-08). Users with revoked or expired rows are untouched.
            await getDb().transaction(async (tx) => {
              await ensureInitialStudentMembership(
                session.userId,
                { repaired: true },
                tx,
              );
              await recordAuditEvent(
                {
                  actorUserId: session.userId,
                  action: "session.created",
                  subjectType: "user",
                  subjectId: session.userId,
                },
                tx,
              );
            });
          },
        },
      },
    },
  });
  return instance;
}

export type Auth = ReturnType<typeof createAuth>;

let auth: Auth | undefined;

/** The Better Auth instance, created on first use. */
export function getAuth(): Auth {
  auth ??= createAuth();
  return auth;
}
