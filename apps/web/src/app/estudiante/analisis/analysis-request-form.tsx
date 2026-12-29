"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import {
  FormErrorSummary,
  type FormErrors,
} from "../../../components/form-error";
import { Button } from "../../../components/ui/button";
import { Label } from "../../../components/ui/label";
import { accountFetch } from "../../../lib/account-fetch";
import { reportSessionEnded } from "../../../lib/session-ended";
import { watchDeparture } from "../shell/departure";

export type DestinationOption = {
  id: string;
  name: string;
};

export function AnalysisRequestForm({
  destinations,
  suggested,
}: {
  destinations: readonly DestinationOption[];
  /** The one already chosen: never one that has its analysis above. */
  suggested: string | undefined;
}) {
  const router = useRouter();
  const t = useTranslations("StudentAnalysis");
  const [destinationId, setDestinationId] = useState(suggested ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<FormErrors | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!destinationId || submitting) return;
    setSubmitting(true);
    setErrors(null);

    const departure = watchDeparture();
    try {
      const response = await accountFetch("/api/estudiante/analisis", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ destinationInstitutionId: destinationId }),
      });
      const payload = (await response.json().catch(() => null)) as {
        analysis?: { id?: string };
        error?: string;
      } | null;

      if (reportSessionEnded(response)) {
        setSubmitting(false);
        return;
      }
      if (!response.ok || !payload?.analysis?.id) {
        switch (payload?.error) {
          case "analysis_capacity_exceeded":
            setErrors({ summary: t("errorCapacity") });
            break;
          case "context_required":
            setErrors({ summary: t("errorContextRequired") });
            break;
          case "origin_courses_required":
            setErrors({
              summary: t("errorOriginCoursesRequired"),
              link: {
                href: "/estudiante/asignaturas",
                label: t("chooseCoursesLink"),
              },
            });
            break;
          case "same_institution":
            setErrors({ summary: t("errorSameInstitution") });
            break;
          case "reference":
            setErrors({ summary: t("errorReference") });
            break;
          default:
            setErrors({ summary: t("errorGeneric") });
            break;
        }
        setSubmitting(false);
        return;
      }

      if (departure.stayed())
        router.push(`/estudiante/analisis/${payload.analysis.id}`);
      else setSubmitting(false);
      router.refresh();
    } catch {
      setErrors({ summary: t("errorGeneric") });
      setSubmitting(false);
    } finally {
      departure.stop();
    }
  }

  return (
    <form method="post" onSubmit={handleSubmit} className="flex flex-col gap-3">
      <FormErrorSummary id="analysis-request-errors" errors={errors} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-2">
          <Label htmlFor="destination-institution">
            {t("destinationLabel")}
          </Label>
          <select
            id="destination-institution"
            name="destinationInstitutionId"
            value={destinationId}
            onChange={(event) => setDestinationId(event.target.value)}
            disabled={submitting}
            required
            className="h-11 w-full min-w-0 rounded-md border border-input bg-surface px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            <option value="" disabled>
              {t("destinationPlaceholder")}
            </option>
            {destinations.map((destination) => (
              <option key={destination.id} value={destination.id}>
                {destination.name}
              </option>
            ))}
          </select>
        </div>
        <Button
          type="submit"
          disabled={submitting || !destinationId}
          className="h-11 max-sm:w-full"
        >
          {submitting ? t("requestSubmitting") : t("requestSubmit")}
        </Button>
      </div>
    </form>
  );
}
