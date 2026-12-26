import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../components/ui/button";
import { AnalyzedAt } from "./analyzed-at";
import {
  type Balance,
  balanceFor,
  type CourseSegment,
  formatBalanceCredits,
  type SegmentKind,
} from "./destinations";
import { formatCredits } from "./hero";
import {
  type CellView,
  type MatrixRowView,
  type MatrixView,
  matrixView,
} from "./matrix";
import { formatCourseList } from "./missing-guides";
import { ProposalMark, STATUS_TEXT, StatusIcon } from "./status-icon";
import type { StudentHome } from "./types";
import { BLOCK_TITLE, BUTTON, CARD, TEXT_LINK } from "./ui";

const listFormat = new Intl.ListFormat("es", {
  style: "long",
  type: "conjunction",
});

/** Colour of each status in the ring and its legend; the words are beside it. */
const SEGMENT_COLOR: Record<SegmentKind, string> = {
  recomendada: "var(--status-recommended-bar)",
  condicional: "var(--status-conditional-bar)",
  sin_evaluar: "var(--status-not-evaluated-bar)",
  sin_cubrir: "var(--brand-border)",
};
const SEGMENT_ORDER = Object.keys(SEGMENT_COLOR) as SegmentKind[];

const RADIUS = 56;
const LENGTH = 2 * Math.PI * RADIUS;
const GAP = 5;

/** One arc per course, as wide as its origin credits, grouped by status. */
function Ring({ courses }: { courses: CourseSegment[] }) {
  const total = courses.reduce((sum, c) => sum + c.weight, 0);
  const sorted = courses.toSorted(
    (a, b) => SEGMENT_ORDER.indexOf(a.kind) - SEGMENT_ORDER.indexOf(b.kind),
  );
  let start = 0;
  return (
    <svg viewBox="0 0 128 128" aria-hidden="true" className="size-full">
      {sorted.map((c) => {
        const arc = (c.weight / total) * LENGTH;
        const offset = -start;
        start += arc;
        const visible = courses.length > 1 ? Math.max(arc - GAP, 1) : arc;
        return (
          <circle
            key={c.courseId}
            cx="64"
            cy="64"
            r={RADIUS}
            fill="none"
            strokeWidth="11"
            strokeDasharray={`${visible} ${LENGTH - visible}`}
            strokeDashoffset={offset}
            transform="rotate(-90 64 64)"
            style={{ stroke: SEGMENT_COLOR[c.kind] }}
          />
        );
      })}
    </svg>
  );
}

async function CreditRing({
  balance,
  system,
}: {
  balance: Extract<Balance, { kind: "resultado" }>;
  system: string;
}) {
  const t = await getTranslations("StudentHomeDestinations");
  const creditsOf = (kind: SegmentKind) =>
    balance.segments.find((s) => s.kind === kind)?.credits ?? "0";
  // Without evaluation there is no recommended figure to put in the centre.
  const centre = balance.partial ? "sin_evaluar" : "recomendada";
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-4 @xl:w-44 @xl:shrink-0 @xl:flex-col @xl:items-start">
      <div className="relative size-36">
        <Ring courses={balance.courses} />
        <p className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-display text-[32px] leading-none font-semibold text-foreground [font-variant-numeric:lining-nums_tabular-nums]">
            {formatCredits(creditsOf(centre))}
          </span>{" "}
          <span className="font-data text-xs text-muted-foreground">
            {t("ringTotal", { total: formatCredits(balance.origin), system })}
          </span>
        </p>
      </div>
      <dl className="flex min-w-36 flex-1 flex-col gap-1.5 text-xs @xl:w-full @xl:flex-none">
        {balance.segments.map((s) => (
          <div key={s.kind} className="flex items-center gap-2">
            <dt className="flex flex-1 items-center gap-2 text-muted-foreground">
              <span
                aria-hidden="true"
                className="size-2.5 shrink-0 rounded-full"
                style={{ background: SEGMENT_COLOR[s.kind] }}
              />
              {t("courseStatus", { value: s.kind })}
            </dt>
            <dd className="font-data font-semibold text-foreground">
              {formatCredits(s.credits)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** What the destination in focus has instead of a balance, and how to go on. */
async function NoBalance({
  balance,
}: {
  balance: Exclude<Balance, { kind: "resultado" }>;
}) {
  const t = await getTranslations("StudentHomeDestinations");
  if (balance.kind === "analizando")
    return (
      <div role="status" className="flex flex-col gap-2.5">
        <div className="h-2.5 rounded-sm bg-stone motion-safe:animate-pulse" />
        <p className="text-sm text-muted-foreground">
          {t("analizando", { destination: balance.destination })}
        </p>
      </div>
    );
  const view = (() => {
    switch (balance.kind) {
      case "fuera_plan":
        return {
          text: t("fuera_plan"),
          cta: t("editSelection"),
          href: "/estudiante/asignaturas",
        };
      case "sin_guias":
        return {
          text: t("sin_guias", {
            courses: formatCourseList(balance.courses),
            count: balance.courses.length,
          }),
          cta: t("sin_compararCta"),
          href: balance.engineHref,
        };
      case "sin_comparar":
        return {
          text: t("sin_comparar", { destination: balance.destination }),
          cta: t("sin_compararCta"),
          href: balance.engineHref,
        };
      case "fallido":
        return {
          text: t("fallido", { destination: balance.destination }),
          cta: t("fallidoCta"),
          href: "/estudiante/analisis",
        };
      case "sin_analisis":
        return {
          text: t("sin_analisis", { coverage: balance.coverage }),
          cta: t("sin_analisisCta", { destination: balance.destination }),
          href: "/estudiante/analisis",
        };
    }
  })();
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="max-w-[60ch] text-sm text-pretty text-foreground">
        {view.text}
      </p>
      <Button
        asChild
        variant="outline"
        className={`h-auto text-left whitespace-normal ${BUTTON}`}
      >
        <Link href={view.href}>{view.cta}</Link>
      </Button>
    </div>
  );
}

async function CourseFlags({ block }: { block: CellView["block"] }) {
  if (!block || !(block.inProposal || block.needsReview || block.doubts > 0))
    return null;
  const t = await getTranslations("StudentHomeMatrix");
  return (
    <span className="col-span-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {block.inProposal ? (
        <span className="inline-flex items-center gap-1 font-medium text-accent-text">
          <ProposalMark />
          {t("inProposal")}
        </span>
      ) : null}
      {block.needsReview ? (
        <span className="font-medium text-status-needs-review">
          {t("review")}
        </span>
      ) : null}
      {block.doubts > 0 ? (
        <span className="text-status-conditional">
          {t("doubts", { count: block.doubts })}
        </span>
      ) : null}
    </span>
  );
}

/**
 * One origin course in the destination in focus: a link to its evidence,
 * which on a phone opens in the bottom sheet (`data-sheet`).
 */
async function Course({
  row,
  cell,
  index,
}: {
  row: MatrixRowView;
  cell: CellView;
  index: number;
}) {
  const t = await getTranslations("StudentHomeDestinations");
  const tMatrix = await getTranslations("StudentHomeMatrix");
  const credits = (value: string | null | undefined) =>
    value ? formatBalanceCredits(value) : null;
  const origin = credits(row.credits);
  const destination = credits(cell.block?.credits);
  return (
    <li
      data-link-row={index}
      className="border-t first:border-t-0 data-[hl]:bg-background"
    >
      <Link
        href={`${cell.href}#evidencia`}
        data-select=""
        data-sheet=""
        aria-current={cell.selected ? "true" : undefined}
        className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto] content-center items-start gap-x-4 gap-y-0.5 rounded-sm px-2 py-3 transition-colors hover:bg-background focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none data-[pending-on]:bg-background"
      >
        <span
          className={`col-start-2 row-start-1 inline-flex items-center gap-1.5 text-xs font-medium ${STATUS_TEXT[cell.status]}`}
        >
          <StatusIcon status={cell.status} />
          {tMatrix("status", { value: cell.status })}
        </span>
        <span className="col-start-1 row-start-1 text-sm font-semibold text-foreground">
          {row.title}
        </span>
        {cell.block ? (
          <span className="col-start-1 row-start-2 text-xs text-muted-foreground">
            {cell.block.titles.join(" + ")}
            {cell.block.siblingTitles.length > 0
              ? ` · ${tMatrix("cellBlock", {
                  index: cell.block.index,
                  courses: listFormat.format(cell.block.siblingTitles),
                })}`
              : null}
          </span>
        ) : null}
        {origin ? (
          <span className="col-start-2 row-start-2 text-right font-data text-xs text-muted-foreground">
            <span aria-hidden="true">
              {destination
                ? t("coursePair", { origin, destination })
                : t("courseCredits", {
                    credits: origin,
                    system: row.system ?? "",
                  })}
            </span>
            <span className="sr-only">
              {t("coursePairSr", {
                origin,
                destination: destination ?? (cell.block ? "unknown" : "none"),
                system: row.system ?? "",
              })}
            </span>
          </span>
        ) : null}
        <CourseFlags block={cell.block} />
      </Link>
    </li>
  );
}

async function Courses({
  view,
  destination,
}: {
  view: MatrixView;
  destination: string;
}) {
  const t = await getTranslations("StudentHomeDestinations");
  const column = view.columns.findIndex((c) => c.current);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <ol aria-label={t("coursesLabel", { destination })} className="-mx-2">
        {view.rows.map((row, index) => {
          const cell = row.cells[column];
          return cell ? (
            <Course key={row.courseId} row={row} cell={cell} index={index} />
          ) : null;
        })}
      </ol>
      {view.rows.some((row) => row.cells[column]?.block) ? (
        <p className="text-xs text-muted-foreground">{t("coursesHint")}</p>
      ) : null}
    </div>
  );
}

/** Exact credits on each side and how old the analysis is. */
async function Totals({
  balance,
}: {
  balance: Extract<Balance, { kind: "resultado" }>;
}) {
  const t = await getTranslations("StudentHomeDestinations");
  const items = [
    ["origin", formatBalanceCredits(balance.origin)],
    ["destinationCredits", formatBalanceCredits(balance.destinationCredits)],
    [
      "difference",
      t("differenceValue", {
        sign: balance.difference.sign,
        value: formatBalanceCredits(balance.difference.value),
      }),
    ],
  ] as const;
  return (
    <dl className="flex flex-wrap gap-x-5 gap-y-1 font-data text-xs text-muted-foreground">
      {items.map(([key, value]) => (
        <div key={key} className="flex gap-1.5">
          <dt>{t(key)}</dt>
          <dd className="font-semibold text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * «Tu semestre en …» (M6-19): the credits of the destination in focus and its
 * courses, each with its own status and a way to its evidence. Conditional,
 * not evaluated and uncovered are never merged.
 */
export async function HomeSemester({
  home,
  now,
}: {
  home: StudentHome;
  now: Date;
}) {
  const balance = balanceFor(home);
  if (home.state !== "en_marcha" || !balance) return null;
  const t = await getTranslations("StudentHomeDestinations");
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  const system = focus?.totals?.system || home.origin?.creditsSystem || "";
  const result = balance.kind === "resultado" ? balance : null;
  const analyzedAt = result ? focus?.analysis?.completedAt : null;
  return (
    <section
      aria-labelledby="balanza"
      className={`@container flex flex-col gap-5 p-5 sm:p-6 ${CARD}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h2 id="balanza" className={BLOCK_TITLE}>
          {t("title", {
            period: home.context?.period ?? "other",
            destination: balance.destination,
          })}
        </h2>
        {focus?.analysis ? (
          <Link
            href={`/estudiante/analisis/${focus.analysis.id}`}
            className={TEXT_LINK}
          >
            {t("openAnalysis")}
          </Link>
        ) : null}
      </div>
      {balance.kind === "resultado" ? null : <NoBalance balance={balance} />}
      <div className="flex flex-col gap-x-8 gap-y-5 @xl:flex-row">
        {result && result.courses.length > 0 ? (
          <CreditRing balance={result} system={system} />
        ) : null}
        <Courses view={matrixView(home)} destination={balance.destination} />
      </div>
      {result ? (
        <div className="flex flex-col gap-2 border-t pt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1">
            <Totals balance={result} />
            {analyzedAt ? <AnalyzedAt at={analyzedAt} now={now} /> : null}
          </div>
          {result.partial ? (
            <p className="text-xs text-pretty text-muted-foreground">
              {t("partialNote")}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
