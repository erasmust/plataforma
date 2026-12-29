import { cellHref } from "../_home/cell-href";

/**
 * Command palette of the student area (M6-07, #168). Local only: it searches
 * the navigation, the student's own courses and destinations, which the frame
 * brings to every page, and whatever the current page registers. Nothing here calls the
 * server; every command is a link to a route that already authorises.
 */

export type CommandGroup =
  "acciones" | "bloques" | "destinos" | "asignaturas" | "celdas" | "secciones";

export type Command = {
  id: string;
  group: CommandGroup;
  /** Visible text, already translated. */
  label: string;
  /** Secondary text (status, credits, institution), already translated. */
  hint?: string;
  href: string;
  /** Extra words that should find it (codes, country, city). */
  keywords?: string[];
  /** Open the evidence after navigating (home cells, Motor blocks). */
  reveal?: boolean;
};

export const GROUP_ORDER: readonly CommandGroup[] = [
  "acciones",
  "bloques",
  "destinos",
  "asignaturas",
  "celdas",
  "secciones",
];

/** Without a query: everything but the cells, which only make sense typed. */
const WITHOUT_QUERY: ReadonlySet<CommandGroup> = new Set([
  "acciones",
  "bloques",
  "destinos",
  "asignaturas",
  "secciones",
]);

const MAX_PER_GROUP = 6;

/** Lowercase, without accents or extra spaces: «Łódź» → «lodz». */
export function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/ł/gi, "l")
    .replace(/ø/gi, "o")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * How well a command matches: every word of the query has to appear. A word
 * that starts a word of the label counts more than one found inside it, and
 * the label counts more than the keywords. 0 means no match.
 */
export function scoreCommand(command: Command, query: string): number {
  const words = normalizeText(query).split(" ").filter(Boolean);
  if (words.length === 0) return 1;
  const label = normalizeText(command.label);
  const extra = normalizeText(
    [command.hint ?? "", ...(command.keywords ?? [])].join(" "),
  );
  const labelWords = label.split(/[\s·()/+,.-]+/);
  const extraWords = extra.split(/[\s·()/+,.-]+/);
  let score = 0;
  for (const word of words) {
    if (labelWords.some((w) => w.startsWith(word))) score += 4;
    else if (label.includes(word)) score += 2;
    else if (extraWords.some((w) => w.startsWith(word))) score += 1.5;
    else if (extra.includes(word)) score += 1;
    else return 0;
  }
  // A whole-label prefix is the best possible match.
  if (label.startsWith(normalizeText(query))) score += 3;
  return score;
}

/**
 * The student's own things, without repeating every name in every pair: the
 * browser writes «course in destination» from the two lists.
 */
export type SearchIndex = {
  commands: Command[];
  /** Id, title and code. */
  courses: [string, string, string][];
  /** Id and name. */
  destinations: [string, string][];
  /** The word of each course (row) in each destination (column). */
  status: string[][];
};

/** Each course in each destination. */
export function cellCommands(
  { courses, destinations, status }: SearchIndex,
  label: (names: { course: string; destination: string }) => string,
): Command[] {
  return courses.flatMap(([courseId, course, code], row) =>
    destinations.map(([destinationId, destination], column) => ({
      id: `cell:${courseId}:${destinationId}`,
      group: "celdas" as const,
      label: label({ course, destination }),
      hint: status[row]?.[column],
      href: cellHref(destinationId, courseId),
      keywords: [code],
      reveal: true,
    })),
  );
}

/** What the page offers, and what every page does under another name. */
export function withCommon(
  page: readonly Command[],
  common: readonly Command[],
): Command[] {
  const nameOf = (c: Command) => `${c.group}:${normalizeText(c.label)}`;
  const own = new Set(page.map(nameOf));
  return [...page, ...common.filter((c) => !own.has(nameOf(c)))];
}

export type CommandSection = { group: CommandGroup; commands: Command[] };

/** Groups in a fixed order; inside each group, best match first. */
export function searchCommands(
  commands: readonly Command[],
  query: string,
): CommandSection[] {
  const typed = normalizeText(query).length > 0;
  const sections: CommandSection[] = [];
  for (const group of GROUP_ORDER) {
    if (!typed && !WITHOUT_QUERY.has(group)) continue;
    const found = commands
      .filter((c) => c.group === group)
      .map((command, index) => ({
        command,
        index,
        score: scoreCommand(command, query),
      }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, group === "secciones" ? undefined : MAX_PER_GROUP)
      .map((r) => r.command);
    if (found.length > 0) sections.push({ group, commands: found });
  }
  return sections;
}
