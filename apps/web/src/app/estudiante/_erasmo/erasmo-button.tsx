"use client";

import { useTranslations } from "next-intl";
import { Isotipo } from "../../../components/brand/isotipo";
import { cn } from "../../../lib/utils";
import { Icon } from "../_home/icons";
import { askErasmo, hideErasmo, showErasmo, useErasmo } from "./store";
import type { Suggestion } from "./types";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** Opens Erasmo from the foot of the menu, or from the bar of a phone. */
export function ErasmoButton({
  className,
  look,
  onOpen,
}: {
  className?: string;
  /** Row of the menu, only its symbol in the narrow one, or the phone bar. */
  look: "row" | "slim" | "bar";
  /** Closes the menu it is in, on a phone. */
  onOpen?: () => void;
}) {
  const t = useTranslations("Erasmo");
  const { open } = useErasmo();
  return (
    <button
      type="button"
      aria-label={look === "bar" ? t("name") : t("open")}
      title={look === "row" ? undefined : t("open")}
      {...(look === "bar"
        ? { "aria-haspopup": "dialog" as const }
        : { "aria-expanded": open })}
      onClick={() => {
        onOpen?.();
        if (open) hideErasmo();
        else showErasmo();
      }}
      className={cn(
        look === "bar" &&
          "flex size-11 items-center justify-center rounded-md hover:bg-stone",
        FOCUS,
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="flex w-[18px] shrink-0 justify-center"
      >
        {look === "bar" ? (
          // In the bar of a phone the brand stands beside it, without words.
          <Icon name="chat" size={18} className="shrink-0" />
        ) : (
          <Isotipo label="" size={20} />
        )}
      </span>
      {look === "row" ? <span className="grow">{t("name")}</span> : null}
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
