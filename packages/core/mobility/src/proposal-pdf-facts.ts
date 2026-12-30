import type { ProposalState } from "./proposal-state.ts";

/**
 * What a saved version says of the whole proposal, in the words of its PDF.
 * The page and the brief take theirs from the messages of the web; the test
 * `propuestas/coherence.test.ts` of the web holds both together.
 */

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
