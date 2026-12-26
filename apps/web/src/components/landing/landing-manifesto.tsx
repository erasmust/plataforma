import { useTranslations } from "next-intl";
import { EditorialButton } from "./editorial-button";
import { PresentationVideo } from "./presentation-video";

export function LandingManifesto() {
  const t = useTranslations("Home");

  return (
    <section
      id="presentacion"
      aria-labelledby="presentation-heading"
      className="relative z-10 scroll-mt-24 border-t border-border-strong bg-stone py-12 sm:py-20 lg:py-24"
    >
      <div className="mx-auto grid max-w-[1440px] gap-y-6 px-5 sm:px-8 lg:grid-cols-12 lg:grid-rows-[auto_1fr] lg:gap-x-10 lg:px-10">
        <div className="lg:col-span-4">
          <h2
            id="presentation-heading"
            className="max-w-[22ch] text-balance font-display text-[clamp(2rem,4vw,3.5rem)] font-normal leading-[1.08] tracking-[-0.02em] text-foreground"
          >
            {t.rich("presentationHeading", {
              em: (text) => <em className="text-accent-text">{text}</em>,
            })}
          </h2>
          <p className="mt-4 max-w-prose leading-relaxed text-ink-2 sm:mt-5">
            {t("presentationBody")}
          </p>
        </div>
        <figure className="min-w-0 lg:col-span-8 lg:row-span-2">
          <PresentationVideo />
          <figcaption className="mt-3 max-w-prose text-sm leading-relaxed text-ink-2">
            <strong className="font-semibold">
              {t("presentationExample")}
            </strong>{" "}
            {t("presentationDescription")}
          </figcaption>
        </figure>
        <div className="lg:col-span-4">
          <EditorialButton href="#recorrido" label={t("manifestoCta")} />
        </div>
      </div>
    </section>
  );
}
