"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

/**
 * What the student sees when a page of their area fails to render (for
 * example, the database dropped the connection for a moment): the shell
 * stays, the text says what happened and «Reintentar» renders the page
 * again. The server log has the details under the same code (`digest`);
 * the message itself never reaches the browser in production.
 */
export default function StudentError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const t = useTranslations("StudentError");
  const digest =
    error instanceof Error &&
    "digest" in error &&
    typeof error.digest === "string"
      ? error.digest.trim() || null
      : null;
  return (
    <div
      role="alert"
      className="flex max-w-[60ch] flex-col gap-3 rounded-[14px] border bg-surface px-6 py-5"
    >
      <h1 className="font-display text-[26px] leading-[1.2] font-semibold text-foreground">
        {t("title")}
      </h1>
      <p className="text-sm text-pretty text-ink-2">{t("body")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => retry()}
          className="inline-flex min-h-10 items-center rounded-[9px] bg-action px-4 text-sm font-medium text-on-action hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("retry")}
        </button>
        <Link
          href="/estudiante"
          className="rounded-sm text-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("home")}
        </Link>
      </div>
      {digest ? (
        <p className="font-data text-xs text-muted-foreground">
          {t("code", { digest })}
        </p>
      ) : null}
    </div>
  );
}
