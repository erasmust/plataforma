import type { MobilityPeriod } from "@ea/mobility";

export type ChangeTopic = "acuerdo" | "matricula" | "plazo";

/** Who a note is for. What it leaves out, its source does not restrict. */
export type ChangeScope =
  | { programme: "erasmus_ka131" }
  | {
      erasmusCode: string;
      centre?: string;
      academicYear?: string;
      /** In force from the stays of this year on. */
      fromAcademicYear?: string;
      periods?: readonly MobilityPeriod[];
    };

export type ChangeNote = {
  topic: ChangeTopic;
  scope: ChangeScope;
  /** Literal, in the language of the source. */
  quote: string;
  sourceUrl: string;
  readOn: string;
  /** Its name for the reader is `source_<source>` of the messages. */
  source: "comision" | "uam_normativa" | "uam_eps_presentacion";
} & (
  | {
      /** Its plain words in Spanish are `note_<id>` of the messages. */
      id:
        | "comision_tablas"
        | "comision_plazo"
        | "comision_firma"
        | "uam_escrito"
        | "uam_matricula";
      window?: undefined;
    }
  /** Calendar days, both included. */
  | { id: string; window: { from: string; until: string } }
);

/**
 * What a centre asks of the totals of the agreement: the same on both sides,
 * with a difference that the coordinator may accept as an exception.
 */
export type BalanceNote = {
  scope: ChangeScope;
  maximum: string;
  system: string;
  /** Literal; the second is what it says of several courses together. */
  quotes: readonly string[];
  /** Literal: several courses joined together count all or none. */
  wholeBlock: string;
  sourceUrl: string;
  readOn: string;
};

export type ChangeStudent = {
  erasmusCode: string | null;
  centre: string | null;
  academicYear: string | null;
  period: MobilityPeriod;
};

export type NoteMatch = ChangeNote & {
  /**
   * `programa`: only if the stay is under that programme, which we do not
   * know. `otro_curso`: the same centre and period, but another year: it says
   * nothing of this one.
   */
  applies: "si" | "programa" | "otro_curso";
  state: "abierto" | "por_abrir" | "cerrado" | null;
};

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();

const same = (a: string, b: string | null) =>
  b !== null && plain(a) === plain(b);

/** «2026-27», «2026/27» and «2026/2027» are the same year. */
const firstYear = (academicYear: string | null | undefined) =>
  /^\d{4}/.exec(academicYear?.trim() ?? "")?.[0] ?? null;

function applies(
  { scope }: Pick<ChangeNote, "scope">,
  student: ChangeStudent,
): NoteMatch["applies"] | null {
  if ("programme" in scope) return "programa";
  if (!same(scope.erasmusCode, student.erasmusCode)) return null;
  if (scope.centre && !same(scope.centre, student.centre)) return null;
  // An unknown year proves nothing.
  const year = firstYear(student.academicYear);
  const from = firstYear(scope.fromAcademicYear);
  if (from !== null && (year === null || year < from)) return null;
  if (scope.periods && !scope.periods.includes(student.period)) return null;
  return scope.academicYear && firstYear(scope.academicYear) !== year
    ? "otro_curso"
    : "si";
}

/** The notes for one student; `today` is the calendar day in Madrid. */
export function changeNotes(
  notes: readonly ChangeNote[],
  student: ChangeStudent,
  today: string,
): NoteMatch[] {
  return notes.flatMap((note) => {
    const match = applies(note, student);
    if (!match) return [];
    const { window } = note;
    return [
      {
        ...note,
        applies: match,
        state: !window
          ? null
          : today < window.from
            ? ("por_abrir" as const)
            : today > window.until
              ? ("cerrado" as const)
              : ("abierto" as const),
      },
    ];
  });
}

/** The rule on the totals of the student's own centre and year, if any. */
export const balanceNote = (
  notes: readonly BalanceNote[],
  student: ChangeStudent,
): BalanceNote | null =>
  notes.find((note) => applies(note, student) === "si") ?? null;

export type DatedNote = Extract<NoteMatch, { window: object }>;

const isDated = (note: NoteMatch): note is DatedNote =>
  note.window !== undefined;

/**
 * The one window to give: open today, or the next one, or the last that
 * closed. Those of another year only when there is none of this one.
 */
export function deadlineOf(notes: readonly NoteMatch[]): DatedNote | null {
  const dated = notes.filter(isDated);
  const own = dated.filter((n) => n.applies === "si");
  const by = (list: DatedNote[], state: NoteMatch["state"]) =>
    list
      .filter((n) => n.state === state)
      .sort((a, b) => (a.window.until < b.window.until ? -1 : 1));
  return (
    by(own, "abierto")[0] ??
    by(own, "por_abrir")[0] ??
    by(own, "cerrado").at(-1) ??
    dated.sort((a, b) => (a.window.until < b.window.until ? -1 : 1)).at(-1) ??
    null
  );
}
