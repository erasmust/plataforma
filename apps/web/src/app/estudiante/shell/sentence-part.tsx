import type { ReactNode } from "react";
import { Icon } from "../_home/icons";
import { MenuPopover } from "./menu-popover";

/**
 * A part of the sentence of a page that can be changed: underlined text that
 * opens a panel with the options (M6-25).
 */
export function SentencePart({
  label,
  set = true,
  value,
  closeOn,
  className,
  children,
}: {
  /** Name of the panel. */
  label: string;
  /** False while the part does not narrow anything. */
  set?: boolean;
  value: string;
  closeOn?: string;
  /** Of the panel. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <MenuPopover
      label={label}
      closeOn={closeOn}
      className={className}
      // On a phone the target is taller than the line, which keeps its height.
      buttonClassName={`group/part -my-1.5 inline cursor-pointer py-1.5 text-left font-semibold ${set ? "text-accent-text" : "text-muted-foreground"} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`}
      button={
        <span
          className={`inline-block border-b-[1.5px] transition-colors group-hover/part:bg-tint ${set ? "border-accent-text" : "border-border-strong"}`}
        >
          {value}
          <span aria-hidden="true" className="whitespace-nowrap">
            {"\u2060"}
            <Icon
              name="chevron"
              size={16}
              strokeWidth={2}
              className="ml-0.5 inline align-[-2px]"
            />
          </span>
        </span>
      }
    >
      {children}
    </MenuPopover>
  );
}
