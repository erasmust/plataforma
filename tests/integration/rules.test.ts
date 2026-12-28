import { randomUUID } from "node:crypto";
import { listRules, saveEntry, saveRule } from "@ea/institutions";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeSql, sql } from "./helpers.ts";

const source = {
  sourceUrl: "https://example.test/rules#section",
  sourceQuote: "Fragmento ficticio de una norma.",
};
const actor = "synthetic-team-id";
const input = {
  ...source,
  type: "minimum_load",
  params: { mode: "fraction", numerator: "2", denominator: "3" },
  status: "published",
  validFrom: "2030-09-01",
  validUntil: "2031-06-30",
};
let institutionId: string;
let otherInstitution: string;
let centreId: string;
let otherCentre: string;
let degreeId: string;
let studyPlanId: string;
let otherPlan: string;

async function idOf(result: ReturnType<typeof saveRule>) {
  const saved = await result;
  if (!saved.ok) throw new Error(saved.error);
  return saved.id;
}

beforeAll(async () => {
  const institution = {
    ...source,
    code: "RULE-TEST",
    name: "Institución ficticia",
    website: "https://example.test",
    country: "País ficticio",
  };
  institutionId = await idOf(
    saveEntry("institution", null, institution, actor),
  );
  otherInstitution = await idOf(
    saveEntry(
      "institution",
      null,
      { ...institution, code: "RULE-TEST-OTHER" },
      actor,
    ),
  );
  centreId = await idOf(
    saveEntry(
      "centre",
      null,
      { ...source, institutionId, name: "Centro de prueba A" },
      actor,
    ),
  );
  otherCentre = await idOf(
    saveEntry(
      "centre",
      null,
      { ...source, institutionId, name: "Centro de prueba B" },
      actor,
    ),
  );
  const degree = {
    ...source,
    institutionId,
    centreId,
    level: "Nivel de prueba",
    name: "Titulación de prueba A",
  };
  degreeId = await idOf(saveEntry("degree", null, degree, actor));
  const otherDegree = await idOf(
    saveEntry(
      "degree",
      null,
      { ...degree, name: "Titulación de prueba B" },
      actor,
    ),
  );
  const plan = { ...source, code: "RULE-PLAN", validFrom: "2030-09-01" };
  studyPlanId = await idOf(
    saveEntry("studyPlan", null, { ...plan, degreeId }, actor),
  );
  otherPlan = await idOf(
    saveEntry("studyPlan", null, { ...plan, degreeId: otherDegree }, actor),
  );
});

afterAll(closeSql);

const directInsert = `
  INSERT INTO institutions.rule
    (institution_id, centre_id, degree_id, study_plan_id, previous_id, source_url, source_quote,
     type, params, status, valid_from, valid_until)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
  RETURNING id
`;

function direct(
  overrides: {
    institutionId?: string;
    centreId?: string | null;
    degreeId?: string | null;
    studyPlanId?: string | null;
    previousId?: string | null;
    sourceUrl?: string | null;
    sourceQuote?: string | null;
    type?: string;
    status?: string;
    validFrom?: string;
    validUntil?: string;
  } = {},
) {
  const row = {
    institutionId,
    centreId: null,
    degreeId: null,
    studyPlanId: null,
    previousId: null,
    ...input,
    ...overrides,
  };
  return sql().query<{ id: string }>(directInsert, [
    row.institutionId,
    row.centreId,
    row.degreeId,
    row.studyPlanId,
    row.previousId,
    row.sourceUrl,
    row.sourceQuote,
    row.type,
    row.params,
    row.status,
    row.validFrom,
    row.validUntil,
  ]);
}

describe("sourced institutional rules", () => {
  it.each([
    { sourceUrl: null },
    { sourceUrl: "" },
    { sourceUrl: "https:///" },
    { sourceUrl: "https://?q=1" },
    { sourceUrl: "https://example.test:65536/" },
    { sourceUrl: "https://user@example.test" },
    { sourceUrl: "https://123.456.1.1" },
    { sourceUrl: "file://example.test/rules" },
    { sourceQuote: null },
    { sourceQuote: "" },
    { sourceQuote: " \t\n\u00a0\ufeff" },
  ])(
    "rejects a missing or invalid source for both drafts and published rules (%o)",
    async (invalid) => {
      for (const status of ["draft", "published"]) {
        expect(
          await saveRule(
            null,
            { ...input, institutionId, ...invalid, status },
            actor,
          ),
        ).toEqual({ ok: false, error: "invalid" });
        await expect(direct({ ...invalid, status })).rejects.toMatchObject({
          code: Object.values(invalid)[0] === null ? "23502" : "23514",
        });
      }
    },
  );

  it.each([
    { type: "block_credits", params: { system: "test", tolerance: 1.1 } },
    { type: "block_credits", params: { system: "test", tolerance: "abc" } },
    {
      type: "minimum_load",
      params: { mode: "fraction", numerator: "2", denominator: "0" },
    },
    {
      type: "minimum_load",
      params: { mode: "fraction", numerator: "/", denominator: "3" },
    },
    {
      type: "minimum_load",
      params: { mode: "fraction", numerator: "4", denominator: "3" },
    },
    { type: "period", params: { compatible: { S1: ["unknown"] } } },
    { type: "language", params: { evidence: "declared", match: "any" } },
    { type: "course_category", params: { categories: [] } },
    { type: "unknown", params: {} },
  ])("validates the parameters for the selected type (%o)", async (invalid) => {
    expect(
      await saveRule(null, { ...input, institutionId, ...invalid }, actor),
    ).toEqual({ ok: false, error: "invalid" });
  });

  it("uses composite references for every scope level and infers the degree for a selected plan", async () => {
    const id = await idOf(
      saveRule(null, { ...input, institutionId, studyPlanId }, actor),
    );
    expect(await listRules()).toContainEqual(
      expect.objectContaining({ id, institutionId, degreeId, studyPlanId }),
    );
    for (const invalid of [
      { institutionId: otherInstitution, centreId },
      { institutionId: otherInstitution, degreeId },
      { centreId: otherCentre, degreeId },
      { degreeId, studyPlanId: otherPlan },
    ]) {
      expect(
        await saveRule(null, { ...input, institutionId, ...invalid }, actor),
      ).toEqual({ ok: false, error: "reference" });
      await expect(direct(invalid)).rejects.toMatchObject({ code: "23503" });
    }
    await expect(direct({ studyPlanId })).rejects.toMatchObject({
      code: "23514",
    });
    await expect(
      sql().query("DELETE FROM institutions.study_plan WHERE id = $1", [
        studyPlanId,
      ]),
    ).rejects.toMatchObject({ code: "23503" });
    await expect(direct({ validUntil: "2029-01-01" })).rejects.toMatchObject({
      code: "23514",
    });
    await expect(direct({ status: "unknown" })).rejects.toMatchObject({
      code: "23514",
    });
  });

  it("publishes as a new version, preserves both rows, and makes concurrent revisions single-winner", async () => {
    const scope = { institutionId, centreId, degreeId, studyPlanId };
    const draftId = await idOf(
      saveRule(null, { ...input, ...scope, status: "draft" }, actor),
    );
    expect(
      await saveRule(draftId, { ...input, sourceQuote: "" }, actor),
    ).toEqual({ ok: false, error: "invalid" });
    const results = await Promise.all([
      saveRule(draftId, input, actor),
      saveRule(draftId, input, actor),
    ]);
    const published = results.find((result) => result.ok);
    if (!published?.ok) throw new Error("Missing published rule");
    expect(results).toContainEqual({ ok: false, error: "conflict" });
    expect(await listRules()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ...scope,
          id: draftId,
          previousId: null,
          status: "draft",
        }),
        expect.objectContaining({
          ...scope,
          id: published.id,
          previousId: draftId,
          status: "published",
        }),
      ]),
    );

    const events = await sql().query(
      "SELECT action, subject_type, subject_id, actor_user_id, metadata FROM audit.event WHERE subject_id = ANY($1) ORDER BY action",
      [[draftId, published.id]],
    );
    expect(events.rows).toEqual([
      {
        action: "institutions.created",
        subject_type: "rule",
        subject_id: draftId,
        actor_user_id: actor,
        metadata: {},
      },
      {
        action: "institutions.versioned",
        subject_type: "rule",
        subject_id: published.id,
        actor_user_id: actor,
        metadata: {},
      },
    ]);

    for (const invalid of [
      {
        institutionId: otherInstitution,
        centreId: null,
        degreeId: null,
        studyPlanId: null,
      },
      { centreId: null },
      { type: "language" },
      { status: "draft" },
      { validFrom: "2029-01-01" },
    ]) {
      await expect(
        direct({ ...scope, previousId: published.id, ...invalid }),
      ).rejects.toMatchObject({ code: "23514" });
    }
    for (const mutation of [
      "UPDATE institutions.rule SET source_quote = 'Alterada'",
      "DELETE FROM institutions.rule",
      "TRUNCATE institutions.rule",
    ]) {
      await expect(sql().query(mutation)).rejects.toMatchObject({
        code: "42501",
      });
    }
  });

  it.each(["23503", "23505"])(
    "propagates hook error %s and rolls the publication back",
    async (code) => {
      const id = await idOf(saveRule(null, { ...input, institutionId }, actor));
      const failure = new Error("Synthetic memory failure", {
        cause: { code },
      });
      await expect(
        saveRule(id, input, actor, {
          async onRuleVersionPublished(event) {
            expect(event).toMatchObject({
              previousRuleId: id,
              actorUserId: actor,
              validFrom: input.validFrom,
            });
            throw failure;
          },
        }),
      ).rejects.toBe(failure);
      expect(await listRules()).not.toContainEqual(
        expect.objectContaining({ previousId: id }),
      );
      const retry = await idOf(saveRule(id, input, actor));
      expect(await listRules()).toContainEqual(
        expect.objectContaining({ id: retry, previousId: id }),
      );
    },
  );

  it("adds one rule when a creation is sent twice with its reserved identifier", async () => {
    const newId = randomUUID();
    const create = () =>
      saveRule(null, { ...input, institutionId }, actor, undefined, newId);
    expect(await create()).toEqual({ ok: true, id: newId });
    expect(await create()).toEqual({ ok: false, error: "conflict" });
    const { rows } = await sql().query(
      "SELECT count(*)::int AS total FROM audit.event WHERE subject_id = $1",
      [newId],
    );
    expect(rows).toEqual([{ total: 1 }]);
  });

  it("rolls back both insert paths when auditing fails", async () => {
    const id = await idOf(saveRule(null, { ...input, institutionId }, actor));
    const failed = {
      ...input,
      institutionId,
      sourceQuote: "Cita ficticia de prueba de rollback.",
    };
    for (const previous of [id, null]) {
      await expect(
        saveRule(previous, failed, "synthetic@example.test"),
      ).rejects.toThrow();
    }
    expect(await listRules()).not.toContainEqual(
      expect.objectContaining({ sourceQuote: failed.sourceQuote }),
    );
    const retry = await idOf(saveRule(id, failed, actor));
    expect(await listRules()).toContainEqual(
      expect.objectContaining({ id: retry, previousId: id }),
    );
  });
});
