import { getActor } from "@ea/identity";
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
export async function POST(request: Request): Promise<Response> {
  const actor = await getActor(request.headers);
  if (actor.kind !== "user")
    return Response.json(
      { error: "unauthenticated" },
      { status: 401, headers: PRIVATE_HEADERS },
    );
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const input = parseAddBlockInput(body);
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
}
