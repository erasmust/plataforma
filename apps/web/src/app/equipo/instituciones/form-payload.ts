import type { EntryKind } from "@ea/institutions";
import {
  formFields,
  type StudyPlanValidityField,
  studyPlanValidityFields,
} from "./sections";

const studyPlanValidityFieldSet = new Set<string>(studyPlanValidityFields);
const asciiBlankPattern = /^[ \t\r\n]*$/;

export type EntryPayloadResult =
  | { ok: true; input: Record<string, FormDataEntryValue | null> }
  | { ok: false; error: "invalid" };

export function buildEntryInput(
  kind: EntryKind,
  data: FormData,
): EntryPayloadResult {
  if (kind !== "studyPlan") {
    return {
      ok: true,
      input: Object.fromEntries(
        formFields(kind).map(({ name }) => [name, data.get(name)]),
      ),
    };
  }

  const input: Record<string, FormDataEntryValue | null> = {};
  for (const { name } of formFields(kind)) {
    const entries = data.getAll(name);
    if (entries.length > 1) return { ok: false, error: "invalid" };

    const entry = entries[0] ?? null;
    if (!studyPlanValidityFieldSet.has(name)) {
      input[name] = entry;
      continue;
    }

    if (entry === null) continue;
    if (typeof entry !== "string") return { ok: false, error: "invalid" };
    if (asciiBlankPattern.test(entry)) continue;

    input[name as StudyPlanValidityField] = entry;
  }

  return { ok: true, input };
}
