import { describe, expect, it } from "vitest";
import { CLIENT_IP_HEADERS, isPasswordlessDeleteUserRequest } from "./auth.ts";
import { readIdentityEnv } from "./env.ts";

const BASE_ENV = {
  DATABASE_URL: "postgresql://ea_app:secret@localhost:5432/erasmus",
  BETTER_AUTH_SECRET: "a".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
};

describe("public brand name resolution (S-24, MA-05)", () => {
  it("defaults APP_NAME to Erasmust when unset", () => {
    expect(readIdentityEnv(BASE_ENV).APP_NAME).toBe("Erasmust");
  });

  it("rewrites the legacy brand while preserving environment qualifiers", () => {
    expect(
      readIdentityEnv({ ...BASE_ENV, APP_NAME: "Erasmus Academic" }).APP_NAME,
    ).toBe("Erasmust");
    expect(
      readIdentityEnv({
        ...BASE_ENV,
        APP_NAME: "Erasmus Academic (pruebas)",
      }).APP_NAME,
    ).toBe("Erasmust (pruebas)");
    expect(
      readIdentityEnv({
        ...BASE_ENV,
        APP_NAME: "  erasmus   academic (local)  ",
      }).APP_NAME,
    ).toBe("Erasmust (local)");
  });

  it("preserves Erasmust and custom non-legacy environment names", () => {
    expect(
      readIdentityEnv({ ...BASE_ENV, APP_NAME: "Erasmust" }).APP_NAME,
    ).toBe("Erasmust");
    expect(
      readIdentityEnv({ ...BASE_ENV, APP_NAME: "Erasmust (pruebas)" }).APP_NAME,
    ).toBe("Erasmust (pruebas)");
    expect(
      readIdentityEnv({
        ...BASE_ENV,
        APP_NAME: "Entorno piloto (pruebas)",
      }).APP_NAME,
    ).toBe("Entorno piloto (pruebas)");
    expect(
      readIdentityEnv({ ...BASE_ENV, APP_NAME: "Erasmus Academician" })
        .APP_NAME,
    ).toBe("Erasmus Academician");
  });

  it("rejects empty or whitespace-only APP_NAME", () => {
    expect(() => readIdentityEnv({ ...BASE_ENV, APP_NAME: "" })).toThrow();
    expect(() => readIdentityEnv({ ...BASE_ENV, APP_NAME: "   " })).toThrow();
  });
});

describe("client IP header configuration (S-01)", () => {
  it("reads Envoy's external client address before x-forwarded-for", () => {
    expect(CLIENT_IP_HEADERS).toEqual([
      "x-envoy-external-address",
      "x-forwarded-for",
    ]);
  });
});

describe("account deletion password requirement (S-07)", () => {
  it("rejects /delete-user requests without a non-empty password", () => {
    expect(isPasswordlessDeleteUserRequest("/delete-user", undefined)).toBe(
      true,
    );
    expect(isPasswordlessDeleteUserRequest("/delete-user", {})).toBe(true);
    expect(
      isPasswordlessDeleteUserRequest("/delete-user", { password: "" }),
    ).toBe(true);
    expect(
      isPasswordlessDeleteUserRequest("/delete-user", { password: 123 }),
    ).toBe(true);
    expect(
      isPasswordlessDeleteUserRequest("/delete-user", {
        password: "valid password",
      }),
    ).toBe(false);
    expect(isPasswordlessDeleteUserRequest("/sign-out", {})).toBe(false);
  });
});
