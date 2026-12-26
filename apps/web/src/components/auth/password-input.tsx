"use client";

import { useTranslations } from "next-intl";
import { type ComponentProps, useState } from "react";
import { cn } from "../../lib/utils";
import { Input } from "../ui/input";

/** Password field that can show what is typed, to check it before sending. */
export function PasswordInput({
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, "type">) {
  const t = useTranslations("PasswordInput");
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input
        {...props}
        type={visible ? "text" : "password"}
        autoCapitalize="none"
        spellCheck={false}
        className={cn("pr-24", className)}
      />
      <button
        type="button"
        onClick={() => setVisible((value) => !value)}
        className="absolute inset-y-0.5 right-0.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded-sm px-3 text-sm font-bold text-accent-text transition-colors hover:bg-accent-soft active:bg-tint focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
      >
        {t.rich(visible ? "hide" : "show", {
          what: (chunks) => <span className="sr-only">{chunks}</span>,
        })}
      </button>
    </div>
  );
}
