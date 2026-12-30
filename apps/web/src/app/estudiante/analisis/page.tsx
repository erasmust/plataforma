import { listDestinationAnalyses } from "@ea/engine";
import { listInstitutionsByIds } from "@ea/institutions";
import { getStudentContext, listDestinationInterests } from "@ea/mobility";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireAccess } from "../../../lib/access";
import { AnalyzedAt } from "../_home/analyzed-at";
import { formatCredits } from "../_home/hero";
import { HomeNotice } from "../_home/home-proposal";
import { HomeAnalysisWatcher } from "../_home/home-watcher";
import { STATUS_TEXT, StatusIcon } from "../_home/status-icon";
import { watchedOf } from "../_home/watch";
import { PAGE } from "../comparar/_explorer/page-class";
import { DestinationNote } from "../destination-options";
import { loadDestinationChoices } from "../load-destination-choices";
import {
  type AnalysisListRow,
  analysisList,
  type ListStatus,
  latestByDestination,
} from "./_motor/list";
import { provenTotalsFor } from "./_motor/proven-totals";
import { ReanalyzeButton } from "./_motor/reanalyze-button";
import { AnalysisRequestForm } from "./analysis-request-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentAnalysis");
  return { title: t("metaTitle") };
}

/** Icon and colour of each status, as in the Motor header. */
const STATUS: Record<
  ListStatus,
  { icon: Parameters<typeof StatusIcon>[0]["status"]; text: string }
> = {
  completado: { icon: "recomendada", text: STATUS_TEXT.recomendada },
  a_revisar: { icon: "a_revisar", text: "text-status-needs-review" },
  anterior: { icon: "a_revisar", text: "text-status-needs-review" },
  parcial: { icon: "sin_evaluar", text: STATUS_TEXT.sin_evaluar },
  analizando: { icon: "analizando", text: STATUS_TEXT.analizando },
  fallido: { icon: "fallido", text: STATUS_TEXT.fallido },
  sin_analisis: { icon: "sin_analisis", text: STATUS_TEXT.sin_analisis },
};

async function Row({ row, now }: { row: AnalysisListRow; now: Date }) {
  const t = await getTranslations("StudentMotorList");
  const th = await getTranslations("StudentHomeDestinations");
  const status = STATUS[row.status];
  const figure = row.figure
    ? {
        recommended: formatCredits(row.figure.recommended),
        total: formatCredits(row.figure.total),
        review: "false",
      }
    : null;
  return (
    <li
      className={`relative flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-4 sm:px-5 ${row.href ? "transition-colors hover:bg-stone motion-reduce:transition-none" : ""}`}
    >
      <span className="flex min-w-0 flex-[1_1_220px] flex-col gap-1">
        {row.href ? (
          <Link
            href={row.href}
            // The whole row is the target of the link.
            className="font-display text-md leading-snug font-bold wrap-break-word text-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
          >
            {row.name}
          </Link>
        ) : (
          <span className="font-display text-md leading-snug font-bold wrap-break-word text-foreground">
            {row.name}
          </span>
        )}
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span
            className={`inline-flex items-center gap-1.5 text-sm font-medium ${status.text}`}
          >
            <StatusIcon status={status.icon} />
            {t("status", { value: row.status })}
          </span>
          {row.completedAt ? (
            <AnalyzedAt at={row.completedAt} now={now} />
          ) : null}
        </span>
        <span className="text-xs wrap-anywhere text-muted-foreground">
          {row.code ? (
            // A long code would break the row on phones: there it is read in
            // the analysis, or cut while there is none to open.
            <span
              className={
                row.href ? "max-md:hidden" : "max-md:block max-md:truncate"
              }
            >
              {row.code}
              {row.inStudy ? null : " · "}
            </span>
          ) : null}
          {row.inStudy ? null : t("notInStudy")}
        </span>
      </span>
      {figure && row.figure ? (
        <span className="flex flex-col sm:items-end">
          <span
            aria-hidden="true"
            className="font-data text-md font-semibold text-foreground"
          >
            {t("figure", { ...figure, system: row.figure.system })}
          </span>
          <span aria-hidden="true" className="text-xs text-muted-foreground">
            {t("figureLabel")}
          </span>
          <span className="sr-only">{th("metricResultadoSr", figure)}</span>
        </span>
      ) : null}
      {row.request ? (
        // Over the link of the row, which takes the rest of it.
        <span className="relative z-10 flex max-w-full flex-wrap gap-2">
          <ReanalyzeButton
            destinationId={row.destinationId}
            currentId={row.analysisId}
            destination={row.name}
            listed
          />
        </span>
      ) : null}
      {row.href ? (
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="ml-auto shrink-0 text-muted-foreground"
        >
          <path d="M3 8h10M9 4l4 4-4 4" />
        </svg>
      ) : null}
    </li>
  );
}

function Bone({ className }: { className: string }) {
  return (
    <div
      className={`rounded-sm bg-stone motion-safe:animate-pulse ${className}`}
    />
  );
}

/** The rows in their place while the analyses load. */
async function ListSkeleton() {
  const t = await getTranslations("StudentMotorList");
  return (
    <div role="status">
      <span className="sr-only">{t("loading")}</span>
      <div
        aria-hidden="true"
        className="flex flex-col divide-y rounded-lg border bg-surface"
      >
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-2.5 px-5 py-4">
            <Bone className="h-5 w-[45%]" />
            <Bone className="h-4 w-[30%]" />
            <Bone className="h-3 w-[20%]" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default async function StudentAnalysisListPage() {
  const actor = await requireAccess(
    "student.area.enter",
    "/estudiante/analisis",
  );
  const t = await getTranslations("StudentMotorList");
  return (
    <div className={`${PAGE} gap-8`}>
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-display font-bold text-foreground">
          {t("title")}
        </h1>
        <p className="max-w-[60ch] text-pretty text-muted-foreground">
          {t("lede")}
        </p>
      </header>
      <Suspense fallback={<ListSkeleton />}>
        <AnalysisList actor={actor} />
      </Suspense>
      <HomeNotice />
    </div>
  );
}

async function AnalysisList({
  actor,
}: {
  actor: Awaited<ReturnType<typeof requireAccess>>;
}) {
  const now = new Date();

  const [contextResult, interestsResult, analysesResult] = await Promise.all([
    getStudentContext(actor),
    listDestinationInterests(actor),
    listDestinationAnalyses(actor),
  ]);
  const context = contextResult.ok ? contextResult.context : null;
  const analyses = analysesResult.ok ? analysesResult.analyses : [];
  const interests = interestsResult.ok
    ? [...interestsResult.interests]
        .sort(
          (a, b) =>
            (a.priority ?? Number.MAX_SAFE_INTEGER) -
              (b.priority ?? Number.MAX_SAFE_INTEGER) ||
            a.createdAt.getTime() - b.createdAt.getTime(),
        )
        .map((i) => i.destinationInstitutionId)
    : [];

  const destinationIds = [
    ...new Set([
      ...interests,
      ...analyses.map((a) => a.destinationInstitutionId),
    ]),
  ];
  // The figure of each row uses the total its analysis can prove (D20).
  const [institutions, totals, choices, t] = await Promise.all([
    listInstitutionsByIds(
      context ? [context.institutionId, ...destinationIds] : destinationIds,
    ),
    provenTotalsFor(actor, analyses, context),
    loadDestinationChoices({
      context,
      saved: interests,
      taken: analyses.map((a) => a.destinationInstitutionId),
    }),
    getTranslations("StudentMotorList"),
  ]);

  const rows = analysisList({
    interests,
    analyses,
    selection: context,
    institutions: institutions.map((i) => ({
      id: i.id,
      name: i.name,
      code: i.code || null,
    })),
    totals,
  });
  const ta = await getTranslations("StudentAnalysis");

  return (
    <>
      <HomeAnalysisWatcher
        watched={watchedOf(
          [...latestByDestination(analyses).values()].map((a) => ({
            id: a.id,
            status: a.status,
            destination: institutions.find(
              (i) => i.id === a.destinationInstitutionId,
            )?.name,
          })),
        )}
      />
      <section aria-labelledby="tus-analisis" className="flex flex-col gap-3">
        <h2 id="tus-analisis" className="sr-only">
          {t("listHeading")}
        </h2>
        {rows.length > 0 ? (
          <ul className="flex flex-col divide-y overflow-hidden rounded-lg border bg-surface">
            {rows.map((row) => (
              <Row key={row.destinationId} row={row} now={now} />
            ))}
          </ul>
        ) : (
          <p className="rounded-lg border border-dashed border-border-strong px-5 py-6 text-pretty text-muted-foreground">
            {t("empty")}
          </p>
        )}
      </section>

      <section aria-labelledby="analizar-otro" className="flex flex-col gap-3">
        <h2
          id="analizar-otro"
          className="font-display text-lg font-bold text-foreground"
        >
          {t("requestHeading")}
        </h2>
        {!context ? (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-pretty text-ink-2">{ta("noContextBody")}</p>
            <Link
              href="/estudiante/contexto"
              className="inline-flex min-h-11 items-center self-start rounded-sm font-medium md:pointer-fine:min-h-6 text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {ta("configureContextLink")}
            </Link>
          </div>
        ) : context.originCourseIds.length === 0 ? (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-pretty text-ink-2">
              {ta("errorOriginCoursesRequired")}
            </p>
            <Link
              href="/estudiante/asignaturas"
              className="inline-flex min-h-11 items-center self-start rounded-sm font-medium md:pointer-fine:min-h-6 text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {ta("chooseCoursesLink")}
            </Link>
          </div>
        ) : choices.groups.length > 0 ? (
          <>
            <AnalysisRequestForm
              // One just asked for leaves the list, and the choice with it.
              key={choices.groups[0]?.options[0]?.id}
              choices={choices}
            />
            <DestinationNote choices={choices} />
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {analyses.length > 0 ? t("allAsked") : ta("noDestinations")}
            </p>
            <DestinationNote choices={choices} />
          </>
        )}
      </section>
    </>
  );
}
