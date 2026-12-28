import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { closeDb } from "@ea/db";
import { getAuth, grantTeamRole, revokeTeamRole } from "@ea/identity";
import {
  getPublicDegree,
  listCurrentStudyPlanIdsForDegree,
  listEntries,
  listStudyPlanLabels,
  resolveAcademicSelection,
  saveEntry,
} from "@ea/institutions";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  closeSql,
  cookieHeaders,
  newEmail,
  PASSWORD,
  sql,
  totp,
  verificationTokenFor,
} from "./helpers.ts";

const teamActor = "synthetic-plan-validity-team";
const baseSource = {
  sourceUrl: "https://plan-validity.example.test/boletin/plan",
  sourceQuote:
    "Resolución sintética histórica del grado sin código ni curso académico.",
};

class RedirectSignal extends Error {
  readonly url: string;

  constructor(url: string) {
    super(`NEXT_REDIRECT:${url}`);
    this.url = url;
  }
}

class ForbiddenSignal extends Error {
  constructor() {
    super("NEXT_FORBIDDEN");
  }
}

function buildFormData(entries: Record<string, string | undefined>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined) form.set(key, value);
  }
  return form;
}

async function saveRequired(
  kind: Parameters<typeof saveEntry>[0],
  input: object,
  id: string | null = null,
): Promise<string> {
  const result = await saveEntry(kind, id, input, teamActor, {
    // Only study plans are edited here, and their versions need no marker.
    expectedRevision: undefined,
  });
  expect(result).toMatchObject({ ok: true });
  if (!result.ok) throw new Error(`saveEntry(${kind}) failed: ${result.error}`);
  return result.id;
}

async function seedDegreeScope(tag: string) {
  const institutionId = await saveRequired("institution", {
    code: `PV-${tag}-${randomUUID().slice(0, 6)}`,
    name: `Universidad Sintética ${tag}`,
    country: "País de prueba",
    website: "https://plan-validity.example.test",
    ...baseSource,
  });
  const centreId = await saveRequired("centre", {
    institutionId,
    name: `Centro Sintético ${tag}`,
    ...baseSource,
  });
  const degreeId = await saveRequired("degree", {
    institutionId,
    centreId,
    name: `Grado Sintético ${tag}`,
    level: "Grado",
    ...baseSource,
  });
  return { institutionId, centreId, degreeId };
}

async function fetchRawPlan(planId: string) {
  const { rows } = await sql().query<{
    id: string;
    degree_id: string;
    code: string;
    valid_from: string | null;
    valid_until: string | null;
    valid_academic_year: string | null;
    previous_id: string | null;
    source_url: string;
    source_quote: string;
  }>(
    `SELECT id,
            degree_id,
            code,
            valid_from::text AS valid_from,
            valid_until::text AS valid_until,
            valid_academic_year,
            previous_id,
            source_url,
            source_quote
       FROM institutions.study_plan
      WHERE id = $1`,
    [planId],
  );
  return rows[0] ?? null;
}

async function signUpVerified(email = newEmail()) {
  const { user } = await getAuth().api.signUpEmail({
    body: { email, password: PASSWORD, name: "" },
  });
  await getAuth().api.verifyEmail({
    query: { token: verificationTokenFor(email) },
  });
  return { email, userId: user.id };
}

async function signInHeaders(email: string): Promise<Headers> {
  const { headers } = await getAuth().api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  return cookieHeaders(headers);
}

async function enableAndVerifyTotp(headers: Headers) {
  const enabled = await getAuth().api.enableTwoFactor({
    body: { password: PASSWORD, method: "totp" },
    headers,
  });
  if (!("totpURI" in enabled)) {
    throw new Error("expected TOTP enrollment payload");
  }
  const secret = new URL(enabled.totpURI).searchParams.get("secret");
  if (!secret) throw new Error("expected TOTP secret in URI");
  const verified = await getAuth().api.verifyTOTP({
    body: { code: totp(secret) },
    headers,
    returnHeaders: true,
  });
  return { secret, headers: cookieHeaders(verified.headers) };
}

const nextContext = { headers: new Headers() };
let cachedSaveInstitutionAction:
  | typeof import("../../apps/web/src/app/equipo/instituciones/actions.ts").saveInstitutionEntry
  | undefined;

async function loadSaveInstitutionAction() {
  if (cachedSaveInstitutionAction) return cachedSaveInstitutionAction;
  const webRequire = createRequire(
    new URL("../../apps/web/package.json", import.meta.url),
  );
  vi.doMock(webRequire.resolve("next/headers"), () => ({
    headers: async () => nextContext.headers,
  }));
  vi.doMock(webRequire.resolve("next/cache"), () => ({
    revalidatePath: () => undefined,
  }));
  vi.doMock(webRequire.resolve("next/navigation"), () => ({
    redirect: (url: string) => {
      throw new RedirectSignal(url);
    },
    forbidden: () => {
      throw new ForbiddenSignal();
    },
  }));
  const mod = await import(
    "../../apps/web/src/app/equipo/instituciones/actions.ts"
  );
  cachedSaveInstitutionAction = mod.saveInstitutionEntry;
  return cachedSaveInstitutionAction;
}

async function countStudyPlansAndAudits() {
  const [plans, audits] = await Promise.all([
    sql().query<{ total: number }>(
      "SELECT count(*)::int AS total FROM institutions.study_plan",
    ),
    sql().query<{ total: number }>(
      "SELECT count(*)::int AS total FROM audit.event WHERE subject_type = 'study_plan'",
    ),
  ]);
  return {
    plans: plans.rows[0]?.total ?? 0,
    audits: audits.rows[0]?.total ?? 0,
  };
}

async function expectInvalidStudyPlan(input: object) {
  const before = await countStudyPlansAndAudits();
  const result = await saveEntry("studyPlan", null, input, teamActor);
  expect(result).toEqual({ ok: false, error: "invalid" });
  expect(await countStudyPlansAndAudits()).toEqual(before);
}

let sharedInstitutionId: string;
let sharedDegreeId: string;

beforeAll(async () => {
  const seeded = await seedDegreeScope("BASE");
  sharedInstitutionId = seeded.institutionId;
  sharedDegreeId = seeded.degreeId;
});

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("studyPlan validity precision by exact days or academic year (I1-14, #456, D38)", () => {
  describe("day-based validity preservation and boundary checks", () => {
    it("accepts open-ended, bounded and single-day inclusive ranges while preserving historical quotes literally", async () => {
      const openQuote =
        "Boletín histórico ficticio sin mención literal de versión ni curso.";
      const openId = await saveRequired("studyPlan", {
        degreeId: sharedDegreeId,
        code: "DAY-OPEN",
        validFrom: "2024-09-01",
        sourceUrl: "https://plan-validity.example.test/day/open",
        sourceQuote: openQuote,
      });

      const boundedId = await saveRequired("studyPlan", {
        degreeId: sharedDegreeId,
        code: "DAY-BOUNDED",
        validFrom: "2024-09-01",
        validUntil: "2028-08-31",
        sourceUrl: "https://plan-validity.example.test/day/bounded",
        sourceQuote: "Acuerdo ficticio con intervalo acotado.",
      });

      const sameDayId = await saveRequired("studyPlan", {
        degreeId: sharedDegreeId,
        code: "DAY-SINGLE",
        validFrom: "2026-09-01",
        validUntil: "2026-09-01",
        sourceUrl: "https://plan-validity.example.test/day/single",
        sourceQuote: "Vigencia inclusiva de un único día ficticio.",
      });

      expect(await fetchRawPlan(openId)).toMatchObject({
        id: openId,
        code: "DAY-OPEN",
        valid_from: "2024-09-01",
        valid_until: null,
        valid_academic_year: null,
        source_quote: openQuote,
      });
      expect(await fetchRawPlan(boundedId)).toMatchObject({
        id: boundedId,
        code: "DAY-BOUNDED",
        valid_from: "2024-09-01",
        valid_until: "2028-08-31",
        valid_academic_year: null,
      });
      expect(await fetchRawPlan(sameDayId)).toMatchObject({
        id: sameDayId,
        code: "DAY-SINGLE",
        valid_from: "2026-09-01",
        valid_until: "2026-09-01",
        valid_academic_year: null,
      });
    });

    it.each([
      [
        "validUntil earlier than validFrom",
        { validFrom: "2026-09-01", validUntil: "2026-08-31" },
      ],
      [
        "impossible calendar date Feb 30",
        { validFrom: "2026-02-30", validUntil: null },
      ],
      ["non-leap Feb 29", { validFrom: "2025-02-29", validUntil: null }],
      [
        "impossible calendar date Apr 31 in validUntil",
        { validFrom: "2026-04-01", validUntil: "2026-04-31" },
      ],
      ["month 13", { validFrom: "2026-13-01", validUntil: null }],
      ["malformed date text", { validFrom: "2026/09/01", validUntil: null }],
      [
        "validUntil alone without validFrom or validAcademicYear",
        { validFrom: null, validUntil: "2027-06-30" },
      ],
      ["neither dates nor academic year (omitted)", {}],
      [
        "neither dates nor academic year (nulls)",
        { validFrom: null, validUntil: null, validAcademicYear: null },
      ],
      [
        "neither dates nor academic year (blanks)",
        { validFrom: "   ", validUntil: "   ", validAcademicYear: "   " },
      ],
    ])("rejects invalid day-based validity: %s", async (_label, validity) => {
      await expectInvalidStudyPlan({
        degreeId: sharedDegreeId,
        code: "DAY-INVALID",
        ...baseSource,
        ...validity,
      });
    });
  });

  describe("academic-year-only validity, literal quote matching and strict rejections", () => {
    it.each([
      [
        "hyphen with 2-digit end year",
        "PLAN-HY2",
        "2026-27",
        "Plan PLAN-HY2 aplicable durante el curso 2026-27 según ficha sintética.",
      ],
      [
        "hyphen with 4-digit end year",
        "PLAN-HY4",
        "2026-27",
        "Plan PLAN-HY4 aplicable durante el curso 2026-2027 según ficha sintética.",
      ],
      [
        "slash with 2-digit end year",
        "PLAN-SL2",
        "2026-27",
        "Plan PLAN-SL2 aplicable durante el curso 2026/27 según ficha sintética.",
      ],
      [
        "slash with 4-digit end year",
        "PLAN-SL4",
        "2026-27",
        "Plan PLAN-SL4 aplicable durante el curso 2026/2027 según ficha sintética.",
      ],
      [
        "century rollover with 4-digit end year",
        "P99",
        "1999-00",
        "Resolución ficticia del plan (P99) para el curso 1999/2000.",
      ],
      [
        "version code containing literal regex metacharacters",
        "PLAN.841+A",
        "2026-27",
        "Oferta oficial del plan PLAN.841+A vigente en el curso 2026-27.",
      ],
    ])(
      "accepts academic-year plan with %s, preserves literal quote and infers neither dates nor cohort",
      async (_label, code, validAcademicYear, sourceQuote) => {
        const { rows: cohortsBefore } = await sql().query<{ total: number }>(
          "SELECT count(*)::int AS total FROM institutions.plan_cohort",
        );

        const sourceUrl = `https://plan-validity.example.test/year/${encodeURIComponent(code)}`;
        const planId = await saveRequired("studyPlan", {
          degreeId: sharedDegreeId,
          code,
          validAcademicYear,
          sourceUrl,
          sourceQuote,
        });

        const persisted = await fetchRawPlan(planId);
        expect(persisted).toEqual({
          id: planId,
          degree_id: sharedDegreeId,
          code,
          valid_from: null,
          valid_until: null,
          valid_academic_year: validAcademicYear,
          previous_id: null,
          source_url: sourceUrl,
          source_quote: sourceQuote,
        });

        const { rows: cohortsAfter } = await sql().query<{ total: number }>(
          "SELECT count(*)::int AS total FROM institutions.plan_cohort",
        );
        expect(cohortsAfter[0]?.total).toBe(cohortsBefore[0]?.total);
      },
    );

    it.each([
      [
        "mix of validFrom and validAcademicYear",
        {
          code: "MIX-1",
          validFrom: "2026-09-01",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan MIX-1 en curso 2026-27.",
        },
      ],
      [
        "mix of validUntil and validAcademicYear",
        {
          code: "MIX-2",
          validUntil: "2027-06-30",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan MIX-2 en curso 2026-27.",
        },
      ],
      [
        "mix of validFrom, validUntil and validAcademicYear",
        {
          code: "MIX-3",
          validFrom: "2026-09-01",
          validUntil: "2027-06-30",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan MIX-3 en curso 2026-27.",
        },
      ],
      [
        "non-consecutive academic year (gap +2)",
        {
          code: "YR-1",
          validAcademicYear: "2026-28",
          sourceQuote: "Plan YR-1 en curso 2026-28.",
        },
      ],
      [
        "non-consecutive academic year (same year)",
        {
          code: "YR-2",
          validAcademicYear: "2026-26",
          sourceQuote: "Plan YR-2 en curso 2026-26.",
        },
      ],
      [
        "non-consecutive academic year (backwards)",
        {
          code: "YR-3",
          validAcademicYear: "2026-25",
          sourceQuote: "Plan YR-3 en curso 2026-25.",
        },
      ],
      [
        "century rollover mismatch (1999-01)",
        {
          code: "YR-4",
          validAcademicYear: "1999-01",
          sourceQuote: "Plan YR-4 en curso 1999-01.",
        },
      ],
      [
        "year zero 0000-01",
        {
          code: "YR-5",
          validAcademicYear: "0000-01",
          sourceQuote: "Plan YR-5 en curso 0000-01.",
        },
      ],
      [
        "slash separator in validAcademicYear field",
        {
          code: "YR-6",
          validAcademicYear: "2026/27",
          sourceQuote: "Plan YR-6 en curso 2026/27.",
        },
      ],
      [
        "4-digit end year in validAcademicYear field",
        {
          code: "YR-7",
          validAcademicYear: "2026-2027",
          sourceQuote: "Plan YR-7 en curso 2026-2027.",
        },
      ],
      [
        "spaces inside validAcademicYear",
        {
          code: "YR-8",
          validAcademicYear: "2026 - 27",
          sourceQuote: "Plan YR-8 en curso 2026-27.",
        },
      ],
      [
        "invisible zero-width space inside validAcademicYear",
        {
          code: "YR-9",
          validAcademicYear: "2026-\u200b27",
          sourceQuote: "Plan YR-9 en curso 2026-27.",
        },
      ],
      [
        "leading invisible zero-width space in validAcademicYear",
        {
          code: "YR-10",
          validAcademicYear: "\u200b2026-27",
          sourceQuote: "Plan YR-10 en curso 2026-27.",
        },
      ],
      [
        "missing version code in quote",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Resolución sintética del grado para el curso 2026-27.",
        },
      ],
      [
        "missing academic year in quote",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Resolución sintética del plan 841 sin curso.",
        },
      ],
      [
        "code only appears as suffix of a longer number",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan 1841 vigente en el curso 2026-27.",
        },
      ],
      [
        "code only appears as prefix of a longer number",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan 8410 vigente en el curso 2026-27.",
        },
      ],
      [
        "code embedded inside alphanumeric token",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan A841B vigente en el curso 2026-27.",
        },
      ],
      [
        "code only appears inside compound hyphenated code (prefix)",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan 841-A vigente en el curso 2026-27.",
        },
      ],
      [
        "code only appears inside compound hyphenated code (suffix)",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan PLAN-841 vigente en el curso 2026-27.",
        },
      ],
      [
        "regex metacharacter dot must not match arbitrary character",
        {
          code: "PLAN.841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan PLANX841 vigente en el curso 2026-27.",
        },
      ],
      [
        "different academic year in quote",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan 841 vigente en el curso 2025-26.",
        },
      ],
      [
        "non-consecutive 4-digit year in quote",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan 841 vigente en el curso 2026-2028.",
        },
      ],
      [
        "wrong century 4-digit end year in quote (2026/2127)",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan 841 vigente en el curso 2026/2127.",
        },
      ],
      [
        "wrong century on rollover in quote (1999-1900 for 1999-00)",
        {
          code: "P99",
          validAcademicYear: "1999-00",
          sourceQuote: "Plan P99 vigente en el curso 1999-1900.",
        },
      ],
      [
        "academic year with trailing extra digit in quote",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan 841 vigente en el curso 2026-270.",
        },
      ],
      [
        "academic year with leading extra digit in quote",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan 841 vigente en el curso 12026-27.",
        },
      ],
      [
        "partial single year only in quote",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan 841 vigente en 2026.",
        },
      ],
      [
        "invisible character splitting code inside quote",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan 7\u200b71 vigente en el curso 2026-27.",
        },
      ],
      [
        "invisible character splitting year inside quote",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan 841 vigente en el curso 2026-\u200b27.",
        },
      ],
      [
        "empty version code",
        {
          code: "",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan vigente en 2026-27.",
        },
      ],
      [
        "whitespace-only version code",
        {
          code: "   ",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan   vigente en 2026-27.",
        },
      ],
      [
        "invisible-only version code (ZWSP)",
        {
          code: "\u200b",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan \u200b vigente en 2026-27.",
        },
      ],
      [
        "invisible-only version code (NBSP + BOM)",
        {
          code: "\u00a0\ufeff",
          validAcademicYear: "2026-27",
          sourceQuote: "Plan \u00a0\ufeff vigente en 2026-27.",
        },
      ],
      [
        "empty sourceQuote",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: "",
        },
      ],
      [
        "whitespace and invisible-only sourceQuote",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceQuote: " \t\n\u00a0\u200b\ufeff",
        },
      ],
      [
        "non-HTTP(S) URL (ftp)",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceUrl: "ftp://plan-validity.example.test/plan",
          sourceQuote: "Plan 841 vigente en el curso 2026-27.",
        },
      ],
      [
        "javascript URL",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceUrl: "javascript:alert(1)",
          sourceQuote: "Plan 841 vigente en el curso 2026-27.",
        },
      ],
      [
        "URL with embedded credentials",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceUrl: "https://user:secret@plan-validity.example.test/plan",
          sourceQuote: "Plan 841 vigente en el curso 2026-27.",
        },
      ],
      [
        "URL with empty host",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceUrl: "https:///plan",
          sourceQuote: "Plan 841 vigente en el curso 2026-27.",
        },
      ],
      [
        "URL with out-of-range port",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceUrl: "https://plan-validity.example.test:65536/plan",
          sourceQuote: "Plan 841 vigente en el curso 2026-27.",
        },
      ],
      [
        "URL with spaces",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceUrl: "https://plan-validity.example.test/plan 2026",
          sourceQuote: "Plan 841 vigente en el curso 2026-27.",
        },
      ],
      [
        "URL with backslash",
        {
          code: "841",
          validAcademicYear: "2026-27",
          sourceUrl: "https://plan-validity.example.test\\plan",
          sourceQuote: "Plan 841 vigente en el curso 2026-27.",
        },
      ],
    ])("rejects invalid academic-year plan: %s", async (_label, override) => {
      await expectInvalidStudyPlan({
        degreeId: sharedDegreeId,
        sourceUrl: "https://plan-validity.example.test/official/plan",
        ...override,
      });
    });

    it.each([
      ["invisible-only code (ZWSP)", { code: "\u200b" }],
      ["invisible-only quote (ZWSP)", { sourceQuote: "\u200b\u2060" }],
      ["invisible-only quote (NBSP + BOM)", { sourceQuote: "\u00a0\ufeff" }],
      [
        "URL with backslash",
        { sourceUrl: "https://plan-validity.example.test\\day" },
      ],
      [
        "URL with credentials",
        { sourceUrl: "https://user@plan-validity.example.test/day" },
      ],
    ])(
      "rejects invalid evidence/code on day-based plan: %s",
      async (_label, override) => {
        await expectInvalidStudyPlan({
          degreeId: sharedDegreeId,
          code: "DAY-EVID",
          validFrom: "2026-09-01",
          ...baseSource,
          ...override,
        });
      },
    );
  });

  describe("successor versioning, historical preservation, concurrency and read queries", () => {
    it("registers successors across day and academic-year precision, preserves predecessors and cohorts, and allows a single concurrent winner", async () => {
      const { institutionId, degreeId } = await seedDegreeScope("CHAIN");

      const v1Url = "https://plan-validity.example.test/chain/v1";
      const v1Quote = "Plan histórico inicial por día exacto sin curso.";
      const v1Id = await saveRequired("studyPlan", {
        degreeId,
        code: "CHAIN-841",
        validFrom: "2024-09-01",
        sourceUrl: v1Url,
        sourceQuote: v1Quote,
      });

      const cohortOnV1 = await saveRequired("planCohort", {
        studyPlanId: v1Id,
        academicYear: "2024-25",
        sourceUrl: "https://plan-validity.example.test/chain/cohort-v1",
        sourceQuote: "Cohorte sintética ligada a la versión inicial.",
      });

      const v2Url = "https://plan-validity.example.test/chain/v2";
      const v2Quote = "Versión CHAIN-841 vigente en el curso 2026/27.";
      const v2Id = await saveRequired(
        "studyPlan",
        {
          degreeId,
          code: "CHAIN-841",
          validAcademicYear: "2026-27",
          sourceUrl: v2Url,
          sourceQuote: v2Quote,
        },
        v1Id,
      );

      expect(v2Id).not.toBe(v1Id);
      expect(await fetchRawPlan(v1Id)).toEqual({
        id: v1Id,
        degree_id: degreeId,
        code: "CHAIN-841",
        valid_from: "2024-09-01",
        valid_until: null,
        valid_academic_year: null,
        previous_id: null,
        source_url: v1Url,
        source_quote: v1Quote,
      });
      expect(await fetchRawPlan(v2Id)).toEqual({
        id: v2Id,
        degree_id: degreeId,
        code: "CHAIN-841",
        valid_from: null,
        valid_until: null,
        valid_academic_year: "2026-27",
        previous_id: v1Id,
        source_url: v2Url,
        source_quote: v2Quote,
      });
      expect(await listEntries("planCohort")).toContainEqual(
        expect.objectContaining({ id: cohortOnV1, studyPlanId: v1Id }),
      );

      const cohortOnV2 = await saveRequired("planCohort", {
        studyPlanId: v2Id,
        academicYear: "2026-27",
        sourceUrl: "https://plan-validity.example.test/chain/cohort-v2",
        sourceQuote: "Cohorte sintética ligada al sucesor por curso.",
      });

      const standaloneDayId = await saveRequired("studyPlan", {
        degreeId,
        code: "CHAIN-DAY-HEAD",
        validFrom: "2025-09-01",
        validUntil: "2029-08-31",
        sourceUrl: "https://plan-validity.example.test/chain/day-head",
        sourceQuote: "Segundo plan vigente por días.",
      });

      // Team listing keeps every historical and current version with exact nulls.
      const allPlans = await listEntries("studyPlan");
      expect(allPlans).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: v1Id,
            code: "CHAIN-841",
            validFrom: "2024-09-01",
            validUntil: null,
            validAcademicYear: null,
            previousId: null,
          }),
          expect.objectContaining({
            id: v2Id,
            code: "CHAIN-841",
            validFrom: null,
            validUntil: null,
            validAcademicYear: "2026-27",
            previousId: v1Id,
          }),
          expect.objectContaining({
            id: standaloneDayId,
            code: "CHAIN-DAY-HEAD",
            validFrom: "2025-09-01",
            validUntil: "2029-08-31",
            validAcademicYear: null,
          }),
        ]),
      );

      // Version labels include historical and current rows and expose validAcademicYear + nullable validFrom.
      const labels = await listStudyPlanLabels(institutionId);
      expect(labels).toHaveLength(3);
      expect(labels).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: v1Id,
            code: "CHAIN-841",
            validFrom: "2024-09-01",
            validAcademicYear: null,
            institutionId,
          }),
          expect.objectContaining({
            id: v2Id,
            code: "CHAIN-841",
            validFrom: null,
            validAcademicYear: "2026-27",
            institutionId,
          }),
          expect.objectContaining({
            id: standaloneDayId,
            code: "CHAIN-DAY-HEAD",
            validFrom: "2025-09-01",
            validAcademicYear: null,
            institutionId,
          }),
        ]),
      );

      // Current-head queries exclude superseded v1 and keep both day and academic-year heads.
      const publicDegree = await getPublicDegree(institutionId, degreeId);
      expect(publicDegree?.plans).toEqual([
        { id: v2Id, code: "CHAIN-841" },
        { id: standaloneDayId, code: "CHAIN-DAY-HEAD" },
      ]);

      const currentIds = await listCurrentStudyPlanIdsForDegree(
        institutionId,
        degreeId,
      );
      expect(currentIds).toEqual([v2Id, standaloneDayId]);
      expect(currentIds).not.toContain(v1Id);

      // Academic selection resolves historical plan, academic-year head and cohorts accurately.
      expect(
        await resolveAcademicSelection({
          institutionId,
          degreeId,
          studyPlanId: v2Id,
          planCohortId: null,
        }),
      ).toEqual({
        valid: true,
        institutionId,
        degreeId,
        studyPlanId: v2Id,
        planCohortId: null,
      });
      expect(
        await resolveAcademicSelection({
          institutionId,
          degreeId,
          studyPlanId: null,
          planCohortId: cohortOnV1,
        }),
      ).toEqual({
        valid: true,
        institutionId,
        degreeId,
        studyPlanId: v1Id,
        planCohortId: cohortOnV1,
      });
      expect(
        await resolveAcademicSelection({
          institutionId,
          degreeId,
          studyPlanId: null,
          planCohortId: cohortOnV2,
        }),
      ).toEqual({
        valid: true,
        institutionId,
        degreeId,
        studyPlanId: v2Id,
        planCohortId: cohortOnV2,
      });
      expect(
        await resolveAcademicSelection({
          institutionId,
          degreeId,
          studyPlanId: v1Id,
          planCohortId: cohortOnV2,
        }),
      ).toEqual({ valid: false });
      expect(
        await resolveAcademicSelection({
          institutionId: sharedInstitutionId,
          degreeId,
          studyPlanId: v2Id,
          planCohortId: null,
        }),
      ).toEqual({ valid: false });

      // Simultaneous competing successors on the same head must yield exactly one winner and one conflict.
      const [firstRace, secondRace] = await Promise.all([
        saveEntry(
          "studyPlan",
          v2Id,
          {
            degreeId,
            code: "CHAIN-841",
            validAcademicYear: "2027-28",
            sourceUrl: "https://plan-validity.example.test/chain/race-a",
            sourceQuote: "Plan CHAIN-841 vigente en el curso 2027-28 (rama A).",
          },
          teamActor,
        ),
        saveEntry(
          "studyPlan",
          v2Id,
          {
            degreeId,
            code: "CHAIN-841",
            validFrom: "2027-09-01",
            validUntil: "2028-08-31",
            sourceUrl: "https://plan-validity.example.test/chain/race-b",
            sourceQuote: "Vigencia por días en rama B.",
          },
          teamActor,
        ),
      ]);

      const winners = [firstRace, secondRace].filter((res) => res.ok);
      const losers = [firstRace, secondRace].filter((res) => !res.ok);
      expect(winners).toHaveLength(1);
      expect(losers).toEqual([{ ok: false, error: "conflict" }]);

      const winnerId = winners[0]?.ok ? winners[0].id : "";
      const { rows: successors } = await sql().query<{ id: string }>(
        "SELECT id FROM institutions.study_plan WHERE previous_id = $1",
        [v2Id],
      );
      expect(successors).toEqual([{ id: winnerId }]);
      expect(
        await listCurrentStudyPlanIdsForDegree(institutionId, degreeId),
      ).toEqual([winnerId, standaloneDayId]);
    });
  });

  describe("pre-0020 data preservation across applying migration 0020", () => {
    const migrationsDir = resolve(process.cwd(), "packages/base/db/migrations");

    function load0004And0020Sql() {
      const journal = JSON.parse(
        readFileSync(join(migrationsDir, "meta", "_journal.json"), "utf8"),
      ) as { entries: { idx: number; tag: string }[] };
      const entry0004 = journal.entries.find(
        (entry) => entry.tag === "0004_institutions",
      );
      const entry0020 = journal.entries.find((entry) =>
        entry.tag.startsWith("0020_"),
      );
      expect(entry0004).toBeDefined();
      expect(entry0020).toBeDefined();
      if (!entry0004 || !entry0020) {
        throw new Error("missing migration 0004_institutions or 0020_*");
      }

      // Confirm no intermediate migration alters study_plan or plan_cohort
      // between 0004 and 0020 so the isolated schema matches pre-0020 DDL.
      for (const entry of journal.entries) {
        if (entry.idx > entry0004.idx && entry.idx < entry0020.idx) {
          const betweenSql = readFileSync(
            join(migrationsDir, `${entry.tag}.sql`),
            "utf8",
          );
          expect(betweenSql).not.toMatch(
            /ALTER\s+TABLE\s+"?institutions"?\."?(study_plan|plan_cohort)"?/i,
          );
        }
      }

      return {
        sql0004: readFileSync(
          join(migrationsDir, `${entry0004.tag}.sql`),
          "utf8",
        ),
        sql0020: readFileSync(
          join(migrationsDir, `${entry0020.tag}.sql`),
          "utf8",
        ),
      };
    }

    function rewriteSchemaSql(sqlText: string, schema: string): string {
      const rewritten = sqlText.replaceAll('"institutions"', `"${schema}"`);
      expect(rewritten).not.toBe(sqlText);
      expect(rewritten).not.toContain('"institutions"');
      expect(rewritten).not.toMatch(/\binstitutions\./i);
      return rewritten;
    }

    async function runStatements(client: pg.Client, sqlText: string) {
      for (const stmt of sqlText.split("--> statement-breakpoint")) {
        const trimmed = stmt.trim();
        if (trimmed) await client.query(trimmed);
      }
    }

    /**
     * Runs real 0004 -> 0020 DDL in a random temporary schema inside a
     * rolled-back transaction on ea_test only, leaving existing schemas,
     * tables, and permissions untouched.
     */
    async function withMigration0020Schema(
      run: (ctx: {
        client: pg.Client;
        schema: string;
        apply0020: () => Promise<void>;
      }) => Promise<void>,
    ) {
      const adminUrl = process.env.DATABASE_ADMIN_URL;
      if (!adminUrl || new URL(adminUrl).pathname !== "/ea_test") {
        throw new Error("migration 0020 preservation test requires ea_test");
      }

      const { sql0004, sql0020 } = load0004And0020Sql();
      const schema = `tmp_m0020_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      expect(schema).toMatch(/^tmp_m0020_[0-9a-f]{16}$/);

      const client = new pg.Client({ connectionString: adminUrl });
      await client.connect();
      let inTransaction = false;
      try {
        const { rows } = await client.query<{ db: string }>(
          "SELECT current_database() AS db",
        );
        if (rows[0]?.db !== "ea_test") {
          throw new Error(
            `migration 0020 preservation test refused database "${rows[0]?.db ?? ""}"`,
          );
        }

        await client.query("BEGIN");
        inTransaction = true;
        try {
          await runStatements(client, rewriteSchemaSql(sql0004, schema));
          await run({
            client,
            schema,
            apply0020: () =>
              runStatements(client, rewriteSchemaSql(sql0020, schema)),
          });
        } finally {
          await client.query("ROLLBACK").catch(() => {});
          inTransaction = false;
        }

        const { rows: leftover } = await client.query<{ ns: string | null }>(
          "SELECT to_regnamespace($1)::text AS ns",
          [schema],
        );
        expect(leftover).toEqual([{ ns: null }]);
      } finally {
        if (inTransaction) await client.query("ROLLBACK").catch(() => {});
        await client.end();
      }
    }

    async function seedPre0020Degree(client: pg.Client, schema: string) {
      const instId = randomUUID();
      const degId = randomUUID();
      await client.query(
        `INSERT INTO "${schema}".institution
           (id, code, name, country, website, source_url, source_quote)
         VALUES ($1, 'PRE20', 'Universidad Pre-0020', 'País', 'https://pre20.example.test',
                 'https://pre20.example.test/inst', 'Fuente institucional previa a 0020.')`,
        [instId],
      );
      await client.query(
        `INSERT INTO "${schema}".degree
           (id, institution_id, name, level, source_url, source_quote)
         VALUES ($1, $2, 'Grado Pre-0020', 'Grado',
                 'https://pre20.example.test/deg', 'Fuente titulación previa a 0020.')`,
        [degId, instId],
      );
      return { instId, degId };
    }

    async function expectInsertRejected(
      client: pg.Client,
      schema: string,
      degId: string,
      row: {
        code: string | null;
        sourceUrl: string | null;
        sourceQuote: string | null;
      },
      expectedCode: string,
    ) {
      await client.query("SAVEPOINT sp_post0020_check");
      await expect(
        client.query(
          `INSERT INTO "${schema}".study_plan
             (id, degree_id, code, valid_from, valid_until, valid_academic_year, previous_id, source_url, source_quote)
           VALUES ($1, $2, $3, '2026-09-01', NULL, NULL, NULL, $4, $5)`,
          [randomUUID(), degId, row.code, row.sourceUrl, row.sourceQuote],
        ),
      ).rejects.toMatchObject({ code: expectedCode });
      await client.query("ROLLBACK TO SAVEPOINT sp_post0020_check");
      await client.query("RELEASE SAVEPOINT sp_post0020_check");
    }

    async function assertPost0020RejectsMissingEvidence(
      client: pg.Client,
      schema: string,
      degId: string,
    ) {
      const cases: [
        {
          code: string | null;
          sourceUrl: string | null;
          sourceQuote: string | null;
        },
        string,
      ][] = [
        [
          {
            code: "POST20-NOURL",
            sourceUrl: null,
            sourceQuote: "Cita válida tras 0020.",
          },
          "23502",
        ],
        [
          {
            code: "POST20-EMPTYURL",
            sourceUrl: "",
            sourceQuote: "Cita válida tras 0020.",
          },
          "23514",
        ],
        [
          {
            code: "POST20-FTPURL",
            sourceUrl: "ftp://pre20.example.test/plan",
            sourceQuote: "Cita válida tras 0020.",
          },
          "23514",
        ],
        [
          {
            code: "POST20-NOQUOTE",
            sourceUrl: "https://pre20.example.test/post20",
            sourceQuote: null,
          },
          "23502",
        ],
        [
          {
            code: "POST20-BLANKQUOTE",
            sourceUrl: "https://pre20.example.test/post20",
            sourceQuote: "   ",
          },
          "23514",
        ],
        [
          {
            code: "POST20-INVQUOTE",
            sourceUrl: "https://pre20.example.test/post20",
            sourceQuote: "\u00a0\ufeff",
          },
          "23514",
        ],
        [
          {
            code: "   ",
            sourceUrl: "https://pre20.example.test/post20",
            sourceQuote: "Cita válida tras 0020.",
          },
          "23514",
        ],
      ];

      for (const [row, expectedCode] of cases) {
        await expectInsertRejected(client, schema, degId, row, expectedCode);
      }
    }

    it("preserves existing day-based plans, version chains, historical quotes and prior cohorts when applying migration 0020, and allows a post-0020 academic-year successor", async () => {
      await withMigration0020Schema(async ({ client, schema, apply0020 }) => {
        const { degId } = await seedPre0020Degree(client, schema);
        const v1Id = randomUUID();
        const v2Id = randomUUID();
        const cohortId = randomUUID();
        const v1Quote = "Boletín previo a 0020 sin código ni curso.";
        const v2Quote = "Revisión previa a 0020 con fecha de fin.";

        await client.query(
          `INSERT INTO "${schema}".study_plan
             (id, degree_id, code, valid_from, valid_until, previous_id, source_url, source_quote)
           VALUES ($1, $2, 'PRE-PLAN', '2023-09-01', NULL, NULL,
                   'https://pre20.example.test/v1', $3)`,
          [v1Id, degId, v1Quote],
        );
        await client.query(
          `INSERT INTO "${schema}".study_plan
             (id, degree_id, code, valid_from, valid_until, previous_id, source_url, source_quote)
           VALUES ($1, $2, 'PRE-PLAN', '2025-09-01', '2026-08-31', $3,
                   'https://pre20.example.test/v2', $4)`,
          [v2Id, degId, v1Id, v2Quote],
        );
        await client.query(
          `INSERT INTO "${schema}".plan_cohort
             (id, degree_id, study_plan_id, academic_year, source_url, source_quote)
           VALUES ($1, $2, $3, '2023-24',
                   'https://pre20.example.test/cohort', 'Cohorte previa a 0020.')`,
          [cohortId, degId, v1Id],
        );

        await apply0020();

        const { rows: plans } = await client.query<{
          id: string;
          code: string;
          valid_from: string | null;
          valid_until: string | null;
          valid_academic_year: string | null;
          previous_id: string | null;
          source_url: string;
          source_quote: string;
        }>(
          `SELECT id, code, valid_from::text AS valid_from, valid_until::text AS valid_until,
                  valid_academic_year, previous_id, source_url, source_quote
             FROM "${schema}".study_plan
            ORDER BY valid_from ASC`,
        );
        expect(plans).toEqual([
          {
            id: v1Id,
            code: "PRE-PLAN",
            valid_from: "2023-09-01",
            valid_until: null,
            valid_academic_year: null,
            previous_id: null,
            source_url: "https://pre20.example.test/v1",
            source_quote: v1Quote,
          },
          {
            id: v2Id,
            code: "PRE-PLAN",
            valid_from: "2025-09-01",
            valid_until: "2026-08-31",
            valid_academic_year: null,
            previous_id: v1Id,
            source_url: "https://pre20.example.test/v2",
            source_quote: v2Quote,
          },
        ]);

        const { rows: cohorts } = await client.query<{
          id: string;
          study_plan_id: string;
          academic_year: string;
        }>(
          `SELECT id, study_plan_id, academic_year
             FROM "${schema}".plan_cohort
            WHERE id = $1`,
          [cohortId],
        );
        expect(cohorts).toEqual([
          { id: cohortId, study_plan_id: v1Id, academic_year: "2023-24" },
        ]);

        const v3Id = randomUUID();
        await client.query(
          `INSERT INTO "${schema}".study_plan
             (id, degree_id, code, valid_from, valid_until, valid_academic_year, previous_id, source_url, source_quote)
           VALUES ($1, $2, 'PRE-PLAN', NULL, NULL, '2026-27', $3,
                   'https://pre20.example.test/v3', 'Plan PRE-PLAN vigente en el curso 2026-27.')`,
          [v3Id, degId, v2Id],
        );
        const { rows: v3Rows } = await client.query<{
          valid_from: string | null;
          valid_until: string | null;
          valid_academic_year: string | null;
          previous_id: string | null;
        }>(
          `SELECT valid_from::text AS valid_from, valid_until::text AS valid_until,
                  valid_academic_year, previous_id
             FROM "${schema}".study_plan
            WHERE id = $1`,
          [v3Id],
        );
        expect(v3Rows).toEqual([
          {
            valid_from: null,
            valid_until: null,
            valid_academic_year: "2026-27",
            previous_id: v2Id,
          },
        ]);

        await assertPost0020RejectsMissingEvidence(client, schema, degId);
      });
    });

    it("preserves legacy pre-0020 URL and quote admitted by 0004 via NOT VALID while rejecting new inserts with legacy or missing evidence", async () => {
      await withMigration0020Schema(async ({ client, schema, apply0020 }) => {
        const { degId } = await seedPre0020Degree(client, schema);
        const legacyId = randomUUID();
        const cohortId = randomUUID();
        const legacyUrl = "http://localhost/boletin";
        const legacyQuote =
          "Boletín local\u200b previo a 0020 admitido por 0004.";

        await client.query(
          `INSERT INTO "${schema}".study_plan
             (id, degree_id, code, valid_from, valid_until, previous_id, source_url, source_quote)
           VALUES ($1, $2, 'PRE-LEGACY', '2024-09-01', NULL, NULL, $3, $4)`,
          [legacyId, degId, legacyUrl, legacyQuote],
        );
        await client.query(
          `INSERT INTO "${schema}".plan_cohort
             (id, degree_id, study_plan_id, academic_year, source_url, source_quote)
           VALUES ($1, $2, $3, '2024-25',
                   'https://pre20.example.test/legacy-cohort', 'Cohorte legada previa a 0020.')`,
          [cohortId, degId, legacyId],
        );

        await apply0020();

        const { rows: preserved } = await client.query<{
          id: string;
          code: string;
          valid_from: string | null;
          valid_until: string | null;
          valid_academic_year: string | null;
          source_url: string;
          source_quote: string;
        }>(
          `SELECT id, code, valid_from::text AS valid_from, valid_until::text AS valid_until,
                  valid_academic_year, source_url, source_quote
             FROM "${schema}".study_plan
            WHERE id = $1`,
          [legacyId],
        );
        expect(preserved).toEqual([
          {
            id: legacyId,
            code: "PRE-LEGACY",
            valid_from: "2024-09-01",
            valid_until: null,
            valid_academic_year: null,
            source_url: legacyUrl,
            source_quote: legacyQuote,
          },
        ]);

        const { rows: cohorts } = await client.query<{
          id: string;
          study_plan_id: string;
          academic_year: string;
        }>(
          `SELECT id, study_plan_id, academic_year
             FROM "${schema}".plan_cohort
            WHERE id = $1`,
          [cohortId],
        );
        expect(cohorts).toEqual([
          { id: cohortId, study_plan_id: legacyId, academic_year: "2024-25" },
        ]);

        // NOT VALID preserves legacy 0004 rows while rejecting new inserts
        // with legacy URL or legacy quote under the stricter 0020 checks.
        await expectInsertRejected(
          client,
          schema,
          degId,
          {
            code: "POST20-LOCAL",
            sourceUrl: legacyUrl,
            sourceQuote: "Cita limpia tras 0020.",
          },
          "23514",
        );
        await expectInsertRejected(
          client,
          schema,
          degId,
          {
            code: "POST20-LEGACYQUOTE",
            sourceUrl: "https://pre20.example.test/post20",
            sourceQuote: legacyQuote,
          },
          "23514",
        );

        await assertPost0020RejectsMissingEvidence(client, schema, degId);
      });
    });
  });

  describe("direct PostgreSQL constraints with exact SQLSTATE checks", () => {
    const directInsertSql = `
      INSERT INTO institutions.study_plan
        (degree_id, code, valid_from, valid_until, valid_academic_year, previous_id, source_url, source_quote)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING id
    `;

    function directInsert(overrides: {
      degreeId?: string;
      code?: string | null;
      validFrom?: string | null;
      validUntil?: string | null;
      validAcademicYear?: string | null;
      previousId?: string | null;
      sourceUrl?: string | null;
      sourceQuote?: string | null;
    }) {
      const row = {
        degreeId: sharedDegreeId,
        code: "SQL-PLAN",
        validFrom: null as string | null,
        validUntil: null as string | null,
        validAcademicYear: null as string | null,
        previousId: null as string | null,
        sourceUrl: "https://plan-validity.example.test/sql-direct",
        sourceQuote: "Plan SQL-PLAN vigente en el curso 2026-27.",
        ...overrides,
      };
      return sql().query<{ id: string }>(directInsertSql, [
        row.degreeId,
        row.code,
        row.validFrom,
        row.validUntil,
        row.validAcademicYear,
        row.previousId,
        row.sourceUrl,
        row.sourceQuote,
      ]);
    }

    it("exposes nullable valid_from and valid_academic_year columns on institutions.study_plan", async () => {
      const { rows } = await sql().query<{
        column_name: string;
        is_nullable: string;
      }>(
        `SELECT column_name, is_nullable
           FROM information_schema.columns
          WHERE table_schema = 'institutions'
            AND table_name = 'study_plan'
            AND column_name IN ('valid_from', 'valid_until', 'valid_academic_year')
          ORDER BY column_name`,
      );
      expect(rows).toEqual([
        { column_name: "valid_academic_year", is_nullable: "YES" },
        { column_name: "valid_from", is_nullable: "YES" },
        { column_name: "valid_until", is_nullable: "YES" },
      ]);
    });

    it("accepts direct SQL inserts for exact day, inclusive same-day, academic year and century rollover", async () => {
      const singleDay = await directInsert({
        code: "SQL-DAY",
        validFrom: "2026-09-01",
        validUntil: "2026-09-01",
      });
      const yearOnly = await directInsert({
        code: "SQL-YEAR",
        validAcademicYear: "2026-27",
      });
      const century = await directInsert({
        code: "SQL-1999",
        validAcademicYear: "1999-00",
      });
      expect(singleDay.rows[0]?.id).toBeTruthy();
      expect(yearOnly.rows[0]?.id).toBeTruthy();
      expect(century.rows[0]?.id).toBeTruthy();
    });

    it.each([
      [
        "neither dates nor academic year",
        { validFrom: null, validUntil: null, validAcademicYear: null },
        "23514",
      ],
      [
        "validUntil without validFrom",
        { validFrom: null, validUntil: "2027-06-30", validAcademicYear: null },
        "23514",
      ],
      [
        "validUntil earlier than validFrom",
        {
          validFrom: "2026-09-01",
          validUntil: "2026-08-31",
          validAcademicYear: null,
        },
        "23514",
      ],
      [
        "mix validFrom + validAcademicYear",
        {
          validFrom: "2026-09-01",
          validUntil: null,
          validAcademicYear: "2026-27",
        },
        "23514",
      ],
      [
        "mix validUntil + validAcademicYear",
        {
          validFrom: null,
          validUntil: "2027-06-30",
          validAcademicYear: "2026-27",
        },
        "23514",
      ],
      [
        "mix validFrom + validUntil + validAcademicYear",
        {
          validFrom: "2026-09-01",
          validUntil: "2027-06-30",
          validAcademicYear: "2026-27",
        },
        "23514",
      ],
      [
        "non-consecutive academic year 2026-28",
        { validAcademicYear: "2026-28" },
        "23514",
      ],
      [
        "non-consecutive academic year 2026-26",
        { validAcademicYear: "2026-26" },
        "23514",
      ],
      [
        "slash format in valid_academic_year",
        { validAcademicYear: "2026/27" },
        "23514",
      ],
      [
        "4-digit end year in valid_academic_year",
        { validAcademicYear: "2026-2027" },
        "23514",
      ],
      ["year zero 0000-01", { validAcademicYear: "0000-01" }, "23514"],
      [
        "non-numeric text in valid_academic_year (must fail CHECK 23514, not cast 22P02)",
        { validAcademicYear: "abcd-ef" },
        "23514",
      ],
      ["empty valid_academic_year", { validAcademicYear: "" }, "23514"],
      [
        "invisible character in valid_academic_year",
        { validAcademicYear: "\u200b2026-27" },
        "23514",
      ],
      [
        "impossible calendar date 2026-02-30",
        { validFrom: "2026-02-30" },
        "22008",
      ],
      ["null code", { validFrom: "2026-09-01", code: null }, "23502"],
      ["blank code", { validFrom: "2026-09-01", code: "   " }, "23514"],
      [
        "invisible-only code (NBSP + BOM)",
        { validFrom: "2026-09-01", code: "\u00a0\ufeff" },
        "23514",
      ],
      [
        "null source_url",
        { validFrom: "2026-09-01", sourceUrl: null },
        "23502",
      ],
      [
        "non-HTTP(S) source_url",
        {
          validFrom: "2026-09-01",
          sourceUrl: "ftp://plan-validity.example.test/plan",
        },
        "23514",
      ],
      [
        "credentials in source_url",
        {
          validFrom: "2026-09-01",
          sourceUrl: "https://user@plan-validity.example.test/plan",
        },
        "23514",
      ],
      [
        "space in source_url",
        {
          validFrom: "2026-09-01",
          sourceUrl: "https://plan-validity.example.test/my plan",
        },
        "23514",
      ],
      [
        "backslash in source_url",
        {
          validFrom: "2026-09-01",
          sourceUrl: "https://plan-validity.example.test\\plan",
        },
        "23514",
      ],
      [
        "null source_quote",
        { validFrom: "2026-09-01", sourceQuote: null },
        "23502",
      ],
      [
        "blank source_quote",
        { validFrom: "2026-09-01", sourceQuote: " \t\n" },
        "23514",
      ],
      [
        "invisible-only source_quote (NBSP + BOM)",
        { validFrom: "2026-09-01", sourceQuote: "\u00a0\ufeff" },
        "23514",
      ],
    ])(
      "rejects direct SQL insert ($0) with exact SQLSTATE $2",
      async (_label, override, expectedCode) => {
        await expect(directInsert(override)).rejects.toMatchObject({
          code: expectedCode,
        });
      },
    );

    it("enforces unique previous_id (23505) and same-degree FK on previous_id (23503) in PostgreSQL", async () => {
      const otherScope = await seedDegreeScope("FK-OTHER");
      const uniqueBaseRes = await directInsert({
        code: "SQL-PREV-BASE",
        validAcademicYear: "2026-27",
      });
      const uniqueBaseId = uniqueBaseRes.rows[0]?.id;
      if (!uniqueBaseId) throw new Error("expected unique base row id");

      const fkBaseRes = await directInsert({
        code: "SQL-PREV-FK-BASE",
        validAcademicYear: "2026-27",
      });
      const fkBaseId = fkBaseRes.rows[0]?.id;
      if (!fkBaseId) throw new Error("expected fk base row id");

      await directInsert({
        code: "SQL-PREV-NEXT",
        validAcademicYear: "2027-28",
        previousId: uniqueBaseId,
      });

      await expect(
        directInsert({
          code: "SQL-PREV-DUP",
          validAcademicYear: "2028-29",
          previousId: uniqueBaseId,
        }),
      ).rejects.toMatchObject({ code: "23505" });

      // Use a free base row with no successor so the composite FK triggers
      // 23503 directly without hitting study_plan_previous_id_unique (23505).
      await expect(
        directInsert({
          degreeId: otherScope.degreeId,
          code: "SQL-PREV-CROSS",
          validAcademicYear: "2027-28",
          previousId: fkBaseId,
        }),
      ).rejects.toMatchObject({ code: "23503" });
    });
  });

  describe("ea_app database privileges and web saveInstitutionEntry authorization", () => {
    it("allows ea_app to SELECT and insert study plans via registry while denying UPDATE on every column and DELETE", async () => {
      const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await app.connect();
      try {
        expect((await app.query("SELECT current_user AS login")).rows).toEqual([
          { login: "ea_app" },
        ]);

        const selectRes = await app.query(
          `SELECT id, degree_id, code, valid_from, valid_until, valid_academic_year,
                  previous_id, source_url, source_quote
             FROM institutions.study_plan
            LIMIT 1`,
        );
        expect(selectRes.rows.length).toBeGreaterThanOrEqual(1);

        for (const column of [
          "id",
          "degree_id",
          "code",
          "valid_from",
          "valid_until",
          "valid_academic_year",
          "previous_id",
          "source_url",
          "source_quote",
        ]) {
          await expect(
            app.query(
              `UPDATE institutions.study_plan SET ${column} = ${column} WHERE false`,
            ),
          ).rejects.toMatchObject({ code: "42501" });
        }

        await expect(
          app.query("DELETE FROM institutions.study_plan WHERE false"),
        ).rejects.toMatchObject({ code: "42501" });
      } finally {
        await app.end();
      }
    });

    it("denies visitor, student, institution-scoped team with MFA, global team without MFA and revoked team with MFA in saveInstitutionEntry without leaving rows or audits", async () => {
      const { institutionId, degreeId } = await seedDegreeScope("AUTH-DENY");
      const saveInstitutionEntry = await loadSaveInstitutionAction();

      const validDayForm = () =>
        buildFormData({
          degreeId,
          code: "WEB-DENY-DAY",
          validFrom: "2026-09-01",
          sourceUrl: "https://plan-validity.example.test/web/deny-day",
          sourceQuote: "Intento denegado por día desde acción web ficticia.",
        });

      const validYearForm = () =>
        buildFormData({
          degreeId,
          code: "WEB-DENY-YR",
          validAcademicYear: "2026-27",
          sourceUrl: "https://plan-validity.example.test/web/deny-year",
          sourceQuote: "Plan WEB-DENY-YR vigente en el curso 2026/2027.",
        });

      const expectDeniedBothForms = async (
        headers: Headers,
        expected: { redirectUrl: string } | "forbidden",
      ) => {
        const before = await countStudyPlansAndAudits();
        nextContext.headers = headers;
        for (const form of [validDayForm(), validYearForm()]) {
          const call = saveInstitutionEntry("studyPlan", null, null, form);
          if (expected === "forbidden") {
            await expect(call).rejects.toBeInstanceOf(ForbiddenSignal);
          } else {
            await expect(call).rejects.toMatchObject({
              url: expected.redirectUrl,
            });
          }
        }
        expect(await countStudyPlansAndAudits()).toEqual(before);
      };

      // 1. Visitor (unauthenticated) -> redirect to sign-in.
      await expectDeniedBothForms(new Headers(), {
        redirectUrl: "/entrar?siguiente=%2Fequipo%2Finstituciones",
      });

      // 2. Verified student -> forbidden.
      const student = await signUpVerified();
      await expectDeniedBothForms(
        await signInHeaders(student.email),
        "forbidden",
      );

      // 3. Institution-scoped team member WITH MFA -> forbidden (action is global).
      const scopedTeam = await signUpVerified();
      await sql().query(
        `INSERT INTO identity.membership
           (user_id, role, scope_type, scope_id, valid_from)
         VALUES ($1, 'team', 'institution', $2, now() - interval '1 hour')`,
        [scopedTeam.userId, institutionId],
      );
      const scopedMfa = await enableAndVerifyTotp(
        await signInHeaders(scopedTeam.email),
      );
      await expectDeniedBothForms(scopedMfa.headers, "forbidden");

      // 4. Global team member WITHOUT MFA -> redirect to security/2FA setup.
      const teamNoMfa = await signUpVerified();
      await grantTeamRole({ email: teamNoMfa.email });
      await expectDeniedBothForms(await signInHeaders(teamNoMfa.email), {
        redirectUrl: "/cuenta/seguridad?motivo=equipo",
      });

      // 5. Revoked global team member WITH MFA -> forbidden.
      const revokedTeam = await signUpVerified();
      await grantTeamRole({ email: revokedTeam.email });
      const revokedMfa = await enableAndVerifyTotp(
        await signInHeaders(revokedTeam.email),
      );
      await revokeTeamRole({ email: revokedTeam.email });
      await expectDeniedBothForms(revokedMfa.headers, "forbidden");
    });

    it("allows global team member with MFA in saveInstitutionEntry to create day-based and academic-year plans and rejects mixed forms", async () => {
      const { degreeId } = await seedDegreeScope("AUTH-ALLOW");
      const saveInstitutionEntry = await loadSaveInstitutionAction();

      const globalTeam = await signUpVerified();
      await grantTeamRole({ email: globalTeam.email });
      const globalInitial = await signInHeaders(globalTeam.email);
      const globalMfa = await enableAndVerifyTotp(globalInitial);
      nextContext.headers = globalMfa.headers;

      const dayForm = buildFormData({
        degreeId,
        code: "WEB-DAY-1",
        validFrom: "2026-09-01",
        validUntil: "2027-08-31",
        sourceUrl: "https://plan-validity.example.test/web/day",
        sourceQuote: "Vigencia por días desde acción web ficticia.",
      });
      await expect(
        saveInstitutionEntry("studyPlan", null, null, dayForm),
      ).rejects.toMatchObject({
        url: "/equipo/instituciones/planes?guardado=1",
      });

      const { rows: savedDayRows } = await sql().query<{
        id: string;
        valid_from: string | null;
        valid_until: string | null;
      }>(
        `SELECT id, valid_from::text AS valid_from, valid_until::text AS valid_until
           FROM institutions.study_plan
          WHERE degree_id = $1 AND code = 'WEB-DAY-1'`,
        [degreeId],
      );
      expect(savedDayRows).toEqual([
        {
          id: expect.any(String),
          valid_from: "2026-09-01",
          valid_until: "2027-08-31",
        },
      ]);

      const beforeMixed = await countStudyPlansAndAudits();
      const mixedForm = buildFormData({
        degreeId,
        code: "WEB-MIX-2034",
        validFrom: "2026-09-01",
        validAcademicYear: "2026-27",
        sourceUrl: "https://plan-validity.example.test/web/mixed",
        sourceQuote: "Plan WEB-MIX-2034 vigente para el curso 2026-27.",
      });
      const mixedResult = await saveInstitutionEntry(
        "studyPlan",
        null,
        null,
        mixedForm,
      );
      expect(mixedResult).toEqual({ ok: false, error: "invalid" });
      expect(await countStudyPlansAndAudits()).toEqual(beforeMixed);

      const yearForm = buildFormData({
        degreeId,
        code: "WEB-YR-2034",
        validAcademicYear: "2026-27",
        sourceUrl: "https://plan-validity.example.test/web/year",
        sourceQuote: "Plan WEB-YR-2034 vigente para el curso 2026/2027.",
      });
      await expect(
        saveInstitutionEntry("studyPlan", null, null, yearForm),
      ).rejects.toMatchObject({
        url: "/equipo/instituciones/planes?guardado=1",
      });

      const { rows: savedYearRows } = await sql().query<{
        id: string;
        valid_from: string | null;
        valid_until: string | null;
        valid_academic_year: string | null;
        source_quote: string;
      }>(
        `SELECT id,
                valid_from::text AS valid_from,
                valid_until::text AS valid_until,
                valid_academic_year,
                source_quote
           FROM institutions.study_plan
          WHERE degree_id = $1 AND code = 'WEB-YR-2034'`,
        [degreeId],
      );
      expect(savedYearRows).toEqual([
        {
          id: expect.any(String),
          valid_from: null,
          valid_until: null,
          valid_academic_year: "2026-27",
          source_quote: "Plan WEB-YR-2034 vigente para el curso 2026/2027.",
        },
      ]);

      const yearPlanId = savedYearRows[0]?.id;
      const { rows: yearAudit } = await sql().query<{
        action: string;
        actor_user_id: string;
      }>(
        `SELECT action, actor_user_id
           FROM audit.event
          WHERE subject_type = 'study_plan' AND subject_id = $1`,
        [yearPlanId],
      );
      expect(yearAudit).toEqual([
        { action: "institutions.created", actor_user_id: globalTeam.userId },
      ]);
    });
  });
});
