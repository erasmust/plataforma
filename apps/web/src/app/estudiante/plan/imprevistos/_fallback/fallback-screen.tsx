import {
  type CourseFallback,
  type FallbackAlternative,
  type FallbackDiscard,
  type FallbackDoubt,
  semesterResilience,
} from "@ea/engine";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Button } from "../../../../../components/ui/button";
import { formatShortDate } from "../../../_home/dates";
import { formatAcademicYear, formatCredits } from "../../../_home/hero";
import {
  STATUS_BADGE,
  VERDICT_TEXT,
  VerdictIcon,
} from "../../../_home/status-icon";
import { joinCourses } from "../../../analisis/_motor/motor-header";
import { languageNames } from "../../../languages";
import {
  SUMMARY,
  safeSourceHref,
  TEXT_ACTION,
} from "../../../propuestas/proposal-ui";
import { PLAN_COURSE_ID, planHref } from "../../_plan/join";
import type { NoteMatch } from "./change-notes";
import {
  balanceValues,
  listLevel,
  minimumNote,
  minimumVerdict,
  noneKey,
} from "./copy";
import { sharedWith } from "./fallback";
import { FALLBACK_DETAIL_ID, FALLBACK_REDO_ID, fallbackHref } from "./href";
import type { LoadedFallback } from "./load-fallback";

const SHOWN = 4;
const LINK =
  "rounded-sm underline underline-offset-4 hover:text-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const H3 =
  "font-display text-[18px] leading-[1.3] font-semibold tracking-[-0.02em] text-foreground";

type Credits = { amount: string; system: string } | null;

/** Each level with its own shape: it never depends on the colour alone. */
const LEVEL_ICON = {
  propio: "cumple",
  por_comprobar: "no_se_puede_comprobar",
  compartido: "no_se_puede_comprobar",
  parcial: "no_se_puede_comprobar",
  ninguno: "no_cumple",
  no_se_puede_comprobar: "no_se_puede_comprobar",
} as const;

/** «¿Y si se cae una asignatura?»: read only, every state in the address. */
export async function FallbackScreen({ loaded }: { loaded: LoadedFallback }) {
  const t = await getTranslations("StudentFallback");
  const { view, destination, draft } = loaded;
  const own = view.courses.filter((c) => listLevel(c) === "propio").length;
  const resilience = semesterResilience(view);
  return (
    <div className="@container/page">
      <div className="min-h-[calc(100dvh-52px)] bg-surface @min-[980px]/page:grid @min-[980px]/page:grid-cols-[372px_minmax(0,1fr)] lg:min-h-dvh">
        <div className="flex min-w-0 flex-col px-4 pt-5 pb-6 sm:px-7 lg:pt-7">
          <Link href={planHref(destination.id)} className={TEXT_ACTION}>
            {t("back")}
          </Link>
          <h1 className="mt-1 font-display text-[24px] leading-[1.22] font-semibold tracking-[-0.03em] text-balance text-foreground md:text-[28px]">
            {t("title")}
          </h1>
          <p className="mt-1 text-pretty text-muted-foreground">
            {t("facts", {
              destination: destination.name,
              period: draft.period,
              year: draft.academicYear
                ? formatAcademicYear(draft.academicYear)
                : "no",
            })}
          </p>
          {loaded.deadline?.applies === "si" &&
          loaded.deadline.state === "cerrado" ? (
            <p
              className={`mt-3 rounded-md border px-3 py-2 text-pretty ${STATUS_BADGE.condicional}`}
            >
              {t("closed", {
                until: formatShortDate(loaded.deadline.window.until),
              })}
            </p>
          ) : null}
          {view.courses.length > 0 ? (
            <p className="mt-4 text-pretty">
              {t("own", { own, total: view.courses.length })}
              {resilience
                ? ` ${t("resilience", {
                    credits: formatCredits(resilience.credits.amount),
                    system: resilience.credits.system,
                    kept: resilience.kept,
                    cases: resilience.cases,
                    pending: resilience.pending,
                    unknown: resilience.unknown,
                  })}`
                : null}
            </p>
          ) : null}
          {view.repeated.length > 0 ? (
            <p className="mt-3 text-sm text-pretty text-muted-foreground">
              {t("repeated", {
                courses: joinCourses(view.repeated.map((c) => c.title)),
                count: view.repeated.length,
              })}
            </p>
          ) : null}
          <nav aria-label={t("listLabel")} className="mt-4">
            <ul className="flex flex-col divide-y border-y">
              {view.courses.map((c) => (
                <CourseRow
                  key={c.course.key}
                  fallback={c}
                  href={fallbackHref(destination.id, c.course.key)}
                  current={c === view.selected}
                />
              ))}
            </ul>
          </nav>
          <p className="mt-3 text-xs text-pretty text-muted-foreground">
            {t("listNote")}
          </p>
        </div>
        {view.selected ? (
          <Detail loaded={loaded} fallback={view.selected} />
        ) : null}
      </div>
    </div>
  );
}

async function CourseRow({
  fallback,
  href,
  current,
}: {
  fallback: CourseFallback;
  href: string;
  current: boolean;
}) {
  const t = await getTranslations("StudentFallback");
  const { course, reserve } = fallback;
  const level = listLevel(fallback);
  const verdict = LEVEL_ICON[level];
  return (
    <li>
      <Link
        href={href}
        aria-current={current ? "true" : undefined}
        className={`-mx-2 flex flex-col gap-0.5 rounded-md px-2 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${current ? "bg-soft" : "hover:bg-soft"}`}
      >
        <span className="font-semibold wrap-break-word text-foreground">
          {course.title}
        </span>
        <span
          className={`flex items-center gap-1.5 text-sm ${VERDICT_TEXT[verdict]}`}
        >
          <VerdictIcon verdict={verdict} />
          {t("level", { value: level })}
        </span>
        {reserve ? (
          <span className="text-sm text-pretty wrap-break-word text-muted-foreground">
            {joinCourses(reserve.courses.map((c) => c.title))}
          </span>
        ) : null}
      </Link>
    </li>
  );
}

async function Detail({
  loaded,
  fallback,
}: {
  loaded: LoadedFallback;
  fallback: CourseFallback;
}) {
  const t = await getTranslations("StudentFallback");
  const { destination, view } = loaded;
  const { course, alternatives, level } = fallback;
  const [shown, more] = [
    alternatives.slice(0, SHOWN),
    alternatives.slice(SHOWN),
  ];
  const shared = level === "compartido" ? sharedWith(view, fallback) : [];
  // «Tu semestre» lists every guide of the destination, the free ones first.
  const freeGuides = (text: ReactNode) => (
    <Link
      href={`${planHref(destination.id, fallback.uncovered[0]?.key)}#${PLAN_COURSE_ID}`}
      className={LINK}
    >
      {text}
    </Link>
  );
  const unrelated = t.rich("unrelated", {
    count: fallback.unrelated,
    link: freeGuides,
  });
  const list = (items: FallbackAlternative[]) => (
    <ul className="flex flex-col divide-y">
      {items.map((a) => (
        <Alternative
          key={a.id}
          alternative={a}
          loaded={loaded}
          fallback={fallback}
        />
      ))}
    </ul>
  );
  return (
    <section
      id={FALLBACK_DETAIL_ID}
      aria-labelledby="si-cae-titulo"
      className="flex min-w-0 scroll-mt-16 flex-col gap-8 border-t bg-background px-4 pt-6 pb-28 sm:px-7 @min-[980px]/page:border-t-0 @min-[980px]/page:border-l @min-[980px]/page:px-9 @min-[980px]/page:pt-7 @min-[980px]/page:pb-24"
    >
      <div className="flex max-w-[72ch] flex-col">
        <h2
          id="si-cae-titulo"
          className="font-display text-[22px] leading-[1.22] font-semibold tracking-[-0.025em] text-balance wrap-break-word text-foreground"
        >
          {t("ifFalls", { course: course.title })}
        </h2>
        <Losses loaded={loaded} fallback={fallback} />
      </div>
      <section aria-labelledby="sustituir" className="max-w-[72ch]">
        <h3 id="sustituir" className={H3}>
          {t("replaceTitle")}
        </h3>
        {alternatives.length > 0 ? (
          <>
            <p className="mt-1 text-sm text-pretty text-muted-foreground">
              {level === "compartido"
                ? t("replaceShared", {
                    courses: joinCourses(shared),
                    count: shared.length,
                  })
                : level === "parcial"
                  ? t("replacePartial")
                  : t("replaceNote")}
            </p>
            <div className="mt-2 border-t">{list(shown)}</div>
            {more.length > 0 ? (
              <details className="border-t">
                <summary
                  className={`${SUMMARY} text-sm underline underline-offset-4`}
                >
                  {t("moreAlternatives", { count: more.length })}
                </summary>
                {list(more)}
              </details>
            ) : null}
            <p className="mt-2 border-t pt-3 text-sm text-pretty text-muted-foreground">
              {t("notChecked", { destination: destination.name })}
            </p>
          </>
        ) : (
          <div className="mt-1 flex flex-col items-start gap-3">
            <div>
              <p className="text-pretty text-muted-foreground">
                {t.rich(noneKey(fallback.unread), {
                  destination: destination.name,
                  looked: fallback.looked,
                  link: freeGuides,
                })}
              </p>
              {level !== "no_se_puede_comprobar" && fallback.looked > 0 ? (
                <details className="text-sm text-muted-foreground">
                  <summary
                    className={`${SUMMARY} inline-flex underline underline-offset-4`}
                  >
                    {t("noneWhy")}
                  </summary>
                  {fallback.unrelated > 0 ? (
                    <p className="text-pretty">{unrelated}</p>
                  ) : null}
                  {fallback.looked > fallback.unrelated ? (
                    <p className="text-pretty">
                      {t("noneOut", {
                        count: fallback.looked - fallback.unrelated,
                      })}
                    </p>
                  ) : null}
                </details>
              ) : null}
            </div>
            <Button asChild variant="outline">
              <Link href="/estudiante/comparar">{t("otherDestination")}</Link>
            </Button>
          </div>
        )}
        <Discarded items={fallback.discarded} loaded={loaded} />
        {alternatives.length > 0 && fallback.unrelated > 0 ? (
          <p className="mt-2 text-xs text-pretty text-muted-foreground">
            {unrelated}
          </p>
        ) : null}
      </section>
      <Redo loaded={loaded} fallback={fallback} />
      <p className="max-w-[72ch] text-xs text-pretty text-muted-foreground">
        {t("disclaimer")}
      </p>
    </section>
  );
}

async function Losses({
  loaded,
  fallback,
}: {
  loaded: LoadedFallback;
  fallback: CourseFallback;
}) {
  const t = await getTranslations("StudentFallback");
  const { uncovered, remaining, gap, destinationCredits, originCredits } =
    fallback;
  const change = ({ before, after }: { before: Credits; after: Credits }) =>
    before && after
      ? t("creditsChange", {
          before: formatCredits(before.amount),
          after: formatCredits(after.amount),
          system: after.system,
        })
      : t("creditsUnknown");
  const rows: [string, ReactNode][] = [
    [
      t("uncovered"),
      <span key="u">
        {uncovered.length > 0
          ? joinCourses(uncovered.map((c) => c.title))
          : t("uncoveredNone")}
        {remaining.length > 0 ? (
          <span className="block text-sm text-muted-foreground">
            {t("half", {
              courses: joinCourses(remaining.map((c) => c.title)),
              count: remaining.length,
            })}
          </span>
        ) : null}
        {gap && gap.amount !== "0" && remaining.length > 0 ? (
          <span className="block text-sm text-muted-foreground">
            {t("gap", {
              credits: formatCredits(gap.amount),
              system: gap.system,
            })}
          </span>
        ) : null}
      </span>,
    ],
    [t("destinationCredits"), change(destinationCredits)],
    [t("originCredits"), change(originCredits)],
    ...(loaded.balance
      ? [
          [
            t("balance"),
            <span key="b">
              {fallback.balance.after
                ? t("balanceAfter", {
                    ...balanceValues(fallback.balance.after),
                    maximum: formatCredits(loaded.balance.maximum),
                    before: fallback.balance.before
                      ? formatCredits(fallback.balance.before.difference.amount)
                      : "no",
                  })
                : t("creditsUnknown")}
              <Quote
                text={loaded.balance.quotes}
                url={loaded.balance.sourceUrl}
                readOn={loaded.balance.readOn}
              />
            </span>,
          ] as [string, ReactNode],
        ]
      : []),
    [
      t("minimum"),
      <Minimum key="m" change={fallback.minimum} loaded={loaded} />,
    ],
    [t("untouched"), t("untouchedCount", { count: fallback.untouched.length })],
  ];
  return (
    <dl className="mt-3 flex flex-col divide-y border-y">
      {rows.map(([label, value]) => (
        <div
          key={label}
          className="grid gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-[190px_minmax(0,1fr)]"
        >
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="min-w-0 text-pretty wrap-break-word">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

async function Minimum({
  change: { before, after: loads },
  loaded,
}: {
  change: CourseFallback["minimum"];
  loaded: LoadedFallback;
}) {
  const t = await getTranslations("StudentFallback");
  if (loads.length === 0)
    return <>{t("minimumNoRule", { university: loaded.originName })}</>;
  return loads.map((load) => {
    const { key, values } = minimumNote(load);
    return (
      <span key={load.ruleId} className="block">
        <span
          className={`flex items-center gap-1.5 ${VERDICT_TEXT[load.verdict]}`}
        >
          <VerdictIcon verdict={load.verdict} />
          {t("minimumVerdict", minimumVerdict(load, before))}
        </span>
        <span className="block text-sm text-muted-foreground">
          {t(key, values)}
        </span>
        <Quote text={load.sourceQuote} url={load.sourceUrl} />
      </span>
    );
  });
}

/** Literal words of a source, folded: the sentence above says what matters. */
export async function Quote({
  text,
  url,
  readOn,
  label,
}: {
  text: string | readonly string[];
  url: string | null;
  readOn?: string;
  /** Instead of «Leer la fuente», when there is more than one in sight. */
  label?: string;
}) {
  const t = await getTranslations("StudentFallback");
  const href = safeSourceHref(url);
  return (
    <details className="text-sm">
      <summary
        className={`${SUMMARY} inline-flex text-muted-foreground underline underline-offset-4`}
      >
        {label ?? t("quote")}
      </summary>
      {[text].flat().map((quote) => (
        <q
          key={quote}
          className="mb-1.5 block text-pretty wrap-break-word text-ink-quote"
        >
          {quote}
        </q>
      ))}
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={TEXT_ACTION}
        >
          {readOn
            ? t("sourceRead", { date: formatShortDate(readOn) })
            : t("source")}
          <span className="sr-only"> {t("newTab")}</span>
        </a>
      ) : null}
    </details>
  );
}

async function Alternative({
  alternative,
  loaded,
  fallback,
}: {
  alternative: FallbackAlternative;
  loaded: LoadedFallback;
  fallback: CourseFallback;
}) {
  const t = await getTranslations("StudentFallback");
  const { courses, evaluated, semester, words, doubts } = alternative;
  const chosen = alternative === loaded.view.chosen;
  const title = joinCourses(courses.map((c) => c.title));
  const kept = alternative.keepsSemesterCredits;
  const load = alternative.minimum.find((m) => m.verdict !== "cumple");
  return (
    <li className="flex flex-col gap-1 py-4">
      <h4 className="font-sans text-base font-semibold wrap-break-word text-foreground">
        {title}
      </h4>
      <p className="text-sm text-muted-foreground">
        {[
          fallback.reserve === alternative ? t("reserved") : null,
          evaluated
            ? t("evaluated", { status: evaluated.status })
            : t("notEvaluated"),
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
      <ul className="text-sm text-muted-foreground">
        {courses.map((c) => (
          <li key={c.editionId}>
            {courses.length > 1 ? `${c.title}: ` : null}
            {[
              t("period", { value: c.periodNormalized }),
              `${formatCredits(c.creditsValue)} ${c.creditsSystem}`,
              c.languages.length > 0
                ? languageNames(c.languages)
                : t("languageUnknown"),
            ].join(", ")}
            {safeSourceHref(c.sourceUrl) ? (
              <>
                {". "}
                <a
                  href={safeSourceHref(c.sourceUrl) ?? undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={LINK}
                >
                  {t("seeGuide")}
                  <span className="sr-only">
                    {" "}
                    {t("ofCourse", { course: c.title })} {t("newTab")}
                  </span>
                </a>
              </>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="text-pretty">
        {semester.destination
          ? t("semesterAfter", {
              credits: formatCredits(semester.destination.amount),
              system: semester.destination.system,
              kept: kept === null ? "no" : String(kept),
            })
          : t("semesterUnknown")}
        {load
          ? ` ${t("alternativeMinimum", minimumVerdict(load, fallback.minimum.before))}`
          : null}
      </p>
      {(["origen", "destino"] as const).map((side) => {
        const own = words.filter((w) => w.with === side);
        return own.length > 0 ? (
          <p
            key={side}
            className="text-sm text-pretty wrap-break-word text-muted-foreground"
          >
            {t("words", {
              with: side,
              course: fallback.course.title,
              words: own
                .map(({ word, other }) =>
                  word.toLowerCase() === other.toLowerCase()
                    ? `«${word}»`
                    : t("wordPair", { word, other }),
                )
                .join(", "),
            })}
          </p>
        ) : null;
      })}
      <Doubts doubts={doubts} />
      {chosen ? (
        <p className="text-sm text-muted-foreground">{t("chosen")}</p>
      ) : (
        <Link
          href={fallbackHref(
            loaded.destination.id,
            fallback.course.key,
            alternative.id,
          )}
          className={`${TEXT_ACTION} self-start`}
        >
          {t("choose")}
          <span className="sr-only"> {t("withCourse", { course: title })}</span>
        </Link>
      )}
    </li>
  );
}

/** «Sin evaluar» is already said above the doubts. */
type OpenDoubt = Exclude<FallbackDoubt, { code: "sin_evaluar" }>;

async function Doubts({ doubts }: { doubts: readonly FallbackDoubt[] }) {
  const t = await getTranslations("StudentFallback");
  const open = doubts.filter((d): d is OpenDoubt => d.code !== "sin_evaluar");
  if (open.length === 0) return null;
  return (
    <div className="text-sm">
      <p className="text-muted-foreground">{t("doubts")}</p>
      <ul className="list-disc pl-5">
        {open.map((d, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: doubts have no id and keep their order
            key={`${d.code}:${i}`}
            className="text-pretty wrap-break-word"
          >
            <DoubtText doubt={d} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One doubt in plain words, also for «Que los créditos cuadren». */
export async function DoubtText({ doubt: d }: { doubt: OpenDoubt }) {
  const t = await getTranslations("StudentFallback");
  switch (d.code) {
    case "analisis":
      return d.message;
    case "norma":
      return (
        <>
          {t("doubt_norma", {
            type: d.verdict.type,
            verdict: d.verdict.verdict,
          })}
          {d.verdict.sourceQuote ? (
            <Quote
              text={d.verdict.sourceQuote}
              url={d.verdict.sourceUrl ?? null}
            />
          ) : null}
        </>
      );
    case "faltan_creditos":
    case "semestre_con_menos":
      return t(`doubt_${d.code}`, {
        credits: formatCredits(d.missing.amount),
        system: d.missing.system,
      });
    case "totales":
      return t("doubt_totales", balanceValues(d.balance));
    case "guia_otro_curso":
      return t("doubt_guia_otro_curso", {
        courses: joinCourses(d.courses),
        years: joinCourses(d.years.map(formatAcademicYear)),
      });
    case "tu_periodo_desconocido":
    case "creditos_sin_comparar":
      return t(`doubt_${d.code}`);
    default:
      return t(`doubt_${d.code}`, {
        courses: joinCourses(d.courses),
        count: d.courses.length,
      });
  }
}

async function Discarded({
  items,
  loaded,
}: {
  items: readonly FallbackDiscard[];
  loaded: LoadedFallback;
}) {
  const t = await getTranslations("StudentFallback");
  if (items.length === 0) return null;
  const usedWith = (key: string) =>
    joinCourses(
      loaded.view.courses
        .find((c) => c.course.key === key)
        ?.uncovered.map((c) => c.title) ?? [],
    );
  return (
    <details className="mt-2 text-sm">
      <summary
        className={`${SUMMARY} inline-flex underline underline-offset-4`}
      >
        {t("discarded", { count: items.length })}
      </summary>
      <ul className="flex flex-col divide-y border-t">
        {items.map((d) => {
          const [rule] = d.reason === "norma" ? d.verdicts : [];
          return (
            <li key={d.course.editionId} className="py-2.5 wrap-break-word">
              <span className="font-semibold">{d.course.title}.</span>{" "}
              <span className="text-muted-foreground">
                {t("discardedReason", {
                  reason: d.reason,
                  courses:
                    d.reason === "en_otra_union"
                      ? usedWith(d.course.courseId) || "no"
                      : "no",
                  languages: languageNames(d.course.languages),
                  period: d.course.periodNormalized,
                })}
              </span>
              {rule?.sourceQuote ? (
                <Quote text={rule.sourceQuote} url={rule.sourceUrl ?? null} />
              ) : null}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** When the agreement can be changed, as far as a source says it. */
async function Deadline({ loaded }: { loaded: LoadedFallback }) {
  const t = await getTranslations("StudentFallback");
  const { deadline, draft, originName } = loaded;
  const year = draft.academicYear
    ? formatAcademicYear(draft.academicYear)
    : "no";
  if (deadline?.applies !== "si")
    return (
      <p className="text-pretty">
        {t("deadlineUnknown", { university: originName, year })}
        {deadline && "academicYear" in deadline.scope
          ? ` ${t("deadlineOther", {
              year: formatAcademicYear(deadline.scope.academicYear ?? ""),
              from: formatShortDate(deadline.window.from),
              until: formatShortDate(deadline.window.until),
            })}`
          : null}{" "}
        {t("deadlineProgramme")}
      </p>
    );
  return (
    <p className="font-semibold text-pretty">
      {t("deadline", {
        state: deadline.state ?? "abierto",
        from: formatShortDate(deadline.window.from),
        until: formatShortDate(deadline.window.until),
      })}
    </p>
  );
}

async function Redo({
  loaded,
  fallback,
}: {
  loaded: LoadedFallback;
  fallback: CourseFallback;
}) {
  const t = await getTranslations("StudentFallback");
  const { view, destination, draft, versions, notes, deadline } = loaded;
  const { chosen } = view;
  const closed = deadline?.applies === "si" && deadline.state === "cerrado";
  const has = (id: string) => notes.some((n) => n.id === id);
  const [origin] = fallback.uncovered;
  const link = (href: string) => (text: ReactNode) => (
    <Link href={href} className={LINK}>
      {text}
    </Link>
  );
  const coordination = (
    <li key="coordination" className="pl-1">
      {t("stepCoordination", {
        written: String(has("uam_escrito")),
        closed: String(closed),
      })}
    </li>
  );
  return (
    <section
      id={FALLBACK_REDO_ID}
      aria-labelledby="rehacer-titulo"
      className="max-w-[72ch] scroll-mt-16"
    >
      <h3 id="rehacer-titulo" className={H3}>
        {t("redoTitle")}
      </h3>
      <p className="mt-1 mb-3 text-sm text-pretty text-muted-foreground">
        {chosen
          ? t("redoWith", {
              course: joinCourses(chosen.courses.map((c) => c.title)),
            })
          : t("redoWithout")}
      </p>
      <Deadline loaded={loaded} />
      <ol className="mt-3 flex list-decimal flex-col gap-2 pl-5 text-pretty">
        {closed ? coordination : null}
        <li className="pl-1">
          {t.rich("stepDraft", {
            chosen: String(chosen !== null),
            link: link(planHref(destination.id, origin?.key)),
          })}
        </li>
        <li className="pl-1">
          {t.rich("stepProposal", {
            versions,
            link: link(`/estudiante/propuestas/${draft.id}`),
          })}
        </li>
        {closed ? null : coordination}
        <li className="pl-1">
          {t("stepAgreement")}
          <ul className="text-sm text-muted-foreground">
            {(["destination", "origin"] as const).map((side) => {
              const { out, in: added } = chosen?.changes[side] ?? {
                out:
                  side === "destination"
                    ? [fallback.course]
                    : fallback.uncovered,
                in: [],
              };
              return (
                <li key={side} className="wrap-break-word">
                  {t(`table_${side}`)}{" "}
                  {out.length + added.length === 0
                    ? t("tableSame")
                    : t("tableChange", {
                        out: joinCourses(out.map((c) => c.title)) || "no",
                        added: joinCourses(added.map((c) => c.title)) || "no",
                      })}
                </li>
              );
            })}
            <li>{t("tableSigned")}</li>
          </ul>
        </li>
        <li className="pl-1">
          {t("stepEnrolment", {
            known: String(has("uam_matricula")),
            university: loaded.originName,
          })}
        </li>
      </ol>
      <Sources notes={notes} />
    </section>
  );
}

/** Every source of the steps, once, with what each quote is about. */
async function Sources({ notes }: { notes: readonly NoteMatch[] }) {
  const t = await getTranslations("StudentFallback");
  const urls = [...new Set(notes.map((n) => n.sourceUrl))];
  if (urls.length === 0) return null;
  return (
    <details className="mt-3 text-sm">
      <summary
        className={`${SUMMARY} inline-flex text-muted-foreground underline underline-offset-4`}
      >
        {t("sources", { count: urls.length })}
      </summary>
      <ul className="flex flex-col divide-y border-t">
        {urls.map((url) => {
          const from = notes.filter((n) => n.sourceUrl === url);
          const title = t(`source_${from[0]?.source ?? "comision"}`);
          return (
            <li key={url} className="flex flex-col items-start gap-1.5 py-3">
              <h4 className="font-sans text-sm font-semibold text-foreground">
                {title}
              </h4>
              {from.map((n) => (
                <div key={n.id}>
                  <p className="text-pretty text-muted-foreground">
                    {n.window === undefined
                      ? t(`note_${n.id}`)
                      : t("note_window", {
                          year:
                            "academicYear" in n.scope && n.scope.academicYear
                              ? formatAcademicYear(n.scope.academicYear)
                              : "no",
                          from: formatShortDate(n.window.from),
                          until: formatShortDate(n.window.until),
                        })}
                  </p>
                  <q className="block text-pretty wrap-break-word text-ink-quote">
                    {n.quote}
                  </q>
                </div>
              ))}
              <a
                href={safeSourceHref(url) ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
                className={TEXT_ACTION}
              >
                {t("sourceRead", {
                  date: formatShortDate(from[0]?.readOn ?? ""),
                })}
                <span className="sr-only">
                  : {title} {t("newTab")}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
