import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { STUDENT_DEADLINES_PATH } from "../shell/navigation";
import { formatShortDate, tileDate } from "./dates";
import { type DeadlineView, deadlinesView } from "./proposal";
import type { StudentHome } from "./types";
import { BLOCK_TITLE, HEADER_LINK, TEXT_LINK } from "./ui";

function Tile({ date }: { date: string | null }) {
  const parts = date ? tileDate(date) : null;
  return (
    <span
      aria-hidden="true"
      className="flex h-11 w-[42px] shrink-0 flex-col items-center justify-center rounded-[8px] bg-accent-soft font-data leading-[1.1] text-accent-text"
    >
      {parts ? (
        <>
          <span className="text-base leading-[1.1] font-semibold">
            {parts.day}
          </span>
          <span className="text-xs leading-[1.1]">{parts.month}</span>
        </>
      ) : (
        <span className="text-base font-semibold">?</span>
      )}
    </span>
  );
}

async function When({ when }: { when: DeadlineView["when"] }) {
  const t = await getTranslations("StudentHomeDeadlines");
  if (when.kind === "sin_fecha") return t("noDate");
  if (when.kind === "desde")
    return t("from", { date: formatShortDate(when.date) });
  return (
    <>
      <time dateTime={when.date.slice(0, 10)}>
        {formatShortDate(when.date)}
      </time>
      {" · "}
      {t("daysLeft", { days: when.daysLeft })}
    </>
  );
}

async function Deadline({ d }: { d: DeadlineView }) {
  const t = await getTranslations("StudentHomeDeadlines");
  return (
    <li className="flex gap-3">
      <Tile date={d.when.kind === "sin_fecha" ? null : d.when.date} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-semibold wrap-break-word text-foreground">
          {d.applicationWindow ? t("application") : d.label}
        </span>
        <span className="font-data text-xs text-muted-foreground">
          <When when={d.when} />
        </span>
        {d.callTitle ? (
          <span className="text-xs wrap-break-word text-muted-foreground">
            {d.callTitle}
          </span>
        ) : null}
        <details className="group text-xs text-muted-foreground">
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:pointer-fine:min-h-6 [&::-webkit-details-marker]:hidden">
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              aria-hidden="true"
              className="shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
            >
              <path
                d="M3.5 2l3 3-3 3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {t("source")}
          </summary>
          <div className="mt-1 flex flex-col items-start gap-1 border-l-2 border-coral pl-3">
            <q className="text-sm wrap-break-word text-ink-quote italic [quotes:'«'_'»']">
              {d.quote}
            </q>
            {d.href ? (
              <a
                href={d.href}
                target="_blank"
                rel="noopener noreferrer"
                className={TEXT_LINK}
              >
                {t("openSource")}
                <span className="sr-only"> {t("externalHint")}</span>
              </a>
            ) : null}
          </div>
        </details>
      </div>
    </li>
  );
}

/** «Próximas fechas» (M6-19): sourced deadlines of the destinations in study. */
export async function HomeDeadlines({
  home,
  className = "",
}: {
  home: StudentHome;
  className?: string;
}) {
  const t = await getTranslations("StudentHomeDeadlines");
  const deadlines = deadlinesView(home);
  return (
    <section aria-labelledby="plazos" className={`flex flex-col ${className}`}>
      <h2 id="plazos" className={`scroll-mt-6 ${BLOCK_TITLE}`}>
        {t("title")}
      </h2>
      {deadlines.length > 0 ? (
        <ol className="mt-3.5 flex flex-col gap-3.5 max-sm:mt-2.5">
          {deadlines.map((d) => (
            <Deadline key={d.key} d={d} />
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-sm text-pretty text-muted-foreground">
          {t("empty")}
        </p>
      )}
      <Link
        href={STUDENT_DEADLINES_PATH}
        className={`mt-1.5 self-start ${HEADER_LINK}`}
      >
        {t("agenda")}
      </Link>
    </section>
  );
}
