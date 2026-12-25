type CardSubject = {
  id: string;
  code: string;
  title: string;
  creditsValue: string;
  creditsSystem: string;
  sourceUrl: string;
  quote: string;
  notes: string;
};

type CardDoubt = {
  id: string;
  subjectId: string;
  text: string;
};

export type CardVersion = {
  versionId: string;
  ownerId: string;
  institutionId: string;
  centreId: string;
  caseCode: string;
  destinationId: string;
  academicYear: string;
  period: string;
  versionNumber: number;
  title: string;
  subjects: Array<CardSubject>;
  doubts: Array<CardDoubt>;
};

export type VersionCard = {
  versionNumber: number;
  destinationId: string;
  academicYear: string;
  period: string;
  subjects: Array<{
    code: string;
    title: string;
    creditsValue: string;
    creditsSystem: string;
    sourceUrl: string;
    quote: string;
    questions: string[];
  }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && value.trim() === value
  );
}

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isSourceUrl(value: unknown): value is string {
  if (!isIdentifier(value)) return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.hostname.length > 0 &&
      url.username === "" &&
      url.password === ""
    );
  } catch {
    return false;
  }
}

function hasValidHeader(version: CardVersion): boolean {
  return (
    isRecord(version) &&
    Number.isSafeInteger(version.versionNumber) &&
    version.versionNumber >= 1 &&
    isIdentifier(version.versionId) &&
    isIdentifier(version.ownerId) &&
    isIdentifier(version.institutionId) &&
    isIdentifier(version.centreId) &&
    isIdentifier(version.caseCode) &&
    isIdentifier(version.destinationId) &&
    isIdentifier(version.academicYear) &&
    isIdentifier(version.period) &&
    typeof version.title === "string" &&
    Array.isArray(version.subjects) &&
    version.subjects.length > 0 &&
    Array.isArray(version.doubts)
  );
}

function collectSubjects(subjects: readonly CardSubject[]): Set<string> | null {
  const ids = new Set<string>();
  const normalizedIds = new Set<string>();
  const normalizedCodes = new Set<string>();
  for (const subject of subjects) {
    if (
      !isRecord(subject) ||
      !isIdentifier(subject.id) ||
      !isIdentifier(subject.code) ||
      !hasText(subject.title) ||
      !hasText(subject.creditsValue) ||
      !hasText(subject.creditsSystem) ||
      !isSourceUrl(subject.sourceUrl) ||
      !hasText(subject.quote) ||
      typeof subject.notes !== "string"
    ) {
      return null;
    }
    const idKey = subject.id.toLowerCase();
    const codeKey = subject.code.toLowerCase();
    if (normalizedIds.has(idKey) || normalizedCodes.has(codeKey)) {
      return null;
    }
    ids.add(subject.id);
    normalizedIds.add(idKey);
    normalizedCodes.add(codeKey);
  }
  return ids;
}

function selectQuestions(
  doubts: readonly CardDoubt[],
  subjectIds: ReadonlySet<string>,
  selectedDoubtIds: readonly string[],
): Map<string, string[]> | null {
  if (!Array.isArray(selectedDoubtIds)) return null;
  const remaining = new Set(selectedDoubtIds);
  if (remaining.size !== selectedDoubtIds.length) return null;
  const bySubject = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const doubt of doubts) {
    if (
      !isRecord(doubt) ||
      !isIdentifier(doubt.id) ||
      !subjectIds.has(doubt.subjectId) ||
      !hasText(doubt.text) ||
      seen.has(doubt.id.toLowerCase())
    )
      return null;
    seen.add(doubt.id.toLowerCase());
    if (!remaining.delete(doubt.id)) continue;
    const questions = bySubject.get(doubt.subjectId) ?? [];
    questions.push(doubt.text);
    bySubject.set(doubt.subjectId, questions);
  }
  return remaining.size ? null : bySubject;
}

/** Pure whitelist projection of an exact synthetic version card with deep-copied values. */
export function projectCard(
  version: CardVersion,
  selectedDoubtIds: readonly string[],
): VersionCard | null {
  if (!hasValidHeader(version)) return null;
  const subjectIds = collectSubjects(version.subjects);
  if (!subjectIds) return null;
  const questionsBySubject = selectQuestions(
    version.doubts,
    subjectIds,
    selectedDoubtIds,
  );
  if (!questionsBySubject) return null;

  return {
    versionNumber: version.versionNumber,
    destinationId: version.destinationId,
    academicYear: version.academicYear,
    period: version.period,
    subjects: version.subjects.map((subject) => ({
      code: subject.code,
      title: subject.title,
      creditsValue: subject.creditsValue,
      creditsSystem: subject.creditsSystem,
      sourceUrl: subject.sourceUrl,
      quote: subject.quote,
      questions: [...(questionsBySubject.get(subject.id) ?? [])],
    })),
  };
}
