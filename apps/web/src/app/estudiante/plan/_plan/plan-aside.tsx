import type { ProposalBlock } from "@ea/mobility";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Button } from "../../../../components/ui/button";
import { AlternativeLine } from "../../_fit/alternative-line";
import { FitLine } from "../../_fit/fit-line";
import { formatCredits } from "../../_home/hero";
import { joinCourses, StatusDot } from "../../analisis/_motor/motor-header";
import { ReanalyzeButton } from "../../analisis/_motor/reanalyze-button";
import { languageNames } from "../../languages";
import { itemFromCurrentEdition } from "../../propuestas/proposal-seed";
import { safeSourceHref } from "../../propuestas/proposal-ui";
import { itemKey, PLAN_COURSE_ID } from "./join";
import { JoinByHand } from "./join-by-hand";
import type { LoadedPlan } from "./load-plan";
import type { LooseReason, PlanCourse, PlanOrigin } from "./plan";
import { JoinButton, JoinCourseButton, RemoveButton } from "./plan-actions";

const QUOTES = 6;

/** Reasons that a new analysis would settle. */
const REPEAT: ReadonlySet<LooseReason> = new Set<LooseReason>([
  "sin_analisis",
  "sin_leer",
  "anterior",
  "a_revisar",
  "fallido",
]);
/** The last analysis is of today and has its own answer for the course. */
const ANSWERED: ReadonlySet<LooseReason> = new Set<LooseReason>([
  "ocupada",
  "sin_resultado",
  "sin_evaluar",
  "parcial",
]);

const analysisHref = (analysisId: string, bloque: string) =>
  `/estudiante/analisis/${analysisId}?${new URLSearchParams({ bloque })}`;

/** The selected course, explained: what joins it or what could. */
export async function PlanAside({ plan }: { plan: LoadedPlan }) {
  const t = await getTranslations("StudentPlan");
  const tf = await getTranslations("StudentFit");
  const { view, analysis, destination, alternative } = plan;
  const course = view.origins.find((o) => o.selected);
  if (!course) return null;
  const block = plan.draft?.blocks.find((b) => b.id === course.blockId) ?? null;
  const offered = view.destinations.filter(
    (d) =>
      course.suggestion &&
      d.suggestedBy.includes(course.suggestion.analysisBlockId),
  );
  const guides = analysis
    ? analysisHref(analysis.id, `curso-${course.courseId}`)
    : null;
  const { reason } = course;
  const reanalyze = (
    <ReanalyzeButton
      destinationId={destination.id}
      destination={destination.name}
      currentId={analysis?.id ?? null}
      main
    />
  );
  const running =
    analysis?.status === "queued" || analysis?.status === "running";
  const repeat = reason !== null && REPEAT.has(reason) && !running;
  return (
    <aside
      id="por-que"
      aria-label={t("asideLabel")}
      className="flex scroll-mt-16 flex-col border-t bg-background px-4 pt-6 pb-28 sm:px-7 @min-[980px]/page:border-t-0 @min-[980px]/page:border-l @min-[980px]/page:pt-7 @min-[980px]/page:pb-24"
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
          outdated={
            !view.outdated.includes(block.id)
              ? null
              : {
                  answer:
                    reason && ANSWERED.has(reason) && !course.outside
                      ? { reason, href: guides }
                      : null,
                  // It would not read a course that is no longer chosen.
                  action: repeat && !course.outside ? reanalyze : null,
                }
          }
          guides={
            block.analysisId ? analysisHref(block.analysisId, block.id) : null
          }
        />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("loose")}</p>
          <Title>{course.title}</Title>
          <p className="mt-2 text-pretty text-muted-foreground">
            {t(`reason_${reason ?? "sin_analisis"}`, {
              destination: destination.name,
            })}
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
          {offered.length === 0 && plan.likeness.length > 0 ? (
            <section
              aria-label={t("likeness")}
              className="mt-3.5 border-t pt-2.5"
            >
              <p className="text-sm text-muted-foreground">{t("likeness")}</p>
              <ul>
                {plan.likeness.map((c) => (
                  <li key={c.key}>
                    <span className="font-semibold wrap-break-word">
                      {c.title}
                    </span>
                    <FitLine fit={c.fit} course={c.title} />
                  </li>
                ))}
              </ul>
            </section>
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
                variant={alternative ? "outline" : "default"}
              >
                {t("joinWith", {
                  destination: joinCourses(course.suggestion.destination),
                })}
              </JoinButton>
            ) : null}
            {repeat ? reanalyze : null}
            {guides && !course.noGuide ? (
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
          {alternative ? (
            <div className="mt-3.5">
              <AlternativeLine found={alternative.found}>
                {alternative.found ? (
                  <JoinCourseButton
                    originKey={course.key}
                    course={itemFromCurrentEdition(alternative.found.edition)}
                  >
                    {tf("join", { course: alternative.found.title })}
                  </JoinCourseButton>
                ) : null}
              </AlternativeLine>
            </div>
          ) : null}
        </>
      )}
      {course.ambiguous ? (
        <p className="mt-5 border-t pt-3 text-sm text-pretty">
          {t("ambiguous")}
        </p>
      ) : course.credits !== null || block ? (
        <div className="mt-5">
          <JoinByHand
            key={course.key}
            originKey={course.key}
            courses={plan.destinationEditions.map((edition) => ({
              item: itemFromCurrentEdition(edition),
              fit: plan.fits.get(edition.editionId) ?? null,
            }))}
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
    <h2
      id={PLAN_COURSE_ID}
      tabIndex={-1}
      className="mt-0.5 scroll-mt-16 rounded-sm font-display text-[22px] leading-[1.22] font-semibold tracking-[-0.025em] text-balance wrap-break-word text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {children}
    </h2>
  );
}

async function CourseFacts({ course }: { course: PlanCourse }) {
  const t = await getTranslations("StudentPlan");
  const credits = `${formatCredits(course.credits)} ${course.system}`;
  if (course.fit)
    return (
      <>
        <span className="text-sm text-muted-foreground">{credits}</span>
        <FitLine fit={course.fit} course={course.title} />
      </>
    );
  return (
    <span className="text-sm text-muted-foreground">
      {[
        credits,
        course.languages?.length
          ? languageNames(course.languages)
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
  outdated,
}: {
  block: ProposalBlock;
  course: PlanOrigin;
  courses: PlanCourse[];
  doubts: { id: string; text: string }[];
  guides: string | null;
  outdated: {
    /** What the last analysis says instead, when it is of today. */
    answer: { reason: LooseReason; href: string | null } | null;
    action: ReactNode;
  } | null;
}) {
  const t = await getTranslations("StudentPlan");
  const format = await getFormatter();
  const origin = joinCourses(block.originItems.map((i) => i.title));
  const quotes = block.citations.filter((c) => safeSourceHref(c.sourceUrl));
  return (
    <>
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <StatusDot status={outdated ? "sin_evaluar" : block.status} />
        {t("status", { value: outdated ? "desactualizada" : block.status })}
      </p>
      <Title>
        {t("pair", {
          origin,
          destination: joinCourses(block.destinationItems.map((i) => i.title)),
        })}
      </Title>
      <p className="mt-2 text-pretty text-muted-foreground">
        {outdated
          ? t(outdated.answer ? "outdatedNotRepeated" : "outdatedNote", {
              status: t("status", { value: block.status }),
              reason: outdated.answer?.reason ?? "",
            })
          : t(
              block.status === "sin_evaluar" && !block.analysisId
                ? "byHand"
                : `joined_${block.status}`,
            )}
        {course.outside ? ` ${t("outsideNote")}` : null}
      </p>
      {outdated?.action ? (
        <div className="mt-3.5 flex flex-wrap gap-2">{outdated.action}</div>
      ) : null}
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
                  className="mt-0.5 inline-flex min-h-11 items-center self-start rounded-sm text-xs text-muted-foreground underline underline-offset-4 hover:text-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:pointer-fine:min-h-6"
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
      {guides || outdated?.answer?.href ? (
        <div className="mt-3.5 flex flex-wrap gap-2">
          {outdated?.answer?.href ? (
            <Button asChild variant="outline">
              <Link href={outdated.answer.href}>{t("seeLastAnalysis")}</Link>
            </Button>
          ) : null}
          {guides ? (
            <Button asChild variant="outline">
              <Link href={guides}>{t("seeGuides")}</Link>
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="mt-3">
        <RemoveButton blockId={block.id}>{t("remove")}</RemoveButton>
      </div>
    </>
  );
}
