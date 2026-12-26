"use client";

import { type ReactNode, useId, useRef } from "react";
import { cn } from "../../../lib/utils";

/** Less than this on its side and the panel takes the whole height. */
const MIN_ROOM = 200;

/**
 * A panel of the sidebar over the page: native popover, so Escape or a click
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
  children: (close: () => void) => ReactNode;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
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
          style.left = `${Math.max(8, box.left)}px`;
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
        onToggle={(event) => {
          if (event.newState === "open") event.currentTarget.focus();
        }}
        className={cn(
          "fixed focus:outline-none inset-auto m-0 w-[290px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-[9px] border bg-surface p-1.5 text-foreground shadow-[0_16px_44px_rgb(20_24_28/0.18)]",
          className,
        )}
      >
        {children(() => panel.current?.hidePopover())}
      </div>
    </>
  );
}
