import type { Metadata } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { type ReactNode, Suspense } from "react";
import { requireAccess } from "../../../lib/access";
import { Chevron } from "../propuestas/_frame/chevron";
import {
  STUDENT_CONTEXT_PATH,
  STUDENT_DEADLINES_PATH,
} from "../shell/navigation";
import { RememberDestination } from "../shell/remember-destination";
import { type AgendaEvent, buildAgenda } from "./agenda";
import { EventDetail, explorer, link } from "./event-detail";
import { arrivalHref } from "./llegada/_arrival/path";
import { loadAgenda } from "./load-agenda";
import { Planner, type PlannerItem } from "./planner";
import {
  eventLabel,
  fullDay,
  headline,
  interval,
  timing,
  when,
} from "./wording";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentDeadlines");
  return { title: t("title") };
}

function Heading({
  title,
  today,
  children,
}: {
  title: string;
  today: string;
  children: ReactNode;
}) {
  const t = useTranslations("StudentDeadlines");
  return (
    <header>
      <h1 className="max-w-[34ch] text-2xl leading-[1.15] font-semibold tracking-[-0.03em] [overflow-wrap:anywhere] lg:text-[26px]">
        {title}
      </h1>
      <p className="mt-2 max-w-[62ch] text-pretty">{children}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        <time dateTime={today}>{t("today", { date: fullDay(today) })}</time>
        {" · "}
        {t("zone")}
      </p>
    </header>
  );
}

/** Same outline as the loaded page, so it does not jump. */
function DeadlinesSkeleton() {
  const t = useTranslations("StudentDeadlines");
  const block = "rounded-md bg-stone motion-safe:animate-pulse";
  return (
    <div role="status" className="px-4 pt-5 sm:px-7 lg:px-9 lg:pt-7">
      <span className="sr-only">{t("loading")}</span>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <div className={`h-10 w-3/4 max-w-md ${block}`} />
        <div className={`h-5 w-full max-w-lg ${block}`} />
        <div className={`mt-8 h-14 ${block}`} />
        <div className={`h-14 ${block}`} />
        <div className={`h-14 ${block}`} />
      </div>
    </div>
  );
}

function Filters({
  destinations,
  selected,
}: {
  destinations: readonly { id: string; name: string }[];
  selected: { id: string; name: string } | undefined;
}) {
  const t = useTranslations("StudentDeadlines");
  if (destinations.length < 2) return null;
  const nav = (
    <nav aria-label={t("filter")} className="flex flex-wrap gap-2">
      {[{ id: "", name: t("all") }, ...destinations].map((d) => {
        const active = d.id === (selected?.id ?? "");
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
            className={`inline-flex min-h-11 items-center rounded-[7px] border px-3.5 py-1 text-sm [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:pointer-fine:min-h-9 ${active ? "border-accent-text bg-accent-soft font-semibold text-accent-text" : "hover:bg-stone"}`}
          >
            {d.name || t("unknown")}
          </Link>
        );
      })}
    </nav>
  );
  return (
    <>
      <div className="hidden sm:block">{nav}</div>
      <details key={selected?.id ?? ""} className="group sm:hidden">
        <summary className="flex w-fit min-h-11 cursor-pointer list-none items-center gap-2 rounded-md border border-border-control bg-surface px-3 py-2.5 text-sm font-medium [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <Chevron />
          <span className="sr-only">{t("filter")} </span>
          {selected ? selected.name || t("unknown") : t("all")}
        </summary>
        <div className="mt-3">{nav}</div>
      </details>
    </>
  );
}

function Issues({
  issues,
}: {
  issues: ReturnType<typeof buildAgenda>["issues"];
}) {
  const t = useTranslations("StudentDeadlines");
  if (!issues.length) return null;
  return (
    <section aria-labelledby="sin-plazos">
      <h2 id="sin-plazos" className="text-base font-semibold">
        {t("issues")}
      </h2>
      <ul className="mt-2 divide-y border-y">
        {issues.map((issue) => (
          <li
            key={JSON.stringify(issue)}
            className="px-3 py-3 [overflow-wrap:anywhere]"
          >
            <h3 className="text-base font-semibold">
              {issue.name || t("unknown")}
            </h3>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {t(issue.reason)}
            </p>
            <Link
              className={`mt-1 inline-block max-sm:min-h-11 py-2.5 text-sm sm:py-1 ${link}`}
              href={explorer(issue.id)}
            >
              {t("review")} <span aria-hidden="true">→</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One step after the deadlines: getting there, for each destination on view. */
function ArrivalLinks({
  destinations,
}: {
  destinations: readonly { id: string; name: string }[];
}) {
  const t = useTranslations("StudentArrival");
  const deadlines = useTranslations("StudentDeadlines");
  return (
    <section aria-labelledby="llegada">
      <h2 id="llegada" className="text-base font-semibold">
        {t("entryTitle")}
      </h2>
      <p className="mt-0.5 max-w-[62ch] text-sm text-pretty text-muted-foreground">
        {t("entryLead")}
      </p>
      <ul className="mt-2 divide-y border-y">
        {destinations.map((d) => (
          <li key={d.id}>
            <Link
              className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 font-medium [overflow-wrap:anywhere] hover:bg-stone focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              href={arrivalHref(d.id)}
            >
              {d.name || deadlines("unknown")}
              <span aria-hidden="true">→</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Params = Promise<{ destino?: string | string[] }>;

async function Deadlines({
  actor,
  searchParams,
}: {
  actor: Parameters<typeof loadAgenda>[0];
  searchParams: Params;
}) {
  const [data, t, { destino }] = await Promise.all([
    loadAgenda(actor),
    getTranslations("StudentDeadlines"),
    searchParams,
  ]);
  const { today } = data;
  if (data.state !== "agenda") {
    const profile = data.state === "profile";
    return (
      <div className="px-4 pt-5 pb-28 sm:px-7 lg:px-9 lg:pt-7 lg:pb-24">
        <Heading title={t("title")} today={today}>
          {t(data.state)}
        </Heading>
        <Link
          className="mt-6 inline-flex min-h-11 items-center gap-1.5 rounded-md bg-action px-5 font-semibold text-on-action hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          href={profile ? STUDENT_CONTEXT_PATH : "/estudiante/comparar"}
        >
          {t(profile ? "profileAction" : "explore")}{" "}
          <span aria-hidden="true">→</span>
        </Link>
      </div>
    );
  }
  const view = buildAgenda(
    data.destinations,
    today,
    typeof destino === "string" ? destino : undefined,
  );
  const items = (["upcoming", "pending", "past"] as const).flatMap((section) =>
    view[section].map(
      (event: AgendaEvent): PlannerItem => ({
        id: `${section}-${event.key}`,
        section,
        label: eventLabel(t, event),
        when: when(t, event, today),
        timing: timing(t, event, today),
        date: event.date,
        start: event.start,
        end: event.end,
        detail: <EventDetail event={event} today={today} />,
      }),
    ),
  );
  const next = view.upcoming[0];
  return (
    <Planner
      key={view.selected?.id ?? ""}
      today={today}
      items={items}
      header={
        <>
          <Heading
            title={
              next
                ? headline(t, next, today)
                : t(items.length ? "noUpcomingTitle" : "title")
            }
            today={today}
          >
            {next ? (
              <>
                <strong className="font-semibold">
                  {interval(t, next.start, next.end, today)}.
                </strong>{" "}
                <span className="text-muted-foreground">{t("lead")}</span>
              </>
            ) : (
              t(items.length ? "noUpcoming" : "empty")
            )}
          </Heading>
          <Filters destinations={data.destinations} selected={view.selected} />
        </>
      }
    >
      {view.selected ? (
        <RememberDestination
          accountId={actor.userId}
          destinationId={view.selected.id}
        />
      ) : null}
      <Issues issues={view.issues} />
      <ArrivalLinks
        destinations={view.selected ? [view.selected] : data.destinations}
      />
    </Planner>
  );
}

export default async function DeadlinesPage({
  searchParams,
}: {
  searchParams: Params;
}) {
  // Access is decided before anything is streamed.
  const actor = await requireAccess(
    "student.area.enter",
    STUDENT_DEADLINES_PATH,
  );
  return (
    <div className="min-h-[calc(100dvh-52px)] bg-surface lg:min-h-dvh">
      <Suspense fallback={<DeadlinesSkeleton />}>
        <Deadlines actor={actor} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
