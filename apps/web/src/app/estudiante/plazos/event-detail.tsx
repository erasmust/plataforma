import Link from "next/link";
import { useTranslations } from "next-intl";
import { publicSourceLink } from "../../equipo/source-link";
import { Chevron } from "../propuestas/_frame/chevron";
import type { AgendaEvent } from "./agenda";
import { dayMonth, eventLabel, interval, timing, weekday } from "./wording";

export const link =
  "rounded-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
export const explorer = (id: string) =>
  `/estudiante/comparar?destino=${encodeURIComponent(id)}`;

function Citation({
  text,
  url,
  main = false,
}: {
  text: string;
  url: string;
  /** The only source of the event: opening it is the action of the panel. */
  main?: boolean;
}) {
  const t = useTranslations("StudentDeadlines");
  const href = publicSourceLink(url);
  return (
    <>
      <blockquote className="border-l-2 border-art pl-3.5">
        <q className="leading-relaxed text-ink-quote [quotes:'«'_'»']">
          {text}
        </q>
      </blockquote>
      {href ? (
        <a
          className={
            main
              ? "mt-5 flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-action px-4 font-semibold text-on-action hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              : `mt-1 inline-flex min-h-11 items-center gap-1.5 pl-4 text-sm sm:pointer-fine:min-h-8 ${link}`
          }
          href={href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("sourceLink")} <span aria-hidden="true">↗</span>
          <span className="sr-only"> {t("external")}</span>
        </a>
      ) : null}
    </>
  );
}

function DateBlock({ event: e, today }: { event: AgendaEvent; today: string }) {
  const t = useTranslations("StudentDeadlines");
  if (!e.date)
    return (
      <div className="rounded-md border border-status-conditional-border bg-status-conditional-bg px-4 py-3 text-status-conditional">
        <p className="font-display text-lg font-bold">{timing(t, e, today)}</p>
        <p className="mt-1 text-sm">
          {t(e.conflict ? "conflictHelp" : e.start ? "openOnly" : "noDateHelp")}
        </p>
      </div>
    );
  const past = e.date < today;
  return (
    <>
      <div
        className={`rounded-[9px] px-4 py-3.5 ${past ? "bg-stone" : "bg-accent-soft"}`}
      >
        <p className="text-xl leading-tight font-semibold tracking-tight">
          <time dateTime={e.date}>{dayMonth(e.date, today)}</time>
        </p>
        <p className="mt-0.5 text-sm">
          <span className="inline-block first-letter:uppercase">
            {weekday(e.date)}
          </span>
          . {timing(t, e, today)}
        </p>
      </div>
      {e.start && e.start !== e.end ? (
        <p className="mt-3 text-sm font-medium">
          {interval(t, e.start, e.end, today)}
        </p>
      ) : null}
      {!e.end ? (
        <p className="mt-1 text-sm text-status-conditional">{t("openOnly")}</p>
      ) : null}
    </>
  );
}

export function EventDetail({
  event: e,
  today,
}: {
  event: AgendaEvent;
  today: string;
}) {
  const t = useTranslations("StudentDeadlines");
  const year = e.call.academicYear.replace("-", "/");
  const call =
    e.call.callTitle.includes(year) ||
    e.call.callTitle.includes(e.call.academicYear)
      ? e.call.callTitle
      : `${e.call.callTitle} · ${year}`;
  const names = [...new Set(e.scope.map((s) => s.destination || t("unknown")))];
  const single = e.evidence.length === 1;
  return (
    <>
      <h2
        id="plazo-titulo"
        className="text-[22px] leading-tight font-semibold tracking-tight"
      >
        {eventLabel(t, e)}
      </h2>
      <p className="mt-1 mb-4 text-sm text-muted-foreground">{call}</p>
      <DateBlock event={e} today={today} />
      <section aria-labelledby="plazo-fuentes" className="mt-6">
        <h3 id="plazo-fuentes" className="mb-2.5 text-base font-semibold">
          {t(single ? "source" : "sources")}
        </h3>
        <div className="flex flex-col gap-5">
          {e.evidence.map((d) => (
            <div
              key={JSON.stringify([
                d.sourceUrl,
                d.sourceQuote,
                d.startsAt,
                d.endsAt,
              ])}
            >
              {e.conflict ? (
                <p className="mb-1.5 text-sm font-semibold">
                  {interval(t, d.startsAt, d.endsAt, today)}
                </p>
              ) : null}
              <Citation url={d.sourceUrl} text={d.sourceQuote} main={single} />
            </div>
          ))}
        </div>
      </section>
      <div className="mt-6 border-t pt-4 text-sm">
        <p>{names.join(" · ")}</p>
        {e.scope.some((s) => s.alternative) ? (
          <p className="mt-1 font-medium text-status-conditional">
            {t("alternative")}
          </p>
        ) : null}
        <details className="group mt-1">
          <summary
            className={`flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 md:pointer-fine:min-h-8 [&::-webkit-details-marker]:hidden ${link}`}
          >
            <Chevron />
            {t("scope", { count: e.scope.length })}
          </summary>
          <ul className="divide-y">
            {e.scope.map(({ offer: o, destination, id, alternative }) => (
              <li key={o.offerId} className="py-4">
                <Link
                  className={`inline-flex items-center gap-1.5 max-sm:min-h-11 py-1 ${link}`}
                  href={explorer(id)}
                >
                  {destination || t("unknown")}{" "}
                  <span aria-hidden="true">→</span>
                </Link>
                <p className="mt-0.5 mb-3 text-muted-foreground">
                  {[
                    o.programmeName,
                    o.destinationCentreName,
                    o.agreementCode
                      ? t("agreement", { code: o.agreementCode })
                      : null,
                    alternative ? t("alternative") : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <Citation url={o.sourceUrl} text={o.sourceQuote} />
              </li>
            ))}
          </ul>
        </details>
      </div>
    </>
  );
}
