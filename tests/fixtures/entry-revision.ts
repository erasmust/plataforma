import { type EntryKind, entryRevision, listEntries } from "@ea/institutions";

/** The marker that an edit form carries for the record it has read. */
export async function revisionOf(kind: EntryKind, id: string) {
  const record = (await listEntries(kind)).find((entry) => entry.id === id);
  if (!record) throw new Error(`Missing ${kind}`);
  return entryRevision(record);
}
