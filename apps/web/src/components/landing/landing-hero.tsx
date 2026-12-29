"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { cn } from "../../lib/utils";
import { EditorialButton } from "./editorial-button";
import { HERO_SLIDES, LANDING_MOTION } from "./landing-media";
import { LandingMediaFrame } from "./landing-media-frame";
import {
  clamp01,
  lerp,
  type ScrollScrubContext,
  useScrollScrub,
} from "./use-scroll-motion";

interface SlideTransitionState {
  currentIndex: number;
  previousIndex: number | null;
  direction: 1 | -1;
  transitionKey: number;
}

export function LandingHero() {
  const t = useTranslations("Home");

  const sectionRef = useRef<HTMLElement>(null);
  const parallaxRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const [slideState, setSlideState] = useState<SlideTransitionState>({
    currentIndex: 0,
    previousIndex: null,
    direction: 1,
    transitionKey: 0,
  });
  const [reducedMotion, setReducedMotion] = useState(true);
  const [allowReducedPlayback, setAllowReducedPlayback] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [pausedManually, setPausedManually] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      setReducedMotion(media.matches);
      setAllowReducedPlayback(false);
      if (media.matches) {
        parallaxRef.current?.style.removeProperty("transform");
        contentRef.current?.style.removeProperty("transform");
        setSlideState((prev) => ({ ...prev, previousIndex: null }));
      }
    };
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const selectSlide = useCallback(
    (nextIndex: number) => {
      const normalized = (nextIndex + HERO_SLIDES.length) % HERO_SLIDES.length;
      setSlideState((prev) => {
        if (normalized === prev.currentIndex) return prev;
        const direction: 1 | -1 =
          normalized > prev.currentIndex ||
          (prev.currentIndex === HERO_SLIDES.length - 1 && normalized === 0)
            ? 1
            : -1;
        return {
          currentIndex: normalized,
          previousIndex: reducedMotion ? null : prev.currentIndex,
          direction,
          transitionKey: prev.transitionKey + 1,
        };
      });
    },
    [reducedMotion],
  );

  const playbackOff =
    pausedManually || (reducedMotion && !allowReducedPlayback);
  const autoplayPaused = playbackOff || hovered || focusWithin;
  const readingMs =
    slideState.transitionKey === 0
      ? LANDING_MOTION.heroFirstSceneMs
      : LANDING_MOTION.heroAutoAdvanceMs;

  useEffect(() => {
    if (autoplayPaused) return;
    const timer = window.setTimeout(() => {
      selectSlide(slideState.currentIndex + 1);
    }, readingMs);
    return () => window.clearTimeout(timer);
  }, [autoplayPaused, readingMs, selectSlide, slideState.currentIndex]);

  const onHeroScroll = useCallback(
    (_element: HTMLElement, ctx: ScrollScrubContext) => {
      const parallaxEl = parallaxRef.current;
      const contentEl = contentRef.current;
      if (!parallaxEl) return;

      const isDesktop = ctx.viewportWidth >= LANDING_MOTION.desktopMinWidthPx;
      if (!isDesktop || ctx.viewportHeight <= 0) {
        parallaxEl.style.transform = "translate3d(0, 0, 0) scale(1)";
        if (contentEl) {
          contentEl.style.transform = "translate3d(0, 0, 0) scale(1)";
        }
        return;
      }

      const progress = clamp01(ctx.scrollY / ctx.viewportHeight);
      const mediaShiftPx = lerp(0, -ctx.viewportHeight * 0.12, progress);
      const mediaScale = lerp(1, 1.05, progress);
      parallaxEl.style.transform = `translate3d(0, ${mediaShiftPx.toFixed(1)}px, 0) scale(${mediaScale.toFixed(4)})`;

      if (contentEl) {
        const contentShiftPx = lerp(0, 36, progress);
        const contentScale = lerp(1, 0.97, progress);
        contentEl.style.transform = `translate3d(0, ${contentShiftPx.toFixed(1)}px, 0) scale(${contentScale.toFixed(4)})`;
      }
    },
    [],
  );

  useScrollScrub(sectionRef, onHeroScroll, !reducedMotion);

  const activeSlide = HERO_SLIDES[slideState.currentIndex] ?? HERO_SLIDES[0];
  const previousSlide =
    slideState.previousIndex !== null
      ? (HERO_SLIDES[slideState.previousIndex] ?? null)
      : null;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: pause on hover and focus within the carousel controls.
    <section
      ref={sectionRef}
      data-landing-hero="true"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocusWithin(true)}
      onBlur={(event) =>
        setFocusWithin(event.currentTarget.contains(event.relatedTarget))
      }
      style={
        {
          "--scene-direction": slideState.direction,
          "--scene-duration": `${LANDING_MOTION.heroTransitionMs}ms`,
        } as CSSProperties
      }
      className="landing-hero-surface relative z-0 flex h-[100svh] min-h-[600px] w-full flex-col justify-end overflow-hidden bg-background text-foreground sm:min-h-[680px] lg:sticky lg:top-0 lg:h-[100svh] lg:min-h-[680px]"
    >
      {/* Full-bleed protagonist campus photography from top edge across mobile, tablet and desktop */}
      <div className="landing-hero-entry-photo absolute inset-0 h-full w-full overflow-hidden bg-background">
        <div
          ref={parallaxRef}
          className="pointer-events-none relative h-full w-full opacity-[0.66] will-change-transform lg:absolute lg:inset-x-0 lg:top-0 lg:h-[115%] lg:opacity-[0.62]"
          aria-hidden="true"
        >
          {previousSlide && (
            <div
              key={`out-${slideState.transitionKey}`}
              className="landing-scene-out absolute inset-0 overflow-hidden"
            >
              <LandingMediaFrame
                src={previousSlide.src}
                alt={t(previousSlide.altKey)}
                variant={previousSlide.variant}
                objectPosition={previousSlide.objectPosition}
                eager
                decorative
              />
            </div>
          )}

          <div
            key={activeSlide.id}
            className={cn(
              "absolute inset-0 overflow-hidden",
              previousSlide && "landing-scene-in",
            )}
            onAnimationEnd={(event) => {
              if (event.animationName === "landing-scene-in") {
                setSlideState((prev) => ({ ...prev, previousIndex: null }));
              }
            }}
          >
            <div className="h-full w-full">
              <LandingMediaFrame
                src={activeSlide.src}
                alt={t(activeSlide.altKey)}
                variant={activeSlide.variant}
                objectPosition={activeSlide.objectPosition}
                priority={activeSlide.id === "hero-01"}
                eager
                decorative
              />
            </div>
          </div>
        </div>

        {/* Click-to-advance backdrop target (non-interactive for keyboard; controls below handle keyboard) */}
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => selectSlide(slideState.currentIndex + 1)}
          className="absolute inset-0 z-[2] cursor-pointer border-0 bg-transparent p-0"
        />
      </div>

      <div className="landing-hero-heading-area pointer-events-none absolute inset-x-0 z-10 flex items-center justify-center px-4 text-center">
        <h1 className="landing-hero-heading font-display font-normal text-foreground">
          <span className="block overflow-clip">
            <span className="landing-hero-entry-line">
              {t("heroHeadingLead")}
            </span>
          </span>{" "}
          <span className="block overflow-clip">
            <em className="landing-hero-entry-line landing-hero-entry-accent">
              {t("heroHeadingAccent")}
            </em>
          </span>
        </h1>
      </div>

      <div
        ref={contentRef}
        className="pointer-events-none relative z-10 w-full px-4 pt-6 pb-6 text-foreground will-change-transform md:px-6 md:pb-8 lg:px-8 lg:pb-9"
      >
        <div className="landing-hero-entry-tools grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end md:gap-5 lg:gap-8">
          {/* Primary & secondary CTAs directly over the photograph */}
          <div className="pointer-events-auto order-2 flex flex-wrap items-center gap-x-6 gap-y-2.5 md:order-none md:col-span-7 md:col-start-1 md:row-start-1 lg:col-span-3 lg:col-start-10 lg:flex-col lg:items-end lg:gap-3 lg:text-right">
            <EditorialButton
              href="/registro"
              label={t("heroPrimaryCta")}
              className="text-foreground"
            />
            <Link
              href="#plataforma"
              className="relative rounded-sm border-b after:absolute after:inset-x-0 after:-inset-y-3 border-foreground/65 pb-0.5 text-xs font-medium text-foreground transition-colors hover:border-accent-text hover:text-accent-text focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              {t("heroSecondaryCta")}
            </Link>
          </div>

          {/* Scene selectors + counter + manual pause control (WCAG 2.2.2) + real campus caption */}
          <div className="pointer-events-auto order-3 flex flex-col gap-2.5 pt-1 md:order-none md:col-span-5 md:col-start-8 md:row-start-1 md:items-end md:self-end md:pt-0 md:text-right lg:col-span-4 lg:col-start-1 lg:items-start lg:text-left">
            <div className="flex items-center justify-between gap-3 md:flex-col md:items-end md:gap-2.5 lg:items-start">
              <div className="order-2 flex items-center gap-2.5 md:order-1">
                <span className="font-data text-xs whitespace-nowrap tracking-[0.12em] text-foreground">
                  {activeSlide.index} / 03
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPausedManually(!playbackOff);
                    setAllowReducedPlayback(reducedMotion && playbackOff);
                  }}
                  aria-label={
                    playbackOff
                      ? t("heroResumeAutoplay")
                      : t("heroPauseAutoplay")
                  }
                  aria-pressed={playbackOff}
                  className="relative inline-flex h-8 w-8 after:absolute after:-inset-1.5 cursor-pointer items-center justify-center rounded-full border border-foreground/65 bg-background/40 text-foreground transition-colors hover:border-foreground hover:bg-background/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {playbackOff ? (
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
              </div>

              <div className="order-1 flex items-center gap-1.5 md:order-2 lg:gap-2">
                {HERO_SLIDES.map((slide, idx) => {
                  const isActive = idx === slideState.currentIndex;
                  return (
                    <button
                      key={slide.id}
                      type="button"
                      aria-pressed={isActive}
                      aria-label={t("heroSelectorLabel", {
                        number: slide.index,
                        title: t(slide.titleKey),
                      })}
                      onClick={() => selectSlide(idx)}
                      className={cn(
                        "group relative h-9 w-14 pointer-coarse:h-11 shrink-0 cursor-pointer overflow-hidden border bg-background transition-all duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:h-10 lg:w-16",
                        isActive
                          ? "border-foreground opacity-100"
                          : "border-foreground/45 opacity-75 hover:opacity-100",
                      )}
                    >
                      <LandingMediaFrame
                        src={slide.src}
                        alt={t(slide.altKey)}
                        variant={slide.variant}
                        objectPosition={slide.objectPosition}
                        eager
                        decorative
                        imgClassName="motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover:scale-105"
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            <p
              data-hero-caption="true"
              className="text-xs leading-snug text-foreground"
            >
              {t(activeSlide.captionKey)} ·{" "}
              {t.rich("heroPhotoByline", {
                author: activeSlide.photoBy,
                source: (name) => (
                  <a
                    href={activeSlide.photoSource}
                    className="rounded-sm underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {name}
                  </a>
                ),
              })}
            </p>
          </div>
        </div>
      </div>

      {/* Bottom 3px accent progress bar */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[3px] bg-foreground/25"
      >
        <div
          key={`${slideState.transitionKey}-${autoplayPaused ? "p" : "r"}`}
          className="landing-hero-progress-bar h-full w-full bg-coral"
          style={{
            animationDuration: `${readingMs}ms`,
            animationPlayState: autoplayPaused ? "paused" : "running",
          }}
        />
      </div>
    </section>
  );
}
