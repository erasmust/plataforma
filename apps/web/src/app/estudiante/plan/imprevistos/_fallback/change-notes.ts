import type { MobilityPeriod } from "@ea/mobility";

export type ChangeTopic = "acuerdo" | "matricula" | "plazo";

/** Who a note is for. What it leaves out, its source does not restrict. */
export type ChangeScope =
  | { programme: "erasmus_ka131" }
  | {
      erasmusCode: string;
      centre?: string;
      academicYear?: string;
      periods?: readonly MobilityPeriod[];
    };

export type ChangeNote = {
  topic: ChangeTopic;
  scope: ChangeScope;
  /** Literal, in the language of the source. */
  quote: string;
  sourceUrl: string;
  readOn: string;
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

function applies(
  { scope }: ChangeNote,
  student: ChangeStudent,
): NoteMatch["applies"] | null {
  if ("programme" in scope) return "programa";
  if (!same(scope.erasmusCode, student.erasmusCode)) return null;
  if (scope.centre && !same(scope.centre, student.centre)) return null;
  if (scope.periods && !scope.periods.includes(student.period)) return null;
  return scope.academicYear && scope.academicYear !== student.academicYear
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
