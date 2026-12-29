import {
  listCurrentAnalysisEditions,
  listEditionSnapshotsByIds,
} from "@ea/catalog";
import { listDestinationAnalyses } from "@ea/engine";
import {
  getDegreeCentreId,
  getPublicDegree,
  listInstitutionsByIds,
  listPublishedRulesForInstitution,
} from "@ea/institutions";
import {
  getProposalDraft,
  getStudentContext,
  listDestinationInterests,
  listProposalDrafts,
  listProposalVersions,
  PROPOSAL_RECOMMENDATION_NOTICE,
} from "@ea/mobility";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireAccess } from "../../../../lib/access";
import { madridDate } from "../../_home/build-home";
import { Icon } from "../../_home/icons";
import {
  editionsInUse,
  getOriginSelection,
} from "../../_home/origin-selection";
import { latestByDestination } from "../../analisis/_motor/list";
import { loadPlan, planHref } from "../../plan/_plan/load-plan";
import { outdatedBlocks } from "../../plan/_plan/plan";
import { RememberDestination } from "../../shell/remember-destination";
import { BriefEntry } from "../_brief/brief-entry";
import { AgreementTables } from "../_frame/agreement-tables";
import { draftChecks } from "../_frame/checks";
import { EditDisclosure } from "../_frame/edit-disclosure";
import { proposalFrame, versionsOfDraft } from "../_frame/frame";
import { proposalPaper } from "../_frame/paper";
import { ProposalChecks } from "../_frame/proposal-checks";
import { ProposalCommands } from "../_frame/proposal-commands";
import { ProposalSummary, ProposalTabs } from "../_frame/proposal-frame";
import { ProposalOutside } from "../_frame/proposal-outside";
import { ProposalPaper } from "../_frame/proposal-paper";
import { ProposalSkeleton } from "../_frame/proposal-skeleton";
import { ProposalVersions } from "../_frame/proposal-versions";
import { versionChanges, versionList } from "../_frame/versions";
import { attributedBlocks, blocksToday } from "../honest-status";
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
  const { draftId } = await params;
  const actor = await requireAccess(
    "student.area.enter",
    `/estudiante/propuestas/${draftId}`,
  );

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
  const [
    versionsResult,
    draftsResult,
    contextResult,
    analysesResult,
    plan,
    interests,
  ] = await Promise.all([
    listProposalVersions(actor),
    listProposalDrafts(actor),
    getStudentContext(actor),
    listDestinationAnalyses(actor),
    loadPlan(actor, {
      destination: draft.destinationInstitutionId,
      course: null,
    }),
    listDestinationInterests(actor),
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
  const [rules, centreId, snapshots, degree] = await Promise.all([
    listPublishedRulesForInstitution(draft.originInstitutionId),
    sameOrigin
      ? getDegreeCentreId(draft.originInstitutionId, context.degreeId)
      : Promise.resolve(null),
    listEditionSnapshotsByIds(
      draft.blocks.flatMap((b) =>
        [...b.originItems, ...b.destinationItems].flatMap((i) =>
          i.editionId ? [i.editionId] : [],
        ),
      ),
    ),
    sameOrigin
      ? getPublicDegree(draft.originInstitutionId, context.degreeId)
      : null,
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
    editionLanguages: new Map(snapshots.map((e) => [e.editionId, e.languages])),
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

  const t = await getTranslations("StudentProposalPaper");
  const versions = versionsOfDraft(draft, allVersions);
  const origin = institutions.find((i) => i.id === draft.originInstitutionId);
  const destination = institutions.find(
    (i) => i.id === draft.destinationInstitutionId,
  );
  const now = {
    analyses,
    selection: context,
    inUse: context
      ? editionsInUse(context, selection?.selected ?? [], destinationEditions)
      : new Set<string>(),
  };
  const outdated = outdatedBlocks(draft.blocks, now);
  const frame = proposalFrame({
    draft,
    // Only their statuses count here, not what they cite.
    today: blocksToday(
      attributedBlocks(
        draft.blocks,
        new Map(analyses.map((a) => [a.id, a])),
        new Map(),
        draft,
        draft.blocks,
      ),
      now,
    ),
    drafts,
    versions: allVersions,
    institutions,
  });
  const paper = proposalPaper({
    blocks: draft.blocks,
    academicYear: draft.academicYear,
    editions: snapshots,
    outdated,
  });

  return (
    <div className="@container/page">
      <div className="min-h-[calc(100dvh-52px)] @min-[980px]/page:grid @min-[980px]/page:grid-cols-[minmax(0,1fr)_348px] lg:min-h-dvh">
        <div className="min-w-0 px-4 pt-5 pb-8 sm:px-7 lg:px-9 lg:pt-7 lg:pb-12">
          <div className="mx-auto flex max-w-[760px] flex-col gap-5">
            <ProposalTabs frame={frame} />
            {draft.blocks.length > 0 ? (
              // On a phone what is left to check comes after the document.
              <a
                href="#comprobaciones"
                className="flex min-h-14 items-center justify-between gap-3 rounded-lg border bg-surface px-4 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring @min-[980px]/page:hidden"
              >
                <span className="flex flex-col">
                  <span className="font-semibold">{t("before")}</span>
                  <span className="text-sm text-pretty text-muted-foreground">
                    {t("beforeNote", {
                      count: checks.filter((c) => c.verdict === "no_cumple")
                        .length,
                    })}
                  </span>
                </span>
                <Icon
                  name="chevron"
                  size={18}
                  className="shrink-0 text-muted-foreground"
                />
              </a>
            ) : null}
            <ProposalPaper
              frame={frame}
              paper={paper}
              period={draft.period}
              origin={origin?.name ?? ""}
              destination={destination?.name ?? ""}
              degree={degree?.name ?? null}
              erasmusCode={destination?.erasmusCode ?? null}
              doubts={draft.doubts.filter((d) => !d.resolved)}
              planHref={planHref(draft.destinationInstitutionId)}
            />
            <AgreementTables
              paper={paper}
              academicYear={draft.academicYear}
              origin={origin?.name ?? ""}
              destination={destination?.name ?? ""}
            />
            {draft.blocks.length > 0 ? (
              <BriefEntry last={frame.lastVersion} />
            ) : null}
            <EditDisclosure
              key={draft.id}
              label={t("edit")}
              note={t("editNote")}
              initiallyOpen={draft.blocks.length === 0}
            >
              <ProposalDraftEditor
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
                destinationOptions={destinationEditions.map(
                  itemFromCurrentEdition,
                )}
                reviewAnalysisIds={reviewAnalysisIds}
                outdatedBlockIds={outdated}
                motorHref={motorHref}
              />
            </EditDisclosure>
          </div>
        </div>
        <aside
          aria-label={t("aside")}
          className="flex min-w-0 flex-col gap-8 border-t bg-surface px-4 pt-7 pb-28 sm:px-7 @min-[980px]/page:border-t-0 @min-[980px]/page:border-l @min-[980px]/page:px-[26px] @min-[980px]/page:pb-24"
        >
          <ProposalChecks checks={checks} empty={draft.blocks.length === 0} />
          <ProposalSummary
            frame={frame}
            draftId={draft.id}
            revision={draft.revision}
            openDoubts={draft.doubts.filter((d) => !d.resolved).length}
          />
          {plan.kind === "plan" && plan.draft?.id === draft.id ? (
            <ProposalOutside
              courses={plan.view.origins.filter(
                (o) => !o.outside && o.blockId === null,
              )}
            />
          ) : null}
          <ProposalVersions
            versions={versionList(versions)}
            changes={versionChanges(draft.blocks, versions)}
            draftId={draft.id}
            revision={draft.revision}
            unsaved={
              frame.state.kind === "sin_guardar" && !frame.state.onlyStatuses
            }
          />
          <p className="text-xs text-pretty text-muted-foreground">
            {t("notOfficialProcess")}
          </p>
          <div role="note" className="-mt-6 text-xs text-muted-foreground">
            <p>{PROPOSAL_RECOMMENDATION_NOTICE}</p>
          </div>
        </aside>
      </div>

      {/* Also without courses, when there is no semester to draw. */}
      {interests.ok &&
      interests.interests.some(
        (i) => i.destinationInstitutionId === draft.destinationInstitutionId,
      ) ? (
        <RememberDestination
          accountId={actor.userId}
          destinationId={draft.destinationInstitutionId}
        />
      ) : null}
      <ProposalCommands
        frame={frame}
        draftId={draft.id}
        blocks={draft.blocks}
      />
    </div>
  );
}
