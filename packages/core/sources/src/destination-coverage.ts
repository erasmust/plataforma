import { getDb } from "@ea/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  AGH_CONNECTOR_ID,
  BERGEN_CONNECTOR_ID,
  BRNO_FIT_CONNECTOR_ID,
  JONKOPING_CONNECTOR_ID,
  LODZ_CONNECTOR_ID,
  PAZMANY_CONNECTOR_ID,
  POLIMI_CONNECTOR_ID,
  TU_DRESDEN_CONNECTOR_ID,
} from "./connectors/destinations/index.ts";
import { requireSourceConnector } from "./connectors/registry.ts";
import { latestCaptureReviewQuery } from "./repository.ts";
import { capture, extraction, source } from "./schema.ts";

const destinationConnectorId = z.enum([
  AGH_CONNECTOR_ID,
  BERGEN_CONNECTOR_ID,
  BRNO_FIT_CONNECTOR_ID,
  JONKOPING_CONNECTOR_ID,
  LODZ_CONNECTOR_ID,
  PAZMANY_CONNECTOR_ID,
  POLIMI_CONNECTOR_ID,
  TU_DRESDEN_CONNECTOR_ID,
]);

const manifest = z.object({
  version: z.literal(1),
  institutionId: z.uuid(),
  connectorId: destinationConnectorId,
  guides: z
    .array(z.object({ url: z.url(), code: z.string().trim().min(1).nullish() }))
    .min(1)
    .max(5000),
});

function destinationConnectorScope(connectorId: string) {
  const connector = requireSourceConnector(
    destinationConnectorId.parse(connectorId),
  );
  const kind = connector.format;
  if (kind === "xlsx") throw new Error("destination_format_invalid");
  return { origin: new URL(connector.defaultBaseUrl).origin, kind };
}

function validateCanonicalGuideUrls(origin: string, urls: readonly string[]) {
  for (const url of urls) {
    const parsed = URL.parse(url);
    if (
      !parsed ||
      parsed.origin !== origin ||
      parsed.protocol !== "https:" ||
      url.includes("#") ||
      parsed.username ||
      parsed.password ||
      parsed.href !== url
    )
      throw new Error("destination_url_invalid");
  }
  if (new Set(urls).size !== urls.length)
    throw new Error("destination_duplicate_url");
}

/** Validates the allowed connector and its exact canonical guide URLs. */
export function validateDestinationGuideUrls(
  connectorId: string,
  urls: readonly string[],
): void {
  validateCanonicalGuideUrls(
    destinationConnectorScope(connectorId).origin,
    urls,
  );
}

/** Operator-only reconciliation. Return ordinals, never raw URLs, codes or guide text.
 * One snapshot per batch. A newer unavailable capture supersedes an older download here. */
export async function reportDestinationCoverage(input: unknown) {
  const { institutionId, connectorId, guides } = manifest.parse(input);
  const { origin, kind } = destinationConnectorScope(connectorId);
  const urls = guides.map(({ url }) => url);
  validateCanonicalGuideUrls(origin, urls);
  const db = getDb();
  const recent = db
    .select({ id: capture.id })
    .from(capture)
    .where(
      and(eq(capture.sourceId, source.id), eq(capture.sourceUrl, source.url)),
    )
    .orderBy(
      desc(capture.capturedAt),
      desc(capture.createdAt),
      desc(capture.id),
    )
    .limit(1)
    .as("recent");
  const review = latestCaptureReviewQuery(db);
  const latest = db
    .select({
      id: extraction.id,
      code: sql<string | null>`${extraction.extractedFields}->>'code'`.as(
        "course_code",
      ),
      flagged:
        sql<boolean>`(${extraction.qualityReport}->>'needsReview')::boolean`.as(
          "flagged",
        ),
      catalogue:
        sql<boolean>`coalesce((${extraction.qualityReport}->>'privateCourseCatalogue')::boolean, false)`.as(
          "catalogue",
        ),
    })
    .from(extraction)
    .where(eq(extraction.captureId, capture.id))
    .orderBy(desc(extraction.extractedAt), desc(extraction.id))
    .limit(1)
    .as("latest");
  const records = await db
    .select({
      url: source.url,
      status: capture.status,
      decision: review.decision,
      extractionId: latest.id,
      code: latest.code,
      flagged: latest.flagged,
      catalogue: latest.catalogue,
    })
    .from(source)
    .leftJoinLateral(recent, sql`true`)
    .leftJoin(capture, eq(capture.id, recent.id))
    .leftJoinLateral(latest, sql`true`)
    .leftJoinLateral(review, sql`true`)
    .where(
      and(
        inArray(source.url, urls),
        eq(source.connector, connectorId),
        eq(source.institutionId, institutionId),
        eq(source.kind, kind),
      ),
    );
  const byUrl = new Map(records.map((row) => [row.url, row]));
  const rows = guides.map(({ url, code }, i) => {
    const row = byUrl.get(url);
    const downloaded = row?.status === "downloaded";
    const extracted = downloaded && !!row?.extractionId;
    const queued =
      downloaded && (row.decision === null || row.decision === "in_review");
    const identity =
      !extracted || row.catalogue
        ? null
        : !row.code
          ? "missing"
          : !code
            ? "unverified"
            : row.code === code
              ? "match"
              : "mismatch";
    return {
      position: i + 1,
      status: row ? (row.status ?? "no_capture") : "not_in_scope",
      extracted,
      queued,
      flagged: extracted ? row.flagged : null,
      privateCatalogue: extracted && row.catalogue,
      identity,
    };
  });
  return {
    version: 1,
    connectorId,
    expected: rows.length,
    downloaded: rows.filter((r) => r.status === "downloaded").length,
    extracted: rows.filter((r) => r.extracted).length,
    queued: rows.filter((r) => r.queued).length,
    extractedInQueue: rows.filter((r) => r.queued && r.extracted).length,
    rows,
  };
}
