import type { Actor } from "@ea/identity";
import { listProposalVersions } from "@ea/mobility";
import { madridDate } from "../../../_home/build-home";
import { versionsOfDraft } from "../../../propuestas/_frame/frame";
import { agreementRules } from "../../_plan/agreement";
import { type LoadedPlan, loadPlan } from "../../_plan/load-plan";
import { changeNotes, deadlineOf } from "./change-notes";
import { CHANGE_NOTES } from "./change-notes.data";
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
  const [{ rules, centreId, student, balance }, versions] = await Promise.all([
    agreementRules(context, draft),
    listProposalVersions(actor),
  ]);
  const { academicYear } = student;
  const notes = changeNotes(CHANGE_NOTES, student, today);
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
