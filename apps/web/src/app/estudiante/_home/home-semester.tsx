import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../components/ui/button";
import { planHref } from "../plan/_plan/join";
import { AnalyzedAt } from "./analyzed-at";
import {
  type Balance,
  balanceFor,
  type CourseSegment,
  type SegmentKind,
} from "./destinations";
import { formatCredits } from "./hero";
import { Icon } from "./icons";
import {
  type CellView,
  type MatrixRowView,
  type MatrixView,
  matrixView,
} from "./matrix";
import { formatCourseList } from "./missing-guides";
import type { StudentHome } from "./types";
import { BLOCK_TITLE, BUTTON, CARD, HEADER_LINK } from "./ui";

const listFormat = new Intl.ListFormat("es", {
  style: "long",
  type: "conjunction",
});

/** Colour of each status in the ring and its legend; the words are beside it. */
const SEGMENT_COLOR: Record<SegmentKind, string> = {
  recomendada: "var(--accent-text)",
  condicional: "var(--fit-partial)",
  sin_evaluar: "var(--fit-rest)",
  sin_cubrir: "var(--fit-rest)",
};
const SEGMENT_ORDER = Object.keys(SEGMENT_COLOR) as SegmentKind[];

const RADIUS = 52;
const LENGTH = 2 * Math.PI * RADIUS;
const GAP = 7;

/**
 * One arc per course, as wide as its origin credits, grouped by status. The
 * circles keep the order of the courses in the page, whatever their place in
 * the ring: moving a node would cut its transition to the next destination.
 */
function Ring({
  courses,
  rowOf,
}: {
  courses: CourseSegment[];
  rowOf: Map<string, number>;
}) {
  const total = courses.reduce((sum, c) => sum + c.weight, 0);
  const sorted = courses.toSorted(
    (a, b) => SEGMENT_ORDER.indexOf(a.kind) - SEGMENT_ORDER.indexOf(b.kind),
  );
  const offsets = new Map<string, number>();
  let start = 0;
  for (const c of sorted) {
    offsets.set(c.courseId, -start);
    start += (c.weight / total) * LENGTH;
  }
  return (
    <svg viewBox="0 0 124 124" aria-hidden="true" className="size-full">
      {courses.map((c) => {
        const arc = (c.weight / total) * LENGTH;
        const visible = courses.length > 1 ? Math.max(arc - GAP, 1) : arc;
        return (
          <circle
            key={c.courseId}
            className="home-arc"
            data-link-row={rowOf.get(c.courseId)}
            cx="62"
            cy="62"
            r={RADIUS}
            fill="none"
            strokeDasharray={`${visible} ${LENGTH - visible}`}
            strokeDashoffset={offsets.get(c.courseId)}
            transform="rotate(-90 62 62)"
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
  rowOf,
}: {
  balance: Extract<Balance, { kind: "resultado" }>;
  system: string;
  rowOf: Map<string, number>;
}) {
  const t = await getTranslations("StudentHomeDestinations");
  const creditsOf = (kind: SegmentKind) =>
    balance.segments.find((s) => s.kind === kind)?.credits ?? "0";
  // Without evaluation there is no recommended figure to put in the centre.
  const centre = balance.partial ? "sin_evaluar" : "recomendada";
  return (
    <div className="flex flex-col items-center gap-3 @max-[600px]/home:hidden">
      <div className="relative size-[132px]">
        <Ring courses={balance.courses} rowOf={rowOf} />
        <p className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-display text-[32px] leading-[1.15] font-bold text-foreground [font-variant-numeric:lining-nums_tabular-nums]">
            {formatCredits(creditsOf(centre))}
          </span>{" "}
          <span className="font-data text-xs text-muted-foreground">
            {t("ringTotal", { total: formatCredits(balance.origin), system })}
          </span>
        </p>
      </div>
      <ul
        aria-label={t("legendLabel")}
        className="flex w-full flex-col text-xs"
      >
        {balance.segments.map((s) => (
          <li key={s.kind}>
            <button
              type="button"
              data-link-status={s.kind}
              aria-pressed="false"
              className="flex min-h-11 w-full cursor-pointer items-center gap-1.5 rounded-sm px-1.5 text-left text-muted-foreground hover:bg-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-accent-soft aria-pressed:font-semibold aria-pressed:text-accent-text md:pointer-fine:min-h-7"
            >
              <span
                aria-hidden="true"
                data-swatch=""
                className="size-2 shrink-0 rounded-full"
                style={{ background: SEGMENT_COLOR[s.kind] }}
              />
              <span className="flex-1">
                {t("courseStatus", { value: s.kind })}
              </span>
              <span className="font-data font-semibold text-foreground">
                {formatCredits(s.credits)}
                <span className="sr-only">
                  {" "}
                  {t("legendCourses", {
                    system,
                    courses: listFormat.format(
                      balance.courses
                        .filter((c) => c.kind === s.kind)
                        .map((c) => c.title),
                    ),
                  })}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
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
      case "plan_desconocido":
        return {
          text: t("plan_desconocido"),
          cta: t("editProfile"),
          href: "/estudiante/contexto",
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
      case "sistemas_distintos":
        return {
          text: t(balance.kind, { destination: balance.destination }),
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

/**
 * One origin course in the destination in focus: a link to its evidence,
 * which on a phone opens in the bottom sheet (`data-sheet`).
 */
async function Course({
  row,
  cell,
  index,
  kind,
  inStep,
}: {
  row: MatrixRowView;
  cell: CellView;
  index: number;
  kind: SegmentKind | undefined;
  /** The next step already asks for this one: it is not asked for twice. */
  inStep: boolean;
}) {
  const t = await getTranslations("StudentHomeDestinations");
  const tMatrix = await getTranslations("StudentHomeMatrix");
  const credits = (value: string | null | undefined) =>
    value ? formatCredits(value) : null;
  const origin = credits(row.credits);
  const destination = credits(cell.block?.credits);
  const destinationSystem = cell.block?.system ?? "";
  const sameSystem = destinationSystem === row.system;
  const recommended = cell.status === "recomendada";
  // Beyond what is recommended, the row says its status and what to do.
  const action = inStep
    ? null
    : cell.status === "condicional"
      ? "review"
      : cell.status === "sin_cubrir"
        ? "search"
        : null;
  const status = tMatrix("status", { value: cell.status });
  const detail = [
    recommended ? null : status,
    cell.block?.needsReview ? tMatrix("review") : null,
    cell.block?.titles.join(" + "),
    cell.block && cell.block.siblingTitles.length > 0
      ? t("sharedWith", {
          courses: listFormat.format(cell.block.siblingTitles),
        })
      : null,
  ].filter(Boolean);
  return (
    <li
      data-link-row={index}
      data-course-status={kind}
      className="home-course flex border-t first:border-t-0"
    >
      <Link
        href={`${cell.href}#evidencia`}
        data-select=""
        data-sheet=""
        aria-current={cell.selected ? "true" : undefined}
        className="group flex min-h-[52px] w-full items-center gap-[11px] rounded-sm py-2 leading-[1.3] focus-visible:outline-2 focus-visible:outline-ring data-[pending-on]:bg-soft"
      >
        <span
          aria-hidden="true"
          className={`flex size-[22px] shrink-0 items-center justify-center rounded-full ${recommended ? "bg-accent-text text-on-action" : "border-[1.5px] border-border-strong text-muted-foreground"}`}
        >
          {recommended ? (
            <Icon name="check" size={13} strokeWidth={2.6} />
          ) : cell.status === "sin_cubrir" || cell.status === "sin_analisis" ? (
            <Icon name="plus" size={13} strokeWidth={2.2} />
          ) : (
            <span className="text-xs leading-none font-semibold">?</span>
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-semibold wrap-break-word text-foreground underline-offset-[3px] group-hover:underline">
            {row.title}
          </span>
          {recommended ? <span className="sr-only">{status}</span> : null}
          <span className="line-clamp-2 text-xs text-muted-foreground">
            {detail.join(" · ")}
          </span>
        </span>
        {action ? (
          <span className="shrink-0 text-xs font-semibold text-accent-text">
            {t(action)}
          </span>
        ) : null}
        {origin ? (
          <>
            {action ? null : (
              <span
                aria-hidden="true"
                className="shrink-0 font-data text-xs text-muted-foreground"
              >
                {cell.block && cell.block.siblingTitles.length > 0
                  ? t("sharedBlock", { index: cell.block.index })
                  : destination
                    ? t("coursePair", {
                        origin: sameSystem ? origin : `${origin} ${row.system}`,
                        destination: sameSystem
                          ? destination
                          : `${destination} ${destinationSystem}`,
                      })
                    : t("courseCredits", {
                        credits: origin,
                        system: row.system ?? "",
                      })}
              </span>
            )}
            <span className="sr-only">
              {t("coursePairSr", {
                origin,
                destination:
                  destination ??
                  (cell.block?.mixedSystems
                    ? "mixed"
                    : cell.block
                      ? "unknown"
                      : "none"),
                system: row.system ?? "",
                destinationSystem,
              })}
            </span>
          </>
        ) : null}
      </Link>
    </li>
  );
}

async function Courses({
  view,
  destination,
  kindOf,
  stepCourse,
}: {
  view: MatrixView;
  destination: string;
  kindOf: Map<string, SegmentKind>;
  stepCourse: string | null;
}) {
  const t = await getTranslations("StudentHomeDestinations");
  const column = view.columns.findIndex((c) => c.current);
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <ol
        aria-label={t("coursesLabel", { destination })}
        className="grid min-w-0 grow @min-[600px]/home:auto-rows-fr grid-cols-[minmax(0,1fr)]"
      >
        {view.rows.map((row, index) => {
          const cell = row.cells[column];
          return cell ? (
            <Course
              key={row.courseId}
              row={row}
              cell={cell}
              index={index}
              kind={kindOf.get(row.courseId)}
              inStep={row.courseId === stepCourse}
            />
          ) : null;
        })}
      </ol>
    </div>
  );
}

/**
 * «Tu semestre en …» (M6-24): the credits of the destination in focus and its
 * courses, each with its own status and a way to its evidence. Conditional,
 * not evaluated and uncovered are never merged.
 */
export async function HomeSemester({
  home,
  now,
  className = "",
}: {
  home: StudentHome;
  now: Date;
  className?: string;
}) {
  const balance = balanceFor(home);
  if (home.state !== "en_marcha" || !balance) return null;
  const t = await getTranslations("StudentHomeDestinations");
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  const system = focus?.totals?.system || home.origin?.creditsSystem || "";
  const result = balance.kind === "resultado" ? balance : null;
  const view = matrixView(home);
  const step = home.nextStep;
  const rowOf = new Map(view.rows.map((row, index) => [row.courseId, index]));
  const kindOf = new Map(result?.courses.map((c) => [c.courseId, c.kind]));
  const analyzedAt = result ? focus?.analysis?.completedAt : null;
  return (
    <section
      aria-labelledby="balanza"
      className={`flex flex-col px-5 pt-[18px] pb-3 ${CARD} ${className}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="balanza" className={BLOCK_TITLE}>
          {t("title", {
            period: home.context?.period ?? "other",
            destination: balance.destination,
          })}
        </h2>
        {focus ? (
          <Link href={planHref(focus.institutionId)} className={HEADER_LINK}>
            {t("open")}
            <span className="sr-only">
              {" "}
              {t("openHint", { destination: balance.destination })}
            </span>
          </Link>
        ) : null}
      </div>
      {balance.kind === "resultado" ? null : (
        <div className="py-3">
          <NoBalance balance={balance} />
        </div>
      )}
      <div
        className={`mt-2.5 grow ${result && result.courses.length > 0 ? "grid items-center gap-[22px] *:last:h-full @min-[600px]/home:grid-cols-[132px_minmax(0,1fr)]" : "flex"}`}
      >
        {result && result.courses.length > 0 ? (
          <CreditRing balance={result} system={system} rowOf={rowOf} />
        ) : null}
        <Courses
          view={view}
          destination={balance.destination}
          kindOf={kindOf}
          stepCourse={
            "courseId" in step && step.destinationId === focus?.institutionId
              ? step.courseId
              : null
          }
        />
      </div>
      {result ? (
        <div className="mt-1 flex flex-col gap-1 border-t pt-2.5">
          {analyzedAt ? <AnalyzedAt at={analyzedAt} now={now} /> : null}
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
