import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { type DestinationTab, destinationTabs } from "./destinations";
import { formatCredits } from "./hero";
import type { StudentHome } from "./types";
import { TEXT_LINK } from "./ui";

async function Destination({ tab }: { tab: DestinationTab }) {
  const t = await getTranslations("StudentHomeDestinations");
  const m = tab.metric;
  return (
    <li className="flex max-w-full">
      <Link
        href={tab.href}
        scroll={false}
        data-select=""
        aria-current={tab.current ? "true" : undefined}
        className="flex min-h-11 max-w-full flex-wrap items-center gap-x-2 rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-foreground transition-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none aria-[current=true]:border-border-strong aria-[current=true]:bg-accent-soft aria-[current=true]:font-semibold data-[pending-on]:bg-accent-soft md:min-h-9"
      >
        <span className="min-w-0 wrap-break-word">{tab.name}</span>
        {m.kind === "resultado" ? (
          <>
            <span
              aria-hidden="true"
              className={`font-data text-xs font-normal ${m.review ? "text-status-needs-review" : "text-muted-foreground"}`}
            >
              {t("metricResultado", {
                recommended: formatCredits(m.recommended),
                total: formatCredits(m.total),
                review: String(m.review),
              })}
            </span>
            <span className="sr-only">
              {t("metricResultadoSr", {
                recommended: formatCredits(m.recommended),
                total: formatCredits(m.total),
                review: String(m.review),
              })}
            </span>
          </>
        ) : (
          <span className="text-xs font-normal text-muted-foreground">
            {t(`metric_${m.kind}`)}
          </span>
        )}
      </Link>
    </li>
  );
}

/**
 * The only place of the home where the destination in focus changes, inside
 * the main piece it rules (M6-19).
 */
export async function HomeDestinations({ home }: { home: StudentHome }) {
  const tabs = destinationTabs(home);
  if (home.state !== "en_marcha" || tabs.length === 0) return null;
  const t = await getTranslations("StudentHomeDestinations");
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <nav aria-label={t("tabsLabel")} className="min-w-0">
        <ul className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <Destination key={tab.id} tab={tab} />
          ))}
        </ul>
      </nav>
      <Link href="/estudiante/comparar" className={TEXT_LINK}>
        {t("addDestination")}
      </Link>
    </div>
  );
}
