import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { otherYearsLine } from "./copy-brief";
import type { Brief, BriefCourse, BriefPoint, BriefRow } from "./model";
import { shortQuote, speaker } from "./say";

const link =
  "rounded-sm underline decoration-border-strong underline-offset-4 hover:text-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * «Resumen para coordinación» (M6-34): the sheet a coordinator reads in two
 * minutes, on screen and on paper. The decision first, its quote below, and
 * what needs nothing at the end. Everything comes from the saved version.
 */
export async function BriefSheet({
  brief,
  today,
  mark,
  notice,
}: {
  brief: Brief;
  today: string;
  mark: string;
  notice: string;
}) {
  const t = await getTranslations("StudentBrief");
  const say = speaker(t, "es");
  const stay = say.stayPeriod(brief.period);
  const newTab = <span className="sr-only"> {t("newTab")}</span>;
  const external = (href: string, children: ReactNode) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`${link} wrap-anywhere`}
    >
      {children}
      {newTab}
    </a>
  );
  const total = (value: Brief["totals"]["origin"]) =>
    value ? say.amount(value) : t("mixed");
  const facts: [string, string][] = [
    [
      t("home"),
      [brief.origin.name, brief.origin.erasmusCode].filter(Boolean).join(" · "),
    ],
    [
      t("host"),
      [brief.destination.name, brief.destination.erasmusCode]
        .filter(Boolean)
        .join(" · "),
    ],
    [t("when"), `${say.year(brief.academicYear)}, ${stay}`],
    [
      t("credits"),
      t("creditsValue", {
        destination: total(brief.totals.destination),
        origin: total(brief.totals.origin),
      }),
    ],
  ];

  const course = (c: BriefCourse, side: "origen" | "destino") => (
    <li key={c.key} className="min-w-0">
      <span className="block font-semibold wrap-break-word">{c.title}</span>
      <span className="block text-sm print:text-[11px] text-muted-foreground">
        {c.code} · {say.amount(c.credits)} · {say.stayPeriod(c.period)}
      </span>
      <span className="block text-sm print:text-[11px]">
        {c.href ? external(c.href, say.guideLine(side, c)) : t("noGuide")}
      </span>
      {c.year && brief.academicYear && c.year !== brief.academicYear ? (
        <span className="block text-sm print:text-[11px] font-medium text-status-conditional">
          {t("otherYear")}
        </span>
      ) : null}
    </li>
  );

  const point = (p: BriefPoint, row: BriefRow, i: number) => (
    <li key={`${p.kind}:${i}`} className="wrap-break-word">
      {p.kind === "edicion" && p.ask ? (
        <b className="block font-semibold">
          {say.editionLead(p, brief.academicYear)}
        </b>
      ) : null}
      {say.point(p, row, stay)}
      {p.kind === "norma" && p.source ? (
        <>
          {" "}
          «{shortQuote(p.source.quote, 240)}»{" "}
          {external(p.source.url, t("ruleSource"))}
        </>
      ) : null}
      {p.kind === "edicion"
        ? [p.change.older, p.change.newer].map((g, at) =>
            g.href ? (
              <span key={g.year + (at ? "new" : "old")}>
                {" "}
                {external(g.href, t("olderGuide", { year: say.year(g.year) }))}
              </span>
            ) : null,
          )
        : null}
    </li>
  );

  const list = (rows: readonly BriefRow[]) => (
    <ol className="flex flex-col divide-y border-y print:block">
      {rows.map((row) => (
        <li
          key={row.id}
          data-brief-row
          className="flex gap-3 py-4 break-inside-avoid sm:gap-4 print:py-2.5"
        >
          <span
            aria-hidden="true"
            className="w-5 shrink-0 font-semibold tabular-nums text-muted-foreground"
          >
            {row.number}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-2.5 print:gap-1.5">
            <h3 className="sr-only">{t("number", { number: row.number })}</h3>
            <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 print:grid-cols-2">
              {(
                [
                  ["hostCourse", "destino", row.destination],
                  ["homeCourse", "origen", row.origin],
                ] as const
              ).map(([label, side, courses]) => (
                <div key={side} className="min-w-0">
                  <p className="text-xs text-muted-foreground print:text-[11px]">
                    {t(label)}
                  </p>
                  <ul className="flex flex-col gap-2">
                    {courses.map((c) => course(c, side))}
                  </ul>
                </div>
              ))}
            </div>
            {row.points.length > 0 ? (
              <ul className="flex list-disc flex-col gap-1 pl-5 text-pretty marker:text-status-conditional">
                {row.points.map((p, i) => point(p, row, i))}
              </ul>
            ) : null}
            {row.quotes.length > 0 ? (
              <div className="flex flex-col gap-1 text-sm print:text-[11px] text-pretty text-muted-foreground">
                {row.quotes.map((q) => (
                  <p key={q.side} className="wrap-break-word">
                    {t(q.side === "destino" ? "hostCourse" : "homeCourse")}: «
                    {shortQuote(q.text)}»{" "}
                    {q.href ? external(q.href, t("openQuote")) : null}
                  </p>
                ))}
                {row.moreQuotes > 0 ? (
                  <p>
                    {t("moreQuotes", {
                      count: row.moreQuotes,
                      number: brief.versionNumber,
                    })}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="text-sm print:text-[11px] text-muted-foreground">
                {t("noQuotes")}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );

  const whole =
    brief.load !== null ||
    brief.doubts.length > 0 ||
    brief.otherYears.length > 0;
  // Page breaks are only honoured between blocks, so on paper nothing is flex.
  return (
    <article
      aria-label={t("metaTitle")}
      data-brief-sheet
      className="flex flex-col gap-7 rounded-[4px] bg-surface px-5 py-7 shadow-[0_0_0_1px_var(--border),0_12px_40px_rgb(14_24_30/0.08)] sm:px-7 md:px-[52px] md:pt-11 md:pb-12 print:block print:space-y-4 print:p-0 print:text-[12px] print:leading-[1.4] print:shadow-none"
    >
      <header>
        <p className="flex flex-wrap items-baseline justify-between gap-x-6 text-sm print:text-[11px] text-muted-foreground">
          <span>{t("kicker", { number: brief.versionNumber })}</span>
          <span className="font-semibold text-foreground">{mark}</span>
        </p>
        <h1 className="mt-1 font-display text-[25px] leading-[1.14] font-semibold tracking-[-0.035em] text-pretty wrap-anywhere md:text-[31px] print:text-[20px]">
          {t("title", { destination: brief.destination.name })}
        </h1>
        <p className="mt-2 font-medium text-pretty">{notice}</p>
        <p className="mt-4 text-pretty print:mt-2">
          {t("summary", {
            decide: brief.decide.length,
            ask: brief.ask.length,
            ready: brief.ready.length,
          })}
        </p>
      </header>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 border-y py-5 wrap-break-word sm:grid-cols-2 print:grid-cols-2 print:py-3">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-sm print:text-[11px] text-muted-foreground">
              {label}
            </dt>
            <dd className="font-medium wrap-break-word">{value}</dd>
          </div>
        ))}
        {/* The student writes it by hand: the platform does not add a name. */}
        <div className="hidden min-w-0 print:block">
          <dt className="text-sm print:text-[11px] text-muted-foreground">
            {t("student")} · {t("degree")}
          </dt>
          <dd className="mt-4 border-b" />
        </div>
      </dl>
      {(
        [
          ["decideTitle", null, brief.decide],
          ["askTitle", "askNote", brief.ask],
          ["readyTitle", "readyNote", brief.ready],
        ] as const
      ).map(([title, note, rows]) =>
        rows.length > 0 ? (
          <section
            key={title}
            aria-labelledby={`brief-${title}`}
            className="flex flex-col gap-3 print:block"
          >
            <div className="break-inside-avoid break-after-avoid print:pb-2">
              <h2
                id={`brief-${title}`}
                className="text-lg font-semibold print:text-[14px]"
              >
                {t(title)}{" "}
                <span className="font-normal text-muted-foreground">
                  ({rows.length})
                </span>
              </h2>
              {note ? (
                <p className="text-sm print:text-[11px] text-pretty text-muted-foreground">
                  {t(note)}
                </p>
              ) : null}
            </div>
            {list(rows)}
          </section>
        ) : null,
      )}
      {whole ? (
        <section
          aria-labelledby="brief-whole"
          className="flex flex-col gap-2 break-inside-avoid"
        >
          <h2
            id="brief-whole"
            className="text-lg font-semibold print:text-[14px]"
          >
            {t("wholeTitle")}
          </h2>
          <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-status-conditional">
            {brief.load ? (
              <li className="wrap-break-word">
                {t("loadPoint", {
                  known: brief.load.source ? brief.load.verdict : "sin_norma",
                })}
                {brief.load.source ? (
                  <>
                    {" "}
                    «{shortQuote(brief.load.source.quote, 240)}»{" "}
                    {external(brief.load.source.url, t("ruleSource"))}
                  </>
                ) : null}
              </li>
            ) : null}
            {brief.doubts.map((d) => (
              <li key={d.id} className="wrap-break-word">
                {d.text} {d.href ? external(d.href, t("openGuide")) : null}
              </li>
            ))}
            {brief.otherYears.length > 0 ? (
              <li className="wrap-break-word">{otherYearsLine(brief, t)}</li>
            ) : null}
          </ul>
        </section>
      ) : null}
      <p className="text-xs text-pretty text-muted-foreground print:text-[11px]">
        {t("checkedOn", {
          saved: say.day(brief.savedAt) ?? "",
          today: say.day(today) ?? "",
        })}
      </p>
    </article>
  );
}
