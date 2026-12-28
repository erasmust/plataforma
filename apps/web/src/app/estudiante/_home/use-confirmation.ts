"use client";

import { useState } from "react";

/**
 * A question about the draft as it was when it was asked: `current` names the
 * draft in view (its revision). If the page brings another one, the question
 * is dropped instead of being answered about something else, so what is done
 * on `asking` is always about the draft the student was asked about.
 */
export function useConfirmation(current: string | number) {
  const [asked, setAsked] = useState<string | number | null>(null);
  return {
    asking: asked === current,
    dropped: asked !== null && asked !== current,
    ask: () => setAsked(current),
    close: () => setAsked(null),
  };
}
