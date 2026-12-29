"use client";

import { type ReactNode, useEffect, useId, useRef } from "react";
import { cn } from "../../../lib/utils";

/** Less than this on its side and the panel takes the whole height. */
const MIN_ROOM = 200;

/**
 * A panel over the page, for the sidebar and the parts of a sentence: native popover, so Escape or a click
 * outside closes it, the focus goes back to its button and it also works
 * inside the modal drawer of phones. The panel takes the focus when it opens,
 * so its text is read and Tab goes on with its links.
 */
export function MenuPopover({
  label,
  title,
  button,
  buttonClassName,
  above = false,
  className,
  closeOn,
  children,
}: {
  label: string;
  /** Tooltip, for the narrow sidebar. */
  title?: string;
  button: ReactNode;
  buttonClassName: string;
  /** Opens upwards, for the buttons at the foot. */
  above?: boolean;
  className?: string;
  /** The panel closes when this changes: its choice is done. */
  closeOn?: string;
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // Only when the choice changes: the panel is native, so it may be open
  // before React arrives, and arriving is not a choice.
  const chosen = useRef(closeOn);
  useEffect(() => {
    if (chosen.current === closeOn) return;
    chosen.current = closeOn;
    if (panel.current?.matches(":popover-open")) panel.current.hidePopover();
  }, [closeOn]);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        popoverTarget={id}
        aria-haspopup="dialog"
        title={title}
        className={buttonClassName}
      >
        {button}
      </button>
      <div
        ref={panel}
        id={id}
        popover="auto"
        role="dialog"
        tabIndex={-1}
        aria-label={label}
        onBeforeToggle={(event) => {
          const box = trigger.current?.getBoundingClientRect();
          if (event.newState !== "open" || !box) return;
          const { style } = event.currentTarget;
          // Wherever the button is, the panel stays inside the window.
          const width = Math.min(
            Number.parseFloat(getComputedStyle(event.currentTarget).width) ||
              290,
            window.innerWidth - 16,
          );
          style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - width - 8))}px`;
          const room = above
            ? box.top - 14
            : window.innerHeight - box.bottom - 14;
          style.top = "auto";
          style.bottom = "auto";
          style.maxHeight = `${room}px`;
          // Little room on that side (zoom, a phone lying down): use it all.
          if (room < MIN_ROOM) {
            style.top = "8px";
            style.maxHeight = `${window.innerHeight - 16}px`;
          } else if (above)
            style.bottom = `${window.innerHeight - box.top + 6}px`;
          else style.top = `${box.bottom + 6}px`;
        }}
        // Tab goes on with the page: the panel does not stay over it.
        onBlur={(event) => {
          const to = event.relatedTarget;
          if (
            to instanceof Node &&
            to !== trigger.current &&
            !event.currentTarget.contains(to) &&
            event.currentTarget.matches(":popover-open")
          )
            event.currentTarget.hidePopover();
        }}
        onToggle={(event) => {
          const { currentTarget } = event;
          // A field inside may already have it.
          if (
            event.newState === "open" &&
            !currentTarget.contains(document.activeElement)
          )
            currentTarget.focus();
        }}
        className={cn(
          "fixed focus:outline-none inset-auto m-0 noscript:inset-0 noscript:m-auto noscript:h-fit noscript:max-h-dvh w-[290px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-[9px] border bg-surface p-1.5 text-left font-sans text-sm leading-normal font-normal tracking-normal text-foreground shadow-[0_16px_44px_rgb(20_24_28/0.18)]",
          className,
        )}
      >
        {typeof children === "function"
          ? children(() => panel.current?.hidePopover())
          : children}
      </div>
    </>
  );
}
