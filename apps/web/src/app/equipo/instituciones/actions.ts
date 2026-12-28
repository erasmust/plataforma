"use server";

import { type EntryKind, type SaveResult, saveEntry } from "@ea/institutions";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccess } from "../../../lib/access";
import { buildEntryInput } from "./form-payload";
import {
  entryKinds,
  institutionsPath,
  manageInstitutions,
  sectionPath,
} from "./sections";

export async function saveInstitutionEntry(
  kind: EntryKind,
  id: string | null,
  _previous: SaveResult | null,
  data: FormData,
): Promise<SaveResult> {
  const actor = await requireAccess(manageInstitutions, institutionsPath);
  if (!entryKinds.includes(kind) || !(data instanceof FormData)) {
    return { ok: false, error: "invalid" };
  }
  const payload = buildEntryInput(kind, data);
  if (!payload.ok) return payload;
  const path = sectionPath(kind);
  const text = (name: string) => {
    const value = data.get(name);
    return typeof value === "string" ? value : undefined;
  };
  const newId = text("newId");
  const result = await saveEntry(kind, id, payload.input, actor.userId, {
    expectedRevision: text("expectedRevision"),
    ...(newId !== undefined && { newId }),
  });
  if (!result.ok) return result;
  // Going back must not offer the form with the values read before saving.
  revalidatePath(path);
  redirect(`${path}?guardado=1`);
}
