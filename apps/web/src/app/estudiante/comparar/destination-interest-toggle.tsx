"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "../../../components/ui/button";

export function DestinationInterestToggle({
  destinationInstitutionId,
  offerId,
  interestId,
  appearance = "button",
  destination,
}: {
  destinationInstitutionId: string;
  offerId: string | null;
  interestId: string | null;
  /** «bookmark»: the Explorer's ribbon, named with the destination (M6-10). */
  appearance?: "button" | "bookmark";
  destination?: string;
}) {
  const router = useRouter();
  const t = useTranslations("StudentComparison");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = interestId
        ? await fetch(`/api/estudiante/destinos/${interestId}`, {
            method: "DELETE",
          })
        : await fetch("/api/estudiante/destinos", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              destinationInstitutionId,
              ...(offerId ? { offerId } : {}),
            }),
          });
      if (!response.ok) {
        setError(t("toggleError"));
        return;
      }
      router.refresh();
    } catch {
      setError(t("toggleError"));
    } finally {
      setBusy(false);
    }
  }

  const label = interestId
    ? busy
      ? t("removingInterest")
      : t("removeInterest")
    : busy
      ? t("addingInterest")
      : t("addInterest");

  if (appearance === "bookmark")
    return (
      <span className="flex flex-col items-center">
        <button
          type="button"
          onClick={handleClick}
          disabled={busy}
          aria-pressed={interestId !== null}
          aria-label={t(
            interestId ? "removeInterestNamed" : "addInterestNamed",
            {
              destination: destination ?? "",
            },
          )}
          className="flex size-11 items-center justify-center rounded-md text-accent-text hover:bg-stone md:size-10 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <svg width="16" height="21" viewBox="0 0 30 40" aria-hidden="true">
            <path
              d="M2 3a3 3 0 0 1 3-3h15l8 8v31l-13-8.4L2 39z"
              fill={interestId ? "currentColor" : "none"}
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            {interestId ? (
              <path d="M20 0l8 8h-6a2 2 0 0 1-2-2z" fill="var(--color-art)" />
            ) : null}
          </svg>
        </button>
        {error ? (
          <span role="alert" className="sr-only">
            {error}
          </span>
        ) : null}
      </span>
    );

  return (
    <div className="space-y-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="min-h-11 bg-surface px-4 md:min-h-10"
        onClick={handleClick}
        disabled={busy}
      >
        {label}
      </Button>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
