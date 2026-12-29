import type { ProposalBlockItem, ProposalSnapshot } from "./proposal-types.ts";

/**
 * What a saved version says of the whole proposal, for its PDF. The page and
 * the brief say the same with `proposalState` of the web; the test
 * `propuestas/coherence.test.ts` of the web holds them together.
 */

type Amount = { value: string; system: string };

export type OutsideCourse = Pick<ProposalBlockItem, "code" | "title"> & {
  /** Null when its guide does not give them. */
  credits: Amount | null;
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

const SCALE = 18;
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

const keyOf = (item: ProposalBlockItem) =>
  item.courseId ?? item.editionId ?? `${item.code}:${item.title}`;

/** Each course once. Null when they cannot be added up. */
function total(items: readonly ProposalBlockItem[]): Amount | null {
  const courses = new Map<string, bigint>();
  const [system] = items.map((item) => item.creditsSystem);
  if (!system || /^(unknown|mixed)$/i.test(system)) return null;
  for (const item of items) {
    if (item.creditsSystem !== system || !EXACT.test(item.creditsValue))
      return null;
    const [whole = "", part = ""] = item.creditsValue.split(".");
    const units = BigInt(whole + part.padEnd(SCALE, "0"));
    const seen = courses.get(keyOf(item));
    if (seen !== undefined && seen !== units) return null;
    courses.set(keyOf(item), units);
  }
  const digits = String([...courses.values()].reduce((a, b) => a + b, 0n));
  const padded = digits.padStart(SCALE + 1, "0");
  return {
    value: `${padded.slice(0, -SCALE)}.${padded.slice(-SCALE)}`.replace(
      /\.?0+$/,
      "",
    ),
    system,
  };
}

export type ProposalFacts = {
  kind: "vacia" | "con_dudas" | "evaluada";
  matches: number;
  origin: Amount | null;
  destination: Amount | null;
  /** What keeps it open, in words. */
  open: string[];
};

const count = (n: number, one: string, many: string) =>
  n === 0 ? [] : [n === 1 ? `1 ${one}` : `${n} ${many}`];

export function proposalFacts(snapshot: ProposalSnapshot): ProposalFacts {
  const { blocks, doubts } = snapshot;
  const originItems = blocks.flatMap((b) => b.originItems);
  const origin = total(originItems);
  const destination = total(blocks.flatMap((b) => b.destinationItems));
  const times = new Map<string, number>();
  for (const item of originItems)
    times.set(keyOf(item), (times.get(keyOf(item)) ?? 0) + 1);
  const open = [
    ...count(
      blocks.filter((b) => b.status === "sin_evaluar").length,
      "equivalencia sin evaluar",
      "equivalencias sin evaluar",
    ),
    ...count(
      blocks.filter((b) => b.status === "condicional").length,
      "equivalencia condicional",
      "equivalencias condicionales",
    ),
    ...count(
      doubts.filter((d) => !d.resolved).length,
      "duda apuntada",
      "dudas apuntadas",
    ),
    ...count(
      [...times.values()].filter((n) => n > 1).length,
      "asignatura de origen repetida",
      "asignaturas de origen repetidas",
    ),
    ...(blocks.length > 0 && !(origin && destination)
      ? ["créditos que no se pueden sumar"]
      : []),
  ];
  return {
    kind:
      blocks.length === 0
        ? "vacia"
        : open.length > 0
          ? "con_dudas"
          : "evaluada",
    matches: blocks.length,
    origin,
    destination,
    open,
  };
}

/** Joined by hand, so the bytes do not depend on an ICU version. */
const listed = (parts: readonly string[]) =>
  parts.length < 2
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}`;

const NAME: Record<ProposalFacts["kind"], string> = {
  vacia: "Sin asignaturas unidas",
  con_dudas: "Con dudas abiertas",
  evaluada: "Lo unido está evaluado",
};

/** The state and what is missing. It never says that nothing else is needed. */
export function stateText(facts: ProposalFacts): string {
  const why =
    facts.open.length > 0
      ? `Queda por resolver: ${listed(facts.open)}.`
      : facts.kind === "vacia"
        ? "No hay ninguna equivalencia."
        : `${facts.matches === 1 ? "La equivalencia está evaluada" : `Las ${facts.matches} equivalencias están evaluadas`} y no hay dudas apuntadas.`;
  return `${NAME[facts.kind]}. ${why}`;
}
