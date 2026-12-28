import { describe, expect, it } from "vitest";
import { isForeignWrite } from "./request-origin.ts";

const HOST = "ea.example.test";
const foreign = (
  headers: Record<string, string>,
  method = "POST",
  isHttps = true,
) => isForeignWrite(method, new Headers({ host: HOST, ...headers }), isHttps);

describe("isForeignWrite", () => {
  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "rejects a %s from another origin, also of the same site",
    (method) => {
      const other = "https://other.example.test";
      expect(foreign({ origin: other }, method)).toBe(true);
      expect(foreign({ "sec-fetch-site": "same-site" }, method)).toBe(true);
      expect(foreign({ "sec-fetch-site": "cross-site" }, method)).toBe(true);
      expect(foreign({ origin: "null" }, method)).toBe(true);
      expect(foreign({ origin: "" }, method)).toBe(true);
      expect(foreign({ origin: "https://ea.example.test:8443" }, method)).toBe(
        true,
      );
    },
  );

  it("compares the protocol too when only the origin is known", () => {
    const [secure, plain] = [`https://${HOST}`, `http://${HOST}`];
    expect(foreign({ origin: plain }, "POST", true)).toBe(true);
    expect(foreign({ origin: secure }, "POST", false)).toBe(true);
    expect(foreign({ origin: secure }, "POST", true)).toBe(false);
    expect(foreign({ origin: plain }, "POST", false)).toBe(false);
  });

  it("trusts the browser over a matching host", () => {
    // Same host over plain HTTP is another origin for the browser.
    expect(
      foreign({ origin: `http://${HOST}`, "sec-fetch-site": "cross-site" }),
    ).toBe(true);
  });

  it.each([
    ["the browser says so", { "sec-fetch-site": "same-origin" }],
    [
      "a proxy changes the host",
      {
        host: "10.0.0.4:3000",
        origin: `https://${HOST}`,
        "sec-fetch-site": "same-origin",
      },
    ],
    [
      "a proxy forwards the public host",
      {
        host: "10.0.0.4:3000",
        "x-forwarded-host": HOST,
        origin: `https://${HOST}`,
      },
    ],
    ["the origin names the host", { origin: `https://${HOST}` }],
    ["no page sent it", {}],
  ])("accepts a write when %s", (_, headers) => {
    expect(foreign(headers as Record<string, string>)).toBe(false);
  });

  it("accepts a write from a local or a private address over HTTP", () => {
    for (const host of ["localhost:3000", "192.0.2.10:3000"])
      expect(foreign({ host, origin: `http://${host}` }, "POST", false)).toBe(
        false,
      );
  });

  it("never blocks a read", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"])
      expect(
        foreign(
          { origin: "https://x.test", "sec-fetch-site": "cross-site" },
          method,
        ),
      ).toBe(false);
  });
});
