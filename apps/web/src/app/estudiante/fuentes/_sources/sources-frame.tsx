import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "../../../../components/ui/button";

export const LINK =
  "rounded-sm underline decoration-border-strong underline-offset-4 hover:text-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * A list on the left and one sheet to read. On a phone they are two views:
 * the list, and the sheet once one is chosen, with the way back.
 */
export function SourcesFrame({
  title,
  lead,
  list,
  asked,
  back,
  children,
}: {
  title: string;
  lead?: string;
  list: ReactNode;
  asked: boolean;
  back: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <div className="min-h-[calc(100dvh-52px)] lg:grid lg:min-h-dvh lg:grid-cols-[272px_minmax(0,1fr)]">
      <div
        className={`bg-surface px-4 pt-5 pb-28 sm:px-7 lg:block lg:border-r lg:px-3 lg:pt-7 lg:pb-8 ${asked ? "max-lg:hidden" : "max-lg:min-h-[calc(100dvh-52px)]"}`}
      >
        <div className="lg:sticky lg:top-7 lg:max-h-[calc(100dvh-56px)] lg:overflow-y-auto">
          <h1 className="font-display text-2xl leading-[1.2] font-semibold tracking-[-0.03em] lg:px-2.5">
            {title}
          </h1>
          {lead ? (
            <p className="mt-1 text-sm text-pretty text-muted-foreground lg:px-2.5">
              {lead}
            </p>
          ) : null}
          {list}
        </div>
      </div>
      <div
        className={`min-w-0 px-4 pt-4 pb-28 sm:px-7 lg:block lg:px-9 lg:pt-8 lg:pb-24 ${asked ? "" : "max-lg:hidden"}`}
      >
        <Link
          href={back.href}
          className={`mb-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-accent-text lg:hidden ${LINK}`}
        >
          <span aria-hidden="true">←</span> {back.label}
        </Link>
        {/* The title of the page is in the list, which is not here now. */}
        {asked ? <h1 className="sr-only lg:hidden">{title}</h1> : null}
        {children}
      </div>
    </div>
  );
}

/** One entry of the list, with what it is about below. */
export function ListEntry({
  href,
  current,
  title,
  detail,
  mark,
  muted = false,
}: {
  href: string;
  current: boolean;
  title: string;
  detail: ReactNode;
  mark?: ReactNode;
  muted?: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={current ? "true" : undefined}
      className="flex min-h-[52px] items-center justify-between gap-3 rounded-[7px] px-2.5 py-1.5 hover:bg-stone focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring lg:aria-current:bg-accent-soft max-lg:-mx-2.5"
    >
      <span className="flex min-w-0 flex-col leading-[1.35]">
        <span
          className={`text-sm font-medium wrap-break-word ${muted ? "text-muted-foreground line-through" : "text-foreground"}`}
        >
          {title}
        </span>
        <span className="text-[13px] wrap-break-word text-muted-foreground">
          {detail}
        </span>
      </span>
      {mark}
    </Link>
  );
}

export const SHEET =
  "rounded-[4px] bg-surface px-5 py-7 shadow-[0_0_0_1px_var(--border),0_12px_40px_rgb(14_24_30/0.08)] sm:px-9 lg:px-[52px] lg:py-11";

export function SourcesEmpty({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action: { href: string; label: string };
}) {
  return (
    <div className="min-h-[calc(100dvh-52px)] bg-surface px-4 pt-5 pb-28 sm:px-7 lg:min-h-dvh lg:px-9 lg:pt-7">
      <h1 className="font-display text-2xl leading-[1.15] font-semibold tracking-[-0.03em] lg:text-[26px]">
        {title}
      </h1>
      <p className="mt-2 max-w-[62ch] text-pretty text-muted-foreground">
        {body}
      </p>
      <Button asChild className="mt-6">
        <Link href={action.href}>{action.label}</Link>
      </Button>
    </div>
  );
}
