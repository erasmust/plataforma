import type { ProposalState } from "@ea/mobility";
import type { useTranslations } from "next-intl";
import { formatCourseList } from "../../_home/missing-guides";

type StateCopy = ReturnType<typeof useTranslations<"StudentProposalState">>;

/**
 * Its name and one sentence with what is missing. The PDF writes the same
 * words from the core; `coherence.test.ts` holds both together.
 */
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
