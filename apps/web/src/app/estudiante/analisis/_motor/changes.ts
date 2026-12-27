import type { EditionSnapshotRecord } from "@ea/catalog";
import type {
  AnalysisBlockRecord,
  AnalysisChangeRecord,
  AnalysisDetailRecord,
} from "@ea/engine";
import { madridDate } from "../../../../lib/madrid-date";
import { formatAcademicYear } from "../../_home/hero";

/**
 * Changes of the Motor (M6-09, block 4; ficha sections 2 and 5): the band
 * that says what changed when the analysis needs review, which blocks it
 * touches, and the «Cambios en el tiempo» of each block. Everything comes
 * from the guides' capture dates, the analysis date and the invalidation
 * events the engine records; there are no precedents (decision 1).
 */

type Edition = Pick<
  EditionSnapshotRecord,
  "editionId" | "institutionId" | "title" | "academicYear" | "capturedAt"
>;

export type ReviewItem =
  | {
      kind: "guia";
      course: string | null;
      side: "origen" | "destino" | null;
      at: string;
    }
  | { kind: "norma"; at: string };

/** Changes that put the analysis under review, newest first. */
export function motorReview(input: {
  analysis: AnalysisDetailRecord;
  editions: readonly Edition[];
}): ReviewItem[] | null {
  const a = input.analysis;
  if (a.status !== "needs_review") return null;
  const editionById = new Map(input.editions.map((e) => [e.editionId, e]));
  const sideOf = (institutionId: string | undefined) =>
    institutionId === a.originInstitutionId
      ? "origen"
      : institutionId === a.destinationInstitutionId
        ? "destino"
        : null;
  return [...(a.changes ?? [])]
    .sort((x, y) => y.at.getTime() - x.at.getTime())
    .map((c): ReviewItem => {
      if (c.kind === "rule_version_published")
        return { kind: "norma", at: c.at.toISOString() };
      const edition = editionById.get(c.previousVersionId);
      return {
        kind: "guia",
        course: edition?.title ?? null,
        side: sideOf(edition?.institutionId),
        at: c.at.toISOString(),
      };
    });
}

/** The changes that touch a block: one of its guides or one of its rules. */
export function blockChanges(
  block: AnalysisBlockRecord,
  changes: readonly AnalysisChangeRecord[],
): AnalysisChangeRecord[] {
  const editions = new Set([
    ...block.originCourseEditionIds,
    ...block.destinationCourseEditionIds,
  ]);
  const rules = new Set(
    block.ruleVerdicts
      .map((v) => v.ruleId)
      .filter((id): id is string => id !== null),
  );
  return changes.filter((c) =>
    c.kind === "course_edition_superseded"
      ? editions.has(c.previousVersionId)
      : rules.has(c.previousVersionId),
  );
}

export type TimelineEntry =
  | {
      kind: "captura";
      at: string;
      side: "origen" | "destino";
      courses: string[];
      years: string[];
    }
  | { kind: "analisis"; at: string }
  | {
      kind: "guia";
      at: string;
      side: "origen" | "destino";
      course: string;
    }
  | { kind: "norma"; at: string };

/** «Cambios en el tiempo» of a block, newest first. */
export function blockTimeline(input: {
  analysis: AnalysisDetailRecord;
  block: AnalysisBlockRecord;
  editions: readonly Edition[];
}): TimelineEntry[] {
  const { analysis: a, block: b } = input;
  const editionById = new Map(input.editions.map((e) => [e.editionId, e]));
  const entries: TimelineEntry[] = [];

  // One capture entry per side and day in Madrid, as shown, with the guides captured that day.
  for (const [side, ids] of [
    ["origen", b.originCourseEditionIds],
    ["destino", b.destinationCourseEditionIds],
  ] as const) {
    const byDay = new Map<string, { at: Date; editions: Edition[] }>();
    for (const id of ids) {
      const e = editionById.get(id);
      if (!e?.capturedAt) continue;
      const key = madridDate(e.capturedAt);
      const group = byDay.get(key) ?? { at: e.capturedAt, editions: [] };
      if (e.capturedAt > group.at) group.at = e.capturedAt;
      group.editions.push(e);
      byDay.set(key, group);
    }
    for (const group of byDay.values())
      entries.push({
        kind: "captura",
        at: group.at.toISOString(),
        side,
        courses: group.editions.map((e) => e.title),
        years: [
          ...new Set(
            group.editions.map((e) => formatAcademicYear(e.academicYear)),
          ),
        ].sort(),
      });
  }

  if (a.completedAt)
    entries.push({ kind: "analisis", at: a.completedAt.toISOString() });

  for (const c of blockChanges(b, a.changes ?? [])) {
    if (c.kind === "rule_version_published") {
      entries.push({ kind: "norma", at: c.at.toISOString() });
      continue;
    }
    const e = editionById.get(c.previousVersionId);
    entries.push({
      kind: "guia",
      at: c.at.toISOString(),
      side: b.originCourseEditionIds.includes(c.previousVersionId)
        ? "origen"
        : "destino",
      course: e?.title ?? "",
    });
  }

  // Newest first; on the same instant, what happened later in the flow first.
  const order = { captura: 0, analisis: 1, norma: 2, guia: 2 };
  return entries.sort(
    (x, y) => y.at.localeCompare(x.at) || order[y.kind] - order[x.kind],
  );
}
