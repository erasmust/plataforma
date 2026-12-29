import type { Paper, PaperCourse, PaperRow } from "./paper";

/**
 * The proposal in the order of the learning agreement form: table A, what is
 * taken at the destination, and table B, the home courses it stands for
 * (M6-31). Pure: it only puts in another order what the draft says.
 */
export type AgreementTables = {
  /** Each course once, also when it is in two matches: it is taken once. */
  a: PaperCourse[];
  b: PaperCourse[];
  /** Matches that are not a recommendation in force. They go with the copy. */
  open: PaperRow[];
};

export function agreementTables(paper: Pick<Paper, "rows">): AgreementTables {
  const courses = (side: "origin" | "destination") => {
    const once = new Map<string, PaperCourse>();
    for (const row of paper.rows)
      for (const c of row[side]) {
        // With two amounts none is chosen: both are shown, without a total.
        const same = `${c.course}:${Number(c.credits)}:${c.system}`;
        // The key of a course is only unique inside its match.
        if (!once.has(same))
          once.set(same, { ...c, key: `${row.id}:${c.key}` });
      }
    return [...once.values()];
  };
  return {
    a: courses("destination"),
    b: courses("origin"),
    open: paper.rows.filter(
      (row) => row.outdated || row.status !== "recomendada",
    ),
  };
}

export type CopiedTable = {
  mark: string;
  title: string;
  header: string[];
  rows: string[][];
  notes: string[];
};

/** A tab or a line break inside a title would move the other cells. */
const cell = (value: string) => value.replace(/\s+/g, " ").trim();
const markup = (value: string) =>
  cell(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** The same table for a plain field and for a document with real tables. */
export function copiedTable(table: CopiedTable): {
  text: string;
  html: string;
} {
  const row = (tag: "th" | "td", values: string[]) =>
    `<tr>${values.map((v) => `<${tag}>${markup(v)}</${tag}>`).join("")}</tr>`;
  const line = (value: string) => `<p>${markup(value)}</p>`;
  return {
    text: [
      cell(table.mark),
      cell(table.title),
      ...[table.header, ...table.rows].map((r) => r.map(cell).join("\t")),
      ...table.notes.map(cell),
    ].join("\n"),
    html: [
      line(table.mark),
      line(table.title),
      `<table border="1">${row("th", table.header)}${table.rows.map((r) => row("td", r)).join("")}</table>`,
      ...table.notes.map(line),
    ].join(""),
  };
}
