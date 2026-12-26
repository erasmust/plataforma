import type { AnalysisBlockStatus } from "@ea/engine";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AddToProposal } from "../../_home/add-to-proposal";
import { formatBalanceCredits } from "../../_home/destinations";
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
 * Blocks and detail of the Motor (M6-09, block 3; canvas `Motor.dc.html`):
 * the list on the left and the chosen block on the right, stacked on a phone.
 */

const KNOWN_REASONS = new Set([
  "no_applicable_sourced_rule",
  "condition_unknown",
  "missing_data",
  "exception_met",
  "credits_system_mismatch",
]);

const linkClass =
  "rounded-sm text-[12.5px] font-medium text-accent-text underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

const eyebrow = "font-data text-xs tracking-[0.08em] text-label uppercase";

const captured = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const credits = (value: string) => formatBalanceCredits(value);

async function ExternalLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  const t = await getTranslations("StudentHomeEvidence");
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={linkClass}
    >
      {children}
      <span className="sr-only"> {t("externalHint")}</span>
    </a>
  );
}

function CitationNumber({ n }: { n: number }) {
  return (
    <span className="shrink-0 rounded-[5px] bg-accent-soft px-1.5 font-data text-xs font-semibold text-accent-text">
      {n}
    </span>
  );
}

async function StatusPill({
  status,
}: {
  status: AnalysisBlockStatus | "sin_cubrir";
}) {
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-[5px] rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_BADGE[status]}`}
    >
      <span className={STATUS_TEXT[status]}>
        <StatusIcon status={status} size={12} />
      </span>
      {t("status", { value: status })}
    </span>
  );
}

async function Row({ row }: { row: MotorRow }) {
  const t = await getTranslations("StudentMotorBlocks");
  const bloque = row.kind === "bloque";
  return (
    <li>
      <Link
        href={row.href}
        scroll={false}
        data-block-row=""
        data-select=""
        data-sheet=""
        aria-current={row.selected ? "true" : undefined}
        className={`flex w-full flex-col items-start gap-1.5 rounded-xl border bg-surface px-4 py-3.5 text-left transition-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${row.selected ? "border-action shadow-[inset_3px_0_0_var(--color-action)]" : ""} ${bloque ? "" : "border-dashed"}`}
      >
        <span className="flex w-full items-center justify-between gap-2">
          <span className="font-data text-[11px] tracking-[0.06em] text-label uppercase">
            {bloque
              ? t("blockTag", { index: row.index, shape: row.shape ?? "none" })
              : t("noBlockTag")}
          </span>
          <StatusPill status={bloque ? row.status : "sin_cubrir"} />
        </span>
        <span className="text-sm leading-[1.35] font-medium text-foreground">
          {bloque ? row.origin.join(" + ") : row.course}
        </span>
        <span className="flex gap-1.5 text-[13px] leading-[1.35] text-ink-2">
          <span aria-hidden="true" className="text-art">
            ↳
          </span>
          <span className="sr-only">{t("versus")} </span>
          <span>{bloque ? row.destination.join(" + ") : t("noCandidate")}</span>
        </span>
        <span className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="font-data text-[11px] text-muted-foreground [font-variant-numeric:tabular-nums]">
            {bloque
              ? t("credits", {
                  origin: credits(row.credits.origin),
                  destination: credits(row.credits.destination),
                  system: row.credits.system,
                })
              : t("creditsNoBlock", {
                  origin: credits(row.credits.origin),
                  system: row.credits.system,
                })}
          </span>
          {bloque && (row.review || row.inProposal) ? (
            <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
              {row.review ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-status-needs-review-border bg-status-needs-review-bg px-2 text-xs font-medium text-status-needs-review">
                  {t("review")}
                </span>
              ) : null}
              {row.inProposal ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-accent-text">
                  <ProposalMark />
                  {t("inProposal")}
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

async function courseMeta(course: MotorCourse) {
  const t = await getTranslations("StudentMotorBlocks");
  return [
    `${credits(course.credits)} ${course.system}`,
    course.period ? t("period", { value: course.period }) : null,
    course.languages.length ? course.languages.join(", ") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

async function Quotes({ citations }: { citations: MotorCitation[] }) {
  const t = await getTranslations("StudentMotorBlocks");
  return (
    <ol className="flex flex-col gap-3">
      {citations.map((c) => (
        <li key={c.n} className="flex gap-2.5">
          <span className="pt-0.5">
            <CitationNumber n={c.n} />
          </span>
          <span className="flex flex-col gap-1">
            <blockquote className="font-display text-[15.5px] leading-[1.55] text-ink-quote italic">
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

async function Guide({ side }: { side: MotorSide }) {
  const t = await getTranslations("StudentMotorBlocks");
  const metas = await Promise.all(side.courses.map(courseMeta));
  return (
    <figure className="m-0 flex min-w-0 flex-col gap-2.5 rounded-xl border border-stone p-4">
      <figcaption className="flex flex-col gap-1.5 text-xs text-muted-foreground">
        <span className="font-medium text-ink-2">
          {t("side", { side: side.side, institution: side.institution })}
        </span>
        <ul className="flex flex-col gap-0.5">
          {side.courses.map((course, i) => (
            <li
              key={course.editionId}
              className="flex flex-wrap justify-between gap-x-3"
            >
              <span>{course.title}</span>
              <span className="font-data [font-variant-numeric:tabular-nums]">
                {metas[i]}
              </span>
            </li>
          ))}
        </ul>
      </figcaption>
      {side.citations.length > 0 ? (
        <Quotes citations={side.citations} />
      ) : (
        <p className="text-[13px] text-muted-foreground">{t("noQuote")}</p>
      )}
      {side.guides.some((g) => g.href) ? (
        <ul className="mt-auto flex flex-col gap-1">
          {side.guides.map((g, i) =>
            g.href ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: one guide per course, in order
              <li key={i}>
                <ExternalLink href={g.href}>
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

/** Rule verdicts with their reason, quote and source (rules layer). */
export async function RuleList({ rules }: { rules: MotorRule[] }) {
  const t = await getTranslations("StudentMotorBlocks");
  const te = await getTranslations("StudentHomeEvidence");
  return (
    <ul className="flex flex-col gap-2">
      {rules.map((r, i) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: verdicts have no id and keep their order
          key={`${r.type}:${i}`}
          className="flex flex-col gap-0.5 leading-[1.45]"
        >
          <span className="flex flex-wrap items-center gap-x-2">
            <span className="font-medium">
              {te("ruleType", { value: r.type })}
            </span>
            <span
              className={`inline-flex items-center gap-[5px] font-medium ${VERDICT_TEXT[r.verdict]}`}
            >
              <VerdictIcon verdict={r.verdict} />
              {te("ruleVerdict", { value: r.verdict })}
            </span>
          </span>
          {r.reason && KNOWN_REASONS.has(r.reason) ? (
            <span className="text-ink-2">
              {te("ruleReason", { value: r.reason })}
            </span>
          ) : null}
          {r.quote ? (
            <span className="font-display text-ink-quote italic">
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

async function BlockDetail({
  detail,
  destination,
}: {
  detail: Extract<MotorDetail, { kind: "bloque" }>;
  destination: string;
}) {
  const t = await getTranslations("StudentMotorBlocks");
  const te = await getTranslations("StudentHomeEvidence");
  const v = detail.verdict;
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex flex-col gap-1">
          <span className={eyebrow}>
            {t("blockTag", {
              index: detail.index,
              shape: detail.shape ?? "none",
            })}
          </span>
          <h2
            id={DETAIL_HEADING_ID}
            tabIndex={-1}
            className="scroll-mt-6 font-display text-[26px] leading-[1.2] font-semibold text-balance text-foreground focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {detail.origin.join(" + ")}{" "}
            <span aria-hidden="true" className="font-normal text-art">
              ↔
            </span>
            <span className="sr-only">{t("versus")}</span>{" "}
            {detail.destination.join(" + ")}
          </h2>
        </div>
        <StatusPill status={detail.status} />
      </div>

      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(260px,1fr))]">
        {detail.sides.map((side) => (
          <Guide key={side.side} side={side} />
        ))}
      </div>
      {detail.otherCitations.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className={eyebrow}>{t("otherCitations")}</h3>
          <Quotes citations={detail.otherCitations} />
        </div>
      ) : null}

      <section
        aria-labelledby="capas"
        className="flex flex-col overflow-hidden rounded-xl border border-stone"
      >
        <h3 id="capas" className={`bg-background px-4 py-2.5 ${eyebrow}`}>
          {t("layersTitle")}
        </h3>
        <div className="grid gap-x-4 gap-y-1.5 border-t border-stone px-4 py-3 text-[13px] sm:grid-cols-[150px_minmax(0,1fr)]">
          <span className="flex flex-col items-start gap-1">
            <span className="font-semibold">{t("rulesLayer")}</span>
            <span className="rounded-[4px] bg-status-needs-review-bg px-1.5 font-data text-[10px] tracking-[0.06em] text-status-needs-review uppercase">
              {t("rulesKind")}
            </span>
          </span>
          {detail.rules.length > 0 ? (
            <RuleList rules={detail.rules} />
          ) : (
            <p className="text-ink-2">{te("noRules")}</p>
          )}
        </div>
        <div className="grid gap-x-4 gap-y-1.5 border-t border-stone px-4 py-3 text-[13px] sm:grid-cols-[150px_minmax(0,1fr)]">
          <span className="flex flex-col items-start gap-1">
            <span className="font-semibold">{t("readingLayer")}</span>
            <span className="rounded-[4px] bg-accent-soft px-1.5 font-data text-[10px] tracking-[0.06em] text-accent-text uppercase">
              {t("readingKind")}
            </span>
          </span>
          {detail.reading.kind === "apagada" ? (
            <p className="text-ink-2">{t("readingOff")}</p>
          ) : detail.reading.items.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {detail.reading.items.map((item) => (
                <li key={item.n} className="flex gap-2 leading-[1.45]">
                  <span>
                    <CitationNumber n={item.n} />
                  </span>
                  <span>{item.rationale}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-2">{t("readingNone")}</p>
          )}
        </div>
      </section>

      <BlockTimeline entries={detail.timeline} destination={destination} />

      <div className="flex flex-col gap-1 rounded-[10px] bg-background px-4 py-3.5">
        <h3 className={eyebrow}>{t("verdictTitle")}</h3>
        <p className="text-sm leading-[1.55] text-pretty text-foreground">
          {t(`verdict_${v.kind}`, {
            checks: "checks" in v ? v.checks : 0,
            warnings: "warnings" in v ? v.warnings : 0,
          })}
        </p>
        {detail.doubts.length > 0 ? (
          <div className="mt-2 flex flex-col gap-1">
            <h4 className={eyebrow}>{te("doubtsTitle")}</h4>
            <ul className="flex flex-col gap-1.5">
              {detail.doubts.map((d) => (
                <li
                  key={d.key}
                  className="text-[13.5px] leading-normal text-foreground"
                >
                  {d.message}{" "}
                  {d.href ? (
                    <ExternalLink href={d.href}>{t("sourceLink")}</ExternalLink>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-2.5">
        <AddToProposal
          add={detail.add}
          inProposal={detail.inProposal}
          draftHref={detail.draftHref}
          destination={destination}
          blockIndex={detail.index}
          originTitles={detail.origin}
        />
        {detail.cannotAdd ? (
          <p className="text-[13px] text-pretty text-muted-foreground">
            {t(`cannotAdd_${detail.cannotAdd}`)}
          </p>
        ) : null}
      </div>
    </>
  );
}

export async function MotorBlocksView({
  view,
  destination,
}: {
  view: MotorBlocks;
  destination: string;
}) {
  const t = await getTranslations("StudentMotorBlocks");
  const d = view.detail;
  const selection = view.rows.find((r) => r.selected)?.key ?? "";
  return (
    <HomeInteractions className="flex flex-wrap items-start gap-7">
      <section
        aria-labelledby="bloques"
        className="flex min-w-0 flex-[1_1_330px] flex-col gap-2.5"
      >
        <div className="flex items-baseline justify-between gap-3">
          <h2
            id="bloques"
            className="font-display text-[22px] font-semibold text-foreground"
          >
            {t("title")}
          </h2>
          {view.coverage ? (
            <span className="font-data text-xs text-ink-2 [font-variant-numeric:tabular-nums]">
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
          <BlockList
            label={t("listLabel", { destination })}
            className="flex flex-col gap-2.5"
          >
            {view.rows.map((row) => (
              <Row key={row.key} row={row} />
            ))}
          </BlockList>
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
          className="home-evidence box-border min-w-0 flex-[999_1_560px] rounded-[14px] border bg-surface p-5 sm:p-6"
          innerClassName="flex flex-col gap-5"
        >
          <DetailFocus selection={selection} />
          {d.kind === "bloque" ? (
            <BlockDetail detail={d} destination={destination} />
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2.5">
                <div className="flex flex-col gap-1">
                  <span className={eyebrow}>{t("noBlockTag")}</span>
                  <h2
                    id={DETAIL_HEADING_ID}
                    tabIndex={-1}
                    className="scroll-mt-6 font-display text-[26px] leading-[1.2] font-semibold text-balance text-foreground focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {t("noBlockTitle", {
                      course: d.course,
                      destination: d.destination,
                    })}
                  </h2>
                </div>
                <StatusPill status="sin_cubrir" />
              </div>
              <p className="text-sm text-pretty text-ink-2">
                {t("noBlockBody", { destination: d.destination })}
              </p>
            </>
          )}
        </EvidenceRegion>
      ) : null}
    </HomeInteractions>
  );
}
