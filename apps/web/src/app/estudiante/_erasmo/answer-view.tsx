"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/utils";
import { Icon } from "../_home/icons";
import { STATUS_TEXT, StatusIcon } from "../_home/status-icon";
import { askErasmo, type Failure, openGuide } from "./store";
import type {
  About,
  Answer,
  AnswerQuote,
  AnswerRow,
  Suggestion,
} from "./types";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const CHIP = cn(
  "min-h-11 rounded-[8px] border bg-surface px-3 py-2 text-left text-sm text-pretty text-foreground transition-colors hover:border-border-strong hover:bg-soft lg:pointer-fine:min-h-9",
  FOCUS,
);

export type Go = (href: string, reveal?: boolean) => void;

const external = (href: string) => /^https?:/.test(href);

function AnswerLink({
  href,
  reveal = false,
  go,
  className,
  children,
}: {
  href: string;
  reveal?: boolean;
  go: Go;
  className?: string;
  children: ReactNode;
}) {
  const t = useTranslations("Erasmo");
  if (external(href))
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className={className}
      >
        {children}
        <span className="sr-only"> {t("newTab")}</span>
      </a>
    );
  return (
    <Link
      href={href}
      className={className}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        go(href, reveal);
      }}
    >
      {children}
    </Link>
  );
}

function Row({ row, go }: { row: AnswerRow; go: Go }) {
  const body = (
    <>
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0 font-medium wrap-break-word text-foreground">
          {row.label}
        </span>
        {row.status || row.value ? (
          <span className="flex max-w-[60%] shrink-0 flex-col items-end text-right text-[13px] leading-5">
            {row.value ? (
              <span className="text-ink-2 [font-variant-numeric:tabular-nums]">
                {row.value}
              </span>
            ) : null}
            {row.status ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1 font-medium",
                  STATUS_TEXT[row.status],
                )}
              >
                <StatusIcon status={row.status} />
                {row.word}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
      {row.note ? (
        <span className="text-[13px] text-pretty wrap-break-word text-muted-foreground">
          {row.note}
        </span>
      ) : null}
    </>
  );
  const line = "flex flex-col px-3 py-2.5 text-sm";
  return (
    <li>
      {row.href ? (
        <AnswerLink
          href={row.href}
          reveal={row.href.includes("asignatura=")}
          go={go}
          className={cn(
            line,
            "transition-colors hover:bg-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          )}
        >
          {body}
        </AnswerLink>
      ) : (
        <div className={line}>{body}</div>
      )}
    </li>
  );
}

function Quotes({ quotes }: { quotes: AnswerQuote[] }) {
  const t = useTranslations("Erasmo");
  return (
    <details className="group/quotes text-sm">
      <summary
        className={cn(
          "inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-sm font-medium text-accent-text lg:pointer-fine:min-h-7 [&::-webkit-details-marker]:hidden",
          FOCUS,
        )}
      >
        {t("sources", { count: quotes.length })}
        <Icon
          name="chevron"
          size={14}
          className="transition-transform group-open/quotes:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <ul className="mt-1 flex flex-col gap-3">
        {quotes.map((quote, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two sources can say the same; the list never changes.
          <li key={i} className="border-l-2 border-border-strong pl-3">
            <blockquote className="text-pretty wrap-break-word text-ink-quote">
              «{quote.text}»
            </blockquote>
            <p className="text-[13px] text-muted-foreground">{quote.from}</p>
            {quote.href ? (
              <a
                href={quote.href}
                target="_blank"
                rel="noreferrer noopener"
                className={cn(
                  "inline-flex min-h-11 items-center rounded-sm text-[13px] font-medium text-accent-text underline underline-offset-4 lg:pointer-fine:min-h-6",
                  FOCUS,
                )}
              >
                {t("openQuote")}
                <span className="sr-only"> {t("newTab")}</span>
              </a>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function CopyButton({ text }: { text: string }) {
  const t = useTranslations("Erasmo");
  const [state, setState] = useState<"idle" | "copied" | "copyFailed">("idle");
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button
        type="button"
        variant="outline"
        className="min-h-11 bg-surface lg:pointer-fine:min-h-9"
        onClick={async () => {
          setState("idle");
          try {
            await navigator.clipboard.writeText(text);
            setState("copied");
          } catch {
            setState("copyFailed");
          }
        }}
      >
        {t("copy")}
      </Button>
      <span role="status" className="text-sm text-ink-2">
        {state === "idle" ? null : t(state)}
      </span>
    </div>
  );
}

export function Suggestions({ items }: { items: Suggestion[] }) {
  const t = useTranslations("Erasmo");
  if (items.length === 0) return null;
  return (
    <ul aria-label={t("suggestions")} className="flex flex-wrap gap-2">
      {items.map((item) => (
        <li key={item.label}>
          <button
            type="button"
            onClick={() => askErasmo(item.label, item.ask)}
            className={CHIP}
          >
            {item.label}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** What has been understood, always in sight, and the way to put it right. */
function AboutLine({ about, last }: { about: About; last: boolean }) {
  const t = useTranslations("Erasmo");
  return (
    <div className="flex flex-wrap items-center gap-x-3 border-b pb-1.5 text-[13px]">
      <p className="mr-auto min-w-0 font-medium wrap-break-word text-ink-2">
        <span className="sr-only">{t("about")}: </span>
        {about.label}
      </p>
      {last
        ? about.change.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => askErasmo(item.label, item.ask)}
              className={cn(
                "inline-flex min-h-11 items-center rounded-sm font-medium text-accent-text underline underline-offset-4 lg:pointer-fine:min-h-7",
                FOCUS,
              )}
            >
              {item.label}
            </button>
          ))
        : null}
    </div>
  );
}

/** One answer: its text, the facts with their status, quotes and buttons. */
export function AnswerView({
  answer,
  last,
  go,
  guideFailed,
}: {
  answer: Answer;
  /** Only the last answer offers what to ask next. */
  last: boolean;
  go: Go;
  guideFailed: (failure: Failure | null) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      {answer.about ? <AboutLine about={answer.about} last={last} /> : null}
      <div className="flex flex-col gap-2 text-[15px] leading-[1.5] text-pretty wrap-break-word text-foreground">
        {answer.text.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
      {answer.rows?.length ? (
        <ul className="divide-y overflow-hidden rounded-lg border bg-surface">
          {answer.rows.map((row, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two rows can say the same; the list never changes.
            <Row key={i} row={row} go={go} />
          ))}
        </ul>
      ) : null}
      {answer.quotes?.length ? <Quotes quotes={answer.quotes} /> : null}
      {answer.copy ? <CopyButton text={answer.copy} /> : null}
      {answer.actions?.length ? (
        <div className="flex flex-wrap gap-2">
          {answer.actions.map((action) =>
            action.kind === "guide" ? (
              <Button
                key={action.label}
                type="button"
                variant="outline"
                className="h-auto min-h-11 bg-surface py-1.5 text-left whitespace-normal lg:pointer-fine:min-h-9"
                onClick={async () => guideFailed(await openGuide(action.guide))}
              >
                {action.label}
              </Button>
            ) : (
              <Button
                key={action.label}
                asChild
                variant="outline"
                className="h-auto min-h-11 bg-surface py-1.5 text-left whitespace-normal lg:pointer-fine:min-h-9"
              >
                <AnswerLink href={action.href} reveal={action.reveal} go={go}>
                  {action.label}
                </AnswerLink>
              </Button>
            ),
          )}
        </div>
      ) : null}
      {last && answer.choices ? <Suggestions items={answer.choices} /> : null}
    </div>
  );
}
