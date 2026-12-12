import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../components/ui/button";
import { ProposalExportButton } from "../propuestas/proposal-export-button";
import { STUDENT_DEADLINES_PATH } from "../shell/navigation";
import {
  type DeadlineView,
  deadlinesView,
  type ProposalView,
  proposalView,
} from "./proposal";
import type { StudentHome } from "./types";

const shortDate = new Intl.DateTimeFormat("es", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function formatShortDate(iso: string): string {
  const time = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(time) ? iso : shortDate.format(time).replace(".", "");
}

const cardClass =
  "flex min-w-0 flex-col gap-3 rounded-lg border bg-surface px-[22px] py-5";
const titleClass =
  "font-serif text-xl leading-tight font-semibold text-foreground";
const linkClass =
  "rounded-sm text-[13px] font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

async function DeadlineItem({ d }: { d: DeadlineView }) {
  const t = await getTranslations("StudentHomeDeadlines");
  return (
    <li className="flex justify-between gap-3 border-t border-stone py-2.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium text-foreground">
          {d.applicationWindow ? t("application") : d.label}
        </span>
        {d.callTitle ? (
          <span className="text-xs text-muted-foreground">{d.callTitle}</span>
        ) : null}
        <details className="group text-xs text-muted-foreground">
          <summary className="inline-flex min-h-6 cursor-pointer list-none items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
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
          <div className="mt-1.5 flex flex-col gap-1.5 border-l-2 border-gold-accent pl-3">
            <q className="font-serif text-[13.5px] leading-[1.45] text-ink-quote italic [quotes:'«'_'»']">
              {d.quote}
            </q>
            {d.href ? (
              <a
                href={d.href}
                target="_blank"
                rel="noopener noreferrer"
                className={`self-start ${linkClass}`}
              >
                {t("openSource")}
                <span className="sr-only"> {t("externalHint")}</span>
              </a>
            ) : null}
          </div>
        </details>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
        <span className="font-mono text-xs whitespace-nowrap text-gold-text">
          {d.when.kind === "sin_fecha"
            ? t("noDate")
            : d.when.kind === "desde"
              ? t("from", { date: formatShortDate(d.when.date) })
              : formatShortDate(d.when.date)}
        </span>
        {d.when.kind === "fecha" ? (
          <span className="text-xs text-muted-foreground">
            {t("daysLeft", { days: d.when.daysLeft })}
          </span>
        ) : null}
      </div>
    </li>
  );
}

async function DeadlinesCard({ deadlines }: { deadlines: DeadlineView[] }) {
  const t = await getTranslations("StudentHomeDeadlines");
  return (
    <section aria-labelledby="plazos" className={cardClass}>
      <h2 id="plazos" className={titleClass}>
        {t("title")}
      </h2>
      {deadlines.length > 0 ? (
        <ol className="flex flex-col">
          {deadlines.map((d) => (
            <DeadlineItem key={d.key} d={d} />
          ))}
        </ol>
      ) : (
        <p className="border-t border-stone pt-2.5 text-[13.5px] text-muted-foreground">
          {t("empty")}
        </p>
      )}
      <Link
        href={STUDENT_DEADLINES_PATH}
        className={`mt-auto inline-flex min-h-9 items-center gap-2 self-start ${linkClass}`}
      >
        {t("agenda")}
        <span aria-hidden="true">→</span>
      </Link>
    </section>
  );
}

async function Versions({
  view,
}: {
  view: Extract<ProposalView, { kind: "propuesta" }>;
}) {
  const t = await getTranslations("StudentHomeProposal");
  const status = view.unsaved
    ? t("unsaved")
    : view.latest
      ? t("saved", {
          number: view.latest.number,
          date: formatShortDate(view.latest.createdAt),
        })
      : t("noVersions");
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {view.versions.length > 0 ? (
        <ol aria-label={t("versionsLabel")} className="flex items-center">
          {view.earlier > 0 ? (
            <li className="flex items-center">
              <span className="font-mono text-xs text-muted-foreground">
                {t("earlier", { count: view.earlier })}
              </span>
              <span aria-hidden="true" className="h-px w-4 bg-border" />
            </li>
          ) : null}
          {view.versions.map((v, i) => {
            const current = i === view.versions.length - 1;
            return (
              <li key={v.id} className="flex items-center">
                {i > 0 ? (
                  <span
                    aria-hidden="true"
                    className={`h-px w-6 ${current ? "bg-gold-accent" : "bg-border"}`}
                  />
                ) : null}
                <span
                  aria-current={current ? "true" : undefined}
                  className={`flex size-[34px] items-center justify-center rounded-full font-mono text-xs ${current ? "bg-burgundy text-on-burgundy" : "border text-muted-foreground"}`}
                >
                  {t("version", { number: v.number })}
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}
      <span
        className={`text-[13px] ${view.unsaved ? "text-status-conditional" : "text-muted-foreground"}`}
      >
        {status}
      </span>
    </div>
  );
}

async function ProposalCard({ view }: { view: ProposalView }) {
  const t = await getTranslations("StudentHomeProposal");
  return (
    <section aria-labelledby="propuesta" className={cardClass}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="propuesta" className={titleClass}>
          {t("title")}
        </h2>
        <span className="font-mono text-xs text-muted-foreground">
          {t("draftOf", { destination: view.destination })}
        </span>
      </div>
      {view.kind === "sin_propuesta" ? (
        <>
          <p className="text-[13.5px] text-pretty text-ink-2">
            {t("none", { destination: view.destination })}
          </p>
          <div className="mt-auto pt-1">
            <Button asChild className="min-h-10 rounded-[9px] px-4">
              <Link href={view.createHref}>{t("create")}</Link>
            </Button>
          </div>
        </>
      ) : (
        <>
          <Versions view={view} />
          <p className="text-[13.5px] text-pretty text-ink-2">
            {view.empty ? t("empty") : t("immutable")}
          </p>
          <div className="mt-auto flex flex-wrap items-start gap-2 pt-1">
            <Button
              asChild
              variant="outline"
              className="min-h-10 rounded-[9px] px-3.5"
            >
              <Link href={view.href}>{t("open")}</Link>
            </Button>
            {view.latest ? (
              <ProposalExportButton
                versionId={view.latest.id}
                versionNumber={view.latest.number}
                appearance="home"
              />
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}

/** Brand bookmark drawn as an outline for the fixed notice (decorative). */
function NoticeMark() {
  return (
    <svg
      width="16"
      height="22"
      viewBox="0 0 30 40"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M2 3a3 3 0 0 1 3-3h15l8 8v31l-13-8.4L2 39z"
        fill="none"
        strokeWidth="2.4"
        style={{ stroke: "var(--accent-text)" }}
      />
      <path
        d="M20 0l8 8h-5.5A2.5 2.5 0 0 1 20 5.5z"
        style={{ fill: "var(--logo-gold)" }}
      />
    </svg>
  );
}

/** Ficha 5.8: always last and never dismissable. */
export async function HomeNotice() {
  const t = await getTranslations("StudentHomeNotice");
  return (
    <div
      role="note"
      className="flex items-center gap-3.5 rounded-[12px] border bg-surface px-5 py-4"
    >
      <NoticeMark />
      <p className="flex flex-col">
        <span className="font-serif text-[17px] font-medium text-foreground">
          {t("title")}
        </span>
        <span className="text-[12.5px] text-pretty text-muted-foreground">
          {t("body")}
        </span>
      </p>
    </div>
  );
}

/**
 * Block 5 of the student home (M6-04, canvas Main): sourced deadlines and the
 * proposal of the destination in focus. Deadlines go first, so on phones they
 * come before the proposal as the ficha asks.
 */
export async function HomeProposal({ home }: { home: StudentHome }) {
  const proposal = proposalView(home);
  if (!proposal) return null;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-5">
      <DeadlinesCard deadlines={deadlinesView(home)} />
      <ProposalCard view={proposal} />
    </div>
  );
}
