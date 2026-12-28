"use client";

import type { ProposalBlock, ProposalBlockItem } from "@ea/mobility";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { formatCredits } from "../../_home/hero";
import { STATUS_BADGE, StatusIcon } from "../../_home/status-icon";
import {
  SUMMARY,
  safeSourceHref,
  TEXT_ACTION,
  TEXTAREA_CLASS,
} from "../proposal-ui";
import { Chevron } from "./chevron";

/**
 * One block of the proposal (M6-21): its honest status, the courses on each
 * side with their credits, the literal quotes it keeps, the mark «A revisar»
 * when its analysis changed, the student's own note, and «Quitar del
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
      <p className="text-sm text-muted-foreground">{label}</p>
      <ul aria-label={label} className="flex flex-col gap-3">
        {items.map((item) => {
          const href = safeSourceHref(item.sourceUrl);
          const name = `${item.code} · ${item.title}`;
          return (
            <li key={item.editionId ?? name}>
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 leading-snug font-semibold wrap-anywhere text-foreground">
                  {item.title}
                </span>
                <span className="shrink-0 font-data text-sm text-foreground [font-variant-numeric:tabular-nums]">
                  {formatCredits(item.creditsValue)} {item.creditsSystem}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
                <span className="font-data wrap-anywhere">{item.code}</span>
                {href ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t("originalGuideLinkNamed", { course: name })}
                    className={TEXT_ACTION}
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

function Citations({ citations }: { citations: ProposalBlock["citations"] }) {
  const t = useTranslations("StudentProposals");
  return (
    <details className="group">
      <summary className={`${SUMMARY} text-sm font-medium`}>
        <Chevron />
        {t("blockCitations", { count: citations.length })}
      </summary>
      <ul className="flex flex-col gap-3 pt-1 pb-3 pl-6">
        {citations.map((citation) => {
          const href = safeSourceHref(citation.sourceUrl);
          return (
            <li
              key={`${citation.fragmentId}:${citation.quote}`}
              className="border-l-2 border-art pl-3.5 text-sm"
            >
              <q className="block text-pretty wrap-anywhere text-ink-quote [quotes:'«'_'»']">
                {citation.quote}
              </q>
              {href ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={TEXT_ACTION}
                >
                  {t("citationSource")}
                </a>
              ) : null}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export function BlockCard({
  block,
  number,
  review,
  outdated,
  busy,
  onNotes,
  onRemove,
}: {
  block: ProposalBlock;
  number: number;
  /** Its analysis changed since: the Motor shows what. */
  review: boolean;
  /** Its evaluation no longer holds: never shown as recommended. */
  outdated: boolean;
  busy: boolean;
  onNotes: (notes: string) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("StudentProposals");
  const tp = useTranslations("StudentProposalPaper");
  const status = outdated ? "sin_evaluar" : block.status;
  // Open with a saved note; emptying it while typing must not fold it.
  const [noteOpen, setNoteOpen] = useState(Boolean(block.notes));
  // Nor may a note that arrives from another tab stay folded.
  const [seenNote, setSeenNote] = useState(block.notes);
  if (seenNote !== block.notes) {
    setSeenNote(block.notes);
    if (block.notes) setNoteOpen(true);
  }
  const manual = block.analysisId === null;
  const motorHref = block.analysisId
    ? `/estudiante/analisis/${block.analysisId}?${new URLSearchParams({ bloque: block.id })}`
    : null;
  const titleId = `block-${block.id}-title`;
  return (
    <article
      aria-labelledby={titleId}
      className="@container flex flex-col gap-4 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3
          id={titleId}
          className="scroll-mt-24 text-sm font-semibold text-foreground"
        >
          {t("blockTitle", { number })}
        </h3>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-medium ${STATUS_BADGE[status]}`}
        >
          <StatusIcon status={status} />
          {outdated
            ? tp("outdated")
            : t("blockStatus", { value: block.status })}
        </span>
        {outdated ? (
          <span className="text-sm text-pretty text-muted-foreground">
            {tp("outdatedNote", {
              status: t("blockStatus", { value: block.status }),
            })}
          </span>
        ) : null}
        {manual ? (
          <span className="text-sm text-muted-foreground">
            {t("blockManual")}
          </span>
        ) : null}
        {review && motorHref ? (
          <Link
            href={motorHref}
            className="inline-flex min-h-11 items-center text-sm font-medium text-status-needs-review underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:pointer-fine:min-h-6"
          >
            {t("blockReview")}
          </Link>
        ) : null}
      </div>

      <div className="grid gap-x-10 gap-y-4 @lg:grid-cols-2">
        <Courses label={t("originCoursesHeading")} items={block.originItems} />
        <Courses
          label={t("destinationCoursesHeading")}
          items={block.destinationItems}
        />
      </div>

      <div className="flex flex-col">
        {block.citations.length > 0 ? (
          <Citations citations={block.citations} />
        ) : null}
        <details
          className="group"
          open={noteOpen}
          onToggle={(event) => setNoteOpen(event.currentTarget.open)}
        >
          <summary className={`${SUMMARY} text-sm font-medium`}>
            <Chevron />
            {t("blockNotesLabel", { number })}
          </summary>
          <textarea
            aria-label={t("blockNotesLabel", { number })}
            value={block.notes ?? ""}
            onChange={(event) => onNotes(event.target.value)}
            maxLength={1000}
            disabled={busy}
            className={`mt-1 mb-2 ${TEXTAREA_CLASS}`}
          />
        </details>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-5">
        {motorHref ? (
          <Link href={motorHref} className={TEXT_ACTION}>
            {t("blockOpenMotor")}
          </Link>
        ) : null}
        <button
          type="button"
          onClick={onRemove}
          disabled={busy}
          aria-label={t("removeBlockNamed", { number })}
          className={`${TEXT_ACTION} text-muted-foreground hover:text-foreground`}
        >
          {t("removeBlock")}
        </button>
      </div>
    </article>
  );
}
