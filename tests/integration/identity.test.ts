import { randomUUID } from "node:crypto";
import { listAuditEvents } from "@ea/audit";
import { closeDb } from "@ea/db";
import {
  authorize,
  EmailNotVerifiedError,
  GLOBAL_RESOURCE,
  getActor,
  getAuth,
  grantTeamRole,
  InvalidValidUntilError,
  loadUserActorByEmail,
  pruneExpiredIdentityData,
  registerAccountDeletionCleanup,
  repairUsersWithoutMembership,
  revokeTeamRole,
  setAuthBackgroundTaskHandler,
  TeamRoleAlreadyGrantedError,
  UserNotFoundError,
} from "@ea/identity";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  closeSql,
  cookieHeaders,
  newEmail,
  PASSWORD,
  readOutbox,
  sql,
  totp,
  verificationTokenFor,
} from "./helpers.ts";

afterAll(async () => {
  await closeDb();
  await closeSql();
});

async function signUp(email = newEmail()) {
  const { user } = await getAuth().api.signUpEmail({
    body: { email, password: PASSWORD, name: "" },
  });
  return { email, userId: user.id };
}

async function signUpVerified() {
  const created = await signUp();
  await getAuth().api.verifyEmail({
    query: { token: verificationTokenFor(created.email) },
  });
  return created;
}

/** What a browser gets when it signs up. */
async function answer(email: string, ip: string) {
  const baseUrl = process.env.BETTER_AUTH_URL ?? "";
  const response = await getAuth().handler(
    new Request(new URL("/api/auth/sign-up/email", baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        // One client each: the limit of attempts is not what is compared.
        "x-envoy-external-address": ip,
      },
      body: JSON.stringify({
        email,
        password: PASSWORD,
        name: "Nombre ficticio",
        image: "https://example.test/imagen.png",
      }),
    }),
  );
  return {
    status: response.status,
    headers: [...response.headers],
    body: await response.text(),
  };
}

async function signIn(email: string) {
  const { headers } = await getAuth().api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  return cookieHeaders(headers);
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

async function insertMembership(
  userId: string,
  role: "student" | "team",
  overrides: {
    validFrom?: string;
    validUntil?: string;
    revokedAt?: string;
  } = {},
) {
  await sql().query(
    `INSERT INTO identity.membership
       (user_id, role, scope_type, valid_from, valid_until, revoked_at)
     VALUES ($1, $2, 'global', COALESCE($3::timestamptz, now() - interval '1 day'), $4, $5)`,
    [
      userId,
      role,
      overrides.validFrom ?? null,
      overrides.validUntil ?? null,
      overrides.revokedAt ?? null,
    ],
  );
}

const forbidden = { allowed: false, reason: "forbidden" };

describe("sign-up", () => {
  it("creates the user, a student membership and audit events without personal data", async () => {
    const { email, userId } = await signUp();

    const { rows: users } = await sql().query(
      "SELECT name, image, email_verified FROM identity.user WHERE id = $1",
      [userId],
    );
    expect(users).toEqual([{ name: "", image: null, email_verified: false }]);

    const { rows: memberships } = await sql().query(
      "SELECT role, scope_type, scope_id, valid_until, revoked_at, granted_by FROM identity.membership WHERE user_id = $1",
      [userId],
    );
    expect(memberships).toEqual([
      {
        role: "student",
        scope_type: "global",
        scope_id: null,
        valid_until: null,
        revoked_at: null,
        granted_by: null,
      },
    ]);

    const events = await auditRowsAbout(userId);
    expect(events.map((e) => e.action).sort()).toEqual([
      "membership.granted",
      "user.signed_up",
    ]);

    // No email anywhere in the audit trail, not only in this user's rows.
    const { rows: all } = await sql().query(
      "SELECT t::text AS row FROM audit.event t",
    );
    expect(all.length).toBeGreaterThan(0);
    for (const { row } of all) {
      expect(row).not.toContain("@");
      expect(row).not.toContain(email);
    }
  });

  it("rejects passwords shorter than 10 characters", async () => {
    await expect(
      getAuth().api.signUpEmail({
        body: { email: newEmail(), password: "short", name: "" },
      }),
    ).rejects.toThrow();
  });

  it("answers the same whatever the email", async () => {
    const pending = await signUp();
    const confirmed = await signUpVerified();
    const email = newEmail();
    const created = await answer(email, "198.51.100.61");
    expect(created).toMatchObject({ status: 200, body: '{"success":true}' });
    // It did create the account, and the email to confirm it was sent.
    expect(verificationTokenFor(email)).toBeTruthy();
    expect(await answer(pending.email, "198.51.100.62")).toEqual(created);
    expect(await answer(confirmed.email, "198.51.100.63")).toEqual(created);
  });

  it("answers the same to simultaneous sign-ups, but not to a failure", async () => {
    const email = newEmail();
    const failing = newEmail();
    const barrier = await sql().connect();
    // Accounts can be read but not created until the barrier ends.
    const blocked = async (count: number) => {
      let pids: number[] = [];
      await expect
        .poll(
          async () => {
            const { rows } = await sql().query<{ pid: number }>(
              `SELECT pid FROM pg_stat_activity
               WHERE datname = current_database() AND wait_event_type = 'Lock'
                 AND query ILIKE 'insert into "identity"."user"%'`,
            );
            pids = rows.map(({ pid }) => pid);
            return pids.length;
          },
          { timeout: 10_000 },
        )
        .toBe(count);
      return pids;
    };
    try {
      await barrier.query(
        'BEGIN; LOCK TABLE identity."user" IN SHARE ROW EXCLUSIVE MODE',
      );
      const failed = answer(failing, "198.51.100.64");
      for (const pid of await blocked(1))
        await sql().query("SELECT pg_cancel_backend($1)", [pid]);
      expect((await failed).status).toBe(500);

      const answers = Promise.all([
        answer(email, "198.51.100.65"),
        answer(email, "198.51.100.66"),
      ]);
      await blocked(2);
      await barrier.query("COMMIT");
      const [first, second] = await answers;
      expect(first).toMatchObject({ status: 200, body: '{"success":true}' });
      expect(second).toEqual(first);
    } finally {
      barrier.release(true);
    }
    const { rows } = await sql().query(
      `SELECT count(*)::int AS n FROM identity.user WHERE email = ANY($1)`,
      [[email, failing]],
    );
    expect(rows).toEqual([{ n: 1 }]);
    expect(readOutbox().filter((m) => m.to === email)).toHaveLength(1);
  });

  it("logs what went wrong without what was received", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { logger } = await getAuth().$context;
      logger.error("Invalid callbackURL: https://received.example.test/x");
      expect(log.mock.calls).toEqual([["[Better Auth] Invalid callbackURL"]]);
    } finally {
      log.mockRestore();
    }
  });

  it("logs a database failure of each access without personal data", async () => {
    const { email } = await signUpVerified();
    const headers = await signIn(email);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = async (
      permission: string,
      access: () => Promise<unknown>,
    ) => {
      log.mockClear();
      await sql().query(`REVOKE ${permission} FROM ea_app`);
      try {
        await expect(access()).rejects.toMatchObject({ statusCode: 500 });
      } finally {
        await sql().query(`GRANT ${permission} TO ea_app`);
      }
      const lines = log.mock.calls.map((values) => values.map(String).join());
      expect(lines).toContain(
        "[Better Auth] Authentication storage operation failed: DatabaseQueryError 42501",
      );
      expect(lines.join()).not.toContain(email);
    };
    try {
      await failing("INSERT ON identity.session", () => signIn(email));
      await failing("INSERT ON identity.verification", () =>
        getAuth().api.requestPasswordReset({ body: { email } }),
      );
      await failing("SELECT ON identity.session", () => getActor(headers));
      // What is not a failure of ours stays out of the log.
      log.mockClear();
      expect(await getActor(headers)).toMatchObject({ kind: "user" });
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it("sends the verification email through the file outbox, in Spanish", async () => {
    const { email } = await signUp();
    const messages = readOutbox().filter((m) => m.to === email);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.subject).toBe("Confirma tu correo electrónico");
    expect(messages[0]?.text).toContain("token=");
  });

  it("uses database rate limiting with proxy client IP headers", () => {
    expect(getAuth().options.rateLimit).toMatchObject({
      enabled: true,
      storage: "database",
    });
    expect(getAuth().options.advanced?.ipAddress?.ipAddressHeaders).toEqual([
      "x-envoy-external-address",
      "x-forwarded-for",
    ]);
  });
});

describe("rate limiting behind Container Apps proxy (S-01)", () => {
  const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

  async function postSignIn(
    email: string,
    password: string,
    headers: Record<string, string>,
  ) {
    return getAuth().handler(
      new Request(new URL("/api/auth/sign-in/email", baseUrl), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: baseUrl,
          ...headers,
        },
        body: JSON.stringify({ email, password }),
      }),
    );
  }

  it("keys rate limits by x-envoy-external-address, resists X-Forwarded-For spoofing, isolates clients and keeps sessions IP-free", async () => {
    await sql().query(
      "DELETE FROM identity.rate_limit WHERE key LIKE '198.51.100.%'",
    );
    const { email, userId } = await signUpVerified();
    const clientA = "198.51.100.10";
    const clientB = "198.51.100.20";

    // /sign-in/email allows 3 requests per 10 s per client IP. Rotating a
    // spoofed x-forwarded-for must not evade the bucket for clientA.
    for (let attempt = 1; attempt <= 3; attempt++) {
      const res = await postSignIn(email, "wrong-password", {
        "x-envoy-external-address": clientA,
        "x-forwarded-for": `192.0.2.${attempt}, ${clientA}`,
      });
      expect(res.status).not.toBe(429);
    }

    const blocked = await postSignIn(email, "wrong-password", {
      "x-envoy-external-address": clientA,
      "x-forwarded-for": `192.0.2.99, ${clientA}`,
    });
    expect(blocked.status).toBe(429);

    // Another client behind the same proxy still gets its own bucket and can
    // sign in, while session rows continue to store no IP or user agent.
    const otherClient = await postSignIn(email, PASSWORD, {
      "x-envoy-external-address": clientB,
      "x-forwarded-for": clientB,
      "user-agent": "S01-Test-Agent",
    });
    expect(otherClient.status).toBe(200);

    const { rows: rateRows } = await sql().query(
      "SELECT key, count FROM identity.rate_limit WHERE key LIKE '198.51.100.%' ORDER BY key",
    );
    expect(rateRows).toEqual([
      { key: `${clientA}|/sign-in/email`, count: 3 },
      { key: `${clientB}|/sign-in/email`, count: 1 },
    ]);

    const { rows: sessionRows } = await sql().query(
      "SELECT ip_address, user_agent FROM identity.session WHERE user_id = $1",
      [userId],
    );
    expect(sessionRows.length).toBeGreaterThanOrEqual(2);
    expect(
      sessionRows.every((r) => r.ip_address === null && r.user_agent === null),
    ).toBe(true);

    await sql().query(
      "DELETE FROM identity.rate_limit WHERE key LIKE '198.51.100.%'",
    );
  });
});

describe("profile fields", () => {
  it("cannot be written: no name and no image are collected", async () => {
    const { email, userId } = await signUpVerified();
    const { headers } = await getAuth().api.signInEmail({
      body: { email, password: PASSWORD },
      returnHeaders: true,
    });
    const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
    const session = cookieHeaders(headers);
    session.set("content-type", "application/json");
    session.set("origin", baseUrl);
    const response = await getAuth().handler(
      new Request(new URL("/api/auth/update-user", baseUrl), {
        method: "POST",
        headers: session,
        body: JSON.stringify({ name: "Nombre ficticio", image: "synthetic" }),
      }),
    );
    expect(response.status).toBe(404);
    const { rows } = await sql().query(
      'SELECT name, image FROM identity."user" WHERE id = $1',
      [userId],
    );
    expect(rows).toEqual([{ name: "", image: null }]);
  });
});

describe("sign-in", () => {
  it("is blocked before the email is verified", async () => {
    const { email } = await signUp();
    await expect(
      getAuth().api.signInEmail({ body: { email, password: PASSWORD } }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
    const { rows } = await sql().query(
      "SELECT count(*)::int AS n FROM identity.session s JOIN identity.user u ON u.id = s.user_id WHERE u.email = $1",
      [email],
    );
    expect(rows[0].n).toBe(0);
  });

  it("works after verification, stores no IP or user agent and audits session.created", async () => {
    const { email, userId } = await signUpVerified();
    await signIn(email);
    const { rows } = await sql().query(
      "SELECT ip_address, user_agent FROM identity.session WHERE user_id = $1",
      [userId],
    );
    // Verifying the email opens a session, and so does signing in.
    expect(rows).toHaveLength(2);
    expect(
      rows.every((r) => r.ip_address === null && r.user_agent === null),
    ).toBe(true);
    const events = await auditRowsAbout(userId);
    expect(events.map((e) => e.action)).toContain("session.created");
  });

  it("rejects a wrong password", async () => {
    const { email } = await signUpVerified();
    await expect(
      getAuth().api.signInEmail({
        body: { email, password: "not the password" },
      }),
    ).rejects.toThrow();
  });

  it("can change the password and revoke sessions using the application login", async () => {
    const { email, userId } = await signUpVerified();
    const headers = await signIn(email);
    const newPassword = "another test-only password";
    await getAuth().api.changePassword({
      headers,
      body: {
        currentPassword: PASSWORD,
        newPassword,
        revokeOtherSessions: true,
      },
    });
    expect(await getAuth().api.getSession({ headers })).toBeNull();
    const { user } = await getAuth().api.signInEmail({
      body: { email, password: newPassword },
    });
    expect(user.id).toBe(userId);
  });
});

describe("getActor", () => {
  it("returns a visitor without a session or with a bogus cookie", async () => {
    expect(await getActor(new Headers())).toEqual({ kind: "visitor" });
    expect(
      await getActor(
        new Headers({ cookie: "better-auth.session_token=bogus" }),
      ),
    ).toEqual({ kind: "visitor" });
  });

  it("returns the student, and the student area is open", async () => {
    const { email, userId } = await signUpVerified();
    const actor = await getActor(await signIn(email));
    expect(actor).toMatchObject({ kind: "user", userId, mfaEnabled: false });
    if (actor.kind !== "user") throw new Error("expected a user");
    expect(actor.memberships.map((m) => m.role)).toEqual(["student"]);
    expect(authorize(actor, "student.area.enter", GLOBAL_RESOURCE)).toEqual({
      allowed: true,
    });
    expect(authorize(actor, "team.backoffice.enter", GLOBAL_RESOURCE)).toEqual(
      forbidden,
    );
  });

  it("ignores expired, revoked and not-yet-valid memberships", async () => {
    const { email, userId } = await signUpVerified();
    await insertMembership(userId, "team", {
      validUntil: new Date(Date.now() - 3_600_000).toISOString(),
    });
    await insertMembership(userId, "team", {
      revokedAt: new Date().toISOString(),
    });
    await insertMembership(userId, "team", {
      validFrom: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const actor = await getActor(await signIn(email));
    if (actor.kind !== "user") throw new Error("expected a user");
    expect(actor.memberships.map((m) => m.role)).toEqual(["student"]);
    expect(authorize(actor, "team.backoffice.enter", GLOBAL_RESOURCE)).toEqual(
      forbidden,
    );
  });
});

describe("loadUserActorByEmail (M6-03b)", () => {
  it("returns the same actor as a signed-in session and grants nothing", async () => {
    const { email, userId } = await signUpVerified();
    const fromSession = await getActor(await signIn(email));
    const fromEmail = await loadUserActorByEmail(` ${email.toUpperCase()} `);
    expect(fromEmail).toEqual(fromSession);
    expect(fromEmail.userId).toBe(userId);
    expect(
      authorize(fromEmail, "team.backoffice.enter", GLOBAL_RESOURCE),
    ).toEqual(forbidden);
  });

  it("refuses unknown and unverified accounts", async () => {
    await expect(loadUserActorByEmail(newEmail())).rejects.toBeInstanceOf(
      UserNotFoundError,
    );
    const { email } = await signUp();
    await expect(loadUserActorByEmail(email)).rejects.toBeInstanceOf(
      EmailNotVerifiedError,
    );
  });
});

describe("team role administration", () => {
  it("grants and revokes the team role, with audit and without emails", async () => {
    const { email, userId } = await signUpVerified();
    const headers = await signIn(email);

    const granted = await grantTeamRole({ email: email.toUpperCase() });
    expect(granted.userId).toBe(userId);

    // Team membership alone is not enough: MFA is required.
    let actor = await getActor(headers);
    expect(authorize(actor, "team.backoffice.enter", GLOBAL_RESOURCE)).toEqual({
      allowed: false,
      reason: "mfa_required",
    });

    await sql().query(
      "UPDATE identity.user SET two_factor_enabled = true WHERE id = $1",
      [userId],
    );
    actor = await getActor(headers);
    expect(authorize(actor, "team.backoffice.enter", GLOBAL_RESOURCE)).toEqual({
      allowed: true,
    });

    expect(await revokeTeamRole({ email })).toEqual({ userId, revoked: 1 });
    actor = await getActor(headers);
    expect(authorize(actor, "team.backoffice.enter", GLOBAL_RESOURCE)).toEqual(
      forbidden,
    );
    // Revoking again changes nothing.
    expect(await revokeTeamRole({ email })).toEqual({ userId, revoked: 0 });

    const events = await listAuditEvents({
      subjectId: granted.membershipId,
      limit: 10,
    });
    expect(events.map((e) => e.action).sort()).toEqual([
      "membership.granted",
      "membership.revoked",
    ]);
    for (const row of await auditRowsAbout(userId)) {
      expect(JSON.stringify(row)).not.toContain("@");
    }
  });

  it("records who granted the role and until when", async () => {
    const admin = await signUpVerified();
    const target = await signUpVerified();
    const validUntil = new Date(Date.now() + 7 * 86_400_000);
    const { membershipId } = await grantTeamRole({
      email: target.email,
      grantedBy: admin.userId,
      validUntil,
    });
    const { rows } = await sql().query(
      "SELECT granted_by, valid_until FROM identity.membership WHERE id = $1",
      [membershipId],
    );
    expect(rows[0].granted_by).toBe(admin.userId);
    expect(rows[0].valid_until.getTime()).toBe(validUntil.getTime());
    const [event] = await listAuditEvents({
      subjectId: membershipId,
      limit: 1,
    });
    expect(event?.actorUserId).toBe(admin.userId);
  });

  it("refuses unknown users without leaving audit events", async () => {
    const before = await sql().query(
      "SELECT count(*)::int AS n FROM audit.event",
    );
    await expect(grantTeamRole({ email: newEmail() })).rejects.toBeInstanceOf(
      UserNotFoundError,
    );
    await expect(revokeTeamRole({ email: newEmail() })).rejects.toBeInstanceOf(
      UserNotFoundError,
    );
    const after = await sql().query(
      "SELECT count(*)::int AS n FROM audit.event",
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it("refuses users with an unverified email", async () => {
    const { email, userId } = await signUp();
    await expect(grantTeamRole({ email })).rejects.toBeInstanceOf(
      EmailNotVerifiedError,
    );
    const { rows } = await sql().query(
      "SELECT count(*)::int AS n FROM identity.membership WHERE user_id = $1 AND role = 'team'",
      [userId],
    );
    expect(rows[0].n).toBe(0);
  });

  it("refuses a second active team membership and a past validUntil", async () => {
    const { email } = await signUpVerified();
    await expect(
      grantTeamRole({ email, validUntil: new Date(Date.now() - 1000) }),
    ).rejects.toBeInstanceOf(InvalidValidUntilError);
    await grantTeamRole({ email });
    await expect(grantTeamRole({ email })).rejects.toBeInstanceOf(
      TeamRoleAlreadyGrantedError,
    );
  });

  it("does not put the email in error messages", async () => {
    const email = newEmail();
    await expect(grantTeamRole({ email })).rejects.toSatisfy(
      (e: Error) => !e.message.includes(email),
    );
  });
});

describe("database constraints", () => {
  it("require a scope id exactly for institution memberships", async () => {
    const { userId } = await signUp();
    await expect(
      sql().query(
        "INSERT INTO identity.membership (user_id, role, scope_type) VALUES ($1, 'student', 'institution')",
        [userId],
      ),
    ).rejects.toThrow();
    await expect(
      sql().query(
        "INSERT INTO identity.membership (user_id, role, scope_type, scope_id) VALUES ($1, 'student', 'global', 'x')",
        [userId],
      ),
    ).rejects.toThrow();
  });
});

describe("two-factor audit", () => {
  it("audits mfa.enabled and mfa.disabled with ids only", async () => {
    const { email, userId } = await signUpVerified();
    const firstHeaders = await signIn(email);

    const { totpURI } = await getAuth().api.enableTwoFactor({
      body: { password: PASSWORD },
      headers: firstHeaders,
    });
    const secret = new URL(totpURI).searchParams.get("secret");
    if (!secret) throw new Error("no secret in the TOTP URI");
    // Enabling 2FA replaces the session: continue with the new cookie.
    const verified = await getAuth().api.verifyTOTP({
      body: { code: totp(secret) },
      headers: firstHeaders,
      returnHeaders: true,
    });
    const headers = cookieHeaders(verified.headers);

    const actor = await getActor(headers);
    expect(actor).toMatchObject({ kind: "user", mfaEnabled: true });

    await getAuth().api.disableTwoFactor({
      body: { password: PASSWORD },
      headers,
    });

    const events = await auditRowsAbout(userId);
    const actions = events.map((e) => e.action);
    expect(actions).toContain("mfa.enabled");
    expect(actions).toContain("mfa.disabled");
    for (const e of events) expect(JSON.stringify(e)).not.toContain("@");
  });

  it("rejects the two-factor OTP method and leaves MFA disabled (S-04)", async () => {
    const { email, userId } = await signUpVerified();
    await grantTeamRole({ email });
    const headers = await signIn(email);

    await expect(
      getAuth().api.enableTwoFactor({
        body: { password: PASSWORD, method: "otp" },
        headers,
      }),
    ).rejects.toMatchObject({
      status: "BAD_REQUEST",
      body: { code: "OTP_NOT_CONFIGURED" },
    });

    await expect(
      getAuth().api.sendTwoFactorOTP({ headers }),
    ).rejects.toMatchObject({
      status: "BAD_REQUEST",
      body: { code: "OTP_NOT_CONFIGURED" },
    });

    await expect(
      getAuth().api.verifyTwoFactorOTP({
        body: { code: "000000" },
        headers,
      }),
    ).rejects.toMatchObject({
      status: "BAD_REQUEST",
      body: { code: "OTP_NOT_CONFIGURED" },
    });

    const actor = await getActor(headers);
    expect(actor).toMatchObject({ kind: "user", userId, mfaEnabled: false });
    expect(authorize(actor, "team.backoffice.enter", GLOBAL_RESOURCE)).toEqual({
      allowed: false,
      reason: "mfa_required",
    });

    const events = await auditRowsAbout(userId);
    expect(events.map((e) => e.action)).not.toContain("mfa.enabled");
  });

  it("regenerates backup codes, invalidates previous ones, rejects invalid requests and audits without secrets (S-06)", async () => {
    const { email, userId } = await signUpVerified();
    const firstHeaders = await signIn(email);

    const enabled = await getAuth().api.enableTwoFactor({
      body: { password: PASSWORD, method: "totp" },
      headers: firstHeaders,
    });
    if (!("totpURI" in enabled)) {
      throw new Error("expected TOTP enrollment payload");
    }
    const initialBackupCodes = enabled.backupCodes;
    expect(initialBackupCodes.length).toBeGreaterThan(0);

    const secret = new URL(enabled.totpURI).searchParams.get("secret");
    if (!secret) throw new Error("no secret in the TOTP URI");
    const verified = await getAuth().api.verifyTOTP({
      body: { code: totp(secret) },
      headers: firstHeaders,
      returnHeaders: true,
    });
    const headers = cookieHeaders(verified.headers);

    // Negative cases: wrong password, unauthenticated and 2FA-disabled accounts.
    await expect(
      getAuth().api.generateBackupCodes({
        body: { password: "wrong-password" },
        headers,
      }),
    ).rejects.toThrow();

    await expect(
      getAuth().api.generateBackupCodes({
        body: { password: PASSWORD },
        headers: new Headers(),
      }),
    ).rejects.toThrow();

    const withoutMfa = await signUpVerified();
    const withoutMfaHeaders = await signIn(withoutMfa.email);
    await expect(
      getAuth().api.generateBackupCodes({
        body: { password: PASSWORD },
        headers: withoutMfaHeaders,
      }),
    ).rejects.toThrow();

    expect((await auditRowsAbout(userId)).map((e) => e.action)).not.toContain(
      "mfa.backup_codes_regenerated",
    );
    expect(
      (await auditRowsAbout(withoutMfa.userId)).map((e) => e.action),
    ).not.toContain("mfa.backup_codes_regenerated");

    // Positive case: regenerate backup codes with the valid password.
    const regenerated = await getAuth().api.generateBackupCodes({
      body: { password: PASSWORD },
      headers,
    });
    expect(regenerated.status).toBe(true);
    expect(regenerated.backupCodes.length).toBeGreaterThan(0);

    const oldCode = initialBackupCodes[0];
    const newCode = regenerated.backupCodes[0];
    if (!oldCode || !newCode) {
      throw new Error("expected non-empty backup codes");
    }
    expect(regenerated.backupCodes).not.toContain(oldCode);

    // Start a fresh 2FA sign-in: old backup code must be rejected, new code accepted.
    const pendingTwoFactor = await getAuth().api.signInEmail({
      body: { email, password: PASSWORD },
      returnHeaders: true,
    });
    const twoFactorHeaders = cookieHeaders(pendingTwoFactor.headers);

    await expect(
      getAuth().api.verifyBackupCode({
        body: { code: oldCode },
        headers: twoFactorHeaders,
      }),
    ).rejects.toThrow();

    const backupVerified = await getAuth().api.verifyBackupCode({
      body: { code: newCode },
      headers: twoFactorHeaders,
      returnHeaders: true,
    });
    const sessionAfterBackup = cookieHeaders(backupVerified.headers);
    expect(await getActor(sessionAfterBackup)).toMatchObject({
      kind: "user",
      userId,
      mfaEnabled: true,
    });

    // Audit trail records the regeneration with ids only (never emails or codes).
    const events = await auditRowsAbout(userId);
    const regenEvents = events.filter(
      (e) => e.action === "mfa.backup_codes_regenerated",
    );
    expect(regenEvents).toHaveLength(1);
    expect(regenEvents[0]).toMatchObject({
      actor_user_id: userId,
      subject_type: "user",
      subject_id: userId,
    });
    for (const e of events) {
      const serialized = JSON.stringify(e);
      expect(serialized).not.toContain("@");
      expect(serialized).not.toContain(email);
      for (const code of [...initialBackupCodes, ...regenerated.backupCodes]) {
        expect(serialized).not.toContain(code);
      }
    }
  });
});

describe("atomic sign-up and missing-membership repair (S-08)", () => {
  it("repairs an unverified user left without a membership on email verification auto sign-in", async () => {
    const { email, userId } = await signUp();
    // Simulate a crash after Better Auth created the user row and before the
    // initial student membership was persisted.
    await sql().query("DELETE FROM identity.membership WHERE user_id = $1", [
      userId,
    ]);

    const verified = await getAuth().api.verifyEmail({
      query: { token: verificationTokenFor(email) },
      returnHeaders: true,
    });
    const headers = cookieHeaders(verified.headers);

    const { rows: memberships } = await sql().query(
      "SELECT role, scope_type, revoked_at FROM identity.membership WHERE user_id = $1",
      [userId],
    );
    expect(memberships).toEqual([
      { role: "student", scope_type: "global", revoked_at: null },
    ]);

    const actor = await getActor(headers);
    expect(authorize(actor, "student.area.enter", GLOBAL_RESOURCE)).toEqual({
      allowed: true,
    });

    const events = await auditRowsAbout(userId);
    const repairedEvents = events.filter(
      (e) =>
        e.action === "membership.granted" &&
        JSON.parse(e.metadata).repaired === true,
    );
    expect(repairedEvents).toHaveLength(1);
    for (const e of events) {
      expect(JSON.stringify(e)).not.toContain("@");
      expect(JSON.stringify(e)).not.toContain(email);
    }

    // Signing in again must not create a duplicate student membership.
    await signIn(email);
    const { rows: afterSecondSignIn } = await sql().query(
      "SELECT id FROM identity.membership WHERE user_id = $1",
      [userId],
    );
    expect(afterSecondSignIn).toHaveLength(1);
  });

  it("repairs a verified user left without a membership on sign-in", async () => {
    const { email, userId } = await signUpVerified();
    await sql().query("DELETE FROM identity.membership WHERE user_id = $1", [
      userId,
    ]);

    const headers = await signIn(email);
    const actor = await getActor(headers);
    expect(authorize(actor, "student.area.enter", GLOBAL_RESOURCE)).toEqual({
      allowed: true,
    });

    const { rows: memberships } = await sql().query(
      "SELECT role, scope_type, revoked_at FROM identity.membership WHERE user_id = $1",
      [userId],
    );
    expect(memberships).toEqual([
      { role: "student", scope_type: "global", revoked_at: null },
    ]);
  });

  it("repairs orphaned users via repairUsersWithoutMembership idempotently and safely under concurrency", async () => {
    const unverifiedOrphan = await signUp();
    const verifiedOrphan = await signUpVerified();
    await sql().query("DELETE FROM identity.membership WHERE user_id = $1", [
      unverifiedOrphan.userId,
    ]);
    await sql().query("DELETE FROM identity.membership WHERE user_id = $1", [
      verifiedOrphan.userId,
    ]);

    const [runA, runB] = await Promise.all([
      repairUsersWithoutMembership(),
      repairUsersWithoutMembership(),
    ]);
    const combined = [...runA, ...runB].filter(
      (item) =>
        item.userId === unverifiedOrphan.userId ||
        item.userId === verifiedOrphan.userId,
    );
    expect(combined.map((item) => item.userId).sort()).toEqual(
      [unverifiedOrphan.userId, verifiedOrphan.userId].sort(),
    );
    expect(JSON.stringify(combined)).not.toContain("@");

    for (const orphan of [unverifiedOrphan, verifiedOrphan]) {
      const { rows } = await sql().query(
        "SELECT role, scope_type, revoked_at FROM identity.membership WHERE user_id = $1",
        [orphan.userId],
      );
      expect(rows).toEqual([
        { role: "student", scope_type: "global", revoked_at: null },
      ]);
      const events = await auditRowsAbout(orphan.userId);
      const repairedEvents = events.filter(
        (e) =>
          e.action === "membership.granted" &&
          JSON.parse(e.metadata).repaired === true,
      );
      expect(repairedEvents).toHaveLength(1);
    }

    // Running again is a no-op.
    expect(await repairUsersWithoutMembership()).toEqual([]);
  });

  it("never resurrects revoked, expired or future memberships on sign-in or batch repair", async () => {
    const revoked = await signUpVerified();
    await sql().query(
      "UPDATE identity.membership SET revoked_at = now() WHERE user_id = $1",
      [revoked.userId],
    );

    const expired = await signUpVerified();
    await sql().query(
      "UPDATE identity.membership SET valid_from = now() - interval '2 days', valid_until = now() - interval '1 day' WHERE user_id = $1",
      [expired.userId],
    );

    const future = await signUpVerified();
    await sql().query(
      "UPDATE identity.membership SET valid_from = now() + interval '1 day' WHERE user_id = $1",
      [future.userId],
    );

    for (const account of [revoked, expired, future]) {
      const headers = await signIn(account.email);
      const actor = await getActor(headers);
      expect(authorize(actor, "student.area.enter", GLOBAL_RESOURCE)).toEqual(
        forbidden,
      );

      const { rows } = await sql().query(
        "SELECT id FROM identity.membership WHERE user_id = $1",
        [account.userId],
      );
      expect(rows).toHaveLength(1);
    }

    const repaired = await repairUsersWithoutMembership();
    const repairedIds = new Set(repaired.map((item) => item.userId));
    expect(repairedIds.has(revoked.userId)).toBe(false);
    expect(repairedIds.has(expired.userId)).toBe(false);
    expect(repairedIds.has(future.userId)).toBe(false);
  });
});

describe("password recovery (S-05)", () => {
  function resetTokenFor(email: string): string {
    const messages = readOutbox().filter(
      (m) => m.to === email && m.subject === "Restablece tu contraseña",
    );
    const last = messages.at(-1);
    if (!last) throw new Error("no password reset email in the outbox");
    const match = last.text.match(/\/reset-password\/([^?\s]+)/);
    if (!match?.[1]) throw new Error("no reset token in the email");
    return match[1];
  }

  it("responds identically for unknown emails without sending mail", async () => {
    const unknown = newEmail();
    const res = await getAuth().api.requestPasswordReset({
      body: { email: unknown, redirectTo: "/restablecer-contrasena" },
    });
    expect(res.status).toBe(true);
    expect(readOutbox().filter((m) => m.to === unknown)).toHaveLength(0);
  });

  it("resets the password, revokes existing sessions, rejects token reuse and audits without secrets", async () => {
    const { email, userId } = await signUpVerified();
    const oldSessionHeaders = await signIn(email);
    expect(await getActor(oldSessionHeaders)).toMatchObject({
      kind: "user",
      userId,
    });

    const req = await getAuth().api.requestPasswordReset({
      body: { email, redirectTo: "/restablecer-contrasena" },
    });
    expect(req.status).toBe(true);

    const token = resetTokenFor(email);
    const newPassword = "new horse battery staple";

    // Negative cases: short password and unknown token.
    await expect(
      getAuth().api.resetPassword({
        body: { token, newPassword: "short" },
      }),
    ).rejects.toThrow();

    await expect(
      getAuth().api.resetPassword({
        body: { token: "bogus-reset-token", newPassword },
      }),
    ).rejects.toThrow();

    expect((await auditRowsAbout(userId)).map((e) => e.action)).not.toContain(
      "password.reset",
    );

    // Positive case: reset succeeds with the valid token and new password.
    const reset = await getAuth().api.resetPassword({
      body: { token, newPassword },
    });
    expect(reset.status).toBe(true);

    // Existing sessions must be revoked on password reset.
    expect(await getActor(oldSessionHeaders)).toEqual({ kind: "visitor" });

    // Old password no longer works; new password does.
    await expect(
      getAuth().api.signInEmail({ body: { email, password: PASSWORD } }),
    ).rejects.toThrow();

    const signedIn = await getAuth().api.signInEmail({
      body: { email, password: newPassword },
      returnHeaders: true,
    });
    expect(await getActor(cookieHeaders(signedIn.headers))).toMatchObject({
      kind: "user",
      userId,
    });

    // Token is single-use.
    await expect(
      getAuth().api.resetPassword({
        body: { token, newPassword: "another valid password" },
      }),
    ).rejects.toThrow();

    // Audit trail records password.reset with ids only (never emails, tokens or passwords).
    const events = await auditRowsAbout(userId);
    const resetEvents = events.filter((e) => e.action === "password.reset");
    expect(resetEvents).toHaveLength(1);
    expect(resetEvents[0]).toMatchObject({
      actor_user_id: userId,
      subject_type: "user",
      subject_id: userId,
    });
    for (const e of events) {
      const serialized = JSON.stringify(e);
      expect(serialized).not.toContain("@");
      expect(serialized).not.toContain(email);
      expect(serialized).not.toContain(token);
      expect(serialized).not.toContain(newPassword);
    }
  });

  it("does not bypass email verification after an unverified account resets its password", async () => {
    const { email } = await signUp();
    await getAuth().api.requestPasswordReset({
      body: { email, redirectTo: "/restablecer-contrasena" },
    });
    const token = resetTokenFor(email);
    const newPassword = "unverified new password";

    await getAuth().api.resetPassword({
      body: { token, newPassword },
    });

    await expect(
      getAuth().api.signInEmail({ body: { email, password: newPassword } }),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
  });

  it("dispatches the reset email through the registered background task handler without blocking the response", async () => {
    const { email } = await signUpVerified();
    const scheduled: Promise<unknown>[] = [];
    setAuthBackgroundTaskHandler((task) => {
      scheduled.push(task);
    });
    try {
      const res = await getAuth().api.requestPasswordReset({
        body: { email, redirectTo: "/restablecer-contrasena" },
      });
      expect(res.status).toBe(true);
      expect(scheduled.length).toBeGreaterThanOrEqual(1);
      await Promise.all(scheduled);
      expect(resetTokenFor(email)).toBeTruthy();
    } finally {
      setAuthBackgroundTaskHandler(undefined);
    }
  });

  it("keeps two-factor authentication required and opens no session after resetting a team account password", async () => {
    const { email, userId } = await signUpVerified();
    await grantTeamRole({ email });
    const initialHeaders = await signIn(email);

    const enabled = await getAuth().api.enableTwoFactor({
      body: { password: PASSWORD, method: "totp" },
      headers: initialHeaders,
    });
    if (!("totpURI" in enabled)) {
      throw new Error("expected TOTP enrollment payload");
    }
    const secret = new URL(enabled.totpURI).searchParams.get("secret");
    if (!secret) throw new Error("no secret in the TOTP URI");

    const verified = await getAuth().api.verifyTOTP({
      body: { code: totp(secret) },
      headers: initialHeaders,
      returnHeaders: true,
    });
    const mfaHeaders = cookieHeaders(verified.headers);
    const beforeReset = await getActor(mfaHeaders);
    expect(beforeReset).toMatchObject({
      kind: "user",
      userId,
      mfaEnabled: true,
    });
    expect(
      authorize(beforeReset, "team.backoffice.enter", GLOBAL_RESOURCE),
    ).toEqual({ allowed: true });

    await getAuth().api.requestPasswordReset({
      body: { email, redirectTo: "/restablecer-contrasena" },
    });
    const token = resetTokenFor(email);
    const newPassword = "team new horse battery staple";

    const reset = await getAuth().api.resetPassword({
      body: { token, newPassword },
      returnHeaders: true,
    });
    expect(reset.response.status).toBe(true);

    // Resetting must revoke old sessions, never open a new session, and keep 2FA enabled.
    expect(await getActor(mfaHeaders)).toEqual({ kind: "visitor" });
    expect(await getActor(cookieHeaders(reset.headers))).toEqual({
      kind: "visitor",
    });

    const { rows: users } = await sql().query(
      "SELECT two_factor_enabled FROM identity.user WHERE id = $1",
      [userId],
    );
    expect(users).toEqual([{ two_factor_enabled: true }]);

    // Signing in with the new password must still require the second factor.
    const pending = await getAuth().api.signInEmail({
      body: { email, password: newPassword },
      returnHeaders: true,
    });
    expect(pending.response).toMatchObject({ twoFactorRedirect: true });
    const pendingHeaders = cookieHeaders(pending.headers);
    const pendingActor = await getActor(pendingHeaders);
    expect(pendingActor).toEqual({ kind: "visitor" });
    expect(
      authorize(pendingActor, "team.backoffice.enter", GLOBAL_RESOURCE),
    ).toEqual({ allowed: false, reason: "unauthenticated" });

    // Only after completing TOTP does the team account get a session again.
    const secondFactor = await getAuth().api.verifyTOTP({
      body: { code: totp(secret, Date.now() + 30_000) },
      headers: pendingHeaders,
      returnHeaders: true,
    });
    const afterReset = await getActor(cookieHeaders(secondFactor.headers));
    expect(afterReset).toMatchObject({
      kind: "user",
      userId,
      mfaEnabled: true,
    });
    expect(
      authorize(afterReset, "team.backoffice.enter", GLOBAL_RESOURCE),
    ).toEqual({ allowed: true });
  });

  it("rejects an expired reset token without changing the password or auditing password.reset", async () => {
    const { email, userId } = await signUpVerified();
    const existingHeaders = await signIn(email);

    await getAuth().api.requestPasswordReset({
      body: { email, redirectTo: "/restablecer-contrasena" },
    });
    const token = resetTokenFor(email);
    const newPassword = "expired token new password";

    const { rowCount } = await sql().query(
      "UPDATE identity.verification SET expires_at = now() - interval '1 minute' WHERE identifier = $1",
      [`reset-password:${token}`],
    );
    expect(rowCount).toBe(1);

    await expect(
      getAuth().api.resetPassword({
        body: { token, newPassword },
      }),
    ).rejects.toThrow();

    // Password unchanged, existing session still active, and no password.reset audit row.
    await expect(
      getAuth().api.signInEmail({ body: { email, password: newPassword } }),
    ).rejects.toThrow();
    await expect(
      getAuth().api.signInEmail({ body: { email, password: PASSWORD } }),
    ).resolves.toBeDefined();
    expect(await getActor(existingHeaders)).toMatchObject({
      kind: "user",
      userId,
    });
    expect((await auditRowsAbout(userId)).map((e) => e.action)).not.toContain(
      "password.reset",
    );
  });
});

describe("account deletion and retention cleanup (S-07)", () => {
  it("deletes user, sessions, memberships, 2FA and pending verifications on request while leaving control users intact and audit.event free of personal data or IPs", async () => {
    const { email, userId } = await signUpVerified();
    await grantTeamRole({ email });
    const firstHeaders = await signIn(email);

    // Control user whose rows (including pending verification) must remain intact.
    const control = await signUpVerified();
    const controlHeaders = await signIn(control.email);
    const controlTokenId = `pending-control-${control.userId}`;
    await sql().query(
      `INSERT INTO identity.verification (id, identifier, value, expires_at)
       VALUES ($1, $2, $3, now() + interval '1 hour')`,
      [controlTokenId, `reset-password:${controlTokenId}`, control.userId],
    );

    const enabled = await getAuth().api.enableTwoFactor({
      body: { password: PASSWORD, method: "totp" },
      headers: firstHeaders,
    });
    if (!("totpURI" in enabled)) {
      throw new Error("expected TOTP enrollment payload");
    }
    const secret = new URL(enabled.totpURI).searchParams.get("secret");
    if (!secret) throw new Error("no secret in the TOTP URI");
    const verified = await getAuth().api.verifyTOTP({
      body: { code: totp(secret) },
      headers: firstHeaders,
      returnHeaders: true,
    });
    const headers = cookieHeaders(verified.headers);
    const syntheticIp = "203.0.113.77";
    headers.set("x-envoy-external-address", syntheticIp);

    // Insert a pending verification token linked to this userId.
    const pendingTokenId = `pending-${userId}`;
    await sql().query(
      `INSERT INTO identity.verification (id, identifier, value, expires_at)
       VALUES ($1, $2, $3, now() + interval '1 hour')`,
      [pendingTokenId, `reset-password:${pendingTokenId}`, userId],
    );

    // Negative cases: unauthenticated, missing password (even on fresh session) and wrong password.
    await expect(
      getAuth().api.deleteUser({
        body: { password: PASSWORD },
        headers: new Headers(),
      }),
    ).rejects.toThrow();

    await expect(
      getAuth().api.deleteUser({
        body: {},
        headers,
      }),
    ).rejects.toMatchObject({
      status: "BAD_REQUEST",
      body: { code: "PASSWORD_REQUIRED" },
    });

    await expect(
      getAuth().api.deleteUser({
        body: { password: "wrong-password" },
        headers,
      }),
    ).rejects.toThrow();

    expect((await auditRowsAbout(userId)).map((e) => e.action)).not.toContain(
      "user.deleted",
    );

    const beforeAuditCount = (
      await sql().query("SELECT count(*)::int AS n FROM audit.event")
    ).rows[0].n;

    // Positive case: delete account with valid password.
    const deleted = await getAuth().api.deleteUser({
      body: { password: PASSWORD },
      headers,
      returnHeaders: true,
    });
    expect(deleted.response.success).toBe(true);

    // Every identity table referencing the deleted user is completely cleaned up
    // (including memberships, so S-08 repair can never recreate access).
    for (const [table, column] of [
      ["identity.user", "id"],
      ["identity.session", "user_id"],
      ["identity.account", "user_id"],
      ["identity.two_factor", "user_id"],
      ["identity.membership", "user_id"],
      ["identity.verification", "value"],
    ] as const) {
      const { rows } = await sql().query(
        `SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`,
        [userId],
      );
      expect(rows[0].n, `${table} should have 0 rows`).toBe(0);
    }

    // Control user and its pending verification remain completely intact.
    expect(await getActor(controlHeaders)).toMatchObject({
      kind: "user",
      userId: control.userId,
    });
    const { rows: controlVer } = await sql().query(
      "SELECT count(*)::int AS n FROM identity.verification WHERE id = $1",
      [controlTokenId],
    );
    expect(controlVer[0].n).toBe(1);

    // Old session cookie no longer authenticates; sign-in with old credentials fails.
    expect(await getActor(headers)).toEqual({ kind: "visitor" });
    await expect(
      getAuth().api.signInEmail({ body: { email, password: PASSWORD } }),
    ).rejects.toThrow();

    // Audit trail is never deleted (it gained user.deleted), and after deleting
    // the account nothing anywhere in audit.event identifies the person or IP.
    const afterAuditCount = (
      await sql().query("SELECT count(*)::int AS n FROM audit.event")
    ).rows[0].n;
    expect(afterAuditCount).toBeGreaterThanOrEqual(beforeAuditCount + 1);

    const userEvents = await auditRowsAbout(userId);
    expect(userEvents.map((e) => e.action)).toContain("user.deleted");

    const { rows: allAuditRows } = await sql().query(
      "SELECT t::text AS row FROM audit.event t",
    );
    for (const { row } of allAuditRows) {
      expect(row).not.toContain("@");
      expect(row).not.toContain(email);
      expect(row).not.toContain(PASSWORD);
      expect(row).not.toContain(secret);
      expect(row).not.toContain(syntheticIp);
    }
  });

  it("prunes expired sessions, expired verifications and stale rate limits idempotently without touching active rows or audit.event", async () => {
    const { userId } = await signUpVerified();
    const tag = `s07-${userId}`;
    const now = new Date();
    const staleMs = now.getTime() - 48 * 60 * 60 * 1000;
    const freshMs = now.getTime() - 60 * 1000;

    await sql().query(
      `INSERT INTO identity.session (id, token, user_id, expires_at, updated_at)
       VALUES ($1, $1, $3, now() - interval '2 hours', now()),
              ($2, $2, $3, now() + interval '2 hours', now())`,
      [`${tag}-exp-sess`, `${tag}-act-sess`, userId],
    );
    await sql().query(
      `INSERT INTO identity.verification (id, identifier, value, expires_at)
       VALUES ($1, $1, 'expired', now() - interval '2 hours'),
              ($2, $2, 'active', now() + interval '2 hours')`,
      [`${tag}-exp-ver`, `${tag}-act-ver`],
    );
    await sql().query(
      `INSERT INTO identity.rate_limit (id, key, count, last_request)
       VALUES ($1, $1, 3, $3),
              ($2, $2, 1, $4)`,
      [`${tag}-stale-rl`, `${tag}-fresh-rl`, staleMs, freshMs],
    );

    const auditBefore = (
      await sql().query("SELECT count(*)::int AS n FROM audit.event")
    ).rows[0].n;

    const first = await pruneExpiredIdentityData({ now });
    expect(first.deletedSessions).toBeGreaterThanOrEqual(1);
    expect(first.deletedVerifications).toBeGreaterThanOrEqual(1);
    expect(first.deletedRateLimits).toBeGreaterThanOrEqual(1);

    // Expired/stale rows are gone; active/fresh rows remain untouched.
    const checkIds = async (table: string, ids: string[]) => {
      const { rows } = await sql().query(
        `SELECT id FROM ${table} WHERE id = ANY($1::text[])`,
        [ids],
      );
      return rows.map((r: { id: string }) => r.id);
    };

    expect(
      await checkIds("identity.session", [
        `${tag}-exp-sess`,
        `${tag}-act-sess`,
      ]),
    ).toEqual([`${tag}-act-sess`]);
    expect(
      await checkIds("identity.verification", [
        `${tag}-exp-ver`,
        `${tag}-act-ver`,
      ]),
    ).toEqual([`${tag}-act-ver`]);
    expect(
      await checkIds("identity.rate_limit", [
        `${tag}-stale-rl`,
        `${tag}-fresh-rl`,
      ]),
    ).toEqual([`${tag}-fresh-rl`]);

    // Second run is idempotent and audit.event is untouched.
    const second = await pruneExpiredIdentityData({ now });
    expect(second).toEqual({
      deletedSessions: 0,
      deletedVerifications: 0,
      deletedRateLimits: 0,
    });
    const auditAfter = (
      await sql().query("SELECT count(*)::int AS n FROM audit.event")
    ).rows[0].n;
    expect(auditAfter).toBe(auditBefore);

    // Clean up our synthetic active fixtures.
    await sql().query("DELETE FROM identity.session WHERE id = $1", [
      `${tag}-act-sess`,
    ]);
    await sql().query("DELETE FROM identity.verification WHERE id = $1", [
      `${tag}-act-ver`,
    ]);
    await sql().query("DELETE FROM identity.rate_limit WHERE id = $1", [
      `${tag}-fresh-rl`,
    ]);
  });
});

describe("public brand name and legacy 2FA continuity (S-24, MA-05)", () => {
  function resetAuthForEnvChange(): void {
    setAuthBackgroundTaskHandler((task) => {
      void task;
    });
    setAuthBackgroundTaskHandler(undefined);
  }

  async function withAppName<T>(
    value: string | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    const previous = process.env.APP_NAME;
    if (value === undefined) {
      delete process.env.APP_NAME;
    } else {
      process.env.APP_NAME = value;
    }
    resetAuthForEnvChange();
    try {
      return await fn();
    } finally {
      if (previous === undefined) {
        delete process.env.APP_NAME;
      } else {
        process.env.APP_NAME = previous;
      }
      resetAuthForEnvChange();
    }
  }

  function latestOutboxMessage(email: string, subject: string) {
    const message = readOutbox()
      .filter((m) => m.to === email && m.subject === subject)
      .at(-1);
    if (!message) {
      throw new Error(`no outbox message with subject "${subject}"`);
    }
    return message;
  }

  function resetTokenFromMessage(text: string): string {
    const match = text.match(/\/reset-password\/([^?\s]+)/);
    if (!match?.[1]) throw new Error("no reset token in the email");
    return match[1];
  }

  it("uses Erasmust by default in activation emails, recovery emails and new TOTP enrollments", async () => {
    await withAppName(undefined, async () => {
      const { email, userId } = await signUp();

      const activation = latestOutboxMessage(
        email,
        "Confirma tu correo electrónico",
      );
      expect(activation.text).toContain("Para activar tu cuenta en Erasmust,");
      expect(activation.text).not.toContain("Erasmus Academic");

      await getAuth().api.verifyEmail({
        query: { token: verificationTokenFor(email) },
      });
      const firstHeaders = await signIn(email);

      const enabled = await getAuth().api.enableTwoFactor({
        body: { password: PASSWORD, method: "totp" },
        headers: firstHeaders,
      });
      if (!("totpURI" in enabled)) {
        throw new Error("expected TOTP enrollment payload");
      }
      const totpUrl = new URL(enabled.totpURI);
      expect(totpUrl.searchParams.get("issuer")).toBe("Erasmust");
      expect(decodeURIComponent(totpUrl.pathname)).toMatch(/^\/Erasmust:/);
      expect(enabled.totpURI).not.toContain("Erasmus Academic");

      const secret = totpUrl.searchParams.get("secret");
      if (!secret) throw new Error("no secret in the TOTP URI");
      const verified = await getAuth().api.verifyTOTP({
        body: { code: totp(secret) },
        headers: firstHeaders,
        returnHeaders: true,
      });
      const mfaHeaders = cookieHeaders(verified.headers);
      expect(await getActor(mfaHeaders)).toMatchObject({
        kind: "user",
        userId,
        mfaEnabled: true,
      });

      await getAuth().api.requestPasswordReset({
        body: { email, redirectTo: "/restablecer-contrasena" },
      });
      const recovery = latestOutboxMessage(email, "Restablece tu contraseña");
      expect(recovery.text).toContain("tu cuenta en Erasmust.");
      expect(recovery.text).not.toContain("Erasmus Academic");

      const newPassword = "erasmust brand recovery password";
      await getAuth().api.resetPassword({
        body: { token: resetTokenFromMessage(recovery.text), newPassword },
      });
      expect(await getActor(mfaHeaders)).toEqual({ kind: "visitor" });

      const pending = await getAuth().api.signInEmail({
        body: { email, password: newPassword },
        returnHeaders: true,
      });
      expect(pending.response).toMatchObject({ twoFactorRedirect: true });
      const secondFactor = await getAuth().api.verifyTOTP({
        body: { code: totp(secret, Date.now() + 30_000) },
        headers: cookieHeaders(pending.headers),
        returnHeaders: true,
      });
      expect(await getActor(cookieHeaders(secondFactor.headers))).toMatchObject(
        {
          kind: "user",
          userId,
          mfaEnabled: true,
        },
      );
    });
  });

  it("normalizes inherited APP_NAME while preserving the (pruebas) suffix in emails and new TOTP issuers", async () => {
    await withAppName("Erasmus Academic (pruebas)", async () => {
      const { email, userId } = await signUp();

      const activation = latestOutboxMessage(
        email,
        "Confirma tu correo electrónico",
      );
      expect(activation.text).toContain(
        "Para activar tu cuenta en Erasmust (pruebas),",
      );
      expect(activation.text).not.toContain("Erasmus Academic");

      await getAuth().api.verifyEmail({
        query: { token: verificationTokenFor(email) },
      });
      const headers = await signIn(email);

      const enabled = await getAuth().api.enableTwoFactor({
        body: { password: PASSWORD, method: "totp" },
        headers,
      });
      if (!("totpURI" in enabled)) {
        throw new Error("expected TOTP enrollment payload");
      }
      const totpUrl = new URL(enabled.totpURI);
      expect(totpUrl.searchParams.get("issuer")).toBe("Erasmust (pruebas)");
      expect(decodeURIComponent(totpUrl.pathname)).toMatch(
        /^\/Erasmust \(pruebas\):/,
      );
      expect(enabled.totpURI).not.toContain("Erasmus Academic");

      const secret = totpUrl.searchParams.get("secret");
      if (!secret) throw new Error("no secret in the TOTP URI");
      const verified = await getAuth().api.verifyTOTP({
        body: { code: totp(secret) },
        headers,
        returnHeaders: true,
      });
      expect(await getActor(cookieHeaders(verified.headers))).toMatchObject({
        kind: "user",
        userId,
        mfaEnabled: true,
      });

      await getAuth().api.requestPasswordReset({
        body: { email, redirectTo: "/restablecer-contrasena" },
      });
      const recovery = latestOutboxMessage(email, "Restablece tu contraseña");
      expect(recovery.text).toContain("tu cuenta en Erasmust (pruebas).");
      expect(recovery.text).not.toContain("Erasmus Academic");
    });
  });

  it("keeps sign-in, TOTP, backup codes and recovery working for accounts previously enrolled with the legacy issuer", async () => {
    const { email, userId } = await signUpVerified();
    await grantTeamRole({ email });
    const initialHeaders = await signIn(email);

    // Simulate a pre-S-24 enrollment whose authenticator app stored the legacy issuer.
    const legacyEnrollment = await getAuth().api.enableTwoFactor({
      body: {
        password: PASSWORD,
        method: "totp",
        issuer: "Erasmus Academic (pruebas)",
      },
      headers: initialHeaders,
    });
    if (!("totpURI" in legacyEnrollment)) {
      throw new Error("expected TOTP enrollment payload");
    }
    const legacyUrl = new URL(legacyEnrollment.totpURI);
    expect(legacyUrl.searchParams.get("issuer")).toBe(
      "Erasmus Academic (pruebas)",
    );
    const legacySecret = legacyUrl.searchParams.get("secret");
    const legacyBackupCode = legacyEnrollment.backupCodes[0];
    if (!legacySecret || !legacyBackupCode) {
      throw new Error("expected legacy TOTP secret and backup code");
    }

    await getAuth().api.verifyTOTP({
      body: { code: totp(legacySecret) },
      headers: initialHeaders,
    });

    await withAppName("Erasmus Academic (pruebas)", async () => {
      // Sign in and complete TOTP with the pre-existing secret under the new issuer.
      const pendingTotp = await getAuth().api.signInEmail({
        body: { email, password: PASSWORD },
        returnHeaders: true,
      });
      expect(pendingTotp.response).toMatchObject({ twoFactorRedirect: true });
      const verifiedTotp = await getAuth().api.verifyTOTP({
        body: { code: totp(legacySecret) },
        headers: cookieHeaders(pendingTotp.headers),
        returnHeaders: true,
      });
      const totpActor = await getActor(cookieHeaders(verifiedTotp.headers));
      expect(totpActor).toMatchObject({
        kind: "user",
        userId,
        mfaEnabled: true,
      });
      expect(
        authorize(totpActor, "team.backoffice.enter", GLOBAL_RESOURCE),
      ).toEqual({ allowed: true });

      // Existing backup codes remain valid too.
      const pendingBackup = await getAuth().api.signInEmail({
        body: { email, password: PASSWORD },
        returnHeaders: true,
      });
      const verifiedBackup = await getAuth().api.verifyBackupCode({
        body: { code: legacyBackupCode },
        headers: cookieHeaders(pendingBackup.headers),
        returnHeaders: true,
      });
      expect(
        await getActor(cookieHeaders(verifiedBackup.headers)),
      ).toMatchObject({
        kind: "user",
        userId,
        mfaEnabled: true,
      });

      // Recovery email uses Erasmust (pruebas) and the legacy TOTP secret keeps working afterwards.
      await getAuth().api.requestPasswordReset({
        body: { email, redirectTo: "/restablecer-contrasena" },
      });
      const recovery = latestOutboxMessage(email, "Restablece tu contraseña");
      expect(recovery.text).toContain("tu cuenta en Erasmust (pruebas).");
      expect(recovery.text).not.toContain("Erasmus Academic");

      const newPassword = "legacy account recovered password";
      await getAuth().api.resetPassword({
        body: { token: resetTokenFromMessage(recovery.text), newPassword },
      });

      const pendingAfterReset = await getAuth().api.signInEmail({
        body: { email, password: newPassword },
        returnHeaders: true,
      });
      expect(pendingAfterReset.response).toMatchObject({
        twoFactorRedirect: true,
      });
      const verifiedAfterReset = await getAuth().api.verifyTOTP({
        body: { code: totp(legacySecret, Date.now() + 30_000) },
        headers: cookieHeaders(pendingAfterReset.headers),
        returnHeaders: true,
      });
      const recoveredActor = await getActor(
        cookieHeaders(verifiedAfterReset.headers),
      );
      expect(recoveredActor).toMatchObject({
        kind: "user",
        userId,
        mfaEnabled: true,
      });
      expect(
        authorize(recoveredActor, "team.backoffice.enter", GLOBAL_RESOURCE),
      ).toEqual({ allowed: true });
    });

    // Also verify access remains intact with default APP_NAME ("Erasmust").
    await withAppName(undefined, async () => {
      const pendingDefault = await getAuth().api.signInEmail({
        body: { email, password: "legacy account recovered password" },
        returnHeaders: true,
      });
      expect(pendingDefault.response).toMatchObject({
        twoFactorRedirect: true,
      });
      const verifiedDefault = await getAuth().api.verifyTOTP({
        body: { code: totp(legacySecret) },
        headers: cookieHeaders(pendingDefault.headers),
        returnHeaders: true,
      });
      expect(
        await getActor(cookieHeaders(verifiedDefault.headers)),
      ).toMatchObject({
        kind: "user",
        userId,
        mfaEnabled: true,
      });
    });
  });
});

describe("verifications of a deleted account (S-07)", () => {
  async function enrolled() {
    const { email, userId } = await signUpVerified();
    const headers = await signIn(email);
    const enabled = await getAuth().api.enableTwoFactor({
      body: { password: PASSWORD, method: "totp" },
      headers,
    });
    const secret =
      "totpURI" in enabled &&
      new URL(enabled.totpURI).searchParams.get("secret");
    if (!secret) throw new Error("no secret in the TOTP URI");
    const verified = await getAuth().api.verifyTOTP({
      body: { code: totp(secret) },
      headers,
      returnHeaders: true,
    });
    const session = cookieHeaders(verified.headers);
    return {
      email,
      userId,
      deleteAccount: () =>
        getAuth().api.deleteUser({
          body: { password: PASSWORD },
          headers: session,
        }),
    };
  }

  /** Starts a sign-in that waits for the second factor. */
  async function challenge(email: string) {
    const pending = await getAuth().api.signInEmail({
      body: { email, password: PASSWORD },
      returnHeaders: true,
    });
    expect(pending.response).toMatchObject({ twoFactorRedirect: true });
    return cookieHeaders(pending.headers);
  }

  const storeVerification = async (identifier: string, value: string) =>
    (await getAuth().$context).internalAdapter.createVerificationValue({
      identifier,
      value,
      expiresAt: new Date(Date.now() + 60_000),
    });

  const verificationIds = async () =>
    (
      await sql().query<{ id: string }>(
        "SELECT id FROM identity.verification ORDER BY id",
      )
    ).rows.map(({ id }) => id);

  it("removes the ones created while the account is deleted", async () => {
    const control = await enrolled();
    await challenge(control.email);
    const { email, userId, deleteAccount } = await enrolled();
    const before = await verificationIds();
    expect(before.length).toBeGreaterThanOrEqual(2);

    const unregister = registerAccountDeletionCleanup(
      "synthetic-verifications",
      async (deletedId) => {
        if (deletedId !== userId) return;
        await getAuth().api.requestPasswordReset({ body: { email } });
        await challenge(email);
        await storeVerification(`trust-device-${userId}`, userId);
        // Reset, challenge, its attempts and the trusted device.
        expect(await verificationIds()).toHaveLength(before.length + 4);
      },
    );
    try {
      expect((await deleteAccount()).success).toBe(true);
    } finally {
      unregister();
    }
    expect(await verificationIds()).toEqual(before);
  });

  it("stores none for an account that is being deleted or is gone", async () => {
    const { email, userId, deleteAccount } = await enrolled();
    const identifier = `2fa-${randomUUID()}`;
    const before = await verificationIds();
    let storing: ReturnType<typeof storeVerification> | undefined;
    const unregister = registerAccountDeletionCleanup(
      "synthetic-verifications",
      async () => {},
      // The account is locked and its row is already deleted.
      async (deletedId) => {
        if (deletedId !== userId) return;
        storing = storeVerification(identifier, userId);
        await Promise.race([
          storing,
          expect
            .poll(
              async () =>
                (
                  await sql().query(
                    `SELECT 1 FROM pg_stat_activity
                     WHERE datname = current_database()
                       AND wait_event_type = 'Lock'
                       AND query ILIKE 'select%"identity"."user"%for key share%'`,
                  )
                ).rowCount,
              { timeout: 5000 },
            )
            .toBe(1),
        ]);
      },
    );
    try {
      expect((await deleteAccount()).success).toBe(true);
    } finally {
      unregister();
    }
    expect(await storing).toBeNull();
    // Later steps of requests that had already found the account.
    for (const kind of ["reset-password", "2fa", "trust-device"])
      expect(await storeVerification(`${kind}-late`, userId)).toBeNull();
    expect(
      await storeVerification(`2fa-attempts-${identifier}`, "1"),
    ).toBeNull();
    expect(await verificationIds()).toEqual(before);
    // The answer is still the same as for any other email.
    expect(
      await getAuth().api.requestPasswordReset({ body: { email } }),
    ).toEqual(
      await getAuth().api.requestPasswordReset({ body: { email: newEmail() } }),
    );
  });
});
