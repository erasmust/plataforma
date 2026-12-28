import {
  type Action,
  type Actor,
  authorize,
  GLOBAL_RESOURCE,
  type GlobalResource,
  getActor,
  type ResourceFor,
} from "@ea/identity";
import { headers } from "next/headers";
import { forbidden, redirect } from "next/navigation";

type SignedInActor = Extract<Actor, { kind: "user" }>;

/** Global actions may omit the resource; every other one must pass it. */
type ResourceArg<A extends Action> = ResourceFor[A] extends GlobalResource
  ? [resource?: GlobalResource]
  : [resource: ResourceFor[A]];

/**
 * The gate of every protected page. It only translates the decision of the
 * central authorization (`authorize`) into navigation; it holds no rules.
 *
 * Call it at the top of each protected `page.tsx`: layouts do not run again on
 * client-side navigation, so a check in a layout alone is not enough.
 *
 * `currentPath` is the path of the page, where sign-in returns to: a constant
 * of the caller, whose only variable parts are its own encoded parameters.
 * `/entrar` checks it again (`safeNextPath`). The resource, when the action needs
 * one, is built from data read from the database, never from the request.
 */
export async function requireAccess(
  action: "catalog.public.read",
  currentPath: string,
  ...resource: ResourceArg<"catalog.public.read">
): Promise<Actor>;
export async function requireAccess<
  A extends Exclude<Action, "catalog.public.read">,
>(
  action: A,
  currentPath: string,
  ...resource: ResourceArg<A>
): Promise<SignedInActor>;
export async function requireAccess<A extends Action>(
  action: A,
  currentPath: string,
  ...[resource]: ResourceArg<A>
): Promise<Actor> {
  const actor = await getActor(await headers());
  const decision = authorize(
    actor,
    action,
    (resource ?? GLOBAL_RESOURCE) as ResourceFor[A],
  );
  if (
    decision.allowed &&
    (actor.kind === "user" || action === "catalog.public.read")
  ) {
    return actor;
  }
  const reason = decision.allowed ? "unauthenticated" : decision.reason;
  switch (reason) {
    case "unauthenticated":
      return redirect(`/entrar?siguiente=${encodeURIComponent(currentPath)}`);
    case "mfa_required":
      return redirect("/cuenta/seguridad?motivo=equipo");
    default:
      return forbidden();
  }
}
