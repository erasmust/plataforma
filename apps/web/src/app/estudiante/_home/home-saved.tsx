import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { SAVED_PATH } from "../comparar/_explorer/paths";
import { countryName } from "./country";
import { DestinationArt } from "./destination-art";
import {
  compareLink,
  type DestinationCard,
  destinationCards,
  shownCards,
} from "./destinations";
import { formatCredits } from "./hero";
import { Icon } from "./icons";
import type { StudentHome } from "./types";
import { BLOCK_TITLE, CARD, HEADER_LINK } from "./ui";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

async function Card({ card }: { card: DestinationCard }) {
  const [t, tDest] = await Promise.all([
    getTranslations("StudentHomeSaved"),
    getTranslations("StudentHomeDestinations"),
  ]);
  const { fit } = card;
  const review = "review" in card.metric && card.metric.review;
  const pending = fit
    ? [
        Number(fit.open) > 0
          ? t("open", { credits: formatCredits(fit.open) })
          : null,
        Number(fit.uncovered) > 0
          ? t("uncovered", { credits: formatCredits(fit.uncovered) })
          : null,
      ].filter(Boolean)
    : [];
  return (
    <Link
      href={card.href}
      scroll={false}
      data-select=""
      aria-current={card.current ? "true" : undefined}
      className={`block overflow-hidden transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-[0_8px_24px_rgb(14_24_30/.1)] aria-[current=true]:border-accent-text data-[pending-on]:border-accent-text ${CARD} ${FOCUS}`}
    >
      <span className="block h-[132px] @max-[1130px]/home:h-28 @max-[600px]/home:h-16">
        <DestinationArt name={card.name} />
      </span>
      <span className="flex flex-col gap-2 px-4 pt-3 pb-3.5 @max-[600px]/home:px-3">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="min-w-0 text-base leading-6 font-semibold wrap-break-word text-foreground">
            {card.name}
          </span>
          <span className="max-w-full text-xs wrap-break-word text-muted-foreground">
            {card.finalist
              ? t("finalistIn", { country: countryName(card.country) })
              : countryName(card.country)}
          </span>
        </span>
        {fit ? (
          <>
            <span className="text-sm text-foreground">
              {t.rich("credits", {
                recommended: formatCredits(fit.recommended),
                total: formatCredits(fit.total),
                strong: (chunks) => <b className="font-bold">{chunks}</b>,
              })}
            </span>
            <span
              aria-hidden="true"
              className="flex h-1.5 gap-0.5 overflow-hidden rounded-[2px] bg-fit-rest"
            >
              <span
                className="bg-accent-text"
                style={{ width: `${fit.recommendedShare * 100}%` }}
              />
              <span
                className="bg-fit-partial"
                style={{ width: `${fit.openShare * 100}%` }}
              />
            </span>
            <span
              className={`text-xs ${review ? "font-medium text-status-needs-review" : "text-muted-foreground"}`}
            >
              {review ? t("review") : pending.join(" · ") || t("all")}
            </span>
          </>
        ) : (
          <>
            <span className="text-sm text-muted-foreground">
              {card.metric.kind === "resultado"
                ? null
                : tDest(`metric_${card.metric.kind}`)}
            </span>
            {review ? (
              <span className="text-xs font-medium text-status-needs-review">
                {t("review")}
              </span>
            ) : null}
          </>
        )}
      </span>
    </Link>
  );
}

/** «Tus destinos guardados» (M6-23): choosing one puts it in focus above. */
export async function HomeSaved({ home }: { home: StudentHome }) {
  const cards = destinationCards(home);
  if (cards.length === 0) return null;
  const compare = compareLink(home);
  const shown = shownCards(cards, 3);
  // Narrow columns show two: the one in focus is never the one that goes.
  const extra = shown.length < 3 ? -1 : shown[2]?.current ? 1 : 2;
  const [t, tDest] = await Promise.all([
    getTranslations("StudentHomeSaved"),
    getTranslations("StudentHomeDestinations"),
  ]);
  return (
    <section aria-labelledby="guardados" className="pt-2">
      <div className="mx-0.5 mb-3 flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="guardados" className={BLOCK_TITLE}>
          {t("title")}
        </h2>
        <span className="flex flex-wrap items-baseline gap-x-4">
          {compare.key === "compare" && cards.length > 2 ? (
            // Only where some of them are left out.
            <Link
              href={SAVED_PATH}
              className={`${HEADER_LINK} ${cards.length > 3 ? "" : "@min-[600px]/home:hidden"}`}
            >
              {t("seeAll", { count: cards.length })}
            </Link>
          ) : null}
          <Link href={compare.href} className={HEADER_LINK}>
            {t(compare.key)}
          </Link>
        </span>
      </div>
      <nav aria-label={tDest("tabsLabel")}>
        <ul className="grid grid-cols-2 gap-3.5 @min-[600px]/home:grid-cols-3 @min-[1130px]/home:gap-5">
          {shown.map((card, index) => (
            <li
              key={card.id}
              className={`flex min-w-0 *:grow ${index === extra ? "@max-[600px]/home:hidden" : ""}`}
            >
              <Card card={card} />
            </li>
          ))}
          {cards.length < 3 ? (
            <li className="flex min-w-0 *:grow">
              <Link
                href="/estudiante/comparar"
                className={`flex min-h-28 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border-strong p-4 text-sm text-muted-foreground transition-colors hover:bg-surface hover:text-foreground ${FOCUS}`}
              >
                <Icon name="plus" size={20} />
                {t("add")}
              </Link>
            </li>
          ) : null}
        </ul>
      </nav>
    </section>
  );
}
