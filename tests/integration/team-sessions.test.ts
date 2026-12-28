import { randomUUID } from "node:crypto";
import { closeDb, getDb } from "@ea/db";
import {
  type Action,
  authorize,
  GLOBAL_RESOURCE,
  getActor,
  getAuth,
  grantTeamRole,
  revokeTeamRole,
} from "@ea/identity";
import { afterAll, describe, expect, it, vi } from "vitest";
import { GET as getReviewOriginalRoute } from "../../apps/web/src/app/api/equipo/revision/[captureId]/original/route.ts";
import {
  closeSql,
  cookieHeaders,
  newEmail,
  PASSWORD,
  sql,
  totp,
  verificationTokenFor,
} from "./helpers.ts";

const TEAM_ACTIONS = [
  "team.backoffice.enter",
  "team.institutions.manage",
  "team.rules.manage",
  "team.sources.read",
  "team.catalog.review",
  "team.catalog.publish",
  "team.ai.cost.read",
] as const satisfies readonly Action[];

const BASE_URL = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

afterAll(async () => {
  await closeDb();
  await closeSql();
});

async function signUpVerified(email = newEmail()) {
  const { user } = await getAuth().api.signUpEmail({
    body: { email, password: PASSWORD, name: "" },
  });
  const verified = await getAuth().api.verifyEmail({
    query: { token: verificationTokenFor(email) },
    returnHeaders: true,
  });
  return {
    email,
    userId: user.id,
    verificationHeaders: cookieHeaders(verified.headers),
  };
}

async function signIn(email: string): Promise<Headers> {
  const { headers } = await getAuth().api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  return cookieHeaders(headers);
}

async function enableAndVerifyTotp(headers: Headers) {
  const enabled = await getAuth().api.enableTwoFactor({
    body: { password: PASSWORD, method: "totp" },
    headers,
  });
  if (!("totpURI" in enabled)) {
    throw new Error("expected TOTP enrollment payload");
  }
  const secret = new URL(enabled.totpURI).searchParams.get("secret");
  if (!secret) throw new Error("expected TOTP secret in URI");

  const verified = await getAuth().api.verifyTOTP({
    body: { code: totp(secret) },
    headers,
    returnHeaders: true,
  });

  return {
    secret,
    backupCodes: enabled.backupCodes,
    verifiedHeaders: cookieHeaders(verified.headers),
  };
}

async function signInWithTotp(email: string, secret: string): Promise<Headers> {
  const pending = await getAuth().api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  expect(pending.response).toMatchObject({ twoFactorRedirect: true });
  const challengeHeaders = cookieHeaders(pending.headers);
  expect(await getActor(challengeHeaders)).toEqual({ kind: "visitor" });

  const verified = await getAuth().api.verifyTOTP({
    body: { code: totp(secret) },
    headers: challengeHeaders,
    returnHeaders: true,
  });
  return cookieHeaders(verified.headers);
}

async function requestTeamOriginal(headers: Headers): Promise<Response> {
  const captureId = randomUUID();
  return getReviewOriginalRoute(
    new Request(
      new URL(`/api/equipo/revision/${captureId}/original`, BASE_URL),
      { headers },
    ),
    { params: Promise.resolve({ captureId }) },
  );
}

async function expectAllTeamActions(
  headers: Headers,
  expected:
    | { allowed: true }
    | {
        allowed: false;
        reason: "unauthenticated" | "forbidden" | "mfa_required";
      },
) {
  const actor = await getActor(headers);
  for (const action of TEAM_ACTIONS) {
    expect(authorize(actor, action, GLOBAL_RESOURCE), action).toEqual(expected);
  }
  return actor;
}

async function activeSessionTokensFor(userId: string): Promise<string[]> {
  const { rows } = await sql().query(
    "SELECT token FROM identity.session WHERE user_id = $1 ORDER BY created_at",
    [userId],
  );
  return rows.map((row: { token: string }) => row.token);
}

async function auditRowsAbout(userId: string) {
  const { rows } = await sql().query(
    `SELECT action, actor_user_id, subject_type, subject_id, metadata::text AS metadata
       FROM audit.event
      WHERE subject_id = $1 OR actor_user_id = $1 OR metadata->>'userId' = $1
      ORDER BY occurred_at`,
    [userId],
  );
  return rows as {
    action: string;
    actor_user_id: string | null;
    subject_type: string;
    subject_id: string;
    metadata: string;
  }[];
}

describe("revoking pre-2FA sessions on two-factor activation (S-20 #334)", () => {
  it("revokes every other pre-2FA session on activation while preserving the verified session, backup codes and enrollment flow", async () => {
    // Control team user whose verified session must remain untouched.
    const control = await signUpVerified();
    await grantTeamRole({ email: control.email });
    const controlMfa = await enableAndVerifyTotp(control.verificationHeaders);

    const { email, userId, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });
    const otherDeviceHeaders = await signIn(email);
    const enrollingHeaders = await signIn(email);

    const tokensBeforeActivation = await activeSessionTokensFor(userId);
    expect(tokensBeforeActivation).toHaveLength(3);

    // Before activating 2FA, every session is authenticated as a team member
    // without MFA and cannot enter any team endpoint.
    for (const headers of [
      verificationHeaders,
      otherDeviceHeaders,
      enrollingHeaders,
    ]) {
      const actor = await expectAllTeamActions(headers, {
        allowed: false,
        reason: "mfa_required",
      });
      expect(actor).toMatchObject({ kind: "user", userId, mfaEnabled: false });
      expect(authorize(actor, "student.area.enter", GLOBAL_RESOURCE)).toEqual({
        allowed: true,
      });
      expect((await requestTeamOriginal(headers)).status).toBe(403);
    }

    // Starting TOTP enrollment does not activate 2FA yet.
    const enabled = await getAuth().api.enableTwoFactor({
      body: { password: PASSWORD, method: "totp" },
      headers: enrollingHeaders,
    });
    if (!("totpURI" in enabled)) {
      throw new Error("expected TOTP enrollment payload");
    }
    const secret = new URL(enabled.totpURI).searchParams.get("secret");
    if (!secret) throw new Error("expected TOTP secret");
    expect(enabled.backupCodes.length).toBeGreaterThan(0);

    // A wrong TOTP code fails without activating 2FA or breaking enrollment.
    const wrongCode = totp(secret) === "000000" ? "000001" : "000000";
    await expect(
      getAuth().api.verifyTOTP({
        body: { code: wrongCode },
        headers: enrollingHeaders,
      }),
    ).rejects.toThrow();
    expect(await activeSessionTokensFor(userId)).toHaveLength(3);
    await expectAllTeamActions(otherDeviceHeaders, {
      allowed: false,
      reason: "mfa_required",
    });

    // Confirming TOTP activates 2FA and must revoke every pre-2FA session.
    const verified = await getAuth().api.verifyTOTP({
      body: { code: totp(secret) },
      headers: enrollingHeaders,
      returnHeaders: true,
    });
    const verifiedHeaders = cookieHeaders(verified.headers);

    // Only the newly issued verified session remains in PostgreSQL.
    const tokensAfterActivation = await activeSessionTokensFor(userId);
    expect(tokensAfterActivation).toHaveLength(1);
    for (const oldToken of tokensBeforeActivation) {
      expect(tokensAfterActivation).not.toContain(oldToken);
    }

    // Verified session has full team access; the team route authorizes it and
    // proceeds to the synthetic capture lookup (404, never 401/403).
    const verifiedActor = await expectAllTeamActions(verifiedHeaders, {
      allowed: true,
    });
    expect(verifiedActor).toMatchObject({
      kind: "user",
      userId,
      mfaEnabled: true,
    });
    expect((await requestTeamOriginal(verifiedHeaders)).status).toBe(404);

    // Every session opened before 2FA activation is revoked on the server.
    for (const staleHeaders of [
      verificationHeaders,
      otherDeviceHeaders,
      enrollingHeaders,
    ]) {
      const staleActor = await expectAllTeamActions(staleHeaders, {
        allowed: false,
        reason: "unauthenticated",
      });
      expect(staleActor).toEqual({ kind: "visitor" });
      expect((await requestTeamOriginal(staleHeaders)).status).toBe(401);
    }

    // Control user's verified team session is completely unaffected.
    await expectAllTeamActions(controlMfa.verifiedHeaders, { allowed: true });

    // Recovery codes from enrollment still work for a fresh sign-in and do not
    // revoke the already-verified session.
    const backupCode = enabled.backupCodes[0];
    if (!backupCode) throw new Error("expected at least one backup code");
    const pendingBackup = await getAuth().api.signInEmail({
      body: { email, password: PASSWORD },
      returnHeaders: true,
    });
    expect(pendingBackup.response).toMatchObject({ twoFactorRedirect: true });
    const backupVerified = await getAuth().api.verifyBackupCode({
      body: { code: backupCode },
      headers: cookieHeaders(pendingBackup.headers),
      returnHeaders: true,
    });
    const backupSessionHeaders = cookieHeaders(backupVerified.headers);
    await expectAllTeamActions(backupSessionHeaders, { allowed: true });
    expect((await requestTeamOriginal(backupSessionHeaders)).status).toBe(404);
    await expectAllTeamActions(verifiedHeaders, { allowed: true });

    // A normal subsequent TOTP sign-in also preserves existing verified sessions.
    const secondVerifiedHeaders = await signInWithTotp(email, secret);
    await expectAllTeamActions(secondVerifiedHeaders, { allowed: true });
    await expectAllTeamActions(verifiedHeaders, { allowed: true });
    await expectAllTeamActions(backupSessionHeaders, { allowed: true });

    // Audit trail records mfa.enabled without leaking personal data, factors or tokens.
    const events = await auditRowsAbout(userId);
    expect(events.map((e) => e.action)).toContain("mfa.enabled");
    for (const event of events) {
      const serialized = JSON.stringify(event);
      expect(serialized).not.toContain("@");
      expect(serialized).not.toContain(email);
      expect(serialized).not.toContain(PASSWORD);
      expect(serialized).not.toContain(secret);
      for (const code of enabled.backupCodes) {
        expect(serialized).not.toContain(code);
      }
      for (const token of [
        ...tokensBeforeActivation,
        ...tokensAfterActivation,
      ]) {
        expect(serialized).not.toContain(token);
      }
    }
  });

  it("revokes sessions opened while 2FA was disabled when 2FA is enabled again", async () => {
    const { email, userId, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });
    const firstMfa = await enableAndVerifyTotp(verificationHeaders);

    await getAuth().api.disableTwoFactor({
      body: { password: PASSWORD },
      headers: firstMfa.verifiedHeaders,
    });

    // Open another session while 2FA is off, then re-enable 2FA on a fresh session.
    const sessionWhileDisabled = await signIn(email);
    const reEnrollingHeaders = await signIn(email);
    const secondMfa = await enableAndVerifyTotp(reEnrollingHeaders);

    expect(await activeSessionTokensFor(userId)).toHaveLength(1);
    await expectAllTeamActions(secondMfa.verifiedHeaders, { allowed: true });
    expect(await getActor(sessionWhileDisabled)).toEqual({ kind: "visitor" });
    await expectAllTeamActions(sessionWhileDisabled, {
      allowed: false,
      reason: "unauthenticated",
    });
    for (const headers of [firstMfa.verifiedHeaders, sessionWhileDisabled]) {
      await expect(
        getAuth().api.disableTwoFactor({
          body: { password: PASSWORD },
          headers,
        }),
      ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    }
    await expectAllTeamActions(secondMfa.verifiedHeaders, { allowed: true });
    expect(
      (await auditRowsAbout(userId)).filter(
        (row) => row.action === "mfa.disabled",
      ),
    ).toHaveLength(1);
  });

  it("revokes more than 100 pre-2FA sessions without hitting Better Auth's default findMany cap", async () => {
    const { email, userId, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });

    // Seed 105 pre-existing session rows so a late pre-2FA session sits past
    // Better Auth's default findMany limit of 100 rows.
    await sql().query(
      `INSERT INTO identity.session (id, token, user_id, expires_at, created_at, updated_at)
       SELECT
         'pre-mfa-' || g || '-' || $1,
         'pre-mfa-tok-' || g || '-' || $1,
         $1,
         now() + interval '1 day',
         now() - interval '1 hour',
         now() - interval '1 hour'
       FROM generate_series(1, 105) AS g`,
      [userId],
    );

    const latePreMfaHeaders = await signIn(email);
    expect((await activeSessionTokensFor(userId)).length).toBeGreaterThan(105);

    const { verifiedHeaders } = await enableAndVerifyTotp(verificationHeaders);

    expect(await activeSessionTokensFor(userId)).toHaveLength(1);
    await expectAllTeamActions(verifiedHeaders, { allowed: true });
    expect(await getActor(latePreMfaHeaders)).toEqual({ kind: "visitor" });
    await expectAllTeamActions(latePreMfaHeaders, {
      allowed: false,
      reason: "unauthenticated",
    });
    expect((await requestTeamOriginal(latePreMfaHeaders)).status).toBe(401);
  });

  it("revokes pre-2FA sessions through the HTTP Better Auth handler", async () => {
    const { email, userId, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });
    const otherPreMfaHeaders = await signIn(email);

    const postAuth = (path: string, headers: Headers, body: unknown) =>
      getAuth().handler(
        new Request(new URL(`/api/auth${path}`, BASE_URL), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: BASE_URL,
            cookie: headers.get("cookie") ?? "",
          },
          body: JSON.stringify(body),
        }),
      );

    const enableRes = await postAuth(
      "/two-factor/enable",
      verificationHeaders,
      { password: PASSWORD, method: "totp" },
    );
    expect(enableRes.status).toBe(200);
    const enablePayload = (await enableRes.json()) as { totpURI?: string };
    const secret = new URL(enablePayload.totpURI ?? "").searchParams.get(
      "secret",
    );
    if (!secret) throw new Error("expected TOTP secret from HTTP enable");

    const verifyRes = await postAuth(
      "/two-factor/verify-totp",
      verificationHeaders,
      { code: totp(secret) },
    );
    expect(verifyRes.status).toBe(200);
    const verifiedHeaders = cookieHeaders(verifyRes.headers);

    expect(await activeSessionTokensFor(userId)).toHaveLength(1);
    await expectAllTeamActions(verifiedHeaders, { allowed: true });
    expect(await getActor(otherPreMfaHeaders)).toEqual({ kind: "visitor" });
    expect((await requestTeamOriginal(otherPreMfaHeaders)).status).toBe(401);
    expect((await requestTeamOriginal(verifiedHeaders)).status).toBe(404);
  });

  it("keeps normal multi-session student behavior and prevents a later team grant from inheriting a pre-2FA student session", async () => {
    const { email, userId, verificationHeaders } = await signUpVerified();
    const secondStudentSession = await signIn(email);

    // Without 2FA, both student sessions work normally and are forbidden from team.
    for (const headers of [verificationHeaders, secondStudentSession]) {
      const actor = await getActor(headers);
      expect(authorize(actor, "student.area.enter", GLOBAL_RESOURCE)).toEqual({
        allowed: true,
      });
      await expectAllTeamActions(headers, {
        allowed: false,
        reason: "forbidden",
      });
      expect((await requestTeamOriginal(headers)).status).toBe(403);
    }

    // Enabling 2FA as a student revokes the other pre-2FA session while keeping
    // the verified session working in the student area.
    const mfa = await enableAndVerifyTotp(secondStudentSession);
    expect(await activeSessionTokensFor(userId)).toHaveLength(1);
    expect(await getActor(verificationHeaders)).toEqual({ kind: "visitor" });
    expect(
      authorize(
        await getActor(mfa.verifiedHeaders),
        "student.area.enter",
        GLOBAL_RESOURCE,
      ),
    ).toEqual({ allowed: true });
    await expectAllTeamActions(mfa.verifiedHeaders, {
      allowed: false,
      reason: "forbidden",
    });

    // If the account later receives the team role, only the 2FA-verified session
    // can serve the team; the pre-2FA session stays dead.
    await grantTeamRole({ email });
    await expectAllTeamActions(mfa.verifiedHeaders, { allowed: true });
    await expectAllTeamActions(verificationHeaders, {
      allowed: false,
      reason: "unauthenticated",
    });
  });
});

describe("server-side validity of team sessions (S-20 #334)", () => {
  it("requires a fresh second-factor sign-in for a historical session regardless of its dates", async () => {
    const { email, userId, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });
    const { secret, verifiedHeaders } =
      await enableAndVerifyTotp(verificationHeaders);
    await sql().query(
      `UPDATE identity.session
          SET id = $2, created_at = now() - interval '1 day'
        WHERE user_id = $1`,
      [userId, randomUUID().replaceAll("-", "")],
    );

    expect(await getActor(verifiedHeaders)).toEqual({ kind: "visitor" });
    await sql().query(
      `UPDATE identity.session
          SET created_at = now(), updated_at = now(),
              expires_at = now() + interval '1 day'
        WHERE user_id = $1`,
      [userId],
    );
    expect(
      await getAuth().api.getSession({ headers: verifiedHeaders }),
    ).toBeNull();
    expect((await requestTeamOriginal(verifiedHeaders)).status).toBe(401);
    await expect(
      getAuth().api.disableTwoFactor({
        body: { password: PASSWORD },
        headers: verifiedHeaders,
      }),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    await expect(
      getAuth().api.changePassword({
        body: {
          currentPassword: PASSWORD,
          newPassword: `${PASSWORD}-rotated`,
          revokeOtherSessions: true,
        },
        headers: verifiedHeaders,
      }),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    expect(await activeSessionTokensFor(userId)).toHaveLength(1);
    await expectAllTeamActions(await signInWithTotp(email, secret), {
      allowed: true,
    });
    expect(await getActor(verifiedHeaders)).toEqual({ kind: "visitor" });
  });

  it("keeps a live historical session for an account without 2FA", async () => {
    const { userId, verificationHeaders } = await signUpVerified();
    await sql().query(
      "UPDATE identity.session SET id = $2 WHERE user_id = $1",
      [userId, randomUUID().replaceAll("-", "")],
    );

    const actor = await getActor(verificationHeaders);
    expect(authorize(actor, "student.area.enter", GLOBAL_RESOURCE)).toEqual({
      allowed: true,
    });
  });

  it("preserves verified team access when changing the password and rotating the session", async () => {
    const { email, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });
    const { verifiedHeaders } = await enableAndVerifyTotp(verificationHeaders);
    const rotated = await getAuth().api.changePassword({
      body: {
        currentPassword: PASSWORD,
        newPassword: `${PASSWORD}-rotated`,
        revokeOtherSessions: true,
      },
      headers: verifiedHeaders,
      returnHeaders: true,
    });

    expect(await getActor(verifiedHeaders)).toEqual({ kind: "visitor" });
    await expectAllTeamActions(cookieHeaders(rotated.headers), {
      allowed: true,
    });
  });

  it("denies internal session creation without an authenticated issuance context when 2FA is active", async () => {
    const { userId, verificationHeaders } = await signUpVerified();
    const { verifiedHeaders } = await enableAndVerifyTotp(verificationHeaders);
    const before = await activeSessionTokensFor(userId);
    const authContext = await getAuth().$context;
    const auditBefore = await auditRowsAbout(userId);

    const status = await authContext.internalAdapter.createSession(userId).then(
      () => undefined,
      (error: { status?: unknown }) => error.status,
    );
    expect(status).toBe("UNAUTHORIZED");
    expect(await activeSessionTokensFor(userId)).toEqual(before);
    expect(await auditRowsAbout(userId)).toEqual(auditBefore);
    expect(
      await getAuth().api.getSession({ headers: verifiedHeaders }),
    ).toMatchObject({ user: { id: userId, twoFactorEnabled: true } });
  });

  it("requires active 2FA to disable it and only audits completed transitions", async () => {
    const { userId, verificationHeaders } = await signUpVerified();

    await expect(
      getAuth().api.disableTwoFactor({
        body: { password: PASSWORD },
        headers: verificationHeaders,
      }),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    expect(await auditRowsAbout(userId)).not.toContainEqual(
      expect.objectContaining({ action: "mfa.disabled" }),
    );
    expect(await activeSessionTokensFor(userId)).toHaveLength(1);
  });

  it("validates sessions against the server store without cookie cache, allows an active verified team session and rejects missing, forged or cached-only cookies", async () => {
    expect(getAuth().options.session?.cookieCache?.enabled).not.toBe(true);

    const { email, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });
    const { verifiedHeaders } = await enableAndVerifyTotp(verificationHeaders);

    // Positive case.
    await expectAllTeamActions(verifiedHeaders, { allowed: true });
    expect((await requestTeamOriginal(verifiedHeaders)).status).toBe(404);

    // Missing and forged cookies.
    for (const badHeaders of [
      new Headers(),
      new Headers({ cookie: "better-auth.session_token=" }),
      new Headers({
        cookie: "better-auth.session_token=forged-token.invalid-signature",
      }),
      new Headers({
        cookie:
          "better-auth.session_token=forged; better-auth.session_data=eyJmYWtlIjp0cnVlfQ",
      }),
    ]) {
      const actor = await expectAllTeamActions(badHeaders, {
        allowed: false,
        reason: "unauthenticated",
      });
      expect(actor).toEqual({ kind: "visitor" });
      expect((await requestTeamOriginal(badHeaders)).status).toBe(401);
    }
  });

  it("rejects an expired team session on the server and removes the expired row", async () => {
    const { email, userId, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });
    const { verifiedHeaders } = await enableAndVerifyTotp(verificationHeaders);

    await expectAllTeamActions(verifiedHeaders, { allowed: true });

    const { rowCount } = await sql().query(
      "UPDATE identity.session SET expires_at = now() - interval '1 minute' WHERE user_id = $1",
      [userId],
    );
    expect(rowCount).toBe(1);

    const actor = await expectAllTeamActions(verifiedHeaders, {
      allowed: false,
      reason: "unauthenticated",
    });
    expect(actor).toEqual({ kind: "visitor" });
    expect((await requestTeamOriginal(verifiedHeaders)).status).toBe(401);

    // Better Auth deletes expired sessions when checked on the server.
    expect(await activeSessionTokensFor(userId)).toHaveLength(0);
  });

  it("rejects team sessions revoked via signOut, revokeSession, revokeOtherSessions, revokeSessions and server deletion", async () => {
    const { email, userId, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });
    const {
      secret,
      backupCodes,
      verifiedHeaders: sessionOne,
    } = await enableAndVerifyTotp(verificationHeaders);
    const sessionTwo = await signInWithTotp(email, secret);
    const sessionThree = await signInWithTotp(email, secret);

    const backupCodeForFour = backupCodes[0];
    const backupCodeForFive = backupCodes[1];
    if (!backupCodeForFour || !backupCodeForFive) {
      throw new Error("expected backup codes for additional sessions");
    }
    const signInWithBackup = async (code: string): Promise<Headers> => {
      const pending = await getAuth().api.signInEmail({
        body: { email, password: PASSWORD },
        returnHeaders: true,
      });
      const verified = await getAuth().api.verifyBackupCode({
        body: { code },
        headers: cookieHeaders(pending.headers),
        returnHeaders: true,
      });
      return cookieHeaders(verified.headers);
    };

    const sessionFour = await signInWithBackup(backupCodeForFour);

    // 1. signOut invalidates sessionOne immediately on the server.
    await getAuth().api.signOut({ headers: sessionOne });
    expect(await getActor(sessionOne)).toEqual({ kind: "visitor" });
    await expectAllTeamActions(sessionOne, {
      allowed: false,
      reason: "unauthenticated",
    });
    expect((await requestTeamOriginal(sessionOne)).status).toBe(401);

    // 2. revokeSession invalidates a targeted session while preserving others.
    const sessionFourRecord = await getAuth().api.getSession({
      headers: sessionFour,
    });
    if (!sessionFourRecord) throw new Error("expected active sessionFour");
    await getAuth().api.revokeSession({
      headers: sessionTwo,
      body: { token: sessionFourRecord.session.token },
    });
    expect(await getActor(sessionFour)).toEqual({ kind: "visitor" });
    await expectAllTeamActions(sessionFour, {
      allowed: false,
      reason: "unauthenticated",
    });
    expect((await requestTeamOriginal(sessionFour)).status).toBe(401);
    await expectAllTeamActions(sessionTwo, { allowed: true });

    // 3. revokeOtherSessions from sessionTwo invalidates sessionThree while keeping sessionTwo.
    await getAuth().api.revokeOtherSessions({ headers: sessionTwo });
    expect(await getActor(sessionThree)).toEqual({ kind: "visitor" });
    await expectAllTeamActions(sessionThree, {
      allowed: false,
      reason: "unauthenticated",
    });
    expect((await requestTeamOriginal(sessionThree)).status).toBe(401);
    await expectAllTeamActions(sessionTwo, { allowed: true });
    expect((await requestTeamOriginal(sessionTwo)).status).toBe(404);

    // 4. revokeSessions invalidates sessionTwo as well.
    await getAuth().api.revokeSessions({ headers: sessionTwo });
    expect(await getActor(sessionTwo)).toEqual({ kind: "visitor" });
    await expectAllTeamActions(sessionTwo, {
      allowed: false,
      reason: "unauthenticated",
    });
    expect((await requestTeamOriginal(sessionTwo)).status).toBe(401);

    // 5. Direct server-side deletion from identity.session invalidates a replayed cookie immediately.
    const sessionFive = await signInWithBackup(backupCodeForFive);
    await expectAllTeamActions(sessionFive, { allowed: true });
    await sql().query("DELETE FROM identity.session WHERE user_id = $1", [
      userId,
    ]);
    expect(await getActor(sessionFive)).toEqual({ kind: "visitor" });
    await expectAllTeamActions(sessionFive, {
      allowed: false,
      reason: "unauthenticated",
    });
    expect((await requestTeamOriginal(sessionFive)).status).toBe(401);
  });

  it("denies team access immediately across active sessions when 2FA is disabled or team membership expires or is revoked", async () => {
    const { email, userId, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });
    const { secret, verifiedHeaders: deviceOne } =
      await enableAndVerifyTotp(verificationHeaders);
    const deviceTwo = await signInWithTotp(email, secret);

    // Disabling 2FA on deviceTwo replaces deviceTwo's cookie and blocks team
    // access on BOTH deviceOne and deviceTwo's replacement session while
    // keeping student access intact.
    const disabled = await getAuth().api.disableTwoFactor({
      body: { password: PASSWORD },
      headers: deviceTwo,
      returnHeaders: true,
    });
    const deviceTwoAfterDisable = cookieHeaders(disabled.headers);

    // The pre-disable cookie of deviceTwo was rotated out by Better Auth.
    expect(await getActor(deviceTwo)).toEqual({ kind: "visitor" });

    for (const headers of [deviceOne, deviceTwoAfterDisable]) {
      const actor = await expectAllTeamActions(headers, {
        allowed: false,
        reason: "mfa_required",
      });
      expect(authorize(actor, "student.area.enter", GLOBAL_RESOURCE)).toEqual({
        allowed: true,
      });
      expect((await requestTeamOriginal(headers)).status).toBe(403);
    }

    // Re-enable 2FA, then expire the team membership on the server.
    const reEnabled = await enableAndVerifyTotp(deviceOne);
    await expectAllTeamActions(reEnabled.verifiedHeaders, { allowed: true });
    // deviceTwoAfterDisable was opened/rotated before re-enabling 2FA, so it is revoked.
    expect(await getActor(deviceTwoAfterDisable)).toEqual({ kind: "visitor" });

    await sql().query(
      `UPDATE identity.membership
          SET valid_from = now() - interval '2 minutes',
              valid_until = now() - interval '1 minute'
        WHERE user_id = $1 AND role = 'team'`,
      [userId],
    );
    const afterExpiry = await expectAllTeamActions(reEnabled.verifiedHeaders, {
      allowed: false,
      reason: "forbidden",
    });
    expect(
      authorize(afterExpiry, "student.area.enter", GLOBAL_RESOURCE),
    ).toEqual({ allowed: true });
    expect((await requestTeamOriginal(reEnabled.verifiedHeaders)).status).toBe(
      403,
    );

    // Re-grant and revoke team role: team access is denied again while student stays open.
    await grantTeamRole({ email });
    await expectAllTeamActions(reEnabled.verifiedHeaders, { allowed: true });
    await revokeTeamRole({ email });
    const afterRevoke = await expectAllTeamActions(reEnabled.verifiedHeaders, {
      allowed: false,
      reason: "forbidden",
    });
    expect(
      authorize(afterRevoke, "student.area.enter", GLOBAL_RESOURCE),
    ).toEqual({ allowed: true });
    expect((await requestTeamOriginal(reEnabled.verifiedHeaders)).status).toBe(
      403,
    );
  });
});

async function startTotpEnrollment(headers: Headers) {
  const enabled = await getAuth().api.enableTwoFactor({
    body: { password: PASSWORD, method: "totp" },
    headers,
  });
  if (!("totpURI" in enabled)) {
    throw new Error("expected TOTP enrollment payload");
  }
  const secret = new URL(enabled.totpURI).searchParams.get("secret");
  if (!secret) throw new Error("expected TOTP secret in URI");
  return { secret, backupCodes: enabled.backupCodes };
}

async function installStorageBlocker(
  table: "session" | "two_factor" | "verification",
  operation: "DELETE" | "UPDATE",
  column: "user_id" | "value",
  value: string,
) {
  const suffix = randomUUID().replaceAll("-", "_");
  const triggerName = `block_auth_write_${suffix}`;
  const fnName = `identity.${triggerName}`;
  const escapedValue = value.replaceAll("'", "''");

  await sql().query(`
    CREATE FUNCTION ${fnName}() RETURNS trigger AS $$
    BEGIN
      IF OLD.${column} = '${escapedValue}' THEN
        RAISE EXCEPTION 'simulated authentication storage failure';
      END IF;
      RETURN ${operation === "DELETE" ? "OLD" : "NEW"};
    END;
    $$ LANGUAGE plpgsql;
  `);
  await sql().query(`
    CREATE TRIGGER ${triggerName}
      BEFORE ${operation} ON identity.${table}
      FOR EACH ROW
      EXECUTE FUNCTION ${fnName}();
  `);

  return async () => {
    await sql().query(
      `DROP TRIGGER IF EXISTS ${triggerName} ON identity.${table}`,
    );
    await sql().query(`DROP FUNCTION IF EXISTS ${fnName}()`);
  };
}

function installSessionDeleteBlockerForUser(userId: string) {
  return installStorageBlocker("session", "DELETE", "user_id", userId);
}

async function expectSanitizedStorageFailure(operation: Promise<unknown>) {
  const error = await operation.catch((failure: unknown) => failure);
  expect(
    error instanceof Error &&
      error.message === "Authentication storage operation failed" &&
      error.cause === undefined,
  ).toBe(true);
}

async function expectRacingSignInRequiredTwoFactor(
  signInResult: { headers: Headers; response: unknown },
  userId: string,
  secret: string,
  activatedHeaders: Headers,
) {
  expect(signInResult.response).toMatchObject({
    twoFactorRedirect: true,
    twoFactorMethods: ["totp"],
  });

  const signInHeaders = cookieHeaders(signInResult.headers);
  expect(await getActor(signInHeaders)).toEqual({ kind: "visitor" });
  await expectAllTeamActions(signInHeaders, {
    allowed: false,
    reason: "unauthenticated",
  });
  expect((await requestTeamOriginal(signInHeaders)).status).toBe(401);
  expect(await activeSessionTokensFor(userId)).toHaveLength(1);

  // Completing the 2FA challenge from the racing sign-in works cleanly.
  const completed = await getAuth().api.verifyTOTP({
    body: { code: totp(secret) },
    headers: signInHeaders,
    returnHeaders: true,
  });
  await expectAllTeamActions(cookieHeaders(completed.headers), {
    allowed: true,
  });
  await expectAllTeamActions(activatedHeaders, { allowed: true });
}

describe("atomic 2FA activation under failures and concurrency (S-20 #334 D09)", () => {
  it.each(["read", "rotate"] as const)(
    "expires the password session cookie when trusted-device storage fails during %s",
    async (operation) => {
      const { email, userId, verificationHeaders } = await signUpVerified();
      const { secret } = await enableAndVerifyTotp(verificationHeaders);
      const auth = getAuth();
      const authContext = await auth.$context;
      const pending = await auth.api.signInEmail({
        body: { email, password: PASSWORD },
        returnHeaders: true,
      });
      expect(pending.response).toMatchObject({ twoFactorRedirect: true });
      const confirmed = await auth.api.verifyTOTP({
        body: { code: totp(secret), trustDevice: true },
        headers: cookieHeaders(pending.headers),
        returnHeaders: true,
      });
      const trustCookieName = authContext.createAuthCookie("trust_device").name;
      const trustCookie = confirmed.headers
        .getSetCookie()
        .find((cookie) => cookie.startsWith(`${trustCookieName}=`))
        ?.split(";", 1)[0];
      if (!trustCookie) throw new Error("expected a trusted-device cookie");

      const signInFromDevice = () =>
        auth.handler(
          new Request(new URL("/api/auth/sign-in/email", BASE_URL), {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: BASE_URL,
              "x-envoy-external-address":
                operation === "read" ? "192.0.2.40" : "192.0.2.41",
              cookie: trustCookie,
            },
            body: JSON.stringify({ email, password: PASSWORD }),
          }),
        );
      const removeBlocker =
        operation === "rotate"
          ? await installStorageBlocker(
              "verification",
              "DELETE",
              "value",
              userId,
            )
          : undefined;
      const read =
        operation === "read"
          ? vi
              .spyOn(authContext.internalAdapter, "findVerificationValue")
              .mockImplementationOnce(async (identifier) => {
                // Make the normal adapter surface a sanitized PostgreSQL read failure.
                await authContext.adapter.findMany({
                  model: "verification",
                  where: [{ field: "identifier", value: identifier }],
                  offset: -1,
                });
                return null;
              })
          : undefined;
      const before = (await activeSessionTokensFor(userId)).length;
      const tokenCookie = authContext.authCookies.sessionToken.name;
      try {
        const response = await signInFromDevice();
        expect(response.status).toBe(500);
        const cookies = response.headers
          .getSetCookie()
          .filter((cookie) => cookie.startsWith(`${tokenCookie}=`));
        expect(cookies.length).toBeGreaterThan(0);
        expect(
          cookies.every(
            (cookie) =>
              cookie.startsWith(`${tokenCookie}=;`) &&
              /max-age=0/i.test(cookie),
          ),
        ).toBe(true);
        expect(await response.json()).toEqual({
          message: "Authentication storage operation failed",
        });
        expect(await activeSessionTokensFor(userId)).toHaveLength(before);
      } finally {
        read?.mockRestore();
        await removeBlocker?.();
      }

      const retry = await signInFromDevice();
      expect(retry.status).toBe(200);
      expect(
        await getAuth().api.getSession({
          headers: cookieHeaders(retry.headers),
        }),
      ).toMatchObject({ user: { id: userId, twoFactorEnabled: true } });
      expect(
        retry.headers
          .getSetCookie()
          .some(
            (cookie) =>
              cookie.startsWith(`${trustCookieName}=`) &&
              cookie.split(";", 1)[0] !== trustCookie,
          ),
      ).toBe(true);
    },
  );

  it.each([false, true])(
    "expires the password session cookie on a late storage failure (revocation unavailable: %s)",
    async (deleteFails) => {
      const { email, userId } = await signUpVerified();
      const auth = getAuth();
      const authContext = await auth.$context;
      const tokenCookie = authContext.authCookies.sessionToken.name;
      const originalSetSession = authContext.setNewSession;
      const select = vi.spyOn(getDb(), "select");
      const setSession = vi
        .spyOn(authContext, "setNewSession")
        .mockImplementation(function (this: typeof authContext, value) {
          originalSetSession.call(this, value);
          if (value) {
            select.mockImplementationOnce(() => {
              throw new Error("simulated late authentication read failure");
            });
          }
        });
      const removeBlocker = deleteFails
        ? await installSessionDeleteBlockerForUser(userId)
        : undefined;
      try {
        const response = await auth.handler(
          new Request(new URL("/api/auth/sign-in/email", BASE_URL), {
            method: "POST",
            headers: { "content-type": "application/json", origin: BASE_URL },
            body: JSON.stringify({ email, password: PASSWORD }),
          }),
        );
        expect(response.status).toBe(500);
        const cookies = response.headers
          .getSetCookie()
          .filter((cookie) => cookie.startsWith(`${tokenCookie}=`));
        expect(cookies.length).toBeGreaterThan(0);
        expect(
          cookies.every(
            (cookie) =>
              cookie.startsWith(`${tokenCookie}=;`) &&
              /max-age=0/i.test(cookie),
          ),
        ).toBe(true);
        expect(await response.json()).toEqual({
          message: "Authentication storage operation failed",
        });
        expect(await activeSessionTokensFor(userId)).toHaveLength(
          deleteFails ? 2 : 1,
        );
      } finally {
        setSession.mockRestore();
        select.mockRestore();
        await removeBlocker?.();
      }

      expect((await getActor(await signIn(email))).kind).toBe("user");
    },
  );

  it("sanitizes a failed backup-code update and preserves the code for one successful retry", async () => {
    const { userId, verificationHeaders } = await signUpVerified();
    const { backupCodes, verifiedHeaders } =
      await enableAndVerifyTotp(verificationHeaders);
    const [code] = backupCodes;
    if (!code) throw new Error("expected a backup code");
    const verify = () =>
      getAuth().api.verifyBackupCode({
        body: { code },
        headers: verifiedHeaders,
      });
    const removeBlocker = await installStorageBlocker(
      "two_factor",
      "UPDATE",
      "user_id",
      userId,
    );
    try {
      await expectSanitizedStorageFailure(verify());
    } finally {
      await removeBlocker();
    }

    await expect(verify()).resolves.toMatchObject({ user: { id: userId } });
    await expect(verify()).rejects.toMatchObject({ status: "UNAUTHORIZED" });
  });

  it("sanitizes a failed verification consume and preserves single use on retry", async () => {
    const { internalAdapter } = await getAuth().$context;
    const identifier = `storage-test-${randomUUID()}`;
    // Only the verifications of an account are stored.
    const { userId: value } = await signUpVerified();
    await internalAdapter.createVerificationValue({
      identifier,
      value,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const removeBlocker = await installStorageBlocker(
      "verification",
      "DELETE",
      "value",
      value,
    );
    try {
      await expectSanitizedStorageFailure(
        internalAdapter.consumeVerificationValue(identifier),
      );
    } finally {
      await removeBlocker();
    }

    await expect(
      internalAdapter.consumeVerificationValue(identifier),
    ).resolves.toMatchObject({ value });
    await expect(
      internalAdapter.consumeVerificationValue(identifier),
    ).resolves.toBeNull();
  });

  it("allows restarting pending enrollment and keeps the factor once confirmed", async () => {
    const { email, userId, verificationHeaders } = await signUpVerified();
    await startTotpEnrollment(verificationHeaders);
    const { secret, verifiedHeaders } =
      await enableAndVerifyTotp(verificationHeaders);

    await expect(
      getAuth().api.enableTwoFactor({
        body: { password: PASSWORD, method: "totp" },
        headers: verifiedHeaders,
      }),
    ).rejects.toMatchObject({ status: "BAD_REQUEST" });
    const { rows } = await sql().query(
      "SELECT verified FROM identity.two_factor WHERE user_id = $1",
      [userId],
    );
    expect(rows).toEqual([{ verified: true }]);
    expect(
      await getAuth().api.getSession({
        headers: await signInWithTotp(email, secret),
      }),
    ).toMatchObject({ user: { id: userId, twoFactorEnabled: true } });
  });

  it("keeps the verified session and factor if disabling cannot revoke the initiating session", async () => {
    const { userId, verificationHeaders } = await signUpVerified();
    const { secret, verifiedHeaders } =
      await enableAndVerifyTotp(verificationHeaders);
    const before = await activeSessionTokensFor(userId);
    const removeBlocker = await installSessionDeleteBlockerForUser(userId);
    try {
      const error = await getAuth()
        .api.disableTwoFactor({
          body: { password: PASSWORD },
          headers: verifiedHeaders,
        })
        .catch((failure: unknown) => failure);
      expect(
        error instanceof Error &&
          error.message === "Authentication storage operation failed" &&
          error.cause === undefined,
      ).toBe(true);
      expect(await activeSessionTokensFor(userId)).toEqual(before);
      expect(await auditRowsAbout(userId)).not.toContainEqual(
        expect.objectContaining({ action: "mfa.disabled" }),
      );
      await expect(
        getAuth().api.verifyTOTP({
          body: { code: totp(secret) },
          headers: verifiedHeaders,
        }),
      ).resolves.toMatchObject({ user: { twoFactorEnabled: true } });
    } finally {
      await removeBlocker();
    }

    await expect(
      getAuth().api.disableTwoFactor({
        body: { password: PASSWORD },
        headers: verifiedHeaders,
      }),
    ).resolves.toMatchObject({ status: true });
    expect(
      (await auditRowsAbout(userId)).filter(
        (row) => row.action === "mfa.disabled",
      ),
    ).toEqual([
      expect.objectContaining({ actor_user_id: userId, subject_id: userId }),
    ]);
  });

  it("keeps 2FA inactive and blocks pre-2FA sessions from team access when session revocation fails, then succeeds cleanly on retry", async () => {
    const { email, userId, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });
    const otherDeviceHeaders = await signIn(email);
    const enrollingHeaders = await signIn(email);
    const tokensBefore = await activeSessionTokensFor(userId);
    expect(tokensBefore).toHaveLength(3);

    const { secret, backupCodes } = await startTotpEnrollment(enrollingHeaders);

    const removeBlocker = await installSessionDeleteBlockerForUser(userId);
    try {
      await expect(
        getAuth().api.verifyTOTP({
          body: { code: totp(secret) },
          headers: enrollingHeaders,
        }),
      ).rejects.toThrow();

      // Failure during revocation must roll back activation completely:
      // two_factor_enabled and two_factor.verified stay false, no mfa.enabled
      // audit event is recorded, and no pre-2FA session gains team access.
      const {
        rows: [userRow],
      } = await sql().query<{ two_factor_enabled: boolean | null }>(
        'SELECT two_factor_enabled FROM identity."user" WHERE id = $1',
        [userId],
      );
      expect(userRow?.two_factor_enabled).toBe(false);

      const {
        rows: [tfRow],
      } = await sql().query<{ verified: boolean | null }>(
        "SELECT verified FROM identity.two_factor WHERE user_id = $1",
        [userId],
      );
      expect(tfRow?.verified).toBe(false);

      for (const headers of [
        verificationHeaders,
        otherDeviceHeaders,
        enrollingHeaders,
      ]) {
        const actor = await expectAllTeamActions(headers, {
          allowed: false,
          reason: "mfa_required",
        });
        expect(actor).toMatchObject({
          kind: "user",
          userId,
          mfaEnabled: false,
        });
        expect((await requestTeamOriginal(headers)).status).toBe(403);
      }

      const eventsBeforeRetry = await auditRowsAbout(userId);
      expect(eventsBeforeRetry.map((e) => e.action)).not.toContain(
        "mfa.enabled",
      );
    } finally {
      await removeBlocker();
    }

    // Once the transient failure clears, retrying verifyTOTP must activate 2FA,
    // revoke every pre-2FA session, and record mfa.enabled once.
    const verified = await getAuth().api.verifyTOTP({
      body: { code: totp(secret) },
      headers: enrollingHeaders,
      returnHeaders: true,
    });
    const verifiedHeaders = cookieHeaders(verified.headers);

    const tokensAfterRetry = await activeSessionTokensFor(userId);
    expect(tokensAfterRetry).toHaveLength(1);
    for (const oldToken of tokensBefore) {
      expect(tokensAfterRetry).not.toContain(oldToken);
    }

    await expectAllTeamActions(verifiedHeaders, { allowed: true });
    expect((await requestTeamOriginal(verifiedHeaders)).status).toBe(404);

    for (const staleHeaders of [
      verificationHeaders,
      otherDeviceHeaders,
      enrollingHeaders,
    ]) {
      expect(await getActor(staleHeaders)).toEqual({ kind: "visitor" });
      await expectAllTeamActions(staleHeaders, {
        allowed: false,
        reason: "unauthenticated",
      });
      expect((await requestTeamOriginal(staleHeaders)).status).toBe(401);
    }

    const eventsAfterRetry = await auditRowsAbout(userId);
    expect(
      eventsAfterRetry.filter((e) => e.action === "mfa.enabled"),
    ).toHaveLength(1);
    for (const event of eventsAfterRetry) {
      const serialized = JSON.stringify(event);
      expect(serialized).not.toContain("@");
      expect(serialized).not.toContain(email);
      expect(serialized).not.toContain(PASSWORD);
      expect(serialized).not.toContain(secret);
      for (const code of backupCodes) {
        expect(serialized).not.toContain(code);
      }
    }
  });

  it("never exposes a pre-2FA session as MFA-enabled during concurrent TOTP activation or across session/user reads", async () => {
    const authContext = await getAuth().$context;

    // 1. Check immediately after Better Auth's user update step (before any
    // user.update.after hook runs) that a pre-2FA session is never observed
    // with two_factor_enabled = true.
    const first = await signUpVerified();
    await grantTeamRole({ email: first.email });
    const otherDeviceHeaders = await signIn(first.email);
    const { secret: firstSecret } = await startTotpEnrollment(
      first.verificationHeaders,
    );

    const originalUpdate = authContext.adapter.update;
    let observedDuringUserUpdate = false;
    authContext.adapter.update = (async (params) => {
      const isTargetUserUpdate =
        params.model === "user" &&
        !observedDuringUserUpdate &&
        params.where.some((w) => w.field === "id" && w.value === first.userId);
      const xminBefore = isTargetUserUpdate
        ? (
            await sql().query<{ xmin: string }>(
              'SELECT xmin::text AS xmin FROM identity."user" WHERE id = $1',
              [first.userId],
            )
          ).rows[0]?.xmin
        : undefined;
      const updated = await originalUpdate(params);
      if (isTargetUserUpdate) {
        observedDuringUserUpdate = true;
        // The atomic activation transaction in user.update.before already
        // wrote two_factor_enabled = true; adapter.update must not execute a
        // second unguarded UPDATE that could overwrite a concurrent disable.
        const xminAfter = (
          await sql().query<{ xmin: string }>(
            'SELECT xmin::text AS xmin FROM identity."user" WHERE id = $1',
            [first.userId],
          )
        ).rows[0]?.xmin;
        expect(xminAfter).toBe(xminBefore);

        const actor = await getActor(otherDeviceHeaders);
        expect(actor).toEqual({ kind: "visitor" });
        await expectAllTeamActions(otherDeviceHeaders, {
          allowed: false,
          reason: "unauthenticated",
        });
        expect((await requestTeamOriginal(otherDeviceHeaders)).status).toBe(
          401,
        );
      }
      return updated;
    }) as typeof authContext.adapter.update;

    try {
      const verified = await getAuth().api.verifyTOTP({
        body: { code: totp(firstSecret) },
        headers: first.verificationHeaders,
        returnHeaders: true,
      });
      expect(observedDuringUserUpdate).toBe(true);
      await expectAllTeamActions(cookieHeaders(verified.headers), {
        allowed: true,
      });
    } finally {
      authContext.adapter.update = originalUpdate;
    }

    // 2. Check that reading a session resolves session + user in a single
    // database snapshot (never a separate follow-up findOne on user that could
    // observe post-activation two_factor_enabled=true for a pre-activation row).
    const second = await signUpVerified();
    await grantTeamRole({ email: second.email });
    const racingHeaders = await signIn(second.email);
    const { secret: secondSecret } = await startTotpEnrollment(
      second.verificationHeaders,
    );

    const originalFindOne = authContext.adapter.findOne;
    let sessionReadSawUnjoinedUser = false;
    let separateUserFindOneCalled = false;
    let activatedDuringSplitRead = false;
    authContext.adapter.findOne = (async (params) => {
      if (
        params.model === "user" &&
        sessionReadSawUnjoinedUser &&
        !activatedDuringSplitRead
      ) {
        separateUserFindOneCalled = true;
        activatedDuringSplitRead = true;
        // If session lookup fell back to a second query for user, activating
        // 2FA in between would elevate the pre-2FA session on this read.
        authContext.adapter.findOne = originalFindOne;
        await getAuth().api.verifyTOTP({
          body: { code: totp(secondSecret) },
          headers: second.verificationHeaders,
        });
        return originalFindOne(params);
      }
      const row = await originalFindOne(params);
      if (
        params.model === "session" &&
        row &&
        typeof row === "object" &&
        (row as { userId?: string }).userId === second.userId &&
        !("user" in row && (row as { user?: unknown }).user)
      ) {
        sessionReadSawUnjoinedUser = true;
      }
      return row;
    }) as typeof authContext.adapter.findOne;

    try {
      const actor = await getActor(racingHeaders);
      expect(separateUserFindOneCalled).toBe(false);
      expect(sessionReadSawUnjoinedUser).toBe(false);
      expect(
        authorize(actor, "team.backoffice.enter", GLOBAL_RESOURCE),
      ).toEqual({
        allowed: false,
        reason: "mfa_required",
      });
    } finally {
      authContext.adapter.findOne = originalFindOne;
    }
  });

  it("forces a 2FA challenge when a password sign-in starts before TOTP activation and finishes after it", async () => {
    const authContext = await getAuth().$context;

    // Ordering A: sign-in reads user (twoFactorEnabled=false) and pauses inside
    // password.verify while verifyTOTP completes activation.
    {
      const { email, userId, verificationHeaders } = await signUpVerified();
      await grantTeamRole({ email });
      const { secret } = await startTotpEnrollment(verificationHeaders);

      const verifyEntered = Promise.withResolvers<void>();
      const releaseVerify = Promise.withResolvers<void>();
      const originalPasswordVerify = authContext.password.verify;
      let pausedOnce = false;
      authContext.password.verify = async (data) => {
        const matched = await originalPasswordVerify(data);
        if (!pausedOnce) {
          pausedOnce = true;
          verifyEntered.resolve();
          await releaseVerify.promise;
        }
        return matched;
      };

      try {
        const signInPromise = getAuth().api.signInEmail({
          body: { email, password: PASSWORD },
          returnHeaders: true,
        });
        await verifyEntered.promise;

        const activation = await getAuth().api.verifyTOTP({
          body: { code: totp(secret) },
          headers: verificationHeaders,
          returnHeaders: true,
        });
        const activatedHeaders = cookieHeaders(activation.headers);

        releaseVerify.resolve();
        const signInResult = await signInPromise;
        await expectRacingSignInRequiredTwoFactor(
          signInResult,
          userId,
          secret,
          activatedHeaders,
        );
      } finally {
        releaseVerify.resolve();
        authContext.password.verify = originalPasswordVerify;
      }
    }

    // Ordering B: sign-in inserts its temporary session before activation, then
    // pauses right before hooks.after while verifyTOTP completes activation.
    {
      const { email, userId, verificationHeaders } = await signUpVerified();
      await grantTeamRole({ email });
      const { secret } = await startTotpEnrollment(verificationHeaders);

      const sessionCreated = Promise.withResolvers<void>();
      const releaseAfterCreate = Promise.withResolvers<void>();
      const originalCreateSession = authContext.internalAdapter.createSession;
      let pausedOnce = false;
      authContext.internalAdapter.createSession = (async (
        targetUserId,
        dontRememberMe,
        override,
        overrideAll,
        storageOptions,
      ) => {
        const created = await originalCreateSession(
          targetUserId,
          dontRememberMe,
          override,
          overrideAll,
          storageOptions,
        );
        if (targetUserId === userId && !pausedOnce) {
          pausedOnce = true;
          sessionCreated.resolve();
          await releaseAfterCreate.promise;
        }
        return created;
      }) as typeof authContext.internalAdapter.createSession;

      try {
        const signInPromise = getAuth().api.signInEmail({
          body: { email, password: PASSWORD },
          returnHeaders: true,
        });
        await sessionCreated.promise;

        const activation = await getAuth().api.verifyTOTP({
          body: { code: totp(secret) },
          headers: verificationHeaders,
          returnHeaders: true,
        });
        const activatedHeaders = cookieHeaders(activation.headers);

        releaseAfterCreate.resolve();
        const signInResult = await signInPromise;
        await expectRacingSignInRequiredTwoFactor(
          signInResult,
          userId,
          secret,
          activatedHeaders,
        );
      } finally {
        releaseAfterCreate.resolve();
        authContext.internalAdapter.createSession = originalCreateSession;
      }
    }
  });

  it("serializes concurrent TOTP activations so only one verified session wins and mfa.enabled is audited once", async () => {
    const authContext = await getAuth().$context;
    const { email, userId, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });
    const secondPreMfaHeaders = await signIn(email);
    const { secret } = await startTotpEnrollment(verificationHeaders);

    // Deterministic barrier: hold both requests at the entry of updateUser so
    // both pass TOTP verification with twoFactorEnabled=false and contend on
    // the atomic activation transaction at the exact same point.
    const bothAtUpdateUser = Promise.withResolvers<void>();
    const originalUpdateUser = authContext.internalAdapter.updateUser;
    let arrived = 0;
    authContext.internalAdapter.updateUser = (async (targetUserId, data) => {
      if (targetUserId === userId && data.twoFactorEnabled === true) {
        arrived += 1;
        if (arrived === 2) bothAtUpdateUser.resolve();
        await bothAtUpdateUser.promise;
      }
      return originalUpdateUser(targetUserId, data);
    }) as typeof authContext.internalAdapter.updateUser;

    const code = totp(secret);
    let results: PromiseSettledResult<{
      headers: Headers;
      response: unknown;
    }>[];
    try {
      results = await Promise.allSettled([
        getAuth().api.verifyTOTP({
          body: { code },
          headers: verificationHeaders,
          returnHeaders: true,
        }),
        getAuth().api.verifyTOTP({
          body: { code },
          headers: secondPreMfaHeaders,
          returnHeaders: true,
        }),
      ]);
    } finally {
      bothAtUpdateUser.resolve();
      authContext.internalAdapter.updateUser = originalUpdateUser;
    }

    expect(arrived).toBe(2);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const winner = fulfilled[0];
    if (!winner) throw new Error("expected one winning activation");
    const winningHeaders = cookieHeaders(winner.value.headers);
    expect(await activeSessionTokensFor(userId)).toHaveLength(1);
    await expectAllTeamActions(winningHeaders, { allowed: true });
    expect((await requestTeamOriginal(winningHeaders)).status).toBe(404);

    for (const staleHeaders of [verificationHeaders, secondPreMfaHeaders]) {
      expect(await getActor(staleHeaders)).toEqual({ kind: "visitor" });
      expect((await requestTeamOriginal(staleHeaders)).status).toBe(401);
    }

    const events = await auditRowsAbout(userId);
    expect(events.filter((e) => e.action === "mfa.enabled")).toHaveLength(1);
  });

  it("rejects password rotation after activation revokes the initiating session", async () => {
    const authContext = await getAuth().$context;
    const { email, userId, verificationHeaders } = await signUpVerified();
    await grantTeamRole({ email });
    const otherPreMfaHeaders = await signIn(email);
    const { secret } = await startTotpEnrollment(verificationHeaders);

    // Pause /change-password inside password.verify (after it authenticated the
    // pre-2FA session), activate 2FA on the enrolling session, then resume.
    const verifyEntered = Promise.withResolvers<void>();
    const releaseVerify = Promise.withResolvers<void>();
    const originalPasswordVerify = authContext.password.verify;
    let pausedOnce = false;
    authContext.password.verify = async (data) => {
      const matched = await originalPasswordVerify(data);
      if (!pausedOnce) {
        pausedOnce = true;
        verifyEntered.resolve();
        await releaseVerify.promise;
      }
      return matched;
    };

    const newPassword = `${PASSWORD}-rotated`;
    try {
      const changePasswordPromise = getAuth().api.changePassword({
        body: {
          currentPassword: PASSWORD,
          newPassword,
          revokeOtherSessions: true,
        },
        headers: otherPreMfaHeaders,
        returnHeaders: true,
      });
      await verifyEntered.promise;

      const activation = await getAuth().api.verifyTOTP({
        body: { code: totp(secret) },
        headers: verificationHeaders,
        returnHeaders: true,
      });

      releaseVerify.resolve();
      await expect(changePasswordPromise).rejects.toMatchObject({
        status: "UNAUTHORIZED",
      });

      // The revoked request cannot change the password or revoke the verified session.
      expect(await activeSessionTokensFor(userId)).toHaveLength(1);
      await expectAllTeamActions(cookieHeaders(activation.headers), {
        allowed: true,
      });
      expect(await getActor(otherPreMfaHeaders)).toEqual({ kind: "visitor" });
      expect((await requestTeamOriginal(otherPreMfaHeaders)).status).toBe(401);

      const pending = await getAuth().api.signInEmail({
        body: { email, password: PASSWORD },
        returnHeaders: true,
      });
      expect(pending.response).toMatchObject({
        twoFactorRedirect: true,
        twoFactorMethods: ["totp"],
      });
      const verified = await getAuth().api.verifyTOTP({
        body: { code: totp(secret) },
        headers: cookieHeaders(pending.headers),
        returnHeaders: true,
      });
      await expectAllTeamActions(cookieHeaders(verified.headers), {
        allowed: true,
      });
    } finally {
      releaseVerify.resolve();
      authContext.password.verify = originalPasswordVerify;
    }
  });
});
