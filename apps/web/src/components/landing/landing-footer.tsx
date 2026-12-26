"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useRef, useState } from "react";
import { Logotipo } from "../brand/logotipo";
import { ThemeToggle } from "../theme-toggle";
import { LANDING_MOTION } from "./landing-media";
import { RevealLine } from "./reveal-line";
import {
  clamp01,
  lerp,
  type ScrollScrubContext,
  useIsEditorialDesktop,
  useRevealOnce,
  useScrollScrub,
} from "./use-scroll-motion";

const EXPLORE_LINKS = [
  { href: "#recorrido", labelKey: "navJourney" },
  { href: "#plataforma", labelKey: "navPlatform" },
  { href: "#principios", labelKey: "navPrinciples" },
] as const;

const ACCESS_LINKS = [
  { href: "/catalogo", labelKey: "navCatalogFull" },
  { href: "/entrar", labelKey: "navSignIn" },
  { href: "/registro", labelKey: "navSignUp" },
] as const;

export function LandingFooter() {
  const t = useTranslations("Home");
  const tCommon = useTranslations("Common");
  const isDesktop = useIsEditorialDesktop();

  const footerRef = useRef<HTMLElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const dividerRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const ioRevealed = useRevealOnce(headingRef);
  const [curtainRevealed, setCurtainRevealed] = useState(false);

  const onFooterScroll = useCallback(
    (footer: HTMLElement, ctx: ScrollScrubContext) => {
      const inner = innerRef.current;
      const divider = dividerRef.current;
      if (!inner) return;

      const desktopNow = ctx.viewportWidth >= LANDING_MOTION.desktopMinWidthPx;
      if (!desktopNow || ctx.viewportHeight <= 0) {
        inner.style.transform = "none";
        if (divider) divider.style.transform = "scaleX(1)";
        return;
      }

      const rect = footer.getBoundingClientRect();
      const footerHeight = Math.max(
        Math.min(footer.offsetHeight, ctx.viewportHeight),
        1,
      );
      const entryProgress = clamp01(
        (ctx.viewportHeight - (rect.top + ctx.scrollDelta)) / footerHeight,
      );

      // Pure translateY curtain reveal keeping opacity strictly 1 for WCAG AA compliance.
      const translateY = lerp(-24, 0, entryProgress);
      inner.style.transform = `translate3d(0, ${translateY.toFixed(2)}%, 0)`;

      if (divider) {
        const lineProgress = clamp01((entryProgress - 0.12) / 0.72);
        divider.style.transform = `scaleX(${lineProgress.toFixed(3)})`;
      }

      if (entryProgress >= 0.22) {
        setCurtainRevealed(true);
      }
    },
    [],
  );

  useScrollScrub(footerRef, onFooterScroll);

  const headingRevealed = !isDesktop ? ioRevealed : curtainRevealed;

  return (
    <footer
      ref={footerRef}
      data-landing-footer="true"
      className="relative z-20 flex min-h-0 flex-col justify-between overflow-hidden border-t border-border-strong bg-stone text-foreground md:min-h-[82svh] lg:min-h-[92svh]"
    >
      <div
        ref={innerRef}
        className="mx-auto flex min-h-0 w-full max-w-[1440px] flex-col justify-between px-5 pt-14 pb-8 will-change-transform sm:px-8 md:min-h-[82svh] md:pt-20 md:pb-10 lg:min-h-[92svh] lg:px-10 lg:pt-24"
      >
        {/* Top editorial band: logotipo + large CTA with double diagonal arrow circle */}
        <div>
          <Link
            href="/"
            className="inline-flex items-center rounded-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            <Logotipo label={t("logoLabel")} className="h-9 w-auto" />
          </Link>

          <div className="mt-10 flex flex-col justify-between gap-8 md:mt-12 md:gap-10 lg:flex-row lg:items-end">
            <div className="max-w-3xl">
              <p className="font-data text-xs uppercase tracking-[0.14em] text-accent-text">
                <RevealLine revealed={headingRevealed} delayMs={0}>
                  {t("footerEyebrow")}
                </RevealLine>
              </p>
              <h2
                ref={headingRef}
                className="mt-4 font-display text-[clamp(30px,4.5vw,64px)] font-normal leading-[1.04] tracking-[-0.02em] text-foreground"
              >
                <RevealLine revealed={headingRevealed} delayMs={90}>
                  {t("footerHeading")}
                </RevealLine>
              </h2>
            </div>

            <Link
              href="/registro"
              aria-label={t("footerCtaLabel")}
              className="group relative inline-flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border border-action bg-action text-on-action transition-colors duration-300 hover:border-action-hover hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring sm:h-28 sm:w-28"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="h-7 w-7 transition-transform duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover:translate-x-[260%] group-hover:-translate-y-[260%]"
              >
                <path
                  d="M7 17L17 7M17 7H9M17 7V15"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="absolute h-7 w-7 -translate-x-[260%] translate-y-[260%] transition-transform duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover:translate-x-0 group-hover:translate-y-0"
              >
                <path
                  d="M7 17L17 7M17 7H9M17 7V15"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </Link>
          </div>
        </div>

        {/* Animated horizontal rule + middle columns: side-by-side 2-col on mobile, 3-col on desktop */}
        <div className="mt-10 md:mt-16">
          <div
            ref={dividerRef}
            aria-hidden="true"
            className="h-px w-full origin-left bg-border-strong will-change-transform"
          />
          <div className="grid grid-cols-2 gap-x-6 gap-y-8 py-8 md:gap-10 md:py-12 lg:grid-cols-12">
            <div className="col-span-1 lg:col-span-4">
              <p className="font-data text-xs uppercase tracking-[0.12em] text-label">
                {t("footerColExplore")}
              </p>
              <ul className="mt-4 flex flex-col gap-3">
                {EXPLORE_LINKS.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className="rounded-sm text-sm text-ink-2 transition-colors hover:text-accent-text focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                    >
                      {t(item.labelKey)}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="col-span-1 lg:col-span-4">
              <p className="font-data text-xs uppercase tracking-[0.12em] text-label">
                {t("footerColAccess")}
              </p>
              <ul className="mt-4 flex flex-col gap-3">
                {ACCESS_LINKS.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className="rounded-sm text-sm text-ink-2 transition-colors hover:text-accent-text focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                    >
                      {t(item.labelKey)}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="col-span-2 lg:col-span-4 lg:flex lg:flex-col lg:items-end">
              <div className="w-fit">
                <ThemeToggle compact />
              </div>
              <p className="mt-3 max-w-xs text-xs leading-relaxed text-muted-foreground lg:text-right">
                {t("footerThemeNote")}
              </p>
            </div>
          </div>
        </div>

        {/* Bottom legal bar: copyright + mandatory academic notice + open-archive photo credit */}
        <div className="flex flex-col justify-between gap-3 border-t border-border-strong pt-6 lg:flex-row lg:items-center">
          <p className="text-xs text-ink-2">
            © 2026 {tCommon("appName")} · {t("footerProductNote")}
          </p>
          <p className="text-xs font-medium text-foreground">
            {t("disclaimer")}
          </p>
          <a
            href="/images/landing/ATTRIBUTION.md"
            className="rounded-sm text-xs text-muted-foreground underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("footerPhotoCredit")}
          </a>
        </div>
      </div>
    </footer>
  );
}
