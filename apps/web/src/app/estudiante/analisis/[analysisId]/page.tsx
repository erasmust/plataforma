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
import { HomeNotice } from "../../_home/home-proposal";
import { motorBlocks, proposalChecks } from "../_motor/blocks";
import { motorReview } from "../_motor/changes";
import { motorHeader } from "../_motor/header";
import { MotorBlocksView } from "../_motor/motor-blocks";
import { MotorCommands } from "../_motor/motor-commands";
import { MotorHeaderView } from "../_motor/motor-header";
import { MotorPipelineView, MotorStepsView } from "../_motor/motor-pipeline";
import { MotorReviewBand } from "../_motor/motor-review";
import {
  MotorFailed,
  MotorProposalChecks,
  MotorSkeleton,
} from "../_motor/motor-states";
import { verifiedOriginCoverage } from "../_motor/origin-coverage";
import { motorPipeline } from "../_motor/pipeline";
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
  const actor = await requireAccess(
    "student.area.enter",
    "/estudiante/analisis",
  );
  const { analysisId } = await params;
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
        <div role="status">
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

  const [institutions, blockEditions, fragments, contextResult, draftsResult] =
    await Promise.all([
      listInstitutionsByIds([
        analysis.originInstitutionId,
        analysis.destinationInstitutionId,
      ]),
      listEditionSnapshotsByIds([...editionIds]),
      listFragmentsByIds([...fragmentIds]),
      getStudentContext(actor),
      listProposalDrafts(actor),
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
    selected: typeof bloque === "string" ? bloque : null,
  });

  const review = motorReview({ analysis, editions });
  const checks = proposalChecks(analysis);
  const running = analysis.status === "queued" || analysis.status === "running";
  const row = blocks?.rows.find((r) => r.selected);
  const canAdd =
    blocks?.detail?.kind === "bloque" && blocks.detail.add !== null;

  return (
    <div className="flex flex-col gap-8">
      <MotorHeaderView
        header={header}
        courses={row ? (row.kind === "bloque" ? row.origin : [row.course]) : []}
        // One filled button per page: a stale or failed analysis is asked
        // for again, then the block in view is added, then the proposal.
        mainAction={
          analysis.status === "needs_review" || analysis.status === "failed"
            ? "reanalyze"
            : canAdd
              ? null
              : "proposal"
        }
        analysisId={analysis.id}
        now={new Date()}
      />

      {review && review.length > 0 ? (
        <MotorReviewBand
          items={review}
          origin={originRecord?.name ?? ""}
          destination={destinationRecord?.name ?? ""}
        />
      ) : null}

      {running ? (
        <div className="flex flex-col divide-y rounded-lg border bg-surface">
          <AnalysisProgressWatcher
            analysisId={analysis.id}
            initialStatus={analysis.status}
          />
          <MotorStepsView />
        </div>
      ) : null}
      {analysis.status === "failed" ? <MotorFailed /> : null}

      {blocks ? (
        <MotorBlocksView
          view={blocks}
          origin={originRecord?.name ?? ""}
          destination={destinationRecord?.name ?? ""}
        />
      ) : null}

      {blocks ? (
        <MotorCommands
          view={blocks}
          destination={destinationRecord?.name ?? ""}
          proposalHref={
            header.proposal?.kind === "abrir" ? header.proposal.href : null
          }
        />
      ) : null}

      <MotorProposalChecks rules={checks.rules} doubts={checks.doubts} />

      {pipeline ? <MotorPipelineView pipeline={pipeline} /> : null}

      <HomeNotice />
    </div>
  );
}
