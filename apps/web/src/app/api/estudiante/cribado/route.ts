import { type ScreeningError, screenDestinationsForStudent } from "@ea/engine";
import { getActor } from "@ea/identity";
import { madridDate } from "../../../../lib/madrid-date";

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store",
} as const;

function jsonError(error: ScreeningError, status: number): Response {
  return Response.json({ error }, { status, headers: PRIVATE_HEADERS });
}

function statusForError(error: ScreeningError): number {
  switch (error) {
    case "unauthenticated":
      return 401;
    case "forbidden":
    case "mfa_required":
      return 403;
    case "invalid":
      return 400;
  }
}

function optionalQueryParam(
  params: URLSearchParams,
  name: string,
): string | undefined {
  return params.has(name) ? (params.get(name) ?? "") : undefined;
}

export async function GET(request: Request): Promise<Response> {
  const actor = await getActor(request.headers);
  const url = new URL(request.url);
  const now = new Date();

  const result = await screenDestinationsForStudent(
    actor,
    {
      asOf: madridDate(now),
      callId: optionalQueryParam(url.searchParams, "callId"),
      programmeId: optionalQueryParam(url.searchParams, "programmeId"),
      contextId: optionalQueryParam(url.searchParams, "contextId"),
      ownerUserId: optionalQueryParam(url.searchParams, "ownerUserId"),
    },
    now,
  );

  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }

  return Response.json(
    { screening: result.screening },
    { status: 200, headers: PRIVATE_HEADERS },
  );
}
