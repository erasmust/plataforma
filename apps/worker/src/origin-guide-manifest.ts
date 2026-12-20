import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import {
  normalizeUamListingTotal,
  normalizeUrjcIncidentCode,
  ORIGIN_PLAN_RELATIONS,
  requireSourceConnector,
  UAM_CONNECTOR_ID,
  UAM_DEFAULT_BASE_URL,
  URJC_CONNECTOR_ID,
  URJC_DEFAULT_BASE_URL,
} from "@ea/sources";
import { z } from "zod";
import { failPilotBatch, type ManifestGuideRef } from "./pilot-batch-core.ts";
import { validateDiscoveredUamGuides } from "./uam-pilot-batch.ts";
import { validateDiscoveredUrjcGuides } from "./urjc-pilot-batch.ts";

const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const code = z.string().regex(/^[A-Za-z0-9._-]{1,48}$/);
const academicText = z.string().trim().min(1).max(2048);
const publicUrl = z.url({ protocol: /^https$/ }).refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password && !url.hash;
});
const evidence = z.object({ url: publicUrl, quote: academicText });
const optionalText = academicText.nullish();
const guide = z.object({
  code,
  title: academicText,
  guideUrl: publicUrl,
  courseYear: optionalText,
  credits: optionalText,
  period: optionalText,
  language: optionalText,
  status: optionalText,
});
const manifestSchema = z.object({
  version: z.literal(1),
  plans: z
    .array(
      z.object({
        connectorId: z.enum([UAM_CONNECTOR_ID, URJC_CONNECTOR_ID]),
        academicYear: z.literal("2026-27"),
        centerCode: code.nullable(),
        planCode: code,
        listingUrl: publicUrl,
        expectedCount: z.number().int().nonnegative().nullable(),
        evidence,
        // Optional in v1: manifests written before #347 read as unknown.
        relation: z.enum(ORIGIN_PLAN_RELATIONS).default("unknown"),
        variantLabel: academicText.max(280).nullish(),
        guides: z.array(guide),
        incidents: z.array(
          z.object({
            code: code.nullable(),
            reason: academicText,
            evidence: evidence.nullable(),
          }),
        ),
      }),
    )
    .min(1),
});

export type OriginGuideManifest = z.infer<typeof manifestSchema>;
type OriginGuidePlan = OriginGuideManifest["plans"][number];
export type OriginConnector = OriginGuidePlan["connectorId"];

function belongsToPortalPlan(plan: OriginGuidePlan, guideUrl: string) {
  const params = new URL(guideUrl).searchParams;
  return plan.connectorId === UAM_CONNECTOR_ID
    ? params.get("_codigoPlan") === plan.planCode &&
        params.get("_centroDesc") === plan.centerCode
    : params.get("txtTitulacion") === plan.planCode;
}

export function parseOriginGuideManifest(value: unknown): OriginGuideManifest {
  const parsed = manifestSchema.safeParse(value);
  if (!parsed.success)
    failPilotBatch("Invalid private origin manifest (expected v1)");
  for (const plan of parsed.data.plans) {
    normalizeUamListingTotal(plan);
    for (const incident of plan.incidents) {
      incident.code = normalizeUrjcIncidentCode(
        plan.connectorId,
        incident.code,
      );
    }
  }
  return parsed.data;
}

export function validateOriginGuidePlans(manifest: OriginGuideManifest) {
  // Keep the plan associations in the input. Deduplicate only the execution by URL.
  const unique = new Map<
    string,
    { connectorId: OriginConnector; guide: ManifestGuideRef }
  >();
  const sourcePlansByUrl = new Map<
    string,
    { connectorId: OriginConnector; code: string }
  >();
  for (const plan of manifest.plans) {
    for (const guide of plan.guides) {
      if (belongsToPortalPlan(plan, guide.guideUrl)) {
        sourcePlansByUrl.set(guide.guideUrl, {
          connectorId: plan.connectorId,
          code: guide.code,
        });
      }
    }
  }
  for (const plan of manifest.plans) {
    const connector = requireSourceConnector(plan.connectorId);
    const listing = new URL(plan.listingUrl);
    const isUam = connector.id === UAM_CONNECTOR_ID;
    const base = new URL(isUam ? UAM_DEFAULT_BASE_URL : URJC_DEFAULT_BASE_URL);
    if (
      listing.origin !== base.origin ||
      !(
        listing.pathname === base.pathname ||
        listing.pathname.startsWith(`${base.pathname}/`)
      )
    ) {
      failPilotBatch("Listing URL is outside the approved origin guide portal");
    }
    const localGuides = plan.guides.filter((guide) => {
      if (belongsToPortalPlan(plan, guide.guideUrl)) return true;
      const owner = sourcePlansByUrl.get(guide.guideUrl);
      if (
        owner?.connectorId !== plan.connectorId ||
        owner.code !== guide.code ||
        (!isUam && guide.status?.toLowerCase() !== "finalizada")
      ) {
        failPilotBatch(
          "Shared guide must match an entry in its original portal plan",
        );
      }
      return false;
    });
    let guides: ManifestGuideRef[];
    if (isUam) {
      if (!plan.centerCode)
        failPilotBatch("A SIGMA plan requires a center code");
      guides = validateDiscoveredUamGuides(
        localGuides.map((item) => ({
          ...item,
          courseYear: item.courseYear ?? null,
          credits: item.credits ?? null,
          period: item.period ?? null,
          language: item.language ?? null,
        })),
        { ...plan, centreCode: plan.centerCode },
      );
    } else {
      if (plan.centerCode !== null)
        failPilotBatch("A URJC portal plan has no center code");
      guides = validateDiscoveredUrjcGuides(
        localGuides.map((item) => ({
          ...item,
          academicYear: plan.academicYear,
          planCode: plan.planCode,
          status: item.status ?? "",
          finalized: item.status?.toLowerCase() === "finalizada",
        })),
        plan,
      ).guides;
    }
    for (const guide of guides)
      unique.set(guide.guideUrl, { connectorId: plan.connectorId, guide });
  }
  return [...unique.values()].sort((a, b) =>
    a.connectorId.localeCompare(b.connectorId, "en"),
  );
}

export async function readOriginGuideManifest(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  let bytes: Buffer;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) {
      failPilotBatch(
        "Origin manifest must be a regular file of at most 16 MiB",
      );
    }
    const buffer = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== stat.size)
      failPilotBatch("Origin manifest changed while it was read");
    bytes = buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }

  let data: unknown;
  try {
    data = JSON.parse(bytes.toString("utf8"));
  } catch {
    failPilotBatch("Origin manifest is not valid JSON");
  }
  return {
    manifest: parseOriginGuideManifest(data),
    digest: createHash("sha256").update(bytes).digest("hex"),
  };
}
