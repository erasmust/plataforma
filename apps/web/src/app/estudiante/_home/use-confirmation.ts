"use client";

import { useEffect, useRef, useState } from "react";

/** The last heading in view before an element, to go on reading from there. */
function headingBefore(element: HTMLElement): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")]
    .filter(
      (heading) =>
        heading.compareDocumentPosition(element) &
          Node.DOCUMENT_POSITION_FOLLOWING && heading.checkVisibility(),
    )
    .at(-1);
}

/**
 * A question about the draft as it was when it was asked: `current` names the
 * draft in view (its revision). If the page brings another one, the question
 * is dropped instead of being answered about something else, so what is done
 * on `asking` is always about the draft the student was asked about.
 *
 * When the question goes away and takes the focus with it, the focus returns
 * to the button that opened it (`openerRef`) or, if that is gone too, to the
 * heading before it. `areaRef` holds both, the question and its button.
 */
export function useConfirmation(current: string | number) {
  const [asked, setAsked] = useState<string | number | null>(null);
  const asking = asked === current;
  const area = useRef<HTMLElement | null>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  // The question went away with the focus, which has not been given back yet.
  const owed = useRef(false);

  useEffect(() => {
    if (!asking) return;
    // A button that disappears or is disabled leaves the focus on the body, so
    // what counts is where the student last put it.
    let here =
      document.activeElement === document.body ||
      area.current?.contains(document.activeElement) === true;
    const follow = (event: FocusEvent) => {
      here = area.current?.contains(event.target as Node) === true;
    };
    document.addEventListener("focusin", follow);
    return () => {
      document.removeEventListener("focusin", follow);
      owed.current = here;
    };
  }, [asking]);

  // After every render: the button can still be disabled in the first one.
  useEffect(() => {
    if (!owed.current) return;
    // The student has gone on, or has left the page.
    if (document.activeElement !== document.body || !area.current) {
      owed.current = false;
      return;
    }
    if (openerRef.current?.disabled) return;
    owed.current = false;
    if (openerRef.current) {
      openerRef.current.focus({ preventScroll: true });
      return;
    }
    const heading = headingBefore(area.current);
    if (!heading) return;
    if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  });

  return {
    asking,
    dropped: asked !== null && !asking,
    ask: () => setAsked(current),
    close: () => setAsked(null),
    areaRef: (element: HTMLElement | null) => {
      area.current = element;
    },
    openerRef,
  };
}
