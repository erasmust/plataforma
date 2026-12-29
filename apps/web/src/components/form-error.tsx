"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";

export type FormErrors = {
  /** Message that opens the summary. */
  summary: string;
  /** Where to fix it, when that is on another page. */
  link?: { href: string; label: string };
  /** Per-field messages, shown in the summary and next to each field. */
  fields?: Record<string, string>;
};

/**
 * Error summary of a form. It is announced (`role="alert"`) and takes focus
 * whenever a new error is set, so keyboard and screen reader users land on it.
 * `errors` must be a new object for each failed submission.
 */
export function FormErrorSummary({
  errors,
  id,
}: {
  errors: FormErrors | null;
  id: string;
}) {
  const t = useTranslations("FormErrors");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (errors) ref.current?.focus();
  }, [errors]);

  if (!errors) return null;
  const fieldMessages = Object.entries(errors.fields ?? {});
  return (
    <Alert
      ref={ref}
      id={id}
      role="alert"
      tabIndex={-1}
      variant="destructive"
      className="focus:outline-2 focus:outline-offset-2 focus:outline-ring"
    >
      <AlertTitle as="h2">{t("title")}</AlertTitle>
      <AlertDescription>
        <p>{errors.summary}</p>
        {errors.link ? (
          <Link
            href={errors.link.href}
            className="inline-flex min-h-11 items-center underline underline-offset-4 md:pointer-fine:min-h-6"
          >
            {errors.link.label}
          </Link>
        ) : null}
        {fieldMessages.length > 0 && (
          <ul className="mt-2 list-disc pl-5">
            {fieldMessages.map(([field, message]) => (
              <li key={field}>
                <a href={`#${field}`} className="underline">
                  {message}
                </a>
              </li>
            ))}
          </ul>
        )}
      </AlertDescription>
    </Alert>
  );
}

/** Text of a field error, linked to its input through `aria-describedby`. */
export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-sm text-destructive">
      {message}
    </p>
  );
}
