import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../lib/access";
import { publicSourceLink } from "../../equipo/source-link";
import {
  STUDENT_CONTEXT_PATH,
  STUDENT_DEADLINES_PATH,
} from "../shell/navigation";
import { type AgendaEvent, buildAgenda } from "./agenda";
import { Calendar, type CalendarTarget } from "./calendar";
import { loadAgenda } from "./load-agenda";

const copy = () => getTranslations("StudentDeadlines");
type Copy = Awaited<ReturnType<typeof copy>>;
const link =
  "rounded-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const title =
  "font-serif text-[26px] leading-tight font-semibold tracking-tight";
const fullDate = new Intl.DateTimeFormat("es-ES", {
  dateStyle: "long",
  timeZone: "UTC",
});
const month = new Intl.DateTimeFormat("es-ES", {
  month: "short",
  timeZone: "UTC",
});
const day = (iso: string) => fullDate.format(new Date(iso));
const explorer = (id: string) =>
  `/estudiante/comparar?destino=${encodeURIComponent(id)}`;

export async function generateMetadata(): Promise<Metadata> {
  const t = await copy();
  return { title: t("title") };
}

function interval(
  t: Copy,
  start: string | null,
  end: string | null,
  today: string,
) {
  if (start && end && start !== end)
    return t("range", { start: day(start), end: day(end) });
  if (end) return t(end < today ? "closed" : "closes", { date: day(end) });
  if (start) return t(start < today ? "from" : "opens", { date: day(start) });
  return t("unknownDate");
}

function timing(t: Copy, e: AgendaEvent, today: string) {
  if (e.conflict) return t("conflict");
  if (!e.date) return t(e.start ? "noClosing" : "unknownDate");
  const days = (Date.parse(e.date) - Date.parse(today)) / 86400000;
  const opens = e.date === e.start && e.date !== e.end;
  if (days < 0) return t("ended");
  if (!days) return t(opens ? "startToday" : "endToday");
  return t(opens ? "startSoon" : "endSoon", { days });
}

function Citation({ text, url, t }: { text: string; url: string; t: Copy }) {
  const href = publicSourceLink(url);
  return (
    <blockquote className="flex flex-col gap-2 border-l-2 border-gold pl-3.5">
      <q className="font-serif text-[17px] leading-snug text-ink-quote [quotes:'«'_'»']">
        {text}
      </q>
      {href ? (
        <a
          className={`self-start text-xs ${link}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("sourceLink")} <span aria-hidden="true">↗</span>
          <span className="sr-only"> {t("external")}</span>
        </a>
      ) : null}
    </blockquote>
  );
}

function DateStamp({
  iso,
  featured,
  t,
}: {
  iso: string | null;
  featured: boolean;
  t: Copy;
}) {
  if (!iso)
    return (
      <span
        aria-label={t("dateMissing")}
        role="img"
        className="grid aspect-square place-items-center rounded-xl border border-dashed border-status-conditional bg-status-conditional-bg font-serif text-3xl text-status-conditional"
      >
        ?
      </span>
    );
  return (
    <time
      dateTime={iso}
      aria-hidden="true"
      className={`relative flex flex-col items-center rounded-[12px] pt-3 pb-2 sm:pt-4 sm:pb-3 ${featured ? "bg-burgundy text-on-burgundy" : "bg-stone text-ink-2"}`}
    >
      {featured ? (
        <span
          className="absolute -top-1.5 flex w-full justify-evenly"
          aria-hidden="true"
        >
          <span className="h-3 w-1.5 rounded-full bg-gold-accent" />
          <span className="h-3 w-1.5 rounded-full bg-gold-accent" />
        </span>
      ) : null}
      <span className="font-mono text-[11px] font-medium tracking-widest uppercase sm:text-xs">
        {month.format(new Date(iso)).replace(".", "")}
      </span>
      <span className="mt-1 font-serif text-[34px] leading-none font-semibold tracking-tighter sm:text-[46px]">
        {iso.slice(-2)}
      </span>
    </time>
  );
}

function Entry({
  event: e,
  today,
  t,
  featured,
  id,
}: {
  event: AgendaEvent;
  today: string;
  t: Copy;
  featured: boolean;
  id: string;
}) {
  const year = e.call.academicYear.replace("-", "/");
  const call =
    e.call.callTitle.includes(year) ||
    e.call.callTitle.includes(e.call.academicYear)
      ? e.call.callTitle
      : `${e.call.callTitle} · ${year}`;
  const names = [...new Set(e.scope.map((s) => s.destination || t("unknown")))];
  return (
    <article
      id={id}
      tabIndex={-1}
      aria-labelledby={`${id}-label`}
      className={`grid scroll-mt-24 grid-cols-[52px_minmax(0,1fr)] items-start gap-3 [overflow-wrap:anywhere] target:ring-2 target:ring-gold-text focus-visible:outline-ring sm:grid-cols-[76px_minmax(0,1fr)] sm:gap-6 ${featured ? "rounded-[18px] border bg-surface px-3 py-6 sm:p-7" : "border-t py-6"}`}
    >
      <DateStamp iso={e.date} featured={featured} t={t} />
      <div className="min-w-0">
        <p
          className={`mb-1.5 font-mono text-xs font-medium tracking-wide ${e.conflict || !e.date ? "text-status-conditional" : "text-gold-text"}`}
        >
          {timing(t, e, today)}
        </p>
        <h3
          id={`${id}-label`}
          className={`font-serif leading-[1.14] font-semibold tracking-tight text-balance ${featured ? "text-[26px] sm:text-[34px]" : "text-[22px] sm:text-[26px]"}`}
        >
          {e.application ? t("application") : e.label}
        </h3>
        {!e.conflict && (e.start || e.end) ? (
          <p className="mt-2 text-sm font-medium">
            {interval(t, e.start, e.end, today)}
          </p>
        ) : null}
        <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
          {call}
        </p>
      </div>
      <div className="col-span-2 flex min-w-0 flex-col gap-3 sm:col-span-1 sm:col-start-2 sm:-mt-3">
        {e.conflict || !e.end ? (
          <p className="text-sm leading-relaxed text-status-conditional">
            {t(
              e.conflict ? "conflictHelp" : e.start ? "openOnly" : "noDateHelp",
            )}
          </p>
        ) : null}
        <p className="text-sm leading-relaxed text-ink-2">
          {names.join(" · ")}
        </p>
        {e.scope.some((s) => s.alternative) ? (
          <p className="text-xs font-medium text-status-conditional">
            {t("alternative")}
          </p>
        ) : null}
        <details open={featured || e.conflict}>
          <summary
            className={`min-h-8 cursor-pointer py-1 text-[13px] ${link}`}
          >
            {t(e.conflict ? "sources" : "source")}
          </summary>
          <div className="mt-2 flex flex-col gap-4">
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
                  <p className="mb-2 text-sm font-medium">
                    {interval(t, d.startsAt, d.endsAt, today)}
                  </p>
                ) : null}
                <Citation url={d.sourceUrl} text={d.sourceQuote} t={t} />
              </div>
            ))}
          </div>
        </details>
        <details className="border-t pt-2">
          <summary
            className={`min-h-8 cursor-pointer py-1 text-[13px] ${link}`}
          >
            {t("scope", { count: e.scope.length })}
          </summary>
          <ul className="flex flex-col divide-y">
            {e.scope.map(({ offer: o, destination, id, alternative }) => (
              <li
                key={o.offerId}
                className="grid gap-2 py-3 text-[13px] text-ink-2"
              >
                <Link
                  className={`justify-self-start ${link}`}
                  href={explorer(id)}
                >
                  {destination || t("unknown")}{" "}
                  <span aria-hidden="true">→</span>
                </Link>
                <p>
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
                <Citation url={o.sourceUrl} text={o.sourceQuote} t={t} />
              </li>
            ))}
          </ul>
        </details>
      </div>
    </article>
  );
}

type Params = Promise<{ destino?: string | string[] }>;
export default async function DeadlinesPage({
  searchParams,
}: {
  searchParams: Params;
}) {
  const actor = await requireAccess(
    "student.area.enter",
    STUDENT_DEADLINES_PATH,
  );
  const [data, t, { destino }] = await Promise.all([
    loadAgenda(actor),
    copy(),
    searchParams,
  ]);
  const { today } = data;
  const heading = (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-serif text-[clamp(42px,5vw,60px)] leading-none font-semibold tracking-tight">
          {t("title")}
        </h1>
        <p className="mt-2 max-w-[54ch] text-sm leading-relaxed text-ink-2 sm:text-[15px]">
          {t("lead")}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
        <time dateTime={today} className="font-medium text-gold-text">
          {t("today", { date: day(today) })}
        </time>
        <span>· {t("zone")}</span>
      </div>
    </header>
  );
  if (data.state !== "agenda")
    return (
      <>
        {heading}
        <div className="mt-8 flex flex-col items-start gap-5 rounded-2xl border bg-surface p-6">
          <p className={title}>{t(data.state)}</p>
          <Link
            className={link}
            href={
              data.state === "profile"
                ? STUDENT_CONTEXT_PATH
                : "/estudiante/comparar"
            }
          >
            {t(data.state === "profile" ? "profileAction" : "explore")}{" "}
            <span aria-hidden="true">→</span>
          </Link>
        </div>
      </>
    );
  const view = buildAgenda(
    data.destinations,
    today,
    typeof destino === "string" ? destino : undefined,
  );
  const targets: CalendarTarget[] = [];
  const sections = (["upcoming", "pending", "past"] as const).map((section) => {
    const rows = view[section];
    if (!rows.length) return null;
    return (
      <section
        key={section}
        aria-labelledby={section}
        className={
          section === "upcoming"
            ? "min-w-0 [&>article:nth-of-type(2)]:border-t-0"
            : "min-w-0"
        }
      >
        <h2 className={`${title} mb-4`} id={section}>
          {t(section)}
        </h2>
        {section === "past" ? (
          <p className="mb-4 text-sm text-muted-foreground">{t("pastNote")}</p>
        ) : null}
        {rows.map((event, index) => {
          const id = `plazo-${section}-${index}`;
          if (event.date) {
            const label = event.application ? t("application") : event.label;
            for (const date of new Set([event.date, event.end])) {
              if (date)
                targets.push({ date, id, label, opens: date !== event.end });
            }
          }
          return (
            <Entry
              key={event.key}
              id={id}
              event={event}
              today={today}
              t={t}
              featured={section === "upcoming" && index === 0}
            />
          );
        })}
      </section>
    );
  });
  const filters =
    data.destinations.length > 1 ? (
      <nav aria-label={t("filter")} className="flex flex-wrap gap-2">
        {[{ id: "", name: t("all") }, ...data.destinations].map((d) => {
          const active = d.id === (view.selected?.id ?? "");
          return (
            <Link
              key={d.id}
              scroll={false}
              aria-current={active ? "true" : undefined}
              href={
                d.id
                  ? `${STUDENT_DEADLINES_PATH}?destino=${encodeURIComponent(d.id)}`
                  : STUDENT_DEADLINES_PATH
              }
              className={`inline-flex min-h-10 items-center rounded-full border px-3.5 py-1 text-[13px] [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${active ? "border-accent-text bg-burgundy-soft font-medium text-accent-text" : "bg-surface text-ink-2 hover:bg-stone"}`}
            >
              {d.name || t("unknown")}
            </Link>
          );
        })}
      </nav>
    ) : null;
  const first = view.upcoming[0]?.date ?? view.past[0]?.date;
  return (
    <div className="flex min-w-0 flex-col gap-5 sm:gap-7">
      {heading}
      <div className="flex flex-wrap items-start justify-between gap-3 empty:hidden">
        {filters ? (
          <>
            <div className="hidden sm:block">{filters}</div>
            <details
              key={view.selected?.id ?? ""}
              className="min-w-0 flex-1 sm:hidden"
            >
              <summary className="w-fit cursor-pointer rounded-2xl border border-accent-text bg-burgundy-soft px-3 py-2.5 text-[13px] font-medium text-accent-text [overflow-wrap:anywhere] focus-visible:outline-ring">
                <span className="sr-only">{t("filter")} </span>
                {view.selected ? view.selected.name || t("unknown") : t("all")}
              </summary>
              <div className="mt-3">{filters}</div>
            </details>
          </>
        ) : null}
        {first ? (
          <a
            className={`shrink-0 py-2.5 text-sm xl:hidden ${link}`}
            href="#calendario"
          >
            {t("skip")} ↓
          </a>
        ) : null}
      </div>
      <div
        className={`grid min-w-0 gap-8 ${first ? "xl:grid-cols-[minmax(0,1.9fr)_minmax(310px,1fr)]" : ""}`}
      >
        <div
          id="agenda"
          tabIndex={-1}
          className="flex min-w-0 scroll-mt-24 flex-col gap-6 focus-visible:outline-ring"
        >
          {!view.upcoming.length ? (
            <p className="text-ink-2">
              {t(
                !view.pending.length && !view.past.length
                  ? "empty"
                  : "noUpcoming",
              )}
            </p>
          ) : null}
          {sections}
          {view.issues.length ? (
            <ul className="flex flex-col gap-3">
              {view.issues.map((issue) => (
                <li
                  key={JSON.stringify(issue)}
                  className="rounded-xl border bg-surface p-5 [overflow-wrap:anywhere]"
                >
                  <h2 className="font-serif text-xl font-semibold">
                    {issue.name || t("unknown")}
                  </h2>
                  <p className="my-2 text-sm text-ink-2">{t(issue.reason)}</p>
                  <Link className={`text-sm ${link}`} href={explorer(issue.id)}>
                    {t("review")} →
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        {first ? (
          <div className="min-w-0 self-start xl:sticky xl:top-6">
            <Calendar
              key={view.selected?.id ?? ""}
              today={today}
              targets={targets}
              initial={first.slice(0, 7)}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
