import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { publicSourceLink } from "../../../../equipo/source-link";
import { Chevron } from "../../../propuestas/_frame/chevron";
import { link } from "../../event-detail";
import { fullDay } from "../../wording";
import { arrivalData, type Fact } from "./arrival-data";

/** Who says it, folded: its words, where they hold and until when. */
export function Citation({
  facts,
  today,
}: {
  /** All of the same source. */
  facts: readonly Fact[];
  today: string;
}) {
  const t = useTranslations("StudentArrival");
  const source = arrivalData.sources[facts[0]?.source ?? ""];
  if (!source) return null;
  const href = publicSourceLink(source.url);
  const expired = today > source.reviewBy;
  return (
    <>
      {expired ? (
        <p className="mt-1 w-fit rounded-md border border-status-conditional-border bg-status-conditional-bg px-2 py-0.5 text-sm text-status-conditional">
          {t("expired", { date: fullDay(source.reviewBy) })}
        </p>
      ) : null}
      <details className="group print:details-content:[content-visibility:visible]">
        <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:pointer-fine:min-h-8 [&::-webkit-details-marker]:hidden">
          <Chevron />
          {t("source", { publisher: source.publisher })}
        </summary>
        <div className="mt-1 mb-2 border-l-2 border-art pl-3.5 text-sm">
          {[...new Set(facts.flatMap((f) => [f.quote, ...(f.more ?? [])]))].map(
            (quote) => (
              <blockquote key={quote} className="mb-1.5">
                <q className="leading-relaxed text-ink-quote [quotes:'«'_'»']">
                  {quote}
                </q>
              </blockquote>
            ),
          )}
          <p className="text-muted-foreground">
            {t("scope", { scope: source.scope })}.{" "}
            {t("checked", {
              date: fullDay(source.checkedAt),
              review: fullDay(source.reviewBy),
            })}
          </p>
          {href ? (
            <a
              className={`inline-flex min-h-11 items-center gap-1.5 sm:pointer-fine:min-h-8 ${link}`}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("openSource")} <span aria-hidden="true">↗</span>
              <span className="sr-only"> {t("newTab")}</span>
            </a>
          ) : null}
        </div>
      </details>
    </>
  );
}

/** What each source says, together: its name appears once, not at every line. */
export function FactList({
  facts,
  today,
}: {
  facts: readonly Fact[];
  today: string;
}) {
  const groups = new Map<string, Fact[]>();
  for (const fact of facts)
    groups.set(fact.source, [...(groups.get(fact.source) ?? []), fact]);
  if (!groups.size) return null;
  return (
    <div className="divide-y border-y">
      {[...groups].map(([source, said]) => (
        <div key={source} className="pt-2.5 pb-1">
          <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-muted-foreground">
            {said.map((fact) => (
              <li key={fact.text}>{fact.text}</li>
            ))}
          </ul>
          <Citation facts={said} today={today} />
        </div>
      ))}
    </div>
  );
}

export type SourcedRow = { key: string; facts: Fact[]; children: ReactNode };

/** Rows of any shape: the ones in a row from the same page share its source. */
export function SourcedRows({
  rows,
  today,
}: {
  rows: readonly SourcedRow[];
  today: string;
}) {
  const groups: { pages: string; rows: SourcedRow[] }[] = [];
  for (const row of rows) {
    const pages = [...new Set(row.facts.map((f) => f.source))].join(" ");
    const last = groups.at(-1);
    if (last && pages && last.pages === pages) last.rows.push(row);
    else groups.push({ pages, rows: [row] });
  }
  return (
    <div className="divide-y border-y">
      {groups.map((group) => {
        const facts = group.rows.flatMap((row) => row.facts);
        return (
          <div
            key={group.rows[0]?.key}
            className={`pt-2.5 ${group.pages ? "pb-1" : "pb-2.5"}`}
          >
            <ul className="flex flex-col gap-2.5">
              {group.rows.map((row) => (
                <li key={row.key}>{row.children}</li>
              ))}
            </ul>
            {group.pages
              ? group.pages
                  .split(" ")
                  .map((page) => (
                    <Citation
                      key={page}
                      facts={facts.filter((f) => f.source === page)}
                      today={today}
                    />
                  ))
              : null}
          </div>
        );
      })}
    </div>
  );
}

/** What nobody has published: said out loud instead of left out. */
export function Missing({ items }: { items: readonly string[] }) {
  const t = useTranslations("StudentArrival");
  if (!items.length) return null;
  return (
    <div className="rounded-md border border-dashed border-border-strong px-4 py-3 text-sm">
      <p className="font-semibold">{t("missing")}</p>
      <ul className="mt-1 list-disc pl-5 text-pretty text-muted-foreground">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
