"use client";

import { type ReactNode, useEffect, useRef } from "react";

/** Takes the focus: the form that led here has been closed or emptied. */
export function OutcomeNotice({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    // The previous outcome must not contradict a new error.
    <p
      ref={ref}
      tabIndex={-1}
      role="status"
      className="rounded-md border bg-muted p-3 focus:outline-2 focus:outline-offset-2 focus:outline-ring group-has-[[role=alert]]:hidden"
    >
      {children}
    </p>
  );
}
