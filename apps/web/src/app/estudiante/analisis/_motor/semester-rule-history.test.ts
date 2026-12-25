import { describe, expect, it } from "vitest";
import type { SemesterInput } from "./semester";
import { common, edition, input, simulate } from "./semester-fixtures";
import { rankSemesters } from "./semester-ranking";

type Type = "language" | "block_credits";
type Patch = { sourceUrl: string } | { sourceQuote: string };
type Prior = SemesterInput["rules"][number];

const dest = edition(2);

const targets: [Type, typeof dest][] = [
  ["language", { ...dest, languages: ["fr"] }],
  ["block_credits", { ...dest, creditsValue: "3" }],
];
const defects = [
  ["private URL", { sourceUrl: "http://127.0.0.1/rules" }],
  [
    "email query URL",
    { sourceUrl: "https://example.org/rules?email=student@example.org" },
  ],
  ["leading space URL", { sourceUrl: " https://example.org/rules" }],
  ["trailing space URL", { sourceUrl: "https://example.org/rules " }],
  ["blank quote", { sourceQuote: "   " }],
  ["U+200B quote", { sourceQuote: "\u200B" }],
  ["U+3164 quote", { sourceQuote: "\u3164" }],
  ["email quote", { sourceQuote: "Contact student@example.org." }],
] as const;
const cases = targets.flatMap(([type, bad]) =>
  defects.map(([label, patch]) => ({ type, bad, label, patch })),
);

function run(type: Type, item: typeof dest, validFrom: string, patch: Patch) {
  const prior = input.rules.find((r) => r.type === type);
  if (!prior) throw new Error(`Missing ${type} rule`);
  const next: Prior = {
    ...prior,
    ...common,
    id: `${prior.id}-v2`,
    previousId: prior.id,
    validFrom,
    ...patch,
  };
  const sel: SemesterInput = {
    ...input,
    destinationEditions: [item],
    rules: [...input.rules, next],
  };
  const { fragments, assessments } = simulate(sel);
  return { prior, res: rankSemesters(sel, fragments, assessments) };
}

const row = (recommended: string, status: string) => [
  [{ recommended, evaluation: { blocks: [{ status }] } }],
];
const blockVerdicts = (res: ReturnType<typeof rankSemesters>) =>
  res.groups[0]?.[0]?.evaluation.blocks[0]?.ruleVerdicts;
const cited = (p: Prior, verdict: "cumple" | "no_cumple") => ({
  ruleId: p.id,
  type: p.type,
  verdict,
  sourceQuote: p.sourceQuote,
  sourceUrl: common.sourceUrl,
});

function expectUnverifiable(res: ReturnType<typeof rankSemesters>, type: Type) {
  expect(res.rehearsal.excludedByRule).toEqual([]);
  expect(res.outside).toEqual([]);
  expect(res.groups).toMatchObject(row("0", "condicional"));
  expect(blockVerdicts(res)).toContainEqual({
    ruleId: null,
    type,
    verdict: "no_se_puede_comprobar",
    reason: "no_applicable_sourced_rule",
    sourceQuote: null,
    sourceUrl: null,
  });
}

describe("M7-02 semester rule history", () => {
  it.each(cases)(
    "no $type veto/accreditation resurrection after started $label replacement",
    ({ type, bad, patch }) => {
      expectUnverifiable(run(type, bad, "2026-09-01", patch).res, type);
      expectUnverifiable(run(type, dest, "2026-09-01", patch).res, type);
    },
  );

  it.each(cases)(
    "keeps $type veto and accreditation when $label replacement is future",
    ({ type, bad, patch }) => {
      const veto = run(type, bad, "2026-10-01", patch);
      expect(veto.res.groups).toEqual([]);
      expect(veto.res.outside).toMatchObject(
        type === "language" ? [] : [{ reason: "restriction" }],
      );
      const verdicts =
        type === "language"
          ? veto.res.rehearsal.excludedByRule[0]?.languageVerdicts
          : veto.res.outside[0]?.evaluation?.blocks[0]?.ruleVerdicts;
      expect(verdicts).toContainEqual(cited(veto.prior, "no_cumple"));

      const ok = run(type, dest, "2026-10-01", patch);
      expect(ok.res.outside).toEqual([]);
      expect(ok.res.groups).toMatchObject(row("6", "recomendada"));
      expect(blockVerdicts(ok.res)).toContainEqual(cited(ok.prior, "cumple"));
    },
  );
});
