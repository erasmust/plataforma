"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { downloadProposalPdf } from "./download-pdf";

/**
 * Creates (idempotently) and downloads the «NO OFICIAL» PDF of an immutable
 * proposal version. The outcome is announced in a polite live region.
 */
export function ProposalExportButton({
  versionId,
  versionNumber,
  filename,
  appearance = "table",
}: {
  versionId: string;
  versionNumber: number;
  /** Home has only the version number and keeps its existing generic name. */
  filename?: string;
  /**
   * "home": the canvas card button, «PDF NO OFICIAL», with the message below.
   * "card": the label of the versions list, as wide as its card.
   */
  appearance?: "table" | "card" | "home";
}) {
  const t = useTranslations("StudentProposals");
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<{
    kind: "done" | "error";
    text: string;
  } | null>(null);

  async function handleExport() {
    if (working) return;
    setWorking(true);
    setMessage(null);
    try {
      const downloaded = await downloadProposalPdf(
        versionId,
        filename ?? `propuesta-no-oficial-v${versionNumber}.pdf`,
      );
      if (downloaded)
        setMessage({
          kind: "done",
          text: t("exportPdfDone", { number: versionNumber }),
        });
    } catch {
      setMessage({ kind: "error", text: t("exportPdfError") });
    } finally {
      setWorking(false);
    }
  }

  return (
    <div
      className={`flex flex-col gap-1 ${appearance === "table" ? "items-end" : "items-start"}`}
    >
      {appearance === "home" ? (
        <Button
          type="button"
          variant="outline"
          data-erasmo="pdf"
          onClick={handleExport}
          disabled={working}
          aria-label={t("exportPdfHomeNamed", { number: versionNumber })}
          className="min-h-11 gap-2 bg-surface px-3.5 md:pointer-fine:min-h-10"
        >
          {working ? (
            t("exportPdfWorking")
          ) : (
            <>
              {t("exportPdfShort")}{" "}
              <span className="font-data text-xs tracking-[0.06em] text-accent-text">
                {t("exportPdfUnofficial")}
              </span>
            </>
          )}
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          size={appearance === "card" ? "default" : "sm"}
          data-erasmo="pdf"
          onClick={handleExport}
          disabled={working}
          aria-label={t("exportPdfNamed", { number: versionNumber })}
          className={`min-h-11 bg-surface ${appearance === "card" ? "w-full md:pointer-fine:min-h-10" : "md:pointer-fine:min-h-9"}`}
        >
          {working
            ? t("exportPdfWorking")
            : appearance === "card"
              ? t("exportPdfOf", { number: versionNumber })
              : t("exportPdf")}
        </Button>
      )}
      <p
        aria-live="polite"
        className={
          message?.kind === "error"
            ? "text-xs text-destructive"
            : "text-xs text-muted-foreground"
        }
      >
        {message?.text}
      </p>
    </div>
  );
}
