import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { madridDate } from "../../../lib/madrid-date";
import { STUDENT_DEADLINES_PATH } from "../shell/navigation";
import { formatShortDate } from "./dates";
import { Icon } from "./icons";
import { type SinceItem, sinceLastVisit } from "./since";
import type { StudentHome } from "./types";
import { INLINE_LINK } from "./ui";

async function News({ item }: { item: SinceItem }) {
  const t = await getTranslations("StudentHomeSince");
  const [text, href] =
    item.kind === "plazo"
      ? [
          t("plazo", { label: item.label, days: item.daysLeft }),
          STUDENT_DEADLINES_PATH,
        ]
      : [
          t(item.kind, { destination: item.destination }),
          `/estudiante/analisis/${item.analysisId}`,
        ];
  return (
    <Link href={href} className={`wrap-anywhere ${INLINE_LINK}`}>
      {text}
    </Link>
  );
}

const keyOf = (item: SinceItem) =>
  item.kind === "plazo"
    ? `plazo:${item.key}`
    : `${item.kind}:${item.analysisId}`;

/**
 * What is new since the last visit, only when something is. On phones, one
 * line that opens with a tap: whole, it pushed the next step off the screen.
 */
export async function HomeNews({ home }: { home: StudentHome }) {
  const news = sinceLastVisit(home);
  if (!news) return null;
  // The folded line counts all of them, not only the ones that fit here.
  const all = sinceLastVisit(home, Number.POSITIVE_INFINITY) ?? news;
  const t = await getTranslations("StudentHomeSince");
  const date = formatShortDate(madridDate(new Date(news.since)));
  return (
    <>
      <details className="group rounded-md bg-accent-soft text-sm @min-[600px]/home:hidden">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-md px-3 font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          {t("folded", { count: all.items.length, date })}
          <Icon
            name="chevron"
            size={16}
            className="shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <ul className="px-3 pb-1.5">
          {all.items.map((item) => (
            <li key={keyOf(item)} className="flex min-h-11 items-center">
              <News item={item} />
            </li>
          ))}
        </ul>
      </details>
      <section
        aria-labelledby="novedades"
        className="rounded-md bg-accent-soft px-3.5 py-2 text-sm leading-6 @max-[600px]/home:hidden"
      >
        <h2
          id="novedades"
          className="mr-3 inline font-normal text-muted-foreground"
        >
          {t("label", { date })}
        </h2>
        <ul className="inline">
          {news.items.map((item, index) => (
            <li key={keyOf(item)} className="inline">
              <News item={item} />
              {index < news.items.length - 1 ? (
                <span aria-hidden="true" className="text-muted-foreground">
                  {" · "}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
