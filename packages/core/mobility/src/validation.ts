import { z } from "zod";
import { knownIsoDate } from "./iso-date.ts";
import { hasUniqueEditionIdsPerSide } from "./proposal-evidence.ts";
import { proposalBlockStatuses } from "./proposal-types.ts";
import { mobilityPeriods } from "./schema.ts";

const uuid = z.uuid();

function optional<T extends z.ZodType>(schema: T) {
  return z.preprocess(
    (value) =>
      value === undefined || (typeof value === "string" && !value.trim())
        ? null
        : value,
    schema.nullable(),
  );
}

/** PostgreSQL cannot store the null character: reject it as invalid input. */
const text = () => z.string().refine((value) => !value.includes("\0"));

/** Only ever compared with stored ids, so any other text is a valid miss. */
export const ownerUserIdSchema = text().optional();

const academicYear = z
  .string()
  .trim()
  .regex(/^[1-9]\d{3}-\d{2}$/)
  .refine(
    (year) => (Number(year.slice(0, 4)) + 1) % 100 === Number(year.slice(5)),
  );

export const contextIdSchema = uuid;

/**
 * Strict input schema for a student's academic context (I2-08).
 * `.strict()` rejects any unexpected property (e.g. `ownerUserId`, `userId`,
 * `transcript`, `grades` or uploaded files).
 */
/** Courses of origin that a profile can hold. */
export const MAX_ORIGIN_COURSES = 60;

export const studentContextInput = z
  .object({
    institutionId: uuid,
    degreeId: uuid,
    studyPlanId: optional(uuid),
    planCohortId: optional(uuid),
    academicYear: optional(academicYear),
    period: z.enum(mobilityPeriods),
    languages: z
      .array(text().trim().min(1).max(80))
      .max(20)
      .default([])
      .transform((items) => {
        const seen = new Set<string>();
        const unique: string[] = [];
        for (const item of items) {
          const key = item.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            unique.push(item);
          }
        }
        return unique;
      }),
    originCourseIds: z
      .array(uuid)
      .max(MAX_ORIGIN_COURSES)
      .default([])
      .transform((items) => [...new Set(items)]),
    /** The version read, or null when the form started without a profile. */
    expectedUpdatedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .strict();

export type StudentContextInput = z.input<typeof studentContextInput>;
export type ParsedStudentContextInput = z.output<typeof studentContextInput>;

/**
 * Strict input schema for updating only a student's origin course selection
 * (M6-13, #221). Requires `expectedUpdatedAt` for optimistic concurrency so
 * concurrent edits to the profile or another tab are never silently overwritten.
 */
export const studentOriginCoursesInput = z
  .object({
    originCourseIds: z
      .array(uuid)
      .max(MAX_ORIGIN_COURSES)
      .transform((items) => [...new Set(items)]),
    expectedUpdatedAt: z.iso.datetime({ offset: true }),
  })
  .strict();

export type StudentOriginCoursesInput = z.input<
  typeof studentOriginCoursesInput
>;
export type ParsedStudentOriginCoursesInput = z.output<
  typeof studentOriginCoursesInput
>;

export const interestIdSchema = uuid;

function patchOptionalNullable<T extends z.ZodType>(schema: T) {
  return z.preprocess(
    (value) =>
      value === undefined
        ? undefined
        : typeof value === "string" && !value.trim()
          ? null
          : value,
    schema.nullable().optional(),
  );
}

const destinationPriority = z.number().int().min(1).max(1000);
/** The first three priorities are the finalists a student can compare. */
export const MAX_FINALISTS = 3;
const destinationNotes = text().trim().min(1).max(1000);

/**
 * Strict input schema for adding a destination to the student's shortlist (I3-03).
 * `originInstitutionId` is never accepted from the client: it is always derived
 * from the student's stored academic context in PostgreSQL.
 * `.strict()` rejects unexpected fields (`files`, `grades`, `expediente`,
 * `ownerUserId`, `originInstitutionId`, etc.).
 */
export const destinationInterestAddInput = z
  .object({
    destinationInstitutionId: uuid,
    offerId: optional(uuid),
    priority: destinationPriority.nullable().default(null),
    /** Takes the first free place among the finalists. */
    finalist: z.literal(true).optional(),
    notes: optional(destinationNotes),
  })
  .strict()
  .refine((data) => !data.finalist || data.priority === null, {
    message: "Send either finalist or priority",
  });

/**
 * Strict partial update schema for a destination interest entry (I3-03).
 * Only mutable columns (`offerId`, `priority`, `notes`) are accepted.
 */
export const destinationInterestUpdateInput = z
  .object({
    offerId: patchOptionalNullable(uuid),
    priority: destinationPriority.nullable().optional(),
    /** In or out of the finalists; the service gives the place. */
    finalist: z.boolean().optional(),
    notes: patchOptionalNullable(destinationNotes),
  })
  .strict()
  .refine(
    (data) =>
      data.offerId !== undefined ||
      data.priority !== undefined ||
      data.finalist !== undefined ||
      data.notes !== undefined,
    { message: "At least one updatable field must be provided" },
  )
  .refine(
    (data) => data.finalist === undefined || data.priority === undefined,
    { message: "Send either finalist or priority" },
  );

export type DestinationInterestAddInput = z.input<
  typeof destinationInterestAddInput
>;
export type ParsedDestinationInterestAddInput = z.output<
  typeof destinationInterestAddInput
>;
export type DestinationInterestUpdateInput = z.input<
  typeof destinationInterestUpdateInput
>;
export type ParsedDestinationInterestUpdateInput = z.output<
  typeof destinationInterestUpdateInput
>;

const proposalUuid = uuid.transform((value) => value.toLowerCase());

export const draftIdSchema = proposalUuid;
export const versionIdSchema = proposalUuid;

const FORBIDDEN_ACADEMIC_STATUS_RE =
  /\b(?:aprobad[oa]s?|convalidad[oa]s?|reconocid[oa]s?)\b/i;

/** Letters that are drawn like the ones of those terms. */
const LOOKALIKES: Readonly<Record<string, string>> = {
  а: "a",
  В: "b",
  с: "c",
  ԁ: "d",
  е: "e",
  і: "i",
  ı: "i",
  о: "o",
  р: "p",
  ѕ: "s",
};

/**
 * Detects prohibited academic endorsement terms ("aprobado", "convalidado",
 * "reconocido" and inflections) in the text as it is seen: a character that
 * nobody sees or that looks like another one does not hide them.
 * The platform recommends; the university decides.
 */
export function containsForbiddenAcademicStatusTerm(text: string): boolean {
  const normalized = text
    .normalize("NFKD")
    .replace(/[\p{Diacritic}\p{Default_Ignorable_Code_Point}]/gu, "")
    .replace(
      /[ı\p{Script=Cyrillic}]/gu,
      (c) => LOOKALIKES[c] ?? LOOKALIKES[c.toLowerCase()] ?? c,
    );
  return FORBIDDEN_ACADEMIC_STATUS_RE.test(normalized);
}

const MAX_FORBIDDEN_WORDS = 5;

/** Splits words as the check above reads them: a sign that it takes as a letter
 * («ⓐ») or does not see («`») is still part of its word. */
const separate = (sign: string) =>
  /[\p{L}\p{Diacritic}]/u.test(sign.normalize("NFKD")) ? sign : " ";

/** The first words with one of those terms, once each, as they are written,
 * and whether there are more. */
export function forbiddenAcademicStatusWords(texts: readonly string[]): {
  words: string[];
  moreWords: boolean;
} {
  const found = new Map<string, string>();
  for (const text of texts)
    for (const part of text
      .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
      .replace(/[\p{P}\p{S}]/gu, separate)
      .split(/\s+/u)) {
      // «`Redes`» is quoted, not written with those signs.
      const word = part.replace(
        /^(?:(?=\p{Diacritic})[\p{P}\p{S}])+|(?:(?=\p{Diacritic})[\p{P}\p{S}])+$/gu,
        "",
      );
      const key = word.toLocaleLowerCase("es");
      if (found.has(key) || !containsForbiddenAcademicStatusTerm(word))
        continue;
      if (found.size === MAX_FORBIDDEN_WORDS)
        return { words: [...found.values()], moreWords: true };
      found.set(key, word);
    }
  return { words: [...found.values()], moreWords: false };
}

function safeProposalText(maxLength: number) {
  return text()
    .trim()
    .min(1)
    .max(maxLength)
    .refine((value) => !containsForbiddenAcademicStatusTerm(value), {
      message: "Prohibited academic endorsement wording is not allowed",
    });
}

const httpUrl = text()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => {
    if (/\s/.test(value)) return false;
    try {
      const parsed = new URL(value);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  });

/**
 * Exact positive decimal credit string (e.g. "6", "4.35", "1.1"). Never float.
 */
const exactPositiveCredits = z
  .string()
  .trim()
  .regex(/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/)
  .refine((value) => !/^0(?:\.0+)?$/.test(value), {
    message: "Credits must be strictly positive",
  });

/**
 * When a course's source was read. An unreadable date is not rejected: a
 * draft that already holds one must still be saved.
 */
const sourceDate = text().trim().min(4).max(64).transform(knownIsoDate);

export const proposalBlockItemInput = z
  .object({
    editionId: optional(proposalUuid),
    courseId: optional(proposalUuid),
    code: text().trim().min(1).max(60),
    title: text().trim().min(1).max(200),
    creditsValue: exactPositiveCredits,
    creditsSystem: text().trim().min(1).max(30),
    period: z.enum(mobilityPeriods),
    academicYear: optional(academicYear),
    sourceUrl: optional(httpUrl),
    sourceDate: optional(sourceDate),
    extractionId: optional(proposalUuid),
  })
  .strict();

export const proposalCitationInput = z
  .object({
    fragmentId: optional(proposalUuid),
    quote: text().trim().min(1).max(2000),
    sourceUrl: httpUrl,
    capturedAt: optional(text().trim().min(4).max(64)),
    locator: optional(text().trim().min(1).max(200)),
    textFingerprint: optional(
      z
        .string()
        .trim()
        .regex(/^[0-9a-f]{64}$/),
    ),
  })
  .strict();

export const proposalBlockInput = z
  .object({
    id: text().trim().min(1).max(100),
    status: z.enum(proposalBlockStatuses),
    originItems: z.array(proposalBlockItemInput).min(1).max(20),
    destinationItems: z.array(proposalBlockItemInput).min(1).max(20),
    analysisId: optional(proposalUuid),
    ruleIds: z
      .array(proposalUuid)
      .max(50)
      .default([])
      .transform((ids) => [...new Set(ids)]),
    citations: z.array(proposalCitationInput).max(50).default([]),
    notes: optional(safeProposalText(1000)),
  })
  .strict();

export const proposalDoubtInput = z
  .object({
    id: text().trim().min(1).max(100),
    text: safeProposalText(1000),
    resolved: z.boolean().default(false),
    blockId: optional(text().trim().min(1).max(100)),
    sourceUrl: optional(httpUrl),
  })
  .strict();

function uniqueIds<T extends { id: string }>(items: readonly T[]): boolean {
  return new Set(items.map((item) => item.id)).size === items.length;
}

/** Optional so a client that omits it gets a conflict, never a free pass. */
const expectedRevision = z.number().int().min(1).optional();

const proposalDraftFields = {
  academicYear: optional(academicYear),
  period: z.enum(mobilityPeriods),
  title: safeProposalText(200),
  expectedRevision,
  blocks: z
    .array(proposalBlockInput)
    .max(50)
    .default([])
    .refine(uniqueIds, { message: "Block IDs must be unique" })
    .refine(hasUniqueEditionIdsPerSide, {
      message: "Course edition IDs must be unique per side",
    }),
  doubts: z
    .array(proposalDoubtInput)
    .max(100)
    .default([])
    .refine(uniqueIds, { message: "Doubt IDs must be unique" }),
};

/**
 * Largest draft that is stored, as the JSON the editor sends back. The limits
 * of each list allow more together. The API reads bodies somewhat larger
 * (`json-body.ts`), so a stored draft can always be saved again.
 */
export const MAX_PROPOSAL_DRAFT_BYTES = 1.5 * 1024 * 1024;

/**
 * Strict input schema for creating or updating a proposal draft (I2-10).
 * Rejects unexpected fields (files, transcripts, grades, ownerUserId,
 * originInstitutionId, revision, etc.) and forbidden endorsement wording.
 */
export const proposalDraftSaveInput = z
  .object({
    destinationInstitutionId: proposalUuid,
    ...proposalDraftFields,
  })
  .strict();

export const proposalDraftUpdateInput = z
  .object({
    destinationInstitutionId: proposalUuid.optional(),
    ...proposalDraftFields,
  })
  .strict();

export const proposalDraftDeleteInput = z.object({ expectedRevision }).strict();

export const proposalIdempotencyKeySchema = text()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !/\s/.test(value), {
    message: "Idempotency key must not contain whitespace",
  });

export const proposalVersionSaveInput = z
  .object({
    idempotencyKey: proposalIdempotencyKeySchema,
    expectedRevision,
  })
  .strict();

export const proposalVersionCreateBodyInput = z
  .object({
    draftId: proposalUuid,
    idempotencyKey: proposalIdempotencyKeySchema,
    expectedRevision,
  })
  .strict();

export type ProposalDraftSaveInput = z.input<typeof proposalDraftSaveInput>;
export type ParsedProposalDraftSaveInput = z.output<
  typeof proposalDraftSaveInput
>;
export type ProposalDraftUpdateInput = z.input<typeof proposalDraftUpdateInput>;
export type ParsedProposalDraftUpdateInput = z.output<
  typeof proposalDraftUpdateInput
>;
export type ProposalVersionSaveInput = z.input<typeof proposalVersionSaveInput>;
export type ProposalVersionCreateBodyInput = z.input<
  typeof proposalVersionCreateBodyInput
>;
