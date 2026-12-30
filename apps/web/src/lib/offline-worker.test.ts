import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { offlinePage, offlineWorker } from "./offline-worker";

const symbol = readFileSync(
  join(import.meta.dirname, "../app/icon.svg"),
  "utf8",
);
const texts = {
  documentTitle: "No hemos podido abrir la página · Erasmust",
  title: "Sin <conexión>",
  body: "Comprueba tu red.",
  retry: "Reintentar",
};
const page = offlinePage(texts, symbol);

/** Runs the worker with a network of its own; it has no other tool. */
function start(fetch: (request: unknown) => Promise<unknown>) {
  const listeners = new Map<string, (event: unknown) => void>();
  runInNewContext(offlineWorker(page), {
    self: {
      addEventListener: (name: string, listener: (event: unknown) => void) =>
        listeners.set(name, listener),
    },
    fetch,
    Response,
  });
  return async (request: { method: string; mode: string }) => {
    const respondWith = vi.fn();
    listeners.get("fetch")?.({ request, respondWith });
    return respondWith.mock.calls[0]?.[0] as Promise<Response> | undefined;
  };
}

const down = () => Promise.reject(new TypeError("Failed to fetch"));

describe("offline page", () => {
  it("carries the symbol and its texts, and asks for nothing else", () => {
    expect(page).toContain("Sin &lt;conexión&gt;");
    expect(page.match(/<path fill="var\(--logo\)"/g)).toHaveLength(2);
    expect(page).not.toMatch(/<script|<link|<img|url\(|src=/);
  });
});

describe("offline worker", () => {
  it("shows the page when there is no connection", async () => {
    const answer = await start(down)({ method: "GET", mode: "navigate" });
    expect(answer?.status).toBe(503);
    expect(answer?.headers.get("cache-control")).toBe("no-store");
    expect(await answer?.text()).toBe(page);
  });

  it("gives what the server answers, also an error", async () => {
    const error = new Response("", { status: 500 });
    const ask = start(async () => error);
    expect(await ask({ method: "GET", mode: "navigate" })).toBe(error);
  });

  it.each([
    { method: "POST", mode: "navigate" },
    { method: "GET", mode: "cors" },
    { method: "GET", mode: "no-cors" },
  ])("leaves $method in mode $mode to the browser", async (request) => {
    expect(await start(down)(request)).toBeUndefined();
  });

  it("changes when the page changes, so browsers replace it", () => {
    const other = offlinePage({ ...texts, body: "Otro texto." }, symbol);
    expect(offlineWorker(other)).not.toBe(offlineWorker(page));
  });

  it("never stores anything", () => {
    expect(offlineWorker(page)).not.toMatch(/caches|indexedDB|\.put\(/);
  });
});
