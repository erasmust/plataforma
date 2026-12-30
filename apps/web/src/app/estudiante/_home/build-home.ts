import type { AnalysisDetailRecord } from "@ea/engine";
import { parseExactDecimalUnits, sumExactCredits } from "@ea/engine";
import {
  isFinalist,
  type MobilityPeriod,
  type ProposalBlock,
} from "@ea/mobility";
import { calendarDaysBetween, madridDate } from "../../../lib/madrid-date";
import {
  type OfferCall,
  offerDeadlines,
  resolveOffer,
} from "../offer-deadlines";
import {
  courseResult,
  isOutdated,
  withoutDestinationGuides,
} from "./course-result";
import { type PlanIssue, planIssue } from "./missing-guides";
import { coursesToJoin, type PendingCourse, pendingCourses } from "./pending";
import type {
  Decimal,
  EvidencePanel,
  HomeAlert,
  HomeDestination,
  HomeDestinationAnalysis,
  HomeDestinationCourse,
  HomeProposal,
  HomeState,
  MatrixCell,
  MatrixRow,
  NextStep,
  NoFigure,
  OriginCourse,
  OtherWork,
  SourcedDeadline,
  StudentHome,
} from "./types";
import { destinationsInStudy, latestAnalysis, latestDraft } from "./work";

export { madridDate };

/** Everything the home needs, already authorised and read by the loader. */
export type HomeSources = {
  now: Date;
  query: {
    destinationId?: string | null;
    courseId?: string | null;
    remembered?: string | null;
    /** Also what the student has done with destinations not saved. */
    unsaved?: boolean;
  };
  context: {
    id: string;
    updatedAt: Date;
    /** The home university: never one of the destinations. */
    institutionId?: string;
    institutionName?: string | null;
    degreeName?: string | null;
    academicYear: string | null;
    period: MobilityPeriod;
    languages: readonly string[];
    originCourseIds: readonly string[];
  } | null;
  /** One current edition per origin course (same choice as the analysis). */
  originEditions: readonly EditionInput[];
  /** Whether the origin institution has published editions available to pick. */
  originCatalogAvailable?: boolean;
  /** Titles from the public catalogue, for chosen courses without edition. */
  courseTitles?: ReadonlyMap<string, string>;
  outsidePlan?: ReadonlySet<string>;
  /** False without a study plan to look for the chosen courses in. */
  planKnown?: boolean;
  interests: readonly {
    destinationInstitutionId: string;
    offerId: string | null;
    priority: number | null;
    createdAt: Date;
  }[];
  institutions: readonly {
    id: string;
    code: string;
    name: string;
    country: string;
  }[];
  screening: readonly {
    destinationInstitutionId: string;
    coverage: { status: "disponible" | "parcial" | "sin_guias" };
    offers: readonly OfferCall[];
  }[];
  analyses: readonly AnalysisDetailRecord[];
  /** End of the previous visit to the home (M6-08); absent or null at first. */
  lastVisitSince?: Date | null;
  /**
   * Origin total each analysis can prove, by analysis id (Motor rule:
   * recorded editions and an unchanged selection). Missing means unproven.
   */
  provenTotals?: ReadonlyMap<
    string,
    { credits: string; system: string } | null
  >;
  /** Editions of the blocks of the analyses and the ones they read. */
  editions: readonly EditionInput[];
  fragments: readonly {
    id: string;
    extractionId: string;
    sourceUrl: string | null;
  }[];
  drafts: readonly {
    id: string;
    originInstitutionId?: string;
    destinationInstitutionId: string;
    revision: number;
    title: string;
    blocks: readonly ProposalBlock[];
    updatedAt: Date;
  }[];
  versions: readonly {
    id: string;
    draftId: string | null;
    versionNumber: number;
    createdAt: Date;
  }[];
};

type EditionInput = {
  editionId: string;
  courseId: string;
  code: string;
  title: string;
  creditsValue: string;
  creditsSystem: string;
  extractionId: string;
};

type Analysis = AnalysisDetailRecord;
type Block = Analysis["blocks"][number];

const DEADLINE_ALERT_DAYS = 14;
const MAX_ALERTS = 3;
const MAX_DEADLINES = 3;

/**
 * Doubts the engine derives from a rule verdict (`rule_<type>_not_met`,
 * `rule_<type>_not_verifiable`) repeat what the rules list already says, so
 * the home only counts and shows the questions to ask coordination.
 */
export function isOpenQuestion(doubt: { code: string }): boolean {
  return !/^rule_[a-z_]+_(not_met|not_verifiable)$/.test(doubt.code);
}

function sum(values: readonly string[]): Decimal {
  return values.length === 0 ? "0" : sumExactCredits(values);
}

function sameSet(left: readonly (string | null)[], right: readonly string[]) {
  const a = new Set(left.filter((v): v is string => v !== null));
  return a.size === right.length && right.every((v) => a.has(v));
}

function isReadable(analysis: Analysis | null): analysis is Analysis {
  return (
    analysis !== null &&
    (analysis.status === "completed" || analysis.status === "needs_review")
  );
}

const analysisView = (analysis: Analysis): HomeDestinationAnalysis => ({
  id: analysis.id,
  status: analysis.status,
  isPartial: analysis.isPartial,
  completedAt: analysis.completedAt?.toISOString() ?? null,
  reviewMarkedAt: analysis.reviewMarkedAt?.toISOString() ?? null,
});

/** Every deadline of the destinations in study, past ones included. */
function callDeadlines(
  screening: HomeSources["screening"],
  interests: HomeSources["interests"],
  today: string,
): SourcedDeadline[] {
  const byDestination = new Map(
    interests.map((i) => [i.destinationInstitutionId, i]),
  );
  const calls: OfferCall[] = [];
  for (const item of screening) {
    const interest = byDestination.get(item.destinationInstitutionId);
    if (!interest) continue;
    const { scoped } = resolveOffer(item.offers, interest.offerId);
    // With no preference only deadlines common to all routes are personal.
    const first = scoped[0];
    if (first && scoped.every((o) => o.callId === first.callId))
      calls.push(first);
  }
  const items: SourcedDeadline[] = [];
  for (const deadline of offerDeadlines(calls, "summary")) {
    const daysLeft = deadline.endsAt
      ? calendarDaysBetween(today, deadline.endsAt)
      : null;
    items.push({ ...deadline, daysLeft });
  }
  return items;
}

/** Upcoming deadlines of the destinations in study, each with its source. */
export function upcomingDeadlines(
  screening: HomeSources["screening"],
  interests: HomeSources["interests"],
  today: string,
): SourcedDeadline[] {
  const items = callDeadlines(screening, interests, today).filter(
    (d) => d.daysLeft === null || d.daysLeft >= 0,
  );
  items.sort((a, b) => {
    if (a.daysLeft === null && b.daysLeft === null)
      return a.key.localeCompare(b.key);
    if (a.daysLeft === null) return 1;
    if (b.daysLeft === null) return -1;
    return a.daysLeft - b.daysLeft || a.key.localeCompare(b.key);
  });
  return items.slice(0, MAX_DEADLINES);
}

/**
 * When the application of the destination in focus closes, or closed. Those of
 * the others go with their name in «Próximas fechas». It does not depend on
 * how many deadlines the home lists.
 */
function applicationDate(
  screening: HomeSources["screening"],
  interests: HomeSources["interests"],
  focus: string | null,
  today: string,
): StudentHome["application"] {
  const own = interests.filter((i) => i.destinationInstitutionId === focus);
  for (const d of callDeadlines(screening, own, today))
    if (d.application && d.endsAt && d.daysLeft !== null)
      return { endsAt: d.endsAt, closed: d.daysLeft < 0 };
  return null;
}

function proposalFor(
  drafts: HomeSources["drafts"],
  versions: HomeSources["versions"],
  destinationId: string,
  courseOf: (
    item: ProposalBlock["originItems"][number],
    originInstitutionId: string | undefined,
  ) => string | undefined,
): (HomeProposal & { blocks: readonly ProposalBlock[] }) | null {
  const draft = latestDraft(drafts, destinationId);
  if (!draft) return null;
  const own = versions
    .filter((v) => v.draftId === draft.id)
    .sort((a, b) => a.versionNumber - b.versionNumber);
  const last = own.at(-1);
  return {
    draftId: draft.id,
    revision: draft.revision,
    title: draft.title,
    updatedAt: draft.updatedAt.toISOString(),
    blockCount: draft.blocks.length,
    courseIds: [
      ...new Set(
        draft.blocks
          .flatMap((b) => b.originItems)
          .map((i) => courseOf(i, draft.originInstitutionId))
          .filter((id): id is string => !!id),
      ),
    ],
    hasUnversionedChanges: last
      ? draft.updatedAt > last.createdAt
      : draft.blocks.length > 0,
    versions: own.map((v) => ({
      id: v.id,
      versionNumber: v.versionNumber,
      createdAt: v.createdAt.toISOString(),
    })),
    blocks: draft.blocks,
  };
}

export function buildStudentHome(sources: HomeSources): StudentHome {
  const today = madridDate(sources.now);
  const context = sources.context;

  // --- origin courses, in code order
  const originByCourse = new Map(
    sources.originEditions.map((e) => [e.courseId, e]),
  );
  const editionById = new Map<string, EditionInput>();
  for (const e of [...sources.originEditions, ...sources.editions])
    editionById.set(e.editionId, e);
  const originCourses: OriginCourse[] = (context?.originCourseIds ?? [])
    .map((courseId) => {
      const e = originByCourse.get(courseId);
      return {
        courseId,
        editionId: e?.editionId ?? null,
        outsidePlan: sources.outsidePlan?.has(courseId),
        planUnknown: sources.planKnown === false && !e,
        code: e?.code ?? "",
        title: e?.title ?? sources.courseTitles?.get(courseId) ?? "",
        credits: e?.creditsValue ?? null,
        creditsSystem: e?.creditsSystem ?? null,
      };
    })
    .sort(
      (a, b) =>
        a.code.localeCompare(b.code) || a.courseId.localeCompare(b.courseId),
    );
  const systems = new Set(
    originCourses.map((c) => c.creditsSystem).filter((s) => s !== null),
  );
  const originSystem: string | null =
    systems.size === 1 ? ([...systems][0] ?? null) : null;
  const originCredits = originCourses
    .map((c) => c.credits)
    .filter((v): v is string => v !== null);
  // Today's origin total, only when every chosen course has its credits.
  const originTotalNow =
    originSystem && originCredits.length === originCourses.length
      ? sum(originCredits)
      : null;
  const originGuidesMissing = originCourses.some((c) => c.editionId === null);
  const comparableWithToday = (analysis: Analysis) => {
    const proven = sources.provenTotals?.get(analysis.id);
    return (
      // Another selection can add up to the same credits.
      !(context && isOutdated(analysis, context)) &&
      !!proven &&
      originTotalNow !== null &&
      proven.system === originSystem &&
      parseExactDecimalUnits(proven.credits) ===
        parseExactDecimalUnits(originTotalNow)
    );
  };
  /** Known reasons for an up-to-date analysis without a figure. */
  const noFigureOf = (analysis: Analysis): NoFigure | undefined =>
    context &&
    !isOutdated(analysis, context) &&
    systems.size > 1 &&
    // A guide it did not read would go unnoticed: only a new one covers it.
    !originCourses.some(
      (c) =>
        c.editionId && resultFor(analysis, c.courseId)?.kind === "sin_leer",
    )
      ? "sistemas_distintos"
      : undefined;
  const creditsOf = (courseId: string) =>
    originByCourse.get(courseId)?.creditsValue ?? null;

  // --- destinations in study, by priority then date added
  const study = destinationsInStudy({
    asked: sources.query.destinationId,
    remembered: sources.query.remembered,
    unsaved: sources.query.unsaved ?? false,
    origin: context?.institutionId ?? null,
    interests: sources.interests,
    analyses: sources.analyses,
    drafts: sources.drafts,
    versions: sources.versions,
  });
  const interests = study.followed;
  const savedIds = new Set(
    sources.interests.map((i) => i.destinationInstitutionId),
  );
  const institutionById = new Map(sources.institutions.map((i) => [i.id, i]));
  const screeningById = new Map(
    sources.screening.map((s) => [s.destinationInstitutionId, s]),
  );
  const latest = new Map(
    interests.map((i) => [
      i.destinationInstitutionId,
      latestAnalysis(sources.analyses, i.destinationInstitutionId),
    ]),
  );

  const courseIdsOfBlock = (block: Block) =>
    block.originCourseEditionIds
      .map((id) => editionById.get(id)?.courseId)
      .filter((id): id is string => id !== undefined);
  const resultFor = (analysis: Analysis, courseId: string) => {
    if (!context) return null;
    return courseResult(
      analysis,
      context,
      courseId,
      (id) => editionById.get(id)?.courseId,
    );
  };

  /** A chosen course has a guide today, and the analysis did not read any. */
  const skippedGuide = (analysis: Analysis): boolean => {
    if (!analysis.inputEditionIds?.length) return false;
    const read = new Set(
      analysis.inputEditionIds.map((id) => editionById.get(id)?.courseId),
    );
    return originCourses.some((c) => c.editionId && !read.has(c.courseId));
  };

  const destinations: HomeDestination[] = interests.map((interest) => {
    const id = interest.destinationInstitutionId;
    const inst = institutionById.get(id);
    const analysis = latest.get(id) ?? null;
    const coverage = screeningById.get(id)?.coverage.status ?? null;
    const noGuides = isReadable(analysis) && withoutDestinationGuides(analysis);
    // Read by a new analysis: the guides of the destination, if it had none,
    // or that of a course it did not know.
    const repeatable = noGuides
      ? coverage !== null && coverage !== "sin_guias"
      : isReadable(analysis) && skippedGuide(analysis);
    let totals: HomeDestination["totals"] = null;
    if (isReadable(analysis)) {
      const byStatus = (status: Block["status"]) =>
        sum(
          analysis.blocks
            .filter((b) => b.status === status)
            .map((b) => b.originCreditsTotal),
        );
      const without = (kind: "sin_candidata" | "sin_evaluar") =>
        sum(
          originCourses.flatMap((c) =>
            c.credits !== null && resultFor(analysis, c.courseId)?.kind === kind
              ? [c.credits]
              : [],
          ),
        );
      const comparable = !repeatable && comparableWithToday(analysis);
      const noFigure =
        comparable || repeatable ? undefined : noFigureOf(analysis);
      totals = {
        recomendada: byStatus("recomendada"),
        condicional: byStatus("condicional"),
        sinEvaluar: byStatus("sin_evaluar"),
        sinBloque: without("sin_candidata"),
        sinBloqueSinEvaluar: without("sin_evaluar"),
        destino: analysis.blocks.every((b) => b.creditsSystem === originSystem)
          ? sum(analysis.blocks.map((b) => b.destinationCreditsTotal))
          : null,
        system: originSystem ?? analysis.blocks[0]?.creditsSystem ?? "",
        comparable,
        ...(noFigure ? { noFigure } : {}),
      };
    }
    const unread =
      noGuides &&
      !repeatable &&
      !(context && isOutdated(analysis, context)) &&
      (totals?.comparable || totals?.noFigure || originGuidesMissing);
    return {
      institutionId: id,
      code: inst?.code ?? "",
      name: inst?.name ?? "",
      country: inst?.country ?? "",
      coverage,
      ...(unread ? { unread: true } : {}),
      ...(repeatable ? { repeatable } : {}),
      analysis: analysis
        ? {
            ...analysisView(analysis),
            ...(context && isOutdated(analysis, context)
              ? { outdated: true }
              : {}),
          }
        : null,
      totals,
      ...(isFinalist(interest) ? { finalist: true } : {}),
      ...(savedIds.has(id) ? {} : { notSaved: true }),
    };
  });

  // --- focus
  const focusDestination = study.focus;
  const focusAnalysis = focusDestination
    ? (latest.get(focusDestination) ?? null)
    : null;
  const courseOfItem: Parameters<typeof proposalFor>[3] = (item, origin) => {
    if (item.courseId) return item.courseId;
    if (item.editionId) return editionById.get(item.editionId)?.courseId;
    // Written by hand. Codes only say the same within one university.
    if (origin !== undefined && origin !== context?.institutionId)
      return undefined;
    const code = item.code?.trim().toLowerCase();
    return code
      ? originCourses.find((c) => c.code.trim().toLowerCase() === code)
          ?.courseId
      : undefined;
  };
  const draftByDestination = new Map(
    interests.map((i) => [
      i.destinationInstitutionId,
      proposalFor(
        sources.drafts,
        sources.versions,
        i.destinationInstitutionId,
        courseOfItem,
      ),
    ]),
  );
  const focusProposal = focusDestination
    ? (draftByDestination.get(focusDestination) ?? null)
    : null;

  const inProposal = (
    destinationId: string,
    analysis: Analysis,
    block: Block,
  ) =>
    (draftByDestination.get(destinationId)?.blocks ?? []).some(
      (pb) =>
        pb.analysisId === analysis.id &&
        sameSet(
          pb.originItems.map((item) => item.editionId),
          block.originCourseEditionIds,
        ),
    );

  // --- matrix
  const toCourse = (editionId: string): HomeDestinationCourse => {
    const e = editionById.get(editionId);
    return {
      editionId,
      code: e?.code ?? "",
      title: e?.title ?? "",
      credits: e?.creditsValue ?? "0",
      creditsSystem: e?.creditsSystem ?? "",
    };
  };
  const cellFor = (destinationId: string, courseId: string): MatrixCell => {
    const analysis = latest.get(destinationId) ?? null;
    const result = analysis ? resultFor(analysis, courseId) : null;
    if (!analysis || !result) return { kind: "sin_analisis", destinationId };
    const base = { destinationId, analysisId: analysis.id };
    if (result.kind === "anterior")
      return {
        kind: "anterior",
        ...base,
        blockId: result.block?.id ?? null,
        ...(result.block
          ? {
              destinationCourses:
                result.block.destinationCourseEditionIds.map(toCourse),
            }
          : {}),
      };
    if (result.kind === "sin_candidata") return { kind: "sin_bloque", ...base };
    if (result.kind !== "bloque") return { kind: result.kind, ...base };
    const { block } = result;
    return {
      kind: "bloque",
      destinationId,
      analysisId: analysis.id,
      blockId: block.id,
      blockIndex: block.blockIndex,
      status: block.status,
      isPartial: analysis.isPartial,
      needsReview: analysis.status === "needs_review",
      destinationCourses: block.destinationCourseEditionIds.map(toCourse),
      siblingCourseIds: courseIdsOfBlock(block).filter((id) => id !== courseId),
      doubtCount: block.doubts.filter(isOpenQuestion).length,
      inProposal: inProposal(destinationId, analysis, block),
    };
  };
  const matrix: MatrixRow[] = originCourses.map((course) => ({
    course,
    cells: interests.map((i) =>
      cellFor(i.destinationInstitutionId, course.courseId),
    ),
  }));

  // --- focus course and evidence
  const focusCells = focusDestination
    ? originCourses.map((c) => ({
        course: c,
        cell: cellFor(focusDestination, c.courseId),
      }))
    : [];
  let focusCourse: string | null = null;
  if (
    sources.query.courseId &&
    originCourses.some((c) => c.courseId === sources.query.courseId)
  ) {
    focusCourse = sources.query.courseId;
  } else {
    focusCourse =
      focusCells.find(
        ({ cell }) =>
          cell.kind === "bloque" &&
          !cell.isPartial &&
          cell.status === "condicional",
      )?.course.courseId ??
      originCourses[0]?.courseId ??
      null;
  }

  const focus = destinations.find((d) => d.institutionId === focusDestination);
  let evidence: EvidencePanel | null = null;
  if (focusDestination && focusCourse) {
    const cell = cellFor(focusDestination, focusCourse);
    const base: EvidencePanel = {
      destinationId: focusDestination,
      courseId: focusCourse,
      cell: cell.kind,
      ...(focusAnalysis && withoutDestinationGuides(focusAnalysis)
        ? { unread: true }
        : {}),
      blockId: cell.kind === "anterior" ? cell.blockId : null,
      blockIndex: null,
      status: null,
      isPartial: focusAnalysis?.isPartial ?? false,
      needsReview: focusAnalysis?.status === "needs_review",
      origin: [],
      destination: [],
      originCredits: null,
      destinationCredits: null,
      creditsSystem: null,
      citations: [],
      rules: [],
      doubts: [],
      inProposal: false,
      proposalConflict: null,
      hasDraft: focusProposal !== null,
    };
    const block =
      cell.kind === "bloque" && focusAnalysis
        ? (focusAnalysis.blocks.find((b) => b.id === cell.blockId) ?? null)
        : null;
    if (block && focusAnalysis && cell.kind === "bloque") {
      const originExtractions = new Set(
        block.originCourseEditionIds
          .map((id) => editionById.get(id)?.extractionId)
          .filter(Boolean),
      );
      const destExtractions = new Set(
        block.destinationCourseEditionIds
          .map((id) => editionById.get(id)?.extractionId)
          .filter(Boolean),
      );
      const fragmentById = new Map(sources.fragments.map((f) => [f.id, f]));
      const blockCourseIds = new Set(courseIdsOfBlock(block));
      const conflictIndex = (focusProposal?.blocks ?? []).findIndex(
        (pb) =>
          !(
            pb.analysisId === focusAnalysis.id &&
            sameSet(
              pb.originItems.map((item) => item.editionId),
              block.originCourseEditionIds,
            )
          ) &&
          pb.originItems.some(
            (item) =>
              (item.courseId !== null && blockCourseIds.has(item.courseId)) ||
              (item.editionId !== null &&
                block.originCourseEditionIds.includes(item.editionId)),
          ),
      );
      evidence = {
        ...base,
        blockId: block.id,
        blockIndex: block.blockIndex,
        status: block.status,
        origin: block.originCourseEditionIds.map(toCourse),
        destination: block.destinationCourseEditionIds.map(toCourse),
        originCredits: block.originCreditsTotal,
        destinationCredits: block.destinationCreditsTotal,
        creditsSystem: block.creditsSystem,
        citations: block.claims.map((claim, index) => {
          const fragment = fragmentById.get(claim.fragmentId);
          const side = fragment
            ? originExtractions.has(fragment.extractionId)
              ? "origen"
              : destExtractions.has(fragment.extractionId)
                ? "destino"
                : null
            : null;
          return {
            n: index + 1,
            side,
            quotedText: claim.quotedText,
            rationale: claim.rationale,
            sourceUrl: fragment?.sourceUrl ?? null,
          };
        }),
        rules: block.ruleVerdicts.map((r) => ({
          type: r.type,
          verdict: r.verdict,
          reason: r.reason ?? null,
          sourceUrl: r.sourceUrl,
          sourceQuote: r.sourceQuote,
        })),
        doubts: block.doubts.filter(isOpenQuestion).map((d) => ({
          code: d.code,
          message: d.message,
          sourceUrl: d.sourceUrl,
        })),
        inProposal: cell.inProposal,
        proposalConflict:
          conflictIndex >= 0 ? { blockIndex: conflictIndex + 1 } : null,
      };
    } else {
      evidence = base;
    }
  }

  // --- deadlines and alerts
  const deadlines = upcomingDeadlines(sources.screening, interests, today);
  const alerts: HomeAlert[] = [];
  const urgent = deadlines.find(
    (d) => d.daysLeft !== null && d.daysLeft <= DEADLINE_ALERT_DAYS,
  );
  if (urgent) alerts.push({ kind: "plazo", deadline: urgent });
  for (const interest of interests) {
    const a = latest.get(interest.destinationInstitutionId);
    if (a?.status === "needs_review")
      alerts.push({
        kind: "guia_cambiada",
        destinationId: interest.destinationInstitutionId,
        analysisId: a.id,
      });
  }
  for (const interest of interests) {
    const coverage = screeningById.get(interest.destinationInstitutionId)
      ?.coverage.status;
    if (coverage === "parcial" || coverage === "sin_guias")
      alerts.push({
        kind: "guias_incompletas",
        destinationId: interest.destinationInstitutionId,
        coverage,
      });
  }

  // --- state and next step
  let state: HomeState;
  if (!context) state = "sin_contexto";
  else if (context.originCourseIds.length === 0) state = "sin_asignaturas";
  else if (interests.length === 0) state = "sin_destinos";
  else state = "en_marcha";

  const origin: StudentHome["origin"] = context
    ? {
        courses: originCourses,
        creditsTotal: sum(
          originCourses
            .map((c) => creditsOf(c.courseId))
            .filter((v): v is string => v !== null),
        ),
        creditsSystem: originSystem,
      }
    : null;
  const nextStep = decideNextStep({
    state,
    interests: interests.map((i) => ({
      id: i.destinationInstitutionId,
      analysis: latest.get(i.destinationInstitutionId) ?? null,
    })),
    focusDestination,
    focusAnalysis,
    focusOutdated:
      !!context && !!focusAnalysis && isOutdated(focusAnalysis, context),
    focusUnproven: !focus?.totals?.comparable && !focus?.totals?.noFigure,
    focusRepeatable: focus?.repeatable ?? false,
    originGuidesMissing,
    focusUnread: focus?.unread ?? false,
    toJoin: coursesToJoin({
      destinations,
      focus: { destinationId: focusDestination, courseId: focusCourse },
      origin,
      proposal: focusProposal,
    }),
    planIssue: planIssue(originCourses),
    pending: pendingCourses({
      destinations,
      focus: { destinationId: focusDestination, courseId: focusCourse },
      matrix,
      origin,
      proposal: focusProposal,
    }),
    focusProposal,
  });

  const otherWork = study.others.flatMap((id): OtherWork[] => {
    const name = institutionById.get(id)?.name;
    if (!name) return [];
    const analysis = latestAnalysis(sources.analyses, id);
    const proposal = proposalFor(
      sources.drafts,
      sources.versions,
      id,
      courseOfItem,
    );
    return [
      {
        destinationId: id,
        name,
        analysis: analysis ? analysisView(analysis) : null,
        draftId: proposal && proposal.blockCount > 0 ? proposal.draftId : null,
        version: proposal?.versions.at(-1)?.versionNumber ?? null,
      },
    ];
  });

  return {
    asOf: today,
    state,
    context: context
      ? {
          institutionName: context.institutionName ?? null,
          degreeName: context.degreeName ?? null,
          academicYear: context.academicYear,
          period: context.period,
          languages: [...context.languages],
        }
      : null,
    origin,
    originCatalogAvailable:
      sources.originCatalogAvailable ??
      (context ? originCourses.length > 0 || true : undefined),
    nextStep,
    alerts: alerts.slice(0, MAX_ALERTS),
    destinations,
    focus: { destinationId: focusDestination, courseId: focusCourse },
    ...(study.reason ? { focusReason: study.reason } : {}),
    ...(otherWork.length > 0 ? { otherWork } : {}),
    matrix,
    evidence,
    savedVersions: sources.versions.flatMap((v) => {
      const draft = sources.drafts.find((d) => d.id === v.draftId);
      return draft &&
        interests.some(
          (i) => i.destinationInstitutionId === draft.destinationInstitutionId,
        )
        ? [
            {
              id: v.id,
              draftId: draft.id,
              destinationId: draft.destinationInstitutionId,
              versionNumber: v.versionNumber,
              createdAt: v.createdAt.toISOString(),
            },
          ]
        : [];
    }),
    proposal: focusProposal
      ? {
          draftId: focusProposal.draftId,
          revision: focusProposal.revision,
          title: focusProposal.title,
          updatedAt: focusProposal.updatedAt,
          blockCount: focusProposal.blockCount,
          courseIds: focusProposal.courseIds,
          hasUnversionedChanges: focusProposal.hasUnversionedChanges,
          versions: focusProposal.versions,
        }
      : null,
    proposals: [...draftByDestination].flatMap(([destinationId, p]) =>
      p
        ? [
            {
              destinationId,
              draftId: p.draftId,
              version: p.versions.at(-1)?.versionNumber ?? null,
              hasUnversionedChanges: p.hasUnversionedChanges,
            },
          ]
        : [],
    ),
    otherProposals: new Set(
      sources.drafts
        .map((d) => d.destinationInstitutionId)
        .filter((id) => id !== focusDestination),
    ).size,
    deadlines,
    application: applicationDate(
      sources.screening,
      interests,
      focusDestination,
      today,
    ),
    lastVisitSince: sources.lastVisitSince?.toISOString() ?? null,
  };
}

type InterestAnalysis = { id: string; analysis: Analysis | null };

/** A changed guide, then a missing analysis, then a failed one. */
function analysisStep(interests: readonly InterestAnalysis[]): NextStep | null {
  const changed = interests.find((i) => i.analysis?.status === "needs_review");
  if (changed?.analysis)
    return {
      rule: "revisar_guia_cambiada",
      destinationId: changed.id,
      analysisId: changed.analysis.id,
    };
  const pending = interests.find((i) => i.analysis === null);
  if (pending) return { rule: "analizar_destino", destinationId: pending.id };
  const failed = interests.find((i) => i.analysis?.status === "failed");
  if (failed?.analysis)
    return {
      rule: "reintentar_analisis",
      destinationId: failed.id,
      analysisId: failed.analysis.id,
    };
  return null;
}

const PENDING_RULE = {
  condicional: "resolver_condicional",
  sin_cubrir: "buscar_alternativa",
  sin_evaluar: "comprobar_equivalencia",
} as const;

/**
 * The first rule that applies, in a fixed order (M6-29). The home is about
 * the destination in focus, so its pending work goes first; the others only
 * give the step when there is nothing to do on it but wait, or when its
 * proposal is up to date.
 */
export function decideNextStep(input: {
  state: HomeState;
  interests: readonly InterestAnalysis[];
  focusDestination: string | null;
  focusAnalysis: Analysis | null;
  /** Older than the saved selection: nothing to build on. */
  focusOutdated: boolean;
  /** Its credits cannot be compared with today's, for no known reason. */
  focusUnproven: boolean;
  /** There are published guides it did not read. */
  focusRepeatable: boolean;
  /** Without them analysing again would not make it comparable. */
  originGuidesMissing: boolean;
  /** It had no guide of the destination either: there is nothing to join. */
  focusUnread: boolean;
  planIssue: PlanIssue | null;
  /** Chosen courses the draft leaves out, with and without a guide today. */
  toJoin: { ready: number; withoutGuide: number };
  pending: readonly PendingCourse[];
  focusProposal: HomeProposal | null;
}): NextStep {
  if (input.state === "sin_contexto") return { rule: "completar_contexto" };
  if (input.state === "sin_asignaturas") return { rule: "elegir_asignaturas" };
  if (input.state === "sin_destinos" || !input.focusDestination)
    return { rule: "anadir_destinos" };
  if (input.planIssue === "fuera_plan") return { rule: "revisar_asignaturas" };
  if (input.planIssue) return { rule: "revisar_plan" };

  const destinationId = input.focusDestination;
  const others = input.interests.filter((i) => i.id !== destinationId);
  const ownStep = analysisStep(
    input.interests.filter((i) => i.id === destinationId),
  );
  if (ownStep) return ownStep;
  if (!isReadable(input.focusAnalysis))
    return (
      analysisStep(others) ?? {
        rule: "esperar_analisis",
        destinationId,
        ...(input.focusOutdated ? { outdated: true } : {}),
      }
    );
  if (
    input.focusOutdated &&
    input.originGuidesMissing &&
    !input.focusRepeatable
  )
    return { rule: "falta_guia", destinationId };
  if (
    input.focusRepeatable ||
    input.focusOutdated ||
    (input.focusUnproven && !input.originGuidesMissing)
  )
    return {
      rule: "repetir_analisis",
      destinationId,
      analysisId: input.focusAnalysis.id,
      ...(input.focusOutdated
        ? { why: "anterior" as const }
        : input.focusRepeatable
          ? { why: "guias" as const }
          : {}),
    };

  const course =
    input.pending.find((c) => c.kind === "condicional") ?? input.pending[0];
  if (course)
    return {
      rule: PENDING_RULE[course.kind],
      destinationId,
      courseId: course.courseId,
    };

  // An empty draft is not "up to date": it still has to be filled.
  if (!input.focusProposal || input.focusProposal.blockCount === 0) {
    if (input.focusUnread)
      return (
        analysisStep(others) ?? { rule: "sin_guias_destino", destinationId }
      );
    return {
      rule: "crear_borrador",
      destinationId,
      draftId: input.focusProposal?.draftId ?? null,
    };
  }
  if (input.focusProposal.hasUnversionedChanges)
    return {
      rule: "guardar_version",
      destinationId,
      draftId: input.focusProposal.draftId,
    };
  // Saved, but not whole: it cannot be called up to date.
  if (input.toJoin.ready > 0)
    return {
      rule: "unir_asignaturas",
      destinationId,
      count: input.toJoin.ready,
    };
  const last = input.focusProposal.versions.at(-1);
  const { completedAt } = input.focusAnalysis;
  return (
    analysisStep(others) ?? {
      rule: "propuesta_al_dia",
      destinationId,
      draftId: input.focusProposal.draftId,
      ...(input.toJoin.withoutGuide > 0
        ? { withoutGuide: input.toJoin.withoutGuide }
        : {}),
      ...(last && completedAt && new Date(last.createdAt) < completedAt
        ? { older: true as const }
        : {}),
    }
  );
}
