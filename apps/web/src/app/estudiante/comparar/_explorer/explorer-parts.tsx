import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { publicSourceLink } from "../../../equipo/source-link";
import { formatCredits } from "../../_home/hero";
import { STATUS_TEXT, StatusIcon } from "../../_home/status-icon";
import type { OfferDeadline } from "../../offer-deadlines";
import {
  compareHref,
  type ExplorerQuery,
  type ExplorerRow,
  type ExplorerStatus,
  MAX_COMPARED,
} from "./explorer";
import type { FitCell } from "./fit";

/** Pieces shared by the table, the detail and the side-by-side view (M6-20). */

const STATUS: Record<
  ExplorerStatus,
  { icon: Parameters<typeof StatusIcon>[0]["status"]; text: string }
> = {
  disponible: { icon: "recomendada", text: STATUS_TEXT.recomendada },
  con_datos_por_confirmar: {
    icon: "condicional",
    text: STATUS_TEXT.condicional,
  },
  sin_normas_verificables: {
    icon: "sin_evaluar",
    text: STATUS_TEXT.sin_evaluar,
  },
  sin_guias: { icon: "sin_cubrir", text: STATUS_TEXT.sin_cubrir },
  sin_candidatas_por_norma: { icon: "fallido", text: STATUS_TEXT.fallido },
  sin_oferta: { icon: "sin_analisis", text: STATUS_TEXT.sin_analisis },
};

export const chip =
  "inline-flex min-h-11 items-center rounded-full border px-3.5 text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:min-h-9";

export const buttonClass =
  "inline-flex min-h-11 items-center justify-center rounded-md px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:min-h-10";
/** One main action per screen. */
export const primaryButton = "bg-action text-on-action hover:bg-action-hover";
export const quietButton =
  "border border-border-strong bg-surface text-foreground hover:bg-stone";

export const linkClass =
  "rounded-sm font-medium text-accent-text underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** The same link standing alone: 44 px on a phone, never under 24. */
export const targetLink = `${linkClass} inline-flex min-h-11 items-center md:min-h-6`;

export async function Status({ status }: { status: ExplorerStatus }) {
  const t = await getTranslations("StudentExplorer");
  const s = STATUS[status];
  return (
    <span
      className={`inline-flex items-start gap-1.5 text-xs font-medium ${s.text}`}
    >
      <span className="mt-[3px]">
        <StatusIcon status={s.icon} size={12} />
      </span>
      {t("status", { value: status })}
    </span>
  );
}

/** What could not be read, so its absence never reads as a fact. */
export async function UnreadNotice({
  offer,
  own,
}: {
  offer: boolean;
  own: boolean;
}) {
  if (!offer && !own) return null;
  const t = await getTranslations("StudentExplorer");
  return (
    <div
      role="alert"
      className="flex flex-col gap-1 rounded-md border border-status-conditional-border bg-status-conditional-bg px-4 py-3 text-sm text-status-conditional"
    >
      {offer ? <p>{t("unreadOffer")}</p> : null}
      {own ? <p>{t("unreadOwn")}</p> : null}
    </div>
  );
}

/** Recommended credits of the proven total, or why there is no figure. */
export async function Figure({
  row,
  size = "row",
}: {
  row: Pick<ExplorerRow, "analysis">;
  size?: "row" | "large";
}) {
  const t = await getTranslations("StudentExplorer");
  const a = row.analysis;
  if (a.kind !== "resultado")
    return (
      <span
        className={
          size === "large"
            ? "font-display text-md font-semibold text-foreground"
            : "text-xs text-muted-foreground"
        }
      >
        {t("analysis", { kind: a.kind })}
      </span>
    );
  const ratio = Math.min(
    1,
    Math.max(
      0,
      Number(a.total) > 0 ? Number(a.recommended) / Number(a.total) : 0,
    ),
  );
  return (
    <span className="flex flex-col gap-1.5">
      <span className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
        <span
          className={`font-data font-semibold text-foreground [font-variant-numeric:tabular-nums] ${size === "large" ? "text-[clamp(32px,5vw,52px)] leading-none" : "text-md"}`}
        >
          {formatCredits(a.recommended)}
        </span>
        <span className="font-data">
          {t("figureOf", { total: formatCredits(a.total), system: a.system })}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="h-1.5 max-w-60 overflow-hidden rounded-full bg-stone"
      >
        <span
          className="block h-full rounded-full bg-status-recommended-bar"
          style={{ width: `${ratio * 100}%` }}
        />
      </span>
    </span>
  );
}

/** One course in one destination: its status and the way to its evidence. */
export async function FitStatus({
  cell,
  course,
  destination,
  narrow = false,
}: {
  cell: FitCell;
  course: string;
  destination: string;
  /** Three columns on a phone: the icon goes above its word. */
  narrow?: boolean;
}) {
  const t = await getTranslations("StudentExplorer");
  const body = (
    <>
      <span className="sr-only">
        {t("fitContext", { course, destination })}{" "}
      </span>
      <span
        className={`flex items-start gap-x-1.5 text-xs font-semibold ${narrow ? "max-sm:flex-col" : ""} ${STATUS_TEXT[cell.status]}`}
      >
        <span className="mt-[3px]">
          <StatusIcon status={cell.status} size={12} />
        </span>
        {t("fitStatus", { value: cell.status })}
      </span>
      {cell.previous ? (
        <span className="text-xs text-muted-foreground">
          {t("fitPrevious")}
        </span>
      ) : null}
      {cell.needsReview ? (
        <span className="text-xs font-medium text-status-needs-review">
          {t("fitReview")}
        </span>
      ) : null}
      {cell.doubts > 0 ? (
        <span className="text-xs text-status-conditional">
          {t("fitDoubts", { count: cell.doubts })}
        </span>
      ) : null}
    </>
  );
  const className = "flex min-h-11 flex-col items-start md:min-h-6";
  if (!cell.href) return <span className={className}>{body}</span>;
  return (
    <Link
      href={cell.href}
      className={`${className} rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`}
    >
      {body}
    </Link>
  );
}

/**
 * Tick to put a destination side by side. A link with the new selection in
 * its URL, named after what it does, so it works without JavaScript.
 */
export async function CompareTick({
  row,
  query,
  path,
}: {
  row: Pick<ExplorerRow, "id" | "name">;
  query: ExplorerQuery;
  path: string;
}) {
  const t = await getTranslations("StudentExplorer");
  const on = query.compare.includes(row.id);
  const box = (
    <span
      aria-hidden="true"
      className={`flex size-5 items-center justify-center rounded-sm border ${on ? "border-action bg-action text-on-action" : "border-border-strong bg-surface"}`}
    >
      {on ? (
        <svg
          aria-hidden="true"
          width="12"
          height="12"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3.5 8.4l3 3 6-6.4" />
        </svg>
      ) : null}
    </span>
  );
  const className =
    "flex size-11 shrink-0 items-center justify-center rounded-md md:size-10";
  if (!on && query.compare.length >= MAX_COMPARED)
    return (
      <span className={`${className} opacity-40`}>
        {box}
        <span className="sr-only">
          {t("compareFull", { max: MAX_COMPARED })}
        </span>
      </span>
    );
  return (
    <Link
      href={compareHref(path, query, row.id)}
      replace
      scroll={false}
      aria-label={t(on ? "compareRemove" : "compareAdd", {
        destination: row.name,
      })}
      className={`${className} hover:bg-stone focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`}
    >
      {box}
    </Link>
  );
}

const fullDate = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const day = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : fullDate.format(d);
};

export async function DeadlineList({
  deadlines,
}: {
  deadlines: readonly OfferDeadline[];
}) {
  const tc = await getTranslations("StudentComparison");
  const td = await getTranslations("StudentHomeDeadlines");
  const agenda = await getTranslations("StudentDeadlines");
  const te = await getTranslations("StudentHomeEvidence");
  return (
    <ul className="flex flex-col gap-2 text-[13px]">
      {deadlines.map((d) => {
        const href = publicSourceLink(d.sourceUrl);
        const dates =
          d.startsAt && d.endsAt
            ? tc("deadlineRange", {
                start: day(d.startsAt),
                end: day(d.endsAt),
              })
            : d.startsAt
              ? tc("deadlineFrom", { start: day(d.startsAt) })
              : d.endsAt
                ? tc("deadlineUntil", { end: day(d.endsAt) })
                : null;
        return (
          <li key={d.key} className="flex flex-col gap-0.5">
            <span className="font-medium text-foreground">
              {d.applicationWindow ? td("application") : d.label}
            </span>
            <span className="text-xs text-muted-foreground">{d.callTitle}</span>
            {d.conflict ? (
              <span className="text-status-conditional">
                {agenda("conflict")}
              </span>
            ) : null}
            {dates ? <span className="text-ink-2">{dates}</span> : null}
            <q className="text-pretty text-ink-2 [overflow-wrap:anywhere] [quotes:'«'_'»']">
              {d.sourceQuote}
            </q>
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className={`${targetLink} self-start text-xs`}
              >
                {tc("deadlineSourceLink")}
                <span className="sr-only"> {te("externalHint")}</span>
              </a>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
