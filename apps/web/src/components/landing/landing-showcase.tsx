"use client";

import { useTranslations } from "next-intl";
import { useCallback, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { EditorialButton } from "./editorial-button";
import { SHOWCASE_SCENES, type ShowcaseSceneConfig } from "./landing-media";
import { LandingMediaFrame } from "./landing-media-frame";
import {
  clamp01,
  type ScrollScrubContext,
  useIsEditorialDesktop,
  useScrollScrub,
} from "./use-scroll-motion";

function StepCaption({
  scene,
  decorative = false,
}: {
  scene: ShowcaseSceneConfig;
  decorative?: boolean;
}) {
  const t = useTranslations("Home");
  const Title = decorative ? "p" : "h3";
  return (
    <div className="max-w-md">
      <p className="mb-2 font-data text-xs font-medium uppercase tracking-[0.12em] text-accent-text">
        {t(scene.tagKey)}
      </p>
      <Title className="font-display text-[clamp(1.75rem,3.2vw,3rem)] leading-[1.07] tracking-[-0.025em] text-foreground">
        {t(scene.titleKey)}
      </Title>
      <p className="mt-3 max-w-sm text-base leading-relaxed text-ink-2">
        {t(scene.captionKey)}
      </p>
    </div>
  );
}

export function LandingShowcase() {
  const t = useTranslations("Home");
  const desktop = useIsEditorialDesktop();
  const gallery = useRef<HTMLDivElement>(null);
  const articles = useRef<(HTMLElement | null)[]>([]);
  const progress = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);

  const update = useCallback(
    (element: HTMLDivElement, frame: ScrollScrubContext) => {
      const rect = element.getBoundingClientRect();
      const readingLine = frame.viewportHeight * 0.42;
      if (rect.bottom < 0 || rect.top > frame.viewportHeight) return;
      let closest = 0;
      let distance = Number.POSITIVE_INFINITY;
      for (const [index, article] of articles.current.entries()) {
        if (!article) continue;
        const bounds = article.getBoundingClientRect();
        const delta = Math.abs(bounds.top + bounds.height / 2 - readingLine);
        if (delta < distance) {
          closest = index;
          distance = delta;
        }
      }
      setActive(closest);
      if (progress.current) {
        progress.current.style.transform = `scaleX(${clamp01((readingLine - rect.top) / rect.height)})`;
      }
    },
    [],
  );
  useScrollScrub(gallery, update, desktop);

  return (
    <section
      id="recorrido"
      aria-labelledby="journey-title"
      className="relative border-t border-border-strong bg-background text-foreground"
    >
      <div className="mx-auto max-w-[1440px] px-5 py-16 sm:px-8 md:py-24 lg:px-10">
        <p className="mb-4 font-data text-xs uppercase tracking-[0.14em] text-accent-text">
          {t("showcaseIntroLabel")}
        </p>
        <h2
          id="journey-title"
          className="max-w-3xl font-display text-[clamp(2.5rem,5.3vw,5rem)] leading-none tracking-[-0.04em]"
        >
          {t("showcaseIntroTitle")}
        </h2>

        <div ref={gallery} className="relative mt-10 md:mt-16">
          {desktop && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 hidden lg:motion-safe:block"
            >
              <div className="sticky top-[42svh]">
                <div className="h-px bg-border-strong">
                  <div
                    ref={progress}
                    className="h-full origin-left scale-x-0 bg-action"
                  />
                </div>
                <div
                  data-journey-marker=""
                  className={cn(
                    "w-1/2 pt-5 transition-transform duration-500 ease-in-out",
                    active % 2 === 1 ? "translate-x-full pl-12" : "pr-12",
                  )}
                >
                  <StepCaption
                    scene={SHOWCASE_SCENES[active] ?? SHOWCASE_SCENES[0]}
                    decorative
                  />
                </div>
              </div>
            </div>
          )}

          <div className="grid gap-y-14 md:gap-y-20 lg:gap-y-28">
            {SHOWCASE_SCENES.map((scene, index) => (
              <article
                key={scene.id}
                ref={(el) => {
                  articles.current[index] = el;
                }}
                className="grid items-center gap-y-5 md:grid-cols-2 md:gap-x-10 lg:gap-x-16"
              >
                <div
                  className={cn(
                    "relative z-10 aspect-[4/3] overflow-hidden border border-border-strong bg-stone",
                    index % 2 === 0 && "md:col-start-2 md:row-start-1",
                  )}
                >
                  <LandingMediaFrame
                    src={scene.src}
                    alt={t(scene.altKey)}
                    variant={scene.variant}
                    imgClassName="object-contain"
                  />
                </div>
                <div
                  className={cn(
                    "md:row-start-1",
                    index % 2 === 0 ? "md:col-start-1" : "md:col-start-2",
                    desktop && "lg:motion-safe:sr-only",
                  )}
                >
                  <StepCaption scene={scene} />
                </div>
              </article>
            ))}
          </div>
        </div>

        <div className="mt-14 border-t border-border pt-8 md:mt-20">
          <EditorialButton href="#plataforma" label={t("showcaseCta")} />
        </div>
      </div>
    </section>
  );
}
