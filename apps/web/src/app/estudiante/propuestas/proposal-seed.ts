import type { AnalysisCourseEdition, EditionSnapshotRecord } from "@ea/catalog";
import type { AnalysisDetailRecord } from "@ea/engine";
import type {
  ProposalBlock,
  ProposalBlockItem,
  ProposalCitation,
  ProposalDoubt,
} from "@ea/mobility";
import { isOpenQuestion } from "../_home/build-home";
import { safeSourceHref } from "./proposal-ui";

/** Fragment provenance needed to cite a claim (subset of `@ea/sources`). */
export type SeedFragment = {
  id: string;
  sourceUrl: string | null;
  capturedAt: Date | null;
  textFingerprint: string | null;
};

export type ProposalSeed = {
  analysisId: string;
  destinationInstitutionId: string;
  blocks: ProposalBlock[];
  doubts: ProposalDoubt[];
};

function itemFromSnapshot(edition: EditionSnapshotRecord): ProposalBlockItem {
  return {
    editionId: edition.editionId,
    courseId: edition.courseId,
    code: edition.code,
    title: edition.title,
    creditsValue: edition.creditsValue,
    creditsSystem: edition.creditsSystem,
    period: edition.periodNormalized,
    academicYear: edition.academicYear,
    sourceUrl: safeSourceHref(edition.sourceUrl),
    sourceDate: edition.capturedAt ? edition.capturedAt.toISOString() : null,
    extractionId: edition.extractionId,
  };
}

/** Maps a current published edition to a proposal item (no capture date). */
export function itemFromCurrentEdition(
  edition: AnalysisCourseEdition,
): ProposalBlockItem {
  return {
    editionId: edition.editionId,
    courseId: edition.courseId,
    code: edition.code,
    title: edition.title,
    creditsValue: edition.creditsValue,
    creditsSystem: edition.creditsSystem,
    period: edition.periodNormalized,
    academicYear: edition.academicYear,
    sourceUrl: safeSourceHref(edition.sourceUrl),
    sourceDate: null,
    extractionId: edition.extractionId,
  };
}

/**
 * What the analysis cites and the rules it read for one block. A claim
 * without a public source URL is not cited (no source, no claim).
 */
export function blockEvidence(
  block: Pick<
    AnalysisDetailRecord["blocks"][number],
    "claims" | "ruleVerdicts"
  >,
  fragmentById: ReadonlyMap<string, SeedFragment>,
): Pick<ProposalBlock, "citations" | "ruleIds"> {
  const citations: ProposalCitation[] = [];
  for (const claim of block.claims) {
    const fragment = fragmentById.get(claim.fragmentId);
    const sourceUrl = safeSourceHref(fragment?.sourceUrl ?? null);
    if (!fragment || !sourceUrl) continue;
    citations.push({
      fragmentId: claim.fragmentId,
      quote: claim.quotedText,
      sourceUrl,
      capturedAt: fragment.capturedAt
        ? fragment.capturedAt.toISOString()
        : null,
      locator: null,
      textFingerprint:
        fragment.textFingerprint &&
        /^[0-9a-f]{64}$/.test(fragment.textFingerprint)
          ? fragment.textFingerprint
          : null,
    });
  }
  const ruleIds = [
    ...new Set(
      block.ruleVerdicts
        .map((verdict) => verdict.ruleId)
        .filter((id): id is string => id !== null),
    ),
  ];
  return { citations, ruleIds };
}

/**
 * Builds the blocks and doubts of a new draft from a student's analysis.
 * Only data already stored by the analysis is copied: blocks keep their
 * honest status, exact editions, rule references and verified literal quotes.
 * A block whose editions can no longer be read is left out.
 */
export function buildProposalSeed(
  analysis: AnalysisDetailRecord,
  editions: readonly EditionSnapshotRecord[],
  fragments: readonly SeedFragment[],
): ProposalSeed {
  const editionById = new Map(editions.map((e) => [e.editionId, e]));
  const fragmentById = new Map(fragments.map((f) => [f.id, f]));

  const blocks: ProposalBlock[] = [];
  const keptBlockIds = new Set<string>();
  for (const block of analysis.blocks) {
    const originItems = block.originCourseEditionIds
      .map((id) => editionById.get(id))
      .filter((e): e is EditionSnapshotRecord => e !== undefined)
      .map(itemFromSnapshot);
    const destinationItems = block.destinationCourseEditionIds
      .map((id) => editionById.get(id))
      .filter((e): e is EditionSnapshotRecord => e !== undefined)
      .map(itemFromSnapshot);
    if (
      originItems.length === 0 ||
      destinationItems.length === 0 ||
      originItems.length !== block.originCourseEditionIds.length ||
      destinationItems.length !== block.destinationCourseEditionIds.length
    ) {
      continue;
    }

    blocks.push({
      id: block.id,
      status: block.status,
      originItems,
      destinationItems,
      analysisId: analysis.id,
      ...blockEvidence(block, fragmentById),
      notes: null,
    });
    keptBlockIds.add(block.id);
  }

  const doubts: ProposalDoubt[] = [];
  const seenDoubtIds = new Set<string>();
  const allDoubts = [
    ...analysis.doubts,
    ...analysis.blocks.flatMap((block) => block.doubts),
  ];
  for (const doubt of allDoubts) {
    // A doubt that only repeats a rule verdict is already in «Comprobaciones»
    // with its quote; the draft keeps the questions for coordination.
    if (seenDoubtIds.has(doubt.id) || !isOpenQuestion(doubt)) continue;
    seenDoubtIds.add(doubt.id);
    doubts.push({
      id: doubt.id,
      text: doubt.message,
      resolved: false,
      blockId:
        doubt.blockId !== null && keptBlockIds.has(doubt.blockId)
          ? doubt.blockId
          : null,
      sourceUrl: safeSourceHref(doubt.sourceUrl),
    });
  }

  return {
    analysisId: analysis.id,
    destinationInstitutionId: analysis.destinationInstitutionId,
    blocks,
    doubts,
  };
}
