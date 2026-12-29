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
      <details className="group">
        <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:pointer-fine:min-h-8 [&::-webkit-details-marker]:hidden">
          <Chevron />
          {t("source", { publisher: source.publisher })}
        </summary>
        <div className="mt-1 mb-2 border-l-2 border-art pl-3.5 text-sm">
          {facts.map((fact) => (
            <blockquote key={fact.quote} className="mb-1.5">
              <q className="leading-relaxed text-ink-quote [quotes:'«'_'»']">
                {fact.quote}
              </q>
            </blockquote>
          ))}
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

export function Cited({
  fact,
  today,
  lead,
}: {
  fact: Fact;
  today: string;
  lead?: ReactNode;
}) {
  return (
    <>
      {lead}
      <p className="text-pretty">{fact.text}</p>
      <Citation facts={[fact]} today={today} />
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
