import type { EditionSnapshotRecord } from "@ea/catalog";
import {
  type AnalysisBlockRecord,
  type AnalysisBlockStatus,
  type AnalysisDetailRecord,
  type AnalysisRuleVerdict,
  sumExactCredits,
} from "@ea/engine";
import type { ProposalBlock } from "@ea/mobility";
import type { FragmentSnapshotRecord } from "@ea/sources";
import {
  type Clash,
  type CourseFit,
  clashes,
  type Taught,
} from "../../_fit/fit-text";
import { httpUrl } from "../../_home/alerts";
import { isOpenQuestion } from "../../_home/build-home";
import {
  uncoveredResult,
  withoutDestinationGuides,
} from "../../_home/course-result";
import { formatAcademicYear } from "../../_home/hero";
import type { CellStatus } from "../../_home/matrix";
import { blockChanges, blockTimeline, type TimelineEntry } from "./changes";

/**
 * Blocks and detail of the Motor (M6-09, block 3; ficha sections 2 and 3,
 * canvas `Motor.dc.html`). The list has one row per block and one per chosen
 * course without a block; the detail shows the two guides side by side with
 * their verified quotes, the two layers of the verdict (rules and reading),
 * an honest sentence per status, the open doubts and «Añadir a mi propuesta».
 * The selection lives in `?bloque=`. No term highlighting and no precedents:
 * the analysis stores neither (decisions 1 and 2).
 */

type Edition = Pick<
  EditionSnapshotRecord,
  | "editionId"
  | "courseId"
  | "institutionId"
  | "code"
  | "title"
  | "academicYear"
  | "creditsValue"
  | "creditsSystem"
  | "periodNormalized"
  | "languages"
  | "extractionId"
  | "sourceUrl"
  | "capturedAt"
>;

type Fragment = Pick<
  FragmentSnapshotRecord,
  "id" | "extractionId" | "sourceUrl"
>;

type Draft = {
  id: string;
  revision: number;
  updatedAt: Date;
  destinationInstitutionId: string;
  blocks: readonly Pick<ProposalBlock, "analysisId" | "originItems">[];
};

export type MotorBlocksInput = {
  analysis: AnalysisDetailRecord;
  destination: { name: string; code: string | null };
  origin: { name: string; code: string | null };
  /** Editions the blocks cite (origin and destination). */
  editions: readonly Edition[];
  fragments: readonly Fragment[];
  /** Chosen courses without a block, only when the context is verified. */
  uncovered: readonly Pick<
    Edition,
    "courseId" | "title" | "creditsValue" | "creditsSystem"
  >[];
  /** Total origin credits of the student's context (header), if known. */
  originTotal: { credits: string; system: string } | null;
  drafts: readonly Draft[];
  /** Whether each destination guide fits the student, by edition (M6-38). */
  fits?: ReadonlyMap<string, CourseFit>;
  /** It is still of today for these guides: only then can it be added. */
  stillHolds: (editionIds: readonly string[]) => boolean;
  /**
   * Raw `?bloque=` value: a block, or a course (`curso-…`), which opens the
   * block that covers it when there is one.
   */
  selected: string | null;
};

export type MotorCourse = {
  editionId: string;
  code: string;
  title: string;
  credits: string;
  system: string;
  period: Edition["periodNormalized"];
  languages: string[];
};

export type MotorRow =
  | {
      kind: "bloque";
      key: string;
      index: number;
      /** «1:2» when the block is not one course for one course. */
      shape: string | null;
      status: AnalysisBlockStatus;
      origin: string[];
      destination: string[];
      credits: { origin: string; destination: string; system: string };
      inProposal: boolean;
      /** A guide or rule of this block changed since the analysis. */
      review: boolean;
      /** What of its destination does not fit what the student told us. */
      clashes: Clash[];
      /** The stay it was compared with, to name it. */
      stay: Taught | null;
      href: string;
      selected: boolean;
    }
  | {
      kind: "sin_bloque";
      result: ReturnType<typeof uncoveredResult>["kind"];
      key: string;
      course: string;
      credits: { origin: string; system: string };
      href: string;
      selected: boolean;
    };

/** The status a row, its detail and the command palette all show. */
export function shownStatus(
  row:
    | { kind: "bloque"; status: AnalysisBlockStatus }
    | {
        kind: "sin_bloque";
        result: ReturnType<typeof uncoveredResult>["kind"];
      },
) {
  if (row.kind === "bloque") return row.status;
  return row.result === "sin_candidata" ? "sin_cubrir" : row.result;
}

const WEAKEST_FIRST: readonly CellStatus[] = [
  "sin_cubrir",
  "fallido",
  "analizando",
  "sin_analisis",
  "sin_evaluar",
  "condicional",
  "recomendada",
];

/** What a block of several courses says: its weakest one, in any order. */
export function weakestStatus(
  statuses: readonly (CellStatus | undefined)[],
): CellStatus {
  const known = new Set(statuses.map((status) => status ?? "sin_analisis"));
  return WEAKEST_FIRST.find((status) => known.has(status)) ?? "sin_analisis";
}

export type MotorCitation = {
  n: number;
  quotedText: string;
  href: string | null;
};

export type MotorGuide = {
  year: string;
  capturedAt: string | null;
  href: string | null;
};

export type MotorSide = {
  side: "origen" | "destino";
  institution: string;
  courses: MotorCourse[];
  citations: MotorCitation[];
  guides: MotorGuide[];
};

export type MotorRule = {
  type: AnalysisRuleVerdict["type"];
  verdict: AnalysisRuleVerdict["verdict"];
  reason: string | null;
  quote: string | null;
  href: string | null;
};

/** Why the block has its status, from the stored facts only. */
export type MotorVerdict =
  | { kind: "recomendada"; checks: number }
  | { kind: "condicional_reglas"; warnings: number; checks: number }
  | { kind: "condicional_sin_reglas" }
  | { kind: "condicional_lectura"; checks: number }
  | { kind: "sin_evaluar_ia" }
  | { kind: "sin_evaluar" };

export type MotorDetail =
  | {
      kind: "bloque";
      blockId: string;
      /** Origin courses of the block. */
      courseIds: string[];
      index: number;
      shape: string | null;
      status: AnalysisBlockStatus;
      origin: string[];
      destination: string[];
      sides: [MotorSide, MotorSide];
      /** Quotes whose fragment is in neither guide of the block. */
      otherCitations: MotorCitation[];
      rules: MotorRule[];
      reading:
        | { kind: "activa"; items: { n: number; rationale: string }[] }
        | { kind: "apagada" };
      verdict: MotorVerdict;
      /** Each destination course against what the student told us. */
      fits: { editionId: string; title: string; fit: CourseFit }[];
      /** What a block without evaluation lacks, instead of «no doubts». */
      missing: "temario" | "lectura" | "cita" | null;
      review: boolean;
      timeline: TimelineEntry[];
      doubts: { key: string; message: string; href: string | null }[];
      inProposal: boolean;
      draftHref: string | null;
      add: {
        analysisId: string;
        blockId: string;
        expectedDraftId: string | null;
        expectedRevision: number | null;
        conflictBlock: number | null;
      } | null;
      /** Why it cannot be added, when it cannot. */
      cannotAdd: "sin_evaluar" | "a_revisar" | "anterior" | null;
    }
  | {
      kind: "sin_bloque";
      courseIds: string[];
      result: ReturnType<typeof uncoveredResult>["kind"];
      /** The analysis had no guide of the destination to compare with. */
      unread: boolean;
      course: string;
      destination: string;
    };

export type MotorBlocks = {
  rows: MotorRow[];
  /** Origin credits with a block, and the context total when proven. */
  coverage: { covered: string; total: string | null; system: string } | null;
  detail: MotorDetail | null;
};

const link = (url: string | null) => (url ? httpUrl(url) : null);

const COURSE_PREFIX = "curso-";

function sameSet(left: readonly (string | null)[], right: readonly string[]) {
  const a = new Set(left.filter((v): v is string => v !== null));
  return a.size === right.length && right.every((v) => a.has(v));
}

function shapeOf(block: AnalysisBlockRecord): string | null {
  const o = block.originCourseEditionIds.length;
  const d = block.destinationCourseEditionIds.length;
  return o === 1 && d === 1 ? null : `${o}:${d}`;
}

function verdictOf(
  block: AnalysisBlockRecord,
  status: AnalysisBlockStatus,
  partial: boolean,
): MotorVerdict {
  const checks = block.ruleVerdicts.length;
  const warnings = block.ruleVerdicts.filter(
    (v) => v.verdict !== "cumple",
  ).length;
  if (status === "recomendada") return { kind: "recomendada", checks };
  if (status === "sin_evaluar")
    return partial ? { kind: "sin_evaluar_ia" } : { kind: "sin_evaluar" };
  if (checks === 0) return { kind: "condicional_sin_reglas" };
  if (warnings > 0) return { kind: "condicional_reglas", warnings, checks };
  return { kind: "condicional_lectura", checks };
}

/**
 * Rules that cannot be checked for the same reason, and have nothing of their
 * own to open, share one row: the sentence is said once.
 */
export function groupRules(
  rules: readonly MotorRule[],
): (Omit<MotorRule, "type"> & { types: MotorRule["type"][] })[] {
  const groups: ReturnType<typeof groupRules> = [];
  for (const { type, ...rule } of rules) {
    const same =
      rule.verdict === "no_se_puede_comprobar" && !rule.quote && !rule.href
        ? groups.find(
            (g) =>
              g.verdict === rule.verdict &&
              g.reason === rule.reason &&
              !g.quote &&
              !g.href,
          )
        : undefined;
    if (!same) groups.push({ ...rule, types: [type] });
    else if (!same.types.includes(type)) same.types.push(type);
  }
  return groups;
}

export function motorBlocks(input: MotorBlocksInput): MotorBlocks | null {
  const a = input.analysis;
  if (a.status !== "completed" && a.status !== "needs_review") return null;

  const resultFor = (courseId: string) =>
    uncoveredResult(a, (id) => editionById.get(id)?.courseId === courseId).kind;
  const editionById = new Map(input.editions.map((e) => [e.editionId, e]));
  const fragmentById = new Map(input.fragments.map((f) => [f.id, f]));
  const statusOf = (b: AnalysisBlockRecord): AnalysisBlockStatus =>
    a.isPartial ? "sin_evaluar" : b.status;
  const reviewed = (b: AnalysisBlockRecord) =>
    a.status === "needs_review" && blockChanges(b, a.changes ?? []).length > 0;
  const titles = (ids: readonly string[]) =>
    ids.map((id) => editionById.get(id)?.title ?? "");
  const fitsOf = (b: AnalysisBlockRecord) =>
    b.destinationCourseEditionIds.flatMap((id) => {
      const fit = input.fits?.get(id);
      const title = editionById.get(id)?.title ?? "";
      return fit ? [{ editionId: id, title, fit }] : [];
    });
  const courseIds = (b: AnalysisBlockRecord) =>
    b.originCourseEditionIds
      .map((id) => editionById.get(id)?.courseId)
      .filter((id): id is string => id !== undefined);

  // The student's draft for this destination: the most recently edited one.
  const draft =
    [...input.drafts]
      .filter((d) => d.destinationInstitutionId === a.destinationInstitutionId)
      .sort((x, y) => y.updatedAt.getTime() - x.updatedAt.getTime())[0] ?? null;
  const inProposal = (b: AnalysisBlockRecord) =>
    (draft?.blocks ?? []).some(
      (pb) =>
        pb.analysisId === a.id &&
        sameSet(
          pb.originItems.map((item) => item.editionId),
          b.originCourseEditionIds,
        ),
    );

  const blocks = [...a.blocks].sort((x, y) => x.blockIndex - y.blockIndex);
  const rowKeys = [
    ...blocks.map((b) => b.id),
    ...input.uncovered.map((c) => `${COURSE_PREFIX}${c.courseId}`),
  ];
  // Without a valid `?bloque=`: the first conditional block, else the first row.
  const covering = blocks.find((b) =>
    courseIds(b).some((id) => `${COURSE_PREFIX}${id}` === input.selected),
  );
  const asked = covering?.id ?? input.selected;
  const selected =
    asked && rowKeys.includes(asked)
      ? asked
      : (blocks.find((b) => statusOf(b) === "condicional")?.id ??
        rowKeys[0] ??
        null);
  const href = (key: string) =>
    `/estudiante/analisis/${a.id}?${new URLSearchParams({ bloque: key })}`;

  const rows: MotorRow[] = [
    ...blocks.map(
      (b): MotorRow => ({
        kind: "bloque",
        key: b.id,
        index: b.blockIndex + 1,
        shape: shapeOf(b),
        status: statusOf(b),
        origin: titles(b.originCourseEditionIds),
        destination: titles(b.destinationCourseEditionIds),
        credits: {
          origin: b.originCreditsTotal,
          destination: b.destinationCreditsTotal,
          system: b.creditsSystem,
        },
        inProposal: inProposal(b),
        review: reviewed(b),
        stay: fitsOf(b)[0]?.fit.period.stay ?? null,
        clashes: [...new Set(fitsOf(b).flatMap(({ fit }) => clashes(fit)))],
        href: href(b.id),
        selected: b.id === selected,
      }),
    ),
    ...input.uncovered.map((c): MotorRow => {
      const key = `${COURSE_PREFIX}${c.courseId}`;
      return {
        kind: "sin_bloque",
        result: resultFor(c.courseId),
        key,
        course: c.title,
        credits: { origin: c.creditsValue, system: c.creditsSystem },
        href: href(key),
        selected: key === selected,
      };
    }),
  ];

  // Origin credits with a block; against the header total only when the
  // header could prove it (every chosen course has a block).
  const systems = new Set(blocks.map((b) => b.creditsSystem));
  const [system] = [...systems];
  const total = input.originTotal;
  const coverage =
    systems.size === 1 && system
      ? {
          covered: sumExactCredits(blocks.map((b) => b.originCreditsTotal)),
          total: total && total.system === system ? total.credits : null,
          system,
        }
      : null;

  return { rows, coverage, detail: detailOf(selected) };

  function detailOf(key: string | null): MotorDetail | null {
    if (!key) return null;
    if (key.startsWith(COURSE_PREFIX)) {
      const course = input.uncovered.find(
        (c) => `${COURSE_PREFIX}${c.courseId}` === key,
      );
      return course
        ? {
            kind: "sin_bloque",
            courseIds: [course.courseId],
            result: resultFor(course.courseId),
            unread: withoutDestinationGuides(a),
            course: course.title,
            destination: input.destination.name,
          }
        : null;
    }
    const b = blocks.find((x) => x.id === key);
    if (!b) return null;
    const status = statusOf(b);

    const extractionsOf = (ids: readonly string[]) =>
      new Set(
        ids
          .map((id) => editionById.get(id)?.extractionId)
          .filter((id): id is string => id !== undefined),
      );
    const originExtractions = extractionsOf(b.originCourseEditionIds);
    const destExtractions = extractionsOf(b.destinationCourseEditionIds);
    const citations = b.claims.map((claim, i) => {
      const fragment = fragmentById.get(claim.fragmentId);
      const side = !fragment
        ? null
        : originExtractions.has(fragment.extractionId)
          ? "origen"
          : destExtractions.has(fragment.extractionId)
            ? "destino"
            : null;
      return {
        side,
        citation: {
          n: i + 1,
          quotedText: claim.quotedText,
          href: link(fragment?.sourceUrl ?? null),
        },
      };
    });

    const sideOf = (
      side: "origen" | "destino",
      ids: readonly string[],
      institution: { name: string; code: string | null },
    ): MotorSide => {
      const editions = ids
        .map((id) => editionById.get(id))
        .filter((e): e is Edition => e !== undefined);
      return {
        side,
        institution: institution.code || institution.name,
        courses: editions.map((e) => ({
          editionId: e.editionId,
          code: e.code,
          title: e.title,
          credits: e.creditsValue,
          system: e.creditsSystem,
          period: e.periodNormalized,
          languages: e.languages,
        })),
        citations: citations
          .filter((c) => c.side === side)
          .map((c) => c.citation),
        guides: editions.map((e) => ({
          year: formatAcademicYear(e.academicYear),
          capturedAt: e.capturedAt?.toISOString() ?? null,
          href: link(e.sourceUrl),
        })),
      };
    };

    // A block whose courses overlap another block of the draft.
    const blockCourses = new Set(courseIds(b));
    const conflictIndex = (draft?.blocks ?? []).findIndex(
      (pb) =>
        !(
          pb.analysisId === a.id &&
          sameSet(
            pb.originItems.map((item) => item.editionId),
            b.originCourseEditionIds,
          )
        ) &&
        pb.originItems.some(
          (item) =>
            (item.courseId !== null && blockCourses.has(item.courseId)) ||
            (item.editionId !== null &&
              b.originCourseEditionIds.includes(item.editionId)),
        ),
    );
    const isIn = inProposal(b);
    const cannotAdd = isIn
      ? null
      : status === "sin_evaluar"
        ? "sin_evaluar"
        : a.status === "needs_review"
          ? "a_revisar"
          : input.stillHolds([
                ...b.originCourseEditionIds,
                ...b.destinationCourseEditionIds,
              ])
            ? null
            : "anterior";

    return {
      kind: "bloque",
      blockId: b.id,
      courseIds: courseIds(b),
      index: b.blockIndex + 1,
      shape: shapeOf(b),
      status,
      origin: titles(b.originCourseEditionIds),
      destination: titles(b.destinationCourseEditionIds),
      sides: [
        sideOf("origen", b.originCourseEditionIds, input.origin),
        sideOf("destino", b.destinationCourseEditionIds, input.destination),
      ],
      otherCitations: citations
        .filter((c) => c.side === null)
        .map((c) => c.citation),
      rules: b.ruleVerdicts.map((r) => ({
        type: r.type,
        verdict: r.verdict,
        reason: r.reason ?? null,
        quote: r.sourceQuote,
        href: link(r.sourceUrl),
      })),
      reading: a.isPartial
        ? { kind: "apagada" }
        : {
            kind: "activa",
            items: b.claims.map((c, i) => ({
              n: i + 1,
              rationale: c.rationale,
            })),
          },
      verdict: verdictOf(b, status, a.isPartial),
      fits: fitsOf(b),
      missing:
        status !== "sin_evaluar"
          ? null
          : b.doubts.some((d) => d.code === "missing_guide_content")
            ? "temario"
            : a.isPartial
              ? "lectura"
              : "cita",
      review: reviewed(b),
      timeline: blockTimeline({
        analysis: a,
        block: b,
        editions: input.editions,
      }),
      doubts: a.isPartial
        ? []
        : b.doubts.filter(isOpenQuestion).map((d, i) => ({
            key: `${d.code}:${i}`,
            message: d.message,
            href: link(d.sourceUrl),
          })),
      inProposal: isIn,
      draftHref: draft ? `/estudiante/propuestas/${draft.id}` : null,
      add:
        isIn || cannotAdd || a.status !== "completed"
          ? null
          : {
              analysisId: a.id,
              blockId: b.id,
              expectedDraftId: draft?.id ?? null,
              expectedRevision: draft?.revision ?? null,
              conflictBlock: conflictIndex >= 0 ? conflictIndex + 1 : null,
            },
      cannotAdd,
    };
  }
}

/** Rules and open doubts about the whole proposal, not one block. */
export function proposalChecks(analysis: AnalysisDetailRecord): {
  rules: MotorRule[];
  doubts: { key: string; message: string; href: string | null }[];
} {
  if (analysis.status !== "completed" && analysis.status !== "needs_review")
    return { rules: [], doubts: [] };
  return {
    rules: analysis.ruleVerdicts.map((r) => ({
      type: r.type,
      verdict: r.verdict,
      reason: r.reason ?? null,
      quote: r.sourceQuote,
      href: link(r.sourceUrl),
    })),
    doubts: analysis.doubts
      .filter((d) => d.blockId === null)
      .filter(isOpenQuestion)
      .map((d, i) => ({
        key: `${d.code}:${i}`,
        message: d.message,
        href: link(d.sourceUrl),
      })),
  };
}
