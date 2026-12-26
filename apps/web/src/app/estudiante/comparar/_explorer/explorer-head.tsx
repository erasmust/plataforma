import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { formatCredits } from "../../_home/hero";
import { Icon } from "../../_home/icons";
import { MenuPopover } from "../../shell/menu-popover";
import {
  STUDENT_CONTEXT_PATH,
  STUDENT_COURSES_PATH,
} from "../../shell/navigation";
import {
  EXPLORER_FILTERS,
  type ExplorerContextSummary,
  type ExplorerSort,
  type ExplorerView,
  explorerAnswer,
  explorerHref,
  MIN_COMPARED,
  mustHref,
  sortHref,
} from "./explorer";
import { ToggleLink, ViewLink, ViewTitle } from "./explorer-keys";
import {
  buttonClass,
  Check,
  primaryButton,
  quietButton,
  targetLink,
} from "./explorer-parts";
import { ExplorerSearchForm } from "./explorer-search";
import type { CourseFit } from "./fit";

/**
 * What the student is looking for, as a sentence whose parts can be changed,
 * and what the table answers to it (M6-25). The period and the languages are
 * those of the profile, because the analyses were made with them.
 */

const either = new Intl.ListFormat("es", { type: "disjunction" });

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

const EVALUATED = new Set<string>(["recomendada", "condicional", "sin_cubrir"]);

const option = `flex min-h-11 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground hover:bg-stone aria-[current=true]:bg-stone data-on:bg-stone md:min-h-[38px] ${FOCUS}`;

function Part({
  label,
  set = true,
  value,
  children,
}: {
  /** Name of the panel. */
  label: string;
  /** False while the part does not narrow anything. */
  set?: boolean;
  value: string;
  children: ReactNode;
}) {
  return (
    <MenuPopover
      label={label}
      // On a phone the target is taller than the line, which keeps its height.
      buttonClassName={`group/part -my-1.5 inline cursor-pointer py-1.5 text-left font-semibold ${set ? "text-accent-text" : "text-muted-foreground"} ${FOCUS}`}
      button={
        <span
          className={`inline-block border-b-[1.5px] transition-colors group-hover/part:bg-tint ${set ? "border-accent-text" : "border-border-strong"}`}
        >
          {value}
          <span className="whitespace-nowrap">
            {"\u2060"}
            <Icon
              name="chevron"
              size={16}
              strokeWidth={2}
              className="ml-0.5 inline align-[-2px]"
            />
          </span>
        </span>
      }
    >
      {children}
    </MenuPopover>
  );
}

function PanelHead({ title, body }: { title: string; body: string }) {
  return (
    <div className="px-2.5 pt-2 pb-2">
      <p className="text-base font-semibold text-foreground">{title}</p>
      <p className="text-sm text-pretty text-muted-foreground">{body}</p>
    </div>
  );
}

async function Sentence({
  view,
  path,
  summary,
  fit,
}: {
  view: ExplorerView;
  path: string;
  summary: ExplorerContextSummary;
  fit: CourseFit;
}) {
  const t = await getTranslations("StudentExplorer");
  const q = view.query;
  const english = q.filters.includes("ingles");
  const titleOf = (c: CourseFit["courses"][number]) =>
    c.title || c.code || t("ruleCourseUnnamed");
  const must = fit.courses.filter((c) => q.must.includes(c.courseId));
  const profile = (
    <Link href={STUDENT_CONTEXT_PATH} className={`${targetLink} mx-2.5`}>
      {t("changeInProfile")}
    </Link>
  );
  return (
    <ViewTitle key="table" view="table" sentence>
      {t.rich("sentence", {
        period: () => (
          <Part
            label={t("periodPanel")}
            value={t("sentencePeriod", {
              length: ["S1", "S2"].includes(summary.period)
                ? "semestre"
                : summary.period,
              name: t("period", { value: summary.period }).toLocaleLowerCase(
                "es",
              ),
            })}
          >
            <PanelHead
              title={t("period", { value: summary.period })}
              body={t("periodPanelBody")}
            />
            {profile}
          </Part>
        ),
        languages: () => (
          <Part
            label={t("languagePanel")}
            set={english || summary.languages.length > 0}
            value={
              english
                ? t("sentenceEnglish")
                : summary.languages.length
                  ? t("sentenceLanguages", {
                      languages: either.format(
                        summary.languages.map((l) => l.toLocaleLowerCase("es")),
                      ),
                    })
                  : t("sentenceAnyLanguage")
            }
          >
            <PanelHead
              title={t("languagePanel")}
              body={t("languagePanelBody")}
            />
            <ul>
              {[false, true].map((only) => (
                <li key={String(only)}>
                  <Link
                    href={explorerHref(path, q, {
                      filters: only
                        ? [...new Set([...q.filters, "ingles" as const])]
                        : q.filters.filter((f) => f !== "ingles"),
                      selected: null,
                    })}
                    scroll={false}
                    aria-current={english === only ? "true" : undefined}
                    className={option}
                  >
                    {t(only ? "languageOnlyEnglish" : "languageProfile")}
                  </Link>
                </li>
              ))}
            </ul>
            {profile}
          </Part>
        ),
        must: () => (
          <Part
            label={t("mustPanel")}
            set={must.length > 0}
            value={
              must.length === 0
                ? t("sentenceNoMust")
                : must.length > 2
                  ? t("sentenceMustMany", { count: must.length })
                  : t("sentenceMust", {
                      courses: must.map(titleOf).join(` ${t("nor")} `),
                    })
            }
          >
            <PanelHead title={t("mustPanel")} body={t("mustPanelBody")} />
            <ul>
              {fit.courses.map((c, i) => {
                const on = q.must.includes(c.courseId);
                return (
                  <li key={c.courseId}>
                    <ToggleLink
                      href={mustHref(path, q, c.courseId)}
                      param="imprescindibles"
                      value={c.courseId}
                      closes
                      data-on={on ? "" : undefined}
                      className={option}
                    >
                      <Check on={on} />
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {titleOf(c)}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t("mustCount", {
                          count: [...fit.byDestination.values()].filter(
                            (cells) =>
                              cells[i]?.status === "recomendada" ||
                              cells[i]?.status === "condicional",
                          ).length,
                          // What was not evaluated is neither a yes nor a no.
                          total: [...fit.byDestination.values()].filter(
                            (cells) => EVALUATED.has(cells[i]?.status ?? ""),
                          ).length,
                        })}
                      </span>
                      <span className="sr-only">
                        {t("optionState", { on: String(on) })}
                      </span>
                    </ToggleLink>
                  </li>
                );
              })}
            </ul>
            <Link
              href={STUDENT_COURSES_PATH}
              className={`${targetLink} mx-2.5`}
            >
              {t("changeCourses")}
            </Link>
          </Part>
        ),
      })}
    </ViewTitle>
  );
}

/** Search and the filters the sentence does not say. */
async function FilterPanel({
  view,
  path,
  fit,
}: {
  view: ExplorerView;
  path: string;
  fit: CourseFit;
}) {
  const t = await getTranslations("StudentExplorer");
  const q = view.query;
  const sorts: [ExplorerSort, string][] = [
    ["recomendados", t("recommendedLabel")],
    ["plazas", t("placesLabel")],
    ["nombre", t("columnDestination")],
    ...fit.courses.map((c): [ExplorerSort, string] => [
      `asignatura:${c.courseId}`,
      c.title || c.code || t("ruleCourseUnnamed"),
    ]),
  ];
  return (
    <MenuPopover
      label={t("filterPanel")}
      closeOn={q.q}
      className="w-[min(380px,calc(100vw-16px))] p-3"
      buttonClassName={`${buttonClass} ${quietButton} gap-2`}
      button={
        <>
          <Icon name="search" size={16} strokeWidth={1.9} />
          {t("filterPanel")}
        </>
      }
    >
      <ExplorerSearchForm
        path={path}
        q={q.q}
        hidden={{
          filtro: q.filters.join(","),
          orden: q.sort === "recomendados" ? "" : q.sort,
          sentido: q.reversed ? "inverso" : "",
          imprescindibles: q.must.join(","),
          elegidos: q.compare.join(","),
        }}
        clearHref={explorerHref(path, q, { q: "", selected: null })}
        label={t("searchLabel")}
        placeholder={t("searchPlaceholder")}
        submitLabel={t("searchSubmit")}
        clearLabel={t("searchClear")}
        shortcutHint={t("searchShortcut")}
      />
      <nav aria-label={t("filtersLabel")} className="mt-2">
        <ul>
          {EXPLORER_FILTERS.filter((f) => f !== "ingles").map((f) => {
            const on = q.filters.includes(f);
            return (
              <li key={f}>
                <Link
                  href={explorerHref(path, q, {
                    filters: on
                      ? q.filters.filter((x) => x !== f)
                      : [...q.filters, f],
                    selected: null,
                  })}
                  scroll={false}
                  data-on={on ? "" : undefined}
                  className={option}
                >
                  <Check on={on} />
                  {t("filter", { value: f })}
                  {f === "estudio" && view.studyCount > 0 ? (
                    <span className="text-xs text-muted-foreground">
                      {view.studyCount}
                    </span>
                  ) : null}
                  <span className="sr-only">
                    {t("optionState", { on: String(on) })}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {/* Wider, the headings of the table order it. */}
      <nav aria-labelledby="ordenar" className="mt-2 border-t pt-2 md:hidden">
        <p id="ordenar" className="px-2.5 text-xs text-muted-foreground">
          {t("sortBy")}
        </p>
        <ul>
          {sorts.map(([sort, label]) => {
            const on = q.sort === sort;
            return (
              <li key={sort}>
                <Link
                  href={sortHref(path, q, sort)}
                  scroll={false}
                  replace
                  aria-current={on ? "true" : undefined}
                  className={option}
                >
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {label}
                  </span>
                  {on ? (
                    <>
                      <span className="sr-only">
                        {t("sortDirection", {
                          up: String((sort === "nombre") !== q.reversed),
                        })}
                      </span>
                      <Icon
                        name="chevron"
                        size={14}
                        strokeWidth={2}
                        className={
                          (sort === "nombre") !== q.reversed ? "rotate-180" : ""
                        }
                      />
                    </>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </MenuPopover>
  );
}

/** What narrows the table without being in the sentence, each removable. */
async function ActiveFilters({
  view,
  path,
}: {
  view: ExplorerView;
  path: string;
}) {
  const t = await getTranslations("StudentExplorer");
  const q = view.query;
  const active = [
    ...(q.q
      ? [
          {
            key: "q",
            label: `«${q.q}»`,
            href: explorerHref(path, q, { q: "", selected: null }),
          },
        ]
      : []),
    ...q.filters
      .filter((f) => f !== "ingles")
      .map((f) => ({
        key: f,
        label: t("filter", { value: f }),
        href: explorerHref(path, q, {
          filters: q.filters.filter((x) => x !== f),
          selected: null,
        }),
      })),
  ];
  if (active.length === 0) return null;
  return (
    <ul aria-label={t("activeFilters")} className="flex flex-wrap gap-1.5">
      {active.map((f) => (
        <li key={f.key}>
          <ViewLink
            focus="resultados"
            href={f.href}
            scroll={false}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-md bg-accent-soft px-2.5 text-sm font-medium [overflow-wrap:anywhere] text-foreground hover:bg-tint md:min-h-[30px] ${FOCUS}`}
          >
            <span className="sr-only">{t("removeFilter")} </span>
            {f.label}
            <Icon name="close" size={14} strokeWidth={2} />
          </ViewLink>
        </li>
      ))}
    </ul>
  );
}

async function Answer({ view }: { view: ExplorerView }) {
  if (view.rows.length === 0) return null;
  const t = await getTranslations("StudentExplorer");
  const { withCredits, results, best } = explorerAnswer(view.rows);
  // There are complete analyses, but the search leaves them out.
  const elsewhere = view.analysisCoverage.completed > 0;
  return (
    <p className="min-w-0 flex-[1_1_22rem] text-[15px] text-pretty text-muted-foreground">
      <strong className="font-semibold text-foreground">
        {results === 0
          ? t(elsewhere ? "answerNoneHere" : "answerNone")
          : withCredits === 0
            ? t("answerNoCredits")
            : t("answer", { count: withCredits })}
      </strong>{" "}
      {results === 0
        ? elsewhere
          ? null
          : t("answerNoneBody")
        : best
          ? t("answerBest", {
              count: withCredits,
              name: best.name,
              recommended: formatCredits(best.recommended),
              total: formatCredits(best.total),
              system: best.system,
            })
          : withCredits > 0
            ? t("answerTie")
            : null}
    </p>
  );
}

/** What is ticked and the way to put it side by side. */
async function CompareAction({
  view,
  path,
}: {
  view: ExplorerView;
  path: string;
}) {
  const t = await getTranslations("StudentExplorer");
  const q = view.query;
  const count = q.compare.length;
  const [first, second] = view.compared;
  return (
    <>
      <p
        role="status"
        className={count === 1 ? "text-sm text-muted-foreground" : "sr-only"}
      >
        {count >= MIN_COMPARED
          ? t("compareReady", { count })
          : t("compareHint", { count })}
      </p>
      {count > 0 ? (
        <ViewLink
          focus="resultados"
          href={explorerHref(path, q, { compare: [] })}
          replace
          scroll={false}
          className={`${targetLink} text-sm`}
        >
          {t("compareClear")}
        </ViewLink>
      ) : null}
      {count >= MIN_COMPARED ? (
        <ViewLink
          href={explorerHref(path, q, { faceToFace: true })}
          className={`${buttonClass} ${primaryButton} text-center max-sm:w-full`}
        >
          {count === 2 && first && second
            ? t("comparePair", { first: first.name, second: second.name })
            : t("compareOpen", { count })}
        </ViewLink>
      ) : null}
    </>
  );
}

export async function ExplorerHead({
  view,
  path,
  summary,
  fit,
}: {
  view: ExplorerView;
  path: string;
  summary: ExplorerContextSummary;
  fit: CourseFit;
}) {
  return (
    <header className="flex flex-col gap-2.5">
      <Sentence view={view} path={path} summary={summary} fit={fit} />
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5">
        <Answer view={view} />
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2 max-sm:w-full max-sm:justify-start">
          {view.totalCount > 0 ? (
            <FilterPanel view={view} path={path} fit={fit} />
          ) : null}
          {view.rows.length || view.query.compare.length ? (
            <CompareAction view={view} path={path} />
          ) : null}
        </div>
      </div>
      <ActiveFilters view={view} path={path} />
    </header>
  );
}

/** The student's real context: degree, period and selection (#223, D20). */
export async function ContextSummary({
  summary,
}: {
  summary: ExplorerContextSummary;
}) {
  const t = await getTranslations("StudentExplorer");
  const parts = [
    summary.degree ? <span key="degree">{summary.degree}</span> : null,
    <span key="period">{t("period", { value: summary.period })}</span>,
    <span key="courses">
      {summary.courseCount === 0
        ? t("selectionEmpty")
        : summary.credits
          ? t("selectionWithCredits", {
              count: summary.courseCount,
              credits: formatCredits(summary.credits.total),
              system: summary.credits.system,
            })
          : t("selectionCountOnly", { count: summary.courseCount })}
    </span>,
    summary.outsidePlan > 0 ? (
      <span key="outside" className="font-medium text-status-conditional">
        {t("selectionOutsidePlan", { count: summary.outsidePlan })}
      </span>
    ) : null,
    summary.missingGuides > 0 ? (
      <span key="guides" className="font-medium text-status-conditional">
        {t("selectionMissingGuides", { count: summary.missingGuides })}
      </span>
    ) : null,
  ].filter((part) => part !== null);
  return (
    <section
      aria-label={t("contextSummaryLabel")}
      className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
    >
      {parts}
      <Link href={STUDENT_COURSES_PATH} className={`${targetLink} text-xs`}>
        {summary.courseCount === 0
          ? t("chooseSelectionLink")
          : t("editSelectionLink")}
      </Link>
    </section>
  );
}
