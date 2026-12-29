import { ExactCreditError, sumExactCredits } from "@ea/engine";
import type { ProposalBlock, ProposalDoubt } from "@ea/mobility";
import type { useTranslations } from "next-intl";
import { formatCourseList } from "../../_home/missing-guides";

/**
 * Where a proposal stands, from what it says and nothing else: the page, the
 * tables of the agreement and the brief use this one, and the PDF says the
 * same with `proposal-pdf-facts.ts`. A match that nobody has evaluated is an
 * open doubt. No state says that the proposal is complete or that it will be
 * accepted: the university decides.
 */

type Block = Pick<ProposalBlock, "status" | "originItems" | "destinationItems">;
type Item = ProposalBlock["originItems"][number];

export type CreditTotal = { value: string; system: string };

/**
 * Each course once: in two matches it is still taken once. Null when its
 * editions differ in credits, because none can be chosen.
 */
export function coursesOnce<
  T extends Pick<
    Item,
    | "courseId"
    | "editionId"
    | "code"
    | "title"
    | "creditsValue"
    | "creditsSystem"
  >,
>(items: readonly T[]): T[] | null {
  const courses = new Map<string, T>();
  for (const item of items) {
    const key = item.courseId ?? item.editionId ?? `${item.code}:${item.title}`;
    const seen = courses.get(key);
    if (
      seen &&
      (seen.creditsSystem !== item.creditsSystem ||
        Number(seen.creditsValue) !== Number(item.creditsValue))
    )
      return null;
    courses.set(key, item);
  }
  return [...courses.values()];
}

/** Each course once; null when the credits of a side cannot be added up. */
export function proposalTotal(items: readonly Item[]): CreditTotal | null {
  const courses = coursesOnce(items);
  const [system, ...others] = new Set(courses?.map((i) => i.creditsSystem));
  if (!courses || !system || others.length > 0) return null;
  if (/^(unknown|mixed)$/i.test(system)) return null;
  try {
    return {
      value: sumExactCredits(courses.map((i) => i.creditsValue)),
      system,
    };
  } catch (error) {
    if (error instanceof ExactCreditError) return null;
    throw error;
  }
}

/** Titles of the home courses that are in more than one match. */
export function repeatedOrigins(
  blocks: readonly Pick<Block, "originItems">[],
): string[] {
  const seen = new Map<string, { title: string; times: number }>();
  for (const i of blocks.flatMap((b) => b.originItems)) {
    const key = i.courseId ?? i.editionId ?? `${i.code}:${i.title}`;
    seen.set(key, { title: i.title, times: (seen.get(key)?.times ?? 0) + 1 });
  }
  return [...seen.values()].flatMap((c) => (c.times > 1 ? [c.title] : []));
}

export type ProposalState = {
  kind: "vacia" | "con_dudas" | "evaluada";
  matches: number;
  unevaluated: number;
  conditional: number;
  /** Open doubts that somebody wrote down. */
  written: number;
  repeated: number;
  /** The credits of a side cannot be added up. */
  unsummed: boolean;
};

/** `blocks` with the status that they can say on the day it is read. */
export function proposalState(input: {
  blocks: readonly Block[];
  doubts: readonly Pick<ProposalDoubt, "resolved">[];
}): ProposalState {
  const { blocks } = input;
  const facts = {
    matches: blocks.length,
    unevaluated: blocks.filter((b) => b.status === "sin_evaluar").length,
    conditional: blocks.filter((b) => b.status === "condicional").length,
    written: input.doubts.filter((d) => !d.resolved).length,
    repeated: repeatedOrigins(blocks).length,
    unsummed:
      blocks.length > 0 &&
      (["originItems", "destinationItems"] as const).some(
        (side) => proposalTotal(blocks.flatMap((b) => b[side])) === null,
      ),
  };
  const open =
    facts.unevaluated + facts.conditional + facts.written + facts.repeated;
  return {
    kind:
      blocks.length === 0
        ? "vacia"
        : open > 0 || facts.unsummed
          ? "con_dudas"
          : "evaluada",
    ...facts,
  };
}

type StateCopy = ReturnType<typeof useTranslations<"StudentProposalState">>;

/** Its name and one sentence with what is missing. */
export function stateText(
  t: StateCopy,
  state: ProposalState,
): { name: string; why: string } {
  const open = [
    ...(["unevaluated", "conditional", "written", "repeated"] as const).flatMap(
      (key) => (state[key] > 0 ? [t(key, { count: state[key] })] : []),
    ),
    ...(state.unsummed ? [t("unsummed")] : []),
  ];
  return {
    name: t("name", { value: state.kind }),
    why:
      open.length > 0
        ? t("open", { items: formatCourseList(open) })
        : state.kind === "vacia"
          ? t("empty")
          : t("evaluated", { count: state.matches }),
  };
}
