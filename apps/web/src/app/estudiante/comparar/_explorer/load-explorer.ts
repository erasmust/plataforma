import { listEditionSnapshotsByIds } from "@ea/catalog";
import {
  getDestinationAnalysis,
  listDestinationAnalyses,
  screenDestinationsForStudent,
} from "@ea/engine";
import type { Actor } from "@ea/identity";
import { getPublicDegree, listInstitutionsByIds } from "@ea/institutions";
import { getStudentContext, listDestinationInterests } from "@ea/mobility";
import { madridDate } from "../../../../lib/madrid-date";
import { getOriginSelection } from "../../_home/origin-selection";
import { type WatchedAnalysis, watchedOf } from "../../_home/watch";
import { verifiedOriginTotal } from "../../analisis/_motor/header";
import { latestByDestination } from "../../analisis/_motor/list";
import { verifiedOriginCoverage } from "../../analisis/_motor/origin-coverage";
import {
  type ExplorerContextSummary,
  type ExplorerInput,
  type ExplorerQuery,
  type ExplorerView,
  explorerContextSummary,
  explorerView,
  forChosenCourses,
} from "./explorer";
import { type CourseFit, courseFit, currentStatus } from "./fit";
import { EXPLORER_PATH } from "./paths";

export type ExplorerData = {
  /** The Explorer for a query, without reading anything again. */
  viewOf: (query: ExplorerQuery) => ExplorerView;
  fit: CourseFit;
  /** The latest analysis of each destination, whatever its state. */
  latest: ReadonlyMap<string, string>;
  /** What is still being analysed, for the page to change when it ends. */
  watched: WatchedAnalysis[];
  summary: ExplorerContextSummary;
  /** Country of the student's university, as stored. */
  originCountry: string | null;
  /** What could not be read: never shown as if there were nothing. */
  unread: { offer: boolean; own: boolean };
};

/**
 * What the pages of Destinos read: the screened offer, the saved destinations
 * and the latest analyses of the student. Null without an academic context.
 */
export async function loadExplorer(actor: Actor): Promise<ExplorerData | null> {
  const now = new Date();
  const [contextResult, screeningResult, interestsResult, analysesResult] =
    await Promise.all([
      getStudentContext(actor, {}, now),
      screenDestinationsForStudent(actor, { asOf: madridDate(now) }, now),
      listDestinationInterests(actor, {}, now),
      listDestinationAnalyses(actor, {}, now),
    ]);
  const context = contextResult.ok ? contextResult.context : null;
  if (!context) return null;

  const screening = screeningResult.ok
    ? (screeningResult.screening?.destinations ?? [])
    : [];
  const interests = interestsResult.ok ? interestsResult.interests : [];
  const analyses = analysesResult.ok ? analysesResult.analyses : [];
  const screened = new Set(screening.map((s) => s.destinationInstitutionId));
  const missing = interests
    .map((i) => i.destinationInstitutionId)
    .filter((id) => !screened.has(id));

  // The list does not say which guides each analysis read; its detail does.
  const latest = Promise.all(
    [...latestByDestination(analyses).values()].map(async (a) => {
      if (a.status !== "completed" && a.status !== "needs_review") return a;
      const detail = await getDestinationAnalysis(actor, a.id, now);
      return detail.ok ? detail.analysis : a;
    }),
  );
  const [
    extraInstitutions,
    degree,
    selection,
    latestAnalyses,
    editions,
    [originInstitution],
  ] = await Promise.all([
    missing.length ? listInstitutionsByIds(missing) : Promise.resolve([]),
    getPublicDegree(context.institutionId, context.degreeId),
    getOriginSelection(context),
    latest,
    latest.then((all) =>
      listEditionSnapshotsByIds(
        all.flatMap((a) => [
          ...a.blocks.flatMap((b) => [
            ...b.originCourseEditionIds,
            ...b.destinationCourseEditionIds,
          ]),
          ...(a.inputEditionIds ?? []),
        ]),
      ),
    ),
    listInstitutionsByIds([context.institutionId]),
  ]);
  const results = latestAnalyses.filter(
    (a) => a.status === "completed" || a.status === "needs_review",
  );
  const proof = { editions, originContext: context };
  const totals = new Map(
    results
      .filter((a) => !a.isPartial)
      .map((a) => [a.id, verifiedOriginTotal({ analysis: a, ...proof })]),
  );
  const summary = explorerContextSummary({
    degree: degree?.name ?? null,
    period: context.period,
    languages: context.languages,
    originCourseIds: context.originCourseIds,
    originEditions: selection.selected,
    outsidePlan: selection.outsidePlan,
    planKnown: selection.planKnown,
  });

  const fit = courseFit({
    context,
    originEditions: selection.selected,
    titles: selection.titles,
    analyses: latestAnalyses,
    editions,
    evidence: new Map(
      results.map((a) => [
        a.id,
        new Set(
          verifiedOriginCoverage({
            analysis: a,
            ...proof,
          })?.uncoveredEditions.map((e) => e.courseId),
        ),
      ]),
    ),
  });

  const names = new Map([
    ...extraInstitutions.map((i) => [i.id, i.name] as const),
    ...screening.map(
      (s) =>
        [s.destinationInstitutionId, s.destinationInstitutionName] as const,
    ),
  ]);
  const chosen = new Map(fit.courses.map((c, i) => [c.courseId, i]));
  const input: Omit<ExplorerInput, "query"> = {
    screening,
    interests: interests.map((i) => ({
      id: i.id,
      destinationInstitutionId: i.destinationInstitutionId,
      offerId: i.offerId,
      priority: i.priority,
      notes: i.notes,
    })),
    extraInstitutions,
    analyses,
    totals,
    fitOf: (destinationId, courseId) => {
      const cell =
        fit.byDestination.get(destinationId)?.[chosen.get(courseId) ?? -1];
      return cell && currentStatus(cell);
    },
    path: EXPLORER_PATH,
  };
  return {
    viewOf: (query) =>
      explorerView({
        ...input,
        query: forChosenCourses(query, (id) => chosen.has(id)),
      }),
    fit,
    latest: new Map(
      latestAnalyses.map((a) => [a.destinationInstitutionId, a.id]),
    ),
    watched: watchedOf(
      latestAnalyses.map((a) => ({
        id: a.id,
        status: a.status,
        destination: names.get(a.destinationInstitutionId),
      })),
    ),
    summary,
    originCountry: originInstitution?.country ?? null,
    unread: {
      offer: !screeningResult.ok,
      own: !interestsResult.ok || !analysesResult.ok,
    },
  };
}
