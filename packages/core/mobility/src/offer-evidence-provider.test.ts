import type { RuleRecord } from "@ea/institutions";
import { expect, it } from "vitest";
import {
  capture,
  context,
  offer,
  ref,
  review,
  scope,
} from "../../../../tests/fixtures/offer-conditions.ts";
import { type OfferEvidenceData, provideOfferEvidence } from "./index.ts";
import { createOfferConditionsVerifier } from "./offer-conditions.ts";
import { countDestinationsHiddenByMissingData as count } from "./offer-inventory-summary.ts";
import type { OfferScope } from "./offer-scope.ts";

const asOf = "2026-10-10";
const rule = {
  id: "period-rule",
  type: "period",
  status: "published",
  previousId: null,
  institutionId: "origin",
  degreeId: "degree",
  centreId: null,
  studyPlanId: null,
  validFrom: "2026-01-01",
  validUntil: null,
  params: { compatible: { S1: ["S1"], S2: ["S2"] } },
  sourceUrl: ref("scope").sourceUrl,
  sourceQuote: "La docencia debe coincidir con el semestre de estancia.",
} satisfies RuleRecord;

function teachingGuide(s: OfferScope, code: string, language: string) {
  const id = s.siteId;
  const guide = {
    ...capture(),
    institutionId: "destination",
    sourceId: `src-${id}`,
    captureId: `cap-${id}`,
    sourceUrl: `https://example.org/${id}`,
    extractionId: `ext-${id}`,
    fragments: [] as ReturnType<typeof capture>["fragments"],
  };
  function field(field: string, sourceQuote: string) {
    const fragmentId = `${field}-${id}`;
    guide.fragments.push({ id: fragmentId, field, text: sourceQuote });
    return {
      fragmentId,
      sourceQuote,
      reviewed: true,
      extractionId: guide.extractionId,
      sourceUrl: guide.sourceUrl,
    };
  }
  const identity = field("code", code),
    term = field("period", s.period),
    lang = field("languages", language);

  return { guide, identity, term, lang };
}

function siteGuide(s: OfferScope, code: string, language: string) {
  const id = s.siteId;
  const { guide, identity, term, lang } = teachingGuide(s, code, language);
  const version = {
    editionId: `ed-${id}`,
    courseId: `course-${id}`,
    institutionId: "destination",
    academicYear: "2026-27",
    code,
    title: `Materia ${id}`,
    status: "published" as const,
    publishedAt: new Date("2026-08-08"),
    extractionId: guide.extractionId,
    sourceUrl: guide.sourceUrl,
    periodNormalized: s.period,
    fieldFragmentRefs: {
      code: [identity.fragmentId],
      period: [term.fragmentId],
      languages: [lang.fragmentId],
    },
  };

  const edition = {
    ...structuredClone(version),
    periodRaw: s.period,
    languages: [language],
  };
  return { guide, identity, term, lang, edition, version };
}

function offerBatch(period: OfferScope["period"] = "S2") {
  const south = { ...scope, offerId: "second", siteId: "south", period };
  const annex = capture();
  function section(fragmentId: string, sourceQuote: string) {
    annex.fragments.push({
      id: fragmentId,
      text: sourceQuote,
      field: "section",
    });
    return { ...ref("scope"), fragmentId, sourceQuote };
  }
  const citation = section("regulation", rule.sourceQuote);
  const scopeCitation = section(
    "south",
    `Sede Sur, ${period} de 2026-27. Dos plazas.`,
  );
  const other = {
    ...offer(),
    id: south.offerId,
    destinationCentreId: "south",
    sourceQuote: scopeCitation.sourceQuote,
  };
  const conditions = [
    review(),
    review({ scope: south, offer: structuredClone(other), scopeCitation }),
  ];
  const offers = [offer(), other];
  const current = (period: OfferScope["period"]) => ({
    asOf,
    offers,
    context: { ...context, period, centreId: null, studyPlanId: null },
  });
  const verify = createOfferConditionsVerifier(conditions, [annex]);

  return { annex, conditions, south, section, citation, current, verify };
}

function site(
  batch: ReturnType<typeof offerBatch>,
  s: OfferScope,
  code: string,
  language: string,
) {
  const { verify, current, section, citation } = batch;
  const checked = verify(s, current(s.period));
  if (checked.status !== "accredited") throw Error(checked.reason);
  const { reference } = checked;
  const id = s.siteId;

  const { guide, identity, term, lang, edition, version } = siteGuide(
    s,
    code,
    language,
  );
  const { editionId, courseId, extractionId } = edition;
  return {
    guide,
    edition,
    publication: {
      version,
      supersededByEditionId: null,
      citation: identity,
    },
    link: {
      reference,
      courseId,
      editionId,
      guideExtractionId: extractionId,
      citation: section(
        `list-${id}`,
        `Sede ${id} ${s.period} de 2026-27 incluye ${code}.`,
      ),
    },
    teaching: {
      reference,
      courseId,
      editionId,
      extractionId,
      period: term,
      languages: [lang],
    },
    review: {
      reference,
      rule: structuredClone(rule),
      citation,
      linkCitation: section(
        `applies-${id}`,
        `La norma de semestre se aplica a ${id} ${s.period} de 2026-27.`,
      ),
    },
  };
}

function fixture(period: OfferScope["period"] = "S2") {
  const batch = offerBatch(period);
  const { annex, conditions, south, current } = batch;
  const a = site(batch, scope, "N1", "en"),
    b = site(batch, south, "B2", "de");
  const data = {
    conditions,
    captures: [annex, a.guide, b.guide],
    editions: [a.edition, b.edition],
    publications: [a.publication, b.publication],
    links: [a.link, b.link],
    teachingReviews: [a.teaching, b.teaching],
    ruleReviews: [a.review, b.review],
    rules: [structuredClone(rule)],
    history: { ruleIds: [rule.id], asOf, replacements: [] },
  } satisfies OfferEvidenceData;
  const requests = [{ scope }, { scope: south }];
  function read(
    s: OfferScope = scope,
    changes: Partial<OfferEvidenceData> = {},
    selection?: string[],
  ) {
    const [result] = provideOfferEvidence(
      { ...data, ...changes },
      [{ scope: s, selection }],
      current(s.period),
    );
    if (result?.status !== "ready") throw Error(result?.reason);
    return result;
  }
  return { a, b, data, read, requests, current, south };
}

const pending = { status: "not_analyzed" };

it("binds links, publications, teaching and rules to one semester at a time", () => {
  const { data, current, requests, south, read } = fixture();
  const [north, wrong] = provideOfferEvidence(data, requests, current("S1"));
  expect(wrong).toMatchObject({ ...pending, reason: "context_changed" });
  expect(north).toMatchObject({
    status: "ready",
    entries: [
      {
        result: {
          citation: { fragmentId: "list-north" },
          guideCitation: { sourceQuote: "N1" },
        },
        teaching: {
          period: { value: "S1", citation: { fragmentId: "period-north" } },
          languages: {
            value: ["en"],
            citations: [{ fragmentId: "languages-north" }],
          },
        },
      },
      {
        result: { ...pending, reason: "missing_link" },
        teaching: null,
        otherOffers: [],
      },
    ],
  });
  const result = read(south);
  expect(result.entries[1]).toMatchObject({
    teaching: { period: { value: "S2" }, languages: { value: ["de"] } },
  });
  expect(result.rules).toMatchObject([
    {
      status: "accredited",
      rule,
      citation: { sourceQuote: rule.sourceQuote },
      linkCitation: { fragmentId: "applies-south" },
    },
  ]);
});
it("keeps a verified sibling diagnostic separate from missing evidence", () => {
  const { a, b, read } = fixture("S1");
  const mixed = read(scope, { editions: [b.edition] });
  expect(mixed.entries).toMatchObject([
    {
      editionId: b.edition.editionId,
      result: { reason: "missing_link" },
      teaching: null,
      otherOffers: [{ reference: b.link.reference }],
    },
    {
      editionId: a.edition.editionId,
      result: { reason: "missing_edition" },
      teaching: null,
    },
  ]);
  expect(
    read(scope, { teachingReviews: [b.teaching] }).entries[0],
  ).toMatchObject({
    result: { status: "accredited" },
    teaching: { ...pending, reason: "missing_teaching_review" },
  });
});
it("does not copy a sister's fragments or a previous revision", () => {
  const { a, b, read } = fixture("S1");
  function check(change: Partial<typeof a.teaching>) {
    return read(scope, { teachingReviews: [{ ...a.teaching, ...change }] })
      .entries[0]?.teaching;
  }
  expect(check({ languages: b.teaching.languages })).toMatchObject({
    languages: pending,
  });
  expect(
    check({ reference: { ...a.teaching.reference, revision: "old" } }),
  ).toMatchObject({ ...pending, reason: "teaching_version_mismatch" });
  expect(check({ courseId: "other" })).toMatchObject(pending);
  expect(check({ extractionId: "other" })).toMatchObject(pending);
});
it.each([false, true])(
  "rejects collisions in either order (reverse=%s)",
  (reverse) => {
    const { a, b, read } = fixture();
    const duplicate = {
      ...a.teaching,
      editionId: a.edition.editionId.toUpperCase(),
    };
    const rows = [a.teaching, duplicate, b.teaching];
    expect(
      read(scope, { teachingReviews: reverse ? rows.reverse() : rows })
        .entries[0],
    ).toMatchObject({
      teaching: { ...pending, reason: "ambiguous_teaching_review" },
    });
    expect(read(scope, { links: [a.link, a.link] }).entries[0]).toMatchObject({
      result: { reason: "ambiguous_link" },
      teaching: null,
    });
    expect(
      read(scope, { rules: [rule, { ...rule, id: rule.id.toUpperCase() }] })
        .rules,
    ).toMatchObject([
      { ...pending, reason: "ambiguous_rule" },
      { ...pending, reason: "ambiguous_rule" },
    ]);
  },
);
it("withholds altered values without losing the other dimension or the guide", () => {
  const { a, read } = fixture();
  a.edition.languages = ["de"];
  const entry = read().entries[0];
  expect(entry).toMatchObject({
    result: { status: "accredited" },
    teaching: {
      period: { value: "S1" },
      languages: { ...pending, reason: "teaching_value_mismatch" },
    },
  });
  a.edition.languages = ["en"];
  a.edition.periodRaw = "S2";
  expect(read().entries[0]).toMatchObject({
    teaching: { period: pending, languages: { value: ["en"] } },
  });
});
it("requires complete, independent statements even when the candidate and review agree", () => {
  const { a, read } = fixture();
  a.edition.languages = ["de"];
  const forged = a.teaching.languages.map((c) => ({
    ...c,
    sourceQuote: "de",
  }));
  expect(
    read(scope, { teachingReviews: [{ ...a.teaching, languages: forged }] })
      .entries[0],
  ).toMatchObject({
    teaching: { languages: { ...pending, reason: "quote_not_in_fragment" } },
  });
  a.guide.fragments.push({ id: "unassigned", field: "period", text: "S2" });
  expect(read().entries[0]).toMatchObject({ teaching: { period: pending } });
});
it("rejects a rule inversion with intact quotation, missing history and replacement", () => {
  const { data, read } = fixture();
  const changed: RuleRecord = {
    ...rule,
    params: { compatible: { S1: ["S2"], S2: ["S2"] } },
  };
  for (const [changes, reason] of [
    [{ rules: [changed] }, "rule_version_mismatch"],
    [{ history: null }, "unverified_history"],
    [
      {
        history: {
          ...data.history,
          replacements: [{ previousRuleId: rule.id, newRuleId: "next" }],
        },
      },
      "superseded_rule",
    ],
  ] as const) {
    const checked = read(scope, changes).rules[0];
    expect(checked).toMatchObject({ ...pending, reason, ruleId: rule.id });
    expect(checked).not.toHaveProperty("rule");
  }
});
it("leaves coverage uncertain for partial requests and mixed contexts", () => {
  const { read, south } = fixture();
  const row = (s: OfferScope, selection?: string[]) => ({
    ...read(s, {}, selection),
    request: { scope: s, selection },
    filter: "missing_data" as const,
  });
  expect(count([row(scope, [])])).toBeNull();
  expect(count([row(scope), row(south)])).toBeNull();
  expect(count([])).toBeNull();
});

it("keeps the rule snapshot and submitted teaching values independent of later edits", () => {
  const { data, a, read } = fixture();
  const input = structuredClone(rule);
  const checked = read(scope, { rules: [input] });
  input.params.compatible.S1.length = 0;
  a.edition.languages.length = 0;
  expect(checked.rules[0]).toMatchObject({ status: "accredited", rule });
  expect(checked.entries[0]).toMatchObject({
    teaching: { languages: { value: ["en"] } },
  });
  expect(
    read(scope, { history: { ...data.history, asOf: "2026-10-11" } }).rules[0],
  ).toMatchObject({ ...pending, reason: "unverified_history" });
});

it("does not discard a valid period when language evidence is partial or mistyped", () => {
  const { a, read } = fixture();
  const language = a.teaching.languages[0];
  if (!language) throw Error("Missing language fixture");
  language.reviewed = false;
  expect(read().entries[0]).toMatchObject({
    teaching: {
      period: { value: "S1" },
      languages: { ...pending, reason: "unreviewed_assertion" },
    },
  });
  language.reviewed = true;
  const fragment = a.guide.fragments.find((f) => f.id === language.fragmentId);
  if (!fragment) throw Error("Missing fragment fixture");
  fragment.text = "No se imparte en";
  expect(read().entries[0]).toMatchObject({
    teaching: { languages: { ...pending, reason: "incomplete_assertion" } },
  });
  language.sourceQuote = fragment.text;
  a.edition.languages = [fragment.text];
  expect(read().entries[0]).toMatchObject({
    teaching: {
      languages: { ...pending, reason: "unsupported_language_format" },
    },
  });
});

it("withholds teaching from shared extractions and conflicting fragment identifiers", () => {
  const { a, b, data, read } = fixture();
  const shared = {
    ...b.publication,
    version: { ...b.edition, extractionId: a.edition.extractionId },
  };
  expect(
    read(scope, { publications: [a.publication, shared] }).entries[0],
  ).toMatchObject({
    teaching: { ...pending, reason: "ambiguous_teaching_evidence" },
  });
  b.guide.fragments.push({
    id: "LANGUAGES-NORTH",
    field: "languages",
    text: "fr",
  });
  expect(read(scope, { captures: data.captures }).entries[0]).toMatchObject({
    result: { ...pending, reason: "guide_fragment_mismatch" },
    teaching: null,
  });
});

it("never authorizes a sibling rule or projects unverified data and extra columns", () => {
  const { a, b, read } = fixture("S1");
  const missing = read(scope, { ruleReviews: [b.review] });
  expect(missing.rules[0]).toEqual({
    ...pending,
    reason: "missing_link",
    ruleId: rule.id,
  });
  const withExtra = { ...rule, internalNote: "hidden-column" };
  const checked = read(scope, {
    rules: [withExtra],
    ruleReviews: [{ ...a.review, rule: structuredClone(withExtra) }],
  });
  expect(checked.rules[0]).toMatchObject({ status: "accredited", rule });
  expect(JSON.stringify(checked)).not.toContain("hidden-column");
  a.edition.languages = ["placeholder@example.invalid"];
  const rejected = read();
  expect(rejected.entries[0]).toMatchObject({
    teaching: { languages: pending },
  });
  expect(JSON.stringify(rejected)).not.toContain("placeholder@example.invalid");
});

it("keeps a second reviewed language with its own quote and refuses a partial set", () => {
  const { a, read } = fixture();
  const language = a.teaching.languages[0];
  if (!language) throw Error("Missing language fixture");
  const second = { ...language, fragmentId: "additional", sourceQuote: "fr" };
  a.guide.fragments.push({
    id: second.fragmentId,
    field: "languages",
    text: second.sourceQuote,
  });
  a.edition.fieldFragmentRefs.languages.push(second.fragmentId);
  a.publication.version.fieldFragmentRefs.languages.push(second.fragmentId);
  a.edition.languages.push("fr");
  expect(read().entries[0]).toMatchObject({
    teaching: {
      languages: { ...pending, reason: "ambiguous_teaching_evidence" },
    },
  });
  a.teaching.languages.push(second);
  expect(read().entries[0]).toMatchObject({
    teaching: {
      languages: {
        status: "accredited",
        value: ["en", "fr"],
        citations: [{ sourceQuote: "en" }, { sourceQuote: "fr" }],
      },
    },
  });
});
