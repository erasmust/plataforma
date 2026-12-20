import { describe, expect, it } from "vitest";
import {
  attachCommittedActivationUser,
  extractActivationSession,
  isDisabledTwoFactorOtpRequest,
  isPreMfaPasswordChangeSessionCreate,
  isSuccessfulBackupCodesResponse,
  isTwoFactorActivationUpdate,
  needsFreshSignInTwoFactorCheck,
  readCommittedActivationUser,
} from "./auth.ts";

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

  it("fails closed when extracting the enrolling session for atomic activation", () => {
    expect(
      extractActivationSession({
        user: { id: "user-1" },
        session: { token: "tok-1" },
      }),
    ).toEqual({ userId: "user-1", sessionToken: "tok-1" });
    expect(extractActivationSession(null)).toBeNull();
    expect(extractActivationSession(undefined)).toBeNull();
    expect(extractActivationSession({ user: { id: "user-1" } })).toBeNull();
    expect(
      extractActivationSession({ session: { token: "tok-1" } }),
    ).toBeNull();
    expect(
      extractActivationSession({
        user: { id: "" },
        session: { token: "tok-1" },
      }),
    ).toBeNull();
    expect(
      extractActivationSession({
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

  it("guards replacement sessions created by /change-password from pre-2FA snapshots", () => {
    expect(
      isPreMfaPasswordChangeSessionCreate("/change-password", {
        user: { twoFactorEnabled: false },
      }),
    ).toBe(true);
    expect(
      isPreMfaPasswordChangeSessionCreate("/change-password", {
        user: { twoFactorEnabled: null },
      }),
    ).toBe(true);
    expect(
      isPreMfaPasswordChangeSessionCreate("/change-password", {
        user: { twoFactorEnabled: true },
      }),
    ).toBe(false);
    expect(isPreMfaPasswordChangeSessionCreate("/change-password", null)).toBe(
      false,
    );
    expect(
      isPreMfaPasswordChangeSessionCreate("/two-factor/verify-totp", {
        user: { twoFactorEnabled: false },
      }),
    ).toBe(false);
  });

  it("carries the committed activation user ephemerally on the update payload across object spread", () => {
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
    const payload = attachCommittedActivationUser(initial, committedUser);
    // Matches Better Auth updateWithHooks's `{ ...actualData, ...result.data }` spread.
    const merged = { ...initial, ...payload };

    expect(readCommittedActivationUser(merged)).toBe(committedUser);
    expect(Object.keys(merged)).toEqual(["twoFactorEnabled"]);
    expect(readCommittedActivationUser({ twoFactorEnabled: true })).toBe(
      undefined,
    );
    expect(readCommittedActivationUser(null)).toBe(undefined);
    expect(readCommittedActivationUser(undefined)).toBe(undefined);
  });
});
