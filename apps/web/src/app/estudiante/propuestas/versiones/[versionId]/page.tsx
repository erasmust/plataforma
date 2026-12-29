import {
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
} from "@ea/mobility";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../../../lib/access";
import { formatCourseList } from "../../../_home/missing-guides";
import { BriefSheet } from "../../_brief/brief-sheet";
import { copiedBrief } from "../../_brief/copy-brief";
import {
  LEARNING_AGREEMENT,
  LEARNING_AGREEMENT_READ_ON,
  LEARNING_AGREEMENT_URL,
} from "../../_brief/learning-agreement";
import { loadBrief } from "../../_brief/load-brief";
import { PrintButton } from "../../_brief/print-button";
import { briefQuestions } from "../../_brief/questions";
import { speaker } from "../../_brief/say";
import { WrittenQuestions } from "../../_brief/written-questions";
import { CopyTable } from "../../_frame/copy-table";
import { stateText } from "../../_frame/state";
import { TEXT_ACTION } from "../../proposal-ui";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentBrief");
  return { title: t("metaTitle") };
}

/** One saved version as a sheet for coordination and its questions (M6-34). */
export default async function ProposalBriefPage({
  params,
}: {
  params: Promise<{ versionId: string }>;
}) {
  const { versionId } = await params;
  const actor = await requireAccess(
    "student.area.enter",
    `/estudiante/propuestas/versiones/${versionId}`,
  );
  // Unknown, foreign and malformed ids all answer 404: no existence leak.
  const loaded = await loadBrief(actor, versionId);
  if (!loaded) notFound();
  const { brief, deadline, today, draftId, newer, changedSince } = loaded;

  const t = await getTranslations("StudentBrief");
  const say = speaker(t, "es");
  const questions = briefQuestions(brief);
  const empty =
    brief.decide.length + brief.ask.length + brief.ready.length === 0;
  const stands = stateText(
    await getTranslations("StudentProposalState"),
    brief.state,
  );
  const state = `${stands.name}. ${stands.why}`;
  const copied = copiedBrief(brief, t, {
    mark: PROPOSAL_UNOFFICIAL_MARK,
    notice: PROPOSAL_RECOMMENDATION_NOTICE,
    today,
    state,
  });
  const newTab = <span className="sr-only"> {t("newTab")}</span>;

  return (
    <div className="mx-auto flex max-w-[760px] flex-col gap-6">
      <div className="flex flex-col gap-3 print:hidden">
        <Link
          href={
            draftId
              ? `/estudiante/propuestas/${draftId}`
              : "/estudiante/propuestas"
          }
          className={`${TEXT_ACTION} self-start`}
        >
          {t(draftId ? "back" : "backAll")}
        </Link>
        <p className="text-pretty text-muted-foreground">
          {t("intro", { number: brief.versionNumber })}
        </p>
        {newer ? (
          <p className="text-pretty">
            {t("newer", { number: newer.number })}{" "}
            <Link
              href={`/estudiante/propuestas/versiones/${newer.id}`}
              className={TEXT_ACTION}
            >
              {t("newerLink")}
            </Link>
          </p>
        ) : null}
        {changedSince ? (
          <p className="text-pretty">
            {t("changed", { number: brief.versionNumber })}
          </p>
        ) : null}
        {brief.repeated.length > 0 ? (
          <p className="text-pretty">
            {t("repeated", { courses: formatCourseList(brief.repeated) })}
          </p>
        ) : null}
        {empty ? null : (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <PrintButton />
            <span className="text-sm text-muted-foreground">
              <CopyTable
                label={t("copy")}
                done={t("copied")}
                text={copied.text}
                html={copied.html}
              />
            </span>
          </div>
        )}
      </div>

      {empty ? (
        <p className="border-y py-6 text-pretty text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <BriefSheet
          brief={brief}
          today={today}
          state={state}
          mark={PROPOSAL_UNOFFICIAL_MARK}
          notice={PROPOSAL_RECOMMENDATION_NOTICE}
        />
      )}

      {empty ? null : (
        <section
          aria-labelledby="preguntas"
          className="mt-6 flex flex-col gap-5 print:hidden"
        >
          <div>
            <h2
              id="preguntas"
              className="scroll-mt-24 font-display text-[21px] leading-[1.25] font-semibold tracking-[-0.02em]"
            >
              {t("messagesTitle")}
            </h2>
            <p className="mt-1.5 text-pretty text-muted-foreground">
              {t(questions.length > 0 ? "messagesIntro" : "messagesNone")}
            </p>
          </div>
          {questions.length > 0 ? (
            <>
              <p className="text-pretty">
                {deadline
                  ? t("deadline", {
                      label: deadline.label,
                      date: say.day(deadline.date) ?? "",
                    })
                  : t("deadlineNone")}
                {deadline ? (
                  <span className="block text-sm text-muted-foreground">
                    «{deadline.quote}»{" "}
                    <a
                      href={deadline.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={TEXT_ACTION}
                    >
                      {t("deadlineSource")}
                      {newTab}
                    </a>
                  </span>
                ) : null}
              </p>
              <WrittenQuestions
                questions={questions}
                trip={{
                  origin: brief.origin.name,
                  destination: brief.destination.name,
                  academicYear: brief.academicYear,
                  period: brief.period,
                }}
                sites={{
                  origin: brief.origin.website,
                  destination: brief.destination.website,
                }}
              />
              <details className="rounded-lg border bg-surface px-5 py-3 sm:px-7">
                <summary className="flex min-h-11 cursor-pointer items-center rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                  {t("why")}
                </summary>
                <div className="flex flex-col gap-2 pb-2 text-pretty">
                  <p>{t("whyBody")}</p>
                  {LEARNING_AGREEMENT.map((quote) => (
                    <p
                      key={quote}
                      lang="en"
                      className="text-sm text-muted-foreground"
                    >
                      «{quote}»
                    </p>
                  ))}
                  <a
                    href={LEARNING_AGREEMENT_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${TEXT_ACTION} self-start`}
                  >
                    {t("whySource", {
                      date: say.day(LEARNING_AGREEMENT_READ_ON) ?? "",
                    })}
                    {newTab}
                  </a>
                </div>
              </details>
            </>
          ) : null}
        </section>
      )}
    </div>
  );
}
