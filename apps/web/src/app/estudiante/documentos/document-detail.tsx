import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { formatAcademicYear } from "../_home/hero";
import type { SavedDocument } from "./documents";

const date = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  day: "numeric",
  month: "short",
  year: "numeric",
});
export function SavedDate({ item }: { item: SavedDocument }) {
  return (
    <time dateTime={item.savedAt}>{date.format(new Date(item.savedAt))}</time>
  );
}
const caption =
  "font-mono text-xs font-medium uppercase tracking-[0.08em] text-gold-text";

function Subjects({
  items,
  label,
}: {
  items: SavedDocument["blocks"][number]["origin"];
  label: string;
}) {
  return (
    <ul aria-label={label} className="min-w-0 space-y-3">
      {items.map((item) => (
        <li key={item.position}>
          <span className="block font-mono text-xs text-gold-text">
            {item.code}
          </span>
          {item.title}
        </li>
      ))}
    </ul>
  );
}

export function DocumentDetail({
  item,
  action,
}: {
  item: SavedDocument;
  action: ReactNode;
}) {
  const t = useTranslations("StudentDocuments");
  const context = useTranslations("StudentShell");
  const proposal = useTranslations("StudentProposals");
  const meta = [
    item.year ? formatAcademicYear(item.year) : null,
    item.period !== "desconocido"
      ? context("contextPeriod", { value: item.period })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="relative isolate mx-1 [overflow-wrap:anywhere] before:absolute before:inset-0 before:-z-10 before:translate-x-1 before:translate-y-1 before:skew-y-1 before:rounded-sm before:border before:border-border before:bg-surface after:absolute after:inset-0 after:-z-20 after:-translate-x-1 after:translate-y-1 after:-skew-y-1 after:rounded-sm after:border after:border-border after:bg-surface">
      <div className="relative rounded-sm border bg-surface px-4 py-6 shadow-sm sm:px-8 sm:py-8">
        <span className="absolute -top-px right-6 min-w-11 bg-burgundy px-2 pt-3 pb-6 text-center font-mono text-base font-medium text-on-burgundy [clip-path:polygon(0_0,100%_0,100%_100%,50%_82%,0_100%)] sm:right-9">
          {t("version", { number: item.number })}
        </span>
        <span className="inline-block rounded border border-accent-text px-2 py-1 font-mono text-xs font-medium tracking-wider text-accent-text">
          {proposal("exportPdfUnofficial")}
        </span>
        <h2
          id="document-heading"
          className="mt-6 font-serif text-[clamp(27px,2.7vw,38px)] leading-[1.1] font-semibold tracking-tight text-balance"
        >
          {t("detail", { destination: item.label })}{" "}
          <span className="sr-only">
            {t("version", { number: item.number })}
          </span>
        </h2>
        <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 border-b pb-4 text-sm text-muted-foreground">
          {meta ? <span>{meta}</span> : null}
          <time dateTime={item.savedAt}>
            {t("saved", { date: date.format(new Date(item.savedAt)) })}
          </time>
        </div>
        <h3 className={`mt-5 ${caption}`}>
          {t(item.blocks.length ? "subjects" : "noBlocks")}
        </h3>
        <div className="divide-y divide-dotted text-sm text-ink-2 sm:text-base">
          {item.blocks.map((block) => (
            <div
              key={block.id}
              className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 py-3 sm:gap-4"
            >
              <Subjects label={t("origin")} items={block.origin} />
              <span aria-hidden="true" className="text-md text-gold-text">
                ↔
              </span>
              <Subjects label={t("destination")} items={block.destination} />
            </div>
          ))}
        </div>
        {item.questions.length ? (
          <div className="mt-3 border-l-2 border-gold pl-3">
            <h3 className={caption}>
              {t("questions", { count: item.questions.length })}
            </h3>
            <ul className="mt-1 space-y-2 font-serif text-[18px] leading-snug text-ink-quote">
              {item.questions.map((question) => (
                <li key={question.id}>{question.text}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="mt-6">{action}</div>
        <p className="mt-3 text-center text-xs text-muted-foreground">
          {t("notice")}
        </p>
      </div>
    </div>
  );
}
