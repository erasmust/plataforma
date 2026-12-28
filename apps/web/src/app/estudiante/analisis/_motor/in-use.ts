import { listCurrentAnalysisEditions } from "@ea/catalog";
import type { AnalysisDetailRecord } from "@ea/engine";
import type { StudentContextRecord } from "@ea/mobility";
import {
  editionsInUse,
  getOriginSelection,
} from "../../_home/origin-selection";

/**
 * Today's guides of the courses in the blocks of an analysis. Nothing is read
 * when its blocks cannot be added anyway, nor the rest of the catalogue.
 */
export async function analysisEditionsInUse(
  analysis: Pick<
    AnalysisDetailRecord,
    "status" | "isPartial" | "destinationInstitutionId" | "blocks"
  >,
  context: StudentContextRecord | null,
  editions: readonly { editionId: string; courseId: string }[],
): Promise<Set<string>> {
  if (!context || analysis.status !== "completed" || analysis.isPartial)
    return new Set();
  const ids = new Set(
    analysis.blocks.flatMap((b) => b.destinationCourseEditionIds),
  );
  const [{ selected }, destination] = await Promise.all([
    getOriginSelection(context),
    listCurrentAnalysisEditions({
      institutionId: analysis.destinationInstitutionId,
      courseIds: [
        ...new Set(
          editions.filter((e) => ids.has(e.editionId)).map((e) => e.courseId),
        ),
      ],
    }),
  ]);
  return editionsInUse(context, selected, destination);
}
