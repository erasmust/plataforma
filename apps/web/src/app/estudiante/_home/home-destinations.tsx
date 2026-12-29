import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EXPLORER_PATH } from "../comparar/_explorer/paths";
import {
  compareLink,
  type DestinationTab,
  destinationTabs,
} from "./destinations";
import { formatCredits } from "./hero";
import type { StudentHome } from "./types";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

async function Destination({ tab }: { tab: DestinationTab }) {
  const t = await getTranslations("StudentHomeDestinations");
  const m = tab.metric;
  return (
    <li className="mr-1.5 mb-1.5 inline-flex max-w-full align-middle">
      <Link
        href={tab.href}
        scroll={false}
        data-select=""
        className={`flex min-h-11 max-w-full flex-wrap items-center gap-x-[7px] rounded-md bg-accent-soft px-[9px] py-1 font-medium text-foreground transition-colors hover:bg-tint data-[pending-on]:bg-tint md:pointer-fine:min-h-[30px] ${FOCUS}`}
      >
        <span className="min-w-0 wrap-break-word">{tab.name}</span>
        {m.kind === "resultado" ? (
          <>
            <span
              aria-hidden="true"
              className="font-data font-normal text-muted-foreground"
            >
              {formatCredits(m.recommended)}
              {m.review ? ` · ${t("needsReview")}` : null}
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
          <span className="font-normal text-muted-foreground">
            {t(`metric_${m.kind}`)}
          </span>
        )}
      </Link>
    </li>
  );
}

/** The other destinations in study, one step away from being in focus. */
export async function HomeDestinations({ home }: { home: StudentHome }) {
  const others = destinationTabs(home).filter((tab) => !tab.current);
  if (home.state !== "en_marcha") return null;
  const compare = others.length > 0 ? compareLink(home) : null;
  const t = await getTranslations("StudentHomeDestinations");
  return (
    <div className="mt-[18px] text-[13.5px]">
      {others.length > 0 ? (
        <>
          <span
            aria-hidden="true"
            className="mr-1.5 text-xs text-muted-foreground"
          >
            {t("orIn")}
          </span>
          <nav aria-label={t("othersLabel")} className="inline">
            <ul className="inline">
              {others.map((tab) => (
                <Destination key={tab.id} tab={tab} />
              ))}
            </ul>
          </nav>
        </>
      ) : null}
      <Link
        href={compare?.href ?? EXPLORER_PATH}
        className={`ml-0.5 inline-flex min-h-11 items-center rounded-sm font-medium text-accent-text underline-offset-[3px] hover:text-accent-hover hover:underline md:pointer-fine:min-h-[30px] ${FOCUS}`}
      >
        {t(compare?.key ?? "addDestination")}
      </Link>
    </div>
  );
}
