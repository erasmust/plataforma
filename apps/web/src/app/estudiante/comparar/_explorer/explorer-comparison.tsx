import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { DestinationArt } from "../../_home/destination-art";
import { formatCredits } from "../../_home/hero";
import { Icon } from "../../_home/icons";
import { ReanalyzeButton } from "../../analisis/_motor/reanalyze-button";
import type { OfferDeadline } from "../../offer-deadlines";
import { MenuPopover } from "../../shell/menu-popover";
import {
  comparisonVerdict,
  currentRows,
  type ExplorerRow,
  type ExplorerView,
  explorerHref,
  MAX_COMPARED,
} from "./explorer";
import { ViewLink, ViewTitle } from "./explorer-keys";
import {
  buttonClass,
  CreditTicks,
  DeadlineList,
  Figure,
  primaryButton,
  quietButton,
  Status,
  targetLink,
  UnreadNotice,
} from "./explorer-parts";
import {
  type CourseFit,
  type FitCell,
  type FitCourse,
  type Pending,
  pendingOf,
  unknownCell,
} from "./fit";
import { PAGE } from "./page-class";
import { MAP_PATH, SAVED_PATH } from "./paths";

/**
 * Two or three destinations side by side (M6-20 and M6-25). One native table:
 * every destination is a column and every fact a row. On a phone the name of
 * the fact goes above its values, with local scrolling for the third one. Its
 * title counts estimated credits and never says which destination is better.
 */

type Fact = {
  key: string;
  label: ReactNode;
  /** Same text in every column means the row does not change. */
  values: string[];
  cells: ReactNode[];
  /** Taller, with its large figure. */
  big?: boolean;
  shared?: boolean;
};

const names = new Intl.ListFormat("es", { type: "conjunction" });

/** What a deadline shows. Its internal key is not a difference. */
const shownDeadline = (d: OfferDeadline) => [
  d.applicationWindow ? "" : d.label,
  d.callTitle,
  d.conflict,
  d.startsAt,
  d.endsAt,
  d.sourceUrl,
  d.sourceQuote,
];

const COLUMNS: Record<number, string> = {
  2: "grid-cols-2",
  3: "grid-cols-3",
};
const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
/** Column of the row names, and the gap before every other column. */
const LABEL = "md:w-[176px]";
const CELL = "md:pl-7";

/** The destinations that can still join, the saved ones first. */
export function comparisonCandidates(
  rows: readonly ExplorerRow[],
  compared: readonly string[],
): ExplorerRow[] {
  const free = rows.filter((r) => !compared.includes(r.id));
  return [
    ...free.filter((r) => r.inStudy),
    ...free.filter((r) => !r.inStudy),
  ].slice(0, 8);
}

async function AddDestination({
  candidates,
  view,
  path,
  className,
  children,
}: {
  candidates: readonly ExplorerRow[];
  view: ExplorerView;
  path: string;
  className: string;
  children: ReactNode;
}) {
  const t = await getTranslations("StudentExplorer");
  const q = view.query;
  if (candidates.length === 0 || q.compare.length >= MAX_COMPARED) return null;
  const pageHref = (id: string) =>
    explorerHref(path, q, { compare: [...q.compare, id], faceToFace: true });
  return (
    <MenuPopover
      label={t("addPanel")}
      closeOn={q.compare.join()}
      buttonClassName={className}
      button={children}
    >
      <p className="px-2.5 pt-2 pb-1.5 font-semibold text-foreground">
        {t("addPanel")}
      </p>
      <ul>
        {candidates.map((row) => (
          <li key={row.id}>
            <ViewLink
              href={pageHref(row.id)}
              scroll={false}
              className={`flex min-h-11 flex-col justify-center rounded-md px-2.5 py-1.5 leading-snug hover:bg-stone ${FOCUS}`}
            >
              <span className="font-medium text-foreground">{row.name}</span>
              <span className="text-xs text-muted-foreground">
                {[
                  row.analysis.kind === "resultado"
                    ? t("figureShort", {
                        recommended: formatCredits(row.analysis.recommended),
                        total: formatCredits(row.analysis.total),
                        system: row.analysis.system,
                      })
                    : t("analysis", { kind: row.analysis.kind }),
                  row.inStudy ? t("savedMark") : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </ViewLink>
          </li>
        ))}
      </ul>
    </MenuPopover>
  );
}

/** What was found for a course, drawn and worded; it opens its quotes. */
async function CourseCell({
  cell,
  course,
  destination,
}: {
  cell: FitCell;
  course: FitCourse;
  destination: string;
}) {
  const t = await getTranslations("StudentExplorer");
  const found = cell.titles.join(" + ");
  const measured =
    cell.status === "recomendada" || cell.status === "condicional";
  const body = (
    <>
      <span className="sr-only">
        {t("fitContext", {
          course: course.title || course.code,
          destination,
        })}{" "}
      </span>
      {found ? (
        <span className="text-[15px] leading-[1.35] font-semibold text-pretty text-foreground">
          {found}{" "}
        </span>
      ) : null}
      {cell.sharedWith.length > 0 ? (
        <span className="text-[13px] text-muted-foreground">
          {t("fitShared", { courses: names.format(cell.sharedWith) })}
        </span>
      ) : null}
      {measured ? (
        <CreditTicks credits={course.credits} status={cell.status} />
      ) : null}
      <span
        className={`text-[13px] ${cell.status === "condicional" ? "text-status-conditional" : "text-muted-foreground"}`}
      >
        {[
          t("fitStatus", { value: cell.status }),
          cell.doubts > 0 ? t("fitDoubts", { count: cell.doubts }) : null,
          cell.previous ? t("fitPrevious") : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </span>
      {cell.needsReview ? (
        // The figure above already says it for the whole destination.
        <span className="sr-only">{t("fitReview")}</span>
      ) : null}
    </>
  );
  const className = "flex flex-col items-start justify-center gap-[7px]";
  return cell.href ? (
    <Link
      href={cell.href}
      className={`${className} min-h-11 rounded-[8px] py-1.5 hover:bg-stone md:-mx-2.5 md:-my-1.5 md:px-2.5 ${FOCUS}`}
    >
      {body}
    </Link>
  ) : (
    <span className={className}>{body}</span>
  );
}

const MAX_QUESTIONS = 4;

/** What is still to be checked before deciding, in the words of the analysis. */
async function PendingCell({
  row,
  pending,
}: {
  row: ExplorerRow;
  pending: Pending | null;
}) {
  const t = await getTranslations("StudentExplorer");
  if (!pending)
    return (
      <div className="flex flex-col items-start gap-2.5">
        <p className="text-muted-foreground">{t("pendingUnknown")}</p>
        {row.analysis.kind === "sin_analisis" && row.status !== "sin_oferta" ? (
          <ReanalyzeButton
            destinationId={row.id}
            currentId={null}
            destination={row.name}
            main={false}
          />
        ) : null}
      </div>
    );
  if (pending.total === 0) return t("pendingNone");
  const items = [
    ...pending.questions.map((q) => ({
      key: q.message,
      text: q.message,
      note: q.courses.filter(Boolean).join(", "),
    })),
    ...(
      [
        ["pendingConditional", pending.conditional],
        ["pendingUncovered", pending.uncovered],
        ["pendingUnread", pending.unread],
      ] as const
    ).flatMap(([key, courses]) =>
      courses.length
        ? [{ key, text: t(key, { courses: names.format(courses) }), note: "" }]
        : [],
    ),
  ];
  const rest = items.length - MAX_QUESTIONS;
  return (
    <ul className="flex flex-col gap-2.5">
      {items.slice(0, MAX_QUESTIONS).map((item) => (
        <li key={item.key} className="flex items-start gap-2">
          <Icon
            name="alert"
            size={15}
            className="mt-[3px] shrink-0 text-status-conditional"
          />
          <span className="min-w-0 text-pretty">
            {item.text}
            {item.note ? (
              <span className="block text-[13px] text-muted-foreground">
                {item.note}
              </span>
            ) : null}
          </span>
        </li>
      ))}
      {rest > 0 && row.analysis.kind !== "sin_analisis" ? (
        <li>
          <Link href={row.analysis.href} className={`${targetLink} text-sm`}>
            {t("pendingMore", { count: rest })}
          </Link>
        </li>
      ) : null}
    </ul>
  );
}

async function Title({ rows }: { rows: readonly ExplorerRow[] }) {
  const t = await getTranslations("StudentExplorer");
  const verdict = comparisonVerdict(rows);
  switch (verdict.kind) {
    case "ventaja":
      return t("verdictLead", {
        name: verdict.name,
        other: verdict.other,
        credits: formatCredits(verdict.credits),
        system: verdict.system,
      });
    case "incompleto":
      return t("verdictMissing", { names: names.format(verdict.names) });
    case "empate":
      return t("verdictTie", { count: rows.length });
    case "ninguno":
      return t("verdictNone");
    case "distinta_base":
      return t("verdictOtherBase");
  }
}

/** Less than two destinations: what is missing and where to find it. */
async function NotEnough({
  view,
  path,
  candidates,
}: {
  view: ExplorerView;
  path: string;
  candidates: readonly ExplorerRow[];
}) {
  const t = await getTranslations("StudentExplorer");
  const [only] = view.compared;
  return (
    <>
      <ViewTitle
        view="empty"
        className="text-[26px] leading-[1.2] font-semibold"
      >
        {t("compareTitle")}
      </ViewTitle>
      <div className="flex max-w-[58ch] flex-col items-start gap-2 py-6">
        <h2 className="text-[19px] font-semibold text-foreground">
          {only
            ? t("compareOneTitle", { destination: only.name })
            : t("compareEmptyTitle")}
        </h2>
        <p className="text-pretty text-muted-foreground">
          {t("compareEmptyBody")}
        </p>
        <div className="mt-3 flex flex-wrap gap-2.5">
          <AddDestination
            candidates={candidates}
            view={view}
            path={path}
            className={`${buttonClass} ${primaryButton} gap-2`}
          >
            <Icon name="plus" size={16} />
            {t("addOther")}
          </AddDestination>
          {view.studyCount ? (
            <Link href={SAVED_PATH} className={`${buttonClass} ${quietButton}`}>
              {t("seeSaved")}
            </Link>
          ) : null}
          <ViewLink
            href={explorerHref(path, view.query, { faceToFace: false })}
            className={`${buttonClass} ${quietButton}`}
          >
            {t("comparisonBack")}
          </ViewLink>
        </div>
      </div>
    </>
  );
}

export async function ExplorerComparison({
  view,
  path,
  fit,
  unread,
  candidates = [],
  footer,
}: {
  view: ExplorerView;
  path: string;
  fit: CourseFit;
  unread: { offer: boolean; own: boolean };
  candidates?: readonly ExplorerRow[];
  footer?: ReactNode;
}) {
  const t = await getTranslations("StudentExplorer");
  const tc = await getTranslations("StudentComparison");
  const rows = currentRows(view.compared, fit.outdated);
  const q = view.query;
  if (!q.faceToFace)
    return (
      <div className={PAGE}>
        <UnreadNotice {...unread} />
        <NotEnough view={view} path={path} candidates={candidates} />
        {footer}
      </div>
    );

  const columns = COLUMNS[rows.length] ?? "grid-cols-2";
  const unknown = t("unknown");
  const canAdd = rows.length < MAX_COMPARED && candidates.length > 0;

  const text = (
    key: string,
    label: string,
    value: (row: ExplorerRow) => string | null,
  ): Fact => {
    const values = rows.map((row) => value(row) ?? unknown);
    return { key, label, values, cells: values };
  };
  const fitness = (key: "period" | "languageFit", label: string) =>
    text(key, label, (row) =>
      row[key] ? tc("compatibilityStatus", { value: row[key] }) : null,
    );

  const credits: Fact = {
    key: "credits",
    label: t("fitLabel"),
    big: true,
    values: rows.map((row) => {
      const a = row.analysis;
      if (a.kind === "sin_analisis") return JSON.stringify([a.kind, a.reason]);
      return a.kind === "resultado"
        ? JSON.stringify([a.recommended, a.open, a.total, a.system])
        : a.kind;
    }),
    cells: rows.map((row) => <Figure key={row.id} row={row} size="large" />),
  };

  const courses: Fact[] = fit.courses.map((course, i) => {
    const cells = rows.map(
      (row) =>
        fit.byDestination.get(row.id)?.[i] ?? unknownCell(course.courseId),
    );
    return {
      key: course.courseId,
      label: course.title || course.code || t("ruleCourseUnnamed"),
      values: cells.map((c) =>
        JSON.stringify([
          c.status,
          c.titles,
          c.sharedWith,
          c.questions,
          c.needsReview,
          c.previous,
        ]),
      ),
      cells: cells.map((c, column) => (
        <CourseCell
          key={rows[column]?.id}
          cell={c}
          course={course}
          destination={rows[column]?.name ?? ""}
        />
      )),
    };
  });

  // The evidence key includes the call ID. Matching titles alone are insufficient.
  const firstDates = rows[0]?.deadlines ?? [];
  const shared =
    firstDates.length > 0 &&
    firstDates.every(
      (d) => !d.conflict && (d.startsAt || d.endsAt) && d.sourceQuote.trim(),
    ) &&
    new Set(
      rows.map((row) =>
        JSON.stringify(row.deadlines.map((d) => [d.key, ...shownDeadline(d)])),
      ),
    ).size === 1;
  const offer: Fact[] = [
    {
      key: "status",
      label: t("columnStatus"),
      values: rows.map((row) => row.status),
      cells: rows.map((row) => <Status key={row.id} status={row.status} />),
    },
    text("code", t("codeLabel"), (row) => row.code || null),
    text(
      "year",
      t("yearLabel"),
      (row) =>
        [
          ...new Set(row.offers.map((o) => o.academicYear.replace("-", "/"))),
        ].join(", ") || null,
    ),
    text("places", t("placesLabel"), (row) =>
      row.status === "sin_oferta"
        ? t("noOfferShort")
        : t("places", { count: row.places }),
    ),
    text("months", t("monthsLabel"), (row) =>
      row.months ? t("months", { months: row.months }) : null,
    ),
    text(
      "language",
      t("languageAsked"),
      (row) =>
        [row.languages.join(" / "), row.languageRequirement]
          .filter(Boolean)
          .join(" · ") || null,
    ),
    fitness("period", t("periodLabel")),
    fitness("languageFit", t("languageFitLabel")),
    text("guides", t("guidesLabel"), (row) =>
      row.coverage
        ? t("guidesShort", {
            withContents: row.coverage.withContents,
            total: row.coverage.total,
          })
        : null,
    ),
    {
      key: "deadlines",
      shared,
      label: t("deadlinesTitle"),
      values: rows.map((row) =>
        JSON.stringify(row.deadlines.map(shownDeadline)),
      ),
      cells: (shared ? rows.slice(0, 1) : rows).map((row) =>
        row.deadlines.length ? (
          <DeadlineList key={row.id} deadlines={row.deadlines} />
        ) : (
          t("noDeadlines")
        ),
      ),
    },
  ];
  const pending = rows.map((row) => pendingOf(fit, row.id));
  const before: Fact[] = [
    {
      key: "pending",
      label: t("pendingLabel"),
      values: pending.map((p) => JSON.stringify(p)),
      cells: rows.map((row, i) => (
        <PendingCell key={row.id} row={row} pending={pending[i] ?? null} />
      )),
    },
    ...(rows.some((row) => row.notes)
      ? [text("notes", t("notesTitle"), (row) => row.notes ?? t("noNotes"))]
      : []),
  ];

  const visible = (group: Fact[]) =>
    q.onlyChanges
      ? group.filter((fact) => new Set(fact.values).size > 1)
      : group;
  const groups = [
    { key: "fit", title: null, facts: visible([credits]) },
    { key: "courses", title: t("coursesTitle"), facts: visible(courses) },
    { key: "offer", title: t("offerTitle"), facts: visible(offer) },
    { key: "before", title: t("pendingTitle"), facts: visible(before) },
  ].filter((group) => group.facts.length > 0);
  const line = `grid ${columns} gap-x-3.5 md:table-row`;
  const extra = canAdd ? <td className="hidden md:table-cell" /> : null;

  return (
    <div className={PAGE}>
      <header className="flex flex-col gap-x-6 gap-y-3.5 lg:flex-row lg:items-end lg:justify-between">
        <ViewTitle
          view={q.compare.join()}
          className="max-w-[24ch] text-[25px] leading-[1.14] font-semibold tracking-[-0.035em] text-balance md:text-[34px]"
        >
          <Title rows={rows} />
        </ViewTitle>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <Link
            href={explorerHref(path, q, { onlyChanges: !q.onlyChanges })}
            replace
            scroll={false}
            className={`flex min-h-11 items-center gap-2.5 rounded-md text-[15px] text-foreground md:pointer-fine:min-h-9 ${FOCUS}`}
          >
            <span
              aria-hidden="true"
              className={`flex h-5 w-8 shrink-0 rounded-full p-0.5 transition-colors motion-reduce:transition-none ${q.onlyChanges ? "justify-end bg-accent-text" : "bg-muted-foreground"}`}
            >
              <span className="size-4 rounded-full bg-surface" />
            </span>
            {q.onlyChanges ? (
              <span className="sr-only">{t("filterOn")} </span>
            ) : null}
            {t("onlyChanges")}
          </Link>
          <Link
            href={`${MAP_PATH}?${new URLSearchParams({ elegidos: q.compare.join(",") })}`}
            className={`${buttonClass} ${quietButton} gap-2`}
          >
            <Icon name="pin" size={16} />
            {t("seeOnMap")}
          </Link>
          {canAdd ? (
            <div className="md:hidden">
              <AddDestination
                candidates={candidates}
                view={view}
                path={path}
                className={`${buttonClass} ${quietButton} gap-2`}
              >
                <Icon name="plus" size={16} />
                {t("addOther")}
              </AddDestination>
            </div>
          ) : null}
        </div>
      </header>

      <UnreadNotice {...unread} />

      {rows.length === 3 ? (
        <p className="text-sm text-muted-foreground min-[560px]:hidden">
          {t("swipe")}
        </p>
      ) : null}
      <div className="relative min-w-0 snap-x snap-proximity scroll-px-1 overflow-x-auto max-md:-m-1 max-md:p-1 md:overflow-visible">
        <table
          aria-label={t("comparisonTitle")}
          className={`block w-full md:table md:table-fixed ${rows.length === 3 ? "max-md:min-w-[524px]" : ""}`}
        >
          <thead className="block md:table-header-group">
            <tr className={line}>
              <td className={`hidden md:table-cell ${LABEL}`} />
              {rows.map((row) => (
                <td key={row.id} className={`min-w-0 snap-start ${CELL}`}>
                  <span className="relative block h-26 overflow-hidden rounded-[10px] md:h-[250px]">
                    {/* The name below is the link that is read. */}
                    <Link href={row.href} tabIndex={-1} aria-hidden="true">
                      <DestinationArt name={row.name} />
                    </Link>
                    <ViewLink
                      href={explorerHref(path, q, {
                        compare: q.compare.filter((id) => id !== row.id),
                      })}
                      aria-label={t("compareRemove", { destination: row.name })}
                      title={t("compareRemoveShort")}
                      className={`group/x absolute top-0 right-0 flex size-11 items-center justify-center rounded-[8px] text-foreground md:top-1 md:right-1 ${FOCUS}`}
                    >
                      <span className="flex size-7 items-center justify-center rounded-[7px] bg-surface/95 group-hover/x:bg-surface md:size-8">
                        <Icon name="close" size={16} strokeWidth={1.8} />
                      </span>
                    </ViewLink>
                  </span>
                </td>
              ))}
              {canAdd ? (
                <td
                  className={`hidden w-[156px] align-top md:table-cell ${CELL}`}
                >
                  <AddDestination
                    candidates={candidates}
                    view={view}
                    path={path}
                    className={`flex h-[250px] w-full flex-col items-center justify-center gap-1.5 rounded-[10px] border-[1.5px] border-dashed border-border-strong text-[15px] text-muted-foreground transition-colors hover:border-accent-text hover:text-accent-text ${FOCUS}`}
                  >
                    <Icon name="plus" size={18} />
                    {t("addOther")}
                  </AddDestination>
                </td>
              ) : null}
            </tr>
            <tr className={`${line} border-b`}>
              <td className="hidden bg-surface md:sticky md:top-0 md:z-10 md:table-cell" />
              {rows.map((row) => (
                <th
                  key={row.id}
                  scope="col"
                  className={`min-w-0 bg-surface pt-4 pb-3 text-left align-top font-normal md:sticky md:top-0 md:z-10 ${CELL}`}
                >
                  <Link
                    href={row.href}
                    className={`inline-flex min-h-11 items-center rounded-sm text-[19px] leading-[1.15] font-semibold tracking-[-0.03em] hyphens-auto [overflow-wrap:anywhere] text-foreground decoration-border-strong underline-offset-4 hover:underline md:min-h-0 md:text-[24px] ${FOCUS}`}
                  >
                    {row.name}
                  </Link>
                  <span className="block text-[13px] text-muted-foreground">
                    {row.country}
                  </span>
                </th>
              ))}
              {canAdd ? (
                <td className="hidden bg-surface md:sticky md:top-0 md:z-10 md:table-cell" />
              ) : null}
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.key} className="block md:table-row-group">
              {group.title ? (
                <tr className="block md:table-row">
                  <th
                    scope="rowgroup"
                    colSpan={rows.length + 1 + Number(canAdd)}
                    className="block pt-[34px] pb-1.5 text-left text-[21px] leading-tight font-semibold tracking-[-0.02em] text-foreground max-md:sticky max-md:left-0 max-md:w-fit md:table-cell"
                  >
                    {group.title}
                  </th>
                </tr>
              ) : null}
              {group.facts.map((fact) => (
                <tr
                  key={fact.key}
                  className={`${line} border-b ${fact.big ? "py-5" : "py-4"} md:py-0`}
                >
                  <th
                    scope="row"
                    className={`col-span-full pb-2 text-left align-top text-sm font-normal text-pretty text-muted-foreground max-md:sticky max-md:left-0 max-md:w-fit max-md:max-w-[calc(100vw-3rem)] ${fact.big ? "md:pt-[58px]" : "md:py-[17px]"}`}
                  >
                    {fact.label}
                  </th>
                  {fact.cells.map((content, i) => (
                    <td
                      key={rows[i]?.id}
                      colSpan={fact.shared ? rows.length : 1}
                      className={`min-w-0 align-top text-[15px] [overflow-wrap:anywhere] text-foreground ${CELL} ${fact.big ? "md:pt-10 md:pb-[26px]" : "md:py-4"} ${fact.shared ? "col-span-full" : ""}`}
                    >
                      {fact.shared ? (
                        <div className="rounded-[8px] bg-accent-soft p-3.5 max-md:sticky max-md:left-0 max-md:max-w-[calc(100vw-2rem)]">
                          <p className="mb-2 font-semibold">
                            {t("sharedDeadlines", { count: rows.length })}
                          </p>
                          {content}
                        </div>
                      ) : (
                        content
                      )}
                    </td>
                  ))}
                  {extra}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {groups.length === 0 ? (
        <p className="text-sm text-ink-2">{t("nothingChanges")}</p>
      ) : null}
      <div className="flex flex-col gap-1 text-sm text-muted-foreground">
        <p className="max-w-[62ch] text-pretty">{t("comparisonNote")}</p>
        <ViewLink
          href={explorerHref(path, q, { faceToFace: false })}
          className={`${targetLink} self-start`}
        >
          {t("comparisonBack")}
        </ViewLink>
      </div>
      {footer}
    </div>
  );
}
