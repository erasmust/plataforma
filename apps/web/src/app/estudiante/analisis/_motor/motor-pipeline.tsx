import { getTranslations } from "next-intl/server";
import type { MotorPipeline } from "./pipeline";

function Step({
  n,
  tag,
  title,
  body,
  figure,
}: {
  n: number;
  /** Who does the step: the sources, a fixed check, the AI or a change. */
  tag: string;
  title: string;
  body: string;
  figure: string | null;
}) {
  return (
    <li className="flex gap-3 border-t py-4 md:flex-col md:gap-2">
      <span
        aria-hidden="true"
        className="grid size-7 shrink-0 place-items-center rounded-full bg-stone font-data text-sm font-semibold text-foreground"
      >
        {n}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-xs text-muted-foreground">{tag}</span>
        <span className="text-sm font-semibold text-foreground">{title}</span>
        <span className="text-xs text-pretty text-muted-foreground">
          {body}
        </span>
        {figure ? (
          <span className="font-data text-xs font-medium text-foreground">
            {figure}
          </span>
        ) : null}
      </span>
    </li>
  );
}

/**
 * «Cómo ha llegado el motor a este resultado» (M6-09, block 2): the five
 * steps under the result, each with the figure the analysis really stores.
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
        className="font-display text-lg font-semibold text-foreground"
      >
        {t("title")}
      </h2>
      <ol
        aria-labelledby="pipeline"
        className="grid gap-x-5 md:grid-cols-[repeat(auto-fit,minmax(180px,1fr))]"
      >
        <Step
          n={1}
          tag={t("sourcesTag")}
          title={t("sourcesTitle")}
          body={t("sourcesBody")}
          figure={t("sourcesFigure", p.sources)}
        />
        <Step
          n={2}
          tag={t("deterministicTag")}
          title={t("candidatesTitle")}
          body={t("candidatesBody")}
          figure={null}
        />
        <Step
          n={3}
          tag={t("deterministicTag")}
          title={t("rulesTitle")}
          body={t("rulesBody")}
          figure={t("rulesFigure", p.rules)}
        />
        <Step
          n={4}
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
