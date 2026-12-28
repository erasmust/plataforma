import { recordHomeVisit } from "@ea/mobility";
import { pageWrite } from "../../../../../lib/page-write";

const STATUS = {
  unauthenticated: 401,
  forbidden: 403,
  mfa_required: 403,
} as const;

/**
 * POST /api/estudiante/inicio/visita (M6-08): records a view of the home by
 * the signed-in student. No body: whose visit it is comes from the session.
 */
export const POST = pageWrite(async (_request, actor) => {
  const result = await recordHomeVisit(actor);
  if (!result.ok)
    return Response.json(
      { error: result.error },
      {
        status: STATUS[result.error],
        headers: { "cache-control": "private, no-store" },
      },
    );
  return new Response(null, {
    status: 204,
    headers: { "cache-control": "private, no-store" },
  });
});
