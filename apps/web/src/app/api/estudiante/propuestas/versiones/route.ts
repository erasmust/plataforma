import { getActor } from "@ea/identity";
import { listProposalVersions, saveProposalVersion } from "@ea/mobility";
import { readJsonBody } from "../../../../../lib/json-body";
import { pageWrite } from "../../../../../lib/page-write";
import { attributeNewVersion } from "../../../../estudiante/propuestas/honest-status-service";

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
    | "reference"
    | "conflict"
    | "forbidden_wording"
    | "too_large",
): number {
  switch (error) {
    case "unauthenticated":
      return 401;
    case "forbidden":
    case "mfa_required":
      return 403;
    case "conflict":
      return 409;
    case "too_large":
      return 413;
    case "invalid":
    case "forbidden_wording":
    case "reference":
      return 400;
  }
}

export async function GET(request: Request): Promise<Response> {
  const actor = await getActor(request.headers);
  const url = new URL(request.url);
  const ownerUserId = url.searchParams.get("ownerUserId") ?? undefined;
  const destinationInstitutionId =
    url.searchParams.get("destinationInstitutionId") ?? undefined;
  const result = await listProposalVersions(actor, {
    ownerUserId,
    destinationInstitutionId,
  });
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return Response.json(
    { versions: result.versions },
    { status: 200, headers: PRIVATE_HEADERS },
  );
}

export const POST = pageWrite(async (request, actor) => {
  if (actor.kind !== "user") {
    return jsonError("unauthenticated", 401);
  }
  const read = await readJsonBody(request);
  if (!read.ok) return jsonError(read.error, read.status);
  const { body } = read;

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return jsonError("invalid", 400);
  }
  const record = body as Record<string, unknown>;
  if (typeof record.draftId !== "string") {
    return jsonError("invalid", 400);
  }

  const { draftId, ...rest } = record;
  const headerKey = request.headers.get("idempotency-key")?.trim();
  if (headerKey) {
    if (
      rest.idempotencyKey !== undefined &&
      rest.idempotencyKey !== headerKey
    ) {
      return jsonError("invalid", 400);
    }
    if (rest.idempotencyKey === undefined) {
      rest.idempotencyKey = headerKey;
    }
  }

  const result = await saveProposalVersion(
    actor,
    draftId,
    rest,
    new Date(),
    attributeNewVersion,
  );
  if (!result.ok) {
    if (result.currentRevision !== undefined) {
      return jsonError("conflict", 409, {
        currentRevision: result.currentRevision,
      });
    }
    return jsonError(
      result.error,
      statusForError(result.error),
      result.words ? { words: result.words, moreWords: result.moreWords } : {},
    );
  }
  return Response.json(
    { version: result.version, created: result.created },
    { status: result.created ? 201 : 200, headers: PRIVATE_HEADERS },
  );
});
