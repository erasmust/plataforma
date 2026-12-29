import type { BalanceChange, SharedWord } from "@ea/engine";

/** What the sentences of «StudentBalance» are given. No sentence is here. */

const courseList = new Intl.ListFormat("es", { type: "conjunction" });
export const titles = (items: readonly { title: string }[]) =>
  courseList.format(items.map((c) => c.title));

export const wordText = ({ word, other }: SharedWord) =>
  word.toLowerCase() === other.toLowerCase()
    ? `«${word}»`
    : `«${word}» («${other}»)`;

/** The message of one step and what it is given. */
export function changeText({ kind, in: added, out, after }: BalanceChange): {
  key: `change_${BalanceChange["kind"]}`;
  values: Record<string, string>;
} {
  const both = (of: BalanceChange["in"]) =>
    titles([...of.origin, ...of.destination]);
  if (kind === "unir" || kind === "separar") {
    const match = kind === "unir" ? added : out;
    return {
      key: `change_${kind}`,
      values: { own: titles(match.origin), away: titles(match.destination) },
    };
  }
  // Named by its own courses, or by the others if those are what changes.
  const stay = after.origin.filter((c) => !added.origin.includes(c));
  return {
    key: `change_${kind}`,
    values: {
      in: both(added),
      out: both(out),
      with: titles(stay.length > 0 ? stay : after.destination),
    },
  };
}
