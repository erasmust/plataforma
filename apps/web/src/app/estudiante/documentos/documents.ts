import type { ProposalVersionRecord } from "@ea/mobility";
import { normalizeText } from "../shell/commands";

type Course = { title: string; code: string };
type Saved = Pick<
  ProposalVersionRecord,
  "id" | "versionNumber" | "destinationInstitutionId" | "snapshot"
>;

function course({ title, code }: Course, position: number) {
  return { title, code, position };
}

function slug(value: string, maxLength?: number) {
  const normalized = normalizeText(value)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return maxLength === undefined
    ? normalized
    : normalized.slice(0, maxLength).replace(/-+$/g, "");
}

function documentFilename(
  name: string,
  code: string,
  destinationId: string,
  versionNumber: number,
) {
  // Institution IDs are public. Derive local filenames only from this
  // snapshot and the stable institution ID so adding other versions never
  // renames an existing download. Never include account IDs, titles or notes.
  const parts = [
    "propuesta",
    slug(name, 55),
    slug(code, 40),
    slug(destinationId, 64),
    `no-oficial-v${versionNumber}`,
  ].filter(Boolean);
  return `${parts.join("-")}.pdf`;
}

/**
 * Only this projection crosses the server boundary. The original snapshot
 * includes notes, evidence, analysis references and resolved doubts.
 */
export function documentIndex(versions: readonly Saved[]) {
  const entries = versions.map(
    ({ id, versionNumber, destinationInstitutionId, snapshot: s }) => {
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
        id,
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
    },
  );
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
      filename: documentFilename(name, code, destinationId, entry.number),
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
