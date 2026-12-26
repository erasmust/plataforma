"use client";

import Link from "next/link";
import { type ComponentProps, type ReactNode, useEffect, useRef } from "react";
import { DETAIL_HEADING_ID } from "../../analisis/_motor/block-list-keys";

/**
 * Keyboard and focus of the Explorer (M6-20). Rows and links are plain
 * anchors, so without JavaScript everything still works.
 */

const ROW = "a[data-destination-row]";

function revealDetail(how: "focus" | "scroll") {
  const heading = document.getElementById(DETAIL_HEADING_ID);
  if (!heading) return;
  if (how === "focus") {
    heading.focus();
    return;
  }
  // On a phone the detail is a sheet that opens by itself.
  if (heading.closest("dialog")) return;
  const { top } = heading.getBoundingClientRect();
  if (top >= 0 && top < window.innerHeight * 0.6) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  heading.scrollIntoView({
    block: "start",
    behavior: still ? "auto" : "smooth",
  });
}

/**
 * The table and the list of destinations share one keyboard: arrows, Home
 * and End move between destinations; Enter opens one and takes the focus to
 * its detail, also when it is the one already open. A click brings the
 * detail into view.
 */
export function DestinationRows({
  selection,
  className,
  children,
}: {
  /** Destination in detail. */
  selection: string | null;
  className?: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const onRender = useRef<"focus" | "scroll" | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when another destination is rendered
  useEffect(() => {
    const how = onRender.current;
    onRender.current = null;
    if (how) revealDetail(how);
  }, [selection]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const rowOf = (event: Event) =>
      (event.target as HTMLElement).closest<HTMLElement>(ROW);
    const isCurrent = (row: HTMLElement) =>
      row.getAttribute("aria-current") === "true";

    function onKeyDown(event: KeyboardEvent) {
      const row = rowOf(event);
      if (!row || !el) return;
      if (event.key === "Enter") {
        if (!isCurrent(row)) {
          onRender.current = "focus";
          return;
        }
        // On a phone the click opens the sheet (EvidenceRegion) and does not
        // navigate again.
        if (document.getElementById(DETAIL_HEADING_ID)?.closest("dialog"))
          return;
        event.preventDefault();
        revealDetail("focus");
        return;
      }
      const rows = [...el.querySelectorAll<HTMLElement>(ROW)];
      const at = rows.indexOf(row);
      const next =
        event.key === "ArrowDown"
          ? rows[at + 1]
          : event.key === "ArrowUp"
            ? rows[at - 1]
            : event.key === "Home"
              ? rows[0]
              : event.key === "End"
                ? rows.at(-1)
                : undefined;
      if (!next) return;
      event.preventDefault();
      next.focus();
    }

    function onClick(event: MouseEvent) {
      const row = rowOf(event);
      // `detail` is 0 for the click of the Enter key, handled above.
      if (
        !row ||
        event.detail === 0 ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      if (isCurrent(row)) revealDetail("scroll");
      else onRender.current = "scroll";
    }

    el.addEventListener("keydown", onKeyDown);
    el.addEventListener("click", onClick);
    return () => {
      el.removeEventListener("keydown", onKeyDown);
      el.removeEventListener("click", onClick);
    };
  }, []);

  return (
    <div ref={root} className={className}>
      {children}
    </div>
  );
}

let focusTitleOnRender = false;

/**
 * Link that changes the view or disappears when used: focus follows to the
 * title of the next view, or at once to the element `focus` names.
 */
export function ViewLink({
  focus,
  ...props
}: ComponentProps<typeof Link> & { focus?: string }) {
  return (
    <Link
      {...props}
      onClick={(event) => {
        // A new tab leaves this one as it was.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        if (focus)
          document.getElementById(focus)?.focus({ preventScroll: true });
        else focusTitleOnRender = true;
      }}
    />
  );
}

/** `view` names what is on screen: a new one can take the focus. */
export function ViewTitle({
  view,
  children,
}: {
  view: string;
  children: ReactNode;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per view
  useEffect(() => {
    if (!focusTitleOnRender) return;
    focusTitleOnRender = false;
    title.current?.focus();
  }, [view]);
  return (
    <h1
      ref={title}
      tabIndex={-1}
      className="font-display text-display font-semibold text-balance text-foreground focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
    >
      {children}
    </h1>
  );
}
