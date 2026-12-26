import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Fragment } from "react";
import { ageOf, formatAge } from "./freshness";
import { type SinceItem, sinceLastVisit } from "./since";
import type { StudentHome } from "./types";

const linkClass =
  "inline-flex min-h-6 items-center rounded-sm text-accent-text underline underline-offset-4 hover:text-accent-hover max-md:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function hrefOf(item: SinceItem): string {
  switch (item.kind) {
    case "analizado":
    case "fallido":
      return `/estudiante?${new URLSearchParams({ destino: item.destinationId })}`;
    case "guia_cambiada":
      return `/estudiante/analisis/${item.analysisId}`;
    case "plazo":
      return "#plazos";
  }
}

/**
 * «Desde tu última visita» (M6-08): one discreet line under the headline
 * with what is new since the previous visit, each part linked to where it
 * is dealt with. Absent on the first visit and when nothing is new.
 */
export async function HomeSince({
  home,
  now,
}: {
  home: StudentHome;
  now: Date;
}) {
  const view = sinceLastVisit(home);
  if (!view) return null;
  const t = await getTranslations("StudentHomeSince");
  const ago = formatAge(ageOf(view.since, now));
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-1 text-sm text-foreground">
      <span className="font-semibold">{t("title")}</span>
      {ago ? (
        <time dateTime={view.since} className="text-muted-foreground">
          {t("ago", { ago })}
        </time>
      ) : null}
      <span className="sr-only">:</span>
      {view.items.map((item, i) => (
        <Fragment
          key={
            item.kind === "plazo"
              ? item.key
              : `${item.kind}:${item.destinationId}`
          }
        >
          {i > 0 ? (
            <span aria-hidden="true" className="text-muted-foreground">
              ·
            </span>
          ) : null}
          <Link href={hrefOf(item)} className={linkClass}>
            {item.kind === "plazo"
              ? t("plazo", { label: item.label, days: item.daysLeft })
              : t(item.kind, { destination: item.destination })}
          </Link>
        </Fragment>
      ))}
    </p>
  );
}
