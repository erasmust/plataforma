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
  return fields.every((field) => field.trim()) ? JSON.stringify(fields) : null;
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
