"use client";

import { type KeyboardEvent, type ReactNode, useEffect } from "react";

/**
 * Keyboard of the Motor's block list (ficha, section 3): arrows, Home and End
 * move between rows; Enter opens a row and takes focus to its detail, and on
 * the row already open it jumps straight there. Rows are plain links to
 * `?bloque=`, so the list also works without JavaScript and «Atrás» goes back
 * to the previous block.
 */

const ROW = "[data-block-row]";
export const DETAIL_HEADING_ID = "detalle";

let focusDetailOnRender = false;

function focusDetail() {
  document.getElementById(DETAIL_HEADING_ID)?.focus();
}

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
    if (event.key === "Enter") {
      if (row.getAttribute("aria-current") === "true") {
        // On mobile, let Enter click the Explorer link. EvidenceRegion opens
        // the sheet and prevents another navigation to the current destination.
        if (
          row.hasAttribute("data-destination-row") &&
          document.getElementById(DETAIL_HEADING_ID)?.closest("dialog")
        )
          return;
        event.preventDefault();
        focusDetail();
      } else {
        focusDetailOnRender = true;
      }
      return;
    }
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

  return (
    <ul aria-label={label} className={className} onKeyDown={onKeyDown}>
      {children}
    </ul>
  );
}

/** After Enter on another row, focus its detail once it has rendered. */
export function DetailFocus({ selection }: { selection: string }) {
  useEffect(() => {
    if (!selection || !focusDetailOnRender) return;
    focusDetailOnRender = false;
    focusDetail();
  }, [selection]);
  return null;
}
