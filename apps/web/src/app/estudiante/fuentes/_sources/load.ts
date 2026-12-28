import { listEditionSnapshotsByIds } from "@ea/catalog";
import { listDestinationAnalyses } from "@ea/engine";
import type { Actor } from "@ea/identity";
import {
  getDegreeCentreId,
  listInstitutionsByIds,
  listPublishedRulesForInstitution,
} from "@ea/institutions";
import {
  getStudentContext,
  listDestinationInterests,
  listProposalDrafts,
} from "@ea/mobility";
import { listFragmentsByIds } from "@ea/sources";
import { madridDate } from "../../../../lib/madrid-date";
import { getOriginSelection } from "../../_home/origin-selection";
import { latestByDestination } from "../../analisis/_motor/list";
import { guidesView } from "./guides";
import { rulesView } from "./rules";

/** The student's profile and the analyses made for it that have a result. */
async function results(actor: Actor) {
  const [contextResult, analysesResult, interestsResult] = await Promise.all([
    getStudentContext(actor),
    listDestinationAnalyses(actor),
    listDestinationInterests(actor),
  ]);
  const context = contextResult.ok ? contextResult.context : null;
  if (!context) return null;
  const latest = latestByDestination(
    analysesResult.ok ? analysesResult.analyses : [],
  );
  const order = (interestsResult.ok ? interestsResult.interests : []).map(
    (i) => i.destinationInstitutionId,
  );
  const analyses = [...latest.values()]
    .filter(
      (a) =>
        a.originInstitutionId === context.institutionId &&
        (a.status === "completed" || a.status === "needs_review"),
    )
    .sort((a, b) => {
      const at = (id: string) =>
        order.includes(id) ? order.indexOf(id) : order.length;
      return at(a.destinationInstitutionId) - at(b.destinationInstitutionId);
    });
  const [institutions, editions] = await Promise.all([
    listInstitutionsByIds([
      context.institutionId,
      ...analyses.map((a) => a.destinationInstitutionId),
    ]),
    listEditionSnapshotsByIds([
      ...new Set(
        analyses.flatMap((a) =>
          a.blocks.flatMap((b) => [
            ...b.originCourseEditionIds,
            ...b.destinationCourseEditionIds,
          ]),
        ),
      ),
    ]),
  ]);
  return {
    context,
    analyses,
    editions,
    names: new Map(institutions.map((i) => [i.id, i.name])),
  };
}

export async function loadGuides(actor: Actor, selected: string | null) {
  const [found, draftsResult] = await Promise.all([
    results(actor),
    listProposalDrafts(actor),
  ]);
  if (!found) return null;
  const fragments = await listFragmentsByIds([
    ...new Set(
      found.analyses.flatMap((a) =>
        a.blocks.flatMap((b) => b.claims.map((c) => c.fragmentId)),
      ),
    ),
  ]);
  return guidesView({
    ...found,
    fragments,
    drafts: draftsResult.ok ? draftsResult.drafts : [],
    selected,
  });
}

export async function loadRules(actor: Actor, selected: string | null) {
  const found = await results(actor);
  if (!found) return null;
  const { context } = found;
  const [rules, centreId] = await Promise.all([
    listPublishedRulesForInstitution(context.institutionId),
    getDegreeCentreId(context.institutionId, context.degreeId),
  ]);
  return {
    university: found.names.get(context.institutionId) ?? "",
    view: rulesView({
      rules,
      scope: {
        centreId,
        degreeId: context.degreeId,
        studyPlanId: context.studyPlanId,
      },
      today: madridDate(new Date()),
      analyses: found.analyses,
      names: found.names,
      titles: new Map(found.editions.map((e) => [e.editionId, e.title])),
      selected,
    }),
  };
}

export async function loadOwnGuides(actor: Actor) {
  const result = await getStudentContext(actor);
  const context = result.ok ? result.context : null;
  if (!context) return null;
  const selection = await getOriginSelection(context);
  const snapshots = new Map(
    (
      await listEditionSnapshotsByIds(
        selection.selected.map((e) => e.editionId),
      )
    ).map((e) => [e.editionId, e]),
  );
  return {
    context,
    courses: context.originCourseIds.map((courseId) => {
      const edition = selection.selected.find((e) => e.courseId === courseId);
      const snapshot = edition ? snapshots.get(edition.editionId) : undefined;
      return {
        courseId,
        title: edition?.title ?? selection.titles.get(courseId) ?? "",
        credits: edition
          ? { value: edition.creditsValue, system: edition.creditsSystem }
          : null,
        year: edition?.academicYear ?? null,
        sourceUrl: snapshot?.sourceUrl ?? null,
        capturedAt: snapshot?.capturedAt ?? null,
        // Without a known plan nothing can be said to be outside it.
        outsidePlan: selection.planKnown && selection.outsidePlan.has(courseId),
      };
    }),
  };
}
