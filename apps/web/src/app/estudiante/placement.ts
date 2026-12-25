import { publicSourceLink } from "../equipo/source-link";

export type Placement = {
  offerId: string;
  campusId: string;
  destinationInstitutionId: string;
  academicYear: string;
};

export type PlacementScope = Placement & { period: "S1" | "S2" };

export type PlacementEvidence = PlacementScope & {
  sourceQuote: string;
  sourceUrl: string;
};

// Check the synthetic source without altering its literal text. This does
// not replace editorial review or personal-data removal for real sources.
export function hasEvidenceText(value: string | null) {
  return (
    !!value &&
    !value.includes("@") &&
    /[\p{L}\p{N}]/u.test(
      value.replace(/\p{Default_Ignorable_Code_Point}/gu, ""),
    )
  );
}

export function isVisibleIdentifier(value: string) {
  // Require a visible letter or number. A braille blank is a symbol, not
  // whitespace, and format controls are not all default-ignorable.
  return (
    hasEvidenceText(value) &&
    value === value.trim() &&
    !/[\p{Default_Ignorable_Code_Point}\p{C}\p{Zl}\p{Zp}\u2800]/u.test(value)
  );
}

export function placementKey(scope: PlacementScope) {
  const { offerId, campusId, destinationInstitutionId, academicYear, period } =
    scope;
  const fields = [
    offerId,
    campusId,
    destinationInstitutionId,
    academicYear,
    period,
  ];
  // Never repair a malformed identity into a match with another offer.
  if (period !== "S1" && period !== "S2") return null;
  return fields.every(isVisibleIdentifier) ? JSON.stringify(fields) : null;
}

export function evidenceKey(evidence: PlacementEvidence) {
  if (
    !evidence.sourceQuote.trim() ||
    /[\s\\]/.test(evidence.sourceUrl) ||
    !publicSourceLink(evidence.sourceUrl)
  )
    return null;
  return placementKey(evidence);
}
