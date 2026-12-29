import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { madridDate } from "../../../lib/madrid-date";
import { STUDENT_DEADLINES_PATH } from "../shell/navigation";
import { formatShortDate } from "./dates";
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

/** What is new since the last visit, only when something is. */
export async function HomeNews({ home }: { home: StudentHome }) {
  const news = sinceLastVisit(home);
  if (!news) return null;
  const t = await getTranslations("StudentHomeSince");
  return (
    <section
      aria-labelledby="novedades"
      className="rounded-md bg-accent-soft px-3.5 py-2 text-sm leading-6 @max-[600px]/home:px-3"
    >
      <h2
        id="novedades"
        className="mr-3 inline font-normal text-muted-foreground"
      >
        {t("label", {
          date: formatShortDate(madridDate(new Date(news.since))),
        })}
      </h2>
      <ul className="inline">
        {news.items.map((item, index) => (
          <li
            key={
              item.kind === "plazo"
                ? `plazo:${item.key}`
                : `${item.kind}:${item.analysisId}`
            }
            className="inline"
          >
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
  );
}
