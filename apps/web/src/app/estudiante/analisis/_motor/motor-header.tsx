import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Button } from "../../../../components/ui/button";
import { ageOf, formatAge } from "../../_home/freshness";
import { formatCredits } from "../../_home/hero";
import { StatusIcon } from "../../_home/status-icon";
import type { MotorHeader as Header, MotorStatus } from "./header";
import { ReanalyzeButton } from "./reanalyze-button";

const STATUS: Record<
  MotorStatus["kind"],
  { icon: Parameters<typeof StatusIcon>[0]["status"]; text: string }
> = {
  completado: { icon: "recomendada", text: "text-status-recommended" },
  a_revisar: { icon: "a_revisar", text: "text-status-needs-review" },
  en_curso: { icon: "analizando", text: "" },
  fallido: { icon: "fallido", text: "text-status-unconfirmed" },
};

const crumb =
  "inline-flex min-h-11 items-center rounded-sm wrap-anywhere hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:min-h-6";

const courseList = new Intl.ListFormat("es", { type: "conjunction" });

/**
 * Header of the Motor (M6-09, M6-21): the question the page answers, what
 * the analysis rests on, and «Volver a analizar» and «Pasar a mi propuesta».
 */
export async function MotorHeaderView({
  header,
  courses,
  mainAction,
  analysisId,
  now,
}: {
  header: Header;
  /** Origin courses of the row in view; empty when there is none. */
  courses: string[];
  /** The one filled button of the header; null when the block has it. */
  mainAction: "reanalyze" | "proposal" | null;
  analysisId: string;
  now: Date;
}) {
  const t = await getTranslations("StudentMotor");
  const h = header.headline;
  const hl = (chunks: ReactNode) => (
    <span className="text-accent-text">{chunks}</span>
  );
  const title =
    h.kind !== "resultado"
      ? t(h.kind, { destination: h.destination })
      : courses.length > 0
        ? t.rich("question", {
            destination: h.destination,
            courses: courseList.format(courses),
            hl,
          })
        : t.rich("questionOpen", { destination: h.destination, hl });
  const s = header.status;
  const status = STATUS[s.kind];
  const ago =
    s.kind === "completado" || s.kind === "a_revisar"
      ? formatAge(s.at ? ageOf(s.at, now) : null)
      : null;
  const facts: string[] = [];
  if (h.kind === "resultado")
    facts.push(
      h.total
        ? t("headlineTotal", {
            blocks: h.blocks,
            credits: formatCredits(h.total.credits),
            system: h.total.system,
          })
        : t("headline", { blocks: h.blocks }),
    );
  if (header.guideYears.length > 0)
    facts.push(t("guides", { years: header.guideYears.join(" · ") }));
  // The automatic reading is explained beside it; here only its absence is.
  if (header.ai === "apagada") facts.push(t("readingOff"));
  if (s.kind === "completado" || s.kind === "a_revisar")
    facts.push(t("rules", { count: header.rules }));

  return (
    <div className="flex flex-col gap-2">
      <nav
        aria-label={t("routeLabel")}
        className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground"
      >
        {/* The slash stays with the first link, so no line starts with it. */}
        <span className="flex items-center gap-x-2">
          <Link href="/estudiante/analisis" className={crumb}>
            {t("routeRoot")}
          </Link>
          <span aria-hidden="true">/</span>
        </span>
        <Link href={header.route.href} className={`min-w-0 ${crumb}`}>
          {header.route.code
            ? t("routeDestination", {
                destination: header.route.destination,
                code: header.route.code,
              })
            : header.route.destination}
        </Link>
      </nav>

      <header className="flex flex-col gap-4">
        <h1 className="max-w-[26em] font-display text-display font-semibold text-pretty wrap-break-word text-foreground">
          {title}
        </h1>
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
          <p className="flex min-w-0 flex-[1_1_320px] flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span
              className={`inline-flex items-center gap-1.5 font-medium ${status.text}`}
            >
              <StatusIcon status={status.icon} />
              {t(`status_${s.kind}`, { ago: ago ?? "" }).trim()}
            </span>
            {facts.map((fact) => (
              <span key={fact}>{fact}</span>
            ))}
          </p>
          {header.reanalyze || header.proposal ? (
            <div className="flex flex-wrap items-center gap-2">
              {header.reanalyze ? (
                <ReanalyzeButton
                  destinationId={header.reanalyze.destinationId}
                  currentId={analysisId}
                  main={mainAction === "reanalyze"}
                />
              ) : null}
              {header.proposal ? (
                <Button
                  asChild
                  variant={mainAction === "proposal" ? "default" : "outline"}
                  className={`min-h-11 md:min-h-10 ${mainAction === "proposal" ? "" : "bg-surface"}`}
                >
                  <Link href={header.proposal.href}>
                    {t(
                      header.proposal.kind === "abrir"
                        ? "proposalOpen"
                        : "proposalCreate",
                    )}
                  </Link>
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </header>
    </div>
  );
}
