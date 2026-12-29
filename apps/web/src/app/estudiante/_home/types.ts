import type { AnalysisBlockStatus, AnalysisStatus } from "@ea/engine";
import type { MobilityPeriod } from "@ea/mobility";

/**
 * Data contract of the student home (M6-03, PLAN.md section 7.3).
 *
 * Credits are exact decimal strings (never floats). The model carries rules
 * and data only: every visible text comes from messages/es.json in the UI.
 */
export type Decimal = string;

export type HomeState =
  "sin_contexto" | "sin_asignaturas" | "sin_destinos" | "en_marcha";

export type OriginCourse = {
  courseId: string;
  editionId: string | null;
  outsidePlan?: boolean;
  /** No plan to look in: neither its place nor its guide can be checked. */
  planUnknown?: boolean;
  code: string;
  title: string;
  credits: Decimal | null;
  creditsSystem: string | null;
};

export type HomeDestinationAnalysis = {
  id: string;
  status: AnalysisStatus;
  isPartial: boolean;
  completedAt: string | null;
  /** When a changed guide or rule marked it for review (needs_review). */
  reviewMarkedAt: string | null;
  /** Something was saved in the profile or the selection after asking for it. */
  outdated?: true;
};

export type HomeDestinationTotals = {
  recomendada: Decimal;
  condicional: Decimal;
  sinEvaluar: Decimal;
  /** Origin credits of courses the analysis read and found no candidate for. */
  sinBloque: Decimal;
  /** The same without the AI: no block, but nothing was evaluated either. */
  sinBloqueSinEvaluar: Decimal;
  /** Null when its courses do not share one system with the origin ones. */
  destino: Decimal | null;
  system: string;
  /**
   * The analysis proves the origin total it was computed for, and it is the
   * same as today's (same rule as the Motor headline). Otherwise its figures
   * are not compared with today's credits: old and current data never mix.
   */
  comparable: boolean;
  /**
   * Why an analysis that is up to date has no figure to compare. Repeating
   * it would say the same; without a reason, only a new analysis can tell.
   */
  noFigure?: NoFigure;
};

/** The origin credits are in several systems: they cannot be added up. */
export type NoFigure = "sistemas_distintos";

export type HomeDestination = {
  /**
   * The analysis had no guide of the destination to compare with, and there
   * is still none: nothing can be checked, and repeating it changes nothing.
   */
  unread?: true;
  /**
   * There are guides it did not read, published since: only a new analysis
   * says something of them, whatever else is missing.
   */
  repeatable?: true;
  institutionId: string;
  code: string;
  name: string;
  country: string;
  coverage: "disponible" | "parcial" | "sin_guias" | null;
  analysis: HomeDestinationAnalysis | null;
  /** Only when the latest analysis is completed or needs review. */
  totals: HomeDestinationTotals | null;
  /** One of the three destinations the student compares (M6-25). */
  finalist?: boolean;
  /** In focus for what the student has done with it, not saved in Destinos. */
  notSaved?: true;
};

/** What the student has done with a destination neither saved nor in focus. */
export type OtherWork = {
  destinationId: string;
  name: string;
  analysis: HomeDestinationAnalysis | null;
  /** Only with some course joined. */
  draftId: string | null;
  version: number | null;
};

export type HomeDestinationCourse = {
  editionId: string;
  code: string;
  title: string;
  credits: Decimal;
  creditsSystem: string;
};

export type MatrixCell =
  | { kind: "sin_analisis"; destinationId: string }
  | { kind: "analizando"; destinationId: string; analysisId: string }
  | { kind: "fallido"; destinationId: string; analysisId: string }
  /** Read by the analysis, with no candidate. */
  | { kind: "sin_bloque"; destinationId: string; analysisId: string }
  /** No block, in an analysis without the AI. */
  | { kind: "sin_evaluar"; destinationId: string; analysisId: string }
  /** The analysis read no guide of this course. */
  | { kind: "sin_leer"; destinationId: string; analysisId: string }
  /** The analysis is older than the saved selection. */
  | {
      kind: "anterior";
      destinationId: string;
      analysisId: string;
      blockId: string | null;
      /** What that older analysis proposed, only to recognise it by name. */
      destinationCourses?: HomeDestinationCourse[];
    }
  | {
      kind: "bloque";
      destinationId: string;
      analysisId: string;
      blockId: string;
      blockIndex: number;
      status: AnalysisBlockStatus;
      isPartial: boolean;
      needsReview: boolean;
      destinationCourses: HomeDestinationCourse[];
      /** Other origin courses of the same block (N:M). */
      siblingCourseIds: string[];
      /** Questions for coordination; doubts that repeat a rule verdict are left out. */
      doubtCount: number;
      inProposal: boolean;
    };

export type MatrixRow = { course: OriginCourse; cells: MatrixCell[] };

export type EvidenceCitation = {
  n: number;
  side: "origen" | "destino" | null;
  quotedText: string;
  rationale: string;
  sourceUrl: string | null;
};

export type EvidenceRule = {
  type: string;
  verdict: "cumple" | "no_cumple" | "no_se_puede_comprobar";
  reason: string | null;
  sourceUrl: string | null;
  sourceQuote: string | null;
};

export type EvidencePanel = {
  destinationId: string;
  courseId: string;
  cell: MatrixCell["kind"];
  /** The analysis had no guide of the destination. */
  unread?: true;
  blockId: string | null;
  blockIndex: number | null;
  status: AnalysisBlockStatus | null;
  isPartial: boolean;
  needsReview: boolean;
  origin: HomeDestinationCourse[];
  destination: HomeDestinationCourse[];
  originCredits: Decimal | null;
  destinationCredits: Decimal | null;
  creditsSystem: string | null;
  citations: EvidenceCitation[];
  rules: EvidenceRule[];
  /** Questions for coordination; doubts that repeat a rule verdict are left out. */
  doubts: { code: string; message: string; sourceUrl: string | null }[];
  inProposal: boolean;
  /** Another block of the draft already uses one of these origin courses. */
  proposalConflict: { blockIndex: number } | null;
  hasDraft: boolean;
};

export type HomeProposal = {
  draftId: string;
  /** Optimistic concurrency: what «Añadir a mi propuesta» expects (M6-05). */
  revision: number;
  title: string;
  updatedAt: string;
  blockCount: number;
  /** Origin courses in the draft, from an analysis or joined by hand. */
  courseIds: string[];
  hasUnversionedChanges: boolean;
  versions: { id: string; versionNumber: number; createdAt: string }[];
};

export type SourcedDeadline = {
  callTitle?: string;
  applicationWindow?: boolean;
  /** It dates the application, whichever of its sources is shown. */
  application?: true;
  key: string;
  label: string;
  startsAt: string | null;
  endsAt: string | null;
  daysLeft: number | null;
  sourceUrl: string;
  sourceQuote: string;
};

export type HomeAlert =
  | { kind: "plazo"; deadline: SourcedDeadline }
  | { kind: "guia_cambiada"; destinationId: string; analysisId: string }
  | {
      kind: "guias_incompletas";
      destinationId: string;
      coverage: "parcial" | "sin_guias";
    };

/**
 * The one next step of the home (M6-29): the main button, «Te toca» and the
 * phases all read it. It is always something to do in the platform; a near
 * deadline is an alert with its date, never a second next step.
 */
export type NextStep =
  | { rule: "completar_contexto" }
  | { rule: "elegir_asignaturas" }
  | { rule: "anadir_destinos" }
  /** The selection keeps courses outside the study plan. */
  | { rule: "revisar_asignaturas" }
  /** There is no known study plan to check the selection against. */
  | { rule: "revisar_plan" }
  | { rule: "revisar_guia_cambiada"; destinationId: string; analysisId: string }
  | { rule: "analizar_destino"; destinationId: string }
  | { rule: "reintentar_analisis"; destinationId: string; analysisId: string }
  /** The result in focus cannot be compared with today's selection. */
  | {
      rule: "repetir_analisis";
      destinationId: string;
      analysisId: string;
      /** The selection changed since, or there are guides it did not read. */
      why?: "anterior" | "guias";
    }
  /** The same, but a chosen course has no guide: repeating won't solve it. */
  | { rule: "falta_guia"; destinationId: string }
  /** The analysis had no guide of the destination: nothing can be checked. */
  | { rule: "sin_guias_destino"; destinationId: string }
  | { rule: "resolver_condicional"; destinationId: string; courseId: string }
  /** Read by the analysis, without a candidate. */
  | { rule: "buscar_alternativa"; destinationId: string; courseId: string }
  /** There is a candidate the analysis could not evaluate. */
  | { rule: "comprobar_equivalencia"; destinationId: string; courseId: string }
  /** No draft, or an empty one (`draftId` set): there is nothing to version yet. */
  | { rule: "crear_borrador"; destinationId: string; draftId: string | null }
  | { rule: "guardar_version"; destinationId: string; draftId: string }
  /** Its last version is saved and leaves out courses that can be joined. */
  | { rule: "unir_asignaturas"; destinationId: string; count: number }
  | {
      rule: "propuesta_al_dia";
      destinationId: string;
      draftId: string;
      /** Courses left out because their guide is not published. */
      withoutGuide?: number;
      /** The version was saved before the last analysis ended. */
      older?: true;
    }
  /** `outdated`: asked before the saved selection, so it will not show its fit. */
  | { rule: "esperar_analisis"; destinationId: string; outdated?: true };

export type StudentHome = {
  asOf: string;
  state: HomeState;
  context: {
    /** Null when the degree is no longer in the catalogue. */
    institutionName: string | null;
    degreeName: string | null;
    academicYear: string | null;
    period: MobilityPeriod;
    languages: string[];
  } | null;
  origin: {
    courses: OriginCourse[];
    creditsTotal: Decimal;
    creditsSystem: string | null;
  } | null;
  /**
   * Whether the student's origin institution has at least one published edition
   * in the catalogue to select from. Checked on the post-profile step so Inicio
   * explains availability honestly when no guides are published yet.
   */
  originCatalogAvailable?: boolean;
  nextStep: NextStep;
  alerts: HomeAlert[];
  destinations: HomeDestination[];
  focus: { destinationId: string | null; courseId: string | null };
  /** Why that destination, when there are others. */
  focusReason?: "abierto" | "avance";
  /** Most done first. */
  otherWork?: OtherWork[];
  matrix: MatrixRow[];
  evidence: EvidencePanel | null;
  proposal: HomeProposal | null;
  /** The proposal of each saved destination that has one, for the menu. */
  proposals?: {
    destinationId: string;
    draftId: string;
    /** Number of its last version, or null while it has none. */
    version: number | null;
    hasUnversionedChanges: boolean;
  }[];
  /** How many other destinations have a proposal, saved or not. */
  otherProposals?: number;
  /** Saved versions of every destination in study, whichever is in focus. */
  savedVersions?: {
    id: string;
    draftId: string;
    destinationId: string;
    versionNumber: number;
    createdAt: string;
  }[];
  deadlines: SourcedDeadline[];
  /** Null without a sourced date, or when its sources disagree. */
  application?: { endsAt: string; closed: boolean } | null;
  /**
   * End of the student's previous visit to the home (M6-08); null on the
   * first visit. «Desde tu última visita» compares against it.
   */
  lastVisitSince: string | null;
};
