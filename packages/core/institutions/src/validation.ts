import { z } from "zod";
import {
  hasInvisibleTextCharacters,
  hasVisibleTextCharacter,
  isCanonicalAcademicYear,
  matchStudyPlanAcademicYearQuote,
} from "./plan-validity-evidence.ts";
import { ruleParameters } from "./rule-parameters.ts";
import { ruleSourceUrlPattern } from "./rule-source.ts";

const title = z.string().trim().min(1).max(200);
const code = z.string().trim().min(1).max(80);
const uuid = z.uuid();
const webUrl = z
  .string()
  .trim()
  .max(2048)
  .regex(/^https?:\/\/[^\s]+$/i)
  .pipe(z.url({ protocol: /^https?$/ }))
  .refine((value) => {
    const url = URL.parse(value);
    return (
      url !== null && Boolean(url.hostname) && !url.username && !url.password
    );
  });

function optional<T extends z.ZodType>(schema: T) {
  return z.preprocess(
    (value) =>
      value === undefined || (typeof value === "string" && !value.trim())
        ? null
        : value,
    schema.nullable(),
  );
}

const source = {
  sourceUrl: webUrl,
  sourceQuote: z.string().trim().min(1).max(4000),
};

const validity = {
  validFrom: z.iso.date(),
  validUntil: optional(z.iso.date()),
};

function datesInOrder(entry: { validFrom: string; validUntil: string | null }) {
  return entry.validUntil === null || entry.validUntil >= entry.validFrom;
}

const academicYear = z
  .string()
  .trim()
  .regex(/^[1-9]\d{3}-\d{2}$/)
  .refine(
    (year) => (Number(year.slice(0, 4)) + 1) % 100 === Number(year.slice(5)),
  );

export const entryId = uuid;

export const ruleEvidence = z.object({
  ...source,
  sourceUrl: webUrl.refine((value) =>
    new RegExp(ruleSourceUrlPattern).test(value),
  ),
});

export const ruleScope = z.object({
  institutionId: uuid,
  centreId: optional(uuid),
  degreeId: optional(uuid),
  studyPlanId: optional(uuid),
});

export const ruleInput = z.intersection(
  ruleParameters,
  ruleEvidence
    .extend({
      ...validity,
      status: z.enum(["draft", "published"]),
    })
    .refine(datesInOrder, { path: ["validUntil"] }),
);

const asciiBlankPattern = /^[ \t\r\n]*$/;

function optionalStudyPlanField<T extends z.ZodType>(schema: T) {
  return z.preprocess(
    (value) =>
      value === undefined ||
      value === null ||
      (typeof value === "string" && asciiBlankPattern.test(value))
        ? null
        : value,
    schema.nullable(),
  );
}

const studyPlanCode = z
  .string()
  .refine(
    (value) =>
      !hasInvisibleTextCharacters(value) && hasVisibleTextCharacter(value),
  )
  .pipe(z.string().trim().min(1).max(80));

const studyPlanSourceUrl = z
  .string()
  .refine((value) => !hasInvisibleTextCharacters(value))
  .pipe(webUrl)
  .refine((value) => new RegExp(ruleSourceUrlPattern).test(value));

const studyPlanSourceQuote = z
  .string()
  .refine(
    (value) =>
      !hasInvisibleTextCharacters(value, {
        allowTextWhitespace: true,
        allowNonAsciiSpaces: true,
      }) && hasVisibleTextCharacter(value),
  )
  .pipe(z.string().trim().min(1).max(4000));

const studyPlanDate = z
  .string()
  .refine((value) => !hasInvisibleTextCharacters(value))
  .pipe(z.iso.date());

const studyPlanAcademicYear = z
  .string()
  .refine((value) => !hasInvisibleTextCharacters(value))
  .pipe(z.string().trim().refine(isCanonicalAcademicYear));

const studyPlanInput = z
  .object({
    degreeId: uuid,
    code: studyPlanCode,
    validFrom: optionalStudyPlanField(studyPlanDate),
    validUntil: optionalStudyPlanField(studyPlanDate),
    validAcademicYear: optionalStudyPlanField(studyPlanAcademicYear),
    sourceUrl: studyPlanSourceUrl,
    sourceQuote: studyPlanSourceQuote,
  })
  .superRefine((entry, ctx) => {
    const hasDates = entry.validFrom !== null || entry.validUntil !== null;
    const hasAcademicYear = entry.validAcademicYear !== null;

    if (hasDates && hasAcademicYear) {
      ctx.addIssue({
        code: "custom",
        path: ["validAcademicYear"],
        message: "Cannot mix date and academic-year validity precisions",
      });
      return;
    }

    if (!hasDates && !hasAcademicYear) {
      ctx.addIssue({
        code: "custom",
        path: ["validFrom"],
        message: "Either validFrom or validAcademicYear is required",
      });
      return;
    }

    if (hasDates) {
      if (entry.validFrom === null) {
        ctx.addIssue({
          code: "custom",
          path: ["validFrom"],
          message: "validFrom is required when validUntil is provided",
        });
        return;
      }
      if (entry.validUntil !== null && entry.validUntil < entry.validFrom) {
        ctx.addIssue({
          code: "custom",
          path: ["validUntil"],
          message: "validUntil must be on or after validFrom",
        });
      }
      return;
    }

    if (entry.validAcademicYear !== null) {
      const match = matchStudyPlanAcademicYearQuote({
        code: entry.code,
        academicYear: entry.validAcademicYear,
        sourceQuote: entry.sourceQuote,
      });
      if (!match.ok) {
        ctx.addIssue({
          code: "custom",
          path: ["sourceQuote"],
          message:
            "Source quote must literally mention the isolated plan code and academic year",
        });
      }
    }
  });

export const entryInput = {
  institution: z.object({
    ...source,
    code,
    name: title,
    country: title,
    website: webUrl,
    erasmusCode: optional(code),
  }),
  centre: z.object({ ...source, institutionId: uuid, name: title }),
  degree: z.object({
    ...source,
    institutionId: uuid,
    centreId: optional(uuid),
    name: title,
    level: title,
  }),
  studyPlan: studyPlanInput,
  planCohort: z.object({ ...source, studyPlanId: uuid, academicYear }),
  vocabularyTerm: z
    .object({
      ...source,
      ...validity,
      institutionId: uuid,
      key: code,
      label: title,
      scope: title,
    })
    .refine(datesInOrder, { path: ["validUntil"] }),
};

const optionalText = (max: number) =>
  optional(z.string().trim().min(1).max(max));

const positiveDecimalMonths = z
  .string()
  .trim()
  .regex(/^\d{1,3}(?:\.\d{1,2})?$/)
  .refine((value) => !/^0+(?:\.0+)?$/.test(value));

export const callDeadlineInput = z
  .object({
    key: code,
    label: title,
    startsAt: optional(z.iso.date()),
    endsAt: optional(z.iso.date()),
    ...source,
  })
  .refine(
    (entry) =>
      entry.startsAt === null ||
      entry.endsAt === null ||
      entry.endsAt >= entry.startsAt,
    { path: ["endsAt"] },
  );

export const programmeInput = z.object({
  ...source,
  code,
  name: title,
  description: optionalText(1000),
});

export const callInput = z
  .object({
    ...source,
    programmeId: uuid,
    institutionId: uuid,
    academicYear,
    title,
    applicationOpensAt: optional(z.iso.date()),
    applicationClosesAt: optional(z.iso.date()),
    deadlines: z.array(callDeadlineInput).max(30).default([]),
  })
  .refine(
    (entry) =>
      entry.applicationOpensAt === null ||
      entry.applicationClosesAt === null ||
      entry.applicationClosesAt >= entry.applicationOpensAt,
    { path: ["applicationClosesAt"] },
  );

export const agreementInput = z
  .object({
    ...source,
    ...validity,
    programmeId: uuid,
    originInstitutionId: uuid,
    originCentreId: optional(uuid),
    destinationInstitutionId: uuid,
    destinationCentreId: optional(uuid),
    code: optional(code),
    iscedCode: optional(code),
  })
  .refine(datesInOrder, { path: ["validUntil"] })
  .refine(
    (entry) => entry.originInstitutionId !== entry.destinationInstitutionId,
    { path: ["destinationInstitutionId"] },
  );

export const offerInput = z.object({
  ...source,
  callId: uuid,
  agreementId: uuid,
  degreeId: uuid,
  places: z.number().int().min(1).max(10_000),
  months: optional(positiveDecimalMonths),
  level: optionalText(80),
  languages: z
    .array(z.string().trim().min(1).max(80))
    .max(20)
    .default([])
    .transform((items) => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of items) {
        const key = item.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          out.push(item);
        }
      }
      return out;
    }),
  languageRequirement: optionalText(200),
  notes: optionalText(1000),
});
