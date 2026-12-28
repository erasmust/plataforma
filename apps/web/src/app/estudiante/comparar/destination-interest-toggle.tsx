"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Icon } from "../_home/icons";
import { type SavedItem, useBoard } from "./_explorer/saved-board";

/** Needs a `SavedBoard` around it, which says what happened and undoes it. */
export function DestinationInterestToggle({
  item,
  appearance = "button",
}: {
  item: SavedItem;
  /** «bookmark»: the Explorer's ribbon, named with the destination (M6-10). */
  appearance?: "button" | "bookmark";
}) {
  const t = useTranslations("StudentComparison");
  const board = useBoard();
  const [busy, setBusy] = useState(false);
  const { interestId } = item;

  async function handleClick() {
    setBusy(true);
    await (interestId ? board.remove(item) : board.save(item));
    setBusy(false);
  }

  const label = interestId
    ? busy
      ? t("removingInterest")
      : t("removeInterest")
    : busy
      ? t("addingInterest")
      : t("addInterest");

  if (appearance === "bookmark")
    return (
      <span data-saved={item.id} className="flex flex-col items-center">
        <button
          type="button"
          onClick={handleClick}
          disabled={board.busy(item.id)}
          data-interest=""
          aria-pressed={interestId !== null}
          aria-label={t(
            interestId ? "removeInterestNamed" : "addInterestNamed",
            {
              destination: item.name,
            },
          )}
          className="flex size-11 items-center justify-center rounded-md text-accent-text hover:bg-stone md:h-9 md:w-8 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Icon
            name="bookmark"
            size={19}
            fill={interestId ? "currentColor" : "none"}
          />
        </button>
      </span>
    );

  return (
    <div data-saved={item.id}>
      <Button
        data-interest=""
        type="button"
        size="sm"
        variant="outline"
        className="min-h-11 bg-surface px-3.5 md:pointer-fine:min-h-9"
        onClick={handleClick}
        disabled={board.busy(item.id)}
      >
        {label}
      </Button>
    </div>
  );
}
