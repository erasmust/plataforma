import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { STUDENT_DEADLINES_PATH } from "../shell/navigation";
import { formatShortDate } from "./dates";
import { Icon } from "./icons";
import { type TodoItem, todoItems } from "./todo";
import type { StudentHome } from "./types";
import { BLOCK_TITLE, CARD } from "./ui";

const ROW =
  "group flex w-full items-center gap-3 rounded-sm py-[11px] leading-[1.35] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function RowText({ title, detail }: { title: ReactNode; detail: ReactNode }) {
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body leading-5 font-semibold wrap-anywhere text-foreground underline-offset-[3px] group-hover:underline">
          {title}
        </span>
        <span className="text-xs text-pretty text-muted-foreground">
          {detail}
        </span>
      </span>
      <Icon name="arrow" className="shrink-0 text-muted-foreground" />
    </>
  );
}

async function Todo({ item }: { item: TodoItem }) {
  const t = await getTranslations("StudentHomeTodo");
  if (item.kind === "aviso") {
    const { alert } = item;
    const text =
      alert.kind === "plazo" ? (
        <RowText
          title={t("plazoTitle", { label: alert.label })}
          detail={t("plazoBody", {
            days: alert.days,
            date: formatShortDate(alert.date),
          })}
        />
      ) : alert.kind === "guia_cambiada" ? (
        <RowText
          title={t("guia_cambiadaTitle", { destination: alert.destination })}
          detail={t("guia_cambiadaBody")}
        />
      ) : (
        <RowText
          title={t("guias_incompletasTitle", {
            destination: alert.destination,
          })}
          detail={t("guias_incompletasBody", { coverage: alert.coverage })}
        />
      );
    // The date opens in the calendar; its source is in «Próximas fechas».
    return (
      <Link
        href={alert.kind === "plazo" ? STUDENT_DEADLINES_PATH : alert.href}
        className={ROW}
      >
        {text}
      </Link>
    );
  }
  if (item.kind === "propuesta")
    return (
      <Link href={item.href} className={ROW}>
        <RowText
          title={t("propuestaTitle")}
          detail={t("propuestaBody", {
            destination: item.destination,
            version: item.version,
          })}
        />
      </Link>
    );
  // The evidence of a course is a bottom sheet on phones.
  return (
    <Link href={item.href} data-sheet="" data-select="" className={ROW}>
      <RowText
        title={t(`${item.kind}Title`, { course: item.course })}
        detail={t(`${item.kind}Body`, { doubts: item.doubts })}
      />
    </Link>
  );
}

/** «Te toca» (M6-23): what else is waiting besides the next step above. */
export async function HomeTodo({ home }: { home: StudentHome }) {
  const t = await getTranslations("StudentHomeTodo");
  const items = todoItems(home);
  return (
    <section
      aria-labelledby="te-toca"
      className={`px-5 pt-[18px] pb-3 ${CARD}`}
    >
      <h2 id="te-toca" className={`mb-1 ${BLOCK_TITLE}`}>
        {t("title")}
      </h2>
      {items.length > 0 ? (
        <ul className="divide-y">
          {items.map((item) => (
            <li
              key={item.key}
              // On phones the dates are right above, unless it is all there is.
              className={
                item.kind === "aviso" &&
                item.alert.kind === "plazo" &&
                items.length > 1
                  ? "@max-[600px]/home:hidden"
                  : undefined
              }
            >
              <Todo item={item} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-3 text-sm text-muted-foreground">{t("empty")}</p>
      )}
    </section>
  );
}
