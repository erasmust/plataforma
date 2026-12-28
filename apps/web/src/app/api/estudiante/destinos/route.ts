import { getActor } from "@ea/identity";
import {
  addDestinationInterest,
  clearDestinationInterests,
  listDestinationInterests,
} from "@ea/mobility";
import { readJsonBody } from "../../../../lib/json-body";

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store",
} as const;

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
    | "context_required"
    | "conflict"
    | "limit",
): number {
  switch (error) {
    case "unauthenticated":
      return 401;
    case "forbidden":
    case "mfa_required":
      return 403;
    case "context_required":
    case "conflict":
    case "limit":
      return 409;
    case "invalid":
    case "reference":
      return 400;
  }
}

export async function GET(request: Request): Promise<Response> {
  const actor = await getActor(request.headers);
  const url = new URL(request.url);
  const ownerUserId = url.searchParams.get("ownerUserId") ?? undefined;
  const result = await listDestinationInterests(actor, { ownerUserId });
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return Response.json(
    { interests: result.interests },
    { status: 200, headers: PRIVATE_HEADERS },
  );
}

export async function POST(request: Request): Promise<Response> {
  const actor = await getActor(request.headers);
  if (actor.kind !== "user") {
    return jsonError("unauthenticated", 401);
  }
  const read = await readJsonBody(request);
  if (!read.ok) return jsonError(read.error, read.status);
  const result = await addDestinationInterest(actor, read.body);
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return Response.json(
    { interest: result.interest },
    { status: 201, headers: PRIVATE_HEADERS },
  );
}

export async function DELETE(request: Request): Promise<Response> {
  const actor = await getActor(request.headers);
  const url = new URL(request.url);
  const ownerUserId = url.searchParams.get("ownerUserId") ?? undefined;
  const result = await clearDestinationInterests(actor, { ownerUserId });
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return Response.json(
    { deletedCount: result.deletedCount, ids: result.ids },
    { status: 200, headers: PRIVATE_HEADERS },
  );
}
