import {
  type AnalysisCourseEdition,
  listCurrentAnalysisEditions,
  listEditionSnapshotsByIds,
} from "@ea/catalog";
import {
  getDestinationAnalysis,
  listDestinationAnalyses,
  selectOneCurrentEditionPerCourse,
} from "@ea/engine";
import type { Actor } from "@ea/identity";
import { listInstitutionsByIds } from "@ea/institutions";
import {
  getStudentContext,
  listDestinationInterests,
  listProposalDrafts,
} from "@ea/mobility";
import {
  editionsInUse,
  getOriginSelection,
  noGuideReason,
} from "../../_home/origin-selection";
import { watchedOf } from "../../_home/watch";
import { latestByDestination } from "../../analisis/_motor/list";
import {
  currentDestination,
  inSavedOrder,
} from "../../shell/current-destination";
import { rememberedDestination } from "../../shell/remembered-destination";
import { PLAN_PATH, planHref, withCourseIds } from "./join";
import { type PlanInput, planView } from "./plan";

export { PLAN_PATH, planHref };

/**
 * What «Tu semestre en …» reads: the draft of one destination, its latest
 * analysis and today's guides of both universities. Everything is the
 * student's own; each read is authorised by its module.
 */
export async function loadPlan(
  actor: Actor,
  asked: { destination: string | null; course: string | null },
) {
  const [contextResult, draftsResult, analysesResult, interestsResult] =
    await Promise.all([
      getStudentContext(actor),
      listProposalDrafts(actor),
      listDestinationAnalyses(actor),
      listDestinationInterests(actor),
    ]);
  const context = contextResult.ok ? contextResult.context : null;
  if (!context) return { kind: "sin_contexto" as const };
  const drafts = [...(draftsResult.ok ? draftsResult.drafts : [])].sort(
    (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
  );
  const analyses = analysesResult.ok ? analysesResult.analyses : [];
  const latest = latestByDestination(analyses);
  const interests = [...(interestsResult.ok ? interestsResult.interests : [])];
  // To choose from: the proposal edited last, then what was analysed, then what was saved.
  const ids = [
    ...new Set([
      ...drafts.map((d) => d.destinationInstitutionId),
      ...latest.keys(),
      ...interests.map((i) => i.destinationInstitutionId),
    ]),
  ].filter((id) => id !== context.institutionId);
  const saved = inSavedOrder(interests)
    .map((i) => i.destinationInstitutionId)
    .filter((id) => ids.includes(id));
  const destinationId =
    ids.find((id) => id === asked.destination) ??
    currentDestination({
      remembered:
        actor.kind === "user"
          ? await rememberedDestination(actor.userId)
          : null,
      saved,
      // One that failed counts too, unlike in the home, which shows results: the
      // page can be drawn again before the browser remembers the destination.
      analysedAt: (id) => latest.get(id)?.completedAt?.getTime() ?? null,
    }) ??
    ids[0] ??
    null;
  if (!destinationId) return { kind: "sin_destino" as const };
  if (context.originCourseIds.length === 0)
    return { kind: "sin_asignaturas" as const };

  const stored =
    drafts.find((d) => d.destinationInstitutionId === destinationId) ?? null;
  const summary = latest.get(destinationId) ?? null;
  const [institutions, selection, destinationEditions, detail] =
    await Promise.all([
      listInstitutionsByIds([context.institutionId, ...ids]),
      getOriginSelection(context),
      listCurrentAnalysisEditions({ institutionId: destinationId }),
      summary ? getDestinationAnalysis(actor, summary.id) : null,
    ]);
  const analysis =
    detail?.ok && detail.analysis.originInstitutionId === context.institutionId
      ? detail.analysis
      : null;
  const editions = await listEditionSnapshotsByIds([
    ...new Set([
      ...(analysis?.blocks ?? []).flatMap((b) => [
        ...b.originCourseEditionIds,
        ...b.destinationCourseEditionIds,
      ]),
      // What it read also proves which courses it did not cover.
      ...(analysis?.inputEditionIds ?? []),
      ...(stored?.blocks ?? []).flatMap((b) =>
        [...b.originItems, ...b.destinationItems].flatMap((i) =>
          i.editionId ? [i.editionId] : [],
        ),
      ),
    ]),
  ]);
  const draft = stored && {
    ...stored,
    blocks: withCourseIds(stored.blocks, {
      editions,
      // Codes are only comparable within the same university.
      origin:
        stored.originInstitutionId === context.institutionId
          ? selection.selected
          : [],
      destination: destinationEditions,
    }),
  };
  const input: PlanInput = {
    courses: context.originCourseIds.map((courseId) => {
      const e = selection.selected.find((x) => x.courseId === courseId);
      return {
        courseId,
        title: e?.title ?? selection.titles.get(courseId) ?? "",
        credits: e?.creditsValue ?? null,
        system: e?.creditsSystem ?? null,
        noGuide: e ? null : noGuideReason(selection, courseId),
      };
    }),
    blocks: draft?.blocks ?? [],
    analysis,
    analyses,
    selection: context,
    inUse: editionsInUse(context, selection.selected, destinationEditions),
    editions,
    selected: asked.course,
    hrefOf: (key) => planHref(destinationId, key),
  };
  const byId = new Map(institutions.map((i) => [i.id, i]));
  const destinationCourses: AnalysisCourseEdition[] =
    selectOneCurrentEditionPerCourse(
      destinationEditions,
      draft?.academicYear ?? context.academicYear,
    );
  return {
    kind: "plan" as const,
    context,
    draft,
    analysis,
    watched: watchedOf(
      summary
        ? [{ ...summary, destination: byId.get(destinationId)?.name }]
        : [],
    ),
    view: planView(input),
    originName: byId.get(context.institutionId)?.name ?? "",
    destination: {
      id: destinationId,
      name: byId.get(destinationId)?.name ?? "",
      saved: saved.includes(destinationId),
    },
    destinations: ids.flatMap((id) => {
      const name = byId.get(id)?.name;
      return name
        ? [
            {
              id,
              name,
              href: planHref(id),
              current: id === destinationId,
              blocks:
                drafts.find((d) => d.destinationInstitutionId === id)?.blocks
                  .length ?? 0,
            },
          ]
        : [];
    }),
    originEditions: selection.selected,
    destinationEditions: destinationCourses.sort((a, b) =>
      a.title.localeCompare(b.title, "es"),
    ),
  };
}

export type LoadedPlan = Extract<
  Awaited<ReturnType<typeof loadPlan>>,
  { kind: "plan" }
>;
