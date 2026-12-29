import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { formatAcademicYear, formatCredits } from "../_home/hero";
import { TEXT_LINK } from "../_home/ui";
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

function Subjects({
  items,
  label,
}: {
  items: SavedDocument["blocks"][number]["origin"];
  label: string;
}) {
  const t = useTranslations("StudentProposals");
  return (
    <div className="min-w-0">
      {/* The column heading covers wide sheets; stacked ones repeat it. */}
      <p
        aria-hidden="true"
        className="mb-1 text-sm text-muted-foreground @lg:hidden"
      >
        {label}
      </p>
      <ul aria-label={label} className="space-y-2.5">
        {items.map((item) => (
          <li key={item.position}>
            <span className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 leading-snug font-semibold">
                {item.title}
              </span>
              <span className="shrink-0 font-data text-sm [font-variant-numeric:tabular-nums]">
                {t("courseCredits", {
                  amount: formatCredits(item.credits),
                  system: item.system,
                })}
              </span>
            </span>
            <span className="font-data text-sm text-muted-foreground">
              {item.code}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The frozen version as a sheet. It never recalculates with today's data. */
export function DocumentDetail({
  item,
  action,
}: {
  item: SavedDocument;
  /** Its download, in the band at the top of the sheet. */
  action: ReactNode;
}) {
  const t = useTranslations("StudentDocuments");
  const context = useTranslations("StudentShell");
  const proposal = useTranslations("StudentProposals");
  const facts = [
    item.year
      ? { label: t("year"), value: formatAcademicYear(item.year) }
      : null,
    item.period !== "desconocido"
      ? {
          label: t("period"),
          value: context("contextPeriod", { value: item.period }),
        }
      : null,
    { label: t("savedOn"), value: <SavedDate item={item} /> },
  ].filter((fact) => fact !== null);
  const columns = "@lg:grid @lg:grid-cols-2 @lg:gap-8";
  return (
    <div className="@container overflow-hidden rounded-lg border border-border-strong bg-surface [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b bg-stone px-5 py-3 @lg:px-10">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="text-sm text-muted-foreground">
            {t("kind", { number: item.number })}
          </p>
          <p className="rounded-sm border border-border-strong bg-surface px-2 text-sm font-semibold tracking-wide whitespace-nowrap">
            {proposal("exportPdfUnofficial")}
          </p>
        </div>
        {action}
      </div>
      <div className="px-5 py-6 @lg:px-10 @lg:py-8">
        <h2
          id="document-heading"
          className="text-[clamp(26px,3vw,34px)] leading-[1.12] font-semibold"
        >
          {item.label}{" "}
          <span className="sr-only">
            {t("version", { number: item.number })}
          </span>
        </h2>
        <p className="mt-1.5 text-muted-foreground">{item.title}</p>
        {item.behind ? (
          <p className="mt-3 text-sm text-pretty text-status-conditional">
            {item.behind.kind === "newer"
              ? t("behindNewer", { number: item.behind.number })
              : t("behindChanged")}
          </p>
        ) : null}
        {item.proposalHref ? (
          <Link href={item.proposalHref} className={`mt-1 ${TEXT_LINK}`}>
            {t("openProposal")}
          </Link>
        ) : null}
        <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-4 border-t pt-5">
          {facts.map(({ label, value }) => (
            <div key={label}>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="font-data font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
        {item.blocks.length ? (
          <div className="mt-8">
            <div
              aria-hidden="true"
              className={`hidden pb-2 text-sm text-muted-foreground ${columns}`}
            >
              <span>{t("origin")}</span>
              <span>{t("destination")}</span>
            </div>
            <div className="divide-y border-y">
              {item.blocks.map((block) => (
                <div
                  key={block.id}
                  className={`flex flex-col gap-4 py-4 ${columns}`}
                >
                  <Subjects label={t("origin")} items={block.origin} />
                  <Subjects
                    label={t("destination")}
                    items={block.destination}
                  />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="mt-8 border-y py-4 text-muted-foreground">
            {t("noBlocks")}
          </p>
        )}
        {item.questions.length ? (
          <div className="mt-7">
            <h3 className="text-base font-semibold">
              {t("questions", { count: item.questions.length })}
            </h3>
            <ul className="mt-2 space-y-2 border-l-2 border-art pl-3.5">
              {item.questions.map((question) => (
                <li key={question.id}>{question.text}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="mt-8 text-sm text-muted-foreground">{t("notice")}</p>
      </div>
    </div>
  );
}
