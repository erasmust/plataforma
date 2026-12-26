"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState } from "react";

/**
 * Interactions of the student home that do not need the server (M6-04
 * polish). Everything here only adds feedback: the links keep working
 * without JavaScript and the server render stays the source of truth.
 *
 * - Selection: a click on a cell, tab or column header (`data-select`) moves
 *   the highlight and dims the evidence at once (`data-home-pending`), until
 *   the new render arrives with the new URL.
 *   If that render takes the link away, the headline gets the focus.
 * - Linked courses: hovering or focusing a course in the balance, a matrix
 *   row, a cell or an arc of the ring marks the same course everywhere
 *   (`data-hl`), and the column of the cell.
 * - Legend of the ring (`data-link-status`): hovering or focusing a status
 *   marks its courses, and pressing it keeps them marked (`aria-pressed`), so
 *   it also works by touch.
 */

/** If the render never arrives (network error), stop pretending after this. */
const PENDING_LIMIT_MS = 12_000;

function clearMarks(root: HTMLElement, attribute: string) {
  for (const el of root.querySelectorAll(`[${attribute}]`))
    el.removeAttribute(attribute);
}

export function HomeInteractions({
  className = "flex flex-col gap-6",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const t = useTranslations("StudentHome");
  const root = useRef<HTMLDivElement>(null);
  const search = useSearchParams().toString();
  const selected = useRef<HTMLElement | null>(null);
  const [pending, setPending] = useState(false);

  // A new URL means the server render with the new focus is in place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the URL changes
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    el.removeAttribute("data-home-pending");
    clearMarks(el, "data-pending-on");
    // The courses of a status change with the destination.
    for (const key of el.querySelectorAll("[data-link-status]"))
      key.setAttribute("aria-pressed", "false");
    clearMarks(el, "data-hl");
    el.removeAttribute("data-hl-active");
    setPending(false);
    // The link of a destination goes away once it is the one in focus: the
    // keyboard continues from the headline, which now tells about it.
    if (selected.current && !selected.current.isConnected)
      document.getElementById("titular")?.focus({ preventScroll: true });
    selected.current = null;
  }, [search]);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => {
      const el = root.current;
      if (!el) return;
      el.removeAttribute("data-home-pending");
      clearMarks(el, "data-pending-on");
      setPending(false);
    }, PENDING_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [pending]);

  // Delegated listeners: every target is a link or a list item, so this only
  // adds feedback and never replaces what the element does by itself.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const home = el;

    function onClick(event: MouseEvent) {
      const key = (event.target as Element).closest("[data-link-status]");
      if (key) {
        const press = key.getAttribute("aria-pressed") !== "true";
        for (const other of home.querySelectorAll("[data-link-status]"))
          other.setAttribute("aria-pressed", String(press && other === key));
        highlight(null);
        return;
      }
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = (event.target as HTMLElement).closest<HTMLAnchorElement>(
        "a[data-select]",
      );
      if (!link || link.getAttribute("aria-current") === "true") return;
      const target = new URL(link.href, window.location.href);
      if (target.search === window.location.search) return;
      clearMarks(home, "data-pending-on");
      link.setAttribute("data-pending-on", "");
      home.setAttribute("data-home-pending", "");
      selected.current = link;
      setPending(true);
    }

    function highlight(from: EventTarget | null) {
      clearMarks(home, "data-hl");
      const source =
        (from instanceof Element
          ? from.closest<HTMLElement | SVGElement>(
              "[data-link-row], [data-link-status]",
            )
          : null) ??
        home.querySelector<HTMLElement>(
          '[data-link-status][aria-pressed="true"]',
        );
      if (!source) {
        home.removeAttribute("data-hl-active");
        return;
      }
      const { linkRow, linkStatus, col } = source.dataset;
      const rows = linkStatus
        ? [
            ...home.querySelectorAll<HTMLElement>(
              `li[data-course-status="${linkStatus}"]`,
            ),
          ].map((item) => item.dataset.linkRow)
        : [linkRow];
      for (const row of rows)
        for (const item of home.querySelectorAll(`[data-link-row="${row}"]`))
          item.setAttribute("data-hl", "");
      if (col !== undefined)
        for (const head of home.querySelectorAll(`[data-link-col="${col}"]`))
          head.setAttribute("data-hl", "");
      home.setAttribute("data-hl-active", "");
    }

    const over = (e: Event) => highlight(e.target);
    const out = () => highlight(null);
    const focusOut = (e: FocusEvent) =>
      highlight(
        home.contains(e.relatedTarget as Node) ? e.relatedTarget : null,
      );

    home.addEventListener("click", onClick);
    home.addEventListener("pointerover", over);
    home.addEventListener("pointerleave", out);
    home.addEventListener("focusin", over);
    home.addEventListener("focusout", focusOut);
    return () => {
      home.removeEventListener("click", onClick);
      home.removeEventListener("pointerover", over);
      home.removeEventListener("pointerleave", out);
      home.removeEventListener("focusin", over);
      home.removeEventListener("focusout", focusOut);
    };
  }, []);

  return (
    <div ref={root} data-home="" className={className}>
      {pending ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden"
        >
          <div className="home-progress h-full w-full bg-action" />
        </div>
      ) : null}
      <p role="status" className="sr-only">
        {pending ? t("updating") : ""}
      </p>
      {children}
    </div>
  );
}
