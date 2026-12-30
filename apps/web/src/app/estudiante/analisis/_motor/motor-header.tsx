import type { AnalysisBlockStatus } from "@ea/engine";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { clashText } from "../../_fit/fit-text";
import { ageOf, formatAge } from "../../_home/freshness";
import { formatCredits } from "../../_home/hero";
import type { CellStatus } from "../../_home/matrix";
import { StatusIcon } from "../../_home/status-icon";
import { SentencePart } from "../../shell/sentence-part";
import { BlockList } from "./block-list-keys";
import { type MotorBlocks, shownStatus } from "./blocks";
import type { MotorHeader as Header, MotorStatus } from "./header";

const STATUS: Record<
  MotorStatus["kind"],
  { icon: Parameters<typeof StatusIcon>[0]["status"]; text: string }
> = {
  completado: { icon: "recomendada", text: "text-status-recommended" },
  a_revisar: { icon: "a_revisar", text: "text-status-needs-review" },
  en_curso: { icon: "analizando", text: "" },
  fallido: { icon: "fallido", text: "text-status-unconfirmed" },
};

const hollow = "border-[1.5px] border-muted-foreground";

/** The state of a result, always beside its word. */
const DOT: Record<CellStatus | "sin_leer", string> = {
  recomendada: "bg-status-recommended-bar",
  condicional: "bg-status-conditional-bar",
  sin_evaluar: hollow,
  sin_cubrir: hollow,
  sin_leer: hollow,
  sin_analisis: hollow,
  analizando: hollow,
  fallido: "bg-status-unconfirmed-bar",
};

export function StatusDot({
  status,
  className = "size-2",
}: {
  status: AnalysisBlockStatus | CellStatus | "sin_leer";
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 rounded-full ${DOT[status]} ${className}`}
    />
  );
}

const courseList = new Intl.ListFormat("es", { type: "conjunction" });

export const joinCourses = (titles: readonly string[]) =>
  courseList.format(titles);

export type MotorDestination = {
  id: string;
  name: string;
  href: string;
  current: boolean;
  /** What its analysis says of the course in view. */
  status: CellStatus;
  /** A guide or rule changed since that analysis. */
  review: boolean;
  /** It answers an earlier selection of courses. */
  previous: boolean;
};

const option =
  "flex min-h-11 items-center gap-3 rounded-md px-2.5 py-2 text-left text-sm text-foreground hover:bg-stone focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=true]:bg-stone";

export function Option({
  href,
  current,
  status,
  title,
  detail,
}: {
  href: string;
  current: boolean;
  /** Without it there is no dot. */
  status?: CellStatus | "sin_leer";
  title: string;
  detail: string;
}) {
  return (
    <li>
      <Link
        href={href}
        scroll={false}
        data-block-row=""
        data-select=""
        aria-current={current ? "true" : undefined}
        className={option}
      >
        {status ? <StatusDot status={status} /> : null}
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold wrap-break-word">{title}</span>
          <span className="text-xs wrap-break-word text-muted-foreground">
            {detail}
          </span>
        </span>
      </Link>
    </li>
  );
}

/**
 * The question the page answers (M6-25): its destination and its course are
 * the parts that can be changed, each with what the analyses say of it.
 */
export async function MotorQuestion({
  headline,
  blocks,
  courses,
  destinations,
}: {
  headline: Header["headline"];
  blocks: MotorBlocks | null;
  /** Origin courses of the result in view; empty when there is none. */
  courses: string[];
  destinations: MotorDestination[];
}) {
  const t = await getTranslations("StudentMotor");
  const tb = await getTranslations("StudentMotorBlocks");
  const th = await getTranslations("StudentHomeMatrix");
  const tf = await getTranslations("StudentFit");
  if (headline.kind !== "resultado" || !blocks)
    return (
      <h1 className="font-display text-[23px] leading-[1.45] text-pretty wrap-break-word text-foreground md:text-[30px] md:leading-[42px]">
        {t(
          headline.kind === "resultado" ? "questionOpenPlain" : headline.kind,
          { destination: headline.destination },
        )}
      </h1>
    );
  const selection = blocks.rows.find((r) => r.selected)?.key ?? "";
  const coverage = blocks.coverage;
  const place = () => (
    <SentencePart
      label={t("destinationPanel")}
      value={headline.destination}
      closeOn={selection}
      className="w-[320px]"
    >
      <BlockList label={t("destinationPanel")} className="flex flex-col">
        {destinations.map((d) => (
          <Option
            key={d.id}
            href={d.href}
            current={d.current}
            status={d.status}
            title={d.name}
            detail={[
              th("status", { value: d.status }),
              d.previous ? t("earlierSelection") : null,
              d.review ? tb("review") : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        ))}
      </BlockList>
      <Link
        href="/estudiante/analisis"
        className={`${option} mt-1 border-t text-muted-foreground`}
      >
        {t("allAnalyses")}
      </Link>
    </SentencePart>
  );
  const course = () => (
    <SentencePart
      label={t("coursePanel")}
      value={joinCourses(courses)}
      closeOn={selection}
      className="w-[340px]"
    >
      <BlockList
        label={tb("listLabel", { destination: headline.destination })}
        className="flex flex-col"
      >
        {blocks.rows.map((row) => {
          const status = shownStatus(row);
          return (
            <Option
              key={row.key}
              href={row.href}
              current={row.selected}
              status={status}
              title={
                row.kind === "bloque" ? joinCourses(row.origin) : row.course
              }
              detail={[
                row.kind === "bloque" ? joinCourses(row.destination) : null,
                tb("status", { value: status }),
                ...(row.kind === "bloque"
                  ? clashText(row.clashes, row.stay, tf)
                  : []),
                row.kind === "bloque" && row.review ? tb("review") : null,
                row.kind === "bloque" && row.inProposal
                  ? tb("inProposal")
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          );
        })}
      </BlockList>
      {coverage ? (
        <p className="mt-1 border-t px-2.5 pt-2.5 pb-1.5 text-xs text-muted-foreground">
          {coverage.total
            ? tb("coverage", {
                covered: formatCredits(coverage.covered),
                total: formatCredits(coverage.total),
                system: coverage.system,
              })
            : tb("coverageOnly", {
                covered: formatCredits(coverage.covered),
                system: coverage.system,
              })}
        </p>
      ) : null}
    </SentencePart>
  );
  return (
    // The panels hold lists, which an <h1> cannot.
    // biome-ignore lint/a11y/useSemanticElements: see above
    <div
      role="heading"
      aria-level={1}
      className="max-w-[26em] font-display text-[23px] leading-[1.45] wrap-break-word text-foreground md:text-[30px] md:leading-[42px]"
    >
      {courses.length > 0
        ? t.rich("question", { place, course })
        : t.rich("questionOpen", { place })}
    </div>
  );
}

/** What the analysis rests on, with «Volver a analizar» beside it. */
export async function MotorFacts({
  header,
  now,
  children,
}: {
  header: Header;
  now: Date;
  /** Its actions. */
  children?: ReactNode;
}) {
  const t = await getTranslations("StudentMotor");
  const h = header.headline;
  const s = header.status;
  const status = STATUS[s.kind];
  const ago =
    s.kind === "completado" || s.kind === "a_revisar"
      ? formatAge(s.at ? ageOf(s.at, now) : null)
      : null;
  const facts: string[] = [];
  if (h.kind === "resultado")
    facts.push(
      h.total
        ? t("headlineTotal", {
            blocks: h.blocks,
            credits: formatCredits(h.total.credits),
            system: h.total.system,
          })
        : t("headline", { blocks: h.blocks }),
    );
  if (header.guideYears.length > 0)
    facts.push(t("guides", { years: header.guideYears.join(" · ") }));
  // The automatic reading is explained beside it; here only its absence is.
  if (header.ai === "apagada") facts.push(t("readingOff"));
  if (
    header.rules !== null &&
    (s.kind === "completado" || s.kind === "a_revisar")
  )
    facts.push(t("rules", { count: header.rules }));
  // On phones the list of analyses leaves it out (M6-29).
  if (header.route.code) facts.push(t("code", { code: header.route.code }));

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
      <p className="flex min-w-0 flex-[1_1_320px] flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span
          className={`inline-flex items-center gap-1.5 font-medium ${status.text}`}
        >
          <StatusIcon status={status.icon} />
          {t(`status_${s.kind}`, { ago: ago ?? "" }).trim()}
        </span>
        {facts.map((fact) => (
          <span key={fact} className="min-w-0 wrap-anywhere">
            {fact}
          </span>
        ))}
      </p>
      {children ? (
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      ) : null}
    </div>
  );
}
