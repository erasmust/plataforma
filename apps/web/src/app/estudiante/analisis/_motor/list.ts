import {
  type AnalysisDetailRecord,
  type AnalysisStatus,
  sumExactCredits,
} from "@ea/engine";
import { isOutdated, type SavedSelection } from "../../_home/course-result";

/**
 * «Tus análisis» (M6-09, block 5; ficha section 6): one row per destination
 * in study, plus any other destination the student already analysed, with
 * the status of its latest analysis and, when there is a result, its
 * recommended origin credits of the total that analysis proved.
 */

export type ListStatus =
  | "completado"
  | "a_revisar"
  /** Computed before the last change of the courses or the profile (D20). */
  | "anterior"
  | "parcial"
  | "analizando"
  | "fallido"
  | "sin_analisis";

export type AnalysisListRow = {
  destinationId: string;
  name: string;
  code: string | null;
  inStudy: boolean;
  status: ListStatus;
  /** When the latest analysis finished, for «Analizado hace…». */
  completedAt: string | null;
  /** Recommended origin credits of the total the analysis proved. */
  figure: { recommended: string; total: string; system: string } | null;
  /** The Motor of the latest analysis; null when there is none yet. */
  href: string | null;
  analysisId: string | null;
  /** Whether asking for it, or again, is what the row is waiting for. */
  request: boolean;
};

type Analysis = Pick<
  AnalysisDetailRecord,
  | "id"
  | "contextId"
  | "destinationInstitutionId"
  | "status"
  | "isPartial"
  | "createdAt"
  | "completedAt"
> & {
  blocks: readonly {
    status: AnalysisDetailRecord["blocks"][number]["status"];
    originCreditsTotal: string;
  }[];
};

/** Nothing yet, or a result that no longer stands or was never read. */
const ASKS: ReadonlySet<ListStatus> = new Set([
  "sin_analisis",
  "a_revisar",
  "anterior",
  "fallido",
  "parcial",
]);

export type AnalysisListInput = {
  /** Destinations in study, in the student's order. */
  interests: readonly string[];
  analyses: readonly Analysis[];
  /** What the student has saved now; null without a profile. */
  selection: SavedSelection | null;
  institutions: readonly { id: string; name: string; code: string | null }[];
  /**
   * Origin credits each analysis was computed for, by analysis id: only
   * when the Motor can prove them (same rule as its headline). Without it
   * there is no figure, so old and current data are never mixed.
   */
  totals: ReadonlyMap<string, { credits: string; system: string } | null>;
};

function statusOf(a: Analysis, selection: SavedSelection | null): ListStatus {
  const byStatus: Record<AnalysisStatus, ListStatus> = {
    queued: "analizando",
    running: "analizando",
    failed: "fallido",
    needs_review: "a_revisar",
    completed: "completado",
  };
  const status = byStatus[a.status];
  if (status !== "completado" && status !== "a_revisar") return status;
  if (selection && isOutdated(a, selection)) return "anterior";
  return status === "completado" && a.isPartial ? "parcial" : status;
}

/** The latest analysis of each destination (newest, then highest id). */
export function latestByDestination<A extends Analysis>(
  analyses: readonly A[],
): Map<string, A> {
  const latest = new Map<string, A>();
  for (const a of analyses) {
    const best = latest.get(a.destinationInstitutionId);
    if (
      !best ||
      a.createdAt > best.createdAt ||
      (a.createdAt.getTime() === best.createdAt.getTime() && a.id > best.id)
    )
      latest.set(a.destinationInstitutionId, a);
  }
  return latest;
}

export function analysisList(input: AnalysisListInput): AnalysisListRow[] {
  const latest = latestByDestination(input.analyses);
  const institution = new Map(input.institutions.map((i) => [i.id, i]));
  const study = [...new Set(input.interests)];
  const others = [...latest.values()]
    .filter((a) => !study.includes(a.destinationInstitutionId))
    .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())
    .map((a) => a.destinationInstitutionId);

  return [...study, ...others].map((id): AnalysisListRow => {
    const a = latest.get(id) ?? null;
    const inst = institution.get(id);
    const status = a ? statusOf(a, input.selection) : "sin_analisis";
    const withResult = status === "completado" || status === "a_revisar";
    const recommended =
      a && withResult
        ? a.blocks
            .filter((b) => b.status === "recomendada")
            .map((b) => b.originCreditsTotal)
        : [];
    return {
      destinationId: id,
      name: inst?.name ?? "",
      code: inst?.code || null,
      inStudy: study.includes(id),
      status,
      // The list reads this date as «Analizado hace…»: a failure has none.
      completedAt:
        status === "fallido" ? null : (a?.completedAt?.toISOString() ?? null),
      figure: (() => {
        const total = a && withResult ? input.totals.get(a.id) : null;
        return total
          ? {
              recommended: recommended.length
                ? sumExactCredits(recommended)
                : "0",
              total: total.credits,
              system: total.system,
            }
          : null;
      })(),
      href: a ? `/estudiante/analisis/${a.id}` : null,
      analysisId: a?.id ?? null,
      request: ASKS.has(status),
    };
  });
}
