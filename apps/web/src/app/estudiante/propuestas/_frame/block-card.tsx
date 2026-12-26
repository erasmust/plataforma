"use client";

import type { ProposalBlock, ProposalBlockItem } from "@ea/mobility";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "../../../../components/ui/button";
import { formatCredits } from "../../_home/hero";
import { STATUS_BADGE, STATUS_TEXT, StatusIcon } from "../../_home/status-icon";
import { safeSourceHref } from "../proposal-ui";

/**
 * One block of the proposal (M6-11, block 2; canvas Propuestas): its tag and
 * honest status, the courses on each side with their credits, the mark «A
 * revisar» when its analysis changed, the student's own note, and «Quitar del
 * borrador». The status is never chosen here (decision 4).
 */

function Courses({
  label,
  items,
}: {
  label: string;
  items: readonly ProposalBlockItem[];
}) {
  const t = useTranslations("StudentProposals");
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="font-data text-[11px] tracking-[0.08em] text-muted-foreground uppercase">
        {label}
      </span>
      <ul className="flex flex-col gap-1.5">
        {items.map((item) => {
          const href = safeSourceHref(item.sourceUrl);
          const name = `${item.code} · ${item.title}`;
          return (
            <li
              key={item.editionId ?? name}
              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"
            >
              <span className="text-[14px] leading-[1.35] font-medium text-foreground">
                {item.title}
              </span>
              <span className="flex items-baseline gap-2.5">
                <span className="font-data text-xs text-ink-2 [font-variant-numeric:tabular-nums]">
                  {formatCredits(item.creditsValue)} {item.creditsSystem}
                </span>
                {href ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t("originalGuideLinkNamed", { course: name })}
                    className="rounded-sm text-xs text-accent-text underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {t("originalGuideLink")}
                  </a>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function BlockCard({
  block,
  number,
  review,
  busy,
  onNotes,
  onRemove,
}: {
  block: ProposalBlock;
  number: number;
  /** Its analysis changed since: the Motor shows what. */
  review: boolean;
  busy: boolean;
  onNotes: (notes: string) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("StudentProposals");
  const manual = block.analysisId === null;
  const motorHref = block.analysisId
    ? `/estudiante/analisis/${block.analysisId}?${new URLSearchParams({ bloque: block.id })}`
    : null;
  const titleId = `block-${block.id}-title`;
  return (
    <article
      aria-labelledby={titleId}
      className="flex flex-col gap-3.5 rounded-[14px] border bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3
          id={titleId}
          className="font-data text-xs font-normal tracking-[0.08em] text-label uppercase"
        >
          {t("blockTitle", { number })}
        </h3>
        <span className="flex flex-wrap items-center gap-2">
          {review && motorHref ? (
            <Link
              href={motorHref}
              className="inline-flex items-center rounded-full border border-status-needs-review-border bg-status-needs-review-bg px-2.5 py-0.5 text-xs font-medium text-status-needs-review hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t("blockReview")}
            </Link>
          ) : null}
          <span
            className={`inline-flex items-center gap-[5px] rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_BADGE[block.status]}`}
          >
            <span className={STATUS_TEXT[block.status]}>
              <StatusIcon status={block.status} size={12} />
            </span>
            {t("blockStatus", { value: block.status })}
            {manual ? (
              <span className="font-normal">· {t("blockManual")}</span>
            ) : null}
          </span>
        </span>
      </div>

      <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <Courses label={t("originCoursesHeading")} items={block.originItems} />
        <span
          aria-hidden="true"
          className="hidden pt-5 font-display text-lg text-art sm:block"
        >
          ↔
        </span>
        <Courses
          label={t("destinationCoursesHeading")}
          items={block.destinationItems}
        />
      </div>

      {block.citations.length > 0 || motorHref ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {block.citations.length > 0 ? (
            <span>
              {t("blockCitations", { count: block.citations.length })}
            </span>
          ) : null}
          {motorHref ? (
            <Link
              href={motorHref}
              className="rounded-sm font-medium text-accent-text underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t("blockOpenMotor")}
            </Link>
          ) : null}
        </p>
      ) : null}

      <details
        className="group rounded-md border border-stone px-3 py-2"
        open={Boolean(block.notes)}
      >
        <summary className="cursor-pointer text-[13px] font-medium text-ink-2 marker:text-muted-foreground">
          {t("blockNotesLabel", { number })}
        </summary>
        <textarea
          aria-label={t("blockNotesLabel", { number })}
          value={block.notes ?? ""}
          onChange={(event) => onNotes(event.target.value)}
          maxLength={1000}
          disabled={busy}
          className="mt-2 min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
      </details>

      <div>
        <Button
          type="button"
          variant="link"
          size="sm"
          onClick={onRemove}
          disabled={busy}
          aria-label={t("removeBlockNamed", { number })}
          className="h-auto px-0 text-muted-foreground hover:text-foreground"
        >
          {t("removeBlock")}
        </Button>
      </div>
    </article>
  );
}
