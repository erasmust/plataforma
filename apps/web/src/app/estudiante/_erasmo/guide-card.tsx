"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/utils";
import { Icon } from "../_home/icons";
import { closeGuide } from "./store";
import type { Guide, GuideStep } from "./types";

/** The steps of a guide, ticked by the state and not by the clicks. */
export function GuideCard({
  guide,
  downloaded,
  lost,
  onShow,
}: {
  guide: Guide;
  downloaded: boolean;
  lost: boolean;
  onShow: (step: GuideStep) => void;
}) {
  const t = useTranslations("Erasmo");
  const id = useId();
  const steps = guide.steps.map((step) =>
    step.key === "pdf" && downloaded ? { ...step, done: true } : step,
  );
  const done = steps.filter((step) => step.done).length;
  const current = steps.find((step) => !step.done);
  return (
    <section
      aria-labelledby={id}
      data-erasmo-guide=""
      className="shrink-0 border-t bg-surface px-4 pt-2 pb-3"
    >
      <div className="flex items-center gap-2">
        <h3 id={id} className="min-w-0 grow text-sm font-semibold">
          {guide.title}
        </h3>
        <span className="text-[13px] text-muted-foreground">
          {t("progress", { done, total: steps.length })}
        </span>
        <button
          type="button"
          onClick={closeGuide}
          className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-stone hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:pointer-fine:size-9"
        >
          <Icon name="close" size={16} />
          <span className="sr-only">{t("closeGuide")}</span>
        </button>
      </div>
      <ol className="flex flex-col">
        {steps.map((step) => (
          <li
            key={step.key}
            aria-current={step === current ? "step" : undefined}
            className={cn(
              "flex min-h-9 items-center gap-2.5 text-sm",
              // On a phone only what to do now: the answer needs the room.
              current && step !== current && "max-lg:hidden",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-full border",
                step.done
                  ? "border-transparent bg-accent-soft text-accent-text"
                  : step === current
                    ? "border-accent-text"
                    : "border-border-strong",
              )}
            >
              {step.done ? <Icon name="check" size={13} /> : null}
            </span>
            <span
              className={cn(
                "min-w-0 grow text-pretty",
                step.done
                  ? "text-muted-foreground"
                  : step === current && "font-semibold",
              )}
            >
              {step.label}
              {step.done ? (
                <span className="sr-only"> ({t("stepDone")})</span>
              ) : null}
            </span>
            {step === current ? (
              <Button
                type="button"
                className="min-h-11 shrink-0 px-3 lg:pointer-fine:min-h-8"
                onClick={() => onShow(step)}
              >
                {t("show")}
              </Button>
            ) : null}
          </li>
        ))}
      </ol>
      <p role="status" className="text-sm text-pretty text-ink-2 empty:hidden">
        {lost ? t("notHere") : current ? null : t("allDone")}
      </p>
    </section>
  );
}
