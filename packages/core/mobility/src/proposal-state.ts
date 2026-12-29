import type {
  ProposalBlock,
  ProposalBlockItem,
  ProposalDoubt,
} from "./proposal-types.ts";

/**
 * Where a proposal stands, from what it says and nothing else: the page, the
 * brief, the tables of the agreement and the PDF count with this. A match that
 * nobody has evaluated is an open doubt. No state says that the proposal is
 * complete or that it will be accepted: the university decides.
 */

type Block = Pick<ProposalBlock, "status" | "originItems" | "destinationItems">;
type CourseItem = Pick<
  ProposalBlockItem,
  "courseId" | "editionId" | "code" | "title" | "creditsValue" | "creditsSystem"
>;

export type CreditTotal = { value: string; system: string };

const SCALE = 18;
const EXACT = /^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/;

const keyOf = (item: CourseItem) =>
  item.courseId ?? item.editionId ?? `${item.code}:${item.title}`;

/**
 * Each course once: in two matches it is still taken once. Null when its
 * editions differ in credits, because none can be chosen.
 */
export function coursesOnce<T extends CourseItem>(
  items: readonly T[],
): T[] | null {
  const courses = new Map<string, T>();
  for (const item of items) {
    const seen = courses.get(keyOf(item));
    if (
      seen &&
      (seen.creditsSystem !== item.creditsSystem ||
        Number(seen.creditsValue) !== Number(item.creditsValue))
    )
      return null;
    courses.set(keyOf(item), item);
  }
  return [...courses.values()];
}

/** Each course once, exact; null when the credits cannot be added up. */
export function proposalTotal(
  items: readonly CourseItem[],
): CreditTotal | null {
  const courses = coursesOnce(items);
  const [system, ...others] = new Set(courses?.map((c) => c.creditsSystem));
  if (!courses || !system || others.length > 0) return null;
  if (/^(unknown|mixed)$/i.test(system)) return null;
  if (!courses.every((c) => EXACT.test(c.creditsValue))) return null;
  const units = courses.reduce((sum, { creditsValue }) => {
    const [whole = "", part = ""] = creditsValue.split(".");
    return sum + BigInt(whole + part.padEnd(SCALE, "0"));
  }, 0n);
  const digits = String(units).padStart(SCALE + 1, "0");
  const value = `${digits.slice(0, -SCALE)}.${digits.slice(-SCALE)}`;
  return { value: value.replace(/\.?0+$/, ""), system };
}

/** Titles of the home courses that are in more than one match. */
export function repeatedOrigins(
  blocks: readonly Pick<Block, "originItems">[],
): string[] {
  const seen = new Map<string, { title: string; times: number }>();
  for (const i of blocks.flatMap((b) => b.originItems))
    seen.set(keyOf(i), {
      title: i.title,
      times: (seen.get(keyOf(i))?.times ?? 0) + 1,
    });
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
