import {
  AGH_CONNECTOR_ID,
  AGH_DEFAULT_BASE_URL,
  AGH_LEGAL_NOTICE_URL,
  AGH_MIN_INTERVAL_SECONDS,
  AGH_NORMALIZER_VERSION,
  aghExtractionProfile,
  BERGEN_CONNECTOR_ID,
  BERGEN_DEFAULT_BASE_URL,
  BERGEN_LEGAL_NOTICE_URL,
  BERGEN_MIN_INTERVAL_SECONDS,
  BERGEN_NORMALIZER_VERSION,
  bergenExtractionProfile,
  buildBergenCourseUrl,
  EXTRACTOR_ENGINE_VERSION,
  parseBergenSemesterCode,
} from "@ea/sources";
import {
  COMMON_PII_LEAK_CHECKS,
  failPilotBatch,
  findDuplicates,
  type ManifestGuideRef,
  type PilotBatchConnectorSpec,
} from "./pilot-batch-core.ts";

type DestinationConnector = {
  spec: PilotBatchConnectorSpec;
  baseUrl: string;
  /** Its domain identifies the registered university that owns the guides. */
  website: string;
  /** Default and highest number of guides that its server gets per run. */
  maxFetchesPerRun: number;
  /** Address of one edition, or null if it is not from that academic year. */
  guideUrl(input: {
    baseUrl: string;
    code: string;
    edition: string;
    academicYear: string;
  }): string | null;
};

const CODE_PATTERN = /^[A-Z0-9][A-Z0-9._-]{2,39}$/i;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Both readers drop these fields. A label with its value would be a leak. */
const STAFF_LABEL_LEAK = {
  name: "destination_staff_label",
  pattern:
    /(?:^|\n)\s*(?:(?:course\s+)?(?:coordinator|administrator|instructor|lecturer|teacher)(?:s|\(s\))?|contact\s+information)\s*(?:[:：]|$|\n)/i,
};

const cadenceAuditNote =
  "The host rate limiter spaces HTTP request starts; fetch_attempt.attemptedAt records PostgreSQL insertion after response completion.";

/**
 * Destination guides wait behind the rest of the queue, also behind the origin
 * batches (-10), so a slow server abroad never holds back the others.
 */
export const DESTINATION_JOB_PRIORITY = -20;

/**
 * What each approved reader needs. The academic year and its courses come with
 * the target.
 */
export const DESTINATION_CONNECTORS = {
  [BERGEN_CONNECTOR_ID]: {
    spec: {
      policyId: "FU-05",
      connectorId: BERGEN_CONNECTOR_ID,
      sourceKind: "html",
      extractorVersion: `${EXTRACTOR_ENGINE_VERSION}+${bergenExtractionProfile.profileId}@${bergenExtractionProfile.version}`,
      normalizerVersion: BERGEN_NORMALIZER_VERSION,
      minIntervalSeconds: BERGEN_MIN_INTERVAL_SECONDS,
      legalNoticeUrl: BERGEN_LEGAL_NOTICE_URL,
      criticalFields: bergenExtractionProfile.criticalFields ?? [],
      piiLeakChecks: [
        ...COMMON_PII_LEAK_CHECKS,
        STAFF_LABEL_LEAK,
        {
          name: "bergen_person_page",
          pattern:
            /uib\.no\/(?:(?:en|nb|nn)\/)?(?:persons|personer|personar)\//i,
        },
      ],
      cadenceAuditNote,
    },
    baseUrl: BERGEN_DEFAULT_BASE_URL,
    website: "https://www.uib.no",
    maxFetchesPerRun: 10,
    // The edition is the semester, such as 2026H or 2027V.
    guideUrl: ({ baseUrl, code, edition, academicYear }) =>
      parseBergenSemesterCode(edition)?.academicYear === academicYear
        ? buildBergenCourseUrl({
            baseUrl,
            courseCode: code,
            startSemester: edition,
          })
        : null,
  },
  [AGH_CONNECTOR_ID]: {
    spec: {
      policyId: "FU-07",
      connectorId: AGH_CONNECTOR_ID,
      sourceKind: "html",
      extractorVersion: `${EXTRACTOR_ENGINE_VERSION}+${aghExtractionProfile.profileId}@${aghExtractionProfile.version}`,
      normalizerVersion: AGH_NORMALIZER_VERSION,
      // The reader marks a capture whose text it had to cut for privacy.
      retainedCaptureNormalizerVersions: [`${AGH_NORMALIZER_VERSION}+partial`],
      minIntervalSeconds: AGH_MIN_INTERVAL_SECONDS,
      legalNoticeUrl: AGH_LEGAL_NOTICE_URL,
      criticalFields: aghExtractionProfile.criticalFields ?? [],
      piiLeakChecks: [...COMMON_PII_LEAK_CHECKS, STAFF_LABEL_LEAK],
      cadenceAuditNote,
    },
    baseUrl: AGH_DEFAULT_BASE_URL,
    website: "https://www.agh.edu.pl",
    maxFetchesPerRun: 15,
    // The edition is the document identifier. The code ends in the first year
    // of its cycle: `.26` is 2026/27.
    guideUrl: ({ baseUrl, code, edition, academicYear }) =>
      UUID_PATTERN.test(edition) &&
      code.endsWith(`.${academicYear.slice(2, 4)}`)
        ? `${baseUrl}/en/document/${edition}.html`
        : null,
  },
} satisfies Record<string, DestinationConnector>;

export type DestinationSyncConnectorId = keyof typeof DESTINATION_CONNECTORS;

export type DestinationSourceSyncTarget = {
  connector: DestinationSyncConnectorId;
  academicYear: string;
  institutionId?: string;
  /** Edition that the portal publishes for each course code. */
  courses: Record<string, string>;
  maxNewFetchesPerRun: number;
  recheckAfterDays?: number;
  retryFailed: boolean;
  retryUnavailable: boolean;
};

export function isDestinationConnector(
  value: unknown,
): value is DestinationSyncConnectorId {
  return (
    typeof value === "string" && Object.hasOwn(DESTINATION_CONNECTORS, value)
  );
}

export function isDestinationTarget(target: {
  connector: string;
}): target is DestinationSourceSyncTarget {
  return isDestinationConnector(target.connector);
}

/** Checks the closed list of courses and builds their official addresses. */
export function destinationGuides(
  target: Pick<
    DestinationSourceSyncTarget,
    "connector" | "academicYear" | "courses"
  >,
  baseUrl: string = DESTINATION_CONNECTORS[target.connector].baseUrl,
): ManifestGuideRef[] {
  const connector: DestinationConnector =
    DESTINATION_CONNECTORS[target.connector];
  const guides = Object.entries(target.courses).map(([code, edition]) => {
    const guideUrl =
      CODE_PATTERN.test(code) && typeof edition === "string"
        ? connector.guideUrl({
            baseUrl,
            code,
            edition,
            academicYear: target.academicYear,
          })
        : null;
    if (!guideUrl) {
      failPilotBatch(
        `Invalid course or edition for ${target.connector} in SOURCE_SYNC_TARGETS`,
      );
    }
    return {
      code,
      title: code,
      courseYear: null,
      credits: null,
      period: null,
      language: null,
      guideUrl,
    };
  });
  if (guides.length < 1 || guides.length > 200) {
    failPilotBatch("courses in SOURCE_SYNC_TARGETS must list 1..200 courses");
  }
  if (
    findDuplicates(guides.map(({ guideUrl }) => guideUrl)).length > 0 ||
    findDuplicates(guides.map(({ code }) => code.toUpperCase())).length > 0
  ) {
    failPilotBatch("Two courses in SOURCE_SYNC_TARGETS are the same");
  }
  return guides;
}
