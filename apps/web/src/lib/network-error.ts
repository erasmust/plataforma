import { accountFetch } from "./account-fetch";

/** Code of the answer that stands for a request the server never answered. */
const NETWORK_ERROR = "NETWORK_ERROR";

/**
 * `fetch` for the authentication client. Without a connection `fetch` throws,
 * and the client lets it through, so every form would need its own `try`.
 * Here it becomes one more error answer, which the forms already handle.
 * The body is read here too: the connection can drop halfway through it. A
 * refusal keeps its status even then, because it already says what happened.
 */
export async function fetchOrNetworkError(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  let response: Response | null = null;
  try {
    response = await accountFetch(input, init);
    await response.clone().arrayBuffer();
    return response;
  } catch {
    return response && response.status >= 400
      ? new Response(null, { status: response.status })
      : Response.json({ code: NETWORK_ERROR }, { status: 503 });
  }
}

export function isNetworkError(
  error: { code?: string | undefined } | null | undefined,
): boolean {
  return error?.code === NETWORK_ERROR;
}

/**
 * Text of `Common` for a failure that says nothing about what was typed; null
 * when the server did look at it and refused it.
 */
export function serviceError(
  error: { code?: string | undefined; status: number } | null,
): "networkError" | "serverError" | "tooManyAttemptsShort" | null {
  if (isNetworkError(error)) return "networkError";
  if (!error) return null;
  if (error.status === 429) return "tooManyAttemptsShort";
  return error.status >= 500 ? "serverError" : null;
}
