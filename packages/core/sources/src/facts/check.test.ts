import { describe, expect, it } from "vitest";
import { HostRateLimiter } from "../rate-limiter.ts";
import { RobotsCache } from "../robots.ts";
import { checkQuotes, quoteAppears, renewQuotes } from "./check.ts";
import { fact, plainFact, quote } from "./fixture.ts";

const page = (body: string) =>
  new Response(`<html><body>${body}${"<p>relleno </p>".repeat(60)}</body>`, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });

async function check(
  answers: Record<string, () => Response>,
  quotes: ReturnType<typeof quote>[],
) {
  const asked: string[] = [];
  const checks = await checkQuotes(
    [
      {
        scope: "city:alfa",
        facts: quotes.map((item, i) => fact({ id: `f${i}`, evidence: [item] })),
        unchecked: [],
      },
    ],
    {
      fetchFn: (async (url: string) => {
        asked.push(url);
        return (
          answers[new URL(url).pathname]?.() ??
          new Response("", { status: 404 })
        );
      }) as unknown as typeof fetch,
      lookupAddresses: async () => ["93.184.216.34"],
      robotsCache: new RobotsCache(),
      rateLimiter: new HostRateLimiter({ sleep: async () => {} }),
      sleep: async () => {},
      maxAttempts: 1,
    },
  );
  return {
    checks: checks.map(({ status, reason }) => ({ status, reason })),
    asked,
  };
}

describe("the sites that are not a source", () => {
  it("are never opened, even if a quote of theirs got this far", async () => {
    const { checks, asked } = await check({}, [
      quote({ url: "https://www.numbeo.com/rooms" }),
    ]);
    expect(checks).toMatchObject([{ status: "unreadable" }]);
    expect(asked).toEqual([]);
  });
});

describe("checking the quotes", () => {
  it("opens a page once and tells the ones that remain from the ones that do not", async () => {
    const { checks, asked } = await check(
      {
        "/rooms": () =>
          page(
            "<table><td>A <b>room</b> costs</td>\n<td>400&nbsp;EUR</td></table>",
          ),
      },
      [
        quote({ quote: "A room costs 400 EUR" }),
        quote({
          quote: "A room costs 380 EUR",
          url: "https://www.uni.test/rooms#a",
        }),
      ],
    );
    expect(checks).toEqual([{ status: "found" }, { status: "changed" }]);
    expect(asked.filter((url) => url.endsWith("/rooms"))).toHaveLength(1);
  });

  it("does not open what robots.txt closes, and does not call it a change", async () => {
    const { checks, asked } = await check(
      {
        "/robots.txt": () =>
          new Response("User-agent: *\nDisallow: /rooms", {
            headers: { "content-type": "text/plain" },
          }),
        "/rooms": () => page("A room costs 400 EUR per month"),
      },
      [quote()],
    );
    expect(checks).toEqual([
      { status: "unreadable", reason: "ROBOTS_DISALLOWED" },
    ]);
    expect(asked.some((url) => url.endsWith("/rooms"))).toBe(false);
  });

  it("does not take an error or an empty shell for a change", async () => {
    expect((await check({}, [quote()])).checks).toEqual([
      { status: "unreadable", reason: "HTTP_404" },
    ]);
    const shell = () =>
      new Response("<div id=app></div><script>A room costs</script>", {
        headers: { "content-type": "text/html" },
      });
    expect((await check({ "/rooms": shell }, [quote()])).checks).toEqual([
      { status: "unreadable", reason: "NO_TEXT" },
    ]);
  });

  it("asks for the same letters, not for the same spaces", () => {
    expect(quoteAppears("400 € al mes", "son 400\u00a0€\nal mes")).toBe(true);
    expect(quoteAppears("400 € al mes", "son 400 € Al mes")).toBe(false);
  });

  it("follows the pieces of a quote with something left out", () => {
    const page = "Student. One zone: NOK 302. Adult: NOK 505";
    expect(quoteAppears("Student […] NOK 302", page)).toBe(true);
    expect(quoteAppears("Adult […] NOK 302", page)).toBe(false);
  });

  it("renews only what was read again and names no course, no day and no estimate", () => {
    const files = [
      {
        scope: "city:alfa",
        facts: [
          fact({ id: "same" }),
          fact({ id: "gone" }),
          plainFact({ id: "dated", course: "2026-27" }),
          plainFact({ id: "day", date: { from: "2027-02-01" } }),
          fact({
            id: "ours",
            estimate: { method: { es: "Suma" }, year: 2025 },
          }),
        ],
        unchecked: [],
      },
    ];
    const checks = files[0]?.facts.map(({ id }) => ({
      scope: "city:alfa",
      id,
      url: quote().url,
      quote: quote().quote,
      status: id === "gone" ? ("changed" as const) : ("found" as const),
    }));
    const [renewed] = renewQuotes(files, checks ?? [], "2027-08-20");
    expect(renewed?.facts.map(({ evidence }) => evidence[0])).toMatchObject([
      { checkedOn: "2027-08-20", reviewBy: "2028-08-31" },
      { checkedOn: "2027-01-02", reviewBy: "2027-08-31" },
      { checkedOn: "2027-01-02", reviewBy: "2027-08-31" },
      { checkedOn: "2027-01-02", reviewBy: "2027-08-31" },
      { checkedOn: "2027-01-02", reviewBy: "2027-08-31" },
    ]);
  });
});
