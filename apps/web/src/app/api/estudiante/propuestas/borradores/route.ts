import { getActor } from "@ea/identity";
import { listProposalDrafts, saveProposalDraft } from "@ea/mobility";
import { readJsonBody } from "../../../../../lib/json-body";
import { pageWrite } from "../../../../../lib/page-write";
import { studentDraftInput } from "../../../../estudiante/propuestas/honest-status";
import { attributeProposal } from "../../../../estudiante/propuestas/honest-status-service";

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store",
} as const;

function jsonError(
  error: string,
  status: number,
  extra: Record<string, unknown> = {},
): Response {
  return Response.json(
    { error, ...extra },
    { status, headers: PRIVATE_HEADERS },
  );
}

function statusForError(
  error:
    | "unauthenticated"
    | "forbidden"
    | "mfa_required"
    | "invalid"
    | "context_required"
    | "reference"
    | "too_large"
    | "conflict",
): number {
  switch (error) {
    case "unauthenticated":
      return 401;
    case "forbidden":
    case "mfa_required":
      return 403;
    case "context_required":
    case "conflict":
      return 409;
    case "too_large":
      return 413;
    case "invalid":
    case "reference":
      return 400;
  }
}

export async function GET(request: Request): Promise<Response> {
  const actor = await getActor(request.headers);
  const url = new URL(request.url);
  const ownerUserId = url.searchParams.get("ownerUserId") ?? undefined;
  const result = await listProposalDrafts(actor, { ownerUserId });
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return Response.json(
    { drafts: result.drafts },
    { status: 200, headers: PRIVATE_HEADERS },
  );
}

export const PUT = pageWrite(async (request, actor) => {
  if (actor.kind !== "user") {
    return jsonError("unauthenticated", 401);
  }
  const read = await readJsonBody(request);
  if (!read.ok) return jsonError(read.error, read.status);
  // A student never chooses a block's status (M6-11, decision 4).
  const result = await saveProposalDraft(actor, studentDraftInput(read.body), {
    attribute: attributeProposal,
  });
  if (!result.ok) {
    if (result.error === "conflict") {
      return jsonError("conflict", 409, {
        currentRevision: result.currentRevision,
      });
    }
    return jsonError(result.error, statusForError(result.error));
  }
  return Response.json(
    { draft: result.draft, created: result.created },
    { status: result.created ? 201 : 200, headers: PRIVATE_HEADERS },
  );
});
