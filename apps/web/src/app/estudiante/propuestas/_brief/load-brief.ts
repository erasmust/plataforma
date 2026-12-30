import {
  listCurrentAnalysisEditions,
  listEditionHistory,
  listEditionSnapshotsByIds,
} from "@ea/catalog";
import {
  listDestinationAnalyses,
  screenDestinationsForStudent,
} from "@ea/engine";
import type { Actor } from "@ea/identity";
import {
  getDegreeCentreId,
  listPublishedRulesForInstitution,
} from "@ea/institutions";
import {
  getProposalDraft,
  getProposalVersion,
  getStudentContext,
  listDestinationInterests,
  listProposalVersions,
  type ProposalSnapshot,
} from "@ea/mobility";
import { listFragmentsForExtractions } from "@ea/sources";
import { madridDate } from "../../_home/build-home";
import {
  editionsInUse,
  getOriginSelection,
} from "../../_home/origin-selection";
import { outdatedBlocks } from "../../plan/_plan/plan";
import { buildAgenda } from "../../plazos/agenda";
import { draftChecks } from "../_frame/checks";
import { versionChanges } from "../_frame/versions";
import { proposalBrief } from "./brief";
import {
  type EditionChange,
  type EditionFacts,
  editionChange,
} from "./edition-change";

/** The cited guides whose course has another published one that differs. */
async function guideChanges(
  snapshot: ProposalSnapshot,
): Promise<Map<string, EditionChange>> {
  const courseIds = [...new Set(snapshot.editions.map((e) => e.courseId))];
  const histories = (
    await Promise.all(
      courseIds.map((courseId) => listEditionHistory({ courseId })),
    )
  ).filter((history) => history.length > 1);
  if (histories.length === 0) return new Map();
  const editions = histories.flat();
  const [sources, fragments] = await Promise.all([
    listEditionSnapshotsByIds(editions.map((e) => e.id)),
    listFragmentsForExtractions(editions.map((e) => e.extractionId)),
  ]);
  const sourceOf = new Map(sources.map((s) => [s.editionId, s]));
  const facts = editions.map((e): EditionFacts & { courseId: string } => {
    const source = sourceOf.get(e.id);
    return {
      editionId: e.id,
      courseId: e.courseId,
      academicYear: e.academicYear,
      publishedAt: e.publishedAt?.toISOString() ?? null,
      creditsValue: e.creditsValue,
      creditsSystem: e.creditsSystem,
      period: e.periodNormalized,
      languages: e.languages,
      sourceUrl: source?.sourceUrl ?? null,
      readOn: source?.capturedAt?.toISOString() ?? null,
      texts: fragments
        .filter((f) => f.extractionId === e.extractionId)
        .map((f) => ({
          field: f.field,
          text: f.text,
          place: { page: f.locator.page, section: f.locator.section },
        })),
    };
  });
  const changes = new Map<string, EditionChange>();
  for (const { editionId } of snapshot.editions) {
    const cited = facts.find((f) => f.editionId === editionId);
    const change = cited
      ? editionChange(
          cited,
          facts.filter((f) => f.courseId === cited.courseId),
          snapshot.academicYear,
        )
      : null;
    if (change) changes.set(editionId, change);
  }
  return changes;
}

export type BriefDeadline = {
  label: string;
  date: string;
  quote: string;
  url: string;
};

/** The next dated step of the call of this destination, only with its source. */
async function nextDeadline(
  actor: Actor,
  snapshot: ProposalSnapshot,
  today: string,
  now: Date,
): Promise<BriefDeadline | null> {
  const id = snapshot.destinationInstitution.id;
  const [interests, screened] = await Promise.all([
    listDestinationInterests(actor),
    screenDestinationsForStudent(actor, { asOf: today }, now, new Set([id])),
  ]);
  if (!screened.ok) return null;
  const offers =
    screened.screening?.destinations
      .find((d) => d.destinationInstitutionId === id)
      ?.offers.filter((o) => o.academicYear === snapshot.academicYear) ?? [];
  const savedId = interests.ok
    ? (interests.interests.find((i) => i.destinationInstitutionId === id)
        ?.offerId ?? null)
    : null;
  const { upcoming } = buildAgenda(
    [{ id, name: snapshot.destinationInstitution.name, savedId, offers }],
    today,
  );
  // With several calls it is not known which one is the student's.
  const event = upcoming.find(
    (e) => e.end !== null && !e.scope.some((s) => s.alternative),
  );
  const source = event?.evidence[0];
  return event?.end && source
    ? {
        label: event.label,
        date: event.end,
        quote: source.sourceQuote,
        url: source.sourceUrl,
      }
    : null;
}

/**
 * The brief of one saved version. Unknown, foreign and malformed ids all give
 * null. The version never changes; its checks and the guides published since
 * are those of today, as in the page of the proposal.
 */
export async function loadBrief(
  actor: Actor,
  versionId: string,
  now = new Date(),
) {
  const found = await getProposalVersion(actor, versionId);
  if (!found.ok) return null;
  const { version } = found;
  const { snapshot } = version;
  const originId = snapshot.originInstitution.id;
  const destinationId = snapshot.destinationInstitution.id;
  const today = madridDate(now);

  const [
    contextResult,
    analysesResult,
    versionsResult,
    draftResult,
    rules,
    destinationEditions,
    changes,
    deadline,
  ] = await Promise.all([
    getStudentContext(actor),
    listDestinationAnalyses(actor),
    listProposalVersions(actor),
    version.draftId ? getProposalDraft(actor, version.draftId) : null,
    listPublishedRulesForInstitution(originId),
    listCurrentAnalysisEditions({ institutionId: destinationId }),
    guideChanges(snapshot),
    nextDeadline(actor, snapshot, today, now),
  ]);
  const context = contextResult.ok ? contextResult.context : null;
  const own = context?.institutionId === originId ? context : null;
  const [selection, centreId] = await Promise.all([
    own ? getOriginSelection(own) : null,
    own ? getDegreeCentreId(originId, own.degreeId) : null,
  ]);

  const checks = draftChecks({
    blocks: snapshot.blocks,
    period: snapshot.period,
    rules,
    scope: {
      institutionId: originId,
      centreId,
      degreeId: own?.degreeId ?? null,
      studyPlanId: own?.studyPlanId ?? null,
    },
    asOf: today,
    declaredLanguages: own?.languages ?? [],
    editionLanguages: new Map(
      snapshot.editions.map((e) => [e.editionId, e.languages]),
    ),
    editionCourses: new Map(
      snapshot.editions.map((e) => [e.editionId, e.courseId]),
    ),
    // What stays out of the proposal is for the student, not for this sheet.
    selection: [],
  });
  const brief = proposalBrief({
    snapshot,
    versionNumber: version.versionNumber,
    checks,
    outdated: outdatedBlocks(snapshot.blocks, {
      analyses: analysesResult.ok ? analysesResult.analyses : [],
      selection: context,
      inUse: context
        ? editionsInUse(context, selection?.selected ?? [], destinationEditions)
        : new Set<string>(),
    }),
    changes,
  });

  const draft = draftResult?.ok ? draftResult.draft : null;
  const newest = (versionsResult.ok ? versionsResult.versions : [])
    .filter((v) => v.draftId !== null && v.draftId === version.draftId)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0];
  const isNewest = !newest || newest.id === version.id;
  const since =
    draft && isNewest ? versionChanges(draft.blocks, [version]) : null;
  return {
    brief,
    deadline,
    today: now.toISOString(),
    draftId: draft?.id ?? null,
    newer: isNewest ? null : { id: newest.id, number: newest.versionNumber },
    changedSince:
      since !== null && since.added.length + since.removed.length > 0,
  };
}
