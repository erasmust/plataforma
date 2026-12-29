export const mobilityPeriods = ["S1", "S2", "anual", "desconocido"] as const;
export type MobilityPeriod = (typeof mobilityPeriods)[number];

export const proposalBlockStatuses = [
  "recomendada",
  "condicional",
  "sin_evaluar",
] as const;

export type ProposalBlockStatus = (typeof proposalBlockStatuses)[number];

export const proposalExportFormats = ["pdf"] as const;
export type ProposalExportFormat = (typeof proposalExportFormats)[number];

export const PROPOSAL_UNOFFICIAL_MARK = "NO OFICIAL" as const;
export const PROPOSAL_RECOMMENDATION_NOTICE =
  "Esto es una recomendación. Decide tu universidad." as const;

export type ProposalBlockItem = {
  editionId: string | null;
  courseId: string | null;
  code: string;
  title: string;
  /** Exact decimal string (e.g. "6", "4.35", "1.1"); never float. */
  creditsValue: string;
  creditsSystem: string;
  period: MobilityPeriod;
  academicYear: string | null;
  sourceUrl: string | null;
  sourceDate: string | null;
  extractionId: string | null;
};

export type ProposalCitation = {
  fragmentId: string | null;
  quote: string;
  sourceUrl: string;
  capturedAt: string | null;
  locator: string | null;
  textFingerprint: string | null;
};

export type ProposalBlock = {
  id: string;
  status: ProposalBlockStatus;
  originItems: ProposalBlockItem[];
  destinationItems: ProposalBlockItem[];
  analysisId: string | null;
  ruleIds: string[];
  citations: ProposalCitation[];
  notes: string | null;
};

export type ProposalDoubt = {
  id: string;
  text: string;
  resolved: boolean;
  blockId: string | null;
  sourceUrl: string | null;
};

export type ProposalSnapshotInstitution = {
  id: string;
  code: string;
  name: string;
  country: string;
  website: string;
  erasmusCode: string | null;
  sourceUrl: string;
  sourceQuote: string;
};

export type ProposalSnapshotEdition = {
  editionId: string;
  courseId: string;
  institutionId: string;
  code: string;
  title: string;
  academicYear: string;
  creditsValue: string;
  creditsSystem: string;
  periodRaw: string | null;
  periodNormalized: MobilityPeriod;
  languages: string[];
  extractionId: string;
  status: "draft" | "published";
  publishedAt: string | null;
  sourceUrl: string | null;
  capturedAt: string | null;
};

export type ProposalSnapshotRule = {
  id: string;
  institutionId: string;
  centreId: string | null;
  degreeId: string | null;
  studyPlanId: string | null;
  previousId: string | null;
  type: string;
  status: "draft" | "published";
  validFrom: string;
  validUntil: string | null;
  params: Record<string, unknown>;
  sourceUrl: string;
  sourceQuote: string;
};

export type ProposalSnapshotAnalysisRef = {
  analysisId: string;
  blockIds: string[];
};

export type ProposalSnapshotFragment = {
  fragmentId: string;
  extractionId: string;
  captureId: string;
  field: string;
  orderIndex: number;
  text: string;
  locator: Record<string, unknown>;
  sourceUrl: string;
  capturedAt: string;
  textFingerprint: string | null;
};

/**
 * What only the profile of the student knew when the version was saved, since
 * `schemaVersion` 4. Nothing here says who the student is.
 */
export type ProposalSnapshotContext = {
  /** Name of the degree; null when the profile was not of this university. */
  degree: string | null;
  /**
   * Chosen home courses that are in no equivalence, with the credits of their
   * guide if there is one. Null when it could not be known.
   */
  outside:
    | {
        code: string;
        title: string;
        creditsValue: string | null;
        creditsSystem: string | null;
      }[]
    | null;
};

/**
 * Self-contained immutable snapshot saved in `mobility.proposal_version`.
 * Must render and export identically even if institutions, course editions,
 * rules, or drafts later change.
 */
export type ProposalSnapshot = {
  // It decides how the PDF is written, even on a first download: 1 keeps the
  // original producer, 1 and 2 the original layout, 3 is the readable one
  // and 4 also says the state, the degree and what is left out.
  schemaVersion: 1 | 2 | 3 | 4;
  unofficialMark: typeof PROPOSAL_UNOFFICIAL_MARK;
  notice: typeof PROPOSAL_RECOMMENDATION_NOTICE;
  savedAt: string;
  originInstitution: ProposalSnapshotInstitution;
  destinationInstitution: ProposalSnapshotInstitution;
  academicYear: string | null;
  period: MobilityPeriod;
  title: string;
  blocks: ProposalBlock[];
  editions: ProposalSnapshotEdition[];
  rules: ProposalSnapshotRule[];
  analyses: ProposalSnapshotAnalysisRef[];
  fragments: ProposalSnapshotFragment[];
  doubts: ProposalDoubt[];
  /** Since `schemaVersion` 4. */
  context?: ProposalSnapshotContext;
};
