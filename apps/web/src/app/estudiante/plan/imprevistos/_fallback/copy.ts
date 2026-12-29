import type {
  Balance,
  CourseFallback,
  FallbackAlternative,
  MinimumLoad,
} from "@ea/engine";
import { formatCredits } from "../../../_home/hero";

/** What the sentences of «StudentFallback» are given. No sentence is here. */

/**
 * Which one says a minimum load without giving what is not known as met or
 * as missed: a side in another credit system is neither.
 */
export function minimumNote({ minimum, destination, origin }: MinimumLoad) {
  const figure = {
    minimum: minimum ? formatCredits(minimum.amount) : "no",
    system: minimum?.system ?? "",
  };
  const unknown = [destination, origin].filter(
    (s) => s.verdict === "no_se_puede_comprobar",
  ).length;
  if (unknown === 1) {
    const known =
      destination.verdict === "no_se_puede_comprobar" ? origin : destination;
    return {
      key: "minimumHalf" as const,
      values: {
        ...figure,
        side: known === destination ? "destino" : "origen",
        reaches: String(known.verdict === "cumple"),
      },
    };
  }
  if (destination.verdict !== origin.verdict)
    return {
      key: "minimumSplit" as const,
      values: {
        ...figure,
        side: destination.verdict === "cumple" ? "destino" : "origen",
      },
    };
  if (!minimum) return { key: "minimumNoFigure" as const, values: figure };
  const [there, here] = [destination, origin].map((s) =>
    s.missing ? formatCredits(s.missing.amount) : "no",
  );
  return {
    key: "minimumFigure" as const,
    values: {
      ...figure,
      missing: there ?? "no",
      // Said once when both sides lack the same.
      other: here && here !== there ? here : "no",
    },
  };
}

/** `before`: the semester as it is, to tell a drop from a lack it had. */
export const minimumVerdict = (
  load: MinimumLoad,
  before: readonly MinimumLoad[] | undefined,
) => ({
  verdict: load.verdict,
  before: before?.find((b) => b.ruleId === load.ruleId)?.verdict ?? "no",
});

export const balanceValues = (b: Balance) => ({
  state:
    b.destination.amount === "0" && b.origin.amount === "0" ? "nada" : b.state,
  destination: formatCredits(b.destination.amount),
  origin: formatCredits(b.origin.amount),
  difference: formatCredits(b.difference.amount),
  system: b.difference.system,
});

/** Not knowing how to look is not having found none. */
export const noneKey = (unread: CourseFallback["unread"]) =>
  unread === "sin_guias"
    ? "noGuides"
    : unread === "sin_materia"
      ? "notRecognised"
      : "none";

/** What the list says of a course: a reserve with a gap is still a question. */
export const listLevel = ({
  level,
  reserve,
}: {
  level: CourseFallback["level"];
  reserve: Pick<FallbackAlternative, "strength"> | null;
}) =>
  level === "propio" && reserve?.strength !== "completa"
    ? "por_comprobar"
    : level;
