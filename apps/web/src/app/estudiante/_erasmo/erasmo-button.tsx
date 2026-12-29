"use client";

import { useTranslations } from "next-intl";
import { Isotipo } from "../../../components/brand/isotipo";
import { cn } from "../../../lib/utils";
import { Icon } from "../_home/icons";
import { askErasmo, hideErasmo, showErasmo, useErasmo } from "./store";
import type { Suggestion } from "./types";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** Opens Erasmo from the bar of a phone or a tablet. */
export function ErasmoBarButton() {
  const t = useTranslations("Erasmo");
  return (
    <button
      type="button"
      aria-label={t("name")}
      title={t("open")}
      aria-haspopup="dialog"
      data-erasmo-opener=""
      onClick={showErasmo}
      className={cn(
        "flex size-11 items-center justify-center rounded-md hover:bg-stone",
        FOCUS,
      )}
    >
      {/* The brand stands beside it, so it has another symbol. */}
      <Icon name="chat" size={18} className="shrink-0" />
    </button>
  );
}

/**
 * Opens Erasmo from the corner of any page on a wide screen; a phone has it in
 * its bar, because the sections are at the bottom. The open column covers it:
 * it stays there, out of the tab order, to get the focus back when it closes.
 */
export function ErasmoFloat() {
  const t = useTranslations("Erasmo");
  const { open } = useErasmo();
  return (
    <button
      type="button"
      aria-label={t("open")}
      aria-expanded={open}
      data-erasmo-opener=""
      tabIndex={open ? -1 : undefined}
      onClick={() => (open ? hideErasmo() : showErasmo())}
      className={cn(
        "fixed right-6 bottom-5 z-20 hidden h-12 items-center gap-2.5 rounded-full border border-border-strong bg-surface pr-5 pl-4 text-[15px] font-semibold text-foreground shadow-[0_6px_20px_rgb(20_24_28/0.14)] transition-colors hover:bg-stone lg:flex print:hidden",
        FOCUS,
      )}
    >
      <Isotipo label="" size={22} />
      {t("name")}
    </button>
  );
}

/** Questions worth asking now, in one line under the bar of the home. */
export function ErasmoChips({ items }: { items: Suggestion[] }) {
  const t = useTranslations("Erasmo");
  return (
    <ul
      aria-label={t("suggestions")}
      className="-mx-1 -mt-2.5 flex gap-2 overflow-x-auto px-1 py-1 [scrollbar-width:none]"
    >
      {items.map((item) => (
        <li key={item.label} className="shrink-0">
          <button
            type="button"
            onClick={() => askErasmo(item.label, item.ask)}
            className={cn(
              "min-h-11 rounded-full border bg-surface px-3.5 text-sm whitespace-nowrap text-ink-2 transition-colors hover:border-border-strong hover:text-foreground md:pointer-fine:min-h-8",
              FOCUS,
            )}
          >
            {item.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
