import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Button } from "../../../../components/ui/button";
import { requireAccess } from "../../../../lib/access";
import { httpUrl } from "../../_home/alerts";
import { DestinationArt } from "../../_home/destination-art";
import { formatAcademicYear, formatCredits } from "../../_home/hero";
import { Icon } from "../../_home/icons";
import { joinCourses } from "../../analisis/_motor/motor-header";
import { STATUS_BAR } from "../../plan/_plan/join";
import { loadPlan } from "../../plan/_plan/load-plan";
import { OWN_GUIDES_PATH, ownGuidesView } from "../_sources/guides";
import { loadOwnGuides } from "../_sources/load";
import { SourcesEmpty } from "../_sources/sources-frame";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentOwnGuides");
  return { title: t("title") };
}

const ROW = "flex min-h-[62px] items-center gap-3.5 py-2.5";

export default async function OwnGuidesPage() {
  const actor = await requireAccess("student.area.enter", OWN_GUIDES_PATH);
  const [found, plan, t, format] = await Promise.all([
    loadOwnGuides(actor),
    loadPlan(actor, { destination: null, course: null }),
    getTranslations("StudentOwnGuides"),
    getFormatter(),
  ]);
  if (!found || found.courses.length === 0)
    return (
      <SourcesEmpty
        title={t("title")}
        body={t(found ? "noCourses" : "noProfile")}
        action={{
          href: found ? "/estudiante/asignaturas" : "/estudiante/contexto",
          label: t(found ? "noCoursesAction" : "noProfileAction"),
        }}
      />
    );
  const { context, courses, planKnown } = found;
  const { have, missing, outside, unknown, heading } = ownGuidesView(courses, {
    planKnown,
  });
  const named = (list: typeof courses) =>
    joinCourses(list.map((c) => c.title || t("unnamed")));
  const notices = [
    {
      key: "missing",
      title: t("missing", { courses: named(missing) }),
      body: t("missingBody", { count: missing.length }),
      count: missing.length,
    },
    {
      key: "outside",
      title: t("outside", { courses: named(outside), count: outside.length }),
      body: t("outsideBody", { count: outside.length }),
      count: outside.length,
    },
    {
      key: "unknown",
      title: t("unknown", { courses: named(unknown), count: unknown.length }),
      body: t("unknownBody", { count: unknown.length }),
      count: unknown.length,
    },
  ].filter((notice) => notice.count > 0);
  const wishes = [
    { label: t("when"), value: t("period", { value: context.period }) },
    {
      label: t("year"),
      value: context.academicYear
        ? formatAcademicYear(context.academicYear)
        : t("open"),
    },
    {
      label: t("languages"),
      value: context.languages.length
        ? joinCourses(context.languages)
        : t("open"),
    },
  ];
  // Each destination opens its own plan; the first one is drawn in full.
  const main = plan.kind === "plan" ? plan : null;
  return (
    <div className="@container/page">
      <div className="min-h-[calc(100dvh-52px)] bg-surface @min-[980px]/page:grid @min-[980px]/page:grid-cols-[minmax(0,1fr)_400px] lg:min-h-dvh">
        <div className="min-w-0 px-4 pt-5 pb-8 sm:px-7 lg:px-10 lg:pt-8 lg:pb-12">
          <header>
            <h1 className="font-display text-2xl leading-[1.15] font-semibold tracking-[-0.035em] text-pretty lg:text-[30px]">
              {heading === "unknown"
                ? t("headingUnknown", {
                    count: unknown.length,
                    course: unknown[0]?.title || t("unnamed"),
                  })
                : heading === "outside"
                  ? t("headingOutside", {
                      count: outside.length,
                      course: outside[0]?.title || t("unnamed"),
                    })
                  : t("heading", {
                      count: missing.length,
                      course: missing[0]?.title ?? "",
                    })}
            </h1>
            <p className="mt-2 max-w-[62ch] text-pretty text-muted-foreground">
              {t("lead")}
            </p>
          </header>

          <section aria-labelledby="lo-que-tienes" className="mt-8">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-b pb-3">
              <h2
                id="lo-que-tienes"
                className="text-[19px] font-semibold tracking-[-0.02em]"
              >
                {t("have")}
              </h2>
              {have.length + missing.length > 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("haveCount", {
                    have: have.length,
                    total: have.length + missing.length,
                  })}
                </p>
              ) : null}
            </div>
            <ul className="divide-y">
              {have.map((c) => {
                const href = c.sourceUrl ? httpUrl(c.sourceUrl) : null;
                const body = (
                  <>
                    <span
                      aria-hidden="true"
                      className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-text"
                    >
                      <Icon name="check" size={16} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col leading-[1.4]">
                      <span className="font-medium wrap-break-word">
                        {c.title}
                      </span>
                      <span className="text-sm wrap-anywhere text-muted-foreground">
                        {[
                          href
                            ? new URL(href).hostname.replace(/^www\./, "")
                            : null,
                          c.year
                            ? t("edition", { year: formatAcademicYear(c.year) })
                            : null,
                          c.capturedAt
                            ? t("read", {
                                date: format.dateTime(c.capturedAt, {
                                  day: "numeric",
                                  month: "short",
                                  timeZone: "Europe/Madrid",
                                }),
                              })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                    </span>
                    {c.credits ? (
                      <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                        {formatCredits(c.credits.value)} {c.credits.system}
                      </span>
                    ) : null}
                  </>
                );
                return (
                  <li key={c.courseId}>
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`${ROW} rounded-sm hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-ring`}
                      >
                        {body}
                        <Icon
                          name="arrow"
                          size={18}
                          className="shrink-0 -rotate-45 text-muted-foreground"
                        />
                        <span className="sr-only">{t("newTab")}</span>
                      </a>
                    ) : (
                      <div className={ROW}>{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
            {notices.map((notice) => (
              <div
                key={notice.key}
                className="mt-3 flex gap-3.5 rounded-[10px] border border-dashed border-border-strong bg-background p-5"
              >
                <span
                  aria-hidden="true"
                  className="grid size-8 shrink-0 place-items-center rounded-lg border-[1.5px] border-coral text-coral"
                >
                  <Icon name="plus" size={16} />
                </span>
                <div className="min-w-0">
                  <h3 className="text-base font-semibold wrap-break-word">
                    {notice.title}
                  </h3>
                  <p className="mt-1 max-w-[60ch] text-pretty text-muted-foreground">
                    {notice.body}
                  </p>
                </div>
              </div>
            ))}
            <Button asChild variant="outline" className="mt-5">
              <Link href="/estudiante/asignaturas">{t("change")}</Link>
            </Button>
          </section>

          <section aria-labelledby="lo-que-buscas" className="mt-10">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-b pb-3">
              <h2
                id="lo-que-buscas"
                className="text-[19px] font-semibold tracking-[-0.02em]"
              >
                {t("wishes")}
              </h2>
              <p className="text-sm text-muted-foreground">{t("wishesNote")}</p>
            </div>
            <dl className="divide-y">
              {wishes.map((w) => (
                <div
                  key={w.label}
                  className="grid min-h-[52px] items-center gap-x-5 py-2.5 sm:grid-cols-[132px_minmax(0,1fr)]"
                >
                  <dt className="text-muted-foreground sm:text-foreground">
                    {w.label}
                  </dt>
                  <dd className="font-medium">{w.value}</dd>
                </div>
              ))}
            </dl>
            <Button asChild variant="outline" className="mt-4">
              <Link href="/estudiante/contexto">{t("wishesChange")}</Link>
            </Button>
          </section>
        </div>

        <aside
          aria-labelledby="con-tus-guias"
          className="border-t bg-background px-4 pt-7 pb-28 sm:px-7 @min-[980px]/page:border-t-0 @min-[980px]/page:border-l lg:pb-24"
        >
          <h2
            id="con-tus-guias"
            className="text-[19px] font-semibold tracking-[-0.02em]"
          >
            {t("destinations")}
          </h2>
          <p className="mt-1 text-sm text-pretty text-muted-foreground">
            {t(main ? "destinationsLead" : "destinationsEmpty")}
          </p>
          {main ? (
            <ul className="mt-4 flex flex-col gap-2.5">
              {main.destinations.map((d) => (
                <li key={d.id}>
                  <Link
                    href={d.href}
                    className={`flex overflow-hidden rounded-[10px] border bg-surface hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${d.current ? "flex-col" : ""}`}
                  >
                    <span
                      className={`shrink-0 overflow-hidden ${d.current ? "h-[158px] w-full" : "min-h-[84px] w-[76px]"}`}
                    >
                      <DestinationArt name={d.name} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col justify-center px-4 py-3">
                      <span
                        className={`font-semibold wrap-break-word ${d.current ? "text-[21px] tracking-[-0.02em]" : ""}`}
                      >
                        {d.name}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {d.current && main.view.credits
                          ? t("joined", {
                              joined: formatCredits(main.view.credits.joined),
                              total: formatCredits(main.view.credits.total),
                              system: main.view.credits.system,
                            })
                          : t("blocks", { count: d.blocks })}
                      </span>
                      {d.current ? (
                        <span
                          aria-hidden="true"
                          className="mt-2.5 grid auto-cols-fr grid-flow-col gap-1"
                        >
                          {main.view.origins
                            .filter((o) => !o.outside)
                            .map((o) => (
                              <span
                                key={o.key}
                                className={`h-1.5 rounded-[2px] ${o.status ? STATUS_BAR[o.status] : "bg-stone"}`}
                              />
                            ))}
                        </span>
                      ) : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          <Button asChild className="mt-5">
            <Link href="/estudiante/comparar">{t("allDestinations")}</Link>
          </Button>
        </aside>
      </div>
    </div>
  );
}
