import {
  type EditionSnapshotRecord,
  listEditionSnapshotsByIds,
} from "@ea/catalog";
import type { DbTransaction } from "@ea/db";
import { listInstitutionsByIds, listRulesByIds } from "@ea/institutions";
import { type FragmentSnapshotRecord, listFragmentsByIds } from "@ea/sources";
import { z } from "zod";
import { knownIsoDate } from "./iso-date.ts";
import type {
  ProposalBlock,
  ProposalBlockItem,
  ProposalCitation,
} from "./proposal-types.ts";

const uuidSchema = z.uuid();

type CatalogFragmentField = keyof EditionSnapshotRecord["fieldFragmentRefs"];

const CATALOG_FRAGMENT_FIELDS: ReadonlySet<string> =
  new Set<CatalogFragmentField>([
    "code",
    "title",
    "credits",
    "period",
    "languages",
    "contents",
    "learningOutcomes",
  ]);

// Require at least one non-ignorable letter or digit so punctuation/fillers
// alone (".", "…", "\u200b") never pass as a literal catalog quote.
const HAS_QUOTE_CONTENT = /(?!\p{Default_Ignorable_Code_Point})[\p{L}\p{N}]/u;

export function normalizeUuid(value: string): string {
  return value.trim().toLowerCase();
}

function addUniqueEditionIds(
  items: readonly Pick<ProposalBlockItem, "editionId">[],
  seen: Set<string>,
): boolean {
  for (const item of items) {
    if (!item.editionId) continue;
    const id = normalizeUuid(item.editionId);
    if (seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

/**
 * Ensures no catalog course edition appears more than once on the origin side
 * or on the destination side across all blocks of a proposal (within a block
 * or across blocks). Equivalent UUID casings are treated as the same edition.
 * Manual items without a catalog edition (`editionId === null`) are allowed.
 */
export function hasUniqueEditionIdsPerSide(
  blocks: readonly Pick<ProposalBlock, "originItems" | "destinationItems">[],
): boolean {
  const originIds = new Set<string>();
  const destinationIds = new Set<string>();

  for (const block of blocks) {
    if (!addUniqueEditionIds(block.originItems, originIds)) return false;
    if (!addUniqueEditionIds(block.destinationItems, destinationIds)) {
      return false;
    }
  }

  return true;
}

/**
 * Verifies that a clean source fragment is bound to a specific catalog edition
 * by exact extraction, exact catalog field, and exact fragment reference ID
 * (using canonical UUID comparison).
 */
export function editionOwnsFragment(
  edition: Pick<EditionSnapshotRecord, "extractionId" | "fieldFragmentRefs">,
  fragment: Pick<FragmentSnapshotRecord, "id" | "extractionId" | "field">,
): boolean {
  if (
    normalizeUuid(edition.extractionId) !== normalizeUuid(fragment.extractionId)
  ) {
    return false;
  }
  if (!CATALOG_FRAGMENT_FIELDS.has(fragment.field)) {
    return false;
  }
  const refsByField = edition.fieldFragmentRefs;
  if (!refsByField || typeof refsByField !== "object") {
    return false;
  }
  const field = fragment.field as CatalogFragmentField;
  if (!Object.hasOwn(refsByField, field)) {
    return false;
  }
  const refs = refsByField[field];
  if (!Array.isArray(refs) || refs.length === 0) {
    return false;
  }
  const targetId = normalizeUuid(fragment.id);
  return refs.some(
    (refId) => typeof refId === "string" && normalizeUuid(refId) === targetId,
  );
}

/**
 * Verifies that a catalog citation quote is a non-vacuous verbatim substring
 * of the referenced clean fragment's text.
 */
export function isLiteralQuoteOfFragment(
  quote: string,
  fragmentText: string,
): boolean {
  if (!HAS_QUOTE_CONTENT.test(quote)) return false;
  return fragmentText.includes(quote);
}

type BlockEvidenceContext = {
  normOrigin: string;
  normDest: string;
  editionsById: ReadonlyMap<string, EditionSnapshotRecord>;
  ruleIdsFound: ReadonlySet<string>;
  fragmentsById: ReadonlyMap<string, FragmentSnapshotRecord>;
};

function collectSideEditions(
  items: readonly ProposalBlockItem[],
  expectedInstitutionId: string,
  editionsById: ReadonlyMap<string, EditionSnapshotRecord>,
  target: EditionSnapshotRecord[],
): boolean {
  for (const item of items) {
    if (!item.editionId) continue;
    const ed = editionsById.get(normalizeUuid(item.editionId));
    if (!ed || normalizeUuid(ed.institutionId) !== expectedInstitutionId) {
      return false;
    }
    target.push(ed);
  }
  return true;
}

function validateBlockCitation(
  citation: ProposalCitation,
  blockEditions: readonly EditionSnapshotRecord[],
  fragmentsById: ReadonlyMap<string, FragmentSnapshotRecord>,
): boolean {
  if (!citation.fragmentId) return true;
  const fragment = fragmentsById.get(normalizeUuid(citation.fragmentId));
  if (!fragment) return false;
  if (!blockEditions.some((ed) => editionOwnsFragment(ed, fragment))) {
    return false;
  }
  return isLiteralQuoteOfFragment(citation.quote, fragment.text);
}

function validateBlockEvidence(
  block: ProposalBlock,
  ctx: BlockEvidenceContext,
): boolean {
  const blockEditions: EditionSnapshotRecord[] = [];
  if (
    !collectSideEditions(
      block.originItems,
      ctx.normOrigin,
      ctx.editionsById,
      blockEditions,
    )
  ) {
    return false;
  }
  if (
    !collectSideEditions(
      block.destinationItems,
      ctx.normDest,
      ctx.editionsById,
      blockEditions,
    )
  ) {
    return false;
  }
  if (block.ruleIds.some((id) => !ctx.ruleIdsFound.has(normalizeUuid(id)))) {
    return false;
  }
  return block.citations.every((citation) =>
    validateBlockCitation(citation, blockEditions, ctx.fragmentsById),
  );
}

export type ProposalEvidenceValidationInput = {
  originInstitutionId: string;
  destinationInstitutionId: string;
  blocks: readonly ProposalBlock[];
  institutionIds: ReadonlySet<string>;
  editionsById: ReadonlyMap<string, EditionSnapshotRecord>;
  ruleIdsFound: ReadonlySet<string>;
  fragmentsById: ReadonlyMap<string, FragmentSnapshotRecord>;
};

export type ProposalEvidenceValidationResult =
  { ok: true } | { ok: false; error: "invalid" | "reference" };

/**
 * Pure validation of proposal block editions and catalog citations against
 * already-loaded institutions, editions, rules and fragments.
 */
export function validateProposalEvidence(
  input: ProposalEvidenceValidationInput,
): ProposalEvidenceValidationResult {
  if (!hasUniqueEditionIdsPerSide(input.blocks)) {
    return { ok: false, error: "invalid" };
  }

  const normOrigin = normalizeUuid(input.originInstitutionId);
  const normDest = normalizeUuid(input.destinationInstitutionId);
  if (normOrigin === normDest) {
    return { ok: false, error: "reference" };
  }
  if (
    !input.institutionIds.has(normOrigin) ||
    !input.institutionIds.has(normDest)
  ) {
    return { ok: false, error: "reference" };
  }

  const ctx: BlockEvidenceContext = {
    normOrigin,
    normDest,
    editionsById: input.editionsById,
    ruleIdsFound: input.ruleIdsFound,
    fragmentsById: input.fragmentsById,
  };

  for (const block of input.blocks) {
    if (!validateBlockEvidence(block, ctx)) {
      return { ok: false, error: "reference" };
    }
  }

  return { ok: true };
}

type CollectedReferenceIds =
  | {
      ok: true;
      editionIds: string[];
      ruleIds: string[];
      fragmentIds: string[];
    }
  | { ok: false; error: "invalid" };

function addValidUuids(
  values: readonly (string | null)[],
  target: Set<string>,
): boolean {
  for (const value of values) {
    if (!value) continue;
    if (!uuidSchema.safeParse(value).success) return false;
    target.add(normalizeUuid(value));
  }
  return true;
}

export function collectProposalReferenceIds(
  blocks: readonly ProposalBlock[],
): CollectedReferenceIds {
  const editionIds = new Set<string>();
  const ruleIds = new Set<string>();
  const fragmentIds = new Set<string>();

  for (const block of blocks) {
    const blockEditionIds = [
      ...block.originItems.map((item) => item.editionId),
      ...block.destinationItems.map((item) => item.editionId),
    ];
    if (!addValidUuids(blockEditionIds, editionIds)) {
      return { ok: false, error: "invalid" };
    }
    if (!addValidUuids(block.ruleIds, ruleIds)) {
      return { ok: false, error: "invalid" };
    }
    const blockFragmentIds = block.citations.map((c) => c.fragmentId);
    if (!addValidUuids(blockFragmentIds, fragmentIds)) {
      return { ok: false, error: "invalid" };
    }
  }

  return {
    ok: true,
    editionIds: [...editionIds],
    ruleIds: [...ruleIds],
    fragmentIds: [...fragmentIds],
  };
}

export type ResolvedProposalReferences = {
  ok: true;
  originInstitution: Awaited<ReturnType<typeof listInstitutionsByIds>>[number];
  destinationInstitution: Awaited<
    ReturnType<typeof listInstitutionsByIds>
  >[number];
  rawEditions: EditionSnapshotRecord[];
  editionById: Map<string, EditionSnapshotRecord>;
  rawRules: Awaited<ReturnType<typeof listRulesByIds>>;
  rawFragments: FragmentSnapshotRecord[];
  fragmentById: Map<string, FragmentSnapshotRecord>;
};

export function catalogBlockItems(
  block: ProposalBlock,
  resolved: ResolvedProposalReferences,
  target: "draft" | "version",
) {
  const enrichItem = (item: ProposalBlockItem): ProposalBlockItem => {
    // A draft stored before its dates were checked never prints a false one.
    const own =
      target === "version"
        ? { ...item, sourceDate: knownIsoDate(item.sourceDate) }
        : { ...item };
    if (!item.editionId) return own;
    const ed = resolved.editionById.get(normalizeUuid(item.editionId));
    if (!ed) return own;
    return {
      editionId: ed.editionId,
      courseId: ed.courseId,
      code: ed.code,
      title: ed.title,
      creditsValue: ed.creditsValue,
      creditsSystem: ed.creditsSystem,
      period: ed.periodNormalized,
      academicYear: ed.academicYear,
      sourceUrl: ed.sourceUrl ?? (target === "version" ? item.sourceUrl : null),
      sourceDate:
        ed.capturedAt?.toISOString() ??
        (target === "version" ? own.sourceDate : null),
      extractionId: ed.extractionId,
    };
  };

  return {
    originItems: block.originItems.map(enrichItem),
    destinationItems: block.destinationItems.map(enrichItem),
  };
}

export type ResolveProposalReferencesResult =
  ResolvedProposalReferences | { ok: false; error: "invalid" | "reference" };

async function loadReferencedCatalogData(
  tx: DbTransaction,
  collected: Extract<CollectedReferenceIds, { ok: true }>,
) {
  const rawEditions =
    collected.editionIds.length > 0
      ? await listEditionSnapshotsByIds(collected.editionIds, tx)
      : [];
  const rawRules =
    collected.ruleIds.length > 0
      ? await listRulesByIds(collected.ruleIds, tx)
      : [];
  const rawFragments =
    collected.fragmentIds.length > 0
      ? await listFragmentsByIds(collected.fragmentIds, tx)
      : [];

  return {
    rawEditions,
    editionById: new Map(
      rawEditions.map((ed) => [normalizeUuid(ed.editionId), ed]),
    ),
    rawRules,
    ruleIdsFound: new Set(rawRules.map((rule) => normalizeUuid(rule.id))),
    rawFragments,
    fragmentById: new Map(
      rawFragments.map((frag) => [normalizeUuid(frag.id), frag]),
    ),
  };
}

/**
 * Resolves live institutions, catalog course editions, rule versions and clean
 * fragments in PostgreSQL and validates every block's editions and citations
 * before persisting a draft or freezing a new immutable version.
 */
export async function resolveAndValidateProposalReferences(
  tx: DbTransaction,
  originInstitutionId: string,
  destinationInstitutionId: string,
  blocks: readonly ProposalBlock[],
): Promise<ResolveProposalReferencesResult> {
  if (!hasUniqueEditionIdsPerSide(blocks)) {
    return { ok: false, error: "invalid" };
  }

  const normOrigin = normalizeUuid(originInstitutionId);
  const normDest = normalizeUuid(destinationInstitutionId);
  if (normOrigin === normDest) {
    return { ok: false, error: "reference" };
  }

  const collected = collectProposalReferenceIds(blocks);
  if (!collected.ok) return collected;

  const institutions = await listInstitutionsByIds([normOrigin, normDest], tx);
  const instById = new Map(
    institutions.map((inst) => [normalizeUuid(inst.id), inst]),
  );
  const originInstitution = instById.get(normOrigin);
  const destinationInstitution = instById.get(normDest);
  if (!originInstitution || !destinationInstitution) {
    return { ok: false, error: "reference" };
  }

  const loaded = await loadReferencedCatalogData(tx, collected);
  const validation = validateProposalEvidence({
    originInstitutionId: normOrigin,
    destinationInstitutionId: normDest,
    blocks,
    institutionIds: new Set(instById.keys()),
    editionsById: loaded.editionById,
    ruleIdsFound: loaded.ruleIdsFound,
    fragmentsById: loaded.fragmentById,
  });
  if (!validation.ok) return validation;

  return {
    ok: true,
    originInstitution,
    destinationInstitution,
    rawEditions: loaded.rawEditions,
    editionById: loaded.editionById,
    rawRules: loaded.rawRules,
    rawFragments: loaded.rawFragments,
    fragmentById: loaded.fragmentById,
  };
}
