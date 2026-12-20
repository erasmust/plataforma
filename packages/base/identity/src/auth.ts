import { recordAuditEvent } from "@ea/audit";
import { type DbTransaction, getDb } from "@ea/db";
import { createEmailSender } from "@ea/notifications";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { twoFactor } from "better-auth/plugins";
import { and, eq, relations } from "drizzle-orm";
import { drizzle, type NodePgClient } from "drizzle-orm/node-postgres";
import { runAccountDeletionCleanups } from "./account-deletion.ts";
import { readIdentityEnv } from "./env.ts";
import { ensureInitialStudentMembership } from "./memberships.ts";
import { deletePendingVerificationsForUser } from "./retention.ts";
import * as schema from "./schema.ts";

const MIN_PASSWORD_LENGTH = 10;
const RESET_PASSWORD_TOKEN_EXPIRES_IN = 3600;
const DISABLE_TWO_FACTOR_PATH = "/two-factor/disable";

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
  return path === "/two-factor/verify-totp" && twoFactorEnabled === true;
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
    path === "/sign-in/email" &&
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
    path === "/sign-in/email" ||
    path === "/two-factor/verify-totp" ||
    path === "/two-factor/verify-backup-code"
  ) {
    return false;
  }
  return !(
    path === "/change-password" &&
    session?.user?.id === userId &&
    session.user.twoFactorEnabled === true
  );
}

type UserRow = typeof schema.user.$inferSelect;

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
  const [row] = await getDb()
    .select({ twoFactorEnabled: schema.user.twoFactorEnabled })
    .from(schema.user)
    .where(eq(schema.user.id, userId))
    .for("share");
  if (!row) return { exists: false };
  return { exists: true, twoFactorEnabled: row.twoFactorEnabled === true };
}

async function lockAndVerifyTwoFactorSession(
  tx: DbTransaction,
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
    .select({ expiresAt: schema.session.expiresAt })
    .from(schema.session)
    .where(
      and(
        eq(schema.session.token, sessionToken),
        eq(schema.session.userId, userId),
      ),
    )
    .for("update");

  if (!session || session.expiresAt.getTime() <= Date.now()) {
    throw new APIError("UNAUTHORIZED", {
      code: "UNAUTHORIZED",
      message: "Unauthorized",
    });
  }
}

async function activateTwoFactorAtomically(
  userId: string,
  sessionToken: string,
): Promise<UserRow> {
  const now = new Date();
  return getDb().transaction(async (tx) => {
    await lockAndVerifyTwoFactorSession(tx, userId, sessionToken, false);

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

    const updatedTwoFactor = await tx
      .update(schema.twoFactor)
      .set({ verified: true })
      .where(eq(schema.twoFactor.userId, userId))
      .returning({ id: schema.twoFactor.id });

    if (updatedTwoFactor.length === 0) {
      throw new APIError("BAD_REQUEST", {
        code: "TOTP_NOT_ENABLED",
        message: "Two-factor TOTP is not enabled",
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
  return getDb().transaction(async (tx) => {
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
    await getDb()
      .delete(schema.session)
      .where(eq(schema.session.id, sessionId));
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
    $client?: NodePgClient;
  };
  if (!db.$client) {
    throw new Error("database client unavailable for relational auth queries");
  }
  return drizzle(db.$client, { schema: authRelationalSchema });
}

type AuthHookContext = Parameters<
  Parameters<typeof createAuthMiddleware>[0]
>[0];

async function syncSignInTwoFactorState(ctx: AuthHookContext): Promise<void> {
  const newSession = ctx.context.newSession;
  if (!needsFreshSignInTwoFactorCheck(ctx.path, newSession) || !newSession) {
    return;
  }
  const fresh = await readFreshUserTwoFactorState(newSession.user.id);
  if (!fresh.exists) {
    deleteSessionCookie(ctx, true);
    await ctx.context.internalAdapter.deleteSession(newSession.session.token);
    ctx.context.setNewSession(null);
    throw new APIError("UNAUTHORIZED", {
      code: "UNAUTHORIZED",
      message: "Unauthorized",
    });
  }
  if (fresh.twoFactorEnabled) {
    // Refresh newSession before the twoFactor plugin's after hook runs so it
    // revokes the temporary session and emits the 2FA challenge instead of
    // leaking a password-only session (S-20 #334).
    ctx.context.setNewSession({
      session: newSession.session,
      user: {
        ...newSession.user,
        twoFactorEnabled: true,
      },
    });
  }
}

function createAuth() {
  const env = readIdentityEnv();
  // Throws at startup if the transport is invalid (e.g. console in production).
  const email = createEmailSender();
  const authDb = createAuthDb();
  const baseDatabase = drizzleAdapter(authDb, {
    provider: "pg",
    // Better Auth model name -> Drizzle table (all in the "identity" schema).
    schema: authTables,
  });
  // Reuse the committed 2FA transition instead of issuing an unguarded update.
  const database: typeof baseDatabase = (options) => {
    const adapter = baseDatabase(options);
    const originalUpdate = adapter.update.bind(adapter);
    return {
      ...adapter,
      async update(data) {
        if (data.model === "user") {
          const committedUser = readCommittedTwoFactorUser(data.update);
          if (committedUser) {
            return committedUser as never;
          }
        }
        return originalUpdate(data);
      },
    };
  };

  return betterAuth({
    appName: env.APP_NAME,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database,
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
            "Si no has creado una cuenta, ignora este mensaje.",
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
    plugins: [twoFactor({ issuer: env.APP_NAME })],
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
        if (ctx.path === DISABLE_TWO_FACTOR_PATH) {
          const adapter = ctx.context.adapter;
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
        await syncSignInTwoFactorState(ctx);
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
            const transition = disabling
              ? disableTwoFactorAtomically
              : activateTwoFactorAtomically;
            const updatedUser = await transition(
              session.userId,
              session.sessionToken,
            );
            return {
              data: attachCommittedTwoFactorUser(data, updatedUser),
            };
          },
        },
      },
      session: {
        create: {
          // Minimal personal data: do not keep the IP address or user agent.
          before: async () => ({ data: { ipAddress: null, userAgent: null } }),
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
}

export type Auth = ReturnType<typeof createAuth>;

let auth: Auth | undefined;

/** The Better Auth instance, created on first use. */
export function getAuth(): Auth {
  auth ??= createAuth();
  return auth;
}
