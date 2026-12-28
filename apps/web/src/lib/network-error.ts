/** Code of the answer that stands for a request the server never answered. */
const NETWORK_ERROR = "NETWORK_ERROR";

/**
 * `fetch` for the authentication client. Without a connection `fetch` throws,
 * and the client lets it through, so every form would need its own `try`.
 * Here it becomes one more error answer, which the forms already handle.
 * The body is read here too: the connection can drop halfway through it.
 */
export async function fetchOrNetworkError(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  try {
    const response = await fetch(input, init);
    await response.clone().arrayBuffer();
    return response;
  } catch {
    return Response.json({ code: NETWORK_ERROR }, { status: 503 });
  }
}

export function isNetworkError(
  error: { code?: string | undefined } | null | undefined,
): boolean {
  return error?.code === NETWORK_ERROR;
}
