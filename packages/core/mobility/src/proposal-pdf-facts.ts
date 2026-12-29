import type { CreditTotal, ProposalState } from "./proposal-state.ts";
import type { ProposalBlockItem, ProposalSnapshot } from "./proposal-types.ts";

/**
 * What a saved version says of the whole proposal, in the words of its PDF.
 * The page and the brief take theirs from the messages of the web; the test
 * `propuestas/coherence.test.ts` of the web holds both together.
 */

export type OutsideCourse = Pick<ProposalBlockItem, "code" | "title"> & {
  /** Null when its guide does not give them. */
  credits: CreditTotal | null;
};

/**
 * What only the profile of the student knew when the version was saved. Null
 * when the version does not keep it: it is never filled in with today's data.
 */
export type SnapshotContext = {
  degree: string | null;
  /** Chosen home courses that are in no equivalence. */
  outside: OutsideCourse[] | null;
};

const EXACT = /^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/;

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const words = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value : null;

function outsideCourse(value: unknown): OutsideCourse | null {
  const course = record(value);
  const title = words(course?.title);
  const code = words(course?.code);
  if (!course || !title || !code) return null;
  const amount = words(course.creditsValue);
  const system = words(course.creditsSystem);
  return {
    title,
    code,
    credits:
      amount && EXACT.test(amount) && system ? { value: amount, system } : null,
  };
}

/** Only these two facts are read: anything else that is there stays there. */
export function snapshotContext(snapshot: ProposalSnapshot): SnapshotContext {
  const context = record((snapshot as { context?: unknown }).context);
  const outside = Array.isArray(context?.outside)
    ? context.outside.map(outsideCourse)
    : [null];
  return {
    degree: words(context?.degree),
    // One that cannot be read leaves the list incomplete, so it is unknown.
    outside: outside.every((course) => course !== null) ? outside : null,
  };
}

const count = (n: number, one: string, many: string) =>
  n === 0 ? [] : [n === 1 ? `1 ${one}` : `${n} ${many}`];

/** Joined by hand, so the bytes do not depend on an ICU version. */
const listed = (parts: readonly string[]) =>
  parts.length < 2
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}`;

const NAME: Record<ProposalState["kind"], string> = {
  vacia: "Sin asignaturas unidas",
  con_dudas: "Con dudas abiertas",
  evaluada: "Lo unido está evaluado",
};

/** The state and what is missing. It never says that nothing else is needed. */
export function stateText(state: ProposalState): string {
  const open = [
    ...count(
      state.unevaluated,
      "equivalencia sin evaluar",
      "equivalencias sin evaluar",
    ),
    ...count(
      state.conditional,
      "equivalencia condicional",
      "equivalencias condicionales",
    ),
    ...count(state.written, "duda apuntada", "dudas apuntadas"),
    ...count(
      state.repeated,
      "asignatura de origen repetida",
      "asignaturas de origen repetidas",
    ),
    ...(state.unsummed ? ["créditos que no se pueden sumar"] : []),
  ];
  const why =
    open.length > 0
      ? `Queda por resolver: ${listed(open)}.`
      : state.kind === "vacia"
        ? "No hay ninguna equivalencia."
        : `${state.matches === 1 ? "La equivalencia está evaluada" : `Las ${state.matches} equivalencias están evaluadas`} y no hay dudas apuntadas.`;
  return `${NAME[state.kind]}. ${why}`;
}
