"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import { hideErasmo, pointAt, showErasmo, spotLost, useErasmo } from "./store";

/** The page of the step may still be loading its data. */
const WAIT_MS = 8_000;
const EDGE = 8;

type Box = { left: number; top: number; width: number; height: number };

function find(selector: string): HTMLElement | null {
  for (const one of selector.split(", "))
    for (const el of document.querySelectorAll<HTMLElement>(one))
      if (el.getClientRects().length > 0 && !el.closest("[inert]")) return el;
  return null;
}

const FOCUSABLE = "input, select, textarea, button, a[href], [tabindex]";

/**
 * Points at the control of a step: a ring around it and a short text beside
 * it. The focus goes to the control, so the keyboard is already there. It
 * never covers nor blocks it, and any key or click elsewhere takes it away.
 */
export function ErasmoSpot() {
  const t = useTranslations("Erasmo");
  const { spot, guide } = useErasmo();
  const pathname = usePathname();
  const [box, setBox] = useState<Box | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [below, setBelow] = useState(true);

  useEffect(() => {
    setBox(null);
    if (!spot) return;
    // Still on its way there.
    if (new URL(spot.href, window.location.href).pathname !== pathname) return;
    let target: HTMLElement | null = null;
    let frame = 0;
    const started = performance.now();
    function follow() {
      if (!target?.isConnected) {
        const found = find(spot?.target ?? "");
        if (found) {
          target = found;
          arrive(found);
        } else if (target || performance.now() - started > WAIT_MS)
          return target ? pointAt(null) : spotLost();
      }
      if (target) {
        const at = target.getBoundingClientRect();
        setBox((now) =>
          now &&
          now.left === at.left &&
          now.top === at.top &&
          now.width === at.width &&
          now.height === at.height
            ? now
            : {
                left: at.left,
                top: at.top,
                width: at.width,
                height: at.height,
              },
        );
        const height = tip.current?.offsetHeight ?? 120;
        setBelow(
          at.bottom + height + 24 < window.innerHeight || at.top < height + 24,
        );
      }
      frame = requestAnimationFrame(follow);
    }
    function arrive(el: HTMLElement) {
      // The column over the edge of the page may cover what it points at.
      const panel = document.querySelector<HTMLElement>("[data-erasmo-panel]");
      if (
        panel &&
        getComputedStyle(panel).position === "fixed" &&
        el.getBoundingClientRect().right > panel.getBoundingClientRect().left
      )
        hideErasmo(true);
      el.scrollIntoView({
        block: el.offsetHeight > window.innerHeight * 0.6 ? "start" : "center",
      });
      (el.matches(FOCUSABLE)
        ? el
        : el.querySelector<HTMLElement>(FOCUSABLE)
      )?.focus({ preventScroll: true });
    }
    frame = requestAnimationFrame(follow);
    const off = (event: Event) => {
      const inside = (event.target as Element | null)?.closest?.(
        "[data-erasmo-tip], [data-erasmo-panel]",
      );
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !inside)
        pointAt(null);
    };
    document.addEventListener("keydown", off, true);
    document.addEventListener("pointerdown", off, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", off, true);
      document.removeEventListener("pointerdown", off, true);
    };
  }, [spot, pathname]);

  return (
    <>
      <p role="status" className="sr-only">
        {spot && box ? spot.tip : ""}
      </p>
      {spot && box ? (
        <>
          <span
            aria-hidden="true"
            data-erasmo-ring=""
            className="pointer-events-none fixed z-50 rounded-[10px] shadow-[0_0_0_2.5px_var(--accent-text),0_0_0_7px_var(--accent-soft)]"
            style={{
              left: Math.max(EDGE, box.left - 5),
              top: Math.max(EDGE, box.top - 5),
              width: Math.min(
                box.width + 10,
                window.innerWidth - Math.max(EDGE, box.left - 5) - EDGE,
              ),
              height: Math.min(
                box.height + 10,
                window.innerHeight - Math.max(EDGE, box.top - 5) - EDGE,
              ),
            }}
          />
          {/* biome-ignore lint/a11y/useSemanticElements: a note beside a control, not a group of fields. */}
          <div
            ref={tip}
            role="group"
            aria-label={t("spotLabel")}
            data-erasmo-tip=""
            className="fixed z-50 flex w-[260px] max-w-[calc(100vw-16px)] flex-col gap-2 rounded-[9px] border border-border-strong bg-surface p-3 text-sm shadow-[0_16px_44px_rgb(20_24_28/0.18)]"
            style={{
              left: Math.max(
                EDGE,
                Math.min(box.left, window.innerWidth - 260 - EDGE),
              ),
              ...(below
                ? {
                    top: Math.min(
                      Math.max(EDGE, box.top + box.height + 14),
                      window.innerHeight - 130,
                    ),
                  }
                : { bottom: window.innerHeight - box.top + 14 }),
            }}
          >
            <p className="font-semibold text-pretty">{spot.tip}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                className="min-h-11 px-3 lg:min-h-8"
                onClick={() => pointAt(null)}
              >
                {t("spotClose")}
              </Button>
              {guide ? (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 bg-surface px-3 lg:min-h-8"
                  onClick={() => {
                    pointAt(null);
                    showErasmo();
                  }}
                >
                  {t("spotSteps")}
                </Button>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}
