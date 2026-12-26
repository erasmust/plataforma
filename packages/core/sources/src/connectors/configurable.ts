import { createExtractionNormalizer } from "../extraction/extractor.ts";
import { normalizeLine } from "../extraction/text.ts";
import type {
  ConnectorExtractionProfile,
  DocumentFormat,
} from "../extraction/types.ts";
import { type FetchSourceResult, fetchSource } from "../fetcher.ts";
import type { ContentNormalizer, NormalizeInput } from "../normalizer.ts";
import type { SourceRecord } from "../repository.ts";
import { normalizeHostname } from "../url-safety.ts";
import type {
  ConnectorFetchOptions,
  ConnectorId,
  SourceConnector,
} from "./types.ts";

export type ConfigurableConnectorFetchContext = {
  source: SourceRecord;
  options: ConnectorFetchOptions;
  targetUrl: string;
  minIntervalSeconds: number;
  blockedHosts: readonly string[];
  normalizer: ContentNormalizer;
};

export type ConfigurableConnectorConfig<TId extends ConnectorId = ConnectorId> =
  {
    readonly id: TId;
    readonly format: DocumentFormat;
    /** Minimum polite host spacing in seconds mandated by the source evaluation. */
    readonly defaultMinIntervalSeconds: number;
    readonly defaultBaseUrl: string;
    readonly legalNoticeUrl: string;
    /** Hostnames that this connector must never contact (direct or via redirects). */
    readonly blockedHosts?: readonly string[];
    readonly extractionProfile: ConnectorExtractionProfile;
    /** Optional custom AR-13 normalizer (defaults to a fail-safe profile normalizer). */
    readonly normalizer?: ContentNormalizer;
    /** Optional version override for the default profile-backed normalizer. */
    readonly normalizerVersion?: string;
    /** Optional text cleanup applied after profile parsing/PII stripping in the default normalizer. */
    readonly normalizeText?: (text: string) => string;
    /**
     * Optional custom fetch handler (e.g. session cookie bootstrap) that receives
     * pre-enforced `minIntervalSeconds`, `blockedHosts` and `normalizer`.
     */
    readonly customFetch?: (
      ctx: ConfigurableConnectorFetchContext,
    ) => Promise<FetchSourceResult>;
  };

/**
 * Merges connector-mandated blocked hosts with any caller-supplied blocked hosts,
 * normalizing and deduplicating entries so callers can only tighten, never loosen,
 * host restrictions.
 */
export function mergeBlockedHosts(
  connectorHosts?: readonly string[],
  callerHosts?: readonly string[],
): readonly string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const list of [connectorHosts, callerHosts]) {
    if (!list) continue;
    for (const raw of list) {
      const normalized = normalizeHostname(raw);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        merged.push(normalized);
      }
    }
  }
  return Object.freeze(merged);
}

/**
 * Wraps `createExtractionNormalizer` in an AR-13 fail-safe `ContentNormalizer`
 * that returns `null` (falling back to raw file SHA-256) if parsing fails or
 * yields empty text, and optionally applies connector-specific text scrubbing.
 */
export function createSafeProfileNormalizer(
  profile: ConnectorExtractionProfile,
  options: {
    version?: string;
    normalizeText?: (text: string) => string;
  } = {},
): ContentNormalizer {
  const base = createExtractionNormalizer(profile);
  const version = options.version ?? base.version;
  const postProcess = options.normalizeText;

  const project = async (input: NormalizeInput) => {
    try {
      const projection = base.normalizeForCapture
        ? await base.normalizeForCapture(input)
        : { text: await base.normalize(input), partial: false };
      if (!projection || (!projection.text && !projection.partial)) return null;
      const raw = projection.text ?? "";
      const processed = postProcess ? postProcess(raw) : raw;
      const text = processed
        .split("\n")
        .map((line) => normalizeLine(line))
        .filter((line) => line.length > 0)
        .join("\n");
      return text || projection.partial
        ? { text, partial: projection.partial }
        : null;
    } catch {
      return null;
    }
  };
  return {
    version,
    normalize: async (input) => (await project(input))?.text ?? null,
    ...(base.normalizeForCapture ? { normalizeForCapture: project } : {}),
  };
}

/**
 * Generic configurable connector factory (I1-11) for HTML and PDF academic
 * guide sources. Enforces the connector's rate-limit floor, blocked hosts
 * (initial URL + redirects), deterministic extraction/PII profile and AR-13
 * content normalizer without an automated browser (ADR-015).
 */
export function createConfigurableConnector<
  TId extends ConnectorId = ConnectorId,
>(config: ConfigurableConnectorConfig<TId>): SourceConnector<TId> {
  const connectorBlockedHosts = mergeBlockedHosts(config.blockedHosts);
  const normalizer =
    config.normalizer ??
    createSafeProfileNormalizer(config.extractionProfile, {
      version: config.normalizerVersion,
      normalizeText: config.normalizeText,
    });

  const fetchGuide = async (
    src: SourceRecord,
    options: ConnectorFetchOptions = {},
  ): Promise<FetchSourceResult> => {
    const targetUrl = options.targetUrl ?? src.url;
    const minIntervalSeconds = Math.max(
      config.defaultMinIntervalSeconds,
      src.minIntervalSeconds,
      options.minIntervalSeconds ?? 0,
    );
    const blockedHosts = mergeBlockedHosts(
      connectorBlockedHosts,
      options.blockedHosts,
    );

    if (config.customFetch) {
      return config.customFetch({
        source: src,
        options,
        targetUrl,
        minIntervalSeconds,
        blockedHosts,
        normalizer,
      });
    }

    return fetchSource({
      ...options,
      sourceId: src.id,
      targetUrl,
      normalizer,
      minIntervalSeconds,
      blockedHosts: blockedHosts.length > 0 ? blockedHosts : undefined,
    });
  };

  return Object.freeze({
    id: config.id,
    format: config.format,
    defaultMinIntervalSeconds: config.defaultMinIntervalSeconds,
    defaultBaseUrl: config.defaultBaseUrl,
    legalNoticeUrl: config.legalNoticeUrl,
    ...(connectorBlockedHosts.length > 0
      ? { blockedHosts: connectorBlockedHosts }
      : {}),
    normalizer,
    extractionProfile: config.extractionProfile,
    fetch: fetchGuide,
  });
}
