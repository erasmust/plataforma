import { describe, expect, it } from "vitest";
import {
  attachCommittedTwoFactorUser,
  extractTwoFactorSession,
  isDisabledTwoFactorOtpRequest,
  isSessionIssuanceAccepted,
  isSuccessfulBackupCodesResponse,
  isTwoFactorActivationUpdate,
  needsFreshSessionTwoFactorCheck,
  needsFreshSignInTwoFactorCheck,
  readCommittedTwoFactorUser,
} from "./auth.ts";

describe("session issuance with two-factor authentication (S-20 #334)", () => {
  it("only requires the current issuance version for accounts with 2FA", () => {
    const historical = "abc123DEF";
    expect(isSessionIssuanceAccepted(historical, false)).toBe(true);
    expect(isSessionIssuanceAccepted(historical, null)).toBe(true);
    expect(isSessionIssuanceAccepted(historical, true)).toBe(false);
    expect(isSessionIssuanceAccepted("session-v1-", true)).toBe(false);
    expect(isSessionIssuanceAccepted("session-v0-abc123DEF", true)).toBe(false);
    expect(isSessionIssuanceAccepted(undefined, true)).toBe(false);
    expect(isSessionIssuanceAccepted("session-v1-abc123DEF", true)).toBe(true);
  });
});

describe("two-factor OTP policy (S-04)", () => {
  it("blocks every OTP endpoint and enable with method otp", () => {
    expect(isDisabledTwoFactorOtpRequest("/two-factor/send-otp", {})).toBe(
      true,
    );
    expect(
      isDisabledTwoFactorOtpRequest("/two-factor/verify-otp", {
        code: "123456",
      }),
    ).toBe(true);
    expect(
      isDisabledTwoFactorOtpRequest("/two-factor/enable", {
        password: "secret",
        method: "otp",
      }),
    ).toBe(true);
  });

  it("allows TOTP and backup-code two-factor endpoints", () => {
    expect(
      isDisabledTwoFactorOtpRequest("/two-factor/enable", {
        password: "secret",
        method: "totp",
      }),
    ).toBe(false);
    expect(
      isDisabledTwoFactorOtpRequest("/two-factor/enable", {
        password: "secret",
      }),
    ).toBe(false);
    expect(
      isDisabledTwoFactorOtpRequest("/two-factor/verify-totp", {
        code: "123456",
      }),
    ).toBe(false);
    expect(
      isDisabledTwoFactorOtpRequest("/two-factor/verify-backup-code", {
        code: "abcd-efgh",
      }),
    ).toBe(false);
    expect(
      isDisabledTwoFactorOtpRequest("/two-factor/generate-backup-codes", {
        password: "secret",
      }),
    ).toBe(false);
    expect(isDisabledTwoFactorOtpRequest("/two-factor/disable", {})).toBe(
      false,
    );
  });
});

describe("backup codes regeneration audit guard (S-06)", () => {
  it("accepts only successful backup code payloads", () => {
    expect(
      isSuccessfulBackupCodesResponse({
        status: true,
        backupCodes: ["abcde-12345"],
      }),
    ).toBe(true);
    expect(isSuccessfulBackupCodesResponse(new Error("bad password"))).toBe(
      false,
    );
    expect(
      isSuccessfulBackupCodesResponse({ status: false, backupCodes: [] }),
    ).toBe(false);
    expect(isSuccessfulBackupCodesResponse({ status: true })).toBe(false);
    expect(isSuccessfulBackupCodesResponse(null)).toBe(false);
    expect(isSuccessfulBackupCodesResponse(undefined)).toBe(false);
  });
});

describe("pre-2FA session revocation guard on activation (S-20 #334)", () => {
  it("matches only TOTP verification updates that activate twoFactorEnabled", () => {
    expect(isTwoFactorActivationUpdate("/two-factor/verify-totp", true)).toBe(
      true,
    );
    expect(isTwoFactorActivationUpdate("/two-factor/verify-totp", false)).toBe(
      false,
    );
    expect(isTwoFactorActivationUpdate("/two-factor/verify-totp", null)).toBe(
      false,
    );
    expect(
      isTwoFactorActivationUpdate("/two-factor/verify-totp", undefined),
    ).toBe(false);
    expect(isTwoFactorActivationUpdate("/two-factor/disable", true)).toBe(
      false,
    );
    expect(isTwoFactorActivationUpdate("/two-factor/enable", true)).toBe(false);
    expect(isTwoFactorActivationUpdate("/update-user", true)).toBe(false);
    expect(isTwoFactorActivationUpdate(undefined, true)).toBe(false);
  });

  it("fails closed when extracting the session for an atomic 2FA transition", () => {
    expect(
      extractTwoFactorSession({
        user: { id: "user-1" },
        session: { token: "tok-1" },
      }),
    ).toEqual({ userId: "user-1", sessionToken: "tok-1" });
    expect(extractTwoFactorSession(null)).toBeNull();
    expect(extractTwoFactorSession(undefined)).toBeNull();
    expect(extractTwoFactorSession({ user: { id: "user-1" } })).toBeNull();
    expect(extractTwoFactorSession({ session: { token: "tok-1" } })).toBeNull();
    expect(
      extractTwoFactorSession({
        user: { id: "" },
        session: { token: "tok-1" },
      }),
    ).toBeNull();
    expect(
      extractTwoFactorSession({
        user: { id: "user-1" },
        session: { token: "" },
      }),
    ).toBeNull();
  });

  it("re-checks committed 2FA status only for password sign-ins with a stale non-2FA session", () => {
    expect(
      needsFreshSignInTwoFactorCheck("/sign-in/email", {
        user: { twoFactorEnabled: false },
      }),
    ).toBe(true);
    expect(
      needsFreshSignInTwoFactorCheck("/sign-in/email", {
        user: { twoFactorEnabled: null },
      }),
    ).toBe(true);
    expect(
      needsFreshSignInTwoFactorCheck("/sign-in/email", {
        user: {},
      }),
    ).toBe(true);
    expect(
      needsFreshSignInTwoFactorCheck("/sign-in/email", {
        user: { twoFactorEnabled: true },
      }),
    ).toBe(false);
    expect(needsFreshSignInTwoFactorCheck("/sign-in/email", null)).toBe(false);
    expect(needsFreshSignInTwoFactorCheck("/sign-in/email", undefined)).toBe(
      false,
    );
    expect(
      needsFreshSignInTwoFactorCheck("/two-factor/verify-totp", {
        user: { twoFactorEnabled: false },
      }),
    ).toBe(false);
  });

  it("checks newly issued sessions unless the endpoint checks the second factor", () => {
    const userId = "user-1";
    const verified = { user: { id: userId, twoFactorEnabled: true } };
    for (const path of [
      "/verify-email",
      "/two-factor/disable",
      "/sign-up/email",
      "/unknown",
      undefined,
    ]) {
      expect(needsFreshSessionTwoFactorCheck(path, userId, verified)).toBe(
        true,
      );
      expect(needsFreshSessionTwoFactorCheck(path, userId, null)).toBe(true);
    }

    for (const path of [
      "/sign-in/email",
      "/two-factor/verify-totp",
      "/two-factor/verify-backup-code",
    ]) {
      expect(needsFreshSessionTwoFactorCheck(path, userId, null)).toBe(false);
    }
  });

  it("only exempts password rotation for an already verified session of the same user", () => {
    const userId = "user-1";
    for (const session of [
      { user: { id: userId, twoFactorEnabled: false } },
      { user: { id: userId, twoFactorEnabled: null } },
      { user: { id: "another-user", twoFactorEnabled: true } },
      null,
    ]) {
      expect(
        needsFreshSessionTwoFactorCheck("/change-password", userId, session),
      ).toBe(true);
    }
    expect(
      needsFreshSessionTwoFactorCheck("/change-password", userId, {
        user: { id: userId, twoFactorEnabled: true },
      }),
    ).toBe(false);
  });

  it("carries the committed two-factor user ephemerally on the update payload across object spread", () => {
    const now = new Date();
    const committedUser = {
      id: "user-1",
      name: "",
      email: "student@example.test",
      emailVerified: true,
      image: null,
      createdAt: now,
      updatedAt: now,
      twoFactorEnabled: true,
    };
    const initial = { twoFactorEnabled: true };
    const payload = attachCommittedTwoFactorUser(initial, committedUser);
    // Matches Better Auth updateWithHooks's `{ ...actualData, ...result.data }` spread.
    const merged = { ...initial, ...payload };

    expect(readCommittedTwoFactorUser(merged)).toBe(committedUser);
    expect(Object.keys(merged)).toEqual(["twoFactorEnabled"]);
    expect(readCommittedTwoFactorUser({ twoFactorEnabled: true })).toBe(
      undefined,
    );
    expect(readCommittedTwoFactorUser(null)).toBe(undefined);
    expect(readCommittedTwoFactorUser(undefined)).toBe(undefined);
  });
});
