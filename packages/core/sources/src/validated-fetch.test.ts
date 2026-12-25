import type { LookupAddress } from "node:dns";
import { once } from "node:events";
import { createServer } from "node:http";
import type { Socket } from "node:net";
import type { Db } from "@ea/db";
import { fileKeyOf } from "@ea/files";
import type { buildConnector } from "undici";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchSource } from "./fetcher.ts";
import {
  type ConnectorBuilder,
  createValidatedConnector,
  politeHttpRequest,
} from "./http-polite.ts";
import { HostRateLimiter } from "./rate-limiter.ts";
import {
  getLatestContentCapture,
  getSourceById,
  type SourceRecord,
} from "./repository.ts";
import { RobotsCache } from "./robots.ts";
import { capture, fetchAttempt, source } from "./schema.ts";
import {
  BlockedFetchHostError,
  createPinnedLookup,
  resolveSafeFetchTarget,
  UnsafeFetchTargetError,
} from "./url-safety.ts";

vi.mock("@ea/audit", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("./repository.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./repository.ts")>()),
  getSourceById: vi.fn(),
  getLatestContentCapture: vi.fn().mockResolvedValue(null),
}));

type FetchInitWithDispatcher = RequestInit & { dispatcher?: unknown };

function createVirtualClock() {
  let time = 1_000_000;
  const now = () => time;
  const sleep = async (ms: number) => {
    time += ms;
  };
  return {
    now,
    sleep,
    robotsCache: new RobotsCache({ now }),
    rateLimiter: new HostRateLimiter({ now, sleep }),
  };
}

function createFakeSourceDb(url: string) {
  const src = {
    id: "validated-fetch-source",
    url,
    status: "active",
    tdmReservation: "unknown",
    minIntervalSeconds: 5,
  } as SourceRecord;
  vi.mocked(getSourceById).mockResolvedValue(src);
  vi.mocked(getLatestContentCapture).mockResolvedValue(null);

  const attempts = vi.fn();
  const captures = vi.fn();
  const sourceUpdates = vi.fn();
  const executor = {
    select: () => ({
      from: () => ({
        where: () => ({
          for: async () => [{ id: src.id }],
        }),
      }),
    }),
    insert: vi.fn((table: unknown) => ({
      values:
        table === capture
          ? (values: unknown) => {
              captures(values);
              return { returning: async () => [{ id: "synthetic-capture" }] };
            }
          : table === fetchAttempt
            ? attempts
            : vi.fn(() => {
                throw new Error("unexpected insert");
              }),
    })),
    update: vi.fn((table: unknown) => {
      expect(table).toBe(source);
      return {
        set: (values: unknown) => {
          sourceUpdates(values);
          return { where: async () => undefined };
        },
      };
    }),
    execute: vi.fn(),
  };
  const db = {
    ...executor,
    transaction: (run: (tx: typeof executor) => unknown) => run(executor),
  } as unknown as Db;
  const put = vi.fn(async (bytes: Uint8Array) => fileKeyOf(bytes, "captures"));
  return {
    src,
    db,
    files: { put, get: vi.fn(), exists: vi.fn() },
    attempts,
    captures,
    sourceUpdates,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("validated-address fetch binding (S-20 #334)", () => {
  it.each(["native", "delegating"] as const)(
    "uses the authorized address for real HTTP connections while preserving Host (%s fetch)",
    async (mode) => {
      const seen: [string | undefined, string | undefined][] = [];
      const server = createServer((request, response) => {
        seen.push([request.headers.host, request.url]);
        response.setHeader("Content-Type", "text/plain");
        if (request.url === "/robots.txt")
          response.end("User-agent: *\nAllow: /\n");
        else if (request.url === "/start") {
          response.writeHead(302, { location: "/final" });
          response.end();
        } else response.end("synthetic response");
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      try {
        const address = server.address();
        if (!address || typeof address === "string")
          throw new Error("Missing test port");
        const host = `pinned.invalid:${address.port}`;
        const result = await politeHttpRequest({
          url: `http://${host}/start`,
          ...(mode === "delegating"
            ? { fetchFn: (input, init) => fetch(input, init) }
            : {}),
          allowPrivateAddresses: true,
          lookupAddresses: async () => ["127.0.0.1"],
          ...createVirtualClock(),
        });
        expect(result.outcome).toBe("ok");
        expect(seen).toEqual([
          [host, "/robots.txt"],
          [host, "/start"],
          [host, "/final"],
        ]);
        if (result.outcome === "ok") {
          expect(new TextDecoder().decode(result.bytes)).toBe(
            "synthetic response",
          );
        }
      } finally {
        const closed = once(server, "close");
        server.close();
        server.closeAllConnections();
        await closed;
      }
    },
  );

  it("pins a fresh dispatcher on global fetch for robots, target and each redirect hop in politeHttpRequest", async () => {
    const clock = createVirtualClock();
    const seen: Array<{ url: string; init: FetchInitWithDispatcher }> = [];

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        seen.push({ url, init: (init ?? {}) as FetchInitWithDispatcher });

        if (url === "https://origin.example.test/robots.txt") {
          return new Response(null, {
            status: 302,
            headers: {
              location: "https://origin.example.test/static/robots.txt",
            },
          });
        }
        if (url === "https://origin.example.test/static/robots.txt") {
          return new Response("User-agent: *\nAllow: /\n", {
            status: 200,
            headers: { "content-type": "text/plain" },
          });
        }
        if (url === "https://origin.example.test/start") {
          return new Response(null, {
            status: 302,
            headers: { location: "https://hop.example.test/final" },
          });
        }
        if (url === "https://hop.example.test/robots.txt") {
          return new Response("User-agent: *\nAllow: /\n", {
            status: 200,
            headers: { "content-type": "text/plain" },
          });
        }
        if (url === "https://hop.example.test/final") {
          return new Response("ok", {
            status: 200,
            headers: { "content-type": "text/plain" },
          });
        }
        throw new Error(`unexpected fetch to ${url}`);
      });

    const lookupAddresses = vi.fn(async (hostname: string) => {
      if (hostname === "origin.example.test") return ["93.184.216.34"];
      if (hostname === "hop.example.test") return ["93.184.216.35"];
      throw new Error(`unexpected lookup for ${hostname}`);
    });

    const result = await politeHttpRequest({
      url: "https://origin.example.test/start",
      lookupAddresses,
      ...clock,
    });

    expect(result.outcome).toBe("ok");
    expect(fetchSpy).toHaveBeenCalledTimes(5);
    expect(seen.map((call) => call.url)).toEqual([
      "https://origin.example.test/robots.txt",
      "https://origin.example.test/static/robots.txt",
      "https://origin.example.test/start",
      "https://hop.example.test/robots.txt",
      "https://hop.example.test/final",
    ]);

    const dispatchers = seen.map((call) => call.init.dispatcher);
    for (const call of seen) {
      expect(call.init.redirect).toBe("manual");
      expect(call.init.dispatcher).toBeDefined();
    }
    // Every hop (including robots redirect and target redirect) gets its own pinned dispatcher.
    expect(new Set(dispatchers).size).toBe(5);
  });

  it("re-validates DNS on retry after transient 503 and fails closed if DNS rebounds to a private IP in politeHttpRequest", async () => {
    const clock = createVirtualClock();
    let dnsCalls = 0;
    const lookupAddresses = vi.fn(async () => {
      dnsCalls += 1;
      // Initial validation + robots validation succeed with a public IP;
      // before retry attempt 2, DNS rebounds to cloud metadata IP.
      if (dnsCalls <= 2) return ["93.184.216.34"];
      return ["169.254.169.254"];
    });

    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      return new Response("try later", { status: 503 });
    });

    const result = await politeHttpRequest({
      url: "https://rebind.example.test/guide",
      lookupAddresses,
      maxAttempts: 2,
      ...clock,
    });

    expect(result).toEqual({
      outcome: "failed",
      httpStatus: null,
      errorCode: "UNSAFE_TARGET",
    });
    // Only /robots.txt and attempt 1 ran; attempt 2 was blocked before any HTTP call.
    expect(requestedUrls).toEqual([
      "https://rebind.example.test/robots.txt",
      "https://rebind.example.test/guide",
    ]);
  });

  it("pins a fresh dispatcher on fetchSource hops and blocks DNS rebinding on retry", async () => {
    const clock = createVirtualClock();
    const fake = createFakeSourceDb("https://rebind-src.example.test/guide");

    let dnsCalls = 0;
    const lookupAddresses = vi.fn(async () => {
      dnsCalls += 1;
      if (dnsCalls <= 2) return ["93.184.216.34"];
      return ["127.0.0.1"];
    });

    const seen: Array<{ url: string; init: FetchInitWithDispatcher }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      seen.push({ url, init: (init ?? {}) as FetchInitWithDispatcher });
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      return new Response("try later", { status: 503 });
    });

    const result = await fetchSource({
      sourceId: fake.src.id,
      db: fake.db,
      files: fake.files,
      lookupAddresses,
      maxAttempts: 2,
      ...clock,
    });

    expect(result.outcome).toBe("failed");
    expect(seen.map((c) => c.url)).toEqual([
      "https://rebind-src.example.test/robots.txt",
      "https://rebind-src.example.test/guide",
    ]);
    for (const call of seen) {
      expect(call.init.dispatcher).toBeDefined();
    }
    expect(fake.attempts).toHaveBeenLastCalledWith(
      expect.objectContaining({
        outcome: "failed",
        errorCode: "UNSAFE_TARGET",
        attemptNumber: 2,
      }),
    );
  });

  it("passes the validated dispatcher to fetchFn wrappers that delegate to fetch", async () => {
    const clock = createVirtualClock();
    const seen: FetchInitWithDispatcher[] = [];
    const wrapperFetch: typeof fetch = async (_resource, init) => {
      seen.push((init ?? {}) as FetchInitWithDispatcher);
      return new Response("User-agent: *\nAllow: /\n", {
        status: 200,
        headers: { "content-type": "text/plain" },
      });
    };

    const result = await politeHttpRequest({
      url: "https://wrapper.example.test/guide",
      lookupAddresses: async () => ["93.184.216.34"],
      fetchFn: wrapperFetch,
      ...clock,
    });

    expect(result.outcome).toBe("ok");
    expect(seen).toHaveLength(2);
    for (const init of seen) {
      expect(init.dispatcher).toBeDefined();
    }
    expect(seen[0]?.dispatcher).not.toBe(seen[1]?.dispatcher);
  });

  it("blocks DNS rebinding on a robots.txt redirect hop without caching or issuing the second request", async () => {
    const clock = createVirtualClock();
    let dnsCalls = 0;
    const lookupAddresses = vi.fn(async () => {
      dnsCalls += 1;
      // 1: initial target check, 2: /robots.txt check, 3: redirected robots hop rebounds to private IP.
      if (dnsCalls <= 2) return ["93.184.216.34"];
      return ["10.0.0.1"];
    });

    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === "https://robots-rebind.example.test/robots.txt") {
        return new Response(null, {
          status: 302,
          headers: {
            location: "https://robots-rebind.example.test/static/robots.txt",
          },
        });
      }
      throw new Error(`unexpected fetch to ${url}`);
    });

    const result = await politeHttpRequest({
      url: "https://robots-rebind.example.test/guide",
      lookupAddresses,
      ...clock,
    });

    expect(result).toEqual({
      outcome: "failed",
      httpStatus: null,
      errorCode: "ROBOTS_UNAVAILABLE",
    });
    expect(requestedUrls).toEqual([
      "https://robots-rebind.example.test/robots.txt",
    ]);
    expect(
      clock.robotsCache.get("https://robots-rebind.example.test"),
    ).toBeNull();
  });

  it("blocks same-host DNS rebinding on a target redirect hop in politeHttpRequest", async () => {
    const clock = createVirtualClock();
    let dnsCalls = 0;
    const lookupAddresses = vi.fn(async () => {
      dnsCalls += 1;
      // 1: initial target, 2: /robots.txt, 3: redirect hop rebounds to loopback.
      if (dnsCalls <= 2) return ["93.184.216.34"];
      return ["127.0.0.1"];
    });

    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      if (url === "https://same-hop.example.test/start") {
        return new Response(null, {
          status: 302,
          headers: { location: "/next" },
        });
      }
      throw new Error(`unexpected fetch to ${url}`);
    });

    const result = await politeHttpRequest({
      url: "https://same-hop.example.test/start",
      lookupAddresses,
      ...clock,
    });

    expect(result).toEqual({
      outcome: "failed",
      httpStatus: null,
      errorCode: "UNSAFE_REDIRECT",
    });
    expect(requestedUrls).toEqual([
      "https://same-hop.example.test/robots.txt",
      "https://same-hop.example.test/start",
    ]);
  });

  it("re-validates DNS on retry when rotating to another public IP and uses a fresh dispatcher", async () => {
    const clock = createVirtualClock();
    let dnsCalls = 0;
    const lookupAddresses = vi.fn(async () => {
      dnsCalls += 1;
      if (dnsCalls <= 2) return ["93.184.216.34"];
      return ["93.184.216.36"];
    });

    const seen: Array<{ url: string; init: FetchInitWithDispatcher }> = [];
    let guideCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      seen.push({ url, init: (init ?? {}) as FetchInitWithDispatcher });
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      guideCalls += 1;
      if (guideCalls === 1) {
        return new Response("try later", { status: 503 });
      }
      return new Response("recovered", {
        status: 200,
        headers: { "content-type": "text/plain" },
      });
    });

    const result = await politeHttpRequest({
      url: "https://rotate.example.test/guide",
      lookupAddresses,
      maxAttempts: 2,
      ...clock,
    });

    expect(result.outcome).toBe("ok");
    if (result.outcome === "ok") {
      expect(result.attempts).toBe(2);
    }
    expect(dnsCalls).toBe(3);
    expect(seen).toHaveLength(3);
    const dispatchers = seen.map((call) => call.init.dispatcher);
    for (const d of dispatchers) {
      expect(d).toBeDefined();
    }
    expect(new Set(dispatchers).size).toBe(3);
  });

  it("blocks cross-host IPv4-mapped IPv6 redirect in fetchSource and records UNSAFE_REDIRECT", async () => {
    const clock = createVirtualClock();
    const fake = createFakeSourceDb("https://origin-src.example.test/start");
    const lookupAddresses = vi.fn(async (hostname: string) => {
      if (hostname === "origin-src.example.test") return ["93.184.216.34"];
      if (hostname === "mapped-hop.example.test") return ["::ffff:127.0.0.1"];
      throw new Error(`unexpected lookup for ${hostname}`);
    });

    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      if (url === "https://origin-src.example.test/start") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://mapped-hop.example.test/secret" },
        });
      }
      throw new Error(`unexpected fetch to ${url}`);
    });

    const result = await fetchSource({
      sourceId: fake.src.id,
      db: fake.db,
      files: fake.files,
      lookupAddresses,
      ...clock,
    });

    expect(result.outcome).toBe("failed");
    expect(requestedUrls).toEqual([
      "https://origin-src.example.test/robots.txt",
      "https://origin-src.example.test/start",
    ]);
    expect(fake.attempts).toHaveBeenLastCalledWith(
      expect.objectContaining({
        outcome: "failed",
        errorCode: "UNSAFE_REDIRECT",
        attemptNumber: 1,
      }),
    );
  });
});

describe("resolveSafeFetchTarget and createPinnedLookup (S-20 #334)", () => {
  it("deduplicates validated IPv4/IPv6 answers and rejects mixed or malformed DNS records", async () => {
    const target = await resolveSafeFetchTarget(
      new URL("https://dual.example.test/guide"),
      {
        lookupAddresses: async () => [
          "93.184.216.34",
          "2606:2800:220:1:248:1893:25c8:1946",
          "93.184.216.34",
        ],
      },
    );
    expect(target.hostname).toBe("dual.example.test");
    expect(target.port).toBe("443");
    expect(target.addresses).toEqual([
      { address: "93.184.216.34", family: 4 },
      { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
    ]);

    await expect(
      resolveSafeFetchTarget(new URL("https://mixed.example.test/guide"), {
        lookupAddresses: async () => ["93.184.216.34", "10.0.0.5"],
      }),
    ).rejects.toThrow(UnsafeFetchTargetError);

    await expect(
      resolveSafeFetchTarget(new URL("https://bad-ip.example.test/guide"), {
        lookupAddresses: async () => ["not-an-ip"],
      }),
    ).rejects.toThrow(UnsafeFetchTargetError);

    await expect(
      resolveSafeFetchTarget(new URL("https://empty.example.test/guide"), {
        lookupAddresses: async () => [],
      }),
    ).rejects.toThrow(UnsafeFetchTargetError);
  });

  it("pins literal public IPs without DNS and respects blockedHosts even with allowPrivateAddresses", async () => {
    const lookupAddresses = vi.fn();
    const ipv4Target = await resolveSafeFetchTarget(
      new URL("https://93.184.216.34/guide"),
      { lookupAddresses },
    );
    expect(ipv4Target.addresses).toEqual([
      { address: "93.184.216.34", family: 4 },
    ]);

    const ipv6Target = await resolveSafeFetchTarget(
      new URL("https://[2606:2800:220:1:248:1893:25c8:1946]:8443/guide"),
      { lookupAddresses },
    );
    expect(ipv6Target.port).toBe("8443");
    expect(ipv6Target.addresses).toEqual([
      { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
    ]);
    expect(lookupAddresses).not.toHaveBeenCalled();

    await expect(
      resolveSafeFetchTarget(new URL("https://blocked.example.test/guide"), {
        allowPrivateAddresses: true,
        blockedHosts: ["blocked.example.test"],
      }),
    ).rejects.toThrow(BlockedFetchHostError);

    const unpinnedTestTarget = await resolveSafeFetchTarget(
      new URL("https://sim.example.test/guide"),
      { allowPrivateAddresses: true },
    );
    expect(unpinnedTestTarget.addresses).toBeNull();
  });

  it("serves only validated addresses from createPinnedLookup and fails closed on host or family mismatch", async () => {
    const target = await resolveSafeFetchTarget(
      new URL("https://dual.example.test/guide"),
      {
        lookupAddresses: async () => [
          "93.184.216.34",
          "2606:2800:220:1:248:1893:25c8:1946",
        ],
      },
    );
    const pinnedLookup = createPinnedLookup(target);

    const runLookup = (
      host: string,
      opts: Parameters<typeof pinnedLookup>[1],
    ) =>
      new Promise<{
        err: NodeJS.ErrnoException | null;
        address: string | LookupAddress[];
        family?: number;
      }>((resolve) => {
        pinnedLookup(host, opts, (err, address, family) => {
          resolve({ err, address, family });
        });
      });

    // All addresses (Happy Eyeballs / autoSelectFamily path), case + trailing-dot normalized.
    const allRes = await runLookup("DUAL.EXAMPLE.TEST.", { all: true });
    expect(allRes.err).toBeNull();
    expect(allRes.address).toEqual([
      { address: "93.184.216.34", family: 4 },
      { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
    ]);

    // Single IPv4 and IPv6 lookups.
    const v4Res = await runLookup("dual.example.test", { family: 4 });
    expect(v4Res).toEqual({ err: null, address: "93.184.216.34", family: 4 });

    const v6Res = await runLookup("dual.example.test", { family: 6 });
    expect(v6Res).toEqual({
      err: null,
      address: "2606:2800:220:1:248:1893:25c8:1946",
      family: 6,
    });

    // Hostname mismatch fails closed.
    const wrongHost = await runLookup("evil.example.test", { all: true });
    expect(wrongHost.err).toBeInstanceOf(UnsafeFetchTargetError);

    // IPv4-only target asked for IPv6 returns ENOTFOUND (never falls back to system DNS).
    const v4OnlyTarget = await resolveSafeFetchTarget(
      new URL("https://v4only.example.test/guide"),
      { lookupAddresses: async () => ["93.184.216.34"] },
    );
    const v4OnlyLookup = createPinnedLookup(v4OnlyTarget);
    const missingV6 = await new Promise<NodeJS.ErrnoException | null>(
      (resolve) => {
        v4OnlyLookup("v4only.example.test", { family: 6 }, (err) => {
          resolve(err);
        });
      },
    );
    expect(missingV6?.code).toBe("ENOTFOUND");

    // Defense in depth: refuses private address when allowPrivateAddresses is false.
    expect(() =>
      createPinnedLookup({
        url: new URL("https://tampered.example.test/guide"),
        protocol: "https:",
        hostname: "tampered.example.test",
        port: "443",
        allowPrivateAddresses: false,
        addresses: [{ address: "127.0.0.1", family: 4 }],
      }),
    ).toThrow(UnsafeFetchTargetError);
  });
});

describe("createValidatedConnector transport and TLS guards (S-20 #334)", () => {
  it("enforces verified TLS, hostname SNI and pinned lookup while rejecting protocol, host, port, SNI or socketPath mismatches", async () => {
    const target = await resolveSafeFetchTarget(
      new URL("https://tls.example.test/guide"),
      { lookupAddresses: async () => ["93.184.216.34"] },
    );

    const fakeSocket = {} as Socket;
    let capturedBuildOpts: buildConnector.BuildOptions | undefined;
    const baseConnect = vi.fn<buildConnector.connector>((_opts, cb) => {
      cb(null, fakeSocket);
    });
    const connectorBuilder: ConnectorBuilder = (opts) => {
      capturedBuildOpts = opts;
      return baseConnect;
    };

    const connector = createValidatedConnector(target, connectorBuilder);
    expect(capturedBuildOpts?.allowH2).toBe(false);
    expect(
      capturedBuildOpts &&
        "rejectUnauthorized" in capturedBuildOpts &&
        capturedBuildOpts.rejectUnauthorized,
    ).toBe(true);
    expect(
      capturedBuildOpts &&
        "lookup" in capturedBuildOpts &&
        typeof capturedBuildOpts.lookup,
    ).toBe("function");

    const invoke = (opts: buildConnector.Options) =>
      new Promise<{ err: Error | null; socket: Socket | null }>((resolve) => {
        connector(opts, (err, socket) => {
          resolve({ err, socket });
        });
      });

    // Valid HTTPS connection sets servername to the validated hostname for SNI + cert check.
    const ok = await invoke({
      protocol: "https:",
      hostname: "TLS.EXAMPLE.TEST.",
      port: "443",
    });
    expect(ok.err).toBeNull();
    expect(ok.socket).toBe(fakeSocket);
    expect(baseConnect).toHaveBeenLastCalledWith(
      expect.objectContaining({
        protocol: "https:",
        hostname: "TLS.EXAMPLE.TEST.",
        port: "443",
        servername: "tls.example.test",
      }),
      expect.any(Function),
    );

    baseConnect.mockClear();

    // Negative cases: every mismatch is rejected before touching baseConnect.
    const badCases: buildConnector.Options[] = [
      { protocol: "http:", hostname: "tls.example.test", port: "443" },
      { protocol: "https:", hostname: "other.example.test", port: "443" },
      { protocol: "https:", hostname: "tls.example.test", port: "8443" },
      {
        protocol: "https:",
        hostname: "tls.example.test",
        port: "443",
        servername: "spoof.example.test",
      },
      {
        protocol: "https:",
        hostname: "tls.example.test",
        port: "443",
        socketPath: "/var/run/docker.sock",
      },
      {
        protocol: "https:",
        hostname: "tls.example.test",
        port: "443",
        httpSocket: fakeSocket,
      },
    ];

    for (const opts of badCases) {
      const res = await invoke(opts);
      expect(res.err).toBeInstanceOf(UnsafeFetchTargetError);
      expect(res.socket).toBeNull();
    }
    expect(baseConnect).not.toHaveBeenCalled();

    // Literal IP HTTPS target rejects a spoofed SNI servername.
    const ipTarget = await resolveSafeFetchTarget(
      new URL("https://93.184.216.34/guide"),
    );
    const ipConnector = createValidatedConnector(ipTarget, connectorBuilder);
    const spoofedIp = await new Promise<Error | null>((resolve) => {
      ipConnector(
        {
          protocol: "https:",
          hostname: "93.184.216.34",
          port: "443",
          servername: "spoof.example.test",
        },
        (err, _socket) => resolve(err),
      );
    });
    expect(spoofedIp).toBeInstanceOf(UnsafeFetchTargetError);
  });
});
