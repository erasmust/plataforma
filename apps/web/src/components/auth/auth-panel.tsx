"use client";

import { type ReactNode, useEffect, useRef } from "react";

/** Heading, context and content of one access step. */
export function AuthPanel({
  title,
  description,
  focusTitle = false,
  children,
}: {
  title: string;
  description?: string;
  /** For a step that replaces the form: its focused control is gone. */
  focusTitle?: boolean;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusTitle) heading.current?.focus();
  }, [focusTitle]);
  return (
    <div className="auth-panel-enter flex flex-col gap-6 sm:gap-8">
      <div className="flex flex-col gap-2.5 sm:gap-3">
        <h1
          ref={heading}
          tabIndex={focusTitle ? -1 : undefined}
          className="max-w-[13em] font-display text-[30px] leading-[1.12] font-semibold tracking-[-0.035em] text-balance text-foreground lg:text-[44px] focus:outline-none"
        >
          {title}
        </h1>
        {description ? (
          <p className="text-base text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {children}
    </div>
  );
}
