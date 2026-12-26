import { getTranslations } from "next-intl/server";
import type { ReviewItem, TimelineEntry } from "./changes";

/**
 * «A revisar» band and «Cambios en el tiempo» of the Motor (M6-09, block 4).
 * Dates are days in Madrid, as the guides' capture dates elsewhere.
 */

const date = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

export const formatDay = (iso: string) => date.format(new Date(iso));

function GuideIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="mt-0.5 shrink-0"
    >
      <path d="M4 1.8h5.5L12.5 5v9.2H4z" />
      <path d="M9.5 1.8V5h3M6.3 8.4h3.8M6.3 11h2.4" />
    </svg>
  );
}

/** What changed since the analysis («Volver a analizar» is in the header). */
export async function MotorReviewBand({
  items,
  origin,
  destination,
}: {
  items: ReviewItem[];
  origin: string;
  destination: string;
}) {
  const t = await getTranslations("StudentMotorChanges");
  return (
    <section
      aria-labelledby="revision"
      className="flex flex-col gap-3 rounded-xl border border-status-needs-review-border bg-status-needs-review-bg px-5 py-4 text-status-needs-review"
    >
      <h2
        id="revision"
        className="flex items-start gap-2 font-sans text-[15px] font-semibold"
      >
        <GuideIcon />
        {t("bandTitle")}
      </h2>
      <ul className="flex flex-col gap-1 pl-6 text-sm text-foreground">
        {items.map((item, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: events keep their order and may share a date
          <li key={`${item.kind}:${item.at}:${i}`} className="text-pretty">
            {item.kind === "norma"
              ? t("bandRule", { date: formatDay(item.at) })
              : item.course && item.side
                ? t("bandGuide", {
                    course: item.course,
                    side: item.side,
                    institution: item.side === "origen" ? origin : destination,
                    date: formatDay(item.at),
                  })
                : t("bandGuideUnknown", { date: formatDay(item.at) })}
          </li>
        ))}
      </ul>
      <p className="pl-6 text-[13.5px] text-pretty text-ink-2">
        {t("bandBody")}
      </p>
    </section>
  );
}

const DOT: Record<"ok" | "warn", string> = {
  ok: "mt-1.5 size-2 rounded-full bg-status-recommended",
  warn: "mt-1.5 size-2 rotate-45 rounded-[1px] bg-status-conditional",
};

/** «Cambios en el tiempo» of the chosen block, newest first. */
export async function BlockTimeline({
  entries,
  destination,
}: {
  entries: TimelineEntry[];
  destination: string;
}) {
  const t = await getTranslations("StudentMotorChanges");
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="cambios" className="flex flex-col gap-2.5">
      <h3
        id="cambios"
        className="font-display text-[19px] font-semibold text-foreground"
      >
        {t("timelineTitle")}
      </h3>
      <ol className="flex flex-col">
        {entries.map((e, i) => {
          const warn = e.kind === "guia" || e.kind === "norma";
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: entries keep their order and may share a date
              key={`${e.kind}:${e.at}:${i}`}
              className="grid grid-cols-[84px_10px_minmax(0,1fr)] gap-x-2.5 py-1.5 text-[13px] leading-[1.45]"
            >
              <span className="font-data text-[11.5px] text-muted-foreground [font-variant-numeric:tabular-nums]">
                {formatDay(e.at)}
              </span>
              <span aria-hidden="true" className={DOT[warn ? "warn" : "ok"]} />
              <span className="text-pretty text-foreground">
                <b className="font-semibold">
                  {t(`${e.kind}Title`, {
                    side: "side" in e ? e.side : "destino",
                  })}
                </b>{" "}
                {e.kind === "captura"
                  ? t("capturaBody", {
                      courses: e.courses.join(", "),
                      years: e.years.join(", "),
                    })
                  : e.kind === "guia"
                    ? t("guiaBody", {
                        course: e.course,
                        side: e.side,
                        destination,
                      })
                    : t(`${e.kind}Body`)}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
