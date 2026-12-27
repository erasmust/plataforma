"use client";

import { useSearchParams } from "next/navigation";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
} from "react";
import { REVEAL_EVIDENCE_EVENT, takeEvidenceReveal } from "../../_home/reveal";

/**
 * Keyboard of the panels of the Motor's question: arrows, Home and End move
 * between options. Options are plain links to `?bloque=`, so they also work
 * without JavaScript and «Atrás» goes back to the previous result.
 */

const ROW = "[data-block-row]";
export const DETAIL_HEADING_ID = "detalle";

export function BlockList({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    const row = (event.target as HTMLElement).closest<HTMLElement>(ROW);
    if (!row) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW)];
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

  // The option already in view changes nothing: its panel just closes.
  function onClick(event: MouseEvent<HTMLUListElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    const row = (event.target as HTMLElement).closest<HTMLElement>(ROW);
    if (row?.getAttribute("aria-current") !== "true") return;
    event.preventDefault();
    row.closest<HTMLElement>("[popover]")?.hidePopover();
  }

  return (
    <ul
      aria-label={label}
      className={className}
      onKeyDown={onKeyDown}
      onClick={onClick}
    >
      {children}
    </ul>
  );
}

function focusDetail() {
  document.getElementById(DETAIL_HEADING_ID)?.focus();
}

/** A block chosen in the command palette takes the focus to its result. */
export function DetailFocus({ selection }: { selection: string }) {
  const search = useSearchParams().toString();
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the result changes
  useEffect(() => {
    if (takeEvidenceReveal()) focusDetail();
  }, [selection, search]);
  useEffect(() => {
    window.addEventListener(REVEAL_EVIDENCE_EVENT, focusDetail);
    return () => window.removeEventListener(REVEAL_EVIDENCE_EVENT, focusDetail);
  }, []);
  return null;
}
