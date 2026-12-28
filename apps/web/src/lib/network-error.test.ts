import { createAuthClient } from "better-auth/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchOrNetworkError,
  isIncompleteAnswer,
  isNetworkError,
  serviceError,
} from "./network-error";

const client = createAuthClient({
  baseURL: "http://localhost/api/auth",
  fetchOptions: { customFetchImpl: fetchOrNetworkError },
});
const signIn = () =>
  client.signIn.email({ email: "a@example.test", password: "x" });

describe("authentication requests without a connection", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("answers with a network error instead of throwing", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
    const { data, error } = await signIn();
    expect(data).toBeNull();
    expect(isNetworkError(error)).toBe(true);
  });

  it("needs nothing that an older browser lacks", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
    const json = vi.spyOn(Response, "json").mockImplementation(() => {
      throw new TypeError("Response.json is not a function");
    });
    expect(isNetworkError((await signIn()).error)).toBe(true);
    json.mockRestore();
  });

  it("does the same when the connection drops halfway through the answer", async () => {
    vi.stubGlobal("fetch", async () => {
      const body = new ReadableStream({
        start: (controller) => controller.error(new TypeError("dropped")),
      });
      return new Response(body);
    });
    expect(isNetworkError((await signIn()).error)).toBe(true);
  });

  it.each([401, 403, 429, 500])(
    "keeps a %i whose text did not arrive whole",
    async (status) => {
      vi.stubGlobal("fetch", async () => {
        const body = new ReadableStream({
          start: (controller) => controller.error(new TypeError("dropped")),
        });
        return new Response(body, { status });
      });
      const { error } = await signIn();
      expect(error?.status).toBe(status);
      expect(isNetworkError(error)).toBe(false);
      // A 401 may be a wrong code or an ended session: this tells to ask.
      expect(isIncompleteAnswer(error)).toBe(true);
    },
  );

  it("leaves what the server answers as it is", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({ code: "INVALID_EMAIL_OR_PASSWORD" }, { status: 401 }),
    );
    const { error } = await signIn();
    expect(error).toMatchObject({
      status: 401,
      code: "INVALID_EMAIL_OR_PASSWORD",
    });
    expect(isIncompleteAnswer(error)).toBe(false);
    expect(isNetworkError(error)).toBe(false);
    expect(isNetworkError(null)).toBe(false);
  });
});

it("tells a failure of the service from a refusal of what was typed", () => {
  expect(serviceError({ code: "NETWORK_ERROR", status: 503 })).toBe(
    "networkError",
  );
  expect(serviceError({ status: 500 })).toBe("serverError");
  expect(serviceError({ status: 429 })).toBe("tooManyAttemptsShort");
  expect(serviceError({ code: "INVALID_CODE", status: 401 })).toBeNull();
  expect(serviceError({ code: "INVALID_PASSWORD", status: 400 })).toBeNull();
  expect(serviceError(null)).toBeNull();
});
