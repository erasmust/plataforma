import {
  listEditionSnapshotsByIds,
  listOriginCatalogCoursesForStudyPlans,
} from "@ea/catalog";
import {
  getDestinationAnalysis,
  listDestinationAnalyses,
  screenDestinationsForStudent,
} from "@ea/engine";
import type { Actor } from "@ea/identity";
import { getPublicDegree, listInstitutionsByIds } from "@ea/institutions";
import {
  getHomeVisitSince,
  getStudentContext,
  listDestinationInterests,
  listProposalDrafts,
  listProposalVersions,
} from "@ea/mobility";
import { listFragmentsByIds } from "@ea/sources";
import { verifiedOriginTotal } from "../analisis/_motor/header";
import { latestByDestination } from "../analisis/_motor/list";
import { buildStudentHome, madridDate } from "./build-home";
import { getOriginSelection } from "./origin-selection";
import type { StudentHome } from "./types";
import { destinationsInStudy } from "./work";

type SignedInActor = Extract<Actor, { kind: "user" }>;

export class StudentHomeLoadError extends Error {
  constructor(readonly source: string) {
    super(`Could not load the student home (${source})`);
    this.name = "StudentHomeLoadError";
  }
}

function unwrap<T extends { ok: boolean }>(
  source: string,
  result: T,
): Extract<T, { ok: true }> {
  if (!result.ok) throw new StudentHomeLoadError(source);
  return result as Extract<T, { ok: true }>;
}

/**
 * Reads everything the student home shows (M6-03). Every read goes through
 * the owning module, which authorises the actor itself; nothing here decides
 * permissions. The page must still call `requireAccess` first.
 *
 * `query` comes from the URL (`?destino=&asignatura=`); it only selects among
 * the student's own destinations and courses, never widens what is read.
 */
export async function getStudentHome(
  actor: SignedInActor,
  query: {
    destinationId?: string | null;
    courseId?: string | null;
    /** The one opened last, for when `destinationId` is not one of theirs. */
    remembered?: string | null;
    /** Also what they have done with destinations that are not saved. */
    unsaved?: boolean;
  } = {},
  now: Date = new Date(),
): Promise<StudentHome> {
  const [
    contextResult,
    interestsResult,
    analysesResult,
    draftsResult,
    versionsResult,
    visitResult,
  ] = await Promise.all([
    getStudentContext(actor),
    listDestinationInterests(actor),
    listDestinationAnalyses(actor),
    listProposalDrafts(actor),
    listProposalVersions(actor),
    getHomeVisitSince(actor, now),
  ]);
  const context = unwrap("context", contextResult).context;
  const interests = unwrap("interests", interestsResult).interests;
  const analyses = unwrap("analyses", analysesResult).analyses;
  const drafts = unwrap("drafts", draftsResult).drafts;
  const versions = unwrap("versions", versionsResult).versions;
  const lastVisitSince = unwrap("visit", visitResult).since;

  const study = destinationsInStudy({
    asked: query.destinationId,
    remembered: query.remembered,
    unsaved: query.unsaved ?? false,
    origin: context?.institutionId ?? null,
    interests,
    analyses,
    drafts,
    versions,
  });
  const destinationIds = new Set(
    study.followed.map((i) => i.destinationInstitutionId),
  );
  const latestBlocks = analyses
    .filter((a) => destinationIds.has(a.destinationInstitutionId))
    .flatMap((a) => a.blocks);

  const [
    selection,
    screeningResult,
    institutions,
    editions,
    fragments,
    degree,
  ] = await Promise.all([
    context ? getOriginSelection(context) : null,
    context && destinationIds.size > 0
      ? screenDestinationsForStudent(
          actor,
          { asOf: madridDate(now) },
          now,
          destinationIds,
        )
      : Promise.resolve({ ok: true as const, screening: null }),
    listInstitutionsByIds([...destinationIds, ...study.others]),
    listEditionSnapshotsByIds(
      latestBlocks.flatMap((b) => [
        ...b.originCourseEditionIds,
        ...b.destinationCourseEditionIds,
      ]),
    ),
    listFragmentsByIds(
      latestBlocks.flatMap((b) => b.claims.map((c) => c.fragmentId)),
    ),
    context
      ? getPublicDegree(context.institutionId, context.degreeId)
      : Promise.resolve(null),
  ]);
  const screening = unwrap("screening", screeningResult).screening;

  // Check accredited catalog availability strictly for the student's degree/plan
  // (never by institution alone, M6-13).
  const originCatalogCourses =
    context && context.originCourseIds.length === 0
      ? await listOriginCatalogCoursesForStudyPlans({
          institutionId: context.institutionId,
          studyPlanIds:
            context.studyPlanId !== null
              ? [context.studyPlanId]
              : (degree?.plans.map((p) => p.id) ?? []),
          academicYear: context.academicYear,
        })
      : null;

  // The origin total each latest analysis can prove (Motor rule, M6-09):
  // the home compares an analysis with today's credits only when they match.
  const readable = [...latestByDestination(analyses).values()].filter(
    (a) =>
      destinationIds.has(a.destinationInstitutionId) &&
      (a.status === "completed" || a.status === "needs_review"),
  );
  const details = context
    ? await Promise.all(
        readable.map((a) => getDestinationAnalysis(actor, a.id)),
      )
    : [];
  const proven = details.flatMap((r) => (r.ok ? [r.analysis] : []));
  const provenEditions = await listEditionSnapshotsByIds(
    proven.flatMap((a) => [
      ...a.blocks.flatMap((b) => b.originCourseEditionIds),
      ...(a.inputEditionIds ?? []),
    ]),
  );
  const provenTotals = new Map(
    proven.map((a) => [
      a.id,
      verifiedOriginTotal({
        analysis: a,
        editions: provenEditions,
        originContext: context,
      }),
    ]),
  );

  return buildStudentHome({
    now,
    query,
    context: context
      ? {
          id: context.id,
          updatedAt: context.updatedAt,
          institutionId: context.institutionId,
          institutionName: degree?.institution.name ?? null,
          degreeName: degree?.name ?? null,
          academicYear: context.academicYear,
          period: context.period,
          languages: context.languages,
          originCourseIds: context.originCourseIds,
        }
      : null,
    originEditions: selection?.selected ?? [],
    originCatalogAvailable:
      originCatalogCourses !== null
        ? originCatalogCourses.length > 0
        : undefined,
    courseTitles: selection?.titles,
    outsidePlan: selection?.outsidePlan,
    planKnown: selection?.planKnown,
    interests,
    institutions,
    screening: screening?.destinations ?? [],
    // The list does not say which guides each analysis read; its detail does.
    analyses: analyses.map((a) => proven.find((p) => p.id === a.id) ?? a),
    editions: [...editions, ...provenEditions],
    fragments,
    drafts,
    versions,
    lastVisitSince,
    provenTotals,
  });
}
