import { evaluateRules, type RuleRecord } from "@ea/institutions";
import { expect, it } from "vitest";
import { evaluateOfferLanguage } from "./offer-language.ts";

const scope = {
  institutionId: "origin",
  degreeId: "degree",
  centreId: null,
  studyPlanId: null,
};
const asOf = "2026-10-10";
const vocabulary = new Set(["en", "de"]);
function rule(
  match: "any" | "all",
  evidence: "accredited" | "declared_or_accredited",
): RuleRecord {
  const id = `${match}-${evidence}`;
  const verb = evidence === "accredited" ? "acreditar" : "declarar o acreditar";
  const object = match === "all" ? "todos los idiomas" : "uno de los idiomas";
  return {
    ...scope,
    id,
    type: "language",
    status: "published",
    validFrom: "2026-01-01",
    validUntil: null,
    previousId: null,
    params: { match, evidence },
    sourceUrl: `https://example.org/rules#${id}`,
    sourceQuote: `Se requiere ${verb}  ${object} de docencia.`,
  };
}
const rules = [
  rule("any", "declared_or_accredited"),
  rule("all", "accredited"),
  rule("all", "declared_or_accredited"),
  rule("any", "accredited"),
];
function evidence(values: string[], complete = true) {
  return { values, complete };
}
const input = {
  scope,
  asOf,
  vocabulary,
  rules,
  teaching: evidence(["en", "de"]),
  declared: evidence(["en"]),
  certified: evidence([]),
};
const yes = "cumple",
  no = "no_cumple",
  unknown = "no_se_puede_comprobar";

it("distinguishes unknown certificates from a complete empty list", () => {
  const strict = rule("any", "accredited");
  const either = rule("any", "declared_or_accredited");
  const sample = { ...input, rules: [strict, either] };
  const open = evaluateOfferLanguage({
    ...sample,
    certified: evidence([], false),
  });
  expect(open.language.status).toBe("desconocido");
  expect(open.language.citations).toMatchObject([
    { ruleId: strict.id, verdict: unknown },
    { ruleId: either.id, verdict: yes },
  ]);
  expect(open.pendingRules).toEqual([
    { ruleId: strict.id, gaps: ["unknown_certificates"] },
  ]);

  const closed = evaluateOfferLanguage(sample);
  expect(closed.language.status).toBe("no_compatible");
  expect(closed.language.citations).toMatchObject([
    { ruleId: strict.id, verdict: no },
    { ruleId: either.id, verdict: yes },
  ]);
  expect(closed.pendingRules).toEqual([]);
});

it("treats a hole in teaching or certificates as missing evidence, even when marked complete", () => {
  const strict = [rule("all", "accredited"), rule("any", "accredited")];
  for (const [field, gap] of [
    ["teaching", "unknown_teaching"],
    ["certified", "unknown_certificates"],
  ] as const) {
    const result = evaluateOfferLanguage({
      ...input,
      rules: strict,
      [field]: evidence(new Array<string>(1)),
    });
    expect(result.language.status).toBe("desconocido");
    expect(result.language.citations.map((c) => c.verdict)).toEqual([
      unknown,
      unknown,
    ]);
    expect(result.pendingRules).toEqual(
      strict.map(({ id }) => ({ ruleId: id, gaps: [gap] })),
    );
  }
});

it("keeps decisive results from known teaching alongside a hole", () => {
  const teaching = new Array<string>(2);
  teaching[1] = "en";
  const result = evaluateOfferLanguage({
    ...input,
    teaching: evidence(teaching),
  });
  expect(result.language.citations.map((c) => c.verdict)).toEqual([
    no,
    unknown,
    unknown,
    yes,
  ]);
  expect(result.pendingRules).toEqual([
    { ruleId: "all-declared_or_accredited", gaps: ["unknown_teaching"] },
    { ruleId: "any-accredited", gaps: ["unknown_teaching"] },
  ]);
});

it("keeps known matches but cannot close a sparse evidence track", () => {
  const partial = new Array<string>(2);
  partial[0] = "en";
  const certificates = evaluateOfferLanguage({
    ...input,
    declared: evidence(["de"]),
    certified: evidence(partial),
  });
  expect(certificates.language.citations.map((c) => c.verdict)).toEqual([
    unknown,
    yes,
    yes,
    yes,
  ]);
  expect(certificates.pendingRules).toEqual([
    { ruleId: "all-accredited", gaps: ["unknown_certificates"] },
  ]);
  const declarations = evaluateOfferLanguage({
    ...input,
    declared: evidence(partial),
  });
  expect(declarations.language.citations.map((c) => c.verdict)).toEqual([
    no,
    unknown,
    no,
    yes,
  ]);
  expect(declarations.pendingRules).toEqual([
    { ruleId: "all-declared_or_accredited", gaps: ["unknown_declarations"] },
  ]);
});

it("does not infer absence from an opaque value on an allowed track", () => {
  const strict = rule("any", "accredited");
  const either = rule("any", "declared_or_accredited");
  const sample = {
    ...input,
    rules: [strict, either],
    teaching: evidence(["en"]),
    declared: evidence(["Inglés"]),
  };
  const result = evaluateOfferLanguage(sample);
  expect(result.language.citations).toMatchObject([
    { ruleId: strict.id, verdict: no },
    { ruleId: either.id, verdict: unknown },
  ]);
  expect(result.pendingRules).toEqual([
    { ruleId: either.id, gaps: ["unverified_vocabulary"] },
  ]);
  expect(
    evaluateOfferLanguage({ ...sample, certified: evidence(["en"], false) })
      .language.status,
  ).toBe("compatible");
  expect(
    evaluateOfferLanguage({ ...sample, certified: evidence(["zz"]) }).language
      .status,
  ).toBe("desconocido");
});

it("retains each missing input without treating empty teaching as proof", () => {
  const either = rule("all", "declared_or_accredited");
  const result = evaluateOfferLanguage({
    ...input,
    rules: [either],
    teaching: evidence([]),
    declared: evidence([], false),
    certified: evidence([], false),
  });
  expect(result.language.status).toBe("desconocido");
  expect(result.pendingRules).toEqual([
    {
      ruleId: either.id,
      gaps: [
        "unknown_teaching",
        "unknown_certificates",
        "unknown_declarations",
      ],
    },
  ]);
});

it("never pairs a citation with another version's parameters under a repeated ID", () => {
  const strict = rule("any", "accredited");
  const either = rule("any", "declared_or_accredited");
  const conflict = { ...either, id: strict.id, degreeId: "other" };
  for (const pair of [
    [strict, conflict],
    [conflict, strict],
  ]) {
    const result = evaluateOfferLanguage({
      ...input,
      rules: [...pair, either],
    });
    expect(result.language.status).toBe("desconocido");
    expect(result.language.citations).toMatchObject([
      { ruleId: either.id, sourceQuote: either.sourceQuote, verdict: yes },
    ]);
    expect(result.pendingRules).toEqual([
      { ruleId: strict.id, gaps: ["ambiguous_rule"] },
    ]);
  }
  const ambiguous = evaluateOfferLanguage({
    ...input,
    rules: [strict, { ...either, id: strict.id }],
  });
  expect(ambiguous.language).toEqual({
    status: "desconocido",
    reason: "missing_data",
    citations: [],
  });
  expect(ambiguous.pendingRules).toEqual([
    { ruleId: strict.id, gaps: ["ambiguous_rule"] },
  ]);
});

it("keeps literal citations, mixed verdicts and unresolved reasons per rule", () => {
  const value = { ...input, teaching: evidence(["en", "zz"]) };
  const result = evaluateOfferLanguage(value);
  expect(result.language.status).toBe("no_compatible");
  expect(result.language.citations.map((c) => c.verdict)).toEqual([
    no,
    unknown,
    unknown,
    yes,
  ]);
  expect(result.pendingRules).toEqual([
    { ruleId: "all-declared_or_accredited", gaps: ["unverified_vocabulary"] },
    { ruleId: "any-accredited", gaps: ["unverified_vocabulary"] },
  ]);
  for (const citation of result.language.citations) {
    const source = rules.find((r) => r.id === citation.ruleId);
    expect(citation.sourceQuote).toBe(source?.sourceQuote);
    expect(citation.sourceUrl).toBe(source?.sourceUrl);
    expect(citation.reason).toBe(
      citation.verdict === unknown ? "missing_data" : undefined,
    );
  }
  expect(
    evaluateOfferLanguage({ ...value, rules: [...rules].reverse() }),
  ).toEqual(result);
});

it("limits positives and negatives from incomplete teaching to decisive members", () => {
  for (const [values, expected] of [
    [["en"], [no, unknown, unknown, yes]],
    [["de"], [no, no, unknown, unknown]],
    [[], [unknown, unknown, unknown, unknown]],
  ] as [string[], string[]][]) {
    const { language } = evaluateOfferLanguage({
      ...input,
      teaching: evidence(values, false),
    });
    expect(language.citations.map((c) => c.verdict)).toEqual(expected);
  }
});

it("rejects free text and unknown code equality as proof", () => {
  for (const label of ["Inglés", "zz", "EN", " en "]) {
    const sample = evidence([label]);
    const { language } = evaluateOfferLanguage({
      ...input,
      teaching: sample,
      declared: sample,
      certified: sample,
    });
    expect(language.status).toBe("desconocido");
    expect(language.citations.map((c) => c.verdict)).toEqual([
      unknown,
      unknown,
      unknown,
      unknown,
    ]);
  }
  const unreviewed = evaluateOfferLanguage({
    ...input,
    vocabulary: new Set(),
    certified: input.teaching,
  });
  expect(unreviewed.language.status).toBe("desconocido");
  expect(unreviewed.pendingRules.map((item) => item.gaps)).toEqual(
    rules.map(() => ["unverified_vocabulary"]),
  );
});

it("respects scope, expiry and effective replacements before comparing", () => {
  const old = rule("any", "accredited");
  const successor = { ...rule("all", "accredited"), previousId: old.id };
  const expired = {
    ...rule("all", "declared_or_accredited"),
    validUntil: "2026-10-09",
  };
  const foreign = {
    ...rule("any", "declared_or_accredited"),
    degreeId: "other",
  };
  const unsourced = {
    ...rule("any", "accredited"),
    id: "blank",
    sourceQuote: " ",
  };
  const { language } = evaluateOfferLanguage({
    ...input,
    rules: [old, successor, expired, foreign, unsourced],
  });
  expect(language.citations.map((c) => c.ruleId)).toEqual([successor.id]);
  expect(
    evaluateOfferLanguage({ ...input, rules: [expired, foreign, unsourced] })
      .language,
  ).toEqual({
    status: "no_se_puede_comprobar",
    reason: "no_applicable_sourced_rule",
    citations: [],
  });
});

it("agrees with institutional verdicts across all completions of two-code profiles", () => {
  const sets = [[], ["en"], ["de"], ["en", "de"]];
  const profiles = sets.flatMap((values) => [
    evidence(values, false),
    evidence(values, true),
  ]);
  function completions({ values, complete }: ReturnType<typeof evidence>) {
    return complete
      ? [values]
      : sets.filter((set) => values.every((code) => set.includes(code)));
  }
  let checked = 0;
  for (const teaching of sets.slice(1)) {
    for (const declared of profiles) {
      for (const certified of profiles) {
        const { language } = evaluateOfferLanguage({
          ...input,
          teaching: evidence(teaching),
          declared,
          certified,
        });
        const possible = completions(declared).flatMap((d) =>
          completions(certified).map((a) =>
            evaluateRules(
              rules,
              {
                scope,
                asOf,
                languages: { teaching, declared: d, accredited: a },
              },
              ["language"],
            ),
          ),
        );
        expect(language.citations).toHaveLength(4);
        for (const c of language.citations) {
          const outcomes = new Set(
            possible.map(
              (world) => world.find((v) => v.ruleId === c.ruleId)?.verdict,
            ),
          );
          expect(c.verdict).toBe(
            outcomes.size === 1 ? [...outcomes][0] : unknown,
          );
          checked++;
        }
      }
    }
  }
  expect(checked).toBe(768);
});
