import { type Actor, getActor } from "@ea/identity";
import { OTHER_ACCOUNT_STATUS, PAGE_ACCOUNT_HEADER } from "./page-account";

/**
 * The answer to a write whose page was drawn for another account; null to go
 * on. A page that names no account is refused too: it is older than this check
 * or was drawn with nobody signed in, and nothing says whose data it carries.
 * Without a session there is nothing to compare: the route answers 401.
 */
export function refuseOtherAccount(
  actor: Actor,
  headers: Headers,
): Response | null {
  if (actor.kind !== "user") return null;
  const account = headers.get(PAGE_ACCOUNT_HEADER);
  if (account === actor.userId) return null;
  return Response.json(
    { error: account ? "other_account" : "page_account_required" },
    {
      status: OTHER_ACCOUNT_STATUS,
      headers: { "cache-control": "private, no-store" },
    },
  );
}

/**
 * Wraps every handler of the student API that writes. It decides before the
 * body is read; permissions are still up to the central authorization.
 */
export function pageWrite<Context extends unknown[]>(
  handle: (
    request: Request,
    actor: Actor,
    ...context: Context
  ) => Promise<Response>,
): (request: Request, ...context: Context) => Promise<Response> {
  return async (request, ...context) => {
    const actor = await getActor(request.headers);
    return (
      refuseOtherAccount(actor, request.headers) ??
      handle(request, actor, ...context)
    );
  };
}

/**
 * Steps of signing in and out, done from pages that belong to no account, or
 * that leave no data behind. Any other write of Better Auth needs the page.
 */
const OPEN_STEPS = [
  "/sign-in/",
  "/sign-up/",
  "/sign-out",
  "/request-password-reset",
  "/reset-password",
  "/send-verification-email",
  "/two-factor/verify-",
];

/** The same check for a write that Better Auth handles. */
export async function refuseOtherAccountStep(
  request: Request,
): Promise<Response | null> {
  const step = new URL(request.url).pathname.replace(/^\/api\/auth/, "");
  if (step === "/sign-out") return null;
  if (
    !request.headers.has(PAGE_ACCOUNT_HEADER) &&
    OPEN_STEPS.some((open) => step.startsWith(open))
  )
    return null;
  return refuseOtherAccount(await getActor(request.headers), request.headers);
}
