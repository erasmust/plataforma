"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useState, useTransition } from "react";
import { SUMMARY } from "../../propuestas/proposal-ui";
import { OPTIONS_PARAM } from "./join";

/**
 * What can be changed, folded. Looking for it reads every guide, so the server
 * only does it once it is open: it is asked for in the address, and again when
 * a link or a change left the page without it.
 */
export function BalanceOptions({
  asked,
  label,
  children,
}: {
  /** The page was drawn with them. */
  asked: boolean;
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(asked);
  const [, ask] = useTransition();
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams().toString();
  useEffect(() => {
    if (!open || asked) return;
    const next = new URLSearchParams(params);
    next.set(OPTIONS_PARAM, "1");
    ask(() => router.replace(`${path}?${next}`, { scroll: false }));
  }, [open, asked, params, path, router]);
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="text-sm open:basis-full"
    >
      <summary
        className={`${SUMMARY} inline-flex font-medium text-accent-text underline underline-offset-4`}
      >
        {label}
      </summary>
      {children}
    </details>
  );
}
