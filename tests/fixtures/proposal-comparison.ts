import { type Actor, authorize } from "@ea/identity";
import type {
  ProposalBlockItem,
  ProposalCitation,
  ProposalSnapshotEdition,
} from "@ea/mobility";
import { resourceFromProposalRow } from "../../packages/core/mobility/src/proposal-auth.ts";

type Values = Pick<
  ProposalBlockItem,
  | "courseId"
  | "editionId"
  | "creditsValue"
  | "creditsSystem"
  | "period"
  | "academicYear"
> &
  Pick<ProposalSnapshotEdition, "institutionId"> & {
    guideVersionId: string;
    campusId: string;
    equivalenceIds: readonly string[];
  };

const fields = [
  "courseId",
  "editionId",
  "guideVersionId",
  "creditsValue",
  "creditsSystem",
  "period",
  "campusId",
  "institutionId",
  "academicYear",
  "equivalenceIds",
] as const satisfies readonly (keyof Values)[];

type Field = (typeof fields)[number];
type Source = Pick<ProposalCitation, "sourceUrl" | "quote">;
type Line = Pick<ProposalBlockItem, "code" | "title"> & {
  values: Partial<Values>;
  sources: Partial<Record<Field, Source>>;
};

export type Version = {
  id: string;
  userId: string;
  originInstitutionId: string;
  // Only an explicit proposal line key establishes continuity across snapshots.
  lines: ReadonlyMap<string, Line>;
};

function evidence(line: Line, field: Field) {
  const source = line.sources[field];
  const value = line.values[field];
  if (
    !source?.sourceUrl.trim() ||
    value == null ||
    (typeof value === "string" && !value.trim()) ||
    (field === "period" && value === "desconocido")
  )
    return null;
  // The fictitious source prints one field and its exact value per line.
  if (source.quote !== `${field} = ${value}`) return null;
  return {
    quote: source.quote,
    sourceUrl: source.sourceUrl,
    value: typeof value === "string" ? value : value.toSorted(),
  };
}

function compareLine(before: Line, after: Line) {
  return fields.map((field) => {
    const from = evidence(before, field);
    const to = evidence(after, field);
    const status =
      !from || !to
        ? "unknown"
        : JSON.stringify(from.value) === JSON.stringify(to.value)
          ? "unchanged"
          : "changed";
    return { field, status, from, to } as const;
  });
}

export function compareProposals(
  actor: Actor,
  before: Version,
  after: Version,
  now: Date,
) {
  const canRead = (version: Version) =>
    authorize(
      actor,
      "student.proposals.manage",
      resourceFromProposalRow(version),
      now,
    ).allowed;
  const canReadBefore = canRead(before);
  const canReadAfter = canRead(after);
  if (!canReadBefore || !canReadAfter)
    return { ok: false, error: "forbidden" } as const;

  const keys = new Set([...before.lines.keys(), ...after.lines.keys()]);
  const lines = Array.from(keys, (key) => {
    const from = before.lines.get(key);
    const to = after.lines.get(key);
    if (from && to)
      return { key, kind: "matched", fields: compareLine(from, to) } as const;
    const line = from ?? to;
    if (!line) throw new Error("Missing proposal line");
    return {
      key,
      kind: from ? "removed" : "added",
      fields: fields.map((field) => ({
        field,
        evidence: evidence(line, field),
      })),
    } as const;
  });
  return { ok: true, before: before.id, after: after.id, lines } as const;
}
