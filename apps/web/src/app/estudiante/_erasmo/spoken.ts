import type { Answer } from "./types";

/** The answer as it is heard: its rows are part of it, and so is a choice. */
export function spoken({
  about,
  text,
  rows,
  choices,
  actions,
}: Answer): string {
  const said = rows?.length
    ? rows.map((r) =>
        [r.label, r.value, r.word, r.note].filter(Boolean).join(", "),
      )
    : // «¿Te refieres a…?» is nothing without what it offers.
      text.length === 1 && !actions?.length
      ? (choices ?? []).map((c) => c.label)
      : [];
  return [
    ...(about ? [`${about.label}.`] : []),
    ...text,
    ...said.map((line) => `${line}.`),
  ].join(" ");
}
