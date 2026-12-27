"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { type PointerEvent, useEffect, useRef } from "react";
import { EditorialButton } from "./editorial-button";
import {
  GUIDE_FEATURED_MEDIA,
  GUIDE_ROWS,
  type GuideRowConfig,
} from "./landing-media";
import { LandingMediaFrame } from "./landing-media-frame";
import { RevealLine } from "./reveal-line";
import { useRevealOnce } from "./use-scroll-motion";

type HoverDirection = "top" | "bottom";

const SHUTTER_TRANSITION = "transform 650ms cubic-bezier(0.16, 1, 0.3, 1)";

function DirectionalGuideRow({ row }: { row: GuideRowConfig }) {
  const t = useTranslations("Home");
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    outer.style.transition = "none";
    inner.style.transition = "none";
    outer.style.transform = "translate3d(0, -101%, 0)";
    inner.style.transform = "translate3d(0, 101%, 0)";
  }, []);

  function detectDirection(
    event: PointerEvent<HTMLAnchorElement>,
  ): HoverDirection {
    const rect = event.currentTarget.getBoundingClientRect();
    const midpoint = rect.top + rect.height * 0.5;
    return event.clientY < midpoint ? "top" : "bottom";
  }

  function revealFrom(direction: HoverDirection) {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    const startOuter = direction === "top" ? "-101%" : "101%";
    const startInner = direction === "top" ? "101%" : "-101%";

    outer.style.transition = "none";
    inner.style.transition = "none";
    outer.style.transform = `translate3d(0, ${startOuter}, 0)`;
    inner.style.transform = `translate3d(0, ${startInner}, 0)`;

    // Force synchronous reflow so the starting edge commits before sliding in.
    void outer.offsetHeight;

    outer.style.transition = SHUTTER_TRANSITION;
    inner.style.transition = SHUTTER_TRANSITION;
    outer.style.transform = "translate3d(0, 0, 0)";
    inner.style.transform = "translate3d(0, 0, 0)";
  }

  function hideTo(direction: HoverDirection) {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    const endOuter = direction === "top" ? "-101%" : "101%";
    const endInner = direction === "top" ? "101%" : "-101%";

    outer.style.transition = SHUTTER_TRANSITION;
    inner.style.transition = SHUTTER_TRANSITION;
    outer.style.transform = `translate3d(0, ${endOuter}, 0)`;
    inner.style.transform = `translate3d(0, ${endInner}, 0)`;
  }

  function handlePointerEnter(event: PointerEvent<HTMLAnchorElement>) {
    if (event.pointerType === "touch") return;
    revealFrom(detectDirection(event));
  }

  function handlePointerLeave(event: PointerEvent<HTMLAnchorElement>) {
    if (event.pointerType === "touch") return;
    hideTo(detectDirection(event));
  }

  return (
    <li className="border-b border-border">
      <Link
        href={row.href}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onFocus={() => revealFrom("top")}
        onBlur={() => hideTo("top")}
        className="group grid grid-cols-12 items-center gap-5 px-3 py-7 transition-colors hover:bg-stone focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:gap-6 lg:py-8"
      >
        <div className="col-span-2">
          <span className="inline-flex rounded-sm border border-border bg-stone px-2.5 py-1 font-data text-xs uppercase tracking-[0.06em] text-ink-2">
            {t(row.tagKey)}
          </span>
        </div>

        <div className="col-span-5 lg:col-span-6">
          <h3 className="font-display text-[clamp(20px,2vw,26px)] font-normal leading-[1.2] text-foreground transition-[color,transform,translate] duration-[450ms] ease-out group-hover:text-accent-text lg:group-hover:translate-x-2">
            {t(row.titleKey)}
          </h3>
        </div>

        {/* Directional aspect-[1.77] shutter reveal on desktop (zero empty boxes at rest); inline thumbnail on tablet md: */}
        <div className="col-span-3 lg:col-span-2">
          <div className="relative aspect-[1.77] w-full max-w-[220px] overflow-hidden border border-border bg-stone lg:border-transparent lg:bg-transparent">
            <div className="hidden h-full w-full overflow-hidden lg:block">
              <div
                ref={outerRef}
                className="h-full w-full overflow-hidden border border-border-strong bg-stone will-change-transform"
                style={{ transform: "translate3d(0, -101%, 0)" }}
              >
                <div
                  ref={innerRef}
                  className="h-full w-full will-change-transform"
                  style={{ transform: "translate3d(0, 101%, 0)" }}
                >
                  <LandingMediaFrame
                    src={row.src}
                    alt={t(row.altKey)}
                    variant={row.variant}
                    objectPosition={row.objectPosition}
                    decorative
                  />
                </div>
              </div>
            </div>

            <div className="h-full w-full lg:hidden">
              <LandingMediaFrame
                src={row.src}
                alt={t(row.altKey)}
                variant={row.variant}
                objectPosition={row.objectPosition}
                decorative
              />
            </div>
          </div>
        </div>

        <div className="col-span-2 flex items-center justify-end gap-3">
          <span className="font-data text-xs text-muted-foreground">
            {t(row.metaKey)}
          </span>
          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border-strong bg-stone text-foreground transition-transform duration-300 group-hover:translate-x-1 group-hover:border-accent-text group-hover:text-accent-text"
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
          </span>
        </div>
      </Link>
    </li>
  );
}

export function LandingGuides() {
  const t = useTranslations("Home");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headingRevealed = useRevealOnce(headingRef);

  return (
    <section className="relative z-20 border-t border-border-strong bg-background py-16 text-foreground sm:py-24 lg:py-32">
      <div className="mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-10">
        {/* Featured upper editorial block */}
        <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12 lg:gap-8">
          <div className="flex flex-col justify-between gap-6 lg:col-span-5">
            <div className="flex flex-col items-start gap-3.5">
              <p className="font-data text-xs uppercase tracking-[0.12em] text-label">
                <RevealLine revealed={headingRevealed} delayMs={0}>
                  {t("guidesLabel")}
                </RevealLine>
              </p>
              <span className="rounded-sm border border-border-strong bg-stone px-2.5 py-1 font-data text-xs text-ink-2">
                {t("guidesFeaturedPill")}
              </span>
              <h2
                ref={headingRef}
                className="mt-1 font-display text-[clamp(26px,3.2vw,42px)] font-normal leading-[1.12] tracking-[-0.02em] text-foreground"
              >
                <RevealLine revealed={headingRevealed} delayMs={90}>
                  {t("guidesFeaturedTitle")}
                </RevealLine>
              </h2>
              <p className="max-w-lg text-base leading-relaxed text-ink-2">
                {t("guidesFeaturedBody")}
              </p>
            </div>

            <div>
              <EditorialButton
                href="/catalogo"
                label={t("guidesFeaturedCta")}
              />
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="group aspect-[16/10] w-full overflow-hidden border border-border bg-stone md:aspect-[1.24]">
              <LandingMediaFrame
                src={GUIDE_FEATURED_MEDIA.src}
                alt={t(GUIDE_FEATURED_MEDIA.altKey)}
                variant={GUIDE_FEATURED_MEDIA.variant}
                objectPosition={GUIDE_FEATURED_MEDIA.objectPosition}
                imgClassName="transition-transform duration-700 ease-out group-hover:scale-[1.03]"
              />
            </div>
          </div>
        </div>

        {/* Mobile (< md): native horizontal snap touch carousel */}
        <section
          aria-label={t("guidesCarouselLabel")}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: horizontal touch carousel requires keyboard scroll access on mobile viewports (WCAG scrollable-region-focusable)
          tabIndex={0}
          className="landing-no-scrollbar -mx-4 mt-10 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden"
        >
          {GUIDE_ROWS.map((row) => (
            <Link
              key={row.id}
              href={row.href}
              className="group flex w-[82vw] max-w-[320px] shrink-0 snap-start flex-col justify-between gap-4 border border-border-strong bg-stone p-4 transition-colors hover:border-action focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <div className="flex flex-col gap-3">
                <div className="aspect-[16/9] w-full overflow-hidden border border-border bg-background">
                  <LandingMediaFrame
                    src={row.src}
                    alt={t(row.altKey)}
                    variant={row.variant}
                    objectPosition={row.objectPosition}
                    decorative
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-data text-xs text-accent-text">
                    {row.index}
                  </span>
                  <span className="rounded-sm border border-border bg-background px-2 py-0.5 font-data text-xs uppercase tracking-[0.06em] text-ink-2">
                    {t(row.tagKey)}
                  </span>
                </div>
                <h3 className="font-display text-lg font-normal leading-[1.2] text-foreground">
                  {t(row.titleKey)}
                </h3>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
                <span className="font-data text-xs text-muted-foreground">
                  {t(row.metaKey)}
                </span>
                <span
                  aria-hidden="true"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border-strong bg-background text-foreground transition-transform duration-300 group-hover:translate-x-0.5 group-hover:border-accent-text group-hover:text-accent-text"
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
                </span>
              </div>
            </Link>
          ))}
        </section>

        {/* Tablet & Desktop (>= md): full-width editorial rows with directional hover shutter on lg: */}
        <ul className="mt-16 hidden border-t border-border md:block lg:mt-20">
          {GUIDE_ROWS.map((row) => (
            <DirectionalGuideRow key={row.id} row={row} />
          ))}
        </ul>
      </div>
    </section>
  );
}
