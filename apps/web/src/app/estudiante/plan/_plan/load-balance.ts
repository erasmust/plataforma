import { listCurrentAnalysisEditions } from "@ea/catalog";
import {
  type BalanceProposal,
  type BlockSplit,
  balanceProposals,
  readSubjects,
  selectOneCurrentEditionPerCourse,
  semesterTotals,
  splitBlock,
  subjectReader,
} from "@ea/engine";
import { listCurrentStudyPlanIdsForDegree } from "@ea/institutions";
import type { ProposalBlock, ProposalBlockItem } from "@ea/mobility";
import { isOpenQuestion, madridDate } from "../../_home/build-home";
import { editionsInUse } from "../../_home/origin-selection";
import { sharesLanguage } from "../../languages";
import { itemFromCurrentEdition } from "../../propuestas/proposal-seed";
import { safeSourceHref } from "../../propuestas/proposal-ui";
import { evaluatedToday, toCourse } from "../imprevistos/_fallback/fallback";
import { agreementRules } from "./agreement";
import type { BlockChange } from "./join";
import type { LoadedPlan } from "./load-plan";

const byCourse = <E extends { courseId: string }>(editions: readonly E[]) =>
  new Map(editions.map((e) => [e.courseId, e]));

/**
 * «Que los créditos cuadren» (M6-36): the totals of the draft and what the
 * student's centre asks of them, at once; the combinations and the smaller
 * matches, which read every guide, as promises of their own. It writes
 * nothing.
 */
export async function loadBalance(plan: LoadedPlan, now = new Date()) {
  const { context, view } = plan;
  // A draft of another university has other rules and other courses.
  const own =
    plan.draft === null ||
    plan.draft.originInstitutionId === context.institutionId;
  const { rules, centreId, balance } = await agreementRules(
    context,
    plan.draft,
  );
  const note = own ? balance : null;
  const blocks = (plan.draft?.blocks ?? []).map((b) => ({
    id: b.id,
    origin: b.originItems.map(toCourse),
    destination: b.destinationItems.map(toCourse),
    evaluated: b.status !== "sin_evaluar" && !view.outdated.includes(b.id),
  }));
  const semester = semesterTotals(blocks, note);

  /** Every guide of the plan: a missing course may be one not chosen. */
  const originEditions = once(async () => {
    const studyPlanIds = context.studyPlanId
      ? [context.studyPlanId]
      : await listCurrentStudyPlanIdsForDegree(
          context.institutionId,
          context.degreeId,
        );
    const all = selectOneCurrentEditionPerCourse(
      await listCurrentAnalysisEditions({
        institutionId: context.institutionId,
        studyPlanIds,
      }),
      context.academicYear,
    );
    return [
      ...new Map([...byCourse(all), ...byCourse(plan.originEditions)]).values(),
    ];
  });
  const reader = once(async () => {
    const reads = await readSubjects([
      ...(await originEditions()),
      ...plan.destinationEditions,
    ]);
    return subjectReader(plan.destinationEditions, reads);
  });

  async function proposals(): Promise<{
    list: (BalanceProposal & { stored: BlockChange[] })[];
    /** Courses the proposals bring, as the draft stores them. */
    items: Record<"origin" | "destination", ProposalBlockItem[]>;
    /** Others are not shown because they take out a chosen course. */
    kept: boolean;
  }> {
    const none = {
      list: [],
      items: { origin: [], destination: [] },
      kept: false,
    };
    if (!note || !semester.balance || semester.balance.state === "igual")
      return none;
    const [origin, read] = [await originEditions(), await reader()];
    const editions = [...origin, ...plan.destinationEditions];
    const academicYear = plan.draft?.academicYear ?? context.academicYear;
    const { list: found, kept } = balanceProposals(
      {
        blocks,
        balance: note,
        chosen: new Set(context.originCourseIds),
        originEditions: origin,
        destinationEditions: plan.destinationEditions,
        evaluated:
          plan.analysis?.status === "completed" && !plan.analysis.isPartial
            ? evaluatedToday(
                plan.analysis,
                context,
                editions,
                editionsInUse(context, origin, plan.destinationEditions),
              )
            : [],
        rules,
        asOf: madridDate(now),
        scope: {
          institutionId: context.institutionId,
          centreId,
          degreeId: context.degreeId,
          studyPlanId: context.studyPlanId,
        },
        mobilityPeriod: plan.draft?.period ?? context.period,
        academicYear,
        studentLanguages: context.languages,
        speaks: (languages) => sharesLanguage(languages, context.languages),
      },
      read,
    );
    const items = (side: "origin" | "destination") => {
      const from = byCourse(
        side === "origin" ? origin : plan.destinationEditions,
      );
      const keys = new Set(
        found.flatMap((p) =>
          p.changes.flatMap((c) => c.in[side].map((x) => x.key)),
        ),
      );
      return [...keys].flatMap((key) => {
        const edition = from.get(key);
        return edition ? [itemFromCurrentEdition(edition)] : [];
      });
    };
    return {
      list: found.map((p) => ({
        ...p,
        stored: p.changes.map(({ blockId, after, evaluated }) => ({
          blockId,
          into: [
            {
              origin: after.origin.map((c) => c.key),
              destination: after.destination.map((c) => c.key),
            },
          ].filter((b) => b.origin.length > 0),
          evaluated: evaluated && analysisBlock(evaluated.blockId),
        })),
      })),
      items: { origin: items("origin"), destination: items("destination") },
      kept,
    };
  }

  /** As accepting it from the analysis would store it. */
  function analysisBlock(blockId: string): BlockChange["evaluated"] {
    if (!plan.analysis) return null;
    const block = plan.analysis.blocks.find((b) => b.id === blockId);
    return {
      analysisId: plan.analysis.id,
      blockId,
      doubts: (block?.doubts ?? []).filter(isOpenQuestion).map((d) => ({
        id: d.id,
        text: d.message,
        resolved: false,
        blockId,
        sourceUrl: safeSourceHref(d.sourceUrl),
      })),
    };
  }

  async function split(block: ProposalBlock): Promise<BlockSplit> {
    const [origin, destination] = [
      block.originItems.map(toCourse),
      block.destinationItems.map(toCourse),
    ];
    if (origin.length < 2 || destination.length < 2) return { kind: "minima" };
    return splitBlock(
      { origin, destination },
      {
        originEditions: await originEditions(),
        destinationEditions: plan.destinationEditions,
      },
      await reader(),
    );
  }

  return {
    note,
    semester,
    proposals,
    split,
  };
}

export type LoadedBalance = Awaited<ReturnType<typeof loadBalance>>;

function once<T>(load: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined;
  return () => {
    value ??= load();
    return value;
  };
}
