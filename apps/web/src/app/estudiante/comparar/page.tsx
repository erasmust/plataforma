import {
  listDestinationAnalyses,
  screenDestinationsForStudent,
} from "@ea/engine";
import { getPublicDegree, listInstitutionsByIds } from "@ea/institutions";
import { getStudentContext, listDestinationInterests } from "@ea/mobility";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../lib/access";
import { madridDate } from "../../../lib/madrid-date";
import { HomeNotice } from "../_home/home-proposal";
import { getOriginSelection } from "../_home/origin-selection";
import { provenTotalsFor } from "../analisis/_motor/proven-totals";
import {
  explorerContextSummary,
  explorerView,
  parseExplorerQuery,
} from "./_explorer/explorer";
import { ExplorerCommands } from "./_explorer/explorer-commands";
import { ExplorerViewSection } from "./_explorer/explorer-view";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentExplorer");
  return { title: t("metaTitle") };
}

const PATH = "/estudiante/comparar";

type ExplorerPageProps = {
  searchParams: Promise<{
    q?: string | string[];
    filtro?: string | string[];
    orden?: string | string[];
    destino?: string | string[];
  }>;
};

/**
 * Explorador de destinos (M6-10, ficha approved, D24): the whole offer of
 * the student's call through the deterministic screening, with the studied
 * destinations and, where proven, the engine's recommended credits.
 */
export default async function StudentExplorerPage({
  searchParams,
}: ExplorerPageProps) {
  const actor = await requireAccess("student.area.enter", PATH);
  const now = new Date();
  const [
    params,
    contextResult,
    screeningResult,
    interestsResult,
    analysesResult,
    t,
  ] = await Promise.all([
    searchParams,
    getStudentContext(actor, {}, now),
    screenDestinationsForStudent(actor, { asOf: madridDate(now) }, now),
    listDestinationInterests(actor, {}, now),
    listDestinationAnalyses(actor, {}, now),
    getTranslations("StudentExplorer"),
  ]);

  const context = contextResult.ok ? contextResult.context : null;
  if (!context)
    return (
      <div className="flex flex-col gap-6">
        <h1 className="font-display text-[clamp(30px,3.2vw,42px)] leading-[1.12] font-semibold text-foreground">
          {t("title")}
        </h1>
        <div className="flex max-w-[60ch] flex-col gap-2 rounded-[14px] border bg-surface px-5 py-4 text-sm">
          <p className="font-medium text-foreground">{t("noContextTitle")}</p>
          <p className="text-pretty text-ink-2">{t("noContextBody")}</p>
          <Link
            href="/estudiante/contexto"
            className="self-start rounded-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("configureContextLink")}
          </Link>
        </div>
        <HomeNotice />
      </div>
    );

  const screening = screeningResult.ok
    ? (screeningResult.screening?.destinations ?? [])
    : [];
  const interests = interestsResult.ok ? interestsResult.interests : [];
  const analyses = analysesResult.ok ? analysesResult.analyses : [];
  const screened = new Set(screening.map((s) => s.destinationInstitutionId));
  const missing = interests
    .map((i) => i.destinationInstitutionId)
    .filter((id) => !screened.has(id));

  const [extraInstitutions, totals, degree, selection] = await Promise.all([
    missing.length ? listInstitutionsByIds(missing) : Promise.resolve([]),
    provenTotalsFor(actor, analyses, context),
    getPublicDegree(context.institutionId, context.degreeId),
    getOriginSelection(context),
  ]);
  const summary = explorerContextSummary({
    degree: degree?.name ?? null,
    period: context.period,
    originCourseIds: context.originCourseIds,
    originEditions: selection.selected,
    outsidePlan: selection.outsidePlan,
  });

  const query = parseExplorerQuery(params);
  const input = {
    screening,
    interests: interests.map((i) => ({
      id: i.id,
      destinationInstitutionId: i.destinationInstitutionId,
      offerId: i.offerId,
      priority: i.priority,
      notes: i.notes,
    })),
    extraInstitutions,
    analyses,
    totals,
    query,
    path: PATH,
  };
  const view = explorerView(input);
  // The palette finds any destination of the offer, whatever the filters.
  const all = explorerView({
    ...input,
    query: { ...query, q: "", filters: [], selected: null },
  });

  return (
    <div className="flex flex-col gap-7">
      <ExplorerViewSection view={view} path={PATH} summary={summary} />
      <ExplorerCommands all={all} path={PATH} />
      <HomeNotice />
    </div>
  );
}
