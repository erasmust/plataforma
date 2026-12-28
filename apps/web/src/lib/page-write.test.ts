import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getActor } from "@ea/identity";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_ACCOUNT_HEADER } from "./page-account";
import { pageWrite, refuseOtherAccountStep } from "./page-write";

vi.mock("@ea/identity", async (original) => ({
  ...(await original<typeof import("@ea/identity")>()),
  getActor: vi.fn(),
}));

const SRC = join(import.meta.dirname, "..");
const WRITES = ["POST", "PUT", "PATCH", "DELETE"];
const signedIn = (userId: string | null) =>
  vi
    .mocked(getActor)
    .mockResolvedValue(
      userId
        ? { kind: "user", userId, mfaEnabled: false, memberships: [] }
        : { kind: "visitor" },
    );
const request = (account?: string, path = "/api/x") =>
  new Request(`http://localhost${path}`, {
    method: "POST",
    headers: account ? { [PAGE_ACCOUNT_HEADER]: account } : {},
    body: "{}",
  });

beforeEach(() => vi.mocked(getActor).mockReset());

const routes = globSync("app/api/estudiante/**/route.ts", { cwd: SRC }).sort();
const read = (file: string) => readFileSync(join(SRC, file), "utf8");

describe("every write of the student API", () => {
  it("is found", () => {
    expect(routes.length).toBeGreaterThan(10);
  });

  it.each(routes)("%s refuses the page of another account", async (file) => {
    const route = (await import(join(SRC, file))) as Record<
      string,
      (request: Request, context: unknown) => Promise<Response>
    >;
    for (const method of WRITES) {
      const handler = route[method];
      if (!handler) continue;
      signedIn("b");
      // Without `params` it would throw, had it gone on.
      const other = request("a");
      const answer = await handler(other, undefined);
      expect(answer.status, method).toBe(412);
      expect(await answer.json()).toEqual({ error: "other_account" });
      expect(answer.headers.get("cache-control")).toBe("private, no-store");
      expect(other.bodyUsed).toBe(false);

      const unnamed = await handler(request(), undefined);
      expect(unnamed.status, method).toBe(412);
      expect(await unnamed.json()).toEqual({ error: "page_account_required" });
    }
  });

  it("goes through the API: there are no server actions", () => {
    const files = globSync(
      "{app/{estudiante,cuenta},components}/**/*.{ts,tsx}",
      {
        cwd: SRC,
      },
    );
    expect(files.length).toBeGreaterThan(100);
    expect(
      files.filter((file) => /^\s*"use server"/m.test(read(file))),
    ).toEqual([]);
  });

  it("is sent by the client that names the account", () => {
    const files = globSync(
      "{app/estudiante,app/cuenta,components}/**/*.{ts,tsx}",
      {
        cwd: SRC,
        exclude: ["**/*.test.*"],
      },
    );
    expect(
      files.filter((file) => /(?<![\w.])fetch\(|sendBeacon/.test(read(file))),
    ).toEqual([]);
  });
});

describe("pageWrite", () => {
  const handle = vi.fn(async () => new Response(null, { status: 204 }));

  it("only refuses: the session says who writes, whatever the page names", async () => {
    signedIn("a");
    expect((await pageWrite(handle)(request("a"))).status).toBe(204);
    expect(handle).toHaveBeenCalledWith(
      expect.any(Request),
      expect.objectContaining({ userId: "a" }),
    );
    // Nobody signed in: naming an account opens nothing.
    signedIn(null);
    await pageWrite(handle)(request("a"));
    expect(handle).toHaveBeenLastCalledWith(expect.any(Request), {
      kind: "visitor",
    });
  });
});

describe("refuseOtherAccountStep", () => {
  const step = (path: string, account?: string) =>
    refuseOtherAccountStep(request(account, `/api/auth${path}`));

  it.each([
    "/delete-user",
    "/two-factor/enable",
    "/two-factor/disable",
    "/two-factor/generate-backup-codes",
    "/change-password",
  ])("%s needs the page of the account", async (path) => {
    signedIn("b");
    expect((await step(path, "a"))?.status).toBe(412);
    expect((await step(path))?.status).toBe(412);
    expect(await step(path, "b")).toBeNull();
    // Better Auth answers by itself without a session.
    signedIn(null);
    expect(await step(path, "a")).toBeNull();
  });

  it("leaves signing in and out alone, but not a code of another account", async () => {
    signedIn("b");
    for (const path of [
      "/sign-in/email",
      "/sign-up/email",
      "/request-password-reset",
      "/reset-password",
      "/two-factor/verify-totp",
      "/two-factor/verify-backup-code",
    ])
      expect(await step(path)).toBeNull();
    expect(await step("/sign-out", "a")).toBeNull();
    expect((await step("/two-factor/verify-totp", "a"))?.status).toBe(412);
  });
});
