import type { CaptureRecord, CaptureReviewRecord } from "@ea/sources";
import { z } from "zod";
import {
  type OfferEvidenceData,
  provideOfferEvidence,
} from "./offer-evidence-provider.ts";

type Provider = Parameters<typeof provideOfferEvidence>;
type Capture = OfferEvidenceData["captures"][number] & {
  capturedAt: CaptureRecord["capturedAt"] | null;
};
type LatestReview = Pick<
  CaptureReviewRecord,
  "captureId" | "decision" | "decidedAt"
>;

// A server read, not a reconstruction. The reader supplies the latest decisions,
// publication owners and effective replacements together at database precision.
export type OfferEvidenceSnapshot = Omit<Provider[2], "asOf"> & {
  observedAt: Date | null;
  // One latest decision per capture, read independently of cached extractions.
  latestReviews: readonly LatestReview[] | null;
  data: Omit<OfferEvidenceData, "captures"> & { captures: readonly Capture[] };
};

const madrid = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function time(value: Date | null) {
  return value instanceof Date ? value.getTime() : Number.NaN;
}

// Even a second extraction outside the selection can contradict a decision
// about the same capture. Never pick an earlier affirmative row.
function disputed<T>(
  rows: readonly T[],
  key: (row: T) => string,
  state: (row: T) => readonly unknown[],
) {
  const seen = new Map<string, string>();
  const conflicts = new Set<string>();
  for (const row of rows) {
    const id = key(row).toLowerCase();
    const value = JSON.stringify(state(row));
    if (seen.has(id) && seen.get(id) !== value) conflicts.add(id);
    seen.set(id, value);
  }
  return conflicts;
}

function latestPublished<T extends LatestReview | ExactHead>(
  reviews: readonly T[] | null,
) {
  const index = new Map<string, T | undefined>();
  for (const review of reviews ?? []) {
    const key = review.captureId.toLowerCase();
    // Missing or multiple heads never authorize a choice, even on a timestamp tie.
    const unique = !index.has(key) && review.decision === "published";
    index.set(key, unique ? review : undefined);
  }
  return index;
}

// Check original capture facts before withholding any individual extraction.
function consistentCaptures<T extends Capture | ExactCapture>(
  rows: readonly T[],
  stamps: (row: T) => readonly unknown[],
) {
  const sources = disputed(
    rows,
    (r) => r.sourceId,
    (r) => [r.institutionId, r.sourceStatus, r.robotsStatus, r.tdmReservation],
  );
  const captures = disputed(
    rows,
    (r) => r.captureId,
    (r) => [
      r.sourceId,
      r.sourceUrl,
      r.captureStatus,
      r.fileKey,
      r.normalizedTextSha256,
      r.reviewDecision,
      ...stamps(r),
    ],
  );
  return (row: T) =>
    !sources.has(row.sourceId.toLowerCase()) &&
    !captures.has(row.captureId.toLowerCase());
}

function capturesAt(
  { data, latestReviews }: OfferEvidenceSnapshot,
  instant: number,
) {
  const rows = data.captures;
  const published = latestPublished(latestReviews);
  const consistent = consistentCaptures(rows, (r) => [
    time(r.capturedAt),
    time(r.reviewDecidedAt),
  ]);
  return rows.map((row) => {
    const extracted = time(row.extractedAt);
    const reviewed = time(row.reviewDecidedAt);
    if (
      consistent(row) &&
      time(published.get(row.captureId.toLowerCase())?.decidedAt ?? null) ===
        reviewed &&
      row.reviewDecision === "published" &&
      time(row.capturedAt) <= extracted &&
      extracted <= reviewed &&
      reviewed <= instant
    )
      return row;
    return { ...row, reviewDecidedAt: null };
  });
}

type Publication = OfferEvidenceData["publications"][number];
type Rule = OfferEvidenceData["rules"][number];
type History = NonNullable<OfferEvidenceData["history"]>;

// indexGuideOwners uses the union of code IDs, title IDs and the citation ID.
// Preserve that exact set even for a malformed owner outside the selection.
// Only a redundant citation can be removed without erasing a claim.
function withholdPublication(publication: Publication): Publication {
  const { citation, version } = publication;
  const { code, title } = version.fieldFragmentRefs;
  const redundant =
    citation &&
    (code?.includes(citation.fragmentId) ||
      title?.includes(citation.fragmentId));
  return {
    ...publication,
    citation: citation && !redundant ? { ...citation, reviewed: false } : null,
  };
}

function guideClaims({ version, citation }: Publication) {
  const { code, title } = version.fieldFragmentRefs;
  const ids = [...(code ?? []), ...(title ?? [])];
  if (citation) ids.push(citation.fragmentId);
  return ids;
}

function publicationsAt(publications: readonly Publication[], instant: number) {
  // Fragment lookup folds case but guide ownership uses literal IDs.
  // Withhold conflicting spellings without rewriting any claim.
  const aliases = disputed(
    publications.flatMap(guideClaims),
    (id) => id,
    (id) => [id],
  );
  return publications.map((p) =>
    time(p.version.publishedAt) <= instant &&
    !guideClaims(p).some((id) => aliases.has(id.toLowerCase()))
      ? p
      : withholdPublication(p),
  );
}

const day = z.iso.date();
function inconsistentVersions(before: Rule, after: Rule) {
  return (
    before.type !== after.type ||
    before.institutionId !== after.institutionId ||
    before.centreId !== after.centreId ||
    before.degreeId !== after.degreeId ||
    before.studyPlanId !== after.studyPlanId ||
    !day.safeParse(before.validFrom).success ||
    !day.safeParse(after.validFrom).success ||
    before.validFrom > after.validFrom
  );
}

// A coherent component is a path. Walk it from its unique root. Any unreached
// vertex belongs to a cycle or a conflicting branch and cannot authorize a fact.
function checkedChains(
  nodes: Set<string>,
  previous: Map<string, string>,
  next: Map<string, string>,
  bad: Set<string>,
) {
  const checked = new Set<string>();
  const visited = new Set<string>();
  for (const root of nodes) {
    if (previous.has(root)) continue;
    const path: string[] = [];
    let current: string | undefined = root;
    while (current !== undefined && !visited.has(current)) {
      visited.add(current);
      path.push(current);
      current = next.get(current);
    }
    if (current === undefined && !path.some((id) => bad.has(id))) {
      for (const id of path) checked.add(id);
    }
  }
  return checked;
}

function ruleLinks() {
  const nodes = new Set<string>(),
    previous = new Map<string, string>(),
    next = new Map<string, string>();
  const bad = new Set<string>();
  function link(parent: string, child: string) {
    nodes.add(parent);
    nodes.add(child);
    if (next.has(parent) && next.get(parent) !== child) bad.add(parent);
    if (previous.has(child) && previous.get(child) !== parent) bad.add(child);
    previous.set(child, parent);
    next.set(parent, child);
  }
  return {
    nodes,
    bad,
    link,
    check: () => checkedChains(nodes, previous, next, bad),
  };
}

function readReplacements(
  history: History,
  links: ReturnType<typeof ruleLinks>,
) {
  const effective = new Map<string, string>();
  for (const { previousRuleId, newRuleId } of history.replacements) {
    const parent = previousRuleId.toLowerCase(),
      child = newRuleId.toLowerCase();
    if (effective.has(parent)) links.bad.add(parent);
    effective.set(parent, child);
    links.link(parent, child);
  }
  return effective;
}

function checkRegisteredVersions(
  rules: readonly Rule[],
  links: ReturnType<typeof ruleLinks>,
  effective: Map<string, string>,
  asOf: string,
) {
  const known = new Map<string, Rule>();
  for (const rule of rules) {
    const id = rule.id.toLowerCase();
    if (known.has(id)) links.bad.add(id);
    known.set(id, rule);
    links.nodes.add(id);
  }
  for (const [parent, child] of effective) {
    const successor = known.get(child);
    if (
      successor &&
      (successor.previousId?.toLowerCase() !== parent ||
        successor.status !== "published" ||
        successor.validFrom > asOf)
    )
      links.bad.add(child);
  }
  return known;
}

// Missing rows never prove absence. Only check negative reads for IDs actually
// covered by the register. A successor remains effective after its own expiry.
function historyAt({ rules, history }: OfferEvidenceData, asOf: string) {
  if (!history || history.asOf !== asOf) return null;
  const links = ruleLinks();
  const effective = readReplacements(history, links);
  const known = checkRegisteredVersions(rules, links, effective, asOf);
  const covered = new Set(history.ruleIds.map((id) => id.toLowerCase()));
  for (const rule of rules) {
    const id = rule.id.toLowerCase();
    if (rule.status !== "published" || rule.previousId === null) continue;
    const parent = rule.previousId.toLowerCase();
    links.link(parent, id);
    const before = known.get(parent);
    if (before && inconsistentVersions(before, rule)) links.bad.add(id);
    if (
      covered.has(parent) &&
      (!day.safeParse(rule.validFrom).success || rule.validFrom <= asOf) &&
      effective.get(parent) !== id
    )
      links.bad.add(parent);
  }
  const verified = links.check();
  return {
    ...history,
    ruleIds: history.ruleIds.filter((id) => verified.has(id.toLowerCase())),
  };
}

/** Millisecond fixtures only. A Date cannot recover a rounded database instant.
 * The server instant belongs to this read. Only scope and selection are selectors.
 * This internal projection has no evidence of completeness, even if all rows pass. */
export function inspectOfferEvidenceAt(
  serverInstant: Date,
  snapshot: OfferEvidenceSnapshot,
  requests: Provider[1],
) {
  const instant = time(serverInstant);
  if (!Number.isFinite(instant) || instant !== time(snapshot.observedAt))
    return { status: "unverified_instant", coverage: null } as const;
  return inspectProjected(instant, snapshot, requests, {
    ...snapshot.data,
    captures: capturesAt(snapshot, instant),
  });
}

function inspectProjected(
  instant: number,
  { context, offers }: Pick<OfferEvidenceSnapshot, "context" | "offers">,
  requests: Provider[1],
  data: OfferEvidenceData,
) {
  const asOf = madrid.format(instant);
  // Keep supersession markers, collisions and ownership outside the selection.
  const projected: OfferEvidenceData = {
    ...data,
    publications: publicationsAt(data.publications, instant),
    history: historyAt(data, asOf),
  };
  const rows = provideOfferEvidence(projected, requests, {
    asOf,
    context,
    offers,
  }).map((row) => {
    if (row.status !== "ready") return row;
    const { basis, ...evidence } = row;
    // Do not supply the batch basis required by the counting contract.
    return { ...evidence, selectionOnly: basis === "selection" };
  });
  return {
    status: "inspected",
    observedAt: new Date(instant).toISOString(),
    asOf,
    coverage: null,
    rows,
  } as const;
}

// Separate server contract for raw epoch microseconds. The reader still
// selects the head per capture, including the ID tie-break, in the same read.
type ExactCapture = Omit<
  Capture,
  "capturedAt" | "extractedAt" | "reviewDecidedAt"
> & {
  capturedAt: bigint | null;
  extractedAt: bigint;
  reviewDecidedAt: bigint | null;
  reviewId: string | null;
};
type ExactHead = Omit<LatestReview, "decidedAt"> & {
  id: string;
  decidedAt: bigint;
};
type ExactVersion<T> = Omit<T, "publishedAt"> & { publishedAt: bigint | null };
type ExactData = Omit<
  OfferEvidenceData,
  "captures" | "editions" | "publications"
> & {
  captures: readonly ExactCapture[];
  editions: readonly ExactVersion<OfferEvidenceData["editions"][number]>[];
  publications: readonly (Omit<Publication, "version"> & {
    version: ExactVersion<Publication["version"]>;
  })[];
};
export type ExactOfferEvidenceSnapshot = Omit<Provider[2], "asOf"> & {
  observedAt: bigint | null;
  data: ExactData;
  latestReviews: readonly ExactHead[] | null;
};

function dateOf(us: bigint | null) {
  if (typeof us !== "bigint") return new Date(Number.NaN);
  // Floor, including for instants before the Unix epoch.
  return new Date(Number((us < 0n ? us - 999n : us) / 1000n));
}

function coveredAt(
  row: ExactCapture,
  head: ExactHead | undefined,
  instant: bigint,
) {
  const { capturedAt, extractedAt, reviewDecidedAt, reviewId } = row;
  return (
    !!reviewId?.trim() &&
    head?.id === reviewId &&
    typeof capturedAt === "bigint" &&
    typeof extractedAt === "bigint" &&
    typeof reviewDecidedAt === "bigint" &&
    head.decidedAt === reviewDecidedAt &&
    capturedAt <= extractedAt &&
    extractedAt <= reviewDecidedAt &&
    reviewDecidedAt <= instant
  );
}

function exactCaptures(
  { data, latestReviews }: ExactOfferEvidenceSnapshot,
  instant: bigint,
) {
  const heads = latestPublished(latestReviews);
  // An extraction can claim another capture's decision even without a head.
  const claims = data.captures.flatMap(({ reviewId, captureId }) =>
    reviewId ? [{ id: reviewId, captureId }] : [],
  );
  const sharedIds = disputed(
    [...claims, ...(latestReviews ?? [])],
    (h) => h.id ?? "",
    (h) => [h.captureId.toLowerCase()],
  );
  const consistent = consistentCaptures(data.captures, (r) => [
    r.capturedAt?.toString(),
    r.reviewDecidedAt?.toString(),
    r.reviewId,
  ]);
  return data.captures.map((row) => {
    const head = heads.get(row.captureId.toLowerCase());
    const capturedAt = dateOf(row.capturedAt);
    const covered =
      consistent(row) &&
      Number.isFinite(time(capturedAt)) &&
      row.reviewDecision === "published" &&
      head &&
      coveredAt(row, head, instant) &&
      !sharedIds.has(head.id.toLowerCase());
    return {
      ...row,
      capturedAt,
      extractedAt: dateOf(row.extractedAt),
      reviewDecidedAt: covered ? dateOf(row.reviewDecidedAt) : null,
    };
  });
}

function exactPublications(data: ExactData, instant: bigint) {
  // Duplicates remain in the projected lists for the provider's ambiguity checks.
  const extracted = new Map(
    data.captures.map((r) => [r.extractionId, r.extractedAt]),
  );
  const candidates = new Map(
    data.editions.map((e) => [e.editionId.toLowerCase(), e.publishedAt]),
  );
  return data.publications.map((p) => {
    const { publishedAt, extractionId, editionId } = p.version;
    const projected = {
      ...p,
      version: { ...p.version, publishedAt: dateOf(publishedAt) },
    };
    const source = extracted.get(extractionId);
    const id = editionId.toLowerCase();
    const eligible =
      typeof publishedAt === "bigint" &&
      publishedAt <= instant &&
      typeof source === "bigint" &&
      source <= publishedAt &&
      (!candidates.has(id) || candidates.get(id) === publishedAt);
    return eligible ? projected : withholdPublication(projected);
  });
}

/** Compare before reducing precision. Never substitute a Date or a client value. */
export function inspectOfferEvidenceAtMicros(
  serverInstant: bigint,
  snapshot: ExactOfferEvidenceSnapshot,
  requests: Provider[1],
) {
  if (
    typeof serverInstant !== "bigint" ||
    serverInstant !== snapshot.observedAt
  )
    return { status: "unverified_instant", coverage: null } as const;
  const { data } = snapshot;
  const instant = time(dateOf(serverInstant));
  if (!Number.isFinite(instant))
    return { status: "unverified_instant", coverage: null } as const;
  const projected = inspectProjected(instant, snapshot, requests, {
    ...data,
    captures: exactCaptures(snapshot, serverInstant),
    publications: exactPublications(data, serverInstant),
    editions: data.editions.map((e) => ({
      ...e,
      publishedAt: dateOf(e.publishedAt),
    })),
  });
  return { ...projected, observedAtMicros: serverInstant.toString() };
}
