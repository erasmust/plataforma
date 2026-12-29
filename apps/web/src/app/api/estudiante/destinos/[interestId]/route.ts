import { getActor } from "@ea/identity";
import {
  getDestinationInterest,
  listProposalDrafts,
  removeDestinationInterest,
  updateDestinationInterest,
} from "@ea/mobility";
import { readJsonBody } from "../../../../../lib/json-body";
import { pageWrite } from "../../../../../lib/page-write";

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store",
} as const;

type RouteContext = {
  params: Promise<{ interestId: string }>;
};

function jsonError(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: PRIVATE_HEADERS });
}

function statusForError(
  error:
    | "unauthenticated"
    | "forbidden"
    | "mfa_required"
    | "invalid"
    | "reference"
    | "limit",
): number {
  switch (error) {
    case "unauthenticated":
      return 401;
    case "forbidden":
    case "mfa_required":
      return 403;
    case "limit":
      return 409;
    case "invalid":
    case "reference":
      return 400;
  }
}

export async function GET(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const actor = await getActor(request.headers);
  const { interestId } = await context.params;
  const result = await getDestinationInterest(actor, interestId);
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return Response.json(
    { interest: result.interest },
    { status: 200, headers: PRIVATE_HEADERS },
  );
}

export const PATCH = pageWrite(async (request, actor, ctx: RouteContext) => {
  if (actor.kind !== "user") {
    return jsonError("unauthenticated", 401);
  }
  const { interestId } = await ctx.params;
  const read = await readJsonBody(request);
  if (!read.ok) return jsonError(read.error, read.status);
  const result = await updateDestinationInterest(actor, interestId, read.body);
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return Response.json(
    { interest: result.interest },
    { status: 200, headers: PRIVATE_HEADERS },
  );
});

export const DELETE = pageWrite(async (_request, actor, ctx: RouteContext) => {
  const { interestId } = await ctx.params;
  const result = await removeDestinationInterest(actor, interestId);
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  // Its proposal stays: the page tells where, now that it leaves the others.
  // It is already out, so failing to read this does not make it an error: it
  // is not known then (null), which is not the same as not having one.
  const drafts = await listProposalDrafts(actor).catch(() => null);
  const hasProposal = drafts?.ok
    ? drafts.drafts.some(
        (d) =>
          d.destinationInstitutionId ===
          result.interest.destinationInstitutionId,
      )
    : null;
  return Response.json(
    {
      deleted: result.deleted,
      id: result.id,
      interest: result.interest,
      hasProposal,
    },
    { status: 200, headers: PRIVATE_HEADERS },
  );
});
