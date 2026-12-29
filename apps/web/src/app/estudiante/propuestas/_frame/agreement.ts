import type { Paper, PaperCourse, PaperRow } from "./paper";

/**
 * The proposal in the order of the learning agreement form: table A, what is
 * taken at the destination, and table B, the home courses it stands for
 * (M6-31). Pure: it only puts in another order what the draft says.
 */
export type AgreementTables = {
  a: PaperCourse[];
  b: PaperCourse[];
  /** Matches that are not a recommendation in force. They go with the copy. */
  open: PaperRow[];
};

export function agreementTables(paper: Pick<Paper, "rows">): AgreementTables {
  // The key of a course is only unique inside its match.
  const courses = (side: "origin" | "destination") =>
    paper.rows.flatMap((row) =>
      row[side].map((c) => ({ ...c, key: `${row.id}:${c.key}` })),
    );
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
