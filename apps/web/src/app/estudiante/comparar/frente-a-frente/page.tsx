import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../../lib/access";
import { HomeNotice } from "../../_home/home-proposal";
import {
  type ExplorerSearchParams,
  finalistIds,
  parseExplorerQuery,
} from "../_explorer/explorer";
import {
  comparisonCandidates,
  ExplorerComparison,
} from "../_explorer/explorer-comparison";
import { loadExplorer } from "../_explorer/load-explorer";
import { NoContext } from "../_explorer/no-context";
import { EXPLORER_PATH, FACE_PATH } from "../_explorer/paths";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentExplorer");
  return { title: t("comparisonTitle") };
}

/**
 * Two or three destinations side by side (M6-20, M6-25): the ones ticked in
 * the table, which the address holds, or else the student's finalists.
 */
export default async function ComparisonPage({
  searchParams,
}: {
  searchParams: Promise<ExplorerSearchParams>;
}) {
  const actor = await requireAccess("student.area.enter", FACE_PATH);
  const [params, data, t] = await Promise.all([
    searchParams,
    loadExplorer(actor),
    getTranslations("StudentExplorer"),
  ]);
  if (!data) return <NoContext title={t("compareTitle")} />;

  const asked = parseExplorerQuery(params);
  // Every destination, whatever the search the address keeps.
  const everything = data.viewOf(parseExplorerQuery({}));
  const view = data.viewOf({
    ...asked,
    compare:
      params.elegidos === undefined
        ? finalistIds(everything.rows)
        : asked.compare,
    faceToFace: true,
  });
  return (
    <ExplorerComparison
      view={view}
      path={EXPLORER_PATH}
      fit={data.fit}
      unread={data.unread}
      candidates={comparisonCandidates(everything.rows, view.query.compare)}
      footer={<HomeNotice />}
    />
  );
}
