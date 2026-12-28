import { getActor } from "@ea/identity";
import {
  deleteStudentContext,
  getStudentContext,
  saveStudentContext,
  saveStudentOriginCourses,
} from "@ea/mobility";
import { readJsonBody } from "../../../../../lib/json-body";

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store",
} as const;

type RouteContext = {
  params: Promise<{ contextId: string }>;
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
    | "conflict",
): number {
  switch (error) {
    case "unauthenticated":
      return 401;
    case "forbidden":
    case "mfa_required":
      return 403;
    case "invalid":
    case "reference":
      return 400;
    case "conflict":
      return 409;
  }
}

export async function GET(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const actor = await getActor(request.headers);
  const { contextId } = await context.params;
  const result = await getStudentContext(actor, { contextId });
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  if (!result.context) {
    return jsonError("forbidden", 403);
  }
  return Response.json(
    { context: result.context },
    { status: 200, headers: PRIVATE_HEADERS },
  );
}

export async function PUT(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const actor = await getActor(request.headers);
  if (actor.kind !== "user") {
    return jsonError("unauthenticated", 401);
  }
  const { contextId } = await context.params;
  const read = await readJsonBody(request);
  if (!read.ok) return jsonError(read.error, read.status);
  const result = await saveStudentContext(actor, read.body, { contextId });
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return Response.json(
    { context: result.context, created: result.created },
    { status: 200, headers: PRIVATE_HEADERS },
  );
}

export async function PATCH(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const actor = await getActor(request.headers);
  if (actor.kind !== "user") {
    return jsonError("unauthenticated", 401);
  }
  const { contextId } = await context.params;
  const read = await readJsonBody(request);
  if (!read.ok) return jsonError(read.error, read.status);
  const result = await saveStudentOriginCourses(actor, read.body, {
    contextId,
  });
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return Response.json(
    { context: result.context },
    { status: 200, headers: PRIVATE_HEADERS },
  );
}

export async function DELETE(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const actor = await getActor(request.headers);
  const { contextId } = await context.params;
  const result = await deleteStudentContext(actor, { contextId });
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  if (!result.deleted) {
    return jsonError("forbidden", 403);
  }
  return Response.json(
    { deleted: result.deleted, id: result.id },
    { status: 200, headers: PRIVATE_HEADERS },
  );
}
