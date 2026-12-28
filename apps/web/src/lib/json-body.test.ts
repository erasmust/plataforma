import { describe, expect, it } from "vitest";
import { MAX_JSON_BODY_BYTES, readJsonBody } from "./json-body.ts";

const post = (body: BodyInit | null, headers?: Record<string, string>) =>
  new Request("http://localhost/api", {
    method: "POST",
    body,
    headers,
    duplex: "half",
  } as RequestInit);

describe("readJsonBody", () => {
  it("reads JSON, also when a character is split between chunks", async () => {
    const bytes = new TextEncoder().encode('{"title":"Año"}');
    const split = bytes.indexOf(0xc3) + 1;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, split));
        controller.enqueue(bytes.slice(split));
        controller.close();
      },
    });
    expect(await readJsonBody(post(stream))).toEqual({
      ok: true,
      body: { title: "Año" },
    });
  });

  it("accepts a body at the limit", async () => {
    const text = JSON.stringify("x".repeat(MAX_JSON_BODY_BYTES - 2));
    expect((await readJsonBody(post(text))).ok).toBe(true);
  });

  it("accepts a smaller limit", async () => {
    expect(await readJsonBody(post('"abcdef"'), 8)).toMatchObject({ ok: true });
    expect(await readJsonBody(post('"abcdefg"'), 8)).toMatchObject({
      ok: false,
      status: 413,
    });
  });

  it("answers 413 above the limit without reading the rest", async () => {
    const tooLarge = { ok: false, error: "too_large", status: 413 };
    const chunk = new Uint8Array(64 * 1024).fill(0x20);
    let sent = 0;
    let cancelled = false;
    const endless = new ReadableStream({
      pull(controller) {
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    expect(await readJsonBody(post(endless))).toEqual(tooLarge);
    expect(cancelled).toBe(true);
    expect(sent).toBeLessThan(MAX_JSON_BODY_BYTES + 4 * chunk.byteLength);

    const declared = post("{}", {
      "content-length": String(MAX_JSON_BODY_BYTES + 1),
    });
    expect(await readJsonBody(declared)).toEqual(tooLarge);
  });

  it.each([["{"], [null]])("answers 400 to %j", async (body) => {
    expect(await readJsonBody(post(body))).toEqual({
      ok: false,
      error: "invalid",
      status: 400,
    });
  });
});
