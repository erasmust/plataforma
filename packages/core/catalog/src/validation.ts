import type { ExtractedFieldName } from "@ea/sources";
import { z } from "zod";

/** What exactly a selected plan or academic year fails to prove. */
export type PublicationIssue =
  | "guide_year"
  | "plan_missing"
  | "plan_unavailable"
  | "plan_institution"
  | "plan_source"
  | "plan_source_scope"
  | "plan_centre"
  | "plan_repeated"
  | "plan_validity"
  | "plan_quote"
  | "plan_code";

export class CatalogError extends Error {
  override name = "CatalogError";
  constructor(
    readonly reason:
      | "institution_missing"
      | "course_missing"
      | "plan_issuer_mismatch"
      | "plan_course_conflict"
      | "extraction_invalid"
      | "extraction_unreviewed"
      | "fragment_invalid"
      | "edition_missing"
      | "edition_published"
      | "edition_not_published"
      | "edition_provenance_conflict"
      | "embedding_invalid"
      | "embedding_conflict"
      | "capture_not_newer",
    readonly detail?: PublicationIssue,
  ) {
    super(reason);
  }
}

export const id = z.uuid();
export const nonBlank = z.string().regex(/\S/);
export const academicYear = z
  .string()
  .regex(/^[1-9][0-9]{3}-[0-9]{2}$/)
  .refine(
    (year) => (Number(year.slice(0, 4)) + 1) % 100 === Number(year.slice(5)),
  );
export const period = z.enum(["S1", "S2", "anual", "desconocido"]);
export type Period = z.infer<typeof period>;

const field = z.enum([
  "code",
  "title",
  "credits",
  "period",
  "languages",
  "contents",
  "learningOutcomes",
] satisfies ExtractedFieldName[]);
export const fragmentRefs = z.partialRecord(field, z.array(id).nonempty());
export type FieldFragmentRefs = z.infer<typeof fragmentRefs>;

export const creditValue = z
  .string()
  .regex(/^[0-9]+(?:\.[0-9]+)?$/)
  .refine((value) => /[1-9]/.test(value), "Credits must be positive");

export function canonicalCredit(value: string): string {
  const [whole = "", fraction] = value.split(".");
  const integer = whole.replace(/^0+(?=[0-9])/, "");
  const decimals = fraction?.replace(/0+$/, "");
  return decimals ? `${integer}.${decimals}` : integer;
}
