/**
 * Largest body our API reads. A proposal draft is the largest legitimate one:
 * this must stay above `MAX_PROPOSAL_DRAFT_BYTES`.
 */
export const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;

export type JsonBody =
  | { ok: true; body: unknown }
  | { ok: false; error: "invalid"; status: 400 }
  | { ok: false; error: "too_large"; status: 413 };

const TOO_LARGE = { ok: false, error: "too_large", status: 413 } as const;

/**
 * Reads a JSON body without holding more than the limit in memory. Call it
 * only after checking the session. The declared length is a shortcut: what
 * counts is what arrives.
 */
export async function readJsonBody(
  request: Request,
  limit = MAX_JSON_BODY_BYTES,
): Promise<JsonBody> {
  if (Number(request.headers.get("content-length")) > limit) return TOO_LARGE;
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    // Leaving the loop cancels the rest of the stream.
    for await (const chunk of request.body ?? []) {
      size += chunk.byteLength;
      if (size > limit) return TOO_LARGE;
      text += decoder.decode(chunk, { stream: true });
    }
    return { ok: true, body: JSON.parse(text + decoder.decode()) };
  } catch {
    return { ok: false, error: "invalid", status: 400 };
  }
}
