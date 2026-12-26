import { getTranslations } from "next-intl/server";
import type { MotorPipeline } from "./pipeline";

type Kind = "fuentes" | "determinista" | "ia" | "cambios";

/** Kind of step, as in the canvas: plain, deterministic, AI or changes. */
const TAG: Record<Kind, string> = {
  fuentes: "text-muted-foreground",
  determinista:
    "rounded-[4px] bg-status-needs-review-bg px-1.5 text-status-needs-review",
  ia: "rounded-[4px] bg-accent-soft px-1.5 text-accent-text",
  cambios:
    "rounded-[4px] bg-status-conditional-bg px-1.5 text-status-conditional",
};

function Step({
  n,
  kind,
  tag,
  title,
  body,
  figure,
}: {
  n: number;
  kind: Kind;
  tag: string;
  title: string;
  body: string;
  figure: string | null;
}) {
  return (
    <li className="flex w-[78%] shrink-0 snap-start flex-col gap-1.5 rounded-xl border bg-surface px-4 py-3.5 sm:w-auto">
      <span className="flex items-baseline justify-between gap-2">
        <span
          aria-hidden="true"
          className="font-display text-[26px] leading-none font-semibold text-label [font-variant-numeric:lining-nums]"
        >
          {n}
        </span>
        <span
          className={`font-data text-xs tracking-[0.08em] uppercase ${TAG[kind]}`}
        >
          {tag}
        </span>
      </span>
      <span className="font-semibold text-foreground">{title}</span>
      <span className="text-[12.5px] text-pretty text-muted-foreground">
        {body}
      </span>
      {figure ? (
        <span className="mt-auto font-data text-xs text-ink-2">{figure}</span>
      ) : null}
    </li>
  );
}

/**
 * «Cómo ha llegado el motor a este resultado» (M6-09, block 2): the five
 * steps of the canvas, each with the figure the analysis really stores.
 */
export async function MotorPipelineView({
  pipeline,
}: {
  pipeline: MotorPipeline;
}) {
  const t = await getTranslations("StudentMotorPipeline");
  const p = pipeline;
  const changes = p.changes.guides + p.changes.rules;
  const reading =
    p.reading.kind === "activa"
      ? t("readingFigure", { citations: p.reading.citations })
      : t("readingOffFigure");
  return (
    <section aria-labelledby="pipeline" className="flex flex-col gap-3">
      <h2
        id="pipeline"
        className="font-sans text-[13px] font-medium text-muted-foreground"
      >
        {t("title")}
      </h2>
      {/* A row that scrolls on phones (ficha, section 3), a grid from 640 px. */}
      <ol
        aria-labelledby="pipeline"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the row scrolls on phones and must be reachable with the keyboard
        tabIndex={0}
        className="-mx-1 flex snap-x snap-mandatory gap-2 overflow-x-auto px-1 pb-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fit,minmax(190px,1fr))] sm:overflow-visible sm:px-0 sm:pb-0"
      >
        <Step
          n={1}
          kind="fuentes"
          tag={t("sourcesTag")}
          title={t("sourcesTitle")}
          body={t("sourcesBody")}
          figure={t("sourcesFigure", p.sources)}
        />
        <Step
          n={2}
          kind="determinista"
          tag={t("deterministicTag")}
          title={t("candidatesTitle")}
          body={t("candidatesBody")}
          figure={null}
        />
        <Step
          n={3}
          kind="determinista"
          tag={t("deterministicTag")}
          title={t("rulesTitle")}
          body={t("rulesBody")}
          figure={t("rulesFigure", p.rules)}
        />
        <Step
          n={4}
          kind="ia"
          tag={t("aiTag")}
          title={t("readingTitle")}
          body={t(
            p.reading.kind === "activa" ? "readingBody" : "readingOffBody",
          )}
          figure={
            p.reading.withoutBlock === null
              ? reading
              : t("readingWithCoverage", {
                  reading,
                  withoutBlock: p.reading.withoutBlock,
                })
          }
        />
        <Step
          n={5}
          kind="cambios"
          tag={t("changesTag")}
          title={t("changesTitle")}
          body={t("changesBody")}
          figure={
            changes === 0 ? t("changesNone") : t("changesFigure", p.changes)
          }
        />
      </ol>
    </section>
  );
}
