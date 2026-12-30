import {
  formatExactDecimalUnits,
  hasRepresentableCredits,
  parseExactDecimalUnits,
  sumExactCredits,
} from "./analysis-credits.ts";
import type { AnalysisEditionInput } from "./analysis-types.ts";
import {
  amountOf,
  applyGuideRules,
  type Balance,
  type BalanceRule,
  balanceOf,
  type Common,
  type EvaluatedBlock,
  type FallbackDoubt,
  guideDoubts,
  isAbout,
  type Load,
  languagesOf,
  type MinimumLoad,
  minimumLoad,
  notForStudent,
  type SemesterBlock,
  type SemesterCourse,
  type SemesterFallbackInput,
  type SharedSubject,
  type SharedWord,
  type subjectReader,
  type Totals,
  toItem,
  totalsOf,
  wordsToShow,
} from "./course-fallback.ts";

/**
 * «Que los créditos cuadren» (M6-36): how far the two totals of the agreement
 * are from what a sourced rule asks, and a few changes that bring them closer.
 *
 * Pure, bounded and deterministic, whatever the order of what it is given. It
 * never changes the semester, never converts credits and never offers a
 * course only because its credits fit: each one has a subject in common with
 * the courses it is joined to.
 */

export type BalanceBlock = SemesterBlock & {
  /** An analysis in force evaluated it: any change to it loses that. */
  evaluated: boolean;
};

export type CreditBalanceInput = Pick<
  SemesterFallbackInput,
  | "originEditions"
  | "destinationEditions"
  | "evaluated"
  | "rules"
  | "asOf"
  | "scope"
  | "mobilityPeriod"
  | "academicYear"
  | "studentLanguages"
  | "speaks"
> & {
  blocks: readonly BalanceBlock[];
  balance: BalanceRule;
  /** Origin courses the student chose. The others are only of the plan. */
  chosen: ReadonlySet<string>;
};

export type SemesterTotals = {
  load: Load;
  totals: Totals | null;
  /** Null without a rule, or when it is in another credit system. */
  balance: Balance | null;
  /** Why there are no totals to compare. */
  unknown: "vacio" | "repetida" | "sistemas" | "creditos" | null;
};

/** The totals of what is joined: a course without a match is in no side. */
export function semesterTotals(
  blocks: readonly SemesterBlock[],
  balance: BalanceRule | null,
): SemesterTotals {
  const origin = blocks.flatMap((b) => b.origin);
  const destination = blocks.flatMap((b) => b.destination);
  const load = {
    destination: amountOf(destination),
    origin: amountOf(origin),
  };
  const totals = totalsOf(load);
  const twice = (items: readonly SemesterCourse[]) =>
    new Set(items.map((i) => i.key)).size !== items.length;
  const systems = new Set(
    [...origin, ...destination].map((i) => i.creditsSystem.trim()),
  );
  return {
    load,
    totals,
    balance: balanceOf({ balance }, load),
    unknown: totals
      ? null
      : origin.length + destination.length === 0
        ? "vacio"
        : twice(origin) || twice(destination)
          ? "repetida"
          : systems.size > 1
            ? "sistemas"
            : "creditos",
  };
}

export type BalanceSide = "origin" | "destination";
type Sides = Record<BalanceSide, readonly SemesterCourse[]>;
const SIDES = ["origin", "destination"] as const;

/** One step of a combination, on one match. */
export type BalanceChange = {
  /** `separar`: the whole match goes. `rehacer`: several changes in one. */
  kind: "unir" | "anadir" | "quitar" | "cambiar" | "rehacer" | "separar";
  /** Null for a new match. */
  blockId: string | null;
  in: Sides;
  out: Sides;
  /** The match once changed; empty when it goes. */
  after: Sides;
  /** Status an analysis in force gave to a new match, if any did. */
  evaluated: { blockId: string; status: EvaluatedBlock["status"] } | null;
  /** What each new course has in common with those it is joined to. */
  words: SharedWord[];
};

export type BalanceDoubt =
  | Extract<
      FallbackDoubt,
      { code: "sin_evaluar" | "analisis" | "tu_periodo_desconocido" | "norma" }
    >
  | Extract<FallbackDoubt, { courses: string[] }>
  /** Own courses that would not be taken abroad. */
  | { code: "sale_tuya"; courses: string[] }
  | { code: "no_elegida"; courses: string[] }
  | { code: "pierde_evaluacion"; courses: string[] }
  | { code: "va_entera"; origin: string[]; destination: string[] }
  | { code: "minimo"; load: MinimumLoad; before: MinimumLoad[] };

export type BalanceProposal = {
  id: string;
  changes: BalanceChange[];
  /** The totals once every change is made. */
  balance: Balance;
  doubts: BalanceDoubt[];
};

export type SubjectReader = ReturnType<typeof subjectReader>;

/** Combinations that are shown. */
export const MAX_PROPOSALS = 3;
/** Own courses not chosen in one: with more it would be another semester. */
const MAX_UNASKED = 1;
/** More than anything that is only named can weigh. */
const PREFERRED = 1_000_000;
/** Changes that are combined, and those of each kind with the same effect. */
const POOL = 60;
const POOL_ALIKE = 4;
/** Those of two changes in one match, combined with one of the others. */
const POOL_DOUBLE = 40;
/** Free origin courses tried together with one of the destination. */
const PARTNERS = 4;
/** The same limit as a stored match. */
const MAX_COURSES = 20;

/** A course of either side, with what the search asks of it many times. */
type Node = {
  id: string;
  side: BalanceSide;
  course: SemesterCourse;
  units: bigint;
  /** Things its guide leaves open. */
  open: number;
  chosen: boolean;
  /** Weight of what it has in common, by the id of the other side. */
  shares: Map<string, number>;
  /** The whole of it: naming a subject is not being about it. */
  common: Map<string, Common>;
};

type Step = {
  id: string;
  kind: BalanceChange["kind"];
  /** Changes it counts as: two when it does two things in one match, or
   * joins three courses with one. */
  moves: number;
  /** What each of the two would add alone, if it can be done alone. */
  alone: readonly bigint[];
  /** The same for the steps that do the same with other courses. */
  way: string;
  block: BalanceBlock | null;
  in: readonly Node[];
  out: readonly Node[];
  /** The courses of the match once it is done. */
  after: readonly Node[];
  evaluated: EvaluatedBlock | null;
  /** What it adds to «destination less origin», in exact units. */
  delta: bigint;
  /** What it adds to the origin side alone. */
  own: bigint;
  /** Own chosen courses it leaves out. */
  drops: number;
  /** Own courses it brings, chosen and not. */
  covers: number;
  unasked: number;
  /** Courses it brings that are about none of those they are joined to. */
  partly: number;
  open: number;
  /** Courses of the match beyond one for one. */
  size: number;
  weight: number;
};

const byText = (a: string, b: string) => (a < b ? -1 : Number(a > b));
const byKey = (a: SemesterCourse, b: SemesterCourse) => byText(a.key, b.key);
const byStep = (a: Step, b: Step) =>
  a.drops - b.drops ||
  a.partly - b.partly ||
  a.unasked - b.unasked ||
  b.covers - a.covers ||
  a.open - b.open ||
  a.size - b.size ||
  b.weight - a.weight ||
  byText(a.id, b.id);

const absolute = (units: bigint) => (units < 0n ? -units : units);
const count = <T>(items: readonly T[], of: (item: T) => number) =>
  items.reduce((n, item) => n + of(item), 0);
const unitsOf = (nodes: readonly Node[]) =>
  nodes.reduce((n, node) => n + node.units, 0n);
const weightOf = (found: readonly SharedSubject[]) =>
  count(found, (f) => f.weight);

/**
 * How many own courses like this one the other has room for: as many as it is
 * joined to, if its credits give for them. One always fits.
 */
const roomFor = (own: bigint, away: bigint, among: number) =>
  own > 0n ? Math.max(1, Math.min(among, Number(away) / Number(own))) : 1;
const roomOf = (o: SemesterCourse, d: SemesterCourse, among: number) =>
  roomFor(hasUnits([o]), hasUnits([d]), among);

/** What it took, which does not depend on how busy the machine is. */
export type BalanceWork = { steps: number; combinations: number };

export type BalanceProposals = {
  list: BalanceProposal[];
  /** Others would take out a chosen course, and are not shown for that. */
  kept: boolean;
};

/**
 * Up to three combinations of up to three changes, the best first. A change
 * that a combination could do without is never in it. Empty when the totals
 * already match or cannot be compared.
 */
export function balanceProposals(
  input: CreditBalanceInput,
  read: SubjectReader,
  work: BalanceWork = { steps: 0, combinations: 0 },
): BalanceProposals {
  const { balance: rule } = input;
  const now = semesterTotals(input.blocks, rule);
  if (!now.balance || now.balance.state === "igual")
    return { list: [], kept: false };
  const own = parseExactDecimalUnits(now.balance.origin.amount);
  const start = parseExactDecimalUnits(now.balance.destination.amount) - own;
  const maximum = parseExactDecimalUnits(rule.maximum);
  const before = minimumLoad(input, now.load);
  const falls = belowMinimum(input, before);

  const steps = stepsOf(input, read, start);
  work.steps += steps.length;
  const doubles = steps.filter((s) => s.moves > 1);
  const singles = steps.filter((s) => s.moves === 1);
  const found = combinationsOf(poolOf(singles, start, POOL), {
    doubles: poolOf(doubles, start, POOL_DOUBLE),
    start,
    own,
    maximum,
    work,
  })
    .map(({ steps, left }) => {
      const difference = absolute(left);
      const origin = steps.reduce((n, s) => n + s.own, own);
      const sum = (of: (s: Step) => number) => count(steps, of);
      const misses = falls(origin, origin + left);
      const drops = sum((s) => s.drops);
      return {
        steps,
        drops,
        meets: difference <= maximum && !misses,
        id: steps
          .map((s) => s.id)
          .sort(byText)
          .join(" + "),
        cost: [
          Number(misses),
          Number(difference > 0n),
          // Beyond the rule, closeness goes before anything else.
          difference > maximum ? difference : 0n,
          drops,
          sum((s) => s.partly),
          sum((s) => s.unasked),
          sum((s) => s.moves),
          -sum((s) => s.covers),
          sum((s) => s.open),
          sum((s) => s.size),
          difference,
          -sum((s) => s.weight),
        ],
      };
    })
    .sort((a, b) => byCost(a.cost, b.cost) || byText(a.id, b.id));

  // What the student chose is only taken out when nothing else is enough, and
  // the semester as it is may already be.
  const whole = [
    { meets: absolute(start) <= maximum, drops: 0 },
    ...found,
  ].some((x) => x.meets && x.drops === 0)
    ? found.filter((x) => x.drops === 0)
    : found;

  const list = different(whole).flatMap(({ id, steps }) => {
    const changes = changesOf(steps, input, read);
    const load = loadAfter(input.blocks, changes);
    const balance = balanceOf({ balance: rule }, load);
    return balance
      ? [
          {
            id,
            changes,
            balance,
            doubts: doubtsOf(
              input,
              changes,
              minimumLoad(input, load),
              before,
              read,
            ),
          },
        ]
      : [];
  });
  return { list, kept: whole.length < found.length };
}

/** Whether a side misses the minimum load that it did not miss before. */
function belowMinimum(
  input: CreditBalanceInput,
  before: readonly MinimumLoad[],
): (origin: bigint, destination: bigint) => boolean {
  const known = new Map<string, boolean>();
  const { system } = input.balance;
  const missed = (m: MinimumLoad | undefined) =>
    [m?.destination, m?.origin].filter((s) => s?.verdict === "no_cumple")
      .length;
  return (origin, destination) => {
    const key = `${origin} ${destination}`;
    const answer =
      known.get(key) ??
      minimumLoad(input, {
        origin: { amount: formatExactDecimalUnits(origin), system },
        destination: { amount: formatExactDecimalUnits(destination), system },
      }).some(
        (m) => missed(m) > missed(before.find((b) => b.ruleId === m.ruleId)),
      );
    known.set(key, answer);
    return answer;
  };
}

type Combination = { steps: readonly Step[]; left: bigint };

/**
 * Every combination of one to three changes that comes closer, without one
 * to spare nor taking out more of the student's than twice what is missing.
 * Those inside what the rule admits and, only if there is none, the closest
 * of each size.
 */
function combinationsOf(
  pool: readonly Step[],
  {
    doubles,
    start,
    own,
    maximum,
    work,
  }: {
    doubles: readonly Step[];
    start: bigint;
    own: bigint;
    maximum: bigint;
    work: BalanceWork;
  },
): Combination[] {
  const inside: Combination[] = [];
  // Leaving out half a semester to win three credits is not balancing it.
  const most = 2n * absolute(start);
  const outside = new Map<number, { best: bigint; list: Combination[] }>();
  /** `parts`: what any smaller choice of the same steps would leave. */
  const consider = (
    steps: readonly Step[],
    left: bigint,
    parts: readonly bigint[],
  ) => {
    work.combinations++;
    const difference = absolute(left);
    if (
      difference >= absolute(start) ||
      // With nothing joined both totals match, and it is no answer.
      steps.reduce((n, s) => n + s.own, own) <= 0n ||
      count(steps, (s) => s.unasked) > MAX_UNASKED ||
      steps.reduce((n, s) => (s.own < 0n ? n - s.own : n), 0n) > most ||
      parts.some((part) => absolute(part) <= difference)
    )
      return;
    if (difference <= maximum) {
      inside.push({ steps, left });
      return;
    }
    const moves = count(steps, (s) => s.moves);
    const known = outside.get(moves);
    if (!known || difference < known.best)
      outside.set(moves, { best: difference, list: [{ steps, left }] });
    else if (difference === known.best) known.list.push({ steps, left });
  };
  for (const [i, a] of pool.entries()) {
    const onlyA = start + a.delta;
    consider([a], onlyA, []);
    const seconds = pool.slice(i + 1).filter((b) => compatible(a, b));
    for (const [j, b] of seconds.entries()) {
      const onlyB = start + b.delta;
      const both = onlyA + b.delta;
      consider([a, b], both, [onlyA, onlyB]);
      for (const c of seconds.slice(j + 1))
        if (compatible(b, c))
          consider([a, b, c], both + c.delta, [
            onlyA,
            onlyB,
            start + c.delta,
            both,
            onlyA + c.delta,
            onlyB + c.delta,
          ]);
    }
  }
  for (const a of doubles) {
    const onlyA = start + a.delta;
    const parts = a.alone.map((delta) => start + delta);
    consider([a], onlyA, parts);
    for (const b of pool)
      if (compatible(a, b))
        consider([a, b], onlyA + b.delta, [
          onlyA,
          start + b.delta,
          ...parts,
          ...parts.map((part) => part + b.delta),
        ]);
  }
  return inside.length > 0
    ? inside
    : [...outside.values()].flatMap(({ list }) => list);
}

type Cost = number | bigint;

function byCost(a: readonly Cost[], b: readonly Cost[]): number {
  for (const [i, x] of a.entries()) {
    const y = b[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** Two steps on one match only go together when both add to it, or one adds
 * something that also goes with what the other leaves there. */
const compatible = (a: Step, b: Step) =>
  (a.block === null ||
    a.block !== b.block ||
    (b.kind === "anadir" &&
      (a.kind === "anadir" ||
        (a.kind === "rehacer" &&
          b.in.every((n) => a.after.some((o) => n.shares.has(o.id))))))) &&
  ![a.in, a.out].some((mine) =>
    mine.some((n) => b.in.includes(n) || b.out.includes(n)),
  );

/**
 * The first of each way of doing it, then others with other courses of the
 * destination, and only then the same ones with another of the student's.
 */
function different<T extends { steps: readonly Step[] }>(
  sorted: readonly T[],
): T[] {
  const joined = (list: string[]) => list.sort(byText).join("+");
  const wayOf = ({ steps }: T) => joined(steps.map((s) => s.way));
  const coursesOf = ({ steps }: T, side?: BalanceSide) =>
    joined(
      steps.flatMap((s) =>
        [...s.in, ...s.out]
          .filter((n) => !side || n.side === side)
          .map((n) => n.id),
      ),
    );
  const same: ((x: T, y: T) => boolean)[] = [
    (x, y) => coursesOf(x) === coursesOf(y),
    (x, y) => coursesOf(x, "destination") === coursesOf(y, "destination"),
    (x, y) => wayOf(x) === wayOf(y),
  ];
  const shown: T[] = [];
  for (const strict of [3, 2, 1])
    for (const x of sorted) {
      if (shown.length === MAX_PROPOSALS) break;
      if (!shown.some((y) => same.slice(0, strict).some((is) => is(x, y))))
        shown.push(x);
    }
  return sorted.filter((x) => shown.includes(x));
}

/** The courses of both sides that can move, and those already joined. */
function nodesOf(input: CreditBalanceInput, read: SubjectReader) {
  const { blocks, chosen, balance: rule } = input;
  const own = new Map(input.originEditions.map((e) => [e.courseId, e]));
  const away = new Map(input.destinationEditions.map((e) => [e.courseId, e]));
  const nodeOf = (
    side: BalanceSide,
    course: SemesterCourse,
    open = 0,
  ): Node => ({
    id: `${side}:${course.key}`,
    side,
    course,
    units: parseExactDecimalUnits(course.creditsValue),
    open,
    chosen: side === "destination" || chosen.has(course.key),
    shares: new Map(),
    common: new Map(),
  });
  const joined = new Map(
    SIDES.flatMap((side) =>
      blocks.flatMap((b) =>
        b[side].map((c) => [`${side}:${c.key}`, nodeOf(side, c)] as const),
      ),
    ),
  );
  const isFree = (side: BalanceSide, e: AnalysisEditionInput) =>
    !joined.has(`${side}:${e.courseId}`) &&
    hasRepresentableCredits(e) &&
    e.creditsSystem.trim() === rule.system;
  const languages = languagesOf(blocks, (key) => away.get(key));
  const { mobilityPeriod: mobility } = input;
  /** Known to be taught when the student is at home. */
  const isAtHome = ({ periodNormalized: period }: AnalysisEditionInput) =>
    (mobility === "S1" && period === "S2") ||
    (mobility === "S2" && period === "S1");
  const free = {
    origin: [...own.values()]
      .filter((e) => isFree("origin", e) && !isAtHome(e))
      .map((e) => nodeOf("origin", toItem(e))),
    destination: applyGuideRules(input)
      .candidates.filter(
        (c) =>
          isFree("destination", c.edition) &&
          notForStudent(input, c, languages) === null,
      )
      .map((c) =>
        nodeOf(
          "destination",
          toItem(c.edition),
          guideDoubts(input, null, [c]).length,
        ),
      ),
  };
  for (const side of SIDES) free[side].sort((a, b) => byText(a.id, b.id));
  const all = [...joined.values(), ...free.origin, ...free.destination];
  const byId = new Map(all.map((n) => [n.id, n]));
  for (const o of all) {
    const guide = own.get(o.course.key);
    if (o.side !== "origin" || !guide) continue;
    for (const { guide: theirs, common } of read.withAll(guide, "origen")) {
      const d = byId.get(`destination:${theirs.courseId}`);
      if (!d) continue;
      for (const [one, other] of [
        [o, d],
        [d, o],
      ] as const) {
        one.shares.set(other.id, weightOf(common.found));
        one.common.set(other.id, common);
      }
    }
  }
  const sides = new Map(
    blocks.map((b) => {
      const of = (side: BalanceSide) =>
        b[side].flatMap((c) => joined.get(`${side}:${c.key}`) ?? []);
      return [b, { origin: of("origin"), destination: of("destination") }];
    }),
  );
  const inBlock = (b: BalanceBlock | null) =>
    (b && sides.get(b)) ?? { origin: [], destination: [] };
  return { free, inBlock };
}

/** One change in a match, and whether it makes sense without another. */
type Move = {
  side: BalanceSide;
  in: readonly Node[];
  out: readonly Node[];
  delta: bigint;
  stands: boolean;
};

/** Every change that makes sense by its subjects, one or two in each match. */
function stepsOf(
  input: CreditBalanceInput,
  read: SubjectReader,
  start: bigint,
): Step[] {
  const { free, inBlock } = nodesOf(input, read);
  const sharedWith = (node: Node, others: readonly Node[]) =>
    count(others, (o) => node.shares.get(o.id) ?? 0);
  const isAlike = (n: Node, other: Node, among: number) => {
    const common = n.common.get(other.id);
    if (!common) return false;
    const [o, d] = n.side === "origin" ? [n, other] : [other, n];
    return isAbout(common, roomFor(o.units, d.units, among));
  };
  /** Two when one of them is about it, one when they only name it. */
  const coverage = (n: Node, by: readonly Node[], among: number) =>
    by.some((o) => isAlike(n, o, among))
      ? 2
      : Number(by.some((o) => n.shares.has(o.id)));
  const steps: Step[] = [];
  const add = (
    kind: Step["kind"],
    block: BalanceBlock | null,
    moved: { in?: readonly Node[]; out?: readonly Node[] },
    more: {
      size?: number;
      weight?: number;
      evaluated?: EvaluatedBlock;
      alone?: readonly bigint[];
    } = {},
  ) => {
    const { in: brought = [], out = [] } = moved;
    const at = (nodes: readonly Node[], side: BalanceSide) =>
      nodes.filter((n) => n.side === side);
    const [ownIn, ownOut] = [at(brought, "origin"), at(out, "origin")];
    const own = unitsOf(ownIn) - unitsOf(ownOut);
    const away =
      unitsOf(at(brought, "destination")) - unitsOf(at(out, "destination"));
    const unasked = count(ownIn, (n) => Number(!n.chosen));
    const evaluated = more.evaluated ?? null;
    const name = (nodes: readonly Node[]) =>
      nodes
        .map((n) => n.id)
        .sort(byText)
        .join(",");
    const inside = inBlock(block);
    const after = [...inside.origin, ...inside.destination, ...brought].filter(
      (n) => !out.includes(n),
    );
    // Room is shared among the own courses. Several of the destination do not
    // make each other be more about one.
    const among = at(after, "origin").length;
    const isKnown = (n: Node) => after.some((o) => isAlike(n, o, among));
    steps.push({
      id: `${kind} ${block?.id ?? "nueva"} ${name(brought)} ${name(out)}`,
      kind,
      moves:
        kind === "rehacer" || (!block && !evaluated && brought.length > 3)
          ? 2
          : 1,
      alone: more.alone ?? [],
      way: `${kind} ${ownIn.length}${brought.length} ${ownOut.length}${out.length}`,
      block,
      in: brought,
      out,
      after,
      evaluated,
      delta: away - own,
      own,
      drops: count(ownOut, (n) => Number(n.chosen)),
      covers: ownIn.length - unasked,
      unasked,
      partly: evaluated ? 0 : count(brought, (n) => Number(!isKnown(n))),
      open: evaluated
        ? evaluated.doubts.length
        : count(brought, (n) => n.open) +
          Number(brought.length > 0) +
          Number(block?.evaluated ?? false),
      size: more.size ?? 0,
      weight: more.weight ?? 0,
    });
  };

  const ranked = (nodes: readonly Node[], facing: readonly Node[]) =>
    nodes
      .map((node) => ({
        node,
        alike: count(facing, (o) => Number(isAlike(node, o, 1))),
        weight: sharedWith(node, facing),
      }))
      .filter(({ weight }) => weight > 0)
      .sort(
        (a, b) =>
          b.alike - a.alike ||
          Number(b.node.chosen) - Number(a.node.chosen) ||
          a.node.open - b.node.open ||
          b.weight - a.weight ||
          byText(a.node.id, b.node.id),
      )
      .map(({ node }) => node);
  const best = (nodes: readonly Node[], of: Node) => ranked(nodes, [of]);
  const setOf = (nodes: readonly Node[]) =>
    nodes
      .map((n) => n.id)
      .sort(byText)
      .join(" ");
  /** The best few of each size: the others would do the same, but worse. */
  const fewOf = (nodes: readonly Node[], facing: readonly Node[]) => {
    const bySize = new Map<bigint, number>();
    return ranked(nodes, facing).filter(({ units }) => {
      const n = bySize.get(units) ?? 0;
      bySize.set(units, n + 1);
      return n < POOL_ALIKE;
    });
  };
  /**
   * Two changes in one match that are not two additions: what is brought may
   * only go with what the other change brings.
   */
  const twoIn = (block: BalanceBlock) => {
    const inside = inBlock(block);
    const away = fewOf(free.destination, inside.origin);
    const own = [
      ...new Set([
        ...fewOf(free.origin, inside.destination),
        ...away.flatMap((d) => best(free.origin, d).slice(0, PARTNERS)),
      ]),
    ];
    const facingOf = (side: BalanceSide) =>
      inside[side === "origin" ? "destination" : "origin"];
    /** What stays is still covered, and what enters has something with it. */
    const holds = (enter: readonly Node[], leave: readonly Node[]) => {
      const now = {
        origin: [...inside.origin, ...enter.filter((n) => n.side === "origin")],
        destination: [
          ...inside.destination,
          ...enter.filter((n) => n.side === "destination"),
        ],
      };
      for (const side of SIDES)
        now[side] = now[side].filter((n) => !leave.includes(n));
      if (SIDES.some((s) => !now[s].length || now[s].length > MAX_COURSES))
        return false;
      const before = inside.origin.length;
      // Adding is not what stops the others from being covered.
      const among = Math.min(before, now.origin.length);
      return SIDES.every((side) => {
        const facing = now[side === "origin" ? "destination" : "origin"];
        return now[side].every((n) =>
          enter.includes(n)
            ? facing.some((o) => n.shares.has(o.id))
            : coverage(n, facing, among) >= coverage(n, facingOf(side), before),
        );
      });
    };
    const moves = SIDES.flatMap((side): Move[] => {
      const sign = side === "origin" ? -1n : 1n;
      const move = (enter: readonly Node[], leave: readonly Node[]) => ({
        side,
        in: enter,
        out: leave,
        delta: sign * (unitsOf(enter) - unitsOf(leave)),
        stands: holds(enter, leave),
      });
      const free = side === "origin" ? own : away;
      return [
        ...free.map((n) => move([n], [])),
        ...inside[side].flatMap((out) => [
          move([], [out]),
          ...free.map((n) => move([n], [out])),
        ]),
      ];
    });
    // The same result can be reached by two pairs of changes.
    const found = new Map<
      string,
      { enter: Node[]; leave: Node[]; alone: Set<bigint> }
    >();
    for (const [i, a] of moves.entries())
      for (const b of moves.slice(i + 1)) {
        const left = absolute(start + a.delta + b.delta);
        if (left >= absolute(start)) continue;
        const enter = [...a.in, ...b.in];
        const leave = [...a.out, ...b.out];
        if (
          // One of each on the same side is a single change.
          (a.side === b.side && enter.length < 2 && leave.length < 2) ||
          (a.in[0] && a.in[0] === b.in[0]) ||
          (a.out[0] && a.out[0] === b.out[0]) ||
          (leave.length === 0 && a.stands && b.stands)
        )
          continue;
        const key = `${setOf(enter)}>${setOf(leave)}`;
        const known = found.get(key);
        if (!known && !holds(enter, leave)) continue;
        const { alone } = known ?? { alone: new Set<bigint>() };
        for (const m of [a, b]) if (m.stands) alone.add(m.delta);
        found.set(key, { enter, leave, alone });
      }
    for (const { enter, leave, alone } of found.values())
      add(
        "rehacer",
        block,
        { in: enter, out: leave },
        {
          size:
            inside.origin.length +
            inside.destination.length -
            2 +
            enter.length -
            leave.length,
          weight: count(enter, (n) => sharedWith(n, facingOf(n.side))),
          alone: [...alone],
        },
      );
  };

  for (const block of input.blocks) {
    const inside = inBlock(block);
    const size = inside.origin.length + inside.destination.length - 2;
    for (const side of SIDES) {
      const mine = inside[side];
      const facing = inside[side === "origin" ? "destination" : "origin"];
      const newcomers = free[side].flatMap((node) => {
        const weight = sharedWith(node, facing);
        return weight > 0 ? [{ node, weight }] : [];
      });
      if (mine.length < MAX_COURSES)
        for (const { node, weight } of newcomers)
          add("anadir", block, { in: [node] }, { size: size + 1, weight });
      for (const out of mine) {
        const stay = mine.filter((n) => n !== out);
        // What it covered has to stay covered, not only be named.
        const keeps = (now: readonly Node[]) =>
          facing.every(
            (n) =>
              coverage(
                n,
                now,
                side === "origin" ? now.length : facing.length,
              ) >=
              coverage(
                n,
                mine,
                side === "origin" ? mine.length : facing.length,
              ),
          );
        if (stay.length > 0 && keeps(stay))
          add("quitar", block, { out: [out] }, { size: size - 1 });
        for (const { node, weight } of newcomers)
          if (node.units !== out.units && keeps([...stay, node]))
            add("cambiar", block, { in: [node], out: [out] }, { size, weight });
      }
    }
    // Only one of several: a semester with nothing joined is no answer.
    if (input.blocks.length > 1)
      add("separar", block, {
        out: [...inside.origin, ...inside.destination],
      });
  }

  for (const block of input.blocks) twoIn(block);

  const seen = new Set<string>();
  const join = (
    own: readonly Node[],
    away: readonly Node[],
    evaluated?: EvaluatedBlock,
  ) => {
    const both = [...own, ...away];
    if (count(own, (n) => Number(!n.chosen)) > MAX_UNASKED) return;
    if (seen.has(setOf(both))) return;
    seen.add(setOf(both));
    add(
      "unir",
      null,
      { in: both },
      {
        size: both.length - 2,
        weight: count(own, (o) => sharedWith(o, away)),
        ...(evaluated ? { evaluated } : {}),
      },
    );
  };
  // First what an analysis read, so that it is not offered as if none had.
  const byId = new Map(
    [...free.origin, ...free.destination].map((n) => [n.id, n]),
  );
  for (const e of input.evaluated.toSorted((a, b) => byText(a.id, b.id))) {
    const own = e.originKeys.map((key) => byId.get(`origin:${key}`));
    const away = e.destinationKeys.map((key) => byId.get(`destination:${key}`));
    const known = (n: Node | undefined): n is Node => n?.chosen === true;
    if (own.every(known) && away.every(known)) join(own, away, e);
  }
  // For each own course, the best ones of each size: the rest of the
  // catalogue would only repeat the same with something worse.
  const answers = free.origin.map((o) => {
    const alike = new Map<bigint, number>();
    const all = best(free.destination, o).filter((d) => {
      const n = alike.get(d.units) ?? 0;
      alike.set(d.units, n + 1);
      return n < POOL_ALIKE;
    });
    return { o, all };
  });
  for (const d of new Set(answers.flatMap(({ all }) => all))) {
    const partners = best(free.origin, d).slice(0, PARTNERS);
    for (const [i, o] of partners.entries()) {
      join([o], [d]);
      for (const [j, second] of partners.entries()) {
        if (j <= i) continue;
        join([o, second], [d]);
        for (const third of partners.slice(j + 1))
          join([o, second, third], [d]);
      }
    }
  }
  for (const { o, all } of answers) {
    const partners = all.slice(0, 2 * PARTNERS);
    for (const [i, d] of partners.entries())
      for (const [j, second] of partners.entries()) {
        if (j <= i) continue;
        join([o], [d, second]);
        for (const third of partners.slice(j + 1, PARTNERS))
          join([o], [d, second, third]);
      }
  }
  return steps;
}

/**
 * The steps that are combined: the closest effects first, and inside each one
 * the best, with other courses while there are any.
 */
function poolOf(steps: readonly Step[], start: bigint, limit: number): Step[] {
  const alike = new Map<string, Step[]>();
  for (const step of steps) {
    const key = `${step.way} ${step.delta}`;
    const list = alike.get(key);
    if (list) list.push(step);
    else alike.set(key, [step]);
  }
  const groups = [...alike]
    .map(([key, list]) => {
      const sorted = list.sort(byStep);
      const apart: Step[] = [];
      for (const s of sorted) {
        if (apart.length === POOL_ALIKE) break;
        if (apart.every((x) => compatible(x, s))) apart.push(s);
      }
      return {
        key,
        left: absolute(start + (list[0]?.delta ?? 0n)),
        list: [...new Set([...apart, ...sorted.slice(0, POOL_ALIKE)])],
      };
    })
    .sort(
      (a, b) =>
        (a.left < b.left ? -1 : Number(a.left > b.left)) ||
        byText(a.key, b.key),
    );
  const pool: Step[] = [];
  for (let round = 0; round < POOL_ALIKE; round++)
    for (const { list } of groups) {
      const step = list[round];
      if (step && pool.length < limit) pool.push(step);
    }
  return pool;
}

/** What the student would do. Several additions to one match are one. */
function changesOf(
  steps: readonly Step[],
  input: CreditBalanceInput,
  read: SubjectReader,
): BalanceChange[] {
  const own = new Map(input.originEditions.map((e) => [e.courseId, e]));
  const away = new Map(input.destinationEditions.map((e) => [e.courseId, e]));
  const groups: Step[][] = [];
  for (const step of steps.toSorted((a, b) => byText(a.id, b.id))) {
    const same = groups.find((g) => step.block && g[0]?.block === step.block);
    if (same) same.push(step);
    else groups.push([step]);
  }
  return groups.flatMap((group) => {
    const [first] = group;
    if (!first) return [];
    const { block, evaluated } = first;
    const kind = group.every((s) => s.kind === first.kind)
      ? first.kind
      : "rehacer";
    const sides = (of: (side: BalanceSide) => readonly SemesterCourse[]) => ({
      origin: of("origin").toSorted(byKey),
      destination: of("destination").toSorted(byKey),
    });
    const moved = (which: "in" | "out") =>
      sides((side) =>
        group.flatMap((s) =>
          s[which].filter((n) => n.side === side).map((n) => n.course),
        ),
      );
    const [added, out] = [moved("in"), moved("out")];
    const after = sides((side) => [
      ...(block?.[side] ?? []).filter(
        (c) => !out[side].some((x) => x.key === c.key),
      ),
      ...added[side],
    ]);
    const words = after.origin.flatMap((o) =>
      after.destination.flatMap((d) => {
        const [mine, theirs] = [own.get(o.key), away.get(d.key)];
        return mine &&
          theirs &&
          (added.origin.includes(o) || added.destination.includes(d))
          ? read.between(theirs, mine, "origen").found
          : [];
      }),
    );
    return [
      {
        kind,
        blockId: block?.id ?? null,
        in: added,
        out,
        after,
        evaluated: evaluated && {
          blockId: evaluated.id,
          status: evaluated.status,
        },
        words: wordsToShow(words),
      },
    ];
  });
}

/** Added up from the courses themselves, not from the effect of each step. */
function loadAfter(
  blocks: readonly BalanceBlock[],
  changes: readonly BalanceChange[],
): Load {
  const side = (of: BalanceSide) =>
    amountOf([
      ...blocks
        .filter((b) => !changes.some((c) => c.blockId === b.id))
        .flatMap((b) => b[of]),
      ...changes.flatMap((c) => c.after[of]),
    ]);
  return { origin: side("origin"), destination: side("destination") };
}

/** Own courses that what a change joins names, and is not about. */
function partlyIn(
  { in: added, after }: BalanceChange,
  input: CreditBalanceInput,
  read: SubjectReader,
): SemesterCourse[] {
  const own = new Map(input.originEditions.map((e) => [e.courseId, e]));
  const away = new Map(input.destinationEditions.map((e) => [e.courseId, e]));
  const among = after.origin.length;
  const commonOf = (o: SemesterCourse, d: SemesterCourse) => {
    const [mine, theirs] = [own.get(o.key), away.get(d.key)];
    return mine && theirs ? read.between(theirs, mine, "origen") : undefined;
  };
  const about = (o: SemesterCourse, d: SemesterCourse) =>
    isAbout(commonOf(o, d), roomOf(o, d, among));
  const loose = added.destination.filter(
    (d) => !after.origin.some((o) => about(o, d)),
  );
  return after.origin.filter(
    (o) =>
      (added.origin.includes(o) &&
        !after.destination.some((d) => about(o, d))) ||
      loose.some((d) => commonOf(o, d)?.found.length),
  );
}

const titlesOf = (items: readonly SemesterCourse[]) => [
  ...new Set(items.map((c) => c.title)),
];

function doubtsOf(
  input: CreditBalanceInput,
  changes: readonly BalanceChange[],
  minimum: readonly MinimumLoad[],
  before: MinimumLoad[],
  read: SubjectReader,
): BalanceDoubt[] {
  const doubts: BalanceDoubt[] = [];
  const named = (
    code:
      | "sale_tuya"
      | "no_elegida"
      | "pierde_evaluacion"
      | "periodo_desconocido"
      | "anual"
      | "comun_en_parte",
    items: readonly SemesterCourse[],
  ) => {
    if (items.length > 0) doubts.push({ code, courses: titlesOf(items) });
  };
  const own = changes.flatMap((c) => c.in.origin);
  named(
    "sale_tuya",
    changes.flatMap((c) => c.out.origin),
  );
  named(
    "no_elegida",
    own.filter((c) => !input.chosen.has(c.key)),
  );
  if (
    changes.some(
      (c) => !c.evaluated && c.in.origin.length + c.in.destination.length > 0,
    )
  )
    doubts.push({ code: "sin_evaluar" });
  named(
    "comun_en_parte",
    changes.flatMap((c) => (c.evaluated ? [] : partlyIn(c, input, read))),
  );
  named(
    "pierde_evaluacion",
    input.blocks
      .filter(
        (b) =>
          b.evaluated &&
          changes.some((c) => c.blockId === b.id && c.kind !== "separar"),
      )
      .flatMap((b) => b.origin),
  );
  for (const { evaluated } of changes)
    for (const d of input.evaluated.find((e) => e.id === evaluated?.blockId)
      ?.doubts ?? [])
      doubts.push({ code: "analisis", ...d });
  for (const { kind, after } of changes)
    if (
      (kind === "unir" || kind === "anadir" || kind === "rehacer") &&
      after.origin.length + after.destination.length > 2
    )
      doubts.push({
        code: "va_entera",
        origin: titlesOf(after.origin),
        destination: titlesOf(after.destination),
      });
  for (const load of minimum)
    if (load.verdict !== "cumple")
      doubts.push({ code: "minimo", load, before });
  if (input.mobilityPeriod.startsWith("S")) {
    named(
      "periodo_desconocido",
      own.filter((c) => c.period === "desconocido"),
    );
    named(
      "anual",
      own.filter((c) => c.period === "anual"),
    );
  }
  const added = new Set(
    changes.flatMap((c) => c.in.destination.map((d) => d.key)),
  );
  const { candidates } = applyGuideRules({
    ...input,
    destinationEditions: input.destinationEditions
      .filter((e) => added.has(e.courseId))
      .sort((a, b) => byText(a.courseId, b.courseId)),
  });
  for (const doubt of guideDoubts(input, null, candidates))
    if ("courses" in doubt || doubt.code === "tu_periodo_desconocido")
      doubts.push(doubt);
    else if (doubt.code === "norma") doubts.push(doubt);
  return doubts;
}

export type BlockSplit =
  /** As small as it can be, or nothing says how to make it smaller. */
  | { kind: "minima" }
  | { kind: "sin_tema"; courses: SemesterCourse[] }
  | {
      kind: "reparto";
      groups: (Match & {
        /** Own courses that the others name and are not about. */
        partly: SemesterCourse[];
      })[];
    };

/**
 * A match in smaller ones, each with courses that have a subject in common.
 * If every part can be about the same, as many of those as there can be; if
 * not, as many as there can be with what they only name, which is said. So
 * there may be fewer than those that name each other would allow.
 * It starts from as many pairs as can be made at once (a maximum matching)
 * and each course that is left goes with one of them, so every part is one
 * for one, one for several or several for one. The totals do not change.
 */
export function splitBlock(
  block: Pick<SemesterBlock, "origin" | "destination">,
  input: Pick<CreditBalanceInput, "originEditions" | "destinationEditions">,
  read: SubjectReader,
): BlockSplit {
  const origin = [...block.origin].sort(byKey);
  const destination = [...block.destination].sort(byKey);
  if (origin.length < 2 || destination.length < 2) return { kind: "minima" };
  const own = new Map(input.originEditions.map((e) => [e.courseId, e]));
  const away = new Map(input.destinationEditions.map((e) => [e.courseId, e]));
  const common = new Map(
    origin.map((o) => [
      o,
      new Map(
        destination.map((d) => {
          const [mine, theirs] = [own.get(o.key), away.get(d.key)];
          return [
            d,
            mine && theirs ? read.between(theirs, mine, "origen") : undefined,
          ];
        }),
      ),
    ]),
  );
  const about = (o: SemesterCourse, d: SemesterCourse, among: number) =>
    isAbout(common.get(o)?.get(d), roomOf(o, d, among));
  const mentions = (o: SemesterCourse, d: SemesterCourse) =>
    weightOf(common.get(o)?.get(d)?.found ?? []);
  const alone = [
    ...origin.filter((o) => !destination.some((d) => mentions(o, d) > 0)),
    ...destination.filter((d) => !origin.some((o) => mentions(o, d) > 0)),
  ];
  if (alone.length > 0) return { kind: "sin_tema", courses: alone };

  const partlyOf = (g: Match) => {
    const among = g.origin.length;
    const loose = g.destination.filter(
      (d) => !g.origin.some((o) => about(o, d, among)),
    );
    return g.origin.filter(
      (o) =>
        !g.destination.some((d) => about(o, d, among)) ||
        loose.some((d) => mentions(o, d) > 0),
    );
  };
  const splits = [
    // Only with what is about the same. With two own courses there is room
    // for one that is half about each.
    matchesOf(
      origin,
      destination,
      (o, d) => (about(o, d, 1) ? mentions(o, d) : 0),
      (o, d) => (about(o, d, 2) ? mentions(o, d) : 0),
    ),
    // Then also with what they only name, which goes last and is said.
    matchesOf(
      origin,
      destination,
      (o, d) =>
        mentions(o, d) && mentions(o, d) + (about(o, d, 1) ? PREFERRED : 0),
      mentions,
    ),
  ].map((groups) => groups.map((g) => ({ ...g, partly: partlyOf(g) })));
  const groups = splits.find(
    (split, i) =>
      split.length > 1 &&
      (i > 0 ||
        (split.every((g) => g.partly.length === 0) &&
          count(split, (g) => g.origin.length + g.destination.length) ===
            origin.length + destination.length)),
  );
  return groups ? { kind: "reparto", groups } : { kind: "minima" };
}

type Match = { origin: SemesterCourse[]; destination: SemesterCourse[] };

function matchesOf(
  origin: readonly SemesterCourse[],
  destination: readonly SemesterCourse[],
  weight: (o: SemesterCourse, d: SemesterCourse) => number,
  beside: (o: SemesterCourse, d: SemesterCourse) => number,
): Match[] {
  const mate = new Map<SemesterCourse, SemesterCourse>();
  const pair = (o: SemesterCourse, tried: Set<SemesterCourse>): boolean => {
    for (const d of destination
      .filter((x) => weight(o, x) > 0)
      .sort((a, b) => weight(o, b) - weight(o, a) || byKey(a, b))) {
      if (tried.has(d)) continue;
      tried.add(d);
      const held = mate.get(d);
      if (held && !pair(held, tried)) continue;
      mate.set(d, o);
      return true;
    }
    return false;
  };
  for (const o of origin) pair(o, new Set());
  const groups: Match[] = [...mate].map(([d, o]) => ({
    origin: [o],
    destination: [d],
  }));
  const place = (
    side: BalanceSide,
    course: SemesterCourse,
    of: (group: Match) => number,
  ) => {
    const facing = side === "origin" ? "destination" : "origin";
    const lack = (g: Match) => hasUnits(g[facing]) - hasUnits(g[side]);
    // Where its credits are most needed, among those it has something with.
    const [best] = groups
      // Several of one side for several of the other could be split again.
      .filter((g) => g[facing].length === 1 && of(g) > 0)
      .sort((a, b) => {
        const [x, y] = [lack(a), lack(b)];
        return (
          (x > y ? -1 : Number(x < y)) ||
          of(b) - of(a) ||
          byText(a[facing][0]?.key ?? "", b[facing][0]?.key ?? "")
        );
      });
    best?.[side].push(course);
  };
  const matched = new Set(mate.values());
  for (const o of origin)
    if (!matched.has(o))
      place("origin", o, ({ destination: [d] }) => (d ? beside(o, d) : 0));
  for (const d of destination)
    if (!mate.has(d))
      place("destination", d, ({ origin: [o] }) => (o ? beside(o, d) : 0));
  return groups.sort((a, b) =>
    byText(a.origin[0]?.key ?? "", b.origin[0]?.key ?? ""),
  );
}

/** Zero for credits that cannot be read: they only decide a tie. */
const hasUnits = (items: readonly SemesterCourse[]) =>
  items.every(hasRepresentableCredits)
    ? parseExactDecimalUnits(sumExactCredits(items.map((i) => i.creditsValue)))
    : 0n;
