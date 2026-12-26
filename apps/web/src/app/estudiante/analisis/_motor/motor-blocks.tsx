import type { AnalysisBlockStatus } from "@ea/engine";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AddToProposal } from "../../_home/add-to-proposal";
import { formatCredits as credits } from "../../_home/hero";
import { HomeInteractions } from "../../_home/home-interactions";
import { EvidenceRegion } from "../../_home/matrix-keyboard";
import {
  ProposalMark,
  STATUS_BADGE,
  STATUS_TEXT,
  StatusIcon,
  VERDICT_TEXT,
  VerdictIcon,
} from "../../_home/status-icon";
import { BlockList, DETAIL_HEADING_ID, DetailFocus } from "./block-list-keys";
import type {
  MotorBlocks,
  MotorCitation,
  MotorCourse,
  MotorDetail,
  MotorRow,
  MotorRule,
  MotorSide,
} from "./blocks";
import { BlockTimeline } from "./motor-review";

/**
 * Blocks and detail of the Motor (M6-09, block 3; M6-21): the student's
 * courses on the left and, on the right, the recommendation for the chosen
 * one, its two guides face to face, and the rules and doubts below. On a
 * phone the detail opens in the bottom sheet.
 */

const KNOWN_REASONS = new Set([
  "no_applicable_sourced_rule",
  "condition_unknown",
  "missing_data",
  "exception_met",
  "credits_system_mismatch",
]);

const linkClass =
  "rounded-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** A link on its own line: a full touch target on a phone. */
const lineLinkClass = `inline-flex min-h-11 items-center text-sm md:min-h-6 ${linkClass}`;

const sectionTitle = "font-display text-lg font-semibold text-foreground";

const captured = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

async function ExternalLink({
  href,
  inline = false,
  children,
}: {
  href: string;
  /** Inside a sentence, not on its own line. */
  inline?: boolean;
  children: React.ReactNode;
}) {
  const t = await getTranslations("StudentHomeEvidence");
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={inline ? linkClass : lineLinkClass}
    >
      {children}
      <span className="sr-only"> {t("externalHint")}</span>
    </a>
  );
}

function CitationNumber({ n }: { n: number }) {
  return (
    <span className="grid size-6 shrink-0 place-items-center rounded-full border border-border-strong bg-accent-soft font-data text-xs font-semibold text-accent-text">
      {n}
    </span>
  );
}

async function StatusPill({
  status,
}: {
  status: AnalysisBlockStatus | "sin_cubrir" | "sin_leer";
}) {
  const style = status === "sin_leer" ? "sin_evaluar" : status;
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_BADGE[style]}`}
    >
      <span className={STATUS_TEXT[style]}>
        <StatusIcon status={style} size={12} />
      </span>
      {t("status", { value: status })}
    </span>
  );
}

async function ReviewPill() {
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <span className="inline-flex shrink-0 items-center rounded-full border border-status-needs-review-border bg-status-needs-review-bg px-2.5 py-0.5 text-xs font-medium text-status-needs-review">
      {t("review")}
    </span>
  );
}

const SEGMENT: Record<AnalysisBlockStatus | "sin_cubrir", string> = {
  recomendada: "bg-status-recommended-bar",
  condicional: "bg-status-conditional-bar",
  sin_evaluar: "bg-status-not-evaluated-bar",
  sin_cubrir: "border border-dashed border-status-not-evaluated-bar",
};

/**
 * One segment per row, as wide as its credits (never zero: the database
 * rejects it for guides and blocks). The list says the same.
 */
function CoverageBar({ rows }: { rows: MotorRow[] }) {
  return (
    <div aria-hidden="true" className="flex h-2 gap-1">
      {rows.map((row) => (
        <span
          key={row.key}
          style={{ flexGrow: Number(row.credits.origin) }}
          className={`basis-0 rounded-sm ${SEGMENT[row.kind === "bloque" ? row.status : "sin_cubrir"]}`}
        />
      ))}
    </div>
  );
}

async function Row({ row }: { row: MotorRow }) {
  const t = await getTranslations("StudentMotorBlocks");
  const bloque = row.kind === "bloque";
  const status = bloque
    ? row.status
    : row.result === "sin_candidata"
      ? "sin_cubrir"
      : row.result;
  const style = status === "sin_leer" ? "sin_evaluar" : status;
  return (
    <li>
      <Link
        href={row.href}
        scroll={false}
        data-block-row=""
        data-select=""
        data-sheet=""
        aria-current={row.selected ? "true" : undefined}
        className={`flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none ${row.selected ? "bg-accent-soft shadow-[inset_4px_0_0_var(--color-action)]" : "hover:bg-stone"}`}
      >
        <span className="text-sm text-muted-foreground">
          {bloque ? row.origin.join(" + ") : row.course}
        </span>
        <span
          className={`leading-snug font-semibold ${bloque ? "text-foreground" : "text-muted-foreground"}`}
        >
          <span className="sr-only">{t("versus")} </span>
          {bloque ? row.destination.join(" + ") : t("noBlockTag")}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span
            className={`inline-flex items-center gap-1.5 font-medium ${STATUS_TEXT[style]}`}
          >
            <StatusIcon status={style} />
            {t("status", { value: status })}
          </span>
          <span className="font-data">
            {bloque
              ? t("credits", {
                  origin: credits(row.credits.origin),
                  destination: credits(row.credits.destination),
                  system: row.credits.system,
                })
              : t("creditsAlone", {
                  origin: credits(row.credits.origin),
                  system: row.credits.system,
                })}
          </span>
          {bloque && row.review ? <ReviewPill /> : null}
          {bloque && row.inProposal ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-accent-text">
              <ProposalMark />
              {t("inProposal")}
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

/** The literal quote leads; the bar tells the two guides apart. */
const QUOTE_BAR = {
  origen: "border-accent-text",
  destino: "border-coral",
} as const;

async function Quotes({
  citations,
  side,
}: {
  citations: MotorCitation[];
  side?: MotorSide["side"];
}) {
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <ol className="flex flex-col gap-5">
      {citations.map((c) => (
        <li key={c.n} className="flex gap-3">
          <CitationNumber n={c.n} />
          <span
            className={`flex min-w-0 flex-col gap-1 border-l-[3px] pl-3 ${side ? QUOTE_BAR[side] : "border-border-strong"}`}
          >
            <blockquote className="text-md leading-snug wrap-break-word text-ink-quote">
              {t("quote", { text: c.quotedText })}
            </blockquote>
            {c.href ? (
              <span>
                <ExternalLink href={c.href}>{t("sourceLink")}</ExternalLink>
              </span>
            ) : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** What the guide says of a course; what it does not say, said as unknown. */
async function CourseFacts({ course }: { course: MotorCourse }) {
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <span className="text-xs text-muted-foreground">
      {[
        t("period", { value: course.period ?? "desconocido" }),
        course.languages.length
          ? course.languages.join(", ")
          : t("languageUnknown"),
      ].join(" · ")}
    </span>
  );
}

async function Guide({
  side,
  institution,
}: {
  side: MotorSide;
  institution: string;
}) {
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <figure className="m-0 flex min-w-0 flex-col rounded-md border bg-surface">
      <figcaption className="flex flex-col gap-2 border-b px-4 py-4">
        <span className="text-xs text-muted-foreground wrap-anywhere">
          {t("side", {
            side: side.side,
            institution: institution || side.institution,
          })}
        </span>
        <ul className="flex flex-col gap-3">
          {side.courses.map((course) => (
            <li key={course.editionId} className="flex flex-col gap-0.5">
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 font-display text-md leading-snug font-semibold wrap-break-word text-foreground">
                  {course.title}
                </span>
                <span className="shrink-0 font-data text-sm font-medium text-foreground">
                  {t("creditsAlone", {
                    origin: credits(course.credits),
                    system: course.system,
                  })}
                </span>
              </span>
              <CourseFacts course={course} />
            </li>
          ))}
        </ul>
      </figcaption>
      <div className="flex-1 px-4 py-4">
        {side.citations.length > 0 ? (
          <Quotes citations={side.citations} side={side.side} />
        ) : (
          <p className="text-sm text-muted-foreground">{t("noQuote")}</p>
        )}
      </div>
      {side.guides.some((g) => g.href) ? (
        <ul className="flex flex-col border-t px-4 py-2">
          {side.guides.map((g, i) =>
            g.href ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: one guide per course, in order
              <li key={i}>
                <ExternalLink href={g.href}>
                  {side.guides.length > 1 && side.courses[i]
                    ? `${side.courses[i].title} · `
                    : null}
                  {g.capturedAt
                    ? t("guideCaptured", {
                        year: g.year,
                        date: captured.format(new Date(g.capturedAt)),
                      })
                    : t("guide", { year: g.year })}
                </ExternalLink>
              </li>
            ) : null,
          )}
        </ul>
      ) : null}
    </figure>
  );
}

/** The two guides, and below them what the reading says links their quotes. */
async function FaceToFace({
  detail,
  institutions,
}: {
  detail: Extract<MotorDetail, { kind: "bloque" }>;
  institutions: { origen: string; destino: string };
}) {
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <div className="@container rounded-lg bg-stone p-3 sm:p-5">
      <div className="relative grid gap-3 @xl:grid-cols-2 @xl:gap-10">
        <span
          aria-hidden="true"
          className="absolute top-14 left-1/2 hidden h-0.5 w-10 -translate-x-1/2 items-center justify-between bg-art @xl:flex"
        >
          <span className="-ml-1 size-2 rounded-full bg-art" />
          <span className="-mr-1 size-2 rounded-full bg-art" />
        </span>
        {detail.sides.map((side) => (
          <Guide
            key={side.side}
            side={side}
            institution={institutions[side.side]}
          />
        ))}
      </div>
      <div className="flex flex-col gap-3 px-1 pt-5 pb-1">
        <div className="flex flex-col gap-0.5">
          <h3 className="font-display text-base font-semibold text-foreground">
            {t("readingLayer")}
          </h3>
          {/* Without a verified quote there is nothing to vouch for. */}
          {detail.reading.kind !== "apagada" &&
          detail.reading.items.length > 0 ? (
            <p className="text-sm text-pretty text-muted-foreground">
              {t("readingKind")}
            </p>
          ) : null}
        </div>
        {detail.reading.kind === "apagada" ? (
          <p className="text-sm">{t("readingOff")}</p>
        ) : detail.reading.items.length > 0 ? (
          <ul className="flex flex-col gap-2 text-sm">
            {detail.reading.items.map((item) => (
              <li key={item.n} className="flex gap-3">
                <CitationNumber n={item.n} />
                <span className="min-w-0 pt-0.5 wrap-break-word">
                  {item.rationale}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">{t("readingNone")}</p>
        )}
      </div>
    </div>
  );
}

/** Rule verdicts with their reason, quote and source (rules layer). */
export async function RuleList({ rules }: { rules: MotorRule[] }) {
  const t = await getTranslations("StudentMotorBlocks");
  const te = await getTranslations("StudentHomeEvidence");
  return (
    <ul className="flex flex-col divide-y">
      {rules.map((r, i) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: verdicts have no id and keep their order
          key={`${r.type}:${i}`}
          className="flex flex-col gap-1 py-3 text-sm first:pt-0 last:pb-0"
        >
          <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="font-semibold">
              {te("ruleType", { value: r.type })}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 font-medium ${VERDICT_TEXT[r.verdict]}`}
            >
              <VerdictIcon verdict={r.verdict} />
              {te("ruleVerdict", { value: r.verdict })}
            </span>
          </span>
          {r.reason && KNOWN_REASONS.has(r.reason) ? (
            <span>{te("ruleReason", { value: r.reason })}</span>
          ) : null}
          {r.quote ? (
            <span className="wrap-break-word text-muted-foreground">
              {t("quote", { text: r.quote })}
            </span>
          ) : null}
          {r.href ? (
            <span>
              <ExternalLink href={r.href}>{te("ruleSourceLink")}</ExternalLink>
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Open doubts, each with its source when it has one. */
export async function DoubtList({
  doubts,
}: {
  doubts: { key: string; message: string; href: string | null }[];
}) {
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <ul className="flex flex-col divide-y">
      {doubts.map((d) => (
        <li
          key={d.key}
          className="py-3 text-sm text-pretty wrap-break-word first:pt-0 last:pb-0"
        >
          {d.message}{" "}
          {d.href ? (
            <ExternalLink href={d.href} inline>
              {t("sourceLink")}
            </ExternalLink>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * The status and «A revisar» come before the heading that takes the focus, so
 * the heading is described by them and a screen reader does not skip them.
 */
const DETAIL_STATUS_ID = "detalle-estado";

const detailTitle =
  "scroll-mt-6 rounded-sm font-display text-[28px] leading-tight font-semibold text-balance wrap-break-word text-foreground focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

async function BlockDetail({
  detail,
  institutions,
}: {
  detail: Extract<MotorDetail, { kind: "bloque" }>;
  institutions: { origen: string; destino: string };
}) {
  const t = await getTranslations("StudentMotorBlocks");
  const te = await getTranslations("StudentHomeEvidence");
  const v = detail.verdict;
  const origin = detail.origin.join(" + ");
  return (
    <>
      <div className="flex flex-col gap-2">
        <div
          id={DETAIL_STATUS_ID}
          className="flex flex-wrap items-center gap-2"
        >
          <StatusPill status={detail.status} />
          {detail.review ? <ReviewPill /> : null}
          <span className="text-xs text-muted-foreground">
            {t("blockTag", {
              index: detail.index,
              shape: detail.shape ?? "none",
            })}
          </span>
        </div>
        {/* In the sheet of a phone the question of the page is out of view. */}
        <p
          aria-hidden="true"
          className="text-sm text-muted-foreground md:hidden"
        >
          {t("instead", { courses: origin })}
        </p>
        <h2
          id={DETAIL_HEADING_ID}
          tabIndex={-1}
          aria-describedby={DETAIL_STATUS_ID}
          className={detailTitle}
        >
          <span className="sr-only">
            {origin} {t("versus")}{" "}
          </span>
          {detail.destination.join(" + ")}
        </h2>
        <p className="max-w-[68ch] text-pretty text-foreground">
          {t(`verdict_${v.kind}`, {
            checks: "checks" in v ? v.checks : 0,
            warnings: "warnings" in v ? v.warnings : 0,
          })}
        </p>
      </div>

      {/* Full touch targets on a phone for the shared control of the home. */}
      <div className="flex flex-col [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center md:[&_a]:min-h-6 [&_button]:min-h-11 md:[&_button]:min-h-10">
        <AddToProposal
          add={detail.add}
          inProposal={detail.inProposal}
          draftHref={detail.draftHref}
          destination={institutions.destino}
          blockIndex={detail.index}
          originTitles={detail.origin}
        />
        {detail.cannotAdd ? (
          <p className="text-sm text-pretty text-muted-foreground">
            {t(`cannotAdd_${detail.cannotAdd}`)}
          </p>
        ) : null}
      </div>

      <FaceToFace detail={detail} institutions={institutions} />

      {detail.otherCitations.length > 0 ? (
        <div className="flex flex-col gap-3">
          <h3 className={sectionTitle}>{t("otherCitations")}</h3>
          <Quotes citations={detail.otherCitations} />
        </div>
      ) : null}

      <div className="grid gap-x-10 gap-y-7 [grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr))]">
        <section aria-labelledby="normas" className="flex flex-col gap-3">
          <div className="flex flex-col">
            <h3 id="normas" className={sectionTitle}>
              {t("rulesLayer")}
            </h3>
            <span className="text-xs text-muted-foreground">
              {t("rulesKind")}
            </span>
          </div>
          {detail.rules.length > 0 ? (
            <RuleList rules={detail.rules} />
          ) : (
            <p className="text-sm">{te("noRules")}</p>
          )}
        </section>
        <div className="flex flex-col gap-7">
          {detail.doubts.length > 0 ? (
            <section aria-labelledby="dudas" className="flex flex-col gap-3">
              <h3 id="dudas" className={sectionTitle}>
                {te("doubtsTitle")}
              </h3>
              <DoubtList doubts={detail.doubts} />
            </section>
          ) : null}
          <BlockTimeline
            entries={detail.timeline}
            destination={institutions.destino}
          />
        </div>
      </div>
    </>
  );
}

export async function MotorBlocksView({
  view,
  origin,
  destination,
}: {
  view: MotorBlocks;
  origin: string;
  destination: string;
}) {
  const t = await getTranslations("StudentMotorBlocks");
  const d = view.detail;
  const selection = view.rows.find((r) => r.selected)?.key ?? "";
  return (
    <HomeInteractions className="flex flex-wrap items-start gap-x-10 gap-y-8">
      <section
        aria-labelledby="bloques"
        className="flex min-w-0 flex-[1_1_270px] flex-col gap-3"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h2 id="bloques" className={sectionTitle}>
            {t("title")}
          </h2>
          {view.coverage ? (
            <span className="font-data text-xs text-muted-foreground">
              {view.coverage.total
                ? t("coverage", {
                    covered: credits(view.coverage.covered),
                    total: credits(view.coverage.total),
                    system: view.coverage.system,
                  })
                : t("coverageOnly", {
                    covered: credits(view.coverage.covered),
                    system: view.coverage.system,
                  })}
            </span>
          ) : null}
        </div>
        {view.rows.length > 0 ? (
          <>
            <CoverageBar rows={view.rows} />
            <BlockList
              label={t("listLabel", { destination })}
              className="flex flex-col divide-y overflow-hidden rounded-lg border bg-surface"
            >
              {view.rows.map((row) => (
                <Row key={row.key} row={row} />
              ))}
            </BlockList>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        )}
      </section>

      {d ? (
        <EvidenceRegion
          selection={selection}
          headingId={DETAIL_HEADING_ID}
          landmark="section"
          escapeTo="[data-block-row][aria-current='true']"
          className="home-evidence min-w-0 flex-[999_1_540px]"
          innerClassName="flex flex-col gap-7"
        >
          <DetailFocus selection={selection} />
          {d.kind === "bloque" ? (
            <BlockDetail
              detail={d}
              institutions={{ origen: origin, destino: destination }}
            />
          ) : (
            <div className="flex flex-col items-start gap-2">
              <div id={DETAIL_STATUS_ID}>
                <StatusPill
                  status={
                    d.result === "sin_candidata" ? "sin_cubrir" : d.result
                  }
                />
              </div>
              <h2
                id={DETAIL_HEADING_ID}
                tabIndex={-1}
                aria-describedby={DETAIL_STATUS_ID}
                className={detailTitle}
              >
                {t("noBlockTitle", {
                  course: d.course,
                  destination: d.destination,
                })}
              </h2>
              <p className="max-w-[68ch] text-pretty">
                {t("noBlockBody", {
                  result: d.result,
                  destination: d.destination,
                })}
              </p>
            </div>
          )}
        </EvidenceRegion>
      ) : null}
    </HomeInteractions>
  );
}
