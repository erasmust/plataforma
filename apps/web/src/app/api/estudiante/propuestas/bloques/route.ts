import { readJsonBody } from "../../../../../lib/json-body";
import { pageWrite } from "../../../../../lib/page-write";
import {
  addAnalysisBlockToDraft,
  parseAddBlockInput,
} from "../../../../estudiante/propuestas/add-block-service";

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store",
} as const;

const STATUS = {
  unauthenticated: 401,
  forbidden: 403,
  mfa_required: 403,
  invalid: 400,
  too_large: 413,
  not_ready: 409,
  context_required: 409,
  conflict: 409,
  overlap: 409,
} as const;

/**
 * POST /api/estudiante/propuestas/bloques (M6-05): adds one block of the
 * student's own analysis to their draft for that destination. Body:
 * `{ analysisId, blockId, alsoBlockIds?, expectedDraftId?, expectedRevision?,
 * replaceBlockIds? }`. The expected draft and revision always go together;
 * a revision without the key is an older page and gets `409 conflict`.
 * Several blocks are saved together or not at all. Never creates a saved
 * version.
 */
export const POST = pageWrite(async (request, actor) => {
  if (actor.kind !== "user")
    return Response.json(
      { error: "unauthenticated" },
      { status: 401, headers: PRIVATE_HEADERS },
    );
  const read = await readJsonBody(request);
  if (!read.ok)
    return Response.json(
      { error: read.error },
      { status: read.status, headers: PRIVATE_HEADERS },
    );
  const input = parseAddBlockInput(read.body);
  if (!input)
    return Response.json(
      { error: "invalid" },
      { status: 400, headers: PRIVATE_HEADERS },
    );
  if (input === "conflict")
    return Response.json(
      { error: "conflict" },
      { status: 409, headers: PRIVATE_HEADERS },
    );
  const result = await addAnalysisBlockToDraft(actor, input);
  if (!result.ok) {
    const { ok: _ok, ...error } = result;
    return Response.json(error, {
      status: STATUS[result.error],
      headers: PRIVATE_HEADERS,
    });
  }
  const { ok: _ok, ...success } = result;
  return Response.json(success, {
    status: result.created ? 201 : 200,
    headers: PRIVATE_HEADERS,
  });
});
