import { accountFetch } from "../../../lib/account-fetch";
import { reportSessionEnded } from "../../../lib/session-ended";

/**
 * Only call from an explicit download action. POST reuses the saved export.
 * False when the session has ended: its own notice already says so.
 */
export async function downloadProposalPdf(
  versionId: string,
  filename: string,
): Promise<boolean> {
  const response = await accountFetch(
    `/api/estudiante/propuestas/versiones/${encodeURIComponent(versionId)}/exportar`,
    { method: "POST" },
  );
  if (reportSessionEnded(response)) return false;
  if (
    !response.ok ||
    response.headers.get("content-type")?.split(";")[0]?.trim() !==
      "application/pdf"
  ) {
    throw new Error("Cannot export proposal");
  }
  const blob = await response.blob();
  if (!blob.size) throw new Error("Empty proposal export");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  try {
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return true;
}
