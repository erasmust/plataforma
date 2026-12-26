import { listEditionSnapshotsByIds } from "@ea/catalog";
import {
  getDestinationAnalysis,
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
import { verifiedOriginTotal } from "../analisis/_motor/header";
import { latestByDestination } from "../analisis/_motor/list";
import { verifiedOriginCoverage } from "../analisis/_motor/origin-coverage";
import {
  explorerContextSummary,
  explorerView,
  forChosenCourses,
  parseExplorerQuery,
} from "./_explorer/explorer";
import { ExplorerCommands } from "./_explorer/explorer-commands";
import { ExplorerViewSection, PAGE } from "./_explorer/explorer-view";
import { courseFit } from "./_explorer/fit";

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
    sentido?: string | string[];
    imprescindibles?: string | string[];
    destino?: string | string[];
    elegidos?: string | string[];
    vista?: string | string[];
    cambios?: string | string[];
  }>;
};

/**
 * Explorador de destinos (M6-10 and M6-20, D24): the whole offer of the
 * student's call through the deterministic screening, how each chosen course
 * fits in every analysed destination and, where proven, the engine's
 * recommended credits. Two or three destinations can be put side by side.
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
      <div className={PAGE}>
        <h1 className="font-display text-display font-bold text-foreground">
          {t("title")}
        </h1>
        <div className="flex max-w-[60ch] flex-col items-start gap-3">
          <p className="font-display text-md font-bold text-foreground">
            {t("noContextTitle")}
          </p>
          <p className="text-pretty text-ink-2">{t("noContextBody")}</p>
          <Link
            href="/estudiante/contexto"
            className="inline-flex min-h-11 items-center rounded-md bg-action px-4 text-sm font-medium text-on-action hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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

  // The list does not say which guides each analysis read; its detail does.
  const latest = Promise.all(
    [...latestByDestination(analyses).values()].map(async (a) => {
      if (a.status !== "completed" && a.status !== "needs_review") return a;
      const detail = await getDestinationAnalysis(actor, a.id, now);
      return detail.ok ? detail.analysis : a;
    }),
  );
  const [extraInstitutions, degree, selection, latestAnalyses, editions] =
    await Promise.all([
      missing.length ? listInstitutionsByIds(missing) : Promise.resolve([]),
      getPublicDegree(context.institutionId, context.degreeId),
      getOriginSelection(context),
      latest,
      latest.then((all) =>
        listEditionSnapshotsByIds(
          all.flatMap((a) => [
            ...a.blocks.flatMap((b) => [
              ...b.originCourseEditionIds,
              ...b.destinationCourseEditionIds,
            ]),
            ...(a.inputEditionIds ?? []),
          ]),
        ),
      ),
    ]);
  const results = latestAnalyses.filter(
    (a) => a.status === "completed" || a.status === "needs_review",
  );
  const proof = { editions, originContext: context };
  const totals = new Map(
    results
      .filter((a) => !a.isPartial)
      .map((a) => [a.id, verifiedOriginTotal({ analysis: a, ...proof })]),
  );
  const summary = explorerContextSummary({
    degree: degree?.name ?? null,
    period: context.period,
    languages: context.languages,
    originCourseIds: context.originCourseIds,
    originEditions: selection.selected,
    outsidePlan: selection.outsidePlan,
  });

  const fit = courseFit({
    context,
    originEditions: selection.selected,
    titles: selection.titles,
    analyses: latestAnalyses,
    editions,
    evidence: new Map(
      results.map((a) => [
        a.id,
        new Set(
          verifiedOriginCoverage({
            analysis: a,
            ...proof,
          })?.uncoveredEditions.map((e) => e.courseId),
        ),
      ]),
    ),
  });

  const asked = parseExplorerQuery(params);
  const chosen = new Map(fit.courses.map((c, i) => [c.courseId, i]));
  const query = forChosenCourses(asked, (id) => chosen.has(id));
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
    fitOf: (destinationId: string, courseId: string) =>
      fit.byDestination.get(destinationId)?.[chosen.get(courseId) ?? -1]
        ?.status,
    query,
    path: PATH,
  };
  const view = explorerView(input);
  // The palette finds any destination of the offer, whatever the filters.
  const all = explorerView({
    ...input,
    query: {
      ...query,
      q: "",
      filters: [],
      must: [],
      selected: null,
      faceToFace: false,
    },
  });

  return (
    <>
      <ExplorerViewSection
        view={view}
        path={PATH}
        summary={summary}
        fit={fit}
        unread={{
          offer: !screeningResult.ok,
          own: !interestsResult.ok || !analysesResult.ok,
        }}
        footer={<HomeNotice />}
      />
      <ExplorerCommands all={all} path={PATH} />
    </>
  );
}
