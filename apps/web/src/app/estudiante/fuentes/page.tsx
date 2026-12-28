import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Button } from "../../../components/ui/button";
import { requireAccess } from "../../../lib/access";
import { DestinationArt } from "../_home/destination-art";
import { formatAcademicYear, formatCredits } from "../_home/hero";
import { Icon } from "../_home/icons";
import { joinCourses } from "../analisis/_motor/motor-header";
import { type GuideSheet, SOURCES_PATH } from "./_sources/guides";
import { loadGuides } from "./_sources/load";
import {
  LINK,
  ListEntry,
  SourcesEmpty,
  SourcesFrame,
} from "./_sources/sources-frame";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentGuides");
  return { title: t("title") };
}

export default async function GuidesPage({
  searchParams,
}: {
  searchParams: Promise<{ guia?: string | string[] }>;
}) {
  const actor = await requireAccess("student.area.enter", SOURCES_PATH);
  const { guia } = await searchParams;
  const [view, t] = await Promise.all([
    loadGuides(actor, typeof guia === "string" ? guia : null),
    getTranslations("StudentGuides"),
  ]);
  if (!view)
    return (
      <SourcesEmpty
        title={t("title")}
        body={t("noProfile")}
        action={{ href: "/estudiante/contexto", label: t("noProfileAction") }}
      />
    );
  if (!view.sheet)
    return (
      <SourcesEmpty
        title={t("title")}
        body={t("empty")}
        action={{ href: "/estudiante/analisis", label: t("emptyAction") }}
      />
    );
  return (
    <SourcesFrame
      title={t("title")}
      lead={t("lead")}
      asked={view.asked}
      back={{ href: SOURCES_PATH, label: t("back") }}
      list={view.groups.map((group) => (
        <section
          key={group.id}
          aria-labelledby={`guias-${group.id}`}
          className="mt-5"
        >
          <h2
            id={`guias-${group.id}`}
            className="mb-1 flex items-center gap-2.5 font-sans text-sm font-normal tracking-normal text-muted-foreground lg:px-2.5"
          >
            <span className="size-6 shrink-0 overflow-hidden rounded-[5px]">
              <DestinationArt name={group.name} />
            </span>
            <span className="min-w-0 truncate">{group.name}</span>
          </h2>
          <ul>
            {group.guides.map((g) => (
              <li key={g.key}>
                <ListEntry
                  href={g.href}
                  current={g.selected}
                  title={g.title}
                  detail={joinCourses(g.origin)}
                  mark={
                    g.inProposal ? (
                      <span className="shrink-0 text-accent-text">
                        <Icon name="check" size={16} />
                        <span className="sr-only">{t("inProposal")}</span>
                      </span>
                    ) : null
                  }
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    >
      <Sheet sheet={view.sheet} />
    </SourcesFrame>
  );
}

function Note({ title, detail }: { title: string; detail?: string | null }) {
  return (
    <p className="border-l-2 border-border-strong pl-3 text-sm leading-[1.4]">
      <span className="block font-medium text-pretty">{title}</span>
      {detail ? (
        <span className="block text-[13px] text-pretty text-muted-foreground">
          {detail}
        </span>
      ) : null}
    </p>
  );
}

async function Sheet({ sheet: s }: { sheet: GuideSheet }) {
  const t = await getTranslations("StudentGuides");
  const format = await getFormatter();
  const origin = joinCourses(s.origin);
  const fit = (value: boolean | null) =>
    value === null ? "unknown" : value ? "yes" : "no";
  const facts = [
    {
      key: "credits",
      label: t("credits"),
      value: `${formatCredits(s.credits.value)} ${s.credits.system}`,
      note: s.shared
        ? t("creditsShared", { origin })
        : t("creditsNote", {
            value: formatCredits(s.credits.value),
            own: formatCredits(s.credits.origin),
          }),
      detail: t("against", { origin }),
    },
    {
      key: "period",
      label: t("period"),
      value: t("periodValue", { value: s.period ?? "otro" }),
      note: t("periodNote", { fits: fit(s.periodFits) }),
      detail: null,
    },
    {
      key: "language",
      label: t("languages"),
      value: s.languages.length ? joinCourses(s.languages) : t("notStated"),
      note:
        s.languageFits === "sin_equivalencia"
          ? t("languageUnsure")
          : t("languageNote", {
              fits: s.languages.length ? fit(s.languageFits) : "none",
            }),
      detail: null,
    },
  ];
  const row =
    "grid gap-x-7 gap-y-2 py-3 @min-[760px]/sheet:grid-cols-[minmax(0,1fr)_230px]";
  return (
    <div className="@container/sheet max-w-[930px]">
      <article aria-labelledby="guia-titulo" className="relative">
        {/* The paper ends where the notes in the margin start. */}
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-0 hidden w-[calc(100%-258px)] rounded-[4px] bg-surface shadow-[0_0_0_1px_var(--border),0_12px_40px_rgb(14_24_30/0.08)] @min-[760px]/sheet:block"
        />
        <div className="relative rounded-[4px] px-5 py-7 max-sm:bg-surface @max-[759px]/sheet:bg-surface @max-[759px]/sheet:shadow-[0_0_0_1px_var(--border)] @min-[760px]/sheet:pr-0 @min-[760px]/sheet:pl-[52px] @min-[760px]/sheet:py-11">
          <header className="@min-[760px]/sheet:mr-[310px]">
            <p className="text-sm text-muted-foreground">{s.institution}</p>
            <h2
              id="guia-titulo"
              className="mt-0.5 font-display text-2xl leading-[1.14] font-semibold tracking-[-0.035em] text-pretty wrap-anywhere lg:text-[31px]"
            >
              {s.title}
            </h2>
            <p className="mt-1.5 text-muted-foreground">
              {t("edition", { code: s.code, year: formatAcademicYear(s.year) })}
            </p>
          </header>
          <h3 className="mt-7 font-sans text-base font-semibold tracking-normal">
            {t("facts")}
          </h3>
          <ul className="mt-1">
            {facts.map((f) => (
              <li key={f.key} className={row}>
                <p className="flex gap-4">
                  <span className="w-24 shrink-0 text-muted-foreground">
                    {f.label}
                  </span>
                  <span>
                    <mark className="rounded-[3px] bg-accent-soft box-decoration-clone px-1 text-foreground">
                      {f.value}
                    </mark>
                  </span>
                </p>

                <Note title={f.note} detail={f.detail} />
              </li>
            ))}
          </ul>
          <h3 className="mt-6 font-sans text-base font-semibold tracking-normal">
            {t("quotes")}
          </h3>
          {s.quotes.length ? (
            <ol className="mt-1">
              {s.quotes.map((q) => (
                <li key={q.key} className={row}>
                  <blockquote className="@min-[760px]/sheet:pr-[52px]">
                    <q className="rounded-[3px] bg-accent-soft box-decoration-clone px-1 leading-[1.75] wrap-break-word text-foreground [quotes:'«'_'»']">
                      {q.text}
                    </q>
                  </blockquote>
                  <Note title={q.means} />
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-pretty text-muted-foreground @min-[760px]/sheet:mr-[310px]">
              {t("noQuotes")}
            </p>
          )}
          <p className="mt-6 text-sm text-pretty text-muted-foreground @min-[760px]/sheet:mr-[310px]">
            {s.href ? (
              <a
                href={s.href}
                target="_blank"
                rel="noopener noreferrer"
                className={`font-medium text-foreground ${LINK}`}
              >
                {t("original")} <span aria-hidden="true">↗</span>
                <span className="sr-only"> {t("newTab")}</span>
              </a>
            ) : (
              t("noOriginal")
            )}
            {s.capturedAt ? (
              <>
                {" · "}
                {t("read", {
                  date: format.dateTime(new Date(s.capturedAt), {
                    dateStyle: "long",
                    timeZone: "Europe/Madrid",
                  }),
                })}
              </>
            ) : null}
          </p>
        </div>
      </article>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[10px] border bg-surface px-5 py-3">
        <p className="min-w-0 flex-[1_1_260px] text-pretty">
          <b className="font-semibold">
            {t(s.proposalHref ? "isIn" : "isOut")}
          </b>{" "}
          <span className="text-muted-foreground">
            {t("countsFor", { origin })}
          </span>
        </p>
        <div className="flex flex-wrap gap-2">
          {s.proposalHref ? (
            <Button asChild variant="outline">
              <Link href={s.proposalHref}>{t("openProposal")}</Link>
            </Button>
          ) : null}
          <Button asChild variant="outline">
            <Link href={s.engineHref}>{t("bothGuides")}</Link>
          </Button>
        </div>
      </div>
      <p className="mt-4 text-sm text-pretty text-muted-foreground">
        {t("onlyQuotes")}
      </p>
    </div>
  );
}
