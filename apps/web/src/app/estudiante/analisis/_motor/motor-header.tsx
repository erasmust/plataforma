import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../../components/ui/button";
import { ageOf, formatAge } from "../../_home/freshness";
import { formatCredits } from "../../_home/hero";
import { StatusIcon } from "../../_home/status-icon";
import type { MotorHeader as Header } from "./header";
import { ReanalyzeButton } from "./reanalyze-button";

/**
 * Header of the Motor (M6-09, block 1): route, headline, what the analysis
 * rests on, and «Volver a analizar» and «Pasar a mi propuesta» (canvas Motor).
 */
export async function MotorHeaderView({
  header,
  analysisId,
  now,
}: {
  header: Header;
  analysisId: string;
  now: Date;
}) {
  const t = await getTranslations("StudentMotor");
  const h = header.headline;
  const title =
    h.kind !== "resultado"
      ? t(h.kind, { destination: h.destination })
      : h.total
        ? t("headlineTotal", {
            destination: h.destination,
            blocks: h.blocks,
            credits: formatCredits(h.total.credits),
            system: h.total.system,
          })
        : t("headline", { destination: h.destination, blocks: h.blocks });
  const s = header.status;
  const ago =
    s.kind === "completado" || s.kind === "a_revisar"
      ? formatAge(s.at ? ageOf(s.at, now) : null)
      : null;
  const facts: string[] = [];
  if (header.guideYears.length > 0)
    facts.push(t("guides", { years: header.guideYears.join(" · ") }));
  if (header.ai) facts.push(t(header.ai === "activa" ? "aiOn" : "aiOff"));
  if (s.kind === "completado" || s.kind === "a_revisar")
    facts.push(t("rules", { count: header.rules }));

  return (
    <>
      <nav
        aria-label={t("routeLabel")}
        className="font-data text-xs tracking-[0.06em] text-muted-foreground uppercase"
      >
        <Link
          href="/estudiante/analisis"
          className="rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("routeRoot")}
        </Link>
        <span aria-hidden="true"> · </span>
        <Link
          href={header.route.href}
          className="rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {header.route.code
            ? t("routeDestination", {
                destination: header.route.destination,
                code: header.route.code,
              })
            : header.route.destination}
        </Link>
      </nav>

      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="max-w-[22em] font-display text-[clamp(30px,3.2vw,42px)] leading-[1.12] font-semibold text-balance text-foreground [font-variant-numeric:lining-nums]">
            {title}
          </h1>
          <p className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-[13px] text-muted-foreground">
            <span
              className={`inline-flex items-center gap-1.5 ${
                s.kind === "completado"
                  ? "text-status-recommended"
                  : s.kind === "a_revisar"
                    ? "text-status-needs-review"
                    : s.kind === "fallido"
                      ? "text-status-unconfirmed"
                      : ""
              }`}
            >
              <StatusIcon
                status={
                  s.kind === "completado"
                    ? "recomendada"
                    : s.kind === "a_revisar"
                      ? "condicional"
                      : s.kind === "fallido"
                        ? "fallido"
                        : "analizando"
                }
              />
              {t(`status_${s.kind}`, { ago: ago ?? "" }).trim()}
            </span>
            {facts.map((fact) => (
              <span key={fact}>{fact}</span>
            ))}
          </p>
        </div>
        {header.reanalyze || header.proposal ? (
          <div className="flex flex-wrap items-center gap-2">
            {header.reanalyze ? (
              <ReanalyzeButton
                destinationId={header.reanalyze.destinationId}
                currentId={analysisId}
              />
            ) : null}
            {header.proposal ? (
              <Button asChild className="min-h-10 rounded-[9px] px-4">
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
      </header>
    </>
  );
}
