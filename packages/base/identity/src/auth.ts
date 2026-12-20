import { recordAuditEvent } from "@ea/audit";
import { getDb } from "@ea/db";
import { createEmailSender } from "@ea/notifications";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";
import { runAccountDeletionCleanups } from "./account-deletion.ts";
import { readIdentityEnv } from "./env.ts";
import { ensureInitialStudentMembership } from "./memberships.ts";
import { deletePendingVerificationsForUser } from "./retention.ts";
import * as schema from "./schema.ts";

const MIN_PASSWORD_LENGTH = 10;
const RESET_PASSWORD_TOKEN_EXPIRES_IN = 3600;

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
 * enrollment, when every pre-2FA session must be revoked on the server before
 * Better Auth creates the replacement verified session (S-20 #334).
 */
export function isTwoFactorActivationUpdate(
  path: string | undefined,
  twoFactorEnabled: unknown,
): boolean {
  return path === "/two-factor/verify-totp" && twoFactorEnabled === true;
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

function createAuth() {
  const env = readIdentityEnv();
  // Throws at startup if the transport is invalid (e.g. console in production).
  const email = createEmailSender();

  return betterAuth({
    appName: env.APP_NAME,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      // Better Auth model name -> Drizzle table (all in the "identity" schema).
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        twoFactor: schema.twoFactor,
        rateLimit: schema.rateLimit,
      },
    }),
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
      }),
      after: createAuthMiddleware(async (ctx) => {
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
          after: async (user, ctx) => {
            // Every 2FA state change goes through updateUser on these endpoints.
            const path = ctx?.path;
            if (path === "/two-factor/disable") {
              await recordAuditEvent({
                actorUserId: user.id,
                action: "mfa.disabled",
                subjectType: "user",
                subjectId: user.id,
              });
            } else if (
              ctx &&
              isTwoFactorActivationUpdate(path, user.twoFactorEnabled)
            ) {
              // Revoke every pre-2FA session on the server before Better Auth's
              // replaceSession() creates the new verified session cookie (S-20 #334).
              // Using deleteUserSessions avoids listSessions()'s default 100-row cap
              // and fails closed if session replacement cannot complete.
              await ctx.context.internalAdapter.deleteUserSessions(user.id);
              await recordAuditEvent({
                actorUserId: user.id,
                action: "mfa.enabled",
                subjectType: "user",
                subjectId: user.id,
              });
            }
          },
        },
      },
      session: {
        create: {
          // Minimal personal data: do not keep the IP address or user agent.
          before: async () => ({ data: { ipAddress: null, userAgent: null } }),
          after: async (session) => {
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
