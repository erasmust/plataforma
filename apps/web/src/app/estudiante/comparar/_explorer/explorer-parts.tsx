import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { publicSourceLink } from "../../../equipo/source-link";
import { formatCredits } from "../../_home/hero";
import { Icon } from "../../_home/icons";
import { STATUS_TEXT, StatusIcon } from "../../_home/status-icon";
import type { OfferDeadline } from "../../offer-deadlines";
import {
  compareHref,
  type ExplorerQuery,
  type ExplorerRow,
  type ExplorerStatus,
  MAX_COMPARED,
} from "./explorer";
import { ToggleLink } from "./explorer-keys";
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
  "inline-flex min-h-11 items-center rounded-full border px-3.5 text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:pointer-fine:min-h-9";

export const buttonClass =
  "inline-flex min-h-11 items-center justify-center rounded-md px-3.5 py-1 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:pointer-fine:min-h-9";
/** One main action per screen. */
export const primaryButton = "bg-action text-on-action hover:bg-action-hover";
export const quietButton =
  "border border-border-strong bg-surface text-foreground hover:bg-stone";

export const linkClass =
  "rounded-sm font-medium text-accent-text underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** The same link standing alone: 44 px on a phone, never under 24. */
export const targetLink = `${linkClass} inline-flex min-h-11 items-center md:pointer-fine:min-h-6`;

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
    return size === "large" ? (
      <span className="flex flex-col gap-1.5">
        <span className="text-[22px] leading-tight font-semibold tracking-[-0.03em] text-foreground md:text-[30px]">
          {t("analysis", { kind: a.kind })}
        </span>
        <span className="text-sm text-pretty text-muted-foreground">
          {a.kind === "sin_analisis"
            ? t("unanalyzedShort", { reason: a.reason })
            : t("analysisWhy", { kind: a.kind })}
        </span>
      </span>
    ) : (
      <span className="text-sm text-muted-foreground">
        {t("analysis", { kind: a.kind })}
      </span>
    );
  const share = (credits: string) =>
    Number(a.total) > 0
      ? Math.min(100, Math.max(0, (Number(credits) / Number(a.total)) * 100))
      : 0;
  const solid = share(a.recommended);
  const bar = (
    <span
      aria-hidden="true"
      className={`flex gap-px overflow-hidden rounded-[2px] bg-fit-rest ${size === "large" ? "h-2 w-full max-w-80" : "h-1.5 w-[60px] shrink-0 @max-[1020px]/dest:hidden max-md:hidden"}`}
    >
      <span className="bg-accent-text" style={{ width: `${solid}%` }} />
      <span
        className="bg-fit-partial"
        style={{ width: `${Math.min(100 - solid, share(a.open))}%` }}
      />
    </span>
  );
  if (size === "large")
    return (
      <span className="flex flex-col">
        <span className="text-[36px] leading-none font-semibold tracking-[-0.05em] text-foreground [font-variant-numeric:tabular-nums] md:text-[56px]">
          {formatCredits(a.recommended)}
        </span>{" "}
        <span className="mt-1.5 mb-3.5 text-sm text-pretty text-muted-foreground">
          {t("figureLarge", {
            total: formatCredits(a.total),
            system: a.system,
            more: Number(a.open) > 0 ? "true" : "false",
            open: formatCredits(a.open),
          })}
        </span>
        {bar}
      </span>
    );
  return (
    <span className="flex items-center gap-2.5">
      <span className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-muted-foreground">
        <span className="text-base font-semibold text-foreground [font-variant-numeric:tabular-nums]">
          {formatCredits(a.recommended)}
        </span>
        <span className="md:sr-only">
          {t("figureOf", { total: formatCredits(a.total), system: a.system })}
        </span>
      </span>
      {bar}
    </span>
  );
}

const TICK: Partial<Record<FitCell["status"], string>> = {
  recomendada: "bg-accent-text",
  condicional: "bg-fit-partial",
};
/** More bars than these no longer read as a quantity. */
const MAX_TICKS = 12;

/** Whether credits can be drawn: known, positive and few enough to count. */
const hasTicks = (credits: string | null): credits is string =>
  Number(credits) > 0 && Number(credits) <= MAX_TICKS;

/** A course as bars, one per credit; the last one is narrower for a half. */
export function CreditTicks({
  credits,
  status,
}: {
  credits: string | null;
  status: FitCell["status"];
}) {
  const n = Number(credits);
  if (!hasTicks(credits)) return null;
  return (
    <span aria-hidden="true" className="flex h-3.5 gap-0.5">
      {Array.from({ length: Math.ceil(n) }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: identical bars that never move
          key={i}
          className={`rounded-[1px] ${TICK[status] ?? "bg-fit-rest"}`}
          style={{ width: `${Math.min(1, n - i) * 6}px` }}
        />
      ))}
    </span>
  );
}

/** One course in one destination: its status and the way to its evidence. */
export async function FitStatus({
  cell,
  course,
  destination,
  credits = null,
  compact = false,
}: {
  cell: FitCell;
  course: string;
  destination: string;
  /** Credits of the course at home, drawn as bars. */
  credits?: string | null;
  /** In the table: what narrows says less, and the row says «A revisar». */
  compact?: boolean;
}) {
  const t = await getTranslations("StudentExplorer");
  // Nothing found is a word, not an empty measure.
  const ticks =
    cell.status !== "sin_cubrir" && hasTicks(credits) ? credits : null;
  const measured = cell.status in TICK;
  const doubt = cell.status === "condicional" || cell.doubts > 0;
  const body = (
    <>
      <span className="sr-only">
        {t("fitContext", { course, destination })}{" "}
      </span>
      {ticks ? (
        <span className="flex min-h-5 items-center gap-2">
          <CreditTicks credits={ticks} status={cell.status} />
          {doubt ? (
            <span
              aria-hidden="true"
              className="size-1.5 rounded-full bg-status-conditional"
            />
          ) : null}
        </span>
      ) : null}
      <span
        className={`text-xs ${measured && ticks && compact ? "max-md:sr-only md:@max-[860px]/dest:sr-only" : ""} ${cell.status === "condicional" ? "text-status-conditional" : "text-muted-foreground"}`}
      >
        {t("fitStatus", { value: cell.status })}
        {cell.doubts > 0 ? (
          <span className={compact ? "sr-only" : ""}>
            {" · "}
            {t("fitDoubts", { count: cell.doubts })}
          </span>
        ) : null}
      </span>
      {cell.previous ? (
        <span className="text-xs text-muted-foreground">
          {t("fitPrevious")}
        </span>
      ) : null}
      {cell.needsReview ? (
        <span
          className={`text-xs font-medium text-status-needs-review ${compact ? "sr-only" : ""}`}
        >
          {t("fitReview")}
        </span>
      ) : null}
    </>
  );
  const className =
    "flex min-h-11 flex-col items-start justify-center md:pointer-fine:min-h-9";
  // In the table, what was found is shown on the pointer or the focus.
  const found = compact ? cell.titles.join(" + ") : "";
  const tip = found
    ? {
        "data-tip": found,
        "data-tip-note": [
          t("fitStatus", { value: cell.status }),
          ...(cell.doubts > 0 ? [t("fitDoubts", { count: cell.doubts })] : []),
        ].join(" · "),
      }
    : {};
  if (!cell.href)
    return (
      <span className={className} {...tip}>
        {body}
        {found ? <span className="sr-only">: {found}</span> : null}
      </span>
    );
  return (
    <Link
      href={cell.href}
      {...tip}
      className={`${className} rounded-md underline-offset-4 hover:bg-stone hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:-mx-1.5 md:px-1.5`}
    >
      {body}
      {found ? <span className="sr-only">: {found}</span> : null}
    </Link>
  );
}

/** The box of something that can be ticked. */
export function Check({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex size-[17px] shrink-0 items-center justify-center rounded-[4px] border-[1.5px] ${on ? "border-accent-text bg-accent-text text-surface" : "border-muted-foreground bg-surface"}`}
    >
      {on ? <Icon name="check" size={12} strokeWidth={3} /> : null}
    </span>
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
  const box = <Check on={on} />;
  const className =
    "flex size-11 shrink-0 items-center justify-center rounded-md md:pointer-fine:h-10 md:pointer-fine:w-7";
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
    <ToggleLink
      href={compareHref(path, query, row.id)}
      param="elegidos"
      value={row.id}
      max={MAX_COMPARED}
      data-row-compare=""
      replace
      aria-label={t(on ? "compareRemove" : "compareAdd", {
        destination: row.name,
      })}
      className={`${className} hover:bg-stone focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`}
    >
      {box}
    </ToggleLink>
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
