import type { BalanceChange, BalanceProposal, SharedWord } from "@ea/engine";

/** What the sentences of «StudentBalance» are given. No sentence is here. */

const courseList = new Intl.ListFormat("es", { type: "conjunction" });
export const titles = (items: readonly { title: string }[]) =>
  courseList.format(items.map((c) => c.title));

export const wordText = ({ word, other }: SharedWord) =>
  word.toLowerCase() === other.toLowerCase()
    ? `«${word}»`
    : `«${word}» («${other}»)`;

/** Whether the proposals make both sides equal: only that is matching them. */
export const fitsOf = (list: readonly Pick<BalanceProposal, "balance">[]) => {
  const equal = list.filter((p) => p.balance.state === "igual").length;
  return equal === 0 ? "ninguna" : equal === list.length ? "todas" : "algunas";
};

type Sentence = {
  key: `change_${Exclude<BalanceChange["kind"], "rehacer">}`;
  values: Record<string, string>;
};

/** The messages of one change and what they are given. */
export function changeText({
  kind,
  in: added,
  out,
  after,
}: BalanceChange): Sentence[] {
  if (kind === "unir" || kind === "separar") {
    const match = kind === "unir" ? added : out;
    return [
      {
        key: `change_${kind}`,
        values: { own: titles(match.origin), away: titles(match.destination) },
      },
    ];
  }
  // Named by its own courses, or by the others if those are what changes.
  const stay = after.origin.filter(
    (c) => !added.origin.some((x) => x.key === c.key),
  );
  const sentence = (
    does: "anadir" | "quitar" | "cambiar",
    enter: BalanceChange["after"]["origin"],
    leave: BalanceChange["after"]["origin"],
  ): Sentence => ({
    key: `change_${does}`,
    values: {
      in: titles(enter),
      out: titles(leave),
      with: titles(stay.length > 0 ? stay : after.destination),
    },
  });
  if (kind !== "rehacer")
    return [
      sentence(
        kind,
        [...added.origin, ...added.destination],
        [...out.origin, ...out.destination],
      ),
    ];
  // Several at once in one match: a sentence for each side.
  return (["destination", "origin"] as const).flatMap((side) => {
    const [enter, leave] = [added[side], out[side]];
    if (enter.length + leave.length === 0) return [];
    return sentence(
      leave.length === 0 ? "anadir" : enter.length === 0 ? "quitar" : "cambiar",
      enter,
      leave,
    );
  });
}
