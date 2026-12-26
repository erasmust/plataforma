import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { publicSourceLink } from "../../../equipo/source-link";
import { DestinationArt } from "../../_home/destination-art";
import { EvidenceRegion } from "../../_home/evidence-region";
import { formatCredits } from "../../_home/hero";
import { HomeInteractions } from "../../_home/home-interactions";
import { Icon } from "../../_home/icons";
import { VERDICT_TEXT, VerdictIcon } from "../../_home/status-icon";
import { DETAIL_HEADING_ID } from "../../analisis/_motor/block-list-keys";
import { ReanalyzeButton } from "../../analisis/_motor/reanalyze-button";
import { DestinationInterestToggle } from "../destination-interest-toggle";
import {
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
import { ContextSummary, ExplorerHead } from "./explorer-head";
import { DestinationRows, ViewLink } from "./explorer-keys";
import {
  buttonClass,
  DeadlineList,
  FitStatus,
  primaryButton,
  quietButton,
  Status,
  targetLink,
  UnreadNotice,
} from "./explorer-parts";
import {
  FitTable,
  Legend,
  OutsideList,
  UnanalyzedList,
} from "./explorer-table";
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
      <h3 className="font-display text-md font-bold text-foreground">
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
    <p className="text-xs text-pretty text-muted-foreground">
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
      <h3 className="font-display text-md font-bold text-foreground">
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

/** The destination beside the table (M6-25): the essential and its sources. */
async function Detail({
  row,
  fit,
  closeHref,
  primary,
}: {
  row: ExplorerRow;
  fit: CourseFit;
  closeHref: string;
  /** False while «Comparar» is the main action of the page. */
  primary: boolean;
}) {
  const t = await getTranslations("StudentExplorer");
  const tc = await getTranslations("StudentComparison");
  const a = row.analysis;
  const cells = fit.outdated.has(row.id)
    ? []
    : (fit.byDestination.get(row.id) ?? []);
  const facts = [
    [
      t("languageLabel"),
      [row.languages.join(" / "), row.languageRequirement]
        .filter(Boolean)
        .join(" · "),
    ],
    [t("monthsLabel"), row.months ? t("months", { months: row.months }) : ""],
    [
      t("placesLabel"),
      row.status === "sin_oferta" ? t("noOfferShort") : String(row.places),
    ],
  ].filter(([, value]) => value);
  return (
    <>
      <ViewLink
        href={closeHref}
        scroll={false}
        focus={`destino-${row.id}`}
        data-close-detail=""
        className="absolute -top-[42px] -right-3 hidden size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-stone hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [.home-evidence-inline_&]:flex"
      >
        <Icon name="close" size={18} strokeWidth={1.8} />
        <span className="sr-only">{t("closeDetail")}</span>
      </ViewLink>
      <div className="h-40 overflow-hidden rounded-lg md:h-[187px]">
        <DestinationArt name={row.name} />
      </div>
      <header className="flex flex-col gap-3.5">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2
              id={DETAIL_HEADING_ID}
              tabIndex={-1}
              className="scroll-mt-20 font-display text-[25px] leading-[1.2] font-semibold [overflow-wrap:anywhere] text-foreground focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {row.name}
            </h2>
            <span className="text-base text-muted-foreground">
              {row.country}
            </span>
          </div>
          <Status status={row.status} />
          {row.notice ? (
            <p className="text-sm text-pretty text-muted-foreground">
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
                main={primary}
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
      <DetailScopeNotes row={row} />
      <dl className="flex flex-wrap justify-between gap-x-6 gap-y-3">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-base font-semibold [overflow-wrap:anywhere] text-foreground">
              {value}
            </dd>
          </div>
        ))}
      </dl>

      <div>
        {a.kind === "resultado" ? (
          <p className="flex flex-wrap items-baseline gap-x-2 pb-3 text-sm text-muted-foreground sm:text-base">
            <span className="font-display text-[30px] leading-none font-semibold text-foreground">
              {formatCredits(a.recommended)}
            </span>
            {t("figureEstimate", {
              total: formatCredits(a.total),
              system: a.system,
            })}
          </p>
        ) : (
          <dl className="pb-3 text-base font-semibold text-foreground">
            <dt className="sr-only">{t("recommendedLabel")}</dt>
            <DetailAnalysisValue analysis={a} />
          </dl>
        )}
        {cells.length ? (
          <ul aria-label={t("coursesTitle")}>
            {fit.courses.map((c, i) => {
              const fitCell = cells[i];
              const title = c.title || c.code || t("ruleCourseUnnamed");
              return fitCell ? (
                <li
                  key={c.courseId}
                  className="flex items-center justify-between gap-4 border-t py-2"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="text-base leading-snug font-semibold text-foreground">
                      {title}
                    </span>
                    {fitCell.titles.length ? (
                      <span className="text-xs text-pretty text-muted-foreground">
                        {fitCell.titles.join(" + ")}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 *:items-end">
                    <FitStatus
                      cell={fitCell}
                      course={title}
                      credits={c.credits}
                      destination={row.name}
                    />
                  </span>
                </li>
              ) : null;
            })}
          </ul>
        ) : null}
      </div>

      {row.notes ? (
        <div className="flex flex-col gap-1 rounded-md bg-stone px-4 py-3">
          <h3 className="font-display text-md font-bold text-foreground">
            {t("notesTitle")}
          </h3>
          <p className="text-sm text-pretty text-foreground">{row.notes}</p>
        </div>
      ) : null}

      {row.deadlines.length ? (
        <div className="flex flex-col gap-1.5">
          <h3 className="font-display text-md font-bold text-foreground">
            {t("deadlinesTitle")}
          </h3>
          <DeadlineList deadlines={row.deadlines} />
        </div>
      ) : null}

      <dl className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm empty:hidden">
        {row.period ? (
          <>
            <dt className="text-muted-foreground">{t("periodLabel")}</dt>
            <dd>{tc("compatibilityStatus", { value: row.period })}</dd>
          </>
        ) : null}
        {row.languageFit ? (
          <>
            <dt className="text-muted-foreground">{t("languageFitLabel")}</dt>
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
        {row.candidates ? (
          <>
            <dt className="text-muted-foreground">{t("candidatesLabel")}</dt>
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

      {row.rules.length ? <RulesSection rules={row.rules} /> : null}

      {row.offers.length ? (
        <OffersSection offers={row.offers} showOfferConditions={!row.offerId} />
      ) : null}
    </>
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
      <p className="font-display text-lg font-bold text-foreground">{title}</p>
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
              must: [],
              sort: "recomendados",
              reversed: false,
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

/** The page sets its own margins: its panel reaches the edge. */
export const PAGE =
  "flex min-h-[calc(100dvh-52px)] flex-col gap-5 bg-surface px-4 pt-5 pb-28 sm:px-7 lg:min-h-dvh lg:px-9 lg:pt-7 lg:pb-12";

export async function ExplorerViewSection({
  view,
  path,
  summary,
  fit,
  unread,
  footer,
}: {
  view: ExplorerView;
  path: string;
  summary: ExplorerContextSummary;
  fit: CourseFit;
  /** What could not be read: never shown as if there were nothing. */
  unread: { offer: boolean; own: boolean };
  /** Notice under the comparison; the table says it in its own foot. */
  footer?: ReactNode;
}) {
  const t = await getTranslations("StudentExplorer");
  const q = view.query;
  if (q.faceToFace)
    return (
      <div className={PAGE}>
        <ExplorerComparison view={view} path={path} fit={fit} unread={unread} />
        {footer}
      </div>
    );

  const analyzed = view.rows.filter((r) => r.analysis.kind !== "sin_analisis");
  const pending = view.rows.filter((r) => r.analysis.kind === "sin_analisis");
  const warned = summary.outsidePlan > 0 || summary.missingGuides > 0;
  const context = <ContextSummary summary={summary} />;

  return (
    <HomeInteractions className="flex flex-col bg-surface min-[90rem]:flex-row min-[90rem]:items-start">
      <div className={`@container/dest min-w-0 min-[90rem]:flex-1 ${PAGE}`}>
        <ExplorerHead view={view} path={path} summary={summary} fit={fit} />
        {warned ? context : null}

        {/* With no rows, the empty state already says the offer was not read. */}
        <UnreadNotice
          offer={unread.offer && view.rows.length > 0}
          own={unread.own}
        />

        <section aria-labelledby="resultados" className="flex flex-col gap-4">
          <h2
            id="resultados"
            tabIndex={-1}
            className="sr-only font-display text-lg font-bold text-foreground focus:not-sr-only focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            {t("count", { count: view.rows.length })}
          </h2>
          {view.rows.length ? (
            <DestinationRows
              selection={view.detail?.id ?? null}
              className="flex flex-col gap-7"
            >
              {analyzed.length ? (
                <FitTable rows={analyzed} view={view} path={path} fit={fit} />
              ) : null}
              {view.outside.length ? (
                <OutsideList outside={view.outside} fit={fit} />
              ) : null}
              {pending.length ? (
                <UnanalyzedList rows={pending} view={view} path={path} />
              ) : null}
            </DestinationRows>
          ) : (
            <>
              <EmptyResults view={view} path={path} unread={unread.offer} />
              {view.outside.length ? (
                <OutsideList outside={view.outside} fit={fit} />
              ) : null}
            </>
          )}
        </section>

        <div className="flex flex-col gap-2">
          {analyzed.length ? <Legend /> : null}
          <AnalysisCoverageSummary coverage={view.analysisCoverage} />
          {warned ? null : context}
          <p className="text-xs text-muted-foreground">{t("decision")}</p>
        </div>
      </div>

      <EvidenceRegion
        selection={view.detail?.id ?? ""}
        headingId={DETAIL_HEADING_ID}
        landmark="section"
        escapeTo="[data-destination-row][aria-current='true']"
        panel
        empty={!view.detail}
        className="home-evidence shrink-0 border-t bg-surface min-[90rem]:w-[460px] min-[90rem]:border-t-0 min-[90rem]:border-l"
        innerClassName="relative flex flex-col gap-5"
      >
        {view.detail ? (
          <Detail
            row={view.detail}
            fit={fit}
            closeHref={explorerHref(path, q, { selected: null })}
            primary={q.compare.length < MIN_COMPARED}
          />
        ) : null}
      </EvidenceRegion>
    </HomeInteractions>
  );
}
