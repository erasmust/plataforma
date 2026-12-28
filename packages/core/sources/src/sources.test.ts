import { describe, expect, it } from "vitest";
import {
  type ContentNormalizer,
  computeFingerprints,
  RAW_BYTES_NORMALIZER_VERSION,
} from "./normalizer.ts";
import { DEFAULT_MIN_INTERVAL_MS, HostRateLimiter } from "./rate-limiter.ts";
import {
  DEFAULT_BOT_NAME,
  DEFAULT_USER_AGENT,
  evaluateRobots,
  isSoft404RobotsResponse,
  MAX_CRAWL_DELAY_SECONDS,
  parseRobotsTxt,
  RobotsCache,
} from "./robots.ts";
import {
  detectTdmReservationFromResponse,
  hasTdmReservationHeader,
  hasTdmReservationMeta,
} from "./tdm.ts";
import {
  assertHttpUrl,
  assertSafeFetchTarget,
  InvalidSourceUrlError,
  isPrivateOrReservedIp,
  UnsafeFetchTargetError,
} from "./url-safety.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("robots.txt parsing and evaluation", () => {
  it("exposes a polite User-Agent with the project URL", () => {
    expect(DEFAULT_USER_AGENT).toContain(DEFAULT_BOT_NAME);
    expect(DEFAULT_USER_AGENT).toContain(
      "https://github.com/erasmust/plataforma",
    );
  });

  it("applies longest-match precedence, Allow-over-Disallow ties and Crawl-delay", () => {
    const parsed = parseRobotsTxt(`
      # General rules
      User-agent: *
      Disallow: /study/
      Allow: /study/courses/
      Disallow: /study/courses/private
      Crawl-delay: 5
    `);

    expect(evaluateRobots(parsed, "/study/other")).toEqual({
      allowed: false,
      crawlDelaySeconds: 5,
    });
    expect(evaluateRobots(parsed, "/study/courses/123")).toEqual({
      allowed: true,
      crawlDelaySeconds: 5,
    });
    expect(evaluateRobots(parsed, "/study/courses/private/1")).toEqual({
      allowed: false,
      crawlDelaySeconds: 5,
    });
  });

  it("caps excessive Crawl-delay values so a hostile robots.txt cannot stall workers", () => {
    const parsed = parseRobotsTxt("User-agent: *\nCrawl-delay: 99999\n");
    expect(evaluateRobots(parsed, "/guide")).toEqual({
      allowed: true,
      crawlDelaySeconds: MAX_CRAWL_DELAY_SECONDS,
    });
  });

  it("prefers a specific user-agent group over *", () => {
    const parsed = parseRobotsTxt(`
      User-agent: *
      Allow: /

      User-agent: ErasmusAcademicBot
      Disallow: /restricted/
      Crawl-delay: 10
    `);

    expect(evaluateRobots(parsed, "/restricted/a")).toEqual({
      allowed: false,
      crawlDelaySeconds: 10,
    });
    expect(evaluateRobots(parsed, "/public/a")).toEqual({
      allowed: true,
      crawlDelaySeconds: 10,
    });
  });

  it("treats empty Disallow as allow-all and supports * and $ wildcards linearly without ReDoS", () => {
    const allowAll = parseRobotsTxt("User-agent: *\nDisallow:\n");
    expect(evaluateRobots(allowAll, "/anything")).toEqual({
      allowed: true,
      crawlDelaySeconds: null,
    });

    const wildcards = parseRobotsTxt(
      "User-agent: *\nDisallow: /*.printable$\nDisallow: /search?*\n",
    );
    expect(evaluateRobots(wildcards, "/guide.printable").allowed).toBe(false);
    expect(evaluateRobots(wildcards, "/guide.printable.pdf").allowed).toBe(
      true,
    );
    expect(evaluateRobots(wildcards, "/search?q=cs").allowed).toBe(false);

    // Pathological backtracking input that would hang naive RegExp engines.
    const adversarial = parseRobotsTxt(
      "User-agent: *\nDisallow: /*a*a*a*a*a*a*a*a*a*a*a*a*a*a*b$\n",
    );
    const start = Date.now();
    expect(evaluateRobots(adversarial, `/${"a".repeat(60)}c`).allowed).toBe(
      true,
    );
    expect(Date.now() - start).toBeLessThan(100);
  });

  it("detects soft-404 HTML responses on /robots.txt (DOMINIO §5.2)", () => {
    expect(
      isSoft404RobotsResponse({
        status: 200,
        finalUrl: "https://syllabus.example.test/NotFound",
        contentType: "text/html; charset=utf-8",
        body: "<!DOCTYPE html><html><body>Not found</body></html>",
      }),
    ).toBe(true);

    expect(
      isSoft404RobotsResponse({
        status: 404,
        finalUrl: "https://example.test/robots.txt",
        contentType: "text/plain",
        body: "Not Found",
      }),
    ).toBe(true);

    expect(
      isSoft404RobotsResponse({
        status: 200,
        finalUrl: "https://example.test/robots.txt",
        contentType: "text/plain; charset=utf-8",
        body: "User-agent: *\nDisallow: /admin/\n",
      }),
    ).toBe(false);
  });

  it("expires cached entries after the configured TTL", () => {
    let nowMs = 1_000;
    const cache = new RobotsCache({ ttlMs: 5_000, now: () => nowMs });
    cache.set("https://example.test", {
      status: "parsed",
      parsed: parseRobotsTxt("User-agent: *\nAllow: /\n"),
      rawRules: "User-agent: *\nAllow: /\n",
      checkedAt: new Date(nowMs),
    });

    expect(cache.get("https://example.test")).not.toBeNull();
    nowMs += 5_000;
    expect(cache.get("https://example.test")).toBeNull();
  });
});

describe("TDM reservation detection", () => {
  it("detects W3C tdm-reservation header and HTML meta tag", () => {
    expect(
      hasTdmReservationHeader(new Headers({ "tdm-reservation": "1" })),
    ).toBe(true);
    expect(
      hasTdmReservationHeader(new Headers({ "tdm-reservation": "0" })),
    ).toBe(false);

    expect(
      hasTdmReservationMeta(
        '<html><head><meta content="1" name="tdm-reservation"></head></html>',
      ),
    ).toBe(true);
    expect(
      hasTdmReservationMeta(
        '<html><head><meta name="tdm-reservation" content="0"></head></html>',
      ),
    ).toBe(false);

    expect(
      detectTdmReservationFromResponse(
        new Headers(),
        "text/html; charset=utf-8",
        bytes('<meta name="tdm-reservation" content="1">'),
      ),
    ).toBe(true);

    expect(
      detectTdmReservationFromResponse(
        new Headers(),
        "application/pdf",
        bytes('<meta name="tdm-reservation" content="1">'),
      ),
    ).toBe(false);
  });
});

describe("dual fingerprinting and normalization extension point (AR-13)", () => {
  it("falls back to raw file SHA-256 when no custom normalizer is used", async () => {
    const fp = await computeFingerprints({
      bytes: bytes("guide content"),
      contentType: "text/plain",
      url: "https://example.test/guide",
    });
    expect(fp.normalizedTextSha256).toBe(fp.fileSha256);
    expect(fp.normalizerVersion).toBe(RAW_BYTES_NORMALIZER_VERSION);
  });

  it("produces identical normalizedTextSha256 when only stripped dynamic stamps differ", async () => {
    const stripStamp: ContentNormalizer = {
      version: "fake-strip-stamp@1",
      normalize: ({ bytes: raw }) =>
        new TextDecoder()
          .decode(raw)
          .replace(/^Signed-At:.*$/gm, "")
          .trim(),
    };

    const a = await computeFingerprints(
      {
        bytes: bytes(
          "Course: Algorithms\nCredits: 6\nSigned-At: 2026-12-01T10:00:00Z",
        ),
        contentType: "text/plain",
        url: "https://example.test/guide",
      },
      stripStamp,
    );
    const b = await computeFingerprints(
      {
        bytes: bytes(
          "Course: Algorithms\nCredits: 6\nSigned-At: 2026-12-01T10:05:00Z",
        ),
        contentType: "text/plain",
        url: "https://example.test/guide",
      },
      stripStamp,
    );

    expect(a.fileSha256).not.toBe(b.fileSha256);
    expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
    expect(a.normalizerVersion).toBe("fake-strip-stamp@1");
  });
});

describe("HostRateLimiter", () => {
  it("enforces per-host spacing without blocking unrelated hosts", async () => {
    let clock = 10_000;
    const sleeps: number[] = [];
    const limiter = new HostRateLimiter({
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });

    expect(await limiter.waitForSlot("a.example.test")).toBe(0);
    // Different host proceeds immediately.
    expect(await limiter.waitForSlot("b.example.test")).toBe(0);
    // Same host must wait the remaining default interval (5 s).
    clock += 1_500;
    expect(await limiter.waitForSlot("a.example.test")).toBe(
      DEFAULT_MIN_INTERVAL_MS - 1_500,
    );
    expect(sleeps).toEqual([3_500]);
  });
});

describe("URL validation and SSRF protection", () => {
  it("accepts public http/https URLs and rejects credentials, non-HTTP schemes and private/metadata hosts by default", () => {
    expect(assertHttpUrl("https://example.test/guide").host).toBe(
      "example.test",
    );
    for (const bad of [
      "file:///etc/passwd",
      "not a url",
      "https://user:pass@example.test/guide",
      "http://localhost/admin",
      "http://127.0.0.1:8080/guide",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.1/internal",
      "http://172.16.0.1/internal",
      "http://192.168.1.1/internal",
      "http://[::1]/internal",
      "http://[::ffff:127.0.0.1]/internal",
      "http://[fe80::1]/internal",
      "http://metadata.google.internal/computeMetadata/v1/",
    ]) {
      expect(() => assertHttpUrl(bad), bad).toThrow(InvalidSourceUrlError);
    }

    // Explicit opt-in for local simulated-server tests.
    expect(
      assertHttpUrl("http://127.0.0.1:3456/guide", {
        allowPrivateAddresses: true,
      }).host,
    ).toBe("127.0.0.1:3456");
  });

  it("classifies private and public IPs accurately and checks DNS resolution", async () => {
    expect(isPrivateOrReservedIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("169.254.169.254")).toBe(true);
    expect(isPrivateOrReservedIp("::ffff:169.254.169.254")).toBe(true);
    expect(isPrivateOrReservedIp("fd00::1")).toBe(true);
    // IPv4-compatible, 6to4, Teredo and local-use NAT64 are never public hosts.
    for (const address of [
      "::127.0.0.1",
      "2002:7f00:1::",
      "2001:0:7f00:1::",
      "64:ff9b:1::7f00:1",
    ])
      expect(isPrivateOrReservedIp(address), address).toBe(true);
    // Public neighbours of those ranges stay reachable.
    for (const address of [
      "2001:4860:4860::8888",
      "2003::1",
      "2606:4700:4700::1111",
      "64:ff9b::808:808",
    ])
      expect(isPrivateOrReservedIp(address), address).toBe(false);
    expect(isPrivateOrReservedIp("93.184.216.34")).toBe(false);
    expect(isPrivateOrReservedIp("2606:2800:220:1:248:1893:25c8:1946")).toBe(
      false,
    );

    await expect(
      assertSafeFetchTarget(new URL("https://evil.example.test/guide"), {
        lookupAddresses: async () => ["169.254.169.254"],
      }),
    ).rejects.toThrow(UnsafeFetchTargetError);

    await expect(
      assertSafeFetchTarget(new URL("https://public.example.test/guide"), {
        lookupAddresses: async () => ["93.184.216.34"],
      }),
    ).resolves.toBeUndefined();
  });
});
