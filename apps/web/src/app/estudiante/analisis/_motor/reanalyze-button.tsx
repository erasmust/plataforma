"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import { accountFetch } from "../../../../lib/account-fetch";
import { reportSessionEnded } from "../../../../lib/session-ended";
import { watchDeparture } from "../../shell/departure";

/**
 * «Volver a analizar» (M6-09): asks for a new analysis of the same
 * destination through the existing request (I2-09). The engine reuses the
 * current one when nothing it depends on has changed, and says so. Without
 * a current analysis it is «Analizar {destino}» (list of analyses).
 */
export function ReanalyzeButton({
  destinationId,
  currentId,
  destination,
  main = false,
  short = false,
  listed = false,
}: {
  destinationId: string;
  currentId: string | null;
  /** Name of the destination, for «Analizar {destino}». */
  destination?: string;
  /** The main action of its page: a filled button. */
  main?: boolean;
  /** In a list whose row already names the destination. */
  short?: boolean;
  /** One of several on the page: «Volver a analizar» says which one. */
  listed?: boolean;
}) {
  const t = useTranslations("StudentMotor");
  const ta = useTranslations("StudentAnalysis");
  const router = useRouter();
  const [state, setState] = useState<
    "idle" | "pending" | "same" | "capacity" | "courses" | "error"
  >("idle");

  // The guide of Erasmo points at what is still to analyse, not at these.
  const again = listed && currentId !== null;

  async function request() {
    setState("pending");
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
      const id = payload?.analysis?.id;
      if (!response.ok || !id) {
        setState(
          reportSessionEnded(response)
            ? "idle"
            : payload?.error === "analysis_capacity_exceeded"
              ? "capacity"
              : payload?.error === "origin_courses_required"
                ? "courses"
                : "error",
        );
        return;
      }
      if (id === currentId) {
        setState("same");
        router.refresh();
        return;
      }
      if (departure.stayed()) router.push(`/estudiante/analisis/${id}`);
      else {
        // Not brought back: the page they are on now shows it on its way.
        setState("idle");
        router.refresh();
      }
    } catch {
      setState("error");
    } finally {
      departure.stop();
    }
  }

  return (
    <>
      <Button
        type="button"
        data-erasmo={again ? undefined : "analyse"}
        variant={main ? "default" : "outline"}
        onClick={request}
        disabled={state === "pending"}
        aria-busy={state === "pending"}
        aria-label={
          state === "pending"
            ? undefined
            : again
              ? t("reanalyzeNamed", { destination: destination ?? "" })
              : short
                ? t("analyze", { destination: destination ?? "" })
                : undefined
        }
        className={`h-auto min-h-11 whitespace-normal md:pointer-fine:min-h-9 ${main ? "" : "bg-surface"}`}
      >
        {state === "pending"
          ? t("reanalyzing")
          : currentId === null
            ? short
              ? t("analyzeShort")
              : t("analyze", { destination: destination ?? "" })
            : t("reanalyze")}
      </Button>
      <p role="status" className="basis-full text-sm text-ink-2 empty:hidden">
        {state === "same"
          ? t("reanalyzeSame")
          : state === "capacity"
            ? ta("errorCapacity")
            : state === "error"
              ? t("reanalyzeError")
              : null}
        {state === "courses" ? (
          <>
            {ta("errorOriginCoursesRequired")}{" "}
            <Link
              href="/estudiante/asignaturas"
              className="font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {ta("chooseCoursesLink")}
            </Link>
          </>
        ) : null}
      </p>
    </>
  );
}
