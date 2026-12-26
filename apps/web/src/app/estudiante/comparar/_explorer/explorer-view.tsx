import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { publicSourceLink } from "../../../equipo/source-link";
import { formatCredits } from "../../_home/hero";
import { HomeInteractions } from "../../_home/home-interactions";
import { EvidenceRegion } from "../../_home/matrix-keyboard";
import { VERDICT_TEXT, VerdictIcon } from "../../_home/status-icon";
import { DETAIL_HEADING_ID } from "../../analisis/_motor/block-list-keys";
import { ReanalyzeButton } from "../../analisis/_motor/reanalyze-button";
import { DestinationInterestToggle } from "../destination-interest-toggle";
import {
  EXPLORER_FILTERS,
  EXPLORER_SORTS,
  type ExplorerAnalysis,
  type ExplorerAnalysisCoverage,
  type ExplorerContextSummary,
  type ExplorerOffer,
  type ExplorerRow,
  type ExplorerRule,
  type ExplorerView,
  explorerHref,
  formatRuleCourse,
  MIN_COMPARED,
  ruleCourseKey,
} from "./explorer";
import { ExplorerComparison } from "./explorer-comparison";
import { DestinationRows, ViewLink, ViewTitle } from "./explorer-keys";
import {
  buttonClass,
  chip,
  DeadlineList,
  primaryButton,
  quietButton,
  Status,
  targetLink,
  UnreadNotice,
} from "./explorer-parts";
import { ExplorerSearchForm } from "./explorer-search";
import { FitTable, OutsideList, UnanalyzedList } from "./explorer-table";
import type { CourseFit } from "./fit";

/**
 * The Explorer (M6-10, M6-20): search, filters, order and the destinations to
 * compare as links (the URL holds the state, so it works without
 * JavaScript), a table with one row per destination and one column per
 * chosen course, and the selected destination in detail.
 */

const KNOWN_RULE_REASONS = new Set([
  "no_applicable_sourced_rule",
  "condition_unknown",
  "missing_data",
  "exception_met",
  "period_not_defined",
  "missing_conversion",
  "credits_system_mismatch",
]);

const INLINE_RULE_COURSES = 3;

function RuleCourses({
  rule,
  t,
}: {
  rule: ExplorerRule;
  t: Awaited<ReturnType<typeof getTranslations<"StudentExplorer">>>;
}) {
  const { courses } = rule;
  const unnamed = t("ruleCourseUnnamed");

  if (courses.length === 0) {
    return (
      <span className="text-xs text-muted-foreground">
        {t("ruleScopeDestination")}
      </span>
    );
  }
  if (courses.length <= INLINE_RULE_COURSES) {
    return (
      <p className="text-xs text-pretty text-ink-2">
        {t("ruleCoursesInline", {
          count: courses.length,
          courses: courses
            .map((course) => formatRuleCourse(course, unnamed))
            .join(", "),
        })}
      </p>
    );
  }
  return (
    <details className="group text-xs text-ink-2">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-sm font-medium text-accent-text hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:min-h-6 [&::-webkit-details-marker]:hidden">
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
        {t("ruleCoursesToggle", { count: courses.length })}
        <span className="sr-only">
          {" "}
          {t("ruleFor", { dimension: rule.dimension, verdict: rule.verdict })}
        </span>
      </summary>
      <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-4 text-ink-2">
        {courses.map((course) => (
          <li key={ruleCourseKey(course)}>
            {formatRuleCourse(course, unnamed)}
          </li>
        ))}
      </ul>
    </details>
  );
}

export async function RulesSection({ rules }: { rules: ExplorerRule[] }) {
  const t = await getTranslations("StudentExplorer");
  const te = await getTranslations("StudentHomeEvidence");

  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="font-display text-md font-semibold text-foreground">
        {t("rulesTitle")}
      </h3>
      <ul className="flex flex-col gap-2.5 text-sm">
        {rules.map((r) => {
          const href = publicSourceLink(r.sourceUrl);
          return (
            <li key={r.key} className="flex flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-medium text-foreground">
                  {t("ruleDimension", { dimension: r.dimension })}
                </span>
                <span
                  className={`inline-flex items-center gap-[5px] font-medium ${VERDICT_TEXT[r.verdict]}`}
                >
                  <VerdictIcon verdict={r.verdict} />
                  {t("ruleVerdict", { verdict: r.verdict })}
                </span>
              </span>
              <RuleCourses rule={r} t={t} />
              {r.reason && KNOWN_RULE_REASONS.has(r.reason) ? (
                <span className="text-xs text-pretty text-ink-2">
                  {t("ruleReason", { value: r.reason })}
                </span>
              ) : null}
              {r.sourceQuote ? (
                <q className="text-pretty text-ink-2 [overflow-wrap:anywhere] [quotes:'«'_'»']">
                  {r.sourceQuote}
                </q>
              ) : null}
              {href ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${targetLink} self-start text-xs`}
                >
                  {t("ruleLink")}
                  <span className="sr-only">
                    {" "}
                    {t("ruleFor", {
                      dimension: r.dimension,
                      verdict: r.verdict,
                    })}{" "}
                    {te("externalHint")}
                  </span>
                </a>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export async function AnalysisCoverageSummary({
  coverage,
}: {
  coverage: ExplorerAnalysisCoverage;
}) {
  if (coverage.offered === 0) return null;
  const t = await getTranslations("StudentExplorer");
  return (
    <p className="text-sm text-pretty text-muted-foreground">
      <span>
        {t("analysisCoverage", {
          completed: coverage.completed,
          partial: coverage.partial,
          offered: coverage.offered,
        })}
      </span>
      {coverage.hasMultipleOffers ? (
        <>
          {" "}
          <span>{t("analysisCoverageScope")}</span>
        </>
      ) : null}
    </p>
  );
}

export async function DetailScopeNotes({
  row,
}: {
  row: Pick<ExplorerRow, "missingOffer" | "offers" | "offerCount">;
}) {
  const showOfferNote = row.missingOffer || row.offers.length > 1;
  const showInstitutionalScope =
    row.offerCount > 1 ||
    row.offers.some((offer) => offer.destinationCentreName);
  if (!showOfferNote && !showInstitutionalScope) return null;
  const t = await getTranslations("StudentExplorer");
  return (
    <div className="flex flex-col gap-1 text-sm text-pretty text-ink-2">
      {showOfferNote ? (
        <p>{row.missingOffer ? t("missingOffer") : t("separateOffers")}</p>
      ) : null}
      {showInstitutionalScope ? <p>{t("institutionalScope")}</p> : null}
    </div>
  );
}

type OfferSourceEntry = {
  kind: "offer" | "agreement" | "call";
  label: string;
  quote: string;
  href: string | null;
  linkLabel: string;
};

function OfferSourceList({
  sources,
  sourceContext,
  externalHint,
  quoteMissing,
  sourceMissing,
}: {
  sources: OfferSourceEntry[];
  sourceContext: string;
  externalHint: string;
  quoteMissing: string;
  sourceMissing: string;
}) {
  return (
    <dl className="mt-1 flex flex-col gap-2 text-xs">
      {sources.map((source) => (
        <div key={source.kind} className="flex flex-col gap-0.5">
          <dt className="font-medium text-foreground">{source.label}</dt>
          <dd className="flex flex-col gap-0.5">
            {source.quote ? (
              <q className="text-pretty text-ink-2 [overflow-wrap:anywhere] [quotes:'«'_'»']">
                {source.quote}
              </q>
            ) : (
              <span className="text-muted-foreground">
                {source.href ? quoteMissing : sourceMissing}
              </span>
            )}
            {source.href ? (
              <a
                href={source.href}
                target="_blank"
                rel="noopener noreferrer"
                className={`${targetLink} self-start text-xs`}
              >
                {source.linkLabel}
                <span className="sr-only">
                  {" "}
                  {sourceContext} {externalHint}
                </span>
              </a>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

type ExplorerTranslator = Awaited<
  ReturnType<typeof getTranslations<"StudentExplorer">>
>;

function offerSourceEntries(
  o: ExplorerOffer,
  t: ExplorerTranslator,
): OfferSourceEntry[] {
  return [
    {
      kind: "offer",
      label: t("offerSourceLabel"),
      quote: o.sourceQuote.trim(),
      href: publicSourceLink(o.sourceUrl.trim()),
      linkLabel: t("offerLink"),
    },
    {
      kind: "agreement",
      label: t("agreementSourceLabel"),
      quote: o.agreementSourceQuote.trim(),
      href: publicSourceLink(o.agreementSourceUrl.trim()),
      linkLabel: t("agreementLink"),
    },
    {
      kind: "call",
      label: t("callSourceLabel"),
      quote: o.callSourceQuote.trim(),
      href: publicSourceLink(o.callSourceUrl.trim()),
      linkLabel: t("callLink"),
    },
  ];
}

function OfferCard({
  offer: o,
  position,
  showOfferConditions,
  t,
  externalHint,
  quoteMissing,
  sourceMissing,
}: {
  offer: ExplorerOffer;
  position: number | null;
  showOfferConditions: boolean;
  t: ExplorerTranslator;
  externalHint: string;
  quoteMissing: string;
  sourceMissing: string;
}) {
  const offerLabel = t("offer", {
    programme: o.programme,
    call: o.call,
    // «2026-27» → « (2026/27)», unless the call already says it.
    year: o.call.includes(o.academicYear.replace("-", "/"))
      ? ""
      : ` (${o.academicYear.replace("-", "/")})`,
    places: o.places,
  });
  const conditions = showOfferConditions
    ? [
        o.months ? t("months", { months: o.months }) : null,
        o.languages.join(" / "),
        o.languageRequirement,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const agreementQuote = o.agreementSourceQuote.trim();
  const centreName = agreementQuote
    ? o.destinationCentreName?.trim() || null
    : null;
  const sourceLabel = centreName
    ? t("offerSourceForCentre", { offer: offerLabel, centre: centreName })
    : t("offerSourceFor", { offer: offerLabel });
  const sourceContext =
    position === null
      ? sourceLabel
      : t("offerSourcePosition", { position, label: sourceLabel });

  return (
    <li className="flex flex-col gap-1 border-t pt-3 first:border-t-0 first:pt-0">
      <p className="font-medium text-foreground">{offerLabel}</p>
      {conditions ? <p className="text-ink-2">{conditions}</p> : null}
      <p className="text-ink-2">
        {centreName
          ? t("offerCentre", { centre: centreName })
          : t("offerCentreMissing")}
      </p>
      <OfferSourceList
        sources={offerSourceEntries(o, t)}
        sourceContext={sourceContext}
        externalHint={externalHint}
        quoteMissing={quoteMissing}
        sourceMissing={sourceMissing}
      />
    </li>
  );
}

export async function OffersSection({
  offers,
  showOfferConditions,
}: {
  offers: ExplorerOffer[];
  showOfferConditions: boolean;
}) {
  if (offers.length === 0) return null;
  const t = await getTranslations("StudentExplorer");
  const te = await getTranslations("StudentHomeEvidence");
  const externalHint = te("externalHint");
  const quoteMissing = t("offerSourceQuoteMissing");
  const sourceMissing = t("offerSourceMissing");

  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="font-display text-md font-semibold text-foreground">
        {t("offersTitle")}
      </h3>
      <ul className="flex flex-col gap-2.5 text-sm">
        {offers.map((offer, index) => (
          <OfferCard
            key={offer.offerId}
            offer={offer}
            position={offers.length > 1 ? index + 1 : null}
            showOfferConditions={showOfferConditions}
            t={t}
            externalHint={externalHint}
            quoteMissing={quoteMissing}
            sourceMissing={sourceMissing}
          />
        ))}
      </ul>
    </div>
  );
}

export async function DetailAnalysisValue({
  analysis,
}: {
  analysis: ExplorerAnalysis;
}) {
  const t = await getTranslations("StudentExplorer");
  return (
    <dd className="flex flex-col gap-0.5">
      <span>
        {analysis.kind === "resultado"
          ? t("figureLong", {
              recommended: formatCredits(analysis.recommended),
              total: formatCredits(analysis.total),
              system: analysis.system,
            })
          : t("analysis", { kind: analysis.kind })}
      </span>
      {analysis.kind === "sin_analisis" ? (
        <span className="text-xs text-pretty text-ink-2">
          {t("unanalyzedReason", { reason: analysis.reason })}
        </span>
      ) : null}
    </dd>
  );
}

async function Detail({
  row,
  primary,
}: {
  row: ExplorerRow;
  /** False while «Comparar» is the main action of the page. */
  primary: boolean;
}) {
  const t = await getTranslations("StudentExplorer");
  const tc = await getTranslations("StudentComparison");
  const a = row.analysis;
  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-[1_1_18rem] flex-col gap-1">
          <h2
            id={DETAIL_HEADING_ID}
            tabIndex={-1}
            className="scroll-mt-20 font-display text-[26px] leading-[1.2] font-semibold [overflow-wrap:anywhere] text-foreground focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:scroll-mt-6"
          >
            {row.name}
          </h2>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {row.country}
            <Status status={row.status} />
          </p>
          {row.notice ? (
            <p className="max-w-[62ch] text-sm text-pretty text-ink-2">
              {row.notice}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-start gap-2">
          {a.kind === "sin_analisis" ? (
            row.status !== "sin_oferta" ? (
              <ReanalyzeButton
                destinationId={row.id}
                currentId={null}
                destination={row.name}
              />
            ) : null
          ) : (
            <Link
              href={a.href}
              className={`${buttonClass} ${primary ? primaryButton : quietButton}`}
            >
              {t("openMotor")}
            </Link>
          )}
          <DestinationInterestToggle
            destinationInstitutionId={row.id}
            offerId={row.offerId}
            interestId={row.interestId}
          />
        </div>
      </header>
      <div className="grid items-start gap-x-12 gap-y-6 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <DetailScopeNotes row={row} />
          <dl className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
            <dt className="text-muted-foreground">{t("placesLabel")}</dt>
            <dd>
              {row.status === "sin_oferta"
                ? t("noOffer")
                : t("places", { count: row.places })}
            </dd>
            {row.months ? (
              <>
                <dt className="text-muted-foreground">{t("monthsLabel")}</dt>
                <dd>{t("months", { months: row.months })}</dd>
              </>
            ) : null}
            {row.languages.length || row.languageRequirement ? (
              <>
                <dt className="text-muted-foreground">{t("languageLabel")}</dt>
                <dd>
                  {[row.languages.join(" / "), row.languageRequirement]
                    .filter(Boolean)
                    .join(" · ")}
                </dd>
              </>
            ) : null}
            {row.period ? (
              <>
                <dt className="text-muted-foreground">{t("periodLabel")}</dt>
                <dd>{tc("compatibilityStatus", { value: row.period })}</dd>
              </>
            ) : null}
            {row.languageFit ? (
              <>
                <dt className="text-muted-foreground">
                  {t("languageFitLabel")}
                </dt>
                <dd>{tc("compatibilityStatus", { value: row.languageFit })}</dd>
              </>
            ) : null}
            {row.coverage ? (
              <>
                <dt className="text-muted-foreground">{t("guidesLabel")}</dt>
                <dd>
                  {t("guides", {
                    withContents: row.coverage.withContents,
                    total: row.coverage.total,
                  })}
                </dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">{t("recommendedLabel")}</dt>
            <DetailAnalysisValue analysis={a} />
            {row.candidates ? (
              <>
                <dt className="text-muted-foreground">
                  {t("candidatesLabel")}
                </dt>
                <dd className="flex flex-col gap-0.5">
                  <span>
                    {t("candidates", { total: row.candidates.total })}
                    {row.candidates.total > 0
                      ? ` (${t("candidatesSplit", {
                          total: row.candidates.total,
                          confirmed: row.candidates.confirmed,
                          unconfirmed: row.candidates.unconfirmed,
                        })})`
                      : null}
                  </span>
                  {row.candidates.excluded > 0 ? (
                    <span className="text-muted-foreground">
                      {t("excluded", { count: row.candidates.excluded })}
                    </span>
                  ) : null}
                </dd>
              </>
            ) : null}
            {row.priority !== null ? (
              <>
                <dt className="text-muted-foreground">{t("priorityLabel")}</dt>
                <dd>{row.priority}</dd>
              </>
            ) : null}
          </dl>

          {row.deadlines.length ? (
            <div className="flex flex-col gap-1.5">
              <h3 className="font-display text-md font-semibold text-foreground">
                {t("deadlinesTitle")}
              </h3>
              <DeadlineList deadlines={row.deadlines} />
            </div>
          ) : null}

          {row.notes ? (
            <div className="flex flex-col gap-1 rounded-md bg-stone px-4 py-3">
              <h3 className="font-display text-md font-semibold text-foreground">
                {t("notesTitle")}
              </h3>
              <p className="text-sm text-pretty text-foreground">{row.notes}</p>
            </div>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          {row.rules.length ? <RulesSection rules={row.rules} /> : null}

          {row.offers.length ? (
            <OffersSection
              offers={row.offers}
              showOfferConditions={!row.offerId}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}

/** The student's real context: degree, period and selection (#223, D20). */
async function ContextSummary({
  summary,
}: {
  summary: ExplorerContextSummary;
}) {
  const t = await getTranslations("StudentExplorer");
  const parts = [
    summary.degree ? (
      <span key="degree" className="font-medium text-foreground">
        {summary.degree}
      </span>
    ) : null,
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
      <span key="outside" className="text-status-conditional">
        {t("selectionOutsidePlan", { count: summary.outsidePlan })}
      </span>
    ) : null,
    summary.missingGuides > 0 ? (
      <span key="guides" className="text-status-conditional">
        {t("selectionMissingGuides", { count: summary.missingGuides })}
      </span>
    ) : null,
  ].filter((part) => part !== null);
  return (
    <section
      aria-label={t("contextSummaryLabel")}
      className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2"
    >
      {parts}
      <Link href="/estudiante/asignaturas" className={targetLink}>
        {summary.courseCount === 0
          ? t("chooseSelectionLink")
          : t("editSelectionLink")}
      </Link>
    </section>
  );
}

async function Toolbar({ view, path }: { view: ExplorerView; path: string }) {
  const t = await getTranslations("StudentExplorer");
  const q = view.query;
  const inStudy = q.filters.includes("estudio");
  const others = q.filters.filter((f) => f !== "estudio");
  const studyLabel = t("filter", { value: "estudio" });
  const tab =
    "inline-flex min-h-11 items-center border-b-2 text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:min-h-10";
  const tabOn = "border-action font-semibold text-foreground";
  const tabOff =
    "border-transparent text-muted-foreground hover:text-foreground";
  return (
    <div className="flex flex-col gap-4">
      <nav aria-label={t("viewsLabel")} className="border-b">
        <ul className="-mb-px flex gap-6">
          <li>
            <Link
              href={explorerHref(path, q, { filters: others, selected: null })}
              scroll={false}
              aria-current={inStudy ? undefined : "true"}
              className={`${tab} ${inStudy ? tabOff : tabOn}`}
            >
              {t("allOffer")}
            </Link>
          </li>
          <li>
            <Link
              href={explorerHref(path, q, {
                filters: [...others, "estudio"],
                selected: null,
              })}
              scroll={false}
              aria-current={inStudy ? "true" : undefined}
              className={`${tab} ${inStudy ? tabOn : tabOff}`}
            >
              {view.studyCount > 0
                ? t("filterStudyCount", {
                    label: studyLabel,
                    count: view.studyCount,
                  })
                : studyLabel}
            </Link>
          </li>
        </ul>
      </nav>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0 flex-[1_1_20rem]">
          <ExplorerSearchForm
            path={path}
            q={q.q}
            filters={q.filters}
            sort={q.sort}
            compare={q.compare}
            clearHref={explorerHref(path, q, { q: "", selected: null })}
            label={t("searchLabel")}
            placeholder={t("searchPlaceholder")}
            submitLabel={t("searchSubmit")}
            clearLabel={t("searchClear")}
            shortcutHint={t("searchShortcut")}
          />
        </div>
        <nav aria-label={t("filtersLabel")} className="min-w-0">
          <ul className="flex flex-wrap gap-2">
            {EXPLORER_FILTERS.filter((f) => f !== "estudio").map((f) => {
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
                    className={`${chip} ${on ? "border-action bg-accent-soft font-medium text-accent-text" : "bg-surface text-ink-2 hover:bg-stone"}`}
                  >
                    {on ? (
                      <span className="sr-only">{t("filterOn")} </span>
                    ) : null}
                    {t("filter", { value: f })}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </div>
  );
}

/** Which of the empty states applies, each with its way out. */
async function EmptyResults({
  view,
  path,
  unread,
}: {
  view: ExplorerView;
  path: string;
  unread: boolean;
}) {
  const t = await getTranslations("StudentExplorer");
  const q = view.query;
  const kind = unread ? "sin_leer" : view.emptyKind;
  const [title, body] =
    kind === "sin_leer"
      ? [t("unreadOfferTitle"), t("unreadOfferBody")]
      : kind === "sin_oferta"
        ? [t("emptyNoOfferTitle"), t("emptyNoOfferBody")]
        : kind === "sin_estudio"
          ? [t("emptyNoStudyTitle"), t("emptyNoStudyBody")]
          : [t("empty"), t("emptyNoMatchesBody")];
  return (
    <div className="flex flex-col items-start gap-2 py-8 text-sm text-ink-2">
      <p className="font-display text-lg font-semibold text-foreground">
        {title}
      </p>
      <p className="max-w-[58ch] text-pretty">{body}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-2">
        {kind === "sin_leer" ? (
          <Link href={explorerHref(path, q)} className={targetLink}>
            {t("unreadRetry")}
          </Link>
        ) : kind === "sin_oferta" ? (
          <>
            <Link href="/estudiante" className={targetLink}>
              {t("emptyNoOfferHomeLink")}
            </Link>
            <Link href="/estudiante/asignaturas" className={targetLink}>
              {t("emptyNoOfferCoursesLink")}
            </Link>
          </>
        ) : kind === "sin_estudio" ? (
          <Link
            href={explorerHref(path, q, {
              filters: q.filters.filter((f) => f !== "estudio"),
              selected: null,
            })}
            scroll={false}
            className={targetLink}
          >
            {t("emptyNoStudyShowAll")}
          </Link>
        ) : (
          <Link
            href={explorerHref(path, q, {
              q: "",
              filters: [],
              sort: "recomendados",
              selected: null,
            })}
            scroll={false}
            className={targetLink}
          >
            {t("clearFilters")}
          </Link>
        )}
      </div>
    </div>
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
  return (
    <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 sm:w-auto">
      <p
        role="status"
        className={
          count >= MIN_COMPARED ? "sr-only" : "text-sm text-muted-foreground"
        }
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
          className={`${buttonClass} ${primaryButton} w-full sm:w-auto`}
        >
          {t("compareOpen", { count })}
        </ViewLink>
      ) : null}
    </div>
  );
}

export async function ExplorerViewSection({
  view,
  path,
  summary,
  fit,
  unread,
}: {
  view: ExplorerView;
  path: string;
  summary: ExplorerContextSummary;
  fit: CourseFit;
  /** What could not be read: never shown as if there were nothing. */
  unread: { offer: boolean; own: boolean };
}) {
  const t = await getTranslations("StudentExplorer");
  const q = view.query;
  if (q.faceToFace)
    return (
      <ExplorerComparison view={view} path={path} fit={fit} unread={unread} />
    );

  const analyzed = view.rows.filter((r) => r.analysis.kind !== "sin_analisis");
  const pending = view.rows.filter((r) => r.analysis.kind === "sin_analisis");

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <ViewTitle key="table" view="table">
          {t("title")}
        </ViewTitle>
        <p className="max-w-[62ch] text-base text-pretty text-ink-2">
          {t("lede")}
        </p>
        <ContextSummary summary={summary} />
      </header>

      {/* With no rows, the empty state already says the offer was not read. */}
      <UnreadNotice
        offer={unread.offer && view.rows.length > 0}
        own={unread.own}
      />

      <HomeInteractions className="flex flex-col gap-8">
        <Toolbar view={view} path={path} />

        <section aria-labelledby="resultados" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div className="flex flex-col gap-1">
              <h2
                id="resultados"
                tabIndex={-1}
                className="font-display text-lg font-semibold text-foreground focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
              >
                {t("count", { count: view.rows.length })}
              </h2>
              <AnalysisCoverageSummary coverage={view.analysisCoverage} />
            </div>
            {view.rows.length || q.compare.length ? (
              <CompareAction view={view} path={path} />
            ) : null}
          </div>
          {view.rows.length ? (
            <>
              <nav
                aria-label={t("sortLabel")}
                className="flex flex-wrap items-center gap-x-1 text-sm"
              >
                <span className="text-muted-foreground">{t("sortPrefix")}</span>
                {EXPLORER_SORTS.map((s) => (
                  <Link
                    key={s}
                    href={explorerHref(path, q, { sort: s, selected: null })}
                    scroll={false}
                    aria-current={q.sort === s ? "true" : undefined}
                    className="inline-flex min-h-11 items-center rounded-md px-2 text-ink-2 hover:text-foreground aria-[current=true]:font-semibold aria-[current=true]:text-foreground aria-[current=true]:underline aria-[current=true]:underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:min-h-8"
                  >
                    {t("sort", { value: s })}
                  </Link>
                ))}
              </nav>
              <DestinationRows
                selection={view.detail?.id ?? null}
                className="flex flex-col gap-8"
              >
                {analyzed.length ? (
                  <FitTable rows={analyzed} view={view} path={path} fit={fit} />
                ) : null}
                {pending.length ? (
                  <UnanalyzedList rows={pending} view={view} path={path} />
                ) : null}
              </DestinationRows>
            </>
          ) : (
            <EmptyResults view={view} path={path} unread={unread.offer} />
          )}
        </section>

        {view.outside.length ? <OutsideList outside={view.outside} /> : null}

        {view.detail ? (
          <EvidenceRegion
            selection={view.detail.id}
            headingId={DETAIL_HEADING_ID}
            landmark="section"
            escapeTo="[data-destination-row][aria-current='true']"
            className="home-evidence box-border min-w-0 rounded-lg border bg-surface p-5 lg:p-7"
            innerClassName="flex flex-col gap-6"
          >
            <Detail
              row={view.detail}
              primary={q.compare.length < MIN_COMPARED}
            />
          </EvidenceRegion>
        ) : null}
      </HomeInteractions>
    </div>
  );
}
