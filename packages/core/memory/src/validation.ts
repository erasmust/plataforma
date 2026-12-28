import { z } from "zod";
import { invalidationTriggerKinds, memoryPeriods } from "./types.ts";

const uuid = z.uuid().transform((value) => value.toLowerCase());

const academicYear = z
  .string()
  .trim()
  .regex(
    /^[1-9]\d{3}-\d{2}$/,
    "academicYear must use consecutive AAAA-AA format",
  )
  .refine(
    (year) => (Number(year.slice(0, 4)) + 1) % 100 === Number(year.slice(5)),
    "academicYear must use consecutive years",
  );

const versionString = z.string().trim().min(1).max(200);

export const sha256Hex = z
  .string()
  .regex(
    /^[0-9a-f]{64}$/,
    "fingerprint must be a 64-character lowercase SHA-256 hex digest",
  );

export const analysisIdSchema = uuid;

const actorUserIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .nullable()
  .optional()
  .default(null);

export const MAX_FINGERPRINT_LIST_SIZE = 500;

const fingerprintBaseShape = {
  originInstitutionId: uuid,
  destinationInstitutionId: uuid,
  academicYear,
  period: z.enum(memoryPeriods),
  originCourseEditionIds: z.array(uuid).max(MAX_FINGERPRINT_LIST_SIZE),
  destinationCourseEditionIds: z.array(uuid).max(MAX_FINGERPRINT_LIST_SIZE),
  ruleVersionIds: z.array(uuid).max(MAX_FINGERPRINT_LIST_SIZE),
  evaluationDigest: sha256Hex.optional(),
  similarityModelVersion: versionString,
  llmModelVersion: versionString.nullable(),
  promptVersion: versionString.nullable().optional().default(null),
  isPartial: z.boolean(),
};

function refineFingerprintCoherence(
  data: {
    originInstitutionId: string;
    destinationInstitutionId: string;
    isPartial: boolean;
    llmModelVersion: string | null;
    promptVersion: string | null;
  },
  ctx: z.RefinementCtx,
): void {
  if (data.originInstitutionId === data.destinationInstitutionId) {
    ctx.addIssue({
      code: "custom",
      path: ["destinationInstitutionId"],
      message: "destinationInstitutionId must differ from originInstitutionId",
    });
  }

  if (!data.isPartial && data.llmModelVersion === null) {
    ctx.addIssue({
      code: "custom",
      path: ["llmModelVersion"],
      message: "llmModelVersion is required when isPartial is false",
    });
  }

  if (data.isPartial && data.llmModelVersion !== null) {
    ctx.addIssue({
      code: "custom",
      path: ["llmModelVersion"],
      message: "llmModelVersion must be null when isPartial is true",
    });
  }

  if (data.isPartial && data.promptVersion !== null) {
    ctx.addIssue({
      code: "custom",
      path: ["promptVersion"],
      message: "promptVersion must be null when isPartial is true",
    });
  }
}

export const analysisFingerprintInput = z
  .object(fingerprintBaseShape)
  .strict()
  .superRefine(refineFingerprintCoherence);

export type AnalysisFingerprintInput = z.input<typeof analysisFingerprintInput>;
export type ParsedAnalysisFingerprintInput = z.output<
  typeof analysisFingerprintInput
>;

export const registerAnalysisMemoryInput = z
  .object({
    analysisId: uuid,
    ...fingerprintBaseShape,
    actorUserId: actorUserIdSchema,
  })
  .strict()
  .superRefine(refineFingerprintCoherence);

export type RegisterAnalysisMemoryInput = z.input<
  typeof registerAnalysisMemoryInput
>;
export type ParsedRegisterAnalysisMemoryInput = z.output<
  typeof registerAnalysisMemoryInput
>;

export const findReusableAnalysisInput = z
  .object({
    fingerprint: sha256Hex,
    requireComplete: z.boolean().optional().default(true),
  })
  .strict();

export type FindReusableAnalysisInput = z.input<
  typeof findReusableAnalysisInput
>;
export type ParsedFindReusableAnalysisInput = z.output<
  typeof findReusableAnalysisInput
>;

export const markAffectedAnalysesInput = z
  .object({
    triggerKind: z.enum(invalidationTriggerKinds),
    previousVersionId: uuid,
    newVersionId: uuid,
    reason: z.string().trim().min(1).max(500).optional(),
    actorUserId: actorUserIdSchema,
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.previousVersionId === data.newVersionId) {
      ctx.addIssue({
        code: "custom",
        path: ["newVersionId"],
        message: "newVersionId must differ from previousVersionId",
      });
    }
  });

export type MarkAffectedAnalysesInput = z.input<
  typeof markAffectedAnalysesInput
>;
export type ParsedMarkAffectedAnalysesInput = z.output<
  typeof markAffectedAnalysesInput
>;
