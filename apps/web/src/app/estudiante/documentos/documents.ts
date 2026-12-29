import type { ProposalVersionRecord } from "@ea/mobility";
import { proposalPdfFilename } from "../propuestas/pdf-filename";
import { normalizeText } from "../shell/commands";

type Course = {
  title: string;
  code: string;
  creditsValue: string;
  creditsSystem: string;
};
type Saved = Pick<
  ProposalVersionRecord,
  | "id"
  | "draftId"
  | "versionNumber"
  | "destinationInstitutionId"
  | "createdAt"
  | "snapshot"
>;

function course(
  { title, code, creditsValue, creditsSystem }: Course,
  position: number,
) {
  return {
    title,
    code,
    credits: creditsValue,
    system: creditsSystem,
    position,
  };
}

/**
 * Only this projection crosses the server boundary. The original snapshot
 * includes notes, evidence, analysis references and resolved doubts.
 */
/** Why a saved version is not what the student has today. */
type Behind = { kind: "newer"; number: number } | { kind: "changed" } | null;

export function documentIndex(
  versions: readonly Saved[],
  drafts: readonly { id: string; updatedAt: Date }[] = [],
) {
  // The numbers go on when a draft is deleted and made again: the newest one
  // is that of the destination, whatever draft it came from.
  const last = new Map<string, number>();
  for (const { destinationInstitutionId: id, versionNumber } of versions)
    last.set(id, Math.max(versionNumber, last.get(id) ?? 0));
  const edited = new Map(drafts.map((d) => [d.id, d.updatedAt]));
  const behind = (v: Saved): Behind => {
    const number = last.get(v.destinationInstitutionId) ?? v.versionNumber;
    if (number > v.versionNumber) return { kind: "newer", number };
    // As Inicio and Mis propuestas tell it.
    const at = v.draftId ? edited.get(v.draftId) : undefined;
    return at && at > v.createdAt ? { kind: "changed" } : null;
  };
  const entries = versions.map((version) => {
    const {
      id,
      versionNumber,
      destinationInstitutionId,
      snapshot: s,
    } = version;
    const { name, code } = s.destinationInstitution;
    const blocks = s.blocks.map((b) => ({
      id: b.id,
      origin: b.originItems.map(course),
      destination: b.destinationItems.map(course),
    }));
    const searchable = normalizeText(
      [
        name,
        code,
        s.title,
        `v${versionNumber}`,
        ...blocks.flatMap((b) =>
          [...b.origin, ...b.destination].flatMap((c) => [c.title, c.code]),
        ),
      ].join(" "),
    );
    return {
      filename: proposalPdfFilename({
        destinationInstitutionId,
        versionNumber,
        snapshot: s,
      }),
      id,
      behind: behind(version),
      proposalHref:
        version.draftId && edited.has(version.draftId)
          ? `/estudiante/propuestas/${version.draftId}`
          : null,
      number: versionNumber,
      destinationId: destinationInstitutionId,
      name,
      code,
      title: s.title,
      savedAt: s.savedAt,
      year: s.academicYear,
      period: s.period,
      blocks,
      questions: s.doubts
        .filter((d) => !d.resolved)
        .map(({ id, text }) => ({ id, text })),
      searchable,
    };
  });
  entries.sort(
    (a, b) =>
      Date.parse(b.savedAt) - Date.parse(a.savedAt) ||
      b.number - a.number ||
      a.id.localeCompare(b.id),
  );
  // A destination can change its name. Keep the saved label on each version,
  // but use just one filter per institution, named from its latest snapshot.
  const destinations = new Map<string, string>();
  const names = new Map<string, Set<string>>();
  for (const entry of entries) {
    const key = normalizeText(entry.name);
    const owners = names.get(key) ?? new Set<string>();
    owners.add(entry.destinationId);
    names.set(key, owners);
  }
  const documents = entries.map((entry) => {
    const { name, code, destinationId } = entry;
    const label =
      (names.get(normalizeText(name))?.size ?? 0) > 1
        ? `${name} · ${code}`
        : name;
    if (!destinations.has(destinationId))
      destinations.set(destinationId, label);
    return {
      ...entry,
      label,
    };
  });
  return {
    documents,
    destinations: Array.from(destinations, ([id, label]) => ({ id, label })),
  };
}

export type DocumentIndex = ReturnType<typeof documentIndex>;
export type SavedDocument = DocumentIndex["documents"][number];

export function filterDocuments(
  index: DocumentIndex,
  query: string,
  destination: string,
  selectedId?: string,
) {
  const words = normalizeText(query).split(" ").filter(Boolean);
  const items = index.documents.filter(
    (d) =>
      (!destination || d.destinationId === destination) &&
      words.every((word) => d.searchable.includes(word)),
  );
  const selected = items.find((d) => d.id === selectedId) ?? items[0];
  return { items, selected };
}
