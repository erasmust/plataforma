"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { takeEarlyClick } from "./early-click";
import { REVEAL_EVIDENCE_EVENT, takeEvidenceReveal } from "./reveal";

const EVIDENCE_HEADING = "evidencia";

function focusEvidenceHeading(id: string = EVIDENCE_HEADING) {
  document.getElementById(id)?.focus();
}

/** Below Tailwind's `md`. */
const PHONE = "(width < 48rem)";
/** With less, a column of 460 px cuts the table beside it. */
const NO_COLUMN = "(width < 90rem)";

/** How far the sheet has to be dragged down before it closes. */
const DRAG_TO_CLOSE_PX = 90;

/** False on the server and until hydration: the evidence starts inline. */
function useSheet(always: boolean, below: string) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const query = window.matchMedia(below);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    [below],
  );
  return useSyncExternalStore(
    subscribe,
    () => always || window.matchMedia(below).matches,
    () => false,
  );
}

/**
 * The evidence of the selected course. Beside the list on wide screens or,
 * with `drawer` (the home), a panel over the right side; on a phone, a sheet (native modal dialog: focus stays inside, Escape and
 * the backdrop close it, and focus goes back to the course). The sheet opens
 * as soon as a course of the list (`data-sheet`) is tapped and shows a
 * placeholder until the new render arrives. Without JavaScript the evidence
 * stays inline under the list and the links jump to it.
 */
export function EvidenceRegion({
  selection,
  className,
  innerClassName,
  headingId = EVIDENCE_HEADING,
  landmark = "aside",
  escapeTo,
  drawer = false,
  panel = false,
  empty = false,
  children,
}: {
  /** Changes whenever another cell is selected. */
  selection: string;
  className?: string;
  /** Layout of the content, which settles in again for every new selection. */
  innerClassName?: string;
  /** Heading that names the region and takes the focus (the Motor reuses it). */
  headingId?: string;
  landmark?: "aside" | "section";
  /** Element that gets the focus back on Escape: the current cell or row. */
  escapeTo?: string;
  /** Never inline once the page is hydrated: a side panel on wide screens. */
  drawer?: boolean;
  /** A column at the right edge that stays in view; the sheet when it does not fit. */
  panel?: boolean;
  /** Nothing selected: only the sheet waits, closed. */
  empty?: boolean;
  children: ReactNode;
}) {
  const t = useTranslations("StudentHomeEvidence");
  const below = panel ? NO_COLUMN : PHONE;
  const phone = useSheet(drawer, below);
  const search = useSearchParams().toString();
  const sheet = useRef<HTMLDialogElement>(null);
  // The content moves when the selection changes, never on the first paint.
  const [shown, setShown] = useState({ selection, changed: false });
  if (shown.selection !== selection) setShown({ selection, changed: true });
  const settle = shown.changed ? "home-settle" : "";

  // Shows the evidence asked for from elsewhere (the palette): the
  // sheet when there is one, the focus on the heading when it is inline.
  const reveal = useRef(() => {});
  reveal.current = () => {
    if (phone) {
      if (sheet.current && !sheet.current.open) sheet.current.showModal();
    } else {
      document.getElementById(headingId)?.scrollIntoView({ block: "nearest" });
      focusEvidenceHeading(headingId);
    }
  };

  // Runs when the selected cell or the URL changes: the palette may name
  // the cell already in view with an explicit URL (same selection).
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on those changes only
  useEffect(() => {
    if (takeEvidenceReveal()) reveal.current();
  }, [selection, search]);

  useEffect(() => {
    const onReveal = () => reveal.current();
    window.addEventListener(REVEAL_EVIDENCE_EVENT, onReveal);
    return () => window.removeEventListener(REVEAL_EVIDENCE_EVENT, onReveal);
  }, []);

  // «Atrás» takes the selection away: a sheet with nothing in it closes. While
  // the first one loads it is also empty, but it never had a selection.
  const wasEmpty = useRef(empty);
  useEffect(() => {
    if (empty && !wasEmpty.current) sheet.current?.close();
    wasEmpty.current = empty;
  }, [empty]);

  // The link that opened the sheet may have gone with the previous view.
  function onSheetClose() {
    if (!escapeTo || document.activeElement !== document.body) return;
    document.querySelector<HTMLElement>(escapeTo)?.focus();
  }

  useEffect(() => {
    if (!phone) return;
    const dialog = sheet.current;
    if (!dialog) return;
    // Capture phase: before the link navigates, so the current course can
    // open the sheet without asking the server for the same page again.
    function onClick(event: MouseEvent) {
      if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = (event.target as HTMLElement).closest("a[data-sheet]");
      if (!link || !dialog) return;
      if (link.getAttribute("aria-current") === "true") event.preventDefault();
      if (!dialog.open) dialog.showModal();
    }
    // A tap on the backdrop lands on the dialog itself, never on its content.
    function onBackdrop(event: MouseEvent) {
      if (event.target === dialog) dialog?.close();
    }
    // Dragging the top bar down closes the sheet past a short distance.
    const bar = dialog.querySelector<HTMLElement>(".home-sheet-bar");
    let startY: number | null = null;
    function onDown(event: PointerEvent) {
      if ((event.target as HTMLElement).closest("button")) return;
      if (!window.matchMedia(PHONE).matches) return;
      startY = event.clientY;
      bar?.setPointerCapture(event.pointerId);
      dialog?.style.setProperty("transition", "none");
    }
    function onMove(event: PointerEvent) {
      if (startY === null || !dialog) return;
      const dy = Math.max(0, event.clientY - startY);
      dialog.style.transform = `translateY(${dy}px)`;
    }
    function onUp(event: PointerEvent) {
      if (startY === null || !dialog) return;
      const dy = event.clientY - startY;
      startY = null;
      dialog.style.removeProperty("transition");
      dialog.style.removeProperty("transform");
      if (dy > DRAG_TO_CLOSE_PX) dialog.close();
    }
    document.addEventListener("click", onClick, true);
    dialog.addEventListener("click", onBackdrop);
    bar?.addEventListener("pointerdown", onDown);
    bar?.addEventListener("pointermove", onMove);
    bar?.addEventListener("pointerup", onUp);
    bar?.addEventListener("pointercancel", onUp);
    return () => {
      document.removeEventListener("click", onClick, true);
      dialog.removeEventListener("click", onBackdrop);
      bar?.removeEventListener("pointerdown", onDown);
      bar?.removeEventListener("pointermove", onMove);
      bar?.removeEventListener("pointerup", onUp);
      bar?.removeEventListener("pointercancel", onUp);
    };
  }, [phone]);

  // After the listener above: from here on it answers every click.
  useEffect(() => {
    // Right after hydration it is still inline: wait for the sheet.
    if (phone !== (drawer || window.matchMedia(below).matches)) return;
    if (takeEarlyClick() && phone && !sheet.current?.open)
      sheet.current?.showModal();
    window.evidenceReady = true;
    return () => {
      window.evidenceReady = false;
    };
  }, [phone, drawer, below]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || !escapeTo) return;
    const cell = document.querySelector<HTMLElement>(escapeTo);
    if (cell && cell.offsetParent !== null) {
      event.preventDefault();
      cell.focus();
    }
  }

  if (phone)
    return (
      <dialog
        ref={sheet}
        aria-labelledby={headingId}
        onClose={onSheetClose}
        className={`home-sheet ${drawer || panel ? "home-sheet-drawer" : ""}`}
      >
        <div className="home-sheet-bar">
          <span aria-hidden="true" className="home-sheet-grip" />
          <button
            type="button"
            onClick={() => sheet.current?.close()}
            className="inline-flex size-11 items-center justify-center rounded-full text-muted-foreground hover:bg-stone hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            >
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
            <span className="sr-only">{t("closeSheet")}</span>
          </button>
        </div>
        <div className="home-sheet-loading flex-col gap-3 px-[22px] pb-8">
          <p className="text-[13px] text-muted-foreground">
            {t("loadingSheet")}
          </p>
          <div className="h-5 w-3/4 rounded-sm bg-stone motion-safe:animate-pulse" />
          <div className="h-16 rounded-md bg-stone motion-safe:animate-pulse" />
          <div className="h-16 rounded-md bg-stone motion-safe:animate-pulse" />
        </div>
        <div
          key={selection}
          className={`${settle} home-sheet-body px-[22px] pb-8 ${innerClassName ?? ""}`}
        >
          {children}
        </div>
      </dialog>
    );

  if (empty) return null;
  const Landmark = landmark;
  return (
    <Landmark
      aria-labelledby={headingId}
      className={`home-evidence-inline ${drawer ? "home-evidence-drawer" : ""} ${panel ? "home-evidence-panel" : ""} ${className ?? ""}`}
      onKeyDown={onKeyDown}
    >
      <div key={selection} className={`${settle} ${innerClassName ?? ""}`}>
        {children}
      </div>
    </Landmark>
  );
}
