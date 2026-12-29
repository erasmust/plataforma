"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { Logotipo } from "../brand/logotipo";
import { ThemeToggle } from "../theme-toggle";
import { DRAWER_LINKS, LANDING_MOTION } from "./landing-media";
import { LandingMediaFrame } from "./landing-media-frame";
import {
  subscribeScrollFrame,
  useIsEditorialDesktop,
} from "./use-scroll-motion";

const DESKTOP_LINKS = [
  { href: "#plataforma", labelKey: "navPlatform" },
  { href: "#recorrido", labelKey: "navJourney" },
  { href: "#principios", labelKey: "navPrinciples" },
  { href: "/catalogo", labelKey: "navCatalog" },
  { href: "/entrar", labelKey: "navSignIn" },
] as const;

interface LandingHeaderProps {
  drawerOpen?: boolean;
  onDrawerOpenChange?: (open: boolean) => void;
}

export function LandingHeader({
  drawerOpen: controlledOpen,
  onDrawerOpenChange,
}: LandingHeaderProps = {}) {
  const t = useTranslations("Home");
  const isDesktop = useIsEditorialDesktop();

  const [overHero, setOverHero] = useState(true);
  const [minified, setMinified] = useState(false);
  const [hiddenByFooter, setHiddenByFooter] = useState(false);
  const [internalOpen, setInternalOpen] = useState(false);
  const [activePreviewIndex, setActivePreviewIndex] = useState(0);

  const drawerOpen = controlledOpen ?? internalOpen;
  const setDrawerOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const resolved = typeof next === "function" ? next(drawerOpen) : next;
      if (onDrawerOpenChange) {
        onDrawerOpenChange(resolved);
      } else {
        setInternalOpen(resolved);
      }
    },
    [drawerOpen, onDrawerOpenChange],
  );

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const logoRef = useRef<HTMLAnchorElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const firstDrawerLinkRef = useRef<HTMLAnchorElement>(null);
  const wasOpenRef = useRef(false);

  const syncHeaderState = useCallback(() => {
    const rawY = window.scrollY;

    const heroEl = document.querySelector<HTMLElement>("[data-landing-hero]");
    const afterHeroEl =
      heroEl?.nextElementSibling instanceof HTMLElement
        ? heroEl.nextElementSibling
        : null;
    if (afterHeroEl) {
      setOverHero(afterHeroEl.getBoundingClientRect().top > 70);
    } else {
      setOverHero(rawY < Math.max(window.innerHeight - 70, 200));
    }

    const isWide = window.innerWidth >= LANDING_MOTION.desktopMinWidthPx;
    setMinified(isWide && rawY > LANDING_MOTION.headerMinifyScrollY);

    const hideThreshold = Math.max(
      LANDING_MOTION.headerFooterHideOffsetPx,
      window.innerHeight * 0.35,
    );
    const mainEl = document.querySelector<HTMLElement>("[data-landing-main]");
    if (mainEl) {
      const mainBottom = mainEl.getBoundingClientRect().bottom;
      setHiddenByFooter(mainBottom <= hideThreshold);
      return;
    }

    const footer = document.querySelector<HTMLElement>("[data-landing-footer]");
    if (footer) {
      const footerTop = footer.getBoundingClientRect().top;
      setHiddenByFooter(footerTop <= hideThreshold);
    } else {
      setHiddenByFooter(false);
    }
  }, []);

  useEffect(() => subscribeScrollFrame(syncHeaderState), [syncHeaderState]);

  useEffect(() => {
    if (drawerOpen) {
      wasOpenRef.current = true;
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      const opener = menuButtonRef.current;
      opener?.focus({ preventScroll: true });
      const focusFirstLink = () => {
        if (document.activeElement === opener) {
          firstDrawerLinkRef.current?.focus({ preventScroll: true });
        }
      };
      // Keep focus on the visible close button while the panel enters.
      const panel = drawerRef.current;
      panel?.scrollTo(0, 0);
      const onSettled = (event: TransitionEvent) => {
        if (event.target === panel) focusFirstLink();
      };
      panel?.addEventListener("transitionend", onSettled);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
        focusFirstLink();

      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") setDrawerOpen(false);
        if (event.key !== "Tab") return;
        const first = logoRef.current;
        const last = panel?.querySelector<HTMLInputElement>(
          "input[type=radio]:checked",
        );
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      };
      window.addEventListener("keydown", handleKeyDown);
      return () => {
        panel?.removeEventListener("transitionend", onSettled);
        window.removeEventListener("keydown", handleKeyDown);
        document.body.style.overflow = previousOverflow;
      };
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      menuButtonRef.current?.focus({ preventScroll: true });
    }
  }, [drawerOpen, setDrawerOpen]);

  const closeForNavigation = () => {
    wasOpenRef.current = false;
    setDrawerOpen(false);
  };

  const hideHeader = hiddenByFooter && !drawerOpen;
  const showMenuPill = !isDesktop || minified || drawerOpen;
  const transparentOverHero = overHero && !drawerOpen;

  return (
    <>
      <header
        data-over-hero={transparentOverHero ? "true" : "false"}
        className={cn(
          "fixed inset-x-0 top-0 h-[70px] border-b transition-[transform,translate,background-color,border-color,color] duration-[600ms] ease-[cubic-bezier(0.16,1,0.3,1)]",
          drawerOpen ? "z-[60]" : "z-40",
          transparentOverHero
            ? "landing-hero-surface border-transparent bg-transparent text-foreground"
            : drawerOpen
              ? "border-border-strong bg-stone text-foreground"
              : "border-border-strong bg-stone text-foreground lg:bg-stone/95",
          hideHeader ? "-translate-y-full" : "translate-y-0",
        )}
      >
        <div className="flex h-full w-full items-center justify-between px-4 md:px-6 lg:px-8">
          <Link
            ref={logoRef}
            href="/"
            onClick={closeForNavigation}
            className="inline-flex items-center rounded-sm text-foreground transition-colors duration-300 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            <Logotipo label={t("logoLabel")} className="h-8 w-auto" />
          </Link>

          <div className="flex items-center gap-3">
            <nav
              aria-label={t("headerNavLabel")}
              className={cn(
                "landing-nav-group hidden items-center gap-6 overflow-hidden lg:flex",
                minified || drawerOpen ? "pointer-events-none" : undefined,
              )}
              aria-hidden={minified || drawerOpen || undefined}
            >
              {DESKTOP_LINKS.map((item, idx) => (
                <Link
                  key={item.href}
                  href={item.href}
                  tabIndex={minified || drawerOpen ? -1 : undefined}
                  style={{ transitionDelay: `${idx * 35}ms` }}
                  className={cn(
                    "landing-nav-link rounded-sm px-1 py-1.5 text-xs font-medium tracking-[0.02em] text-foreground transition-[transform,translate,opacity,color] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring",
                    minified || drawerOpen
                      ? "-translate-y-[120%] opacity-0"
                      : "translate-y-0 opacity-100",
                  )}
                >
                  {t(item.labelKey)}
                </Link>
              ))}
            </nav>

            <Link
              href="/registro"
              onClick={closeForNavigation}
              className="relative inline-flex h-[35px] after:absolute after:inset-x-0 after:-inset-y-[6px] items-center justify-center rounded-full border border-action bg-action px-4 whitespace-nowrap max-[359px]:px-3 text-xs font-medium text-on-action transition-[transform,translate,color,background-color,border-color] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] hover:border-action-hover hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              {t("navSignUp")}
            </Link>

            <button
              ref={menuButtonRef}
              type="button"
              aria-expanded={drawerOpen}
              aria-controls="landing-drawer"
              aria-label={drawerOpen ? t("closeMenu") : t("openMenu")}
              onClick={() => setDrawerOpen((open) => !open)}
              className={cn(
                "relative inline-flex h-[35px] w-12 after:absolute after:inset-x-0 after:-inset-y-[6px] cursor-pointer items-center justify-center rounded-full border transition-[transform,translate,scale,opacity,width,border-color,background-color,color] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring",
                transparentOverHero
                  ? "border-foreground/70 bg-background/35 text-foreground hover:border-foreground hover:bg-background/55"
                  : "border-border-strong bg-background text-foreground hover:border-action hover:bg-stone",
                showMenuPill
                  ? "scale-100 opacity-100"
                  : "lg:pointer-events-none lg:-ml-3 lg:w-0 lg:scale-[0.4] lg:overflow-hidden lg:border-0 lg:px-0 lg:opacity-0",
              )}
              aria-hidden={!showMenuPill || undefined}
              tabIndex={showMenuPill ? 0 : -1}
            >
              <span className="relative block h-3 w-5" aria-hidden="true">
                <span
                  className={cn(
                    "absolute left-0 block h-[1.5px] w-5 bg-current transition-transform duration-300 ease-out",
                    drawerOpen
                      ? "top-1/2 -translate-y-1/2 rotate-45"
                      : "top-[2px] rotate-0",
                  )}
                />
                <span
                  className={cn(
                    "absolute left-0 block h-[1.5px] w-5 bg-current transition-transform duration-300 ease-out",
                    drawerOpen
                      ? "top-1/2 -translate-y-1/2 -rotate-45"
                      : "bottom-[2px] rotate-0",
                  )}
                />
              </span>
            </button>
          </div>
        </div>
      </header>

      <nav
        aria-label={t("drawerNavLabel")}
        ref={drawerRef}
        id="landing-drawer"
        aria-hidden={!drawerOpen}
        inert={!drawerOpen ? true : undefined}
        className={cn(
          "fixed inset-0 z-50 h-[100svh] w-full overflow-y-auto border-b border-border-strong bg-stone text-foreground transition-transform duration-[780ms] motion-reduce:transition-none scroll-pt-20 ease-[cubic-bezier(0.76,0,0.24,1)]",
          drawerOpen
            ? "translate-y-0 focus-within:transition-none"
            : "-translate-y-full",
        )}
      >
        <div className="mx-auto flex min-h-[100svh] w-full max-w-[1440px] flex-col justify-between px-5 pt-24 pb-10 sm:px-8 lg:px-10">
          <div className="grid flex-1 grid-cols-1 items-center gap-12 lg:grid-cols-12">
            <div className="hidden lg:col-span-4 lg:flex lg:flex-col lg:gap-4">
              <p className="font-data text-xs uppercase tracking-[0.12em] text-label">
                {t("drawerEyebrow")}
              </p>
              <div className="relative aspect-[0.9] w-full max-w-[340px] overflow-hidden border border-border-strong bg-background">
                {DRAWER_LINKS.map((item, idx) => (
                  <div
                    key={item.id}
                    className={cn(
                      "absolute inset-0 transition-opacity duration-500 ease-out",
                      idx === activePreviewIndex
                        ? "opacity-100"
                        : "pointer-events-none opacity-0",
                    )}
                  >
                    <LandingMediaFrame
                      src={item.media.src}
                      alt={t(item.media.altKey)}
                      variant={item.media.variant}
                      objectPosition={item.media.objectPosition}
                      decorative
                    />
                  </div>
                ))}
              </div>
              <p className="max-w-[340px] text-xs leading-relaxed text-muted-foreground">
                {t("drawerNote")}
              </p>
            </div>

            <div className="lg:col-span-7 lg:col-start-6">
              <ul className="border-t border-border-strong">
                {DRAWER_LINKS.map((item, idx) => (
                  <li
                    key={item.id}
                    className="overflow-hidden border-b border-border-strong"
                  >
                    <div
                      style={{
                        transitionDelay: drawerOpen
                          ? `${70 + idx * 25}ms`
                          : "0ms",
                      }}
                      className={cn(
                        "transition-transform duration-500 focus-within:transition-none motion-reduce:transition-none ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform",
                        drawerOpen ? "translate-y-0" : "-translate-y-full",
                      )}
                    >
                      <Link
                        ref={idx === 0 ? firstDrawerLinkRef : undefined}
                        href={item.href}
                        onMouseEnter={() => setActivePreviewIndex(idx)}
                        onFocus={() => setActivePreviewIndex(idx)}
                        onClick={closeForNavigation}
                        className="group flex items-baseline justify-between gap-4 py-4 transition-colors duration-300 hover:text-accent-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:py-5"
                      >
                        <span className="flex items-baseline gap-4">
                          <span className="font-data text-xs text-label">
                            {item.index}
                          </span>
                          <span className="font-display text-[clamp(28px,3.6vw,48px)] leading-[1.08] tracking-[-0.015em] text-foreground transition-colors duration-300 group-hover:text-accent-text">
                            {t(item.labelKey)}
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border-strong bg-background text-foreground transition-transform duration-300 group-hover:translate-x-1 group-hover:border-accent-text group-hover:text-accent-text"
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
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="mt-10 flex flex-col gap-6 border-t border-border-strong pt-6 sm:flex-row sm:items-end sm:justify-between">
            <p className="max-w-md text-xs text-ink-2">{t("disclaimer")}</p>
            <div className="w-fit">
              <ThemeToggle compact />
            </div>
          </div>
        </div>
      </nav>
    </>
  );
}
