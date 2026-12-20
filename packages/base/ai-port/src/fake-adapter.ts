import { createHash } from "node:crypto";
import { computeCanonicalInputHash } from "./hash.ts";
import type {
  AiProviderAdapter,
  AiUsage,
  EmbedTextsAdapterRequest,
  EmbedTextsAdapterResponse,
  StructuredGenerationAdapterRequest,
  StructuredGenerationAdapterResponse,
} from "./types.ts";

export type FakeAiAdapterOptions = {
  provider?: string;
  structuredCostMicroEur?: number;
  embeddingsCostMicroEur?: number;
  /**
   * Optional pre-call upper-bound cost estimator or fixed value in micro-euros
   * (AR-18). Defaults to `structuredCostMicroEur`. Pass `null` or a custom
   * value/function to simulate unknown, conservative, or invalid estimates.
   */
  structuredMaxCostMicroEur?:
    | number
    | null
    | ((
        request: StructuredGenerationAdapterRequest,
      ) => number | null | undefined);
  /**
   * Optional pre-call upper-bound cost estimator or fixed value in micro-euros
   * (AR-18). Defaults to `embeddingsCostMicroEur`. Pass `null` or a custom
   * value/function to simulate unknown, conservative, or invalid estimates.
   */
  embeddingsMaxCostMicroEur?:
    | number
    | null
    | ((request: EmbedTextsAdapterRequest) => number | null | undefined);
  embeddingDimensions?: number;
  onGenerateStructured?: (
    request: StructuredGenerationAdapterRequest,
  ) => unknown | Promise<unknown>;
  onEmbedTexts?: (
    request: EmbedTextsAdapterRequest,
  ) => readonly (readonly number[])[] | Promise<readonly (readonly number[])[]>;
  usageOverride?: Partial<AiUsage>;
};

function assertNonNegativeInt(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`FakeAiAdapter: ${name} must be a safe integer >= 0`);
  }
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function deterministicEmbedding(
  model: string,
  text: string,
  dimensions: number,
): number[] {
  const raw: number[] = [];
  for (let i = 0; i < dimensions; i += 1) {
    const digest = createHash("sha256")
      .update(`${model}:${i}:${text}`, "utf8")
      .digest();
    const intValue = digest.readInt32BE(0);
    raw.push(intValue / 2_147_483_648);
  }
  const norm = Math.hypot(...raw) || 1;
  return raw.map(
    (component) => Math.round((component / norm) * 1_000_000) / 1_000_000,
  );
}

/**
 * Deterministic, zero-network provider adapter for tests and local development
 * without real AI calls (I2-02a).
 */
export class FakeAiAdapter implements AiProviderAdapter {
  readonly provider: string;
  readonly structuredCalls: StructuredGenerationAdapterRequest[] = [];
  readonly embedCalls: EmbedTextsAdapterRequest[] = [];

  private readonly structuredCostMicroEur: number;
  private readonly embeddingsCostMicroEur: number;
  private readonly structuredMaxCostOverride?: FakeAiAdapterOptions["structuredMaxCostMicroEur"];
  private readonly embeddingsMaxCostOverride?: FakeAiAdapterOptions["embeddingsMaxCostMicroEur"];
  private readonly hasStructuredMaxCostOverride: boolean;
  private readonly hasEmbeddingsMaxCostOverride: boolean;
  private readonly embeddingDimensions: number;
  private readonly onGenerateStructured?: FakeAiAdapterOptions["onGenerateStructured"];
  private readonly onEmbedTexts?: FakeAiAdapterOptions["onEmbedTexts"];
  private readonly usageOverride?: Partial<AiUsage>;

  constructor(options: FakeAiAdapterOptions = {}) {
    const provider = options.provider?.trim() || "fake";
    const structuredCost = options.structuredCostMicroEur ?? 0;
    const embeddingsCost = options.embeddingsCostMicroEur ?? 0;
    const dimensions = options.embeddingDimensions ?? 8;

    assertNonNegativeInt("structuredCostMicroEur", structuredCost);
    assertNonNegativeInt("embeddingsCostMicroEur", embeddingsCost);
    if (!Number.isSafeInteger(dimensions) || dimensions < 1) {
      throw new RangeError(
        "FakeAiAdapter: embeddingDimensions must be a safe integer >= 1",
      );
    }

    this.provider = provider;
    this.structuredCostMicroEur = structuredCost;
    this.embeddingsCostMicroEur = embeddingsCost;
    this.hasStructuredMaxCostOverride =
      "structuredMaxCostMicroEur" in options &&
      options.structuredMaxCostMicroEur !== undefined;
    this.hasEmbeddingsMaxCostOverride =
      "embeddingsMaxCostMicroEur" in options &&
      options.embeddingsMaxCostMicroEur !== undefined;
    this.structuredMaxCostOverride = options.structuredMaxCostMicroEur;
    this.embeddingsMaxCostOverride = options.embeddingsMaxCostMicroEur;
    this.embeddingDimensions = dimensions;
    this.onGenerateStructured = options.onGenerateStructured;
    this.onEmbedTexts = options.onEmbedTexts;
    this.usageOverride = options.usageOverride;
  }

  get callCount(): number {
    return this.structuredCalls.length + this.embedCalls.length;
  }

  estimateStructuredMaxCostMicroEur(
    request: StructuredGenerationAdapterRequest,
  ): number | null | undefined {
    if (!this.hasStructuredMaxCostOverride) {
      return this.structuredCostMicroEur;
    }
    if (typeof this.structuredMaxCostOverride === "function") {
      return this.structuredMaxCostOverride(request);
    }
    return this.structuredMaxCostOverride;
  }

  estimateEmbedMaxCostMicroEur(
    request: EmbedTextsAdapterRequest,
  ): number | null | undefined {
    if (!this.hasEmbeddingsMaxCostOverride) {
      return this.embeddingsCostMicroEur;
    }
    if (typeof this.embeddingsMaxCostOverride === "function") {
      return this.embeddingsMaxCostOverride(request);
    }
    return this.embeddingsMaxCostOverride;
  }

  async generateStructured(
    request: StructuredGenerationAdapterRequest,
  ): Promise<StructuredGenerationAdapterResponse> {
    this.structuredCalls.push(request);
    const rawOutput = this.onGenerateStructured
      ? await this.onGenerateStructured(request)
      : {
          status: "sin_evaluar",
          digest: computeCanonicalInputHash(request).slice(0, 16),
          documentCount: request.prompt.documentCount,
        };

    const inputTokens =
      this.usageOverride?.inputTokens ??
      estimateTokens(
        `${request.prompt.systemInstruction}\n${request.prompt.userPayload}`,
      );
    const serializedOutput =
      typeof rawOutput === "string"
        ? rawOutput
        : JSON.stringify(rawOutput ?? null);
    const outputTokens =
      this.usageOverride?.outputTokens ??
      estimateTokens(serializedOutput ?? "");
    const costMicroEur =
      this.usageOverride?.costMicroEur ?? this.structuredCostMicroEur;

    return {
      rawOutput,
      usage: { inputTokens, outputTokens, costMicroEur },
    };
  }

  async embedTexts(
    request: EmbedTextsAdapterRequest,
  ): Promise<EmbedTextsAdapterResponse> {
    this.embedCalls.push(request);
    const vectors = this.onEmbedTexts
      ? await this.onEmbedTexts(request)
      : request.texts.map((text) =>
          deterministicEmbedding(request.model, text, this.embeddingDimensions),
        );

    const inputTokens =
      this.usageOverride?.inputTokens ??
      request.texts.reduce((sum, text) => sum + estimateTokens(text), 0);
    const outputTokens = this.usageOverride?.outputTokens ?? 0;
    const costMicroEur =
      this.usageOverride?.costMicroEur ?? this.embeddingsCostMicroEur;

    return {
      vectors,
      usage: { inputTokens, outputTokens, costMicroEur },
    };
  }
}
