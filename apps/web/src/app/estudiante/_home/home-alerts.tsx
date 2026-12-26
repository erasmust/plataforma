import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { type AlertView, alertsView } from "./alerts";
import type { StudentHome } from "./types";
import { BLOCK_TITLE, CARD, TEXT_LINK } from "./ui";

const ICON = {
  width: 16,
  height: 16,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** Icons and colours of the canvas: clock, changed guide, missing guide. */
function AlertIcon({ kind }: { kind: AlertView["kind"] }) {
  if (kind === "plazo")
    return (
      <svg
        {...ICON}
        aria-hidden="true"
        className="shrink-0 text-status-conditional"
      >
        <circle cx="8" cy="8" r="6.3" />
        <path d="M8 4.6V8l2.3 1.5" />
      </svg>
    );
  if (kind === "guia_cambiada")
    return (
      <svg
        {...ICON}
        aria-hidden="true"
        className="shrink-0 text-status-needs-review"
      >
        <path d="M4 1.8h5.5L12.5 5v9.2H4z" />
        <path d="M9.5 1.8V5h3M6.3 8.4h3.8M6.3 11h2.4" />
      </svg>
    );
  return (
    <svg
      {...ICON}
      aria-hidden="true"
      className="shrink-0 text-status-not-evaluated"
    >
      <circle cx="8" cy="8" r="6.3" strokeDasharray="2.4 2" />
      <path d="M8 5v3.4M8 10.8h.01" />
    </svg>
  );
}

/**
 * Block 2 of the student home (M6-04): what needs attention besides the next
 * step. Nothing is rendered when there is nothing to say.
 */
export async function HomeAlerts({
  home,
  className = "",
}: {
  home: StudentHome;
  className?: string;
}) {
  const alerts = alertsView(home);
  if (alerts.length === 0) return null;
  const t = await getTranslations("StudentHomeAlerts");
  return (
    <section
      aria-labelledby="avisos"
      className={`p-5 sm:p-6 ${CARD} ${className}`}
    >
      <h2 id="avisos" className={BLOCK_TITLE}>
        {t("label")}
      </h2>
      <ul className="mt-2">
        {alerts.map((alert) => (
          <li
            key={alert.key}
            className="flex flex-wrap items-center gap-x-3 py-2.5 text-sm text-foreground not-first:border-t"
          >
            <AlertIcon kind={alert.kind} />
            <span className="min-w-0 flex-[1_1_180px] text-pretty">
              {alert.kind === "plazo"
                ? t("plazo", { label: alert.label, days: alert.days })
                : alert.kind === "guia_cambiada"
                  ? t("guia_cambiada", { destination: alert.destination })
                  : t("guias_incompletas", {
                      destination: alert.destination,
                      coverage: alert.coverage,
                    })}
            </span>
            {alert.href === null ? null : alert.kind === "plazo" ? (
              <a
                href={alert.href}
                target="_blank"
                rel="noopener noreferrer"
                className={`shrink-0 ${TEXT_LINK}`}
              >
                {t("plazoCta")}
                <span className="sr-only"> {t("externalHint")}</span>
              </a>
            ) : (
              <Link href={alert.href} className={`shrink-0 ${TEXT_LINK}`}>
                {t(`${alert.kind}Cta`)}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
