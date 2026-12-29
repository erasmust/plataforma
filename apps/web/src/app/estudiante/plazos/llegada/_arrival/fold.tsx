import type { ReactNode } from "react";
import { Chevron } from "../../../propuestas/_frame/chevron";

/**
 * A section that is only read when it is needed. Its line already says the
 * most useful thing inside. It is open on paper and where scripts do not run.
 */
export function Fold({
  id,
  title,
  line,
  children,
}: {
  id: string;
  title: string;
  line: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={`${id}-titulo`}
      className="border-b first:border-t"
    >
      <details className="group/fold print:details-content:[content-visibility:visible] noscript:details-content:[content-visibility:visible]">
        <summary
          id={id}
          className="flex scroll-mt-4 cursor-pointer list-none items-start gap-2.5 rounded-sm py-3 hover:bg-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
        >
          <span className="mt-1.5 group-open/fold:rotate-90 motion-safe:transition-transform">
            <Chevron />
          </span>
          <span className="min-w-0">
            <h2
              id={`${id}-titulo`}
              className="font-display text-lg leading-tight font-semibold tracking-[-0.02em] text-balance"
            >
              {title}
            </h2>
            <span className="mt-0.5 block text-pretty text-muted-foreground">
              {line}
            </span>
          </span>
        </summary>
        <div className="flex flex-col gap-5 pt-1 pb-7 sm:pl-6.5">
          {children}
        </div>
      </details>
    </section>
  );
}
