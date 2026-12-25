export type PlanValidityRecord = {
  validFrom?: string | null;
  validUntil?: string | null;
  validAcademicYear?: string | null;
};

export type StudyPlanValidityMode = "dates" | "academicYear";

export type ResolvedPlanValidity =
  | {
      mode: "dates";
      validFrom: string;
      validUntil: string | null;
    }
  | {
      mode: "academicYear";
      validAcademicYear: string;
    }
  | {
      mode: "unknown";
    };

function nonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  return value.trim().length > 0 ? value : null;
}

export function resolvePlanValidity(
  record: PlanValidityRecord,
): ResolvedPlanValidity {
  const validFrom = nonEmpty(record.validFrom);
  const validUntil = nonEmpty(record.validUntil);
  const validAcademicYear = nonEmpty(record.validAcademicYear);

  if (validFrom !== null && validAcademicYear === null) {
    return { mode: "dates", validFrom, validUntil };
  }
  if (validAcademicYear !== null && validFrom === null && validUntil === null) {
    return { mode: "academicYear", validAcademicYear };
  }
  return { mode: "unknown" };
}

export function initialStudyPlanValidityMode(
  record?: PlanValidityRecord | null,
): StudyPlanValidityMode {
  if (
    record &&
    nonEmpty(record.validFrom) === null &&
    nonEmpty(record.validAcademicYear) !== null
  ) {
    return "academicYear";
  }
  return "dates";
}

export function formatCompactPlanValidity(
  record: PlanValidityRecord,
  labels: {
    academicYear: (academicYear: string) => string;
    unknown: string;
  },
): string {
  const resolved = resolvePlanValidity(record);
  if (resolved.mode === "dates") return resolved.validFrom;
  if (resolved.mode === "academicYear") {
    return labels.academicYear(resolved.validAcademicYear);
  }
  return labels.unknown;
}

export function formatDetailedPlanValidity(
  record: PlanValidityRecord,
  labels: {
    from: (from: string) => string;
    range: (from: string, until: string) => string;
    academicYear: (academicYear: string) => string;
    unknown: string;
  },
): string {
  const resolved = resolvePlanValidity(record);
  if (resolved.mode === "dates") {
    return resolved.validUntil
      ? labels.range(resolved.validFrom, resolved.validUntil)
      : labels.from(resolved.validFrom);
  }
  if (resolved.mode === "academicYear") {
    return labels.academicYear(resolved.validAcademicYear);
  }
  return labels.unknown;
}
