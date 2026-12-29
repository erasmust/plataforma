import type { Actor } from "@ea/identity";
import type { OfferDetail } from "@ea/institutions";
import type { OfferConditionReview } from "../../packages/core/mobility/src/offer-conditions.ts";
import {
  type OfferReference,
  type OfferScope,
  offerScopeKey,
  resolveOfferScope,
} from "../../packages/core/mobility/src/offer-scope.ts";
import type { PublicSourceCaptureRecord } from "../../packages/core/mobility/src/reviewed-assertion.ts";
import type {
  SavedOfferCitationPin,
  SavedOfferConditions,
  SavedOfferConfirmationInstant,
  SavedOfferExactCaptureInstants,
  SavedOfferExactInstants,
} from "../../packages/core/mobility/src/saved-offer-conditions.ts";
import {
  savedOffer,
  studentContext,
} from "../../packages/core/mobility/src/schema.ts";
import {
  capture,
  context,
  offer,
  ref,
  review,
  scope,
} from "./offer-conditions.ts";

// Independently calculated SHA-256 vectors for the sorted JSON strings
// [key, relation, procedureId or null]. Single rows use "registration".
export const assignmentDigests = {
  application:
    "bdd52d8ac5537d3ff53e21cb194a9acc788a4954e62eccb0abcdb3c2cbd7abcb",
  independent:
    "405217ecd9a4e76dfe833bf5ba756ec0c4483addcd614d4f60259e027ad45e6a",
  // Independent with "proc-1".
  identified:
    "f88de585718b0dfb571cc9d2e050eda911211a8c4142ffff34769f314bbbf88c",
  // "other" independent with "proc-b" or "proc-c", then "registration" application.
  multi: "0cb8e42b5f56e5f3a14c4edc2d32d45b1f62895f8008cd4718230877db876e07",
  wrongProcedure:
    "2bf692e855adec0f209c557892ae002244d8b847070b6d20a80d1c835adc6aab",
} as const;

// 2026-11-20T12:00:00.000000Z in epoch microseconds.
export const SAVED_OFFER_EXACT_ANCHOR_US = 1_795_176_000_000_000n;
export const SAVED_OFFER_EXACT_CUT_US = SAVED_OFFER_EXACT_ANCHOR_US + 500n;

// Exact floor projection to millisecond Date (including pre-epoch instants).
export function floorMicrosToDate(us: bigint): Date {
  return new Date(Number((us < 0n ? us - 999n : us) / 1000n));
}

export type SyntheticSavedOfferSite = Readonly<{
  scope: OfferScope;
  offer: OfferDetail;
  review: OfferConditionReview;
  reference: OfferReference;
  confirmedAt: bigint;
}>;

export type SyntheticExactSavedOfferScenario = Readonly<{
  originInstitutionId: string;
  destinationInstitutionId: string;
  degreeId: string;
  context: {
    institutionId: string;
    degreeId: string;
    academicYear: "2026-27";
    period: "S1";
  };
  north: SyntheticSavedOfferSite;
  south: SyntheticSavedOfferSite;
  capture: PublicSourceCaptureRecord;
  exactCapture: Readonly<{
    extractionId: string;
    captureId: string;
    capturedAt: bigint;
    extractedAt: bigint;
    reviewDecidedAt: bigint;
    reviewId: string;
  }>;
  reviewPin: SavedOfferCitationPin;
  reviewPins: readonly SavedOfferCitationPin[];
  latestReview: NonNullable<SavedOfferExactInstants["latestReviews"]>[number];
  observedAt: bigint;
}>;

export function createSyntheticActor(userId: string) {
  return {
    kind: "user" as const,
    userId,
    mfaEnabled: false,
    memberships: [
      {
        role: "student" as const,
        scopeType: "global" as const,
        scopeId: null,
        validFrom: new Date("2026-01-01T00:00:00.000Z"),
        validUntil: null,
        revokedAt: null,
      },
    ],
  } satisfies Actor;
}

function computeSiteReference(
  siteScope: OfferScope,
  siteOffer: OfferDetail,
  siteContext: SyntheticExactSavedOfferScenario["context"],
): OfferReference {
  const scopeQuote = ref("scope");
  const resolved = resolveOfferScope(siteScope, {
    offers: [siteOffer],
    context: siteContext,
    asOf: "2026-11-20",
    claims: [
      {
        scope: siteScope,
        evidence: {
          ...scopeQuote,
          public: true,
          reviewed: true,
          excerpt: scopeQuote.sourceQuote,
        },
      },
    ],
  });
  if (resolved.status !== "accredited")
    throw new Error(`fixture reference failed: ${resolved.reason}`);
  return resolved.reference;
}

type ScenarioOptions = {
  observedAt?: bigint;
  northConfirmedAt?: bigint;
  southConfirmedAt?: bigint;
  capturedAt?: bigint;
  extractedAt?: bigint;
  reviewDecidedAt?: bigint;
  originInstitutionId?: string;
  destinationInstitutionId?: string;
  degreeId?: string;
  offerId?: string;
  northSiteId?: string;
  southSiteId?: string;
};

function buildSyntheticIds(options?: ScenarioOptions) {
  return {
    originInstitutionId:
      options?.originInstitutionId ?? "11111111-1111-4111-8111-111111111111",
    destinationInstitutionId:
      options?.destinationInstitutionId ??
      "22222222-2222-4222-8222-222222222222",
    degreeId: options?.degreeId ?? "33333333-3333-4333-8333-333333333333",
    offerId: options?.offerId ?? "44444444-4444-4444-8444-444444444444",
    northSiteId: options?.northSiteId ?? "55555555-5555-4555-8555-5555555555ab",
    southSiteId: options?.southSiteId ?? "66666666-6666-4666-8666-666666666666",
  };
}

function buildSyntheticCapture(
  originInstitutionId: string,
  capturedAt: bigint,
  extractedAt: bigint,
  reviewDecidedAt: bigint,
) {
  const baseCapture = capture();
  const sourceRecord: PublicSourceCaptureRecord = {
    ...baseCapture,
    institutionId: originInstitutionId,
    extractedAt: floorMicrosToDate(extractedAt),
    reviewDecidedAt: floorMicrosToDate(reviewDecidedAt),
  };
  const reviewId = "review-synth-1";
  const exactCapture = {
    extractionId: sourceRecord.extractionId,
    captureId: sourceRecord.captureId,
    capturedAt,
    extractedAt,
    reviewDecidedAt,
    reviewId,
  } as const;
  const textFingerprint = sourceRecord.normalizedTextSha256 ?? "";
  const roles = ["scope", "agreement", "call"] as const;
  const reviewPins = roles.map((fragmentId) => ({
    role: fragmentId,
    extractionId: sourceRecord.extractionId,
    captureId: sourceRecord.captureId,
    fragmentId,
    textFingerprint,
    reviewId,
    reviewDecidedAt,
  }));
  const reviewPin = reviewPins[0] as SavedOfferCitationPin;
  const latestReview = {
    id: reviewId,
    captureId: sourceRecord.captureId,
    decision: "published" as const,
    decidedAt: reviewDecidedAt,
  };
  return { sourceRecord, exactCapture, reviewPin, reviewPins, latestReview };
}

function buildSyntheticSites(
  ids: ReturnType<typeof buildSyntheticIds>,
  observedAt: bigint,
  options?: ScenarioOptions,
) {
  const baseOffer: OfferDetail = {
    ...offer(),
    id: ids.offerId,
    originInstitutionId: ids.originInstitutionId,
    destinationInstitutionId: ids.destinationInstitutionId,
    degreeId: ids.degreeId,
    destinationCentreId: ids.northSiteId,
    applicationOpensAt: "2026-09-01",
    applicationClosesAt: "2026-12-15",
    callDeadlines: [],
  };
  const siteContext = {
    ...context,
    institutionId: ids.originInstitutionId,
    degreeId: ids.degreeId,
  };
  const northScope: OfferScope = {
    ...scope,
    offerId: ids.offerId,
    originInstitutionId: ids.originInstitutionId,
    destinationInstitutionId: ids.destinationInstitutionId,
    degreeId: ids.degreeId,
    siteType: "campus",
    siteId: ids.northSiteId,
  };
  const southScope: OfferScope = { ...northScope, siteId: ids.southSiteId };
  return {
    siteContext,
    north: {
      scope: northScope,
      offer: baseOffer,
      review: review({ scope: northScope, offer: baseOffer, deadlines: [] }),
      reference: computeSiteReference(northScope, baseOffer, siteContext),
      confirmedAt: options?.northConfirmedAt ?? observedAt,
    },
    south: {
      scope: southScope,
      offer: baseOffer,
      review: review({
        scope: southScope,
        offer: baseOffer,
        scopeCitation: { ...ref("scope") },
        deadlines: [],
      }),
      reference: computeSiteReference(southScope, baseOffer, siteContext),
      confirmedAt: options?.southConfirmedAt ?? observedAt,
    },
  };
}

export function buildSyntheticExactScenario(
  options?: ScenarioOptions,
): SyntheticExactSavedOfferScenario {
  const observedAt = options?.observedAt ?? SAVED_OFFER_EXACT_CUT_US;
  const capturedAt =
    options?.capturedAt ?? SAVED_OFFER_EXACT_ANCHOR_US - 86_400_000_000n + 101n;
  const extractedAt =
    options?.extractedAt ??
    SAVED_OFFER_EXACT_ANCHOR_US - 43_200_000_000n + 203n;
  const reviewDecidedAt =
    options?.reviewDecidedAt ??
    SAVED_OFFER_EXACT_ANCHOR_US - 3_600_000_000n + 307n;
  const ids = buildSyntheticIds(options);
  const { sourceRecord, exactCapture, reviewPin, reviewPins, latestReview } =
    buildSyntheticCapture(
      ids.originInstitutionId,
      capturedAt,
      extractedAt,
      reviewDecidedAt,
    );
  const { siteContext, north, south } = buildSyntheticSites(
    ids,
    observedAt,
    options,
  );
  return {
    originInstitutionId: ids.originInstitutionId,
    destinationInstitutionId: ids.destinationInstitutionId,
    degreeId: ids.degreeId,
    context: siteContext,
    north,
    south,
    capture: sourceRecord,
    exactCapture,
    reviewPin,
    reviewPins,
    latestReview,
    observedAt,
  };
}

// Legacy projection that drops exactInstants (for contrast tests only).
export function projectLegacySavedOfferConditions(
  scenario: SyntheticExactSavedOfferScenario,
  sites: readonly ("north" | "south")[] = ["north"],
): SavedOfferConditions {
  return {
    reviews: sites.map((site) => structuredClone(scenario[site].review)),
    captures: [structuredClone(scenario.capture)],
  };
}

type ShorthandConfirmation = Readonly<{
  scope: OfferScope;
  confirmedAt: bigint;
}>;

function toExactConfirmation(
  scenario: SyntheticExactSavedOfferScenario,
  entry: SavedOfferConfirmationInstant | ShorthandConfirmation,
): SavedOfferConfirmationInstant {
  if ("status" in entry) return structuredClone(entry);
  const key = offerScopeKey(entry.scope);
  const matched = [scenario.north, scenario.south].find(
    (site) => offerScopeKey(site.scope) === key,
  );
  const reference = matched
    ? structuredClone(matched.reference)
    : { scope: structuredClone(entry.scope), revision: "" };
  return {
    reference,
    head: reference.revision,
    status: "confirmed",
    revision: reference.revision,
    deadlineAssignments: null,
    confirmedAt: entry.confirmedAt,
    reviewPins: structuredClone(scenario.reviewPins),
  };
}

// Typed exact-instant adapter: preserves microsecond timestamps, revision
// bindings, review pins and history without fabricating missing coverage.
export function adaptExactSavedOfferConditions(
  scenario: SyntheticExactSavedOfferScenario,
  options?: {
    sites?: readonly ("north" | "south")[];
    confirmations?: readonly (
      | SavedOfferConfirmationInstant
      | ShorthandConfirmation
    )[];
    captures?: readonly SavedOfferExactCaptureInstants[] | undefined;
    includeExactCaptures?: boolean;
    observedAt?: bigint;
    extraCaptures?: readonly PublicSourceCaptureRecord[];
    latestReviews?: SavedOfferExactInstants["latestReviews"];
    reviewHistory?: SavedOfferExactInstants["reviewHistory"];
  },
): SavedOfferConditions {
  const sites = options?.sites ?? ["north"];
  const includeExactCaptures = options?.includeExactCaptures ?? true;
  const observedAt = options?.observedAt ?? scenario.observedAt;
  const confirmations = options?.confirmations
    ? options.confirmations.map((entry) => toExactConfirmation(scenario, entry))
    : sites.map((site) =>
        toExactConfirmation(scenario, {
          scope: scenario[site].scope,
          confirmedAt: scenario[site].confirmedAt,
        }),
      );
  const latestReviews =
    options && "latestReviews" in options
      ? options.latestReviews
      : [structuredClone(scenario.latestReview)];
  const reviewHistory =
    options && "reviewHistory" in options
      ? options.reviewHistory
      : {
          observedAt,
          completeCaptureIds: [scenario.capture.captureId],
          decisions: [structuredClone(scenario.latestReview)],
        };
  const exactInstants = {
    observedAt,
    confirmations,
    latestReviews,
    reviewHistory,
    ...(includeExactCaptures
      ? {
          captures: options?.captures ?? [
            structuredClone(scenario.exactCapture),
          ],
        }
      : {}),
  } as SavedOfferExactInstants;
  return {
    reviews: sites.map((site) => structuredClone(scenario[site].review)),
    captures: [
      structuredClone(scenario.capture),
      ...(options?.extraCaptures?.map((c) => structuredClone(c)) ?? []),
    ],
    exactInstants,
  };
}

// Minimal synthetic in-memory DB double for saved-offer unit tests (no SQL).
export type SavedOfferRow = typeof savedOffer.$inferSelect;

type SqlChunk = {
  name?: string;
  value?: unknown;
  queryChunks?: readonly SqlChunk[];
};

function stepEqFilter(
  chunk: SqlChunk,
  lastColumn: string | undefined,
  out: Record<string, unknown>,
): string | undefined {
  if (Array.isArray(chunk.queryChunks)) {
    extractEqFilters(chunk, out);
    return undefined;
  }
  if (typeof chunk.name === "string" && !("value" in chunk)) return chunk.name;
  if ("value" in chunk && lastColumn && !Array.isArray(chunk.value)) {
    out[lastColumn] = chunk.value;
    return undefined;
  }
  return lastColumn;
}

function extractEqFilters(
  node: unknown,
  out: Record<string, unknown> = {},
): Record<string, unknown> {
  if (!node || typeof node !== "object") return out;
  const chunks = (node as SqlChunk).queryChunks;
  if (!Array.isArray(chunks)) return out;
  let lastColumn: string | undefined;
  for (const chunk of chunks) {
    if (chunk && typeof chunk === "object")
      lastColumn = stepEqFilter(chunk, lastColumn, out);
  }
  return out;
}

const columnToProp: Record<string, keyof SavedOfferRow> = {
  id: "id",
  user_id: "userId",
  offer_id: "offerId",
  destination_institution_id: "destinationInstitutionId",
  origin_institution_id: "originInstitutionId",
  degree_id: "degreeId",
  site_type: "siteType",
  site_id: "siteId",
  academic_year: "academicYear",
  period: "period",
};

function matchesRow(
  row: SavedOfferRow,
  filters: Record<string, unknown>,
): boolean {
  for (const [col, expected] of Object.entries(filters)) {
    const prop = columnToProp[col];
    if (prop && row[prop] !== expected) return false;
  }
  return true;
}

function sameSavedKey(a: Omit<SavedOfferRow, "id">, b: SavedOfferRow): boolean {
  return (
    a.userId === b.userId &&
    a.offerId === b.offerId &&
    a.destinationInstitutionId === b.destinationInstitutionId &&
    a.originInstitutionId === b.originInstitutionId &&
    a.degreeId === b.degreeId &&
    a.siteType === b.siteType &&
    a.siteId === b.siteId &&
    a.academicYear === b.academicYear &&
    a.period === b.period
  );
}

type SyntheticContext = {
  institutionId: string;
  degreeId: string;
  academicYear: string;
  period: "S1" | "S2";
};

export type InMemorySavedOfferStore = {
  rows: SavedOfferRow[];
  contexts: Map<string, SyntheticContext>;
  accounts: Set<string>;
  db: { transaction: <T>(fn: (tx: unknown) => Promise<T>) => Promise<T> };
};

function compareSavedRows(a: SavedOfferRow, b: SavedOfferRow) {
  return (
    a.createdAt.getTime() - b.createdAt.getTime() ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

function queryTable(
  table: unknown,
  filters: Record<string, unknown>,
  rows: SavedOfferRow[],
  contexts: Map<string, SyntheticContext>,
  accounts: Set<string>,
) {
  if (table === studentContext) {
    const ctx = contexts.get(String(filters.user_id ?? ""));
    const result = ctx ? [ctx] : [];
    return Object.assign(result, { for: () => result });
  }
  if (table === savedOffer) {
    const matched = rows
      .filter((r) => matchesRow(r, filters))
      .sort(compareSavedRows);
    return Object.assign(matched, { orderBy: () => matched });
  }
  // Account lock query (`lockAccountForWrite` on identity.user).
  const id = String(filters.id ?? "");
  const account = accounts.has(id) ? [{ id }] : [];
  return Object.assign(account, { for: () => account });
}

export function createInMemorySavedOfferStore(
  initialContexts: Record<string, SyntheticContext> = {},
): InMemorySavedOfferStore {
  const rows: SavedOfferRow[] = [];
  const contexts = new Map(Object.entries(initialContexts));
  const accounts = new Set(Object.keys(initialContexts));
  let nextId = 0;

  const tx = {
    select: () => ({
      from: (table: unknown) => ({
        where: (condition: unknown) =>
          queryTable(
            table,
            extractEqFilters(condition),
            rows,
            contexts,
            accounts,
          ),
      }),
    }),
    insert: () => ({
      values: (values: Omit<SavedOfferRow, "id">) => ({
        onConflictDoNothing: () => ({
          returning: () => {
            if (rows.some((r) => sameSavedKey(values, r))) return [];
            nextId += 1;
            const id = `d0000000-0000-4000-8000-${String(nextId).padStart(12, "0")}`;
            const created: SavedOfferRow = { ...values, id };
            rows.push(created);
            return [created];
          },
        }),
      }),
    }),
    delete: () => ({
      where: (condition: unknown) => ({
        returning: () => {
          const filters = extractEqFilters(condition);
          const idx = rows.findIndex((r) => matchesRow(r, filters));
          if (idx === -1) return [];
          const [removed] = rows.splice(idx, 1);
          return removed ? [{ id: removed.id }] : [];
        },
      }),
    }),
  };

  return {
    rows,
    contexts,
    accounts,
    db: {
      transaction: <T>(fn: (t: unknown) => Promise<T>) => fn(tx),
    },
  };
}
