"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { Button } from "../../../components/ui/button";

/** Last look at a decision that this screen cannot undo. */
export function Confirmation({
  id,
  title,
  help,
  entries,
  confirmLabel,
  destructive = false,
  onConfirm,
  onCancel,
}: {
  id: string;
  title: string;
  help: string;
  entries: { label: string; values: string[] }[];
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("ReviewQueue");
  const ref = useRef<HTMLFieldSetElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <fieldset
      ref={ref}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-help`}
      className="min-w-0 space-y-3 rounded-md border p-4 focus:outline-2 focus:outline-offset-2 focus:outline-ring"
    >
      <h3 id={`${id}-title`} className="text-lg font-semibold">
        {title}
      </h3>
      <dl className="space-y-2 text-sm">
        {entries.map(({ label, values }) => (
          <div key={label}>
            <dt className="font-medium">{label}</dt>
            {values.map((value) => (
              <dd key={value} className="break-words whitespace-pre-wrap">
                {value}
              </dd>
            ))}
          </div>
        ))}
      </dl>
      <p id={`${id}-help`} className="text-sm">
        {help}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={destructive ? "destructive" : "default"}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("backToEdit")}
        </Button>
      </div>
    </fieldset>
  );
}
