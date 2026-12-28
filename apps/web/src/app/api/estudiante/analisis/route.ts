import {
  listDestinationAnalyses,
  type RequestAnalysisResult,
  requestAnalysisInputSchema,
  requestDestinationAnalysis,
} from "@ea/engine";
import { getActor } from "@ea/identity";
import { pageWrite } from "../../../../lib/page-write";

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store",
} as const;

// The job carries only analysisId. Academic inputs come from the authorized
// profile and the server, never from unpersisted client overrides.
const studentRequest = requestAnalysisInputSchema
  .pick({
    destinationInstitutionId: true,
    contextId: true,
    ownerUserId: true,
  })
  .strict();

type AnalysisRouteError = Extract<
  RequestAnalysisResult,
  { ok: false }
>["error"];

function jsonError(error: AnalysisRouteError, status: number): Response {
  return Response.json({ error }, { status, headers: PRIVATE_HEADERS });
}

function statusForError(error: AnalysisRouteError): number {
  switch (error) {
    case "unauthenticated":
      return 401;
    case "forbidden":
    case "mfa_required":
      return 403;
    case "context_required":
    case "origin_courses_required":
      return 409;
    case "analysis_capacity_exceeded":
      return 422;
    case "invalid":
    case "same_institution":
    case "reference":
      return 400;
  }
}

export async function GET(request: Request): Promise<Response> {
  const actor = await getActor(request.headers);
  const url = new URL(request.url);
  const ownerUserId = url.searchParams.get("ownerUserId") ?? undefined;
  const result = await listDestinationAnalyses(actor, { ownerUserId });
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return Response.json(
    { analyses: result.analyses },
    { status: 200, headers: PRIVATE_HEADERS },
  );
}

export const POST = pageWrite(async (request, actor) => {
  if (actor.kind !== "user") {
    return jsonError("unauthenticated", 401);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("invalid", 400);
  }
  const parsedBody = studentRequest.safeParse(body);
  if (!parsedBody.success) {
    return jsonError("invalid", 400);
  }
  const result = await requestDestinationAnalysis(actor, parsedBody.data);
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return Response.json(
    {
      analysis: result.analysis,
      reused: result.reused,
      enqueued: result.enqueued,
      jobId: result.jobId,
    },
    { status: result.reused ? 200 : 201, headers: PRIVATE_HEADERS },
  );
});
