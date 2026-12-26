import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { CSSProperties } from "react";
import { Button } from "../../../components/ui/button";
import { AnalyzedAt } from "./analyzed-at";
import {
  type Balance,
  balanceFor,
  type CourseSegment,
  type DestinationTab,
  destinationTabs,
  formatBalanceCredits,
  type SegmentKind,
} from "./destinations";
import { formatCredits } from "./hero";
import { formatCourseList } from "./missing-guides";
import { STATUS_TEXT, StatusIcon, TabBookmark } from "./status-icon";
import type { Decimal, StudentHome } from "./types";

const ANALYSIS_HREF = "/estudiante/analisis";

/** Fill of each segment (canvas Main): solid, hatched or dashed outline. */
const SEGMENT_FILL: Record<SegmentKind, CSSProperties> = {
  recomendada: { background: "var(--status-recommended-bar)" },
  condicional: { background: "var(--status-conditional-bar)" },
  sin_evaluar: {
    border: "1px solid var(--status-not-evaluated-bar)",
    background:
      "repeating-linear-gradient(135deg, var(--status-not-evaluated-bar) 0 1.5px, transparent 1.5px 5px)",
  },
  sin_cubrir: { border: "1px dashed var(--status-not-evaluated-bar)" },
};

const linkClass =
  "rounded-sm text-[13px] font-medium text-accent-text underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

async function Tab({ tab }: { tab: DestinationTab }) {
  const t = await getTranslations("StudentHomeDestinations");
  const m = tab.metric;
  return (
    <li className="relative z-10 flex shrink-0">
      <Link
        href={tab.href}
        scroll={false}
        data-select=""
        aria-current={tab.current ? "true" : undefined}
        className="flex min-h-11 items-center gap-2 rounded-t-[10px] whitespace-nowrap border border-transparent px-4 text-[14.5px] text-muted-foreground transition-colors hover:text-foreground data-[pending-on]:bg-surface/70 data-[pending-on]:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-[current=true]:border-border aria-[current=true]:border-b-surface aria-[current=true]:bg-surface aria-[current=true]:font-semibold aria-[current=true]:text-foreground"
      >
        <TabBookmark on={tab.current} />
        <span>{tab.name}</span>
        {m.kind === "resultado" ? (
          <>
            <span
              aria-hidden="true"
              className={`font-data text-xs font-normal [font-variant-numeric:tabular-nums] ${m.review ? "text-status-needs-review" : "text-muted-foreground"}`}
            >
              {t("metricResultado", {
                recommended: formatCredits(m.recommended),
                total: formatCredits(m.total),
                review: String(m.review),
              })}
            </span>
            <span className="sr-only">
              {t("metricResultadoSr", {
                recommended: formatCredits(m.recommended),
                total: formatCredits(m.total),
                review: String(m.review),
              })}
            </span>
          </>
        ) : (
          <span className="font-data text-xs font-normal text-muted-foreground">
            {t(`metric_${m.kind}`)}
          </span>
        )}
      </Link>
    </li>
  );
}

function segmentStyle(kind: SegmentKind): CSSProperties {
  return SEGMENT_FILL[kind];
}

/** Ticks over the bar (canvas Main): 0 … total, evenly spaced. */
async function Ticks({ ticks, system }: { ticks: string[]; system: string }) {
  const t = await getTranslations("StudentHomeDestinations");
  if (ticks.length === 0) return null;
  return (
    <div
      aria-hidden="true"
      className="hidden justify-between font-data text-xs text-muted-foreground [font-variant-numeric:tabular-nums] sm:flex"
    >
      {ticks.map((tick, i) =>
        i === ticks.length - 1 ? (
          <span key={tick}>{t("lastTick", { value: tick, system })}</span>
        ) : (
          <span key={tick}>{tick}</span>
        ),
      )}
    </div>
  );
}

/**
 * One column per origin course (canvas Main): its piece of the bar, its
 * status, its title and the credits on each side. On phones the bar stays
 * whole on top and the courses become a list with a swatch.
 */
async function CourseBalance({
  courses,
  ticks,
  system,
  destination,
  rowOf,
}: {
  courses: CourseSegment[];
  ticks: string[];
  system: string;
  destination: string;
  /** Row of each course in the matrix, to mark the same course in both. */
  rowOf: Map<string, number>;
}) {
  const t = await getTranslations("StudentHomeDestinations");
  const credits = (value: Decimal | null) =>
    value ? formatBalanceCredits(value) : "—";
  return (
    <div className="flex flex-col gap-1.5">
      <Ticks ticks={ticks} system={system} />
      <div aria-hidden="true" className="flex h-2.5 gap-1 sm:hidden">
        {courses.map((c) => (
          <div
            key={c.courseId}
            className="box-border min-w-0 rounded-[3px]"
            style={{ flex: `${c.weight} 1 0px`, ...segmentStyle(c.kind) }}
          />
        ))}
      </div>
      <ol
        aria-label={t("coursesLabel", { destination })}
        className="mt-2 flex flex-col gap-2.5 sm:mt-0 sm:flex-row sm:gap-1"
      >
        {courses.map((c) => (
          <li
            key={c.courseId}
            data-link-row={rowOf.get(c.courseId)}
            style={{ "--w": c.weight } as CSSProperties}
            className="home-course flex min-w-0 items-start gap-2.5 sm:[flex:var(--w)_1_0px] sm:flex-col sm:gap-2"
          >
            <span
              aria-hidden="true"
              className="mt-1 box-border size-3 shrink-0 rounded-[3px] sm:mt-0 sm:h-2.5 sm:w-full"
              style={segmentStyle(c.kind)}
            />
            <span className="flex min-w-0 flex-col gap-1">
              <span
                className={`flex items-center gap-[5px] text-xs font-medium ${STATUS_TEXT[c.kind]}`}
              >
                <StatusIcon status={c.kind} />
                <span className="truncate">
                  {t("courseStatus", { value: c.kind })}
                </span>
              </span>
              <span className="text-[13px] leading-[1.3] font-medium text-foreground">
                {c.title}
              </span>
              <span className="font-data text-xs text-muted-foreground [font-variant-numeric:tabular-nums]">
                <span aria-hidden="true">
                  {t("coursePair", {
                    origin: credits(c.origin),
                    destination: credits(c.destination),
                  })}
                  {c.sharedBlock ? (
                    <>
                      {" · "}
                      <span className="whitespace-nowrap">
                        {t("sharedBlock", { index: c.sharedBlock })}
                      </span>
                    </>
                  ) : null}
                </span>
                <span className="sr-only">
                  {t("coursePairSr", {
                    origin: credits(c.origin),
                    destination: c.destination
                      ? credits(c.destination)
                      : "none",
                    system,
                  })}
                  {c.sharedBlock
                    ? `, ${t("sharedBlock", { index: c.sharedBlock })}`
                    : null}
                </span>
              </span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

async function BalanceBody({
  balance,
  system,
  rowOf,
}: {
  balance: Balance;
  system: string;
  rowOf: Map<string, number>;
}) {
  const t = await getTranslations("StudentHomeDestinations");
  switch (balance.kind) {
    case "resultado":
      return (
        <div className="flex flex-col gap-2.5">
          <CourseBalance
            courses={balance.courses}
            ticks={balance.ticks}
            system={system}
            destination={balance.destination}
            rowOf={rowOf}
          />
          {balance.partial ? (
            <p className="text-[13px] text-muted-foreground">
              {t("partialNote")}
            </p>
          ) : null}
        </div>
      );
    case "analizando":
      return (
        <div role="status" className="flex flex-col gap-2.5">
          <div className="h-3 rounded-md bg-stone motion-safe:animate-pulse" />
          <p className="text-[13px] text-muted-foreground">
            {t("analizando", { destination: balance.destination })}
          </p>
        </div>
      );
    case "fuera_plan":
      return (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-[60ch] text-sm text-pretty text-ink-2">
            {t("fuera_plan")}
          </p>
          <Button
            asChild
            variant="outline"
            className="min-h-10 rounded-md px-4"
          >
            <Link href="/estudiante/asignaturas">{t("editSelection")}</Link>
          </Button>
        </div>
      );
    case "sin_guias":
      return (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-[60ch] text-sm text-pretty text-ink-2">
            {t("sin_guias", {
              courses: formatCourseList(balance.courses),
              count: balance.courses.length,
            })}
          </p>
          <Button
            asChild
            variant="outline"
            className="min-h-10 rounded-md px-4"
          >
            <Link href={balance.engineHref}>{t("sin_compararCta")}</Link>
          </Button>
        </div>
      );
    case "sin_comparar":
      return (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-[60ch] text-sm text-pretty text-ink-2">
            {t("sin_comparar", { destination: balance.destination })}
          </p>
          <Button
            asChild
            variant="outline"
            className="min-h-10 rounded-md px-4"
          >
            <Link href={balance.engineHref}>{t("sin_compararCta")}</Link>
          </Button>
        </div>
      );
    case "fallido":
    case "sin_analisis":
      return (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-pretty text-ink-2">
            {balance.kind === "fallido"
              ? t("fallido", { destination: balance.destination })
              : t("sin_analisis", { coverage: balance.coverage })}
          </p>
          <Button asChild className="min-h-10 rounded-md px-4">
            <Link href={ANALYSIS_HREF}>
              {balance.kind === "fallido"
                ? t("fallidoCta")
                : t("sin_analisisCta", { destination: balance.destination })}
            </Link>
          </Button>
        </div>
      );
  }
}

/**
 * Block 3 of the student home (M6-04): the only place where the destination
 * in focus changes, and its credits course by course (canvas Main), each with
 * its own status. Conditional, not evaluated and uncovered are never merged.
 */
export async function HomeDestinations({
  home,
  now,
}: {
  home: StudentHome;
  now: Date;
}) {
  const balance = balanceFor(home);
  if (home.state !== "en_marcha" || !balance) return null;
  const t = await getTranslations("StudentHomeDestinations");
  const tabs = destinationTabs(home);
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  const system = focus?.totals?.system || home.origin?.creditsSystem || "";
  const rowOf = new Map(home.matrix.map((r, i) => [r.course.courseId, i]));
  const analyzedAt =
    balance.kind === "resultado" ? focus?.analysis?.completedAt : null;
  return (
    <section aria-labelledby="balanza" className="flex flex-col">
      {/* The baseline is drawn under the tabs so the tab in focus can cover it
          while the list scrolls sideways with long university names. */}
      <div className="relative flex flex-col gap-1 after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-border sm:flex-row sm:items-end sm:gap-3">
        <nav aria-label={t("tabsLabel")} className="min-w-0 flex-1">
          <ul className="flex items-end gap-1 overflow-x-auto [scrollbar-width:thin]">
            {tabs.map((tab) => (
              <Tab key={tab.id} tab={tab} />
            ))}
          </ul>
        </nav>
        <Link
          href="/estudiante/comparar"
          className={`order-first inline-flex min-h-11 shrink-0 items-center self-end px-1 underline sm:order-none sm:pb-1 ${linkClass}`}
        >
          <span aria-hidden="true">+&nbsp;</span>
          {t("addDestination")}
        </Link>
      </div>

      <div className="flex flex-col gap-4 rounded-b-lg border border-t-0 bg-surface px-6 pt-[22px] pb-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <h2
            id="balanza"
            className="font-display text-[22px] leading-tight font-semibold text-foreground [font-variant-numeric:lining-nums]"
          >
            {t("title")}{" "}
            <span className="text-[17px] font-normal text-muted-foreground">
              {t("titleDestination", { destination: balance.destination })}
            </span>
          </h2>
          {balance.kind === "resultado" ? (
            <dl className="flex flex-wrap gap-x-[18px] gap-y-1.5 font-data text-[13px] text-ink-2 [font-variant-numeric:tabular-nums]">
              <div className="flex gap-1.5">
                <dt>{t("origin")}</dt>
                <dd className="font-semibold text-foreground">
                  {formatBalanceCredits(balance.origin)}
                </dd>
              </div>
              <div className="flex gap-1.5">
                <dt>{t("destinationCredits")}</dt>
                <dd className="font-semibold text-foreground">
                  {formatBalanceCredits(balance.destinationCredits)}
                </dd>
              </div>
              <div className="flex gap-1.5">
                <dt>{t("difference")}</dt>
                <dd className="font-semibold text-accent-text">
                  {t("differenceValue", {
                    sign: balance.difference.sign,
                    value: formatBalanceCredits(balance.difference.value),
                  })}
                </dd>
              </div>
            </dl>
          ) : null}
        </div>
        {analyzedAt ? (
          <AnalyzedAt at={analyzedAt} now={now} className="-mt-2" />
        ) : null}
        <BalanceBody balance={balance} system={system} rowOf={rowOf} />
      </div>
    </section>
  );
}
