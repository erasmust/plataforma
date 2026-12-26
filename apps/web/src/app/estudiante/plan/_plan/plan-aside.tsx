import type { ProposalBlock } from "@ea/mobility";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Button } from "../../../../components/ui/button";
import { formatCredits } from "../../_home/hero";
import { joinCourses, StatusDot } from "../../analisis/_motor/motor-header";
import { ReanalyzeButton } from "../../analisis/_motor/reanalyze-button";
import { itemFromCurrentEdition } from "../../propuestas/proposal-seed";
import { safeSourceHref } from "../../propuestas/proposal-ui";
import { itemKey } from "./join";
import { JoinByHand } from "./join-by-hand";
import type { LoadedPlan } from "./load-plan";
import type { PlanCourse, PlanOrigin } from "./plan";
import { JoinButton, RemoveButton } from "./plan-actions";

const QUOTES = 6;

/** Why a course is not joined, only from what the analysis can prove. */
export type LooseReason =
  | "sin_guia"
  | "sin_analisis"
  | "analizando"
  | "a_revisar"
  | "fallido"
  | "parcial"
  | "ocupada"
  | "sin_resultado"
  | "recomendada"
  | "condicional";

export function looseReason(
  course: PlanOrigin,
  analysis: LoadedPlan["analysis"],
  /** The analysis has a result for it that shares a course with the draft. */
  taken: boolean,
): LooseReason {
  if (course.credits === null) return "sin_guia";
  if (course.suggestion) return course.suggestion.status;
  if (!analysis) return "sin_analisis";
  if (analysis.status === "queued" || analysis.status === "running")
    return "analizando";
  if (analysis.status === "needs_review") return "a_revisar";
  if (analysis.status !== "completed") return "fallido";
  if (analysis.isPartial) return "parcial";
  return taken ? "ocupada" : "sin_resultado";
}

/** The selected course, explained: what joins it or what could. */
export async function PlanAside({ plan }: { plan: LoadedPlan }) {
  const t = await getTranslations("StudentPlan");
  const { view, analysis, destination } = plan;
  const course = view.origins.find((o) => o.selected);
  if (!course) return null;
  const block = plan.draft?.blocks.find((b) => b.id === course.blockId) ?? null;
  const own = plan.originEditions.find((e) => e.courseId === course.key);
  const answered = analysis?.blocks.find(
    (b) =>
      b.status !== "sin_evaluar" &&
      own !== undefined &&
      b.originCourseEditionIds.includes(own.editionId),
  );
  const offered = view.destinations.filter(
    (d) =>
      course.suggestion &&
      d.suggestedBy.includes(course.suggestion.analysisBlockId),
  );
  const guides = analysis
    ? `/estudiante/analisis/${analysis.id}?bloque=curso-${course.key}`
    : null;
  const reason = looseReason(course, analysis, answered !== undefined);
  return (
    <aside
      id="por-que"
      aria-label={t("asideLabel")}
      className="flex scroll-mt-16 flex-col border-t bg-background px-4 pt-6 pb-28 sm:px-7 @min-[980px]/page:border-t-0 @min-[980px]/page:border-l @min-[980px]/page:pt-7 @min-[980px]/page:pb-8"
    >
      {block ? (
        <Joined
          block={block}
          course={course}
          courses={view.destinations.filter((d) => d.blockId === block.id)}
          doubts={(plan.draft?.doubts ?? []).filter(
            (d) => d.blockId === block.id && !d.resolved,
          )}
          // The analysis it came from, which may not be the latest one.
          guides={
            block.analysisId
              ? `/estudiante/analisis/${block.analysisId}?bloque=curso-${course.key}`
              : null
          }
        />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("loose")}</p>
          <Title>{course.title}</Title>
          <p className="mt-2 text-pretty text-muted-foreground">
            {t(`reason_${reason}`, { destination: destination.name })}
          </p>
          {offered.length > 0 ? (
            <ul className="mt-3.5 flex flex-col border-t">
              {offered.map((d) => (
                <li key={d.key} className="flex flex-col py-2.5">
                  <span className="font-semibold wrap-break-word">
                    {d.title}
                  </span>
                  <CourseFacts course={d} />
                </li>
              ))}
            </ul>
          ) : null}
          {course.suggestion && course.suggestion.origin.length > 1 ? (
            <p className="mt-1 text-sm text-pretty text-muted-foreground">
              {t("joinsMore", {
                courses: joinCourses(
                  course.suggestion.origin.filter((o) => o !== course.title),
                ),
              })}
            </p>
          ) : null}
          <div className="mt-3.5 flex flex-wrap gap-2">
            {course.suggestion ? (
              <JoinButton
                blockIds={[course.suggestion.analysisBlockId]}
                courses={joinCourses(course.suggestion.origin)}
              >
                {t("joinWith", {
                  destination: joinCourses(course.suggestion.destination),
                })}
              </JoinButton>
            ) : null}
            {reason === "sin_analisis" || reason === "a_revisar" ? (
              <ReanalyzeButton
                destinationId={destination.id}
                destination={destination.name}
                currentId={analysis?.id ?? null}
                main
              />
            ) : null}
            {guides && reason !== "sin_guia" ? (
              <Button asChild variant="outline">
                <Link href={guides}>
                  {t(course.suggestion ? "readGuides" : "seeAnalysis")}
                </Link>
              </Button>
            ) : null}
            {reason === "sin_resultado" ? (
              <Button asChild variant="outline">
                <Link href="/estudiante/comparar">{t("otherDestination")}</Link>
              </Button>
            ) : null}
          </div>
        </>
      )}
      {course.credits !== null || block ? (
        <div className="mt-5">
          <JoinByHand
            key={course.key}
            originKey={course.key}
            courses={plan.destinationEditions.map(itemFromCurrentEdition)}
            used={(block?.destinationItems ?? []).map(itemKey)}
            joined={block !== null}
            taken={view.destinations
              .filter((d) => d.blockId !== null && d.blockId !== block?.id)
              .map((d) => d.key)}
          />
        </div>
      ) : null}
      <p className="mt-4 text-xs text-pretty text-muted-foreground">
        {t("disclaimer")}
      </p>
    </aside>
  );
}

function Title({ children }: { children: ReactNode }) {
  return (
    <h2 className="mt-0.5 font-display text-[22px] leading-[1.22] font-semibold tracking-[-0.025em] text-balance wrap-break-word text-foreground">
      {children}
    </h2>
  );
}

async function CourseFacts({ course }: { course: PlanCourse }) {
  const t = await getTranslations("StudentPlan");
  return (
    <span className="text-sm text-muted-foreground">
      {[
        `${formatCredits(course.credits)} ${course.system}`,
        course.languages?.length
          ? course.languages.join(", ").toLocaleLowerCase("es")
          : t("languageUnknown"),
        t("period", { value: course.period }),
      ].join(", ")}
    </span>
  );
}

async function Joined({
  block,
  course,
  courses,
  doubts,
  guides,
}: {
  block: ProposalBlock;
  course: PlanOrigin;
  courses: PlanCourse[];
  doubts: { id: string; text: string }[];
  guides: string | null;
}) {
  const t = await getTranslations("StudentPlan");
  const format = await getFormatter();
  const origin = joinCourses(block.originItems.map((i) => i.title));
  const quotes = block.citations.filter((c) => safeSourceHref(c.sourceUrl));
  return (
    <>
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <StatusDot status={block.status} />
        {t("status", { value: block.status })}
      </p>
      <Title>
        {t("pair", {
          origin,
          destination: joinCourses(block.destinationItems.map((i) => i.title)),
        })}
      </Title>
      <p className="mt-2 text-pretty text-muted-foreground">
        {t(
          block.status === "sin_evaluar" && !block.analysisId
            ? "byHand"
            : `joined_${block.status}`,
        )}
        {course.outside ? ` ${t("outsideNote")}` : null}
      </p>
      <ul className="mt-3.5 flex flex-col border-t">
        {courses.map((c) => (
          <li key={c.key} className="flex flex-col py-2.5">
            <span className="font-semibold wrap-break-word">{c.title}</span>
            <CourseFacts course={c} />
          </li>
        ))}
      </ul>
      {quotes.length > 0 ? (
        <section aria-label={t("quotes")} className="border-t">
          <h3 className="pt-3 font-sans text-sm font-normal text-muted-foreground">
            {t("quotes")}
          </h3>
          <ul className="flex flex-col divide-y">
            {quotes.slice(0, QUOTES).map((c, i) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: quotes have no id and keep their order
                key={`${c.fragmentId}:${i}`}
                className="flex flex-col py-2.5 text-sm"
              >
                <q className="text-pretty wrap-break-word text-ink-quote">
                  {c.quote}
                </q>
                <a
                  href={safeSourceHref(c.sourceUrl) ?? undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-0.5 inline-flex min-h-11 items-center self-start rounded-sm text-xs text-muted-foreground underline underline-offset-4 hover:text-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:min-h-6"
                >
                  {c.capturedAt
                    ? t("sourceOf", {
                        date: format.dateTime(new Date(c.capturedAt), {
                          dateStyle: "medium",
                        }),
                      })
                    : t("source")}
                  <span className="sr-only"> {t("newTab")}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {doubts.length > 0 ? (
        <section aria-label={t("doubts")} className="border-t">
          <h3 className="pt-3 font-sans text-sm font-normal text-muted-foreground">
            {t("doubts")}
          </h3>
          <ul className="flex flex-col divide-y">
            {doubts.map((d) => (
              <li
                key={d.id}
                className="py-2.5 text-sm text-pretty wrap-break-word"
              >
                {d.text}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {block.notes ? (
        <p className="border-t py-2.5 text-sm text-pretty wrap-break-word">
          <span className="text-muted-foreground">{t("note")}</span>{" "}
          {block.notes}
        </p>
      ) : null}
      {guides ? (
        <div className="mt-3.5 flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link href={guides}>{t("seeGuides")}</Link>
          </Button>
        </div>
      ) : null}
      <div className="mt-3">
        <RemoveButton blockId={block.id}>{t("remove")}</RemoveButton>
      </div>
    </>
  );
}
