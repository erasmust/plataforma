import type { ExtractedFields } from "@ea/sources";

/** Fields without which the catalogue never accepts an edition. */
export function publicationGaps(
  fields: Pick<ExtractedFields, "code" | "title" | "credits">,
) {
  return (["code", "title", "credits"] as const).filter((field) => {
    const value = fields[field];
    return typeof value === "string" ? !value.trim() : !value;
  });
}
