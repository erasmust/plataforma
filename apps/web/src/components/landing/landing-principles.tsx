"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { type HomeMessageKey, LANDING_MOTION } from "./landing-media";
import { RevealLine } from "./reveal-line";
import { useRevealOnce } from "./use-scroll-motion";

const PRINCIPLES = [
  {
    index: "01",
    tagKey: "principle1Tag",
    titleKey: "principle1Title",
    bodyKey: "principle1Body",
  },
  {
    index: "02",
    tagKey: "principle2Tag",
    titleKey: "principle2Title",
    bodyKey: "principle2Body",
  },
  {
    index: "03",
    tagKey: "principle3Tag",
    titleKey: "principle3Title",
    bodyKey: "principle3Body",
  },
] as const satisfies readonly {
  index: string;
  tagKey: HomeMessageKey;
  titleKey: HomeMessageKey;
  bodyKey: HomeMessageKey;
}[];

interface PrincipleState {
  activeIndex: number;
  previousIndex: number | null;
  direction: 1 | -1;
  switchCount: number;
}

const PRINCIPLE_TRANSITION_MS = 520;

export function LandingPrinciples() {
  const t = useTranslations("Home");
  const sectionRef = useRef<HTMLElement>(null);
  const headingRevealed = useRevealOnce(sectionRef);

  const [state, setState] = useState<PrincipleState>({
    activeIndex: 0,
    previousIndex: null,
    direction: 1,
    switchCount: 0,
  });
  const [pausedByInteraction, setPausedByInteraction] = useState(false);
  const [pausedManually, setPausedManually] = useState(false);

  // It starts paused for whoever asks for less motion, and can be resumed.
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      if (media.matches) setPausedManually(true);
    };
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const showPrevious = useCallback(() => {
    setState((prev) => ({
      activeIndex:
        (prev.activeIndex - 1 + PRINCIPLES.length) % PRINCIPLES.length,
      previousIndex: prev.activeIndex,
      direction: -1,
      switchCount: prev.switchCount + 1,
    }));
  }, []);

  const showNext = useCallback(() => {
    setState((prev) => ({
      activeIndex: (prev.activeIndex + 1) % PRINCIPLES.length,
      previousIndex: prev.activeIndex,
      direction: 1,
      switchCount: prev.switchCount + 1,
    }));
  }, []);

  useEffect(() => {
    if (state.previousIndex === null) return;
    const cleanup = window.setTimeout(() => {
      setState((prev) => ({ ...prev, previousIndex: null }));
    }, PRINCIPLE_TRANSITION_MS);
    return () => window.clearTimeout(cleanup);
  }, [state.previousIndex]);

  const autoplayPaused = pausedByInteraction || pausedManually;

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const pause = () => setPausedByInteraction(true);
    const resume = () => setPausedByInteraction(false);
    section.addEventListener("mouseenter", pause);
    section.addEventListener("mouseleave", resume);
    section.addEventListener("focusin", pause);
    section.addEventListener("focusout", resume);
    return () => {
      section.removeEventListener("mouseenter", pause);
      section.removeEventListener("mouseleave", resume);
      section.removeEventListener("focusin", pause);
      section.removeEventListener("focusout", resume);
    };
  }, []);

  useEffect(() => {
    if (autoplayPaused) return;
    const nextIndex = (state.activeIndex + 1) % PRINCIPLES.length;
    const timer = window.setTimeout(() => {
      setState((prev) => ({
        activeIndex: nextIndex,
        previousIndex: prev.activeIndex,
        direction: 1,
        switchCount: prev.switchCount + 1,
      }));
    }, LANDING_MOTION.principlesAutoAdvanceMs);
    return () => window.clearTimeout(timer);
  }, [autoplayPaused, state.activeIndex]);

  const current = PRINCIPLES[state.activeIndex] ?? PRINCIPLES[0];
  const previous =
    state.previousIndex !== null
      ? (PRINCIPLES[state.previousIndex] ?? null)
      : null;

  const enterAnimClass =
    state.switchCount > 0
      ? state.direction === 1
        ? "landing-principle-enter-up"
        : "landing-principle-enter-down"
      : undefined;

  const exitAnimClass =
    state.direction === 1
      ? "landing-principle-exit-up"
      : "landing-principle-exit-down";

  return (
    <section
      ref={sectionRef}
      id="principios"
      className="relative z-20 bg-stone py-16 text-foreground sm:py-24 lg:py-32"
    >
      <div className="mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-10">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-8">
          {/* Left column: section label & context */}
          <div className="flex flex-col justify-between gap-6 lg:col-span-3">
            <div className="flex flex-col gap-4">
              <p className="font-data text-xs uppercase tracking-[0.12em] text-label">
                <RevealLine revealed={headingRevealed} delayMs={0}>
                  {t("principlesLabel")}
                </RevealLine>
              </p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {t("principlesIntro")}
              </p>
            </div>

            <Link
              href="/catalogo"
              className="self-start rounded-sm border-b border-border-strong pb-0.5 text-xs font-medium text-accent-text transition-colors hover:border-accent-hover hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              {t("principlesCatalogLink")}
            </Link>
          </div>

          {/* Right column: simultaneous [grid-area:1/1] animated 01 — 03 editorial stack */}
          <div className="flex flex-col gap-8 lg:col-span-8 lg:col-start-5">
            <div className="flex items-center justify-between gap-4 border-b border-border-strong pb-5">
              <p className="font-data text-xs tracking-[0.14em] text-muted-foreground">
                <span className="inline-grid overflow-hidden align-bottom">
                  {previous && (
                    <span
                      key={`idx-out-${previous.index}-${state.switchCount}`}
                      aria-hidden="true"
                      className={cn(
                        "pointer-events-none [grid-area:1/1] text-foreground",
                        exitAnimClass,
                      )}
                    >
                      {previous.index}
                    </span>
                  )}
                  <span
                    key={`idx-in-${current.index}-${state.switchCount}`}
                    className={cn(
                      "[grid-area:1/1] text-foreground",
                      enterAnimClass,
                    )}
                  >
                    {current.index}
                  </span>
                </span>{" "}
                — 03
              </p>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPausedManually((value) => !value)}
                  aria-label={
                    pausedManually
                      ? t("principlesResumeAutoplay")
                      : t("principlesPauseAutoplay")
                  }
                  aria-pressed={pausedManually}
                  className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-border-strong bg-background text-foreground transition-colors hover:border-action hover:text-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {pausedManually ? (
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 12 12"
                      fill="currentColor"
                      aria-hidden="true"
                      className="h-3 w-3"
                    >
                      <path d="M3 2.25v7.5L9.5 6 3 2.25Z" />
                    </svg>
                  ) : (
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 12 12"
                      fill="currentColor"
                      aria-hidden="true"
                      className="h-3 w-3"
                    >
                      <rect x="2.5" y="2.25" width="2.2" height="7.5" />
                      <rect x="7.3" y="2.25" width="2.2" height="7.5" />
                    </svg>
                  )}
                </button>
                <button
                  type="button"
                  onClick={showPrevious}
                  aria-label={t("principlesPrev")}
                  className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-border-strong bg-background text-foreground transition-colors hover:border-action hover:bg-stone focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 14 14"
                    fill="none"
                    aria-hidden="true"
                    className="h-3.5 w-3.5"
                  >
                    <path
                      d="M11.5 7H2.5M2.5 7L6.5 3M2.5 7L6.5 11"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={showNext}
                  aria-label={t("principlesNext")}
                  className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-border-strong bg-background text-foreground transition-colors hover:border-action hover:bg-stone focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 14 14"
                    fill="none"
                    aria-hidden="true"
                    className="h-3.5 w-3.5"
                  >
                    <path
                      d="M2.5 7H11.5M11.5 7L7.5 3M11.5 7L7.5 11"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </div>
            </div>

            <div
              aria-live="polite"
              className="grid min-h-[210px] overflow-hidden sm:min-h-[190px]"
            >
              {previous && (
                <div
                  key={`body-out-${previous.index}-${state.switchCount}`}
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none [grid-area:1/1]",
                    exitAnimClass,
                  )}
                >
                  <p className="font-data text-xs uppercase tracking-[0.1em] text-label">
                    {t(previous.tagKey)}
                  </p>
                  <p className="mt-4 font-display text-[clamp(24px,2.8vw,36px)] font-normal leading-[1.2] tracking-[-0.015em] text-foreground">
                    {t(previous.titleKey)}
                  </p>
                  <p className="mt-5 max-w-2xl text-base leading-relaxed text-ink-2">
                    {t(previous.bodyKey)}
                  </p>
                </div>
              )}

              <div
                key={`body-in-${current.index}-${state.switchCount}`}
                className={cn("[grid-area:1/1]", enterAnimClass)}
              >
                <p className="font-data text-xs uppercase tracking-[0.1em] text-label">
                  {t(current.tagKey)}
                </p>
                <h2 className="mt-4 font-display text-[clamp(24px,2.8vw,36px)] font-normal leading-[1.2] tracking-[-0.015em] text-foreground">
                  {state.switchCount === 0 ? (
                    <RevealLine revealed={headingRevealed} delayMs={90}>
                      {t(current.titleKey)}
                    </RevealLine>
                  ) : (
                    t(current.titleKey)
                  )}
                </h2>
                <p className="mt-5 max-w-2xl text-base leading-relaxed text-ink-2">
                  {t(current.bodyKey)}
                </p>
              </div>
            </div>

            {/* 1px fluid accent progress rule */}
            <div
              role="progressbar"
              aria-label={t("principlesProgressLabel")}
              aria-valuemin={1}
              aria-valuemax={PRINCIPLES.length}
              aria-valuenow={state.activeIndex + 1}
              className="h-px w-full overflow-hidden bg-border-strong"
            >
              <div
                key={`${state.activeIndex}-${state.switchCount}-${autoplayPaused ? "p" : "r"}`}
                className="landing-hero-progress-bar h-px w-full bg-action"
                style={{
                  animationDuration: `${LANDING_MOTION.principlesAutoAdvanceMs}ms`,
                  animationPlayState: autoplayPaused ? "paused" : "running",
                }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <p className="text-xs font-medium text-ink-2">
                {t("disclaimer")}
              </p>
              <span className="font-data text-xs text-muted-foreground">
                {t("unofficialMark")}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
