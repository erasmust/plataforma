import { listDestinationAnalyses } from "@ea/engine";
import {
  listInstitutionsByIds,
  listPublicInstitutions,
} from "@ea/institutions";
import { getStudentContext, listDestinationInterests } from "@ea/mobility";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../lib/access";
import { AnalyzedAt } from "../_home/analyzed-at";
import { formatCredits } from "../_home/hero";
import { HomeNotice } from "../_home/home-proposal";
import { STATUS_TEXT, StatusIcon, TabBookmark } from "../_home/status-icon";
import {
  type AnalysisListRow,
  analysisList,
  type ListStatus,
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
  a_revisar: { icon: "condicional", text: "text-status-needs-review" },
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
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2.5 rounded-xl border bg-surface px-5 py-4">
      <span className="flex min-w-0 flex-[1_1_240px] items-start gap-2.5">
        <span className="pt-1 text-accent-text">
          <TabBookmark on={row.inStudy} />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          {row.href ? (
            <Link
              href={row.href}
              className="rounded-sm text-[15px] font-semibold text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {row.name}
            </Link>
          ) : (
            <span className="text-[15px] font-semibold text-foreground">
              {row.name}
            </span>
          )}
          <span className="font-data text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
            {[row.code, row.inStudy ? null : t("notInStudy")]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </span>
      <span className="flex flex-[1_1_200px] flex-col gap-0.5">
        <span
          className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${status.text}`}
        >
          <StatusIcon status={status.icon} />
          {t("status", { value: row.status })}
        </span>
        {row.completedAt ? <AnalyzedAt at={row.completedAt} now={now} /> : null}
      </span>
      <span className="flex flex-[0_1_200px] items-center justify-end gap-3">
        {figure && row.figure ? (
          <span className="flex flex-col items-end gap-0.5 font-data text-[13px] text-ink-2 [font-variant-numeric:tabular-nums]">
            <span aria-hidden="true">
              {t("figure", { ...figure, system: row.figure.system })}
            </span>
            <span
              aria-hidden="true"
              className="font-sans text-xs text-muted-foreground"
            >
              {t("figureLabel")}
            </span>
            <span className="sr-only">{th("metricResultadoSr", figure)}</span>
          </span>
        ) : null}
        {row.href ? null : (
          <span className="flex flex-wrap justify-end gap-2">
            <ReanalyzeButton
              destinationId={row.destinationId}
              currentId={null}
              destination={row.name}
            />
          </span>
        )}
      </span>
    </li>
  );
}

export default async function StudentAnalysisListPage() {
  const actor = await requireAccess(
    "student.area.enter",
    "/estudiante/analisis",
  );
  const now = new Date();

  const [contextResult, interestsResult, analysesResult, publicInstitutions] =
    await Promise.all([
      getStudentContext(actor),
      listDestinationInterests(actor),
      listDestinationAnalyses(actor),
      listPublicInstitutions(),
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
  const [institutions, totals, t] = await Promise.all([
    listInstitutionsByIds(
      context ? [context.institutionId, ...destinationIds] : destinationIds,
    ),
    provenTotalsFor(actor, analyses, context),
    getTranslations("StudentMotorList"),
  ]);

  const rows = analysisList({
    interests,
    analyses,
    institutions: institutions.map((i) => ({
      id: i.id,
      name: i.name,
      code: i.code || null,
    })),
    totals,
  });
  const inStudy = new Set(interests);
  const destinationOptions = publicInstitutions.filter(
    (inst) =>
      (!context || inst.id !== context.institutionId) && !inStudy.has(inst.id),
  );
  const ta = await getTranslations("StudentAnalysis");

  return (
    <div className="flex flex-col gap-7">
      <header className="flex flex-col gap-2.5">
        <p className="font-data text-xs tracking-[0.08em] text-label uppercase">
          {t("eyebrow")}
        </p>
        <h1 className="font-display text-[clamp(30px,3.2vw,42px)] leading-[1.12] font-semibold text-balance text-foreground">
          {t("title")}
        </h1>
        <p className="max-w-[60ch] text-[15px] text-pretty text-ink-2">
          {t("lede")}
        </p>
      </header>

      <section aria-labelledby="tus-analisis" className="flex flex-col gap-3">
        <h2 id="tus-analisis" className="sr-only">
          {t("listHeading")}
        </h2>
        {rows.length > 0 ? (
          <ul className="flex flex-col gap-2.5">
            {rows.map((row) => (
              <Row key={row.destinationId} row={row} now={now} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        )}
      </section>

      <section
        aria-labelledby="analizar-otro"
        className="flex flex-col gap-3 rounded-xl border bg-surface px-5 py-5"
      >
        <h2
          id="analizar-otro"
          className="font-display text-[20px] font-semibold text-foreground"
        >
          {t("requestHeading")}
        </h2>
        {!context ? (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-pretty text-ink-2">{ta("noContextBody")}</p>
            <Link
              href="/estudiante/contexto"
              className="self-start rounded-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {ta("configureContextLink")}
            </Link>
          </div>
        ) : destinationOptions.length > 0 ? (
          <AnalysisRequestForm destinations={destinationOptions} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {ta("noDestinations")}
          </p>
        )}
      </section>

      <HomeNotice />
    </div>
  );
}
