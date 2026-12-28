import { getActor } from "@ea/identity";
import { exportProposalVersion, getProposalVersionExport } from "@ea/mobility";

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store",
} as const;

type RouteContext = {
  params: Promise<{ versionId: string }>;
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
    | "not_found"
    | "too_large",
): number {
  switch (error) {
    case "unauthenticated":
      return 401;
    case "forbidden":
    case "mfa_required":
      return 403;
    case "not_found":
      return 404;
    case "invalid":
      return 400;
    case "too_large":
      return 413;
  }
}

type ExportOk = {
  bytes: Uint8Array;
  version: { versionNumber: number };
};

function pdfResponse(result: ExportOk): Response {
  return new Response(Buffer.from(result.bytes), {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="propuesta-no-oficial-v${result.version.versionNumber}.pdf"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}

/** Creates the PDF export if needed (idempotent). The only way to create one. */
export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const actor = await getActor(request.headers);
  const { versionId } = await context.params;
  const result = await exportProposalVersion(actor, versionId);
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return pdfResponse(result);
}

/**
 * Read-only (S-17): serves the PDF if it was already generated and answers 404
 * otherwise. It never writes blobs, rows or audit events.
 */
export async function GET(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const actor = await getActor(request.headers);
  const { versionId } = await context.params;
  const result = await getProposalVersionExport(actor, versionId);
  if (!result.ok) {
    return jsonError(result.error, statusForError(result.error));
  }
  return pdfResponse(result);
}
