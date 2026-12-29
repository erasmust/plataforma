import type { ProposalBlock } from "@ea/mobility";
import { formatAcademicYear } from "../../_home/hero";
import { type PdfVersion, proposalPdfFilename } from "../pdf-filename";
import { type CreditTotal, proposalTotal } from "./state";

/**
 * Frame of «Mis propuestas» (M6-11, block 1; ficha sections 2 and 3, canvas
 * `Propuestas.dc.html`): route, title, one tab per destination, where the
 * draft stands against its last immutable version, and the exact credits of
 * origin and destination. Pure: everything comes from the student's
 * own drafts and versions, already authorised.
 */

type BlockStatus = Pick<ProposalBlock, "id" | "status">;

type Draft = {
  id: string;
  title: string;
  academicYear: string | null;
  destinationInstitutionId: string;
  updatedAt: Date;
  blocks: readonly Pick<ProposalBlock, "originItems" | "destinationItems">[];
};

type Version = PdfVersion & {
  id: string;
  draftId: string | null;
  createdAt: Date;
  snapshot: { blocks: readonly BlockStatus[] };
};

export type ProposalFrameInput = {
  draft: Draft;
  /** What each of its blocks can say today: what a new version would freeze. */
  today: readonly BlockStatus[];
  drafts: readonly Draft[];
  versions: readonly Version[];
  institutions: readonly { id: string; name: string }[];
};

export type ProposalTab = {
  draftId: string;
  destination: string;
  href: string;
  current: boolean;
  versionCount: number;
  /** Zero before the first save. Numbers continue across drafts of the destination. */
  latestVersionNumber: number;
};

/** Where the draft stands against its last version. */
export type DraftState =
  | { kind: "sin_versiones" }
  | {
      kind: "sin_guardar";
      base: number;
      /** The student changed nothing: only what its evaluations are worth. */
      onlyStatuses?: true;
    }
  | { kind: "guardado"; version: number };

export type ProposalBalance =
  /** Null when a side cannot be added up: it has several systems, or a course
   * with two amounts. */
  | {
      kind: "totales";
      origin: CreditTotal | null;
      destination: CreditTotal | null;
    }
  | { kind: "vacio" };

export type ProposalFrame = {
  /** «2026/27», when the draft has a year. */
  academicYear: string | null;
  title: string;
  destination: string;
  tabs: ProposalTab[];
  state: DraftState;
  balance: ProposalBalance;
  /** For the «NO OFICIAL» PDF: only a saved version can be exported. */
  lastVersion: { id: string; number: number; filename: string } | null;
  /** Saved versions of destinations whose draft was deleted. */
  deletedVersions: number;
};

const draftHref = (id: string) => `/estudiante/propuestas/${id}`;

function balanceOf(blocks: Draft["blocks"]): ProposalBalance {
  if (blocks.length === 0) return { kind: "vacio" };
  return {
    kind: "totales",
    origin: proposalTotal(blocks.flatMap((b) => b.originItems)),
    destination: proposalTotal(blocks.flatMap((b) => b.destinationItems)),
  };
}

type DraftRef = Pick<Draft, "id" | "destinationInstitutionId">;
type VersionRef = Pick<Version, "draftId" | "destinationInstitutionId">;

// A destination can have a new draft after deletion. Its earlier versions
// remain in the owner's history but do not describe the replacement draft.
export function versionsOfDraft<T extends VersionRef>(
  draft: DraftRef,
  versions: readonly T[],
): T[] {
  return versions.filter(
    (v) =>
      v.draftId === draft.id &&
      v.destinationInstitutionId === draft.destinationInstitutionId,
  );
}

export function versionsWithoutDraft<T extends VersionRef>(
  drafts: readonly DraftRef[],
  versions: readonly T[],
): T[] {
  const destinations = new Map(
    drafts.map((draft) => [draft.id, draft.destinationInstitutionId]),
  );
  return versions.filter(
    (v) =>
      v.draftId === null ||
      destinations.get(v.draftId) !== v.destinationInstitutionId,
  );
}

function statusesDiffer(
  today: readonly BlockStatus[],
  frozen: readonly BlockStatus[],
): boolean {
  const before = new Map(frozen.map((b) => [b.id, b.status]));
  return today.some((b) => before.has(b.id) && before.get(b.id) !== b.status);
}

export function proposalFrame(input: ProposalFrameInput): ProposalFrame {
  const { draft } = input;
  const name = new Map(input.institutions.map((i) => [i.id, i.name]));
  // One tab per destination: its most recently edited draft.
  const byDestination = new Map<string, Draft>();
  for (const d of [...input.drafts].sort(
    (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
  ))
    if (!byDestination.has(d.destinationInstitutionId))
      byDestination.set(d.destinationInstitutionId, d);
  byDestination.set(draft.destinationInstitutionId, draft);
  const summary = new Map<string, { count: number; latest: Version }>();
  for (const version of input.versions) {
    const owner = byDestination.get(version.destinationInstitutionId);
    if (!owner || owner.id !== version.draftId) continue;
    const previous = summary.get(owner.id);
    summary.set(owner.id, {
      count: (previous?.count ?? 0) + 1,
      latest:
        previous && previous.latest.versionNumber > version.versionNumber
          ? previous.latest
          : version,
    });
  }
  const tabs = [...byDestination.values()]
    .map((d) => ({
      draftId: d.id,
      destination: name.get(d.destinationInstitutionId) ?? "",
      href: draftHref(d.id),
      current: d.id === draft.id,
      versionCount: summary.get(d.id)?.count ?? 0,
      latestVersionNumber: summary.get(d.id)?.latest.versionNumber ?? 0,
    }))
    .sort((a, b) => a.destination.localeCompare(b.destination, "es"));

  const last = summary.get(draft.id)?.latest;
  const state: DraftState = !last
    ? { kind: "sin_versiones" }
    : draft.updatedAt > last.createdAt
      ? { kind: "sin_guardar", base: last.versionNumber }
      : statusesDiffer(input.today, last.snapshot.blocks)
        ? { kind: "sin_guardar", base: last.versionNumber, onlyStatuses: true }
        : { kind: "guardado", version: last.versionNumber };

  return {
    academicYear: draft.academicYear
      ? formatAcademicYear(draft.academicYear)
      : null,
    title: draft.title,
    destination: name.get(draft.destinationInstitutionId) ?? "",
    tabs,
    state,
    balance: balanceOf(draft.blocks),
    lastVersion: last
      ? {
          id: last.id,
          number: last.versionNumber,
          filename: proposalPdfFilename(last),
        }
      : null,
    deletedVersions: versionsWithoutDraft(
      [...input.drafts, draft],
      input.versions,
    ).length,
  };
}

/** `/estudiante/propuestas` opens the draft edited last (decision 7). */
export function latestDraftId(
  drafts: readonly Pick<Draft, "id" | "updatedAt">[],
): string | null {
  return (
    [...drafts].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0]
      ?.id ?? null
  );
}
