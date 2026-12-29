import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { type ActivityItem, activityDay, activityItems } from "./activity";
import { Icon } from "./icons";
import type { StudentHome } from "./types";
import { BLOCK_TITLE, CARD } from "./ui";

const ICON = {
  analizado: "check",
  fallido: "alert",
  guia_cambiada: "document",
  version: "bookmark",
} as const satisfies Record<ActivityItem["kind"], string>;

/** «Actividad» (M6-24): what happened lately, each fact linked to its place. */
export async function HomeActivity({ home }: { home: StudentHome }) {
  const t = await getTranslations("StudentHomeActivity");
  const items = activityItems(home);
  return (
    <section
      aria-labelledby="actividad"
      className={`px-5 pt-[18px] pb-2 ${CARD}`}
    >
      <h2 id="actividad" className={`mb-2.5 ${BLOCK_TITLE}`}>
        {t("title")}
      </h2>
      {items.length > 0 ? (
        <ul>
          {items.map((item) => (
            <li key={item.key} className="border-t">
              <Link
                href={item.href}
                className="group flex w-full items-center gap-[13px] rounded-sm py-[11px] leading-[1.35] @max-[600px]/home:min-h-11 @max-[600px]/home:py-1.5 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span
                  aria-hidden="true"
                  className="flex size-[34px] shrink-0 items-center justify-center rounded-full bg-tint text-accent-text @max-[600px]/home:hidden"
                >
                  <Icon name={ICON[item.kind]} size={17} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-semibold wrap-anywhere text-foreground underline-offset-[3px] group-hover:underline">
                    {t(`${item.kind}Title`, {
                      destination: item.destination,
                      version: item.kind === "version" ? item.version : 0,
                    })}
                  </span>
                  <span className="text-xs text-muted-foreground @max-[600px]/home:sr-only">
                    {t(`${item.kind}Body`, { destination: item.destination })}
                  </span>
                </span>
                <time
                  dateTime={item.at}
                  className="shrink-0 text-[13px] whitespace-nowrap text-muted-foreground"
                >
                  {activityDay(item.at, home.asOf) ?? t("today")}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t py-3 text-sm text-muted-foreground">
          {t("empty")}
        </p>
      )}
    </section>
  );
}
