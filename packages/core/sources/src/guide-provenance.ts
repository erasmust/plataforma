import { eq, inArray, notInArray, type SQLWrapper, sql } from "drizzle-orm";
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
import { UAM_EPS_OFFER_CONNECTOR_ID } from "./connectors/offers/uam-eps-parser.ts";
import {
  buildUamGuideUrl,
  parseUamGuideUrl,
  UAM_CONNECTOR_ID,
} from "./connectors/uam.ts";
import {
  buildUrjcGuideUrl,
  parseUrjcGuideUrl,
  URJC_CONNECTOR_ID,
} from "./connectors/urjc.ts";
import { capture, extraction, source } from "./schema.ts";

export const destinationConnectorId = z.enum([
  AGH_CONNECTOR_ID,
  BERGEN_CONNECTOR_ID,
  BRNO_FIT_CONNECTOR_ID,
  JONKOPING_CONNECTOR_ID,
  LODZ_CONNECTOR_ID,
  PAZMANY_CONNECTOR_ID,
  POLIMI_CONNECTOR_ID,
  TU_DRESDEN_CONNECTOR_ID,
]);

const originConnectors = [URJC_CONNECTOR_ID, UAM_CONNECTOR_ID];
const guideConnectors = [
  ...originConnectors,
  ...destinationConnectorId.options,
];

export function requiresOriginPlan(connector: string): boolean {
  return originConnectors.some((id) => id === connector);
}

// A custom guide may use its own profile. A registered guide may also use a
// custom extractor, but never another registered connector's profile.
export function guideExtraction() {
  return sql`${source.kind} in ('html', 'pdf')
    and ${source.connector} ~ '^[^[:space:]]+$'
    and ${source.connector} <> ${UAM_EPS_OFFER_CONNECTOR_ID}
    and ${extraction.profileId} <> ${UAM_EPS_OFFER_CONNECTOR_ID}
    and (${eq(source.connector, extraction.profileId)}
      or (${inArray(source.connector, guideConnectors)}
        and ${notInArray(extraction.profileId, guideConnectors)}))`;
}

/** Require positive provenance for the exact extraction, including legacy editions. */
export function allowsUnlinkedEdition(extractionId: SQLWrapper) {
  return sql<boolean>`exists (
    select 1 from ${extraction}
    join ${capture} on ${capture.id} = ${extraction.captureId}
    join ${source} on ${source.id} = ${capture.sourceId}
    where ${extraction.id} = ${extractionId}
      and ${capture.status} = 'downloaded' and ${capture.fileKey} is not null
      and coalesce(${extraction.qualityReport}->>'privateCourseCatalogue', 'false') = 'false'
      and ${guideExtraction()}
      and ${notInArray(source.connector, originConnectors)}
  )`;
}

export type OriginGuideVerifiableFacts = {
  academicYear: string;
  subjectCode: string;
  portalPlanCode: string;
  portalCentreCode: string | null;
};

function academicYearFromStart(start: string): string | null {
  if (!/^[1-9]\d{3}$/.test(start)) return null;
  return `${start}-${String(Number(start) + 1).slice(-2)}`;
}

// Same identifiers as the origin guide manifest. Preserve leading zeroes.
function isCode(value: string | undefined): value is string {
  return !!value && /^[A-Za-z0-9._-]{1,48}$/.test(value);
}

/**
 * Round-trip through the connector to reject foreign endpoints, duplicate
 * keys and discarded parameters. The reviewer must still confirm the link
 * between this subject, edition and each selected plan version for this year.
 */
export function readOriginGuideVerifiableFacts({
  connector,
  sourceUrl,
  extractedCode,
}: {
  connector: string;
  sourceUrl: string;
  extractedCode: string | null;
}): OriginGuideVerifiableFacts | null {
  if (!extractedCode || !isCode(extractedCode)) return null;
  if (connector === URJC_CONNECTOR_ID) {
    const guide = parseUrjcGuideUrl(sourceUrl);
    if (
      !guide ||
      buildUrjcGuideUrl(guide) !== sourceUrl ||
      guide.subjectCode !== extractedCode ||
      !isCode(guide.planCode) ||
      guide.academicYear !==
        academicYearFromStart(guide.academicYear.slice(0, 4))
    )
      return null;
    return {
      academicYear: guide.academicYear,
      subjectCode: guide.subjectCode,
      portalPlanCode: guide.planCode,
      portalCentreCode: null,
    };
  }
  if (connector !== UAM_CONNECTOR_ID) return null;
  const guide = parseUamGuideUrl(sourceUrl);
  if (!guide || buildUamGuideUrl(guide) !== sourceUrl) return null;
  const fields = guide.formFields;
  const academicYear = academicYearFromStart(fields._anoAcademico ?? "");
  if (
    !academicYear ||
    fields._codAsignatura !== extractedCode ||
    !isCode(fields._codigoPlan) ||
    !isCode(fields._centroDesc)
  )
    return null;
  return {
    academicYear,
    subjectCode: fields._codAsignatura,
    portalPlanCode: fields._codigoPlan,
    portalCentreCode: fields._centroDesc,
  };
}
