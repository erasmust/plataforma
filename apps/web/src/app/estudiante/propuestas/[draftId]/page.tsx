import {
  listCurrentAnalysisEditions,
  listEditionSnapshotsByIds,
} from "@ea/catalog";
import { listDestinationAnalyses } from "@ea/engine";
import {
  getDegreeCentreId,
  listInstitutionsByIds,
  listPublishedRulesForInstitution,
} from "@ea/institutions";
import {
  getProposalDraft,
  getStudentContext,
  listProposalDrafts,
  listProposalVersions,
} from "@ea/mobility";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireAccess } from "../../../../lib/access";
import { madridDate } from "../../_home/build-home";
import { HomeNotice } from "../../_home/home-proposal";
import { getOriginSelection } from "../../_home/origin-selection";
import { latestByDestination } from "../../analisis/_motor/list";
import { draftChecks } from "../_frame/checks";
import { proposalFrame, versionsOfDraft } from "../_frame/frame";
import { ProposalChecks } from "../_frame/proposal-checks";
import { ProposalCommands } from "../_frame/proposal-commands";
import { ProposalHeader, ProposalSummary } from "../_frame/proposal-frame";
import { ProposalSkeleton } from "../_frame/proposal-skeleton";
import { ProposalVersions } from "../_frame/proposal-versions";
import { versionChanges, versionList } from "../_frame/versions";
import { ProposalDraftEditor } from "../proposal-draft-editor";
import { itemFromCurrentEdition } from "../proposal-seed";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentProposals");
  return { title: t("editorMetaTitle") };
}

type DraftPageProps = {
  params: Promise<{ draftId: string }>;
};

export default async function StudentProposalDraftPage({
  params,
}: DraftPageProps) {
  const actor = await requireAccess(
    "student.area.enter",
    "/estudiante/propuestas",
  );
  const { draftId } = await params;

  // Unknown, foreign and malformed ids all answer 404: no existence leak.
  const result = await getProposalDraft(actor, draftId);
  if (!result.ok) {
    notFound();
  }
  // The answer above is settled before anything is streamed.
  return (
    <Suspense fallback={<ProposalSkeleton title={result.draft.title} />}>
      <Proposal actor={actor} draft={result.draft} />
    </Suspense>
  );
}

async function Proposal({
  actor,
  draft,
}: {
  actor: Awaited<ReturnType<typeof requireAccess>>;
  draft: Extract<
    Awaited<ReturnType<typeof getProposalDraft>>,
    { ok: true }
  >["draft"];
}) {
  const [versionsResult, draftsResult, contextResult, analysesResult] =
    await Promise.all([
      listProposalVersions(actor),
      listProposalDrafts(actor),
      getStudentContext(actor),
      listDestinationAnalyses(actor),
    ]);
  // Blocks whose analysis changed since (needs review), and the Motor of
  // this destination to add blocks from it.
  const analyses = analysesResult.ok ? analysesResult.analyses : [];
  const blockAnalysisIds = new Set(
    draft.blocks.flatMap((b) => (b.analysisId ? [b.analysisId] : [])),
  );
  const reviewAnalysisIds = analyses
    .filter((a) => a.status === "needs_review" && blockAnalysisIds.has(a.id))
    .map((a) => a.id);
  const latest = latestByDestination(analyses).get(
    draft.destinationInstitutionId,
  );
  const motorHref = latest
    ? `/estudiante/analisis/${latest.id}`
    : "/estudiante/analisis";
  const drafts = draftsResult.ok ? draftsResult.drafts : [draft];
  const allVersions = versionsResult.ok ? versionsResult.versions : [];
  const institutions = await listInstitutionsByIds([
    draft.originInstitutionId,
    ...new Set(drafts.map((d) => d.destinationInstitutionId)),
  ]);

  const context = contextResult.ok ? contextResult.context : null;
  const sameOrigin =
    context !== null && context.institutionId === draft.originInstitutionId;
  const [selection, destinationEditions] = await Promise.all([
    sameOrigin ? getOriginSelection(context) : null,
    listCurrentAnalysisEditions({
      institutionId: draft.destinationInstitutionId,
    }),
  ]);

  // «Comprobaciones» (block 3): the centre's rules in force evaluated on the
  // saved draft, against today's selection and declared languages.
  const [rules, centreId, destinationSnapshots] = await Promise.all([
    listPublishedRulesForInstitution(draft.originInstitutionId),
    sameOrigin
      ? getDegreeCentreId(draft.originInstitutionId, context.degreeId)
      : Promise.resolve(null),
    listEditionSnapshotsByIds(
      draft.blocks.flatMap((b) =>
        b.destinationItems.flatMap((i) => (i.editionId ? [i.editionId] : [])),
      ),
    ),
  ]);
  const checks = draftChecks({
    blocks: draft.blocks,
    doubts: draft.doubts,
    period: draft.period,
    rules,
    scope: {
      institutionId: draft.originInstitutionId,
      centreId,
      degreeId: sameOrigin ? context.degreeId : null,
      studyPlanId: sameOrigin ? context.studyPlanId : null,
    },
    asOf: madridDate(new Date()),
    declaredLanguages: sameOrigin ? context.languages : [],
    editionLanguages: new Map(
      destinationSnapshots.map((e) => [e.editionId, e.languages]),
    ),
    selection: sameOrigin
      ? context.originCourseIds.map((courseId) => {
          const e = selection?.selected.find((x) => x.courseId === courseId);
          return {
            courseId,
            editionId: e?.editionId ?? null,
            title: e?.title ?? selection?.titles.get(courseId) ?? "",
            credits: e?.creditsValue ?? null,
            system: e?.creditsSystem ?? null,
          };
        })
      : [],
  });

  const versions = versionsOfDraft(draft, allVersions);
  const frame = proposalFrame({
    draft,
    drafts,
    versions: allVersions,
    institutions,
  });

  return (
    <div className="flex flex-col gap-8">
      <ProposalHeader frame={frame} period={draft.period} />

      {/* On phones the credits and the main action come before the blocks. */}
      <div className="grid gap-9 xl:grid-cols-[minmax(0,1fr)_320px] xl:grid-rows-[auto_1fr] xl:gap-x-10">
        <div className="min-w-0 xl:col-start-2">
          <ProposalSummary
            frame={frame}
            checks={checks}
            draftId={draft.id}
            revision={draft.revision}
          />
        </div>
        <div className="min-w-0 xl:col-start-1 xl:row-span-2 xl:row-start-1">
          <ProposalDraftEditor
            key={draft.id}
            draft={{
              id: draft.id,
              title: draft.title,
              academicYear: draft.academicYear,
              period: draft.period,
              revision: draft.revision,
              blocks: draft.blocks,
              doubts: draft.doubts,
            }}
            originOptions={(selection?.editions ?? []).map(
              itemFromCurrentEdition,
            )}
            destinationOptions={destinationEditions.map(itemFromCurrentEdition)}
            reviewAnalysisIds={reviewAnalysisIds}
            motorHref={motorHref}
          />
        </div>
        <aside className="grid min-w-0 content-start gap-9 md:max-xl:grid-cols-2 xl:col-start-2">
          <ProposalChecks checks={checks} />
          <ProposalVersions
            versions={versionList(versions)}
            changes={versionChanges(draft.blocks, versions)}
          />
        </aside>
      </div>

      <ProposalCommands
        frame={frame}
        draftId={draft.id}
        blocks={draft.blocks}
      />

      <HomeNotice />
    </div>
  );
}
