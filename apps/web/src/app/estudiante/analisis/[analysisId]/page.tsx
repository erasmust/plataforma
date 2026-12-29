import { listEditionSnapshotsByIds } from "@ea/catalog";
import {
  type AnalysisDetailRecord,
  getDestinationAnalysis,
  listOriginAnalysisEditions,
  selectOneCurrentEditionPerCourse,
} from "@ea/engine";
import { listInstitutionsByIds } from "@ea/institutions";
import { getStudentContext, listProposalDrafts } from "@ea/mobility";
import { listFragmentsByIds } from "@ea/sources";
import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireAccess } from "../../../../lib/access";
import { pageAddress } from "../../../../lib/return-path";
import { type Alternative, findAlternative } from "../../_fit/find-alternative";
import { clashes } from "../../_fit/fit-text";
import { loadFits, loadStudentRules } from "../../_fit/load";
import { isOutdated, stillHolds } from "../../_home/course-result";
import { HomeNotice } from "../../_home/home-proposal";
import { parseExplorerQuery } from "../../comparar/_explorer/explorer";
import {
  type ExplorerData,
  loadExplorer,
} from "../../comparar/_explorer/load-explorer";
import { PAGE } from "../../comparar/_explorer/page-class";
import { planHref } from "../../plan/_plan/join";
import { RememberDestination } from "../../shell/remember-destination";
import {
  motorBlocks,
  proposalChecks,
  shownStatus,
  weakestStatus,
} from "../_motor/blocks";
import { motorReview } from "../_motor/changes";
import { motorHeader } from "../_motor/header";
import { analysisEditionsInUse } from "../_motor/in-use";
import { MotorBlocksView } from "../_motor/motor-blocks";
import { MotorCommands } from "../_motor/motor-commands";
import { MotorFacts, MotorQuestion } from "../_motor/motor-header";
import { MotorPipelineView, MotorStepsView } from "../_motor/motor-pipeline";
import { MotorReviewBand } from "../_motor/motor-review";
import {
  MotorFailed,
  MotorProposalChecks,
  MotorSkeleton,
} from "../_motor/motor-states";
import { verifiedOriginCoverage } from "../_motor/origin-coverage";
import { motorPipeline } from "../_motor/pipeline";
import { ReanalyzeButton } from "../_motor/reanalyze-button";
import { AnalysisProgressWatcher } from "../analysis-progress-watcher";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentAnalysis");
  return { title: t("detailMetaTitle") };
}

type DetailPageProps = {
  params: Promise<{ analysisId: string }>;
  searchParams: Promise<{ bloque?: string | string[] }>;
};

export default async function StudentAnalysisDetailPage({
  params,
  searchParams,
}: DetailPageProps) {
  const { analysisId } = await params;
  const actor = await requireAccess(
    "student.area.enter",
    pageAddress(`/estudiante/analisis/${analysisId}`, await searchParams),
  );
  const result = await getDestinationAnalysis(actor, analysisId);
  if (!result.ok) {
    if (result.error === "invalid") {
      notFound();
    }
    forbidden();
  }

  // Authorised above, so a refusal keeps its status code; the rest streams.
  const t = await getTranslations("StudentAnalysis");
  return (
    <Suspense
      fallback={
        <div role="status" className={PAGE}>
          <span className="sr-only">{t("loading")}</span>
          <MotorSkeleton />
        </div>
      }
    >
      <AnalysisDetail
        actor={actor}
        analysis={result.analysis}
        searchParams={searchParams}
      />
    </Suspense>
  );
}

async function AnalysisDetail({
  actor,
  analysis,
  searchParams,
}: {
  actor: Awaited<ReturnType<typeof requireAccess>>;
  analysis: AnalysisDetailRecord;
  searchParams: DetailPageProps["searchParams"];
}) {
  const { bloque } = await searchParams;
  const tm = await getTranslations("StudentMotor");
  const tf = await getTranslations("StudentFit");
  const editionIds = new Set<string>();
  const fragmentIds = new Set<string>();
  for (const block of analysis.blocks) {
    for (const id of block.originCourseEditionIds) editionIds.add(id);
    for (const id of block.destinationCourseEditionIds) editionIds.add(id);
    for (const claim of block.claims) fragmentIds.add(claim.fragmentId);
  }
  // Guides a change replaced, to name them in the «A revisar» band.
  for (const change of analysis.changes ?? [])
    if (change.kind === "course_edition_superseded")
      editionIds.add(change.previousVersionId);

  const [
    institutions,
    blockEditions,
    fragments,
    contextResult,
    draftsResult,
    explorer,
  ] = await Promise.all([
    listInstitutionsByIds([
      analysis.originInstitutionId,
      analysis.destinationInstitutionId,
    ]),
    listEditionSnapshotsByIds([...editionIds]),
    listFragmentsByIds([...fragmentIds]),
    getStudentContext(actor),
    listProposalDrafts(actor),
    loadExplorer(actor),
  ]);
  const context = contextResult.ok ? contextResult.context : null;
  // A chosen course without a block is proven by the edition the analysis
  // recorded as input; those snapshots are read only when there is one.
  const firstCoverage = verifiedOriginCoverage({
    analysis,
    editions: blockEditions,
    originContext: context,
  });
  const editions =
    firstCoverage && firstCoverage.uncoveredCourseIds.length > 0
      ? [
          ...blockEditions,
          ...(await listEditionSnapshotsByIds(
            (analysis.inputEditionIds ?? []).filter(
              (id) => !editionIds.has(id),
            ),
          )),
        ]
      : blockEditions;
  const coverage = verifiedOriginCoverage({
    analysis,
    editions,
    originContext: context,
  });
  const drafts = draftsResult.ok ? draftsResult.drafts : [];
  const draft =
    drafts
      .filter(
        (d) => d.destinationInstitutionId === analysis.destinationInstitutionId,
      )
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0] ?? null;
  const destinationRecord = institutions.find(
    (entry) => entry.id === analysis.destinationInstitutionId,
  );
  const header = motorHeader({
    analysis,
    destination: destinationRecord
      ? {
          id: destinationRecord.id,
          name: destinationRecord.name,
          code: destinationRecord.code || null,
        }
      : null,
    editions,
    originContext: context,
    draftId: draft?.id ?? null,
  });

  const pipeline = motorPipeline({
    analysis,
    editions,
    originContext: context,
  });
  // Chosen courses without a block, only when the context is unchanged: the
  // edition the analysis read, or the current one when it read none.
  const uncoveredIds = coverage?.uncoveredCourseIds ?? [];
  const proven = new Map(
    (coverage?.uncoveredEditions ?? []).map((e) => [e.courseId, e]),
  );
  const missing = uncoveredIds.filter((id) => !proven.has(id));
  const current =
    context && missing.length > 0
      ? selectOneCurrentEditionPerCourse(
          (
            await listOriginAnalysisEditions({
              ...context,
              originCourseIds: missing,
            })
          ).editions,
          context.academicYear,
        )
      : [];
  const uncovered = uncoveredIds
    .map((id) => proven.get(id) ?? current.find((e) => e.courseId === id))
    .filter((e) => e !== undefined)
    .map((e) => ({
      courseId: e.courseId,
      title: e.title,
      creditsValue: e.creditsValue,
      creditsSystem: e.creditsSystem,
    }));
  const originRecord = institutions.find(
    (entry) => entry.id === analysis.originInstitutionId,
  );
  const suggested = new Set(
    analysis.blocks.flatMap((b) => b.destinationCourseEditionIds),
  );
  const [inUse, rules] = await Promise.all([
    analysisEditionsInUse(analysis, context, blockEditions),
    context ? loadStudentRules(context) : null,
  ]);
  const fits =
    context && rules
      ? await loadFits(
          context,
          rules,
          blockEditions.filter((e) => suggested.has(e.editionId)),
        )
      : new Map();
  const blocks = motorBlocks({
    analysis,
    destination: {
      name: destinationRecord?.name ?? "",
      code: destinationRecord?.code || null,
    },
    origin: {
      name: originRecord?.name ?? "",
      code: originRecord?.code || null,
    },
    editions,
    fragments,
    uncovered,
    originTotal:
      header.headline.kind === "resultado" ? header.headline.total : null,
    drafts,
    fits,
    stillHolds: (ids) => stillHolds(analysis, context, ids, inUse),
    selected: typeof bloque === "string" ? bloque : null,
  });

  // Only when the suggestion in view clashes: it reads the whole catalogue.
  const shown = blocks?.detail?.kind === "bloque" ? blocks.detail : null;
  const alternative: Alternative | null =
    context && rules && shown?.fits.some(({ fit }) => clashes(fit).length > 0)
      ? await findAlternative({
          context,
          student: context,
          rules,
          destinationId: analysis.destinationInstitutionId,
          originCourseIds: shown.courseIds,
          taken: [
            ...blockEditions
              .filter((e) => suggested.has(e.editionId))
              .map((e) => e.courseId),
            ...(draft?.blocks ?? []).flatMap((b) =>
              b.destinationItems.flatMap((i) => i.courseId ?? []),
            ),
          ],
        })
      : null;

  const review = motorReview({ analysis, editions }) ?? [];
  const outdated = context !== null && isOutdated(analysis, context);
  const changed = outdated || review.length > 0;
  const checks = proposalChecks(analysis);
  const running = analysis.status === "queued" || analysis.status === "running";
  const destinationName = destinationRecord?.name ?? "";
  const others = await otherDestinations({
    explorer,
    currentId: analysis.destinationInstitutionId,
    courseIds: blocks?.detail?.courseIds ?? [],
  });
  const row = blocks?.rows.find((r) => r.selected);
  const status = row ? shownStatus(row) : null;
  const now = new Date();
  const reanalyze = (main: boolean) =>
    header.reanalyze ? (
      <ReanalyzeButton
        destinationId={header.reanalyze.destinationId}
        currentId={analysis.id}
        main={main}
      />
    ) : null;

  const saved = explorer
    ?.viewOf(parseExplorerQuery({}))
    .rows.some((r) => r.inStudy && r.id === analysis.destinationInstitutionId);

  return (
    <div className={`${PAGE} gap-[26px]`}>
      {saved ? (
        <RememberDestination
          accountId={actor.userId}
          destinationId={analysis.destinationInstitutionId}
        />
      ) : null}
      {blocks ? (
        <MotorBlocksView
          view={blocks}
          origin={originRecord?.name ?? ""}
          destination={destinationName}
          headline={header.headline}
          destinations={[
            {
              id: analysis.destinationInstitutionId,
              name: destinationName,
              href: row?.href ?? `/estudiante/analisis/${analysis.id}`,
              current: true,
              review: row?.kind === "bloque" && row.review,
              previous: false,
              status:
                status === null || status === "sin_leer"
                  ? "sin_analisis"
                  : status,
            },
            ...others.map((d) => ({ ...d, current: false })),
          ]}
          alternative={
            alternative && {
              found: alternative.found,
              href: planHref(
                analysis.destinationInstitutionId,
                shown?.courseIds[0],
              ),
              label: tf("joinInPlan"),
            }
          }
          // Only when this one has nothing firm to offer.
          elsewhere={
            status === "recomendada"
              ? []
              : others.filter((d) => d.recommended).slice(0, 4)
          }
          notice={
            changed ? (
              <MotorReviewBand
                items={review}
                outdated={outdated}
                origin={originRecord?.name ?? ""}
                destination={destinationName}
              >
                {reanalyze(true)}
              </MotorReviewBand>
            ) : null
          }
        />
      ) : (
        <MotorQuestion
          headline={header.headline}
          blocks={null}
          courses={[]}
          destinations={[]}
        />
      )}

      {running ? (
        <>
          <MotorFacts header={header} now={now} />
          <div className="flex flex-col divide-y rounded-lg border bg-surface">
            <AnalysisProgressWatcher
              analysisId={analysis.id}
              initialStatus={analysis.status}
            />
            <MotorStepsView />
          </div>
        </>
      ) : null}
      {analysis.status === "failed" ? (
        <>
          <MotorFacts header={header} now={now}>
            {reanalyze(true)}
          </MotorFacts>
          <MotorFailed />
        </>
      ) : null}

      {blocks ? (
        <MotorCommands
          view={blocks}
          destination={destinationName}
          proposalHref={
            header.proposal?.kind === "abrir" ? header.proposal.href : null
          }
        />
      ) : null}

      <MotorProposalChecks
        rules={checks.rules}
        doubts={checks.doubts}
        proposal={blocks ? header.proposal : null}
      />

      {pipeline ? (
        <section
          id="datos"
          aria-labelledby="datos-titulo"
          className="flex scroll-mt-16 flex-col gap-6 border-t pt-[22px]"
        >
          <h2
            id="datos-titulo"
            className="-mb-3 font-display text-[17px] font-bold text-foreground"
          >
            {tm("dataTitle")}
          </h2>
          <MotorFacts header={header} now={now}>
            {blocks && changed ? null : reanalyze(false)}
          </MotorFacts>
          <MotorPipelineView pipeline={pipeline} />
        </section>
      ) : null}

      <HomeNotice />
    </div>
  );
}

/**
 * The other analysed destinations with what they say of the course in view,
 * the ones that recommend something first.
 */
async function otherDestinations({
  explorer,
  currentId,
  courseIds,
}: {
  explorer: ExplorerData | null;
  currentId: string;
  courseIds: readonly string[];
}) {
  if (!explorer) return [];
  const ids = [...explorer.latest.keys()].filter((id) => id !== currentId);
  const names = new Map(
    (await listInstitutionsByIds(ids)).map((i) => [i.id, i.name]),
  );
  return ids
    .flatMap((id) => {
      const name = names.get(id);
      if (!name) return [];
      const cells = courseIds.map((courseId) =>
        explorer.fit.byDestination
          .get(id)
          ?.find((c) => c.courseId === courseId),
      );
      const cell = cells[0];
      return {
        id,
        name,
        // Asks for the same course even when that analysis says nothing of it.
        href:
          cell?.href ??
          `/estudiante/analisis/${explorer.latest.get(id)}${courseIds[0] ? `?bloque=curso-${courseIds[0]}` : ""}`,
        status: weakestStatus(cells.map((c) => c?.status)),
        review: cells.some((c) => c?.needsReview),
        previous: cells.some((c) => c?.previous),
        titles: [...new Set(cells.flatMap((c) => c?.titles ?? []))],
        // Every course of the block, not just the first one.
        recommended:
          cells.length > 0 &&
          cells.every(
            (c) => c?.status === "recomendada" && !c.needsReview && !c.previous,
          ),
      };
    })
    .sort(
      (a, b) =>
        Number(b.recommended) - Number(a.recommended) ||
        a.name.localeCompare(b.name, "es"),
    );
}
