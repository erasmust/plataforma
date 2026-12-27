import { getTranslations } from "next-intl/server";
import { Icon } from "../../_home/icons";
import type { MotorPipeline } from "./pipeline";

function Step({
  n,
  tag,
  title,
  body,
  figure,
}: {
  n: number;
  /** Who does it: the sources, a fixed check, the reading or a change. */
  tag?: string;
  title: string;
  body: string;
  figure?: string | null;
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
        {tag ? (
          <span className="text-xs text-muted-foreground">{tag}</span>
        ) : null}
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
 * What an analysis does, while it is queued or running. The page only knows
 * that it has not finished, so no step is marked as the current one.
 */
export async function MotorStepsView() {
  const t = await getTranslations("StudentMotorPipeline");
  return (
    <section
      aria-labelledby="pasos"
      className="flex flex-col gap-4 px-5 pt-4 pb-1"
    >
      <div className="flex flex-col gap-0.5">
        <h2
          id="pasos"
          className="font-display text-lg font-bold text-foreground"
        >
          {t("stepsTitle")}
        </h2>
        <p className="text-sm text-pretty text-muted-foreground">
          {t("stepsNote")}
        </p>
      </div>
      <ol
        aria-labelledby="pasos"
        className="grid gap-x-5 md:grid-cols-[repeat(auto-fit,minmax(180px,1fr))]"
      >
        <Step n={1} title={t("stepSources")} body={t("stepSourcesBody")} />
        <Step
          n={2}
          title={t("stepCandidates")}
          body={t("stepCandidatesBody")}
        />
        <Step n={3} title={t("stepRules")} body={t("stepRulesBody")} />
        <Step n={4} title={t("stepReading")} body={t("stepReadingBody")} />
      </ol>
    </section>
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
    <details className="group border-t">
      <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-4 rounded-sm py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        <h3
          id="pipeline"
          className="font-sans text-base font-semibold tracking-normal text-foreground"
        >
          {t("title")}
        </h3>
        <Icon
          name="chevron"
          size={18}
          className="shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <ol
        aria-labelledby="pipeline"
        className="mt-2 grid gap-x-5 md:grid-cols-[repeat(auto-fit,minmax(180px,1fr))]"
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
          tag={t("readingTag")}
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
    </details>
  );
}
