import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

export function AuthLink({ className, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link
      {...props}
      className={cn(
        "inline-flex min-h-11 min-w-11 items-center rounded-sm font-bold text-accent-text underline underline-offset-4 transition-colors hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        className,
      )}
    />
  );
}
