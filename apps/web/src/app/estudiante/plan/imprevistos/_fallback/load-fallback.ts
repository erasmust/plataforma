import type { Actor } from "@ea/identity";
import {
  getDegreeCentreId,
  listCentresByIds,
  listInstitutionsByIds,
  listPublishedRulesForInstitution,
} from "@ea/institutions";
import { listProposalVersions } from "@ea/mobility";
import { madridDate } from "../../../_home/build-home";
import { versionsOfDraft } from "../../../propuestas/_frame/frame";
import { type LoadedPlan, loadPlan } from "../../_plan/load-plan";
import {
  balanceNote,
  type ChangeStudent,
  changeNotes,
  deadlineOf,
} from "./change-notes";
import { BALANCE_NOTES, CHANGE_NOTES } from "./change-notes.data";
import { fallbackInput, fallbackView } from "./fallback";

type Draft = NonNullable<LoadedPlan["draft"]>;

/**
 * Read only: the same draft, analysis and guides as «Tu semestre», with the
 * rules in force of the student's centre. It writes nothing and asks no AI.
 */
export async function loadFallback(
  actor: Actor,
  asked: {
    destination: string | null;
    course: string | null;
    alternative: string | null;
  },
  now = new Date(),
) {
  const plan = await loadPlan(actor, {
    destination: asked.destination,
    course: null,
  });
  if (plan.kind !== "plan") return plan;
  const { context } = plan;
  // A draft of another university has other rules and other courses.
  const draft: Draft | null =
    plan.draft?.originInstitutionId === context.institutionId
      ? plan.draft
      : null;
  if (!draft?.blocks.some((b) => b.destinationItems.length > 0))
    return { kind: "sin_uniones" as const, destination: plan.destination };
  const today = madridDate(now);
  const [rules, centreId, institutions, versions] = await Promise.all([
    listPublishedRulesForInstitution(context.institutionId),
    getDegreeCentreId(context.institutionId, context.degreeId),
    listInstitutionsByIds([context.institutionId]),
    listProposalVersions(actor),
  ]);
  const centres = centreId ? await listCentresByIds([centreId]) : [];
  const academicYear = draft.academicYear ?? context.academicYear;
  const student: ChangeStudent = {
    erasmusCode: institutions[0]?.erasmusCode ?? null,
    centre: centres[0]?.name ?? null,
    academicYear,
    period: draft.period,
  };
  const notes = changeNotes(CHANGE_NOTES, student, today);
  const balance = balanceNote(BALANCE_NOTES, student);
  return {
    kind: "imprevistos" as const,
    destination: plan.destination,
    originName: plan.originName,
    draft: { id: draft.id, period: draft.period, academicYear },
    versions: versions.ok
      ? versionsOfDraft(draft, versions.versions).length
      : 0,
    view: fallbackView(
      fallbackInput({
        draft,
        context,
        analysis: plan.analysis,
        originEditions: plan.originEditions,
        destinationEditions: plan.destinationEditions,
        rules,
        centreId,
        asOf: today,
        balance,
      }),
      asked,
    ),
    notes,
    deadline: deadlineOf(notes),
    balance,
  };
}

export type LoadedFallback = Extract<
  Awaited<ReturnType<typeof loadFallback>>,
  { kind: "imprevistos" }
>;
