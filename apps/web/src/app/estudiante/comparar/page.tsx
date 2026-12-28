import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../lib/access";
import { HomeAnalysisWatcher } from "../_home/home-watcher";
import {
  type ExplorerSearchParams,
  explorerHref,
  parseExplorerQuery,
} from "./_explorer/explorer";
import { ExplorerCommands } from "./_explorer/explorer-commands";
import { ExplorerViewSection } from "./_explorer/explorer-view";
import { loadExplorer } from "./_explorer/load-explorer";
import { NoContext } from "./_explorer/no-context";
import { EXPLORER_PATH } from "./_explorer/paths";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentExplorer");
  return { title: t("metaTitle") };
}

/**
 * Explorador de destinos (M6-10 and M6-20, D24): the whole offer of the
 * student's call through the deterministic screening, how each chosen course
 * fits in every analysed destination and, where proven, the engine's
 * recommended credits.
 */
export default async function StudentExplorerPage({
  searchParams,
}: {
  searchParams: Promise<ExplorerSearchParams>;
}) {
  const actor = await requireAccess("student.area.enter", EXPLORER_PATH);
  const [params, data, t] = await Promise.all([
    searchParams,
    loadExplorer(actor),
    getTranslations("StudentExplorer"),
  ]);
  if (!data) return <NoContext title={t("title")} />;

  const query = parseExplorerQuery(params);
  // The side-by-side view was here before it had its own page.
  if (query.faceToFace)
    redirect(
      explorerHref(EXPLORER_PATH, query, {
        faceToFace: query.compare.length > 1,
      }),
    );
  const view = data.viewOf(query);
  // The palette finds any destination of the offer, whatever the filters.
  const all = data.viewOf({
    ...query,
    q: "",
    filters: [],
    must: [],
    selected: null,
  });

  return (
    <>
      <ExplorerViewSection
        view={view}
        path={EXPLORER_PATH}
        summary={data.summary}
        fit={data.fit}
        unread={data.unread}
      />
      <HomeAnalysisWatcher watched={data.watched} />
      <ExplorerCommands all={all} path={EXPLORER_PATH} />
    </>
  );
}
