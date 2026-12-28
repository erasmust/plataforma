import { getAuth, setAuthBackgroundTaskHandler } from "@ea/identity";
import { registerMobilityAccountDeletionCleanup } from "@ea/mobility";
import { toNextJsHandler } from "better-auth/next-js";
import { after } from "next/server";
import { refuseOtherAccountStep } from "../../../../lib/page-write";

// Never prerendered, and nothing is read from the environment at import or
// build time: the Better Auth instance is created on the first request.
export const dynamic = "force-dynamic";

function handler() {
  // Schedule email sends and background cleanup after the HTTP response so
  // /request-password-reset does not leak account existence via mail latency.
  setAuthBackgroundTaskHandler(after);
  // Account deletion (S-07) also removes the mutable mobility data of the user.
  // `@ea/identity` cannot import `@ea/mobility` (ADR-014), so the gate plugs it
  // in; registering again under the same name is harmless.
  registerMobilityAccountDeletionCleanup();
  return toNextJsHandler(getAuth());
}

export function GET(request: Request): Promise<Response> {
  return handler().GET(request);
}

export async function POST(request: Request): Promise<Response> {
  return (await refuseOtherAccountStep(request)) ?? handler().POST(request);
}
