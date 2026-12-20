import { randomUUID } from "node:crypto";
import { closeDb } from "@ea/db";
import {
  type Action,
  authorize,
  GLOBAL_RESOURCE,
  getActor,
  getAuth,
  grantTeamRole,
  revokeTeamRole,
} from "@ea/identity";
import { afterAll, describe, expect, it } from "vitest";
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
