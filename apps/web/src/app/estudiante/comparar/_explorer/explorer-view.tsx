import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { publicSourceLink } from "../../../equipo/source-link";
import { formatCredits } from "../../_home/hero";
import { HomeInteractions } from "../../_home/home-interactions";
import { EvidenceRegion } from "../../_home/matrix-keyboard";
import {
  STATUS_TEXT,
  StatusIcon,
  VERDICT_TEXT,
  VerdictIcon,
} from "../../_home/status-icon";
import {
  BlockList,
  DETAIL_HEADING_ID,
  DetailFocus,
} from "../../analisis/_motor/block-list-keys";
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
  type ExplorerStatus,
  type ExplorerView,
  explorerHref,
  formatRuleCourse,
  ruleCourseKey,
} from "./explorer";
import { ExplorerSearchForm } from "./explorer-search";

/**
 * The Explorer (M6-10, blocks 1–2; canvas Explorador): search, filters and
 * order as links (the URL holds the state, so it works without JavaScript),
 * one card per destination and the selected destination in detail.
 */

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

const chip =
  "inline-flex min-h-9 items-center rounded-full border px-3.5 text-[13px] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

const linkClass =
  "rounded-sm font-medium text-accent-text underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

async function Status({ status }: { status: ExplorerStatus }) {
  const t = await getTranslations("StudentExplorer");
  const s = STATUS[status];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 text-[12.5px] font-medium ${s.text}`}
    >
      <StatusIcon status={s.icon} size={12} />
      {t("status", { value: status })}
    </span>
  );
}

async function Figure({ row }: { row: ExplorerRow }) {
  const t = await getTranslations("StudentExplorer");
  const a = row.analysis;
  if (a.kind === "resultado") {
    const ratio = Math.min(
      1,
      Math.max(0, Number(a.recommended) / Math.max(Number(a.total), 1)),
    );
    return (
      <span className="flex min-w-[9rem] flex-col gap-1">
        <span className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
          {t("recommended")}
          <span className="font-mono text-[13px] text-foreground [font-variant-numeric:tabular-nums]">
            {t("figure", {
              recommended: formatCredits(a.recommended),
              total: formatCredits(a.total),
              system: a.system,
            })}
          </span>
        </span>
        <span
          aria-hidden="true"
          className="h-1.5 overflow-hidden rounded-full bg-stone"
        >
          <span
            className="block h-full rounded-full bg-burgundy"
            style={{ width: `${Math.round(ratio * 100)}%` }}
          />
        </span>
      </span>
    );
  }
  return (
    <span className="text-xs text-muted-foreground">
      {t("analysis", { kind: a.kind })}
    </span>
  );
}

async function Card({ row }: { row: ExplorerRow }) {
  const t = await getTranslations("StudentExplorer");
  const meta = [
    t("places", { count: row.places }),
    row.months ? t("months", { months: row.months }) : null,
    row.languages.length ? row.languages.join(" / ") : null,
  ].filter(Boolean);
  return (
    <li
      className={`scroll-my-2 flex items-start gap-1 rounded-[12px] border py-3 pr-4 pl-1.5 ${row.selected ? "border-burgundy bg-background shadow-[inset_3px_0_0_var(--color-burgundy)]" : "bg-surface"}`}
    >
      <DestinationInterestToggle
        destinationInstitutionId={row.id}
        offerId={row.offerId}
        interestId={row.interestId}
        appearance="bookmark"
        destination={row.name}
      />
      <Link
        href={row.href}
        scroll={false}
        data-destination-row=""
        data-block-row=""
        data-select=""
        data-sheet=""
        aria-current={row.selected ? "true" : undefined}
        className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-5 gap-y-2 rounded-md py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span className="flex min-w-0 flex-[1_1_220px] flex-col gap-0.5">
          <span className="text-[15px] leading-[1.3] font-semibold text-foreground">
            {row.name}
          </span>
          <span className="font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
            {row.country} · {row.code}
          </span>
          {meta.length ? (
            <span className="text-[12.5px] text-ink-2">{meta.join(" · ")}</span>
          ) : null}
        </span>
        <span className="flex flex-[0_1_180px] flex-col gap-1">
          <Figure row={row} />
          {row.coverage ? (
            <span className="text-xs text-muted-foreground">
              {t("guides", {
                withContents: row.coverage.withContents,
                total: row.coverage.total,
              })}
            </span>
          ) : null}
        </span>
        <Status status={row.status} />
      </Link>
    </li>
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
      <summary className="inline-flex min-h-6 cursor-pointer list-none items-center gap-1 rounded-sm font-medium text-accent-text hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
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
      <h3 className="font-mono text-xs font-normal tracking-[0.08em] text-gold-text uppercase">
        {t("rulesTitle")}
      </h3>
      <ul className="flex flex-col gap-2.5 text-[13px]">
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
                  className={`${linkClass} self-start text-xs`}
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
    <p className="text-[13px] text-pretty text-ink-2">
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
    <div className="flex flex-col gap-1 text-[13px] text-pretty text-ink-2">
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
    <dl className="mt-1 flex flex-col gap-2 border-t pt-2 text-xs">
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
                className={`${linkClass} self-start text-xs`}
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
    <li className="flex flex-col gap-1 rounded-[10px] border bg-background px-3.5 py-3">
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
      <h3 className="font-mono text-xs font-normal tracking-[0.08em] text-gold-text uppercase">
        {t("offersTitle")}
      </h3>
      <ul className="flex flex-col gap-2.5 text-[13px]">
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

async function Detail({ row }: { row: ExplorerRow }) {
  const t = await getTranslations("StudentExplorer");
  const tc = await getTranslations("StudentComparison");
  const td = await getTranslations("StudentHomeDeadlines");
  const agenda = await getTranslations("StudentDeadlines");
  const te = await getTranslations("StudentHomeEvidence");
  const a = row.analysis;
  return (
    <>
      <div className="flex flex-col gap-1">
        <span className="font-mono text-xs tracking-[0.08em] text-gold-text uppercase">
          {t("selected")}
        </span>
        <h2
          id={DETAIL_HEADING_ID}
          tabIndex={-1}
          className="scroll-mt-6 font-serif text-[22px] leading-[1.2] font-semibold text-foreground focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {row.name}
        </h2>
        <span className="text-[13px] text-muted-foreground">{row.country}</span>
        <Status status={row.status} />
        {row.notice ? (
          <p className="text-[12.5px] text-pretty text-ink-2">{row.notice}</p>
        ) : null}
      </div>
      <DetailScopeNotes row={row} />
      <dl className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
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
        <dt className="text-muted-foreground">{t("recommendedLabel")}</dt>
        <DetailAnalysisValue analysis={a} />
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

      {row.deadlines.length ? (
        <div className="flex flex-col gap-1.5">
          <h3 className="font-mono text-xs font-normal tracking-[0.08em] text-gold-text uppercase">
            {t("deadlinesTitle")}
          </h3>
          <ul className="flex flex-col gap-2 text-[13px]">
            {row.deadlines.map((d) => {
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
                  <span className="text-xs text-muted-foreground">
                    {d.callTitle}
                  </span>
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
                      className={`${linkClass} text-xs`}
                    >
                      {tc("deadlineSourceLink")}
                      <span className="sr-only"> {te("externalHint")}</span>
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {row.notes ? (
        <div className="flex flex-col gap-1 rounded-[10px] bg-background px-3.5 py-3">
          <h3 className="font-mono text-xs font-normal tracking-[0.08em] text-gold-text uppercase">
            {t("notesTitle")}
          </h3>
          <p className="text-[13px] text-pretty text-foreground">{row.notes}</p>
        </div>
      ) : null}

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
            className="inline-flex min-h-10 items-center rounded-[9px] bg-burgundy px-4 text-sm font-medium text-on-burgundy hover:bg-burgundy-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
    </>
  );
}

export async function ExplorerViewSection({
  view,
  path,
  summary,
}: {
  view: ExplorerView;
  path: string;
  summary: ExplorerContextSummary;
}) {
  const t = await getTranslations("StudentExplorer");
  const q = view.query;
  const toggle = (f: (typeof EXPLORER_FILTERS)[number]) =>
    explorerHref(path, q, {
      filters: q.filters.includes(f)
        ? q.filters.filter((x) => x !== f)
        : [...q.filters, f],
      selected: null,
    });
  const clearSearchHref = explorerHref(path, q, { q: "", selected: null });
  const showAllFromStudyHref = explorerHref(path, q, {
    filters: q.filters.filter((f) => f !== "estudio"),
    selected: null,
  });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <p className="font-mono text-xs tracking-[0.08em] text-gold-text uppercase">
          {t("route", {
            hasYear: view.academicYear ? "yes" : "no",
            year: view.academicYear?.replace("-", "/") ?? "",
            count: view.offered,
            degree: summary.degree ?? "",
            hasDegree: summary.degree ? "yes" : "no",
          })}
        </p>
        <h1 className="font-serif text-[clamp(30px,3.2vw,42px)] leading-[1.12] font-semibold text-balance text-foreground">
          {t("title")}
        </h1>
        <p className="max-w-[62ch] text-[15px] text-pretty text-ink-2">
          {t("lede")}
        </p>
        <section
          aria-label={t("contextSummaryLabel")}
          className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-[10px] border bg-surface px-3.5 py-2.5 text-[13.5px] text-ink-2"
        >
          {summary.degree ? (
            <>
              <span className="font-medium text-foreground">
                {summary.degree}
              </span>
              <span aria-hidden="true" className="text-muted-foreground">
                ·
              </span>
            </>
          ) : null}
          <span>{t("period", { value: summary.period })}</span>
          <span aria-hidden="true" className="text-muted-foreground">
            ·
          </span>
          <span>
            {summary.courseCount === 0
              ? t("selectionEmpty")
              : summary.credits
                ? t("selectionWithCredits", {
                    count: summary.courseCount,
                    credits: formatCredits(summary.credits.total),
                    system: summary.credits.system,
                  })
                : t("selectionCountOnly", { count: summary.courseCount })}
          </span>
          {summary.outsidePlan > 0 ? (
            <span className="text-status-conditional">
              {t("selectionOutsidePlan", { count: summary.outsidePlan })}
            </span>
          ) : null}
          {summary.missingGuides > 0 ? (
            <>
              <span aria-hidden="true" className="text-muted-foreground">
                ·
              </span>
              <span className="text-status-conditional">
                {t("selectionMissingGuides", { count: summary.missingGuides })}
              </span>
            </>
          ) : null}
          <Link
            href="/estudiante/asignaturas"
            className={`${linkClass} ml-auto py-0.5`}
          >
            {summary.courseCount === 0
              ? t("chooseSelectionLink")
              : t("editSelectionLink")}
          </Link>
        </section>
        <AnalysisCoverageSummary coverage={view.analysisCoverage} />
      </header>

      <HomeInteractions className="flex flex-wrap items-start gap-7">
        <section
          aria-labelledby="resultados"
          className="flex min-w-0 flex-[999_1_520px] flex-col overflow-hidden rounded-[14px] border bg-surface"
        >
          <div className="flex flex-col gap-3 border-b bg-surface p-4 sm:p-5">
            <ExplorerSearchForm
              path={path}
              q={q.q}
              filters={q.filters}
              sort={q.sort}
              clearHref={clearSearchHref}
              label={t("searchLabel")}
              placeholder={t("searchPlaceholder")}
              submitLabel={t("searchSubmit")}
              clearLabel={t("searchClear")}
              shortcutHint={t("searchShortcut")}
            />
            <nav aria-label={t("filtersLabel")}>
              <ul className="flex gap-2 overflow-x-auto pb-0.5">
                {EXPLORER_FILTERS.map((f) => {
                  const on = q.filters.includes(f);
                  const baseLabel = t("filter", { value: f });
                  const label =
                    f === "estudio" && view.studyCount > 0
                      ? t("filterStudyCount", {
                          label: baseLabel,
                          count: view.studyCount,
                        })
                      : baseLabel;
                  return (
                    <li key={f} className="shrink-0">
                      <Link
                        href={toggle(f)}
                        scroll={false}
                        className={`${chip} ${on ? "border-burgundy bg-burgundy text-on-burgundy" : "bg-background text-ink-2 hover:text-foreground"}`}
                      >
                        {on ? (
                          <span className="sr-only">{t("filterOn")} </span>
                        ) : null}
                        {label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-stone px-4 py-2.5 sm:px-5">
            <h2
              id="resultados"
              className="font-serif text-[18px] font-semibold text-foreground"
            >
              {t("count", { count: view.rows.length })}
            </h2>
            <nav
              aria-label={t("sortLabel")}
              className="flex flex-wrap items-center gap-1 text-[13px]"
            >
              <span className="text-muted-foreground">{t("sortPrefix")}</span>
              {EXPLORER_SORTS.map((s) => (
                <Link
                  key={s}
                  href={explorerHref(path, q, { sort: s, selected: null })}
                  scroll={false}
                  aria-current={q.sort === s ? "true" : undefined}
                  className="rounded-md px-2 py-1 text-ink-2 hover:text-foreground aria-[current=true]:bg-surface aria-[current=true]:font-medium aria-[current=true]:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {t("sort", { value: s })}
                </Link>
              ))}
            </nav>
          </div>

          {view.rows.length ? (
            <div
              data-explorer-list=""
              className="max-h-[min(58dvh,27rem)] overflow-y-auto p-3 sm:p-3.5 lg:max-h-[clamp(24rem,calc(100dvh-21rem),42rem)] lg:overscroll-contain lg:[scrollbar-gutter:stable]"
            >
              <BlockList
                label={t("listLabel")}
                className="flex flex-col gap-2.5"
              >
                {view.rows.map((row) => (
                  <Card key={row.id} row={row} />
                ))}
              </BlockList>
            </div>
          ) : view.emptyKind === "sin_oferta" ? (
            <div className="flex flex-col items-start gap-2.5 p-5 text-sm text-ink-2 sm:p-6">
              <p className="font-serif text-[18px] font-semibold text-foreground">
                {t("emptyNoOfferTitle")}
              </p>
              <p className="max-w-[58ch] text-pretty">
                {t("emptyNoOfferBody")}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-4">
                <Link href="/estudiante" className={linkClass}>
                  {t("emptyNoOfferHomeLink")}
                </Link>
                <Link href="/estudiante/asignaturas" className={linkClass}>
                  {t("emptyNoOfferCoursesLink")}
                </Link>
              </div>
            </div>
          ) : view.emptyKind === "sin_estudio" ? (
            <div className="flex flex-col items-start gap-2.5 p-5 text-sm text-ink-2 sm:p-6">
              <p className="font-serif text-[18px] font-semibold text-foreground">
                {t("emptyNoStudyTitle")}
              </p>
              <p className="max-w-[58ch] text-pretty">
                {t("emptyNoStudyBody")}
              </p>
              <Link
                href={showAllFromStudyHref}
                scroll={false}
                className={linkClass}
              >
                {t("emptyNoStudyShowAll")}
              </Link>
            </div>
          ) : (
            <div className="flex flex-col items-start gap-2.5 p-5 text-sm text-ink-2 sm:p-6">
              <p className="font-serif text-[18px] font-semibold text-foreground">
                {t("empty")}
              </p>
              <p className="max-w-[58ch] text-pretty">
                {t("emptyNoMatchesBody")}
              </p>
              <Link href={path} scroll={false} className={linkClass}>
                {t("clearFilters")}
              </Link>
            </div>
          )}
        </section>
        {view.detail ? (
          <EvidenceRegion
            selection={view.detail.id}
            headingId={DETAIL_HEADING_ID}
            landmark="section"
            escapeTo="[data-block-row][aria-current='true']"
            className="home-evidence box-border min-w-0 flex-[1_1_320px] rounded-[14px] border bg-surface p-5 lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto"
            innerClassName="flex flex-col gap-4"
          >
            <DetailFocus selection={view.detail.id} />
            <Detail row={view.detail} />
          </EvidenceRegion>
        ) : null}
      </HomeInteractions>
    </div>
  );
}
