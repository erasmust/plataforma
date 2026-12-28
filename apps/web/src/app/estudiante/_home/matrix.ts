import { type AnalysisBlockStatus, sumExactCredits } from "@ea/engine";
import { httpUrl } from "./alerts";
import type {
  Decimal,
  EvidencePanel,
  HomeDestination,
  MatrixCell,
  StudentHome,
} from "./types";

/**
 * View model of block 4 of the student home (M6-04): the course × destination
 * matrix and the evidence of the selected cell (ficha, section 5.5). Cells
 * take the soft colour of their status, always with its icon and word
 * (canvas Main). There is no similarity score: the evidence is quotes, rule
 * verdicts and doubts.
 */

export type CellStatus =
  | AnalysisBlockStatus
  | "sin_cubrir"
  | "sin_analisis"
  | "analizando"
  | "fallido";

export type CellView = {
  destinationId: string;
  courseId: string;
  href: string;
  selected: boolean;
  /** Another origin course of the selected block (N:M). */
  sibling: boolean;
  status: CellStatus;
  /** It has a result, but older than the saved selection. */
  previous: boolean;
  /** Only for cells with a block. */
  block: {
    index: number;
    titles: string[];
    /** Destination credits; null when their systems cannot be added up. */
    credits: Decimal | null;
    system: string | null;
    mixedSystems: boolean;
    siblingTitles: string[];
    needsReview: boolean;
    doubts: number;
    inProposal: boolean;
  } | null;
};

export type MatrixColumn = {
  id: string;
  name: string;
  /** ISO 3166 code; the UI shows its Spanish name. */
  country: string;
  /** Puts this destination in focus, as its tab does. */
  href: string;
  current: boolean;
  coverage: HomeDestination["coverage"];
};

export type MatrixRowView = {
  courseId: string;
  title: string;
  code: string;
  credits: Decimal | null;
  system: string | null;
  cells: CellView[];
};

export type MatrixView = { columns: MatrixColumn[]; rows: MatrixRowView[] };

export function cellHref(destinationId: string, courseId: string): string {
  return `/estudiante?${new URLSearchParams({ destino: destinationId, asignatura: courseId })}`;
}

function blockStatus(cell: Extract<MatrixCell, { kind: "bloque" }>) {
  return cell.isPartial ? "sin_evaluar" : cell.status;
}

function statusOf(cell: MatrixCell): CellStatus {
  switch (cell.kind) {
    case "bloque":
      return blockStatus(cell);
    case "sin_bloque":
      return "sin_cubrir";
    case "sin_leer":
    case "anterior":
      return "sin_analisis";
    default:
      return cell.kind;
  }
}

/** Credits of some courses in their own system: never a sum across systems. */
export function courseCredits(
  courses: readonly { credits: Decimal; creditsSystem: string }[],
): { credits: Decimal | null; system: string | null; mixedSystems: boolean } {
  const [system = null, ...others] = new Set(
    courses.map((c) => c.creditsSystem),
  );
  if (!system || others.length > 0)
    return { credits: null, system: null, mixedSystems: others.length > 0 };
  return {
    credits: sumExactCredits(courses.map((c) => c.credits)),
    system,
    mixedSystems: false,
  };
}

export function matrixView(home: StudentHome): MatrixView {
  const titleOf = new Map(
    (home.origin?.courses ?? []).map((c) => [c.courseId, c.title]),
  );
  const selectedDestination = home.focus.destinationId;
  const selectedCourse = home.focus.courseId;
  const column = home.destinations.findIndex(
    (d) => d.institutionId === selectedDestination,
  );
  const selectedCell = home.matrix.find(
    (row) => row.course.courseId === selectedCourse,
  )?.cells[column];
  const selectedBlock =
    selectedCell?.kind === "bloque" ? selectedCell.blockId : null;

  return {
    columns: home.destinations.map((d) => ({
      id: d.institutionId,
      name: d.name,
      country: d.country,
      href: `/estudiante?${new URLSearchParams({ destino: d.institutionId })}`,
      current: d.institutionId === selectedDestination,
      coverage: d.coverage,
    })),
    rows: home.matrix.map((row) => ({
      courseId: row.course.courseId,
      title: row.course.title,
      code: row.course.code,
      credits: row.course.credits,
      system: row.course.creditsSystem,
      cells: row.cells.map((cell) => {
        const courseId = row.course.courseId;
        const selected =
          cell.destinationId === selectedDestination &&
          courseId === selectedCourse;
        return {
          destinationId: cell.destinationId,
          courseId,
          href: cellHref(cell.destinationId, courseId),
          selected,
          sibling:
            !selected &&
            cell.kind === "bloque" &&
            cell.destinationId === selectedDestination &&
            cell.blockId === selectedBlock,
          status: statusOf(cell),
          previous: cell.kind === "anterior" && cell.blockId !== null,
          block:
            cell.kind === "bloque"
              ? {
                  index: cell.blockIndex + 1,
                  titles: cell.destinationCourses.map((c) => c.title),
                  ...courseCredits(cell.destinationCourses),
                  siblingTitles: cell.siblingCourseIds
                    .map((id) => titleOf.get(id))
                    .filter((t): t is string => t !== undefined),
                  needsReview: cell.needsReview,
                  // Without AI the doubts are not evaluated either.
                  doubts: cell.isPartial ? 0 : cell.doubtCount,
                  inProposal: cell.inProposal,
                }
              : null,
        };
      }),
    })),
  };
}

export type CitationView = {
  n: number;
  side: "origen" | "destino" | null;
  quotedText: string;
  href: string | null;
};

export type RuleView = {
  type: string;
  verdict: EvidencePanel["rules"][number]["verdict"];
  reason: string | null;
  quote: string | null;
  href: string | null;
};

/** Block numbers are shown from 1, as in the analysis page. */
export type EvidenceView =
  | {
      kind: "bloque";
      destination: string;
      course: string;
      status: AnalysisBlockStatus;
      blockIndex: number;
      originTitles: string[];
      destinationTitles: string[];
      originCredits: ReturnType<typeof courseCredits>;
      destinationCredits: ReturnType<typeof courseCredits>;
      needsReview: boolean;
      partial: boolean;
      citations: CitationView[];
      rules: RuleView[];
      doubts: { key: string; message: string; href: string | null }[];
      inProposal: boolean;
      /**
       * «Añadir a mi propuesta» (M6-05): only for a block of a finished
       * analysis that is not in the draft yet. A guide that changed since
       * (needs review) has to be reviewed in the engine first.
       */
      /** A block without evaluation cannot go into a proposal (canvas). */
      cannotAdd: boolean;
      add: {
        analysisId: string;
        blockId: string;
        /** Null when there is no draft for this destination yet. */
        expectedDraftId: string | null;
        expectedRevision: number | null;
        /** Position in the draft of a block that shares a course. */
        conflictBlock: number | null;
      } | null;
      draftHref: string | null;
      engineHref: string;
    }
  | {
      /** Without a block, and why. */
      kind: "sin_cubrir" | "sin_leer";
      destination: string;
      course: string;
      engineHref: string;
    }
  | {
      kind: "sin_evaluar";
      /** The analysis had no guide of the destination; else, no AI. */
      unread: boolean;
      destination: string;
      course: string;
      engineHref: string;
    }
  | {
      kind: "anterior";
      destination: string;
      course: string;
      engineHref: string;
      attempt: "analizando" | "fallido" | "terminado";
    }
  | { kind: "analizando" | "fallido"; destination: string; course: string }
  | {
      kind: "sin_analisis";
      destination: string;
      course: string;
      coverage: NonNullable<HomeDestination["coverage"]> | "desconocida";
    };

const link = (url: string | null) => (url ? httpUrl(url) : null);

export function evidenceView(home: StudentHome): EvidenceView | null {
  const ev = home.evidence;
  if (!ev) return null;
  const dest = home.destinations.find(
    (d) => d.institutionId === ev.destinationId,
  );
  const course = home.origin?.courses.find((c) => c.courseId === ev.courseId);
  if (!dest || !course) return null;
  const base = { destination: dest.name, course: course.title };
  // The Motor opens on the same block, or on the course without a block.
  const engineHref = (bloque: string | null) =>
    dest.analysis
      ? `/estudiante/analisis/${dest.analysis.id}${bloque ? `?${new URLSearchParams({ bloque })}` : ""}`
      : "/estudiante/analisis";

  switch (ev.cell) {
    case "sin_analisis":
      return {
        kind: "sin_analisis",
        ...base,
        coverage: dest.coverage ?? "desconocida",
      };
    case "analizando":
    case "fallido":
      return { kind: ev.cell, ...base };
    case "anterior":
      return {
        kind: ev.cell,
        ...base,
        engineHref: engineHref(ev.blockId),
        attempt:
          dest.analysis?.status === "failed"
            ? "fallido"
            : dest.totals
              ? "terminado"
              : "analizando",
      };
    case "sin_leer":
      return { kind: ev.cell, ...base, engineHref: engineHref(null) };
    case "sin_evaluar":
      return {
        kind: ev.cell,
        unread: ev.unread ?? false,
        ...base,
        engineHref: engineHref(`curso-${ev.courseId}`),
      };
    case "sin_bloque":
      return {
        kind: "sin_cubrir",
        ...base,
        engineHref: engineHref(`curso-${ev.courseId}`),
      };
    case "bloque":
      if (ev.blockIndex === null || ev.status === null)
        return {
          kind: "sin_cubrir",
          ...base,
          engineHref: engineHref(`curso-${ev.courseId}`),
        };
      return {
        kind: "bloque",
        ...base,
        status: ev.isPartial ? "sin_evaluar" : ev.status,
        blockIndex: ev.blockIndex + 1,
        originTitles: ev.origin.map((c) => c.title),
        destinationTitles: ev.destination.map((c) => c.title),
        originCredits: courseCredits(ev.origin),
        destinationCredits: courseCredits(ev.destination),
        needsReview: ev.needsReview,
        partial: ev.isPartial,
        citations: ev.citations.map((c) => ({
          n: c.n,
          side: c.side,
          quotedText: c.quotedText,
          href: link(c.sourceUrl),
        })),
        rules: ev.rules.map((r) => ({
          type: r.type,
          verdict: r.verdict,
          reason: r.reason,
          quote: r.sourceQuote,
          href: link(r.sourceUrl),
        })),
        doubts: ev.isPartial
          ? []
          : ev.doubts.map((d, i) => ({
              key: `${d.code}:${i}`,
              message: d.message,
              href: link(d.sourceUrl),
            })),
        inProposal: ev.inProposal,
        cannotAdd:
          !ev.inProposal && (ev.isPartial || ev.status === "sin_evaluar"),
        add:
          !ev.inProposal &&
          ev.blockId &&
          !ev.isPartial &&
          ev.status !== "sin_evaluar" &&
          dest.analysis?.status === "completed" &&
          !ev.needsReview
            ? {
                analysisId: dest.analysis.id,
                blockId: ev.blockId,
                expectedDraftId: home.proposal?.draftId ?? null,
                expectedRevision: home.proposal?.revision ?? null,
                conflictBlock: ev.proposalConflict?.blockIndex ?? null,
              }
            : null,
        draftHref: home.proposal
          ? `/estudiante/propuestas/${home.proposal.draftId}`
          : null,
        engineHref: engineHref(ev.blockId),
      };
  }
}
