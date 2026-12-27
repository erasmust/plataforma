import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { formatShortDate } from "./dates";
import { nextStepView } from "./hero";
import { Icon } from "./icons";
import { type TodoItem, todoItems } from "./todo";
import type { StudentHome } from "./types";
import { BLOCK_TITLE, CARD, TEXT_LINK } from "./ui";

const ROW =
  "group flex w-full items-center gap-3 rounded-sm py-[11px] leading-[1.35] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function RowText({
  title,
  detail,
  link = true,
}: {
  title: ReactNode;
  detail: ReactNode;
  link?: boolean;
}) {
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
      {link ? (
        <Icon name="arrow" className="shrink-0 text-muted-foreground" />
      ) : null}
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
          link={alert.href !== null}
          title={t("plazoTitle", { label: alert.label })}
          detail={t("plazoBody", { days: alert.days })}
        />
      ) : alert.kind === "guia_cambiada" ? (
        <RowText
          link={alert.href !== null}
          title={t("guia_cambiadaTitle", { destination: alert.destination })}
          detail={t("guia_cambiadaBody")}
        />
      ) : (
        <RowText
          link={alert.href !== null}
          title={t("guias_incompletasTitle", {
            destination: alert.destination,
          })}
          detail={t("guias_incompletasBody", { coverage: alert.coverage })}
        />
      );
    if (alert.href === null)
      return <div className={ROW.replace("group ", "")}>{text}</div>;
    return alert.kind === "plazo" ? (
      <a
        href={alert.href}
        target="_blank"
        rel="noopener noreferrer"
        className={ROW}
      >
        {text}
        <span className="sr-only"> {t("externalHint")}</span>
      </a>
    ) : (
      <Link href={alert.href} className={ROW}>
        {text}
      </Link>
    );
  }
  if (item.kind === "propuesta")
    return (
      <Link href={item.href} className={ROW}>
        <RowText
          title={t("propuestaTitle")}
          detail={t("propuestaBody", { destination: item.destination })}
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

/** «Te toca» (M6-23): the next step explained and what else is waiting. */
export async function HomeTodo({ home }: { home: StudentHome }) {
  const [t, tStep] = await Promise.all([
    getTranslations("StudentHomeTodo"),
    getTranslations("StudentHomeNextStep"),
  ]);
  const view = nextStepView(home);
  const values =
    view.rule === "plazo_cercano"
      ? { ...view.values, date: formatShortDate(String(view.values.date)) }
      : view.values;
  const items = todoItems(home);
  return (
    <section
      aria-labelledby="te-toca"
      className={`px-5 pt-[18px] pb-3 ${CARD}`}
    >
      <h2 id="te-toca" className={`mb-3 ${BLOCK_TITLE}`}>
        {t("title")}
      </h2>
      <div className="mb-1 rounded-[8px] bg-soft p-3.5">
        <p className="text-xs font-semibold text-accent-text">
          {tStep("label")}
        </p>
        <h3 className="mt-0.5 text-body leading-[1.45] font-semibold wrap-break-word">
          {tStep(`${view.rule}Title`, values)}
        </h3>
        <p className="mt-1 text-sm text-pretty text-muted-foreground">
          {tStep(`${view.rule}Body`, values)}
        </p>
        {view.rule === "plazo_cercano" && view.primary?.kind === "external" ? (
          <a
            href={view.primary.href}
            target="_blank"
            rel="noopener noreferrer"
            className={`mt-1.5 ${TEXT_LINK}`}
          >
            {tStep("plazo_cercanoCta")}
            <span className="sr-only"> {tStep("externalHint")}</span>
          </a>
        ) : null}
      </div>
      {items.length > 0 ? (
        <ul className="divide-y">
          {items.map((item) => (
            <li key={item.key}>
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
