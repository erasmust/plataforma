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
import {
  type OfferCreditEvidenceData,
  provideOfferCreditEvidence,
  provideOfferEvidence,
} from "./index.ts";
import { createOfferConditionsVerifier } from "./offer-conditions.ts";
import type { OfferReference } from "./offer-scope.ts";

const current = {
  asOf: "2026-10-10",
  observedAt: new Date("2026-10-10T12:00:00Z"),
  context: { ...context, centreId: null, studyPlanId: null },
  offers: [offer()],
};
const pending = { status: "not_analyzed" };

function guideFields(id: string, text: string) {
  const guide = {
    ...capture(),
    sourceId: `source-${id}`,
    captureId: `capture-${id}`,
    institutionId: "destination",
    sourceUrl: `https://example.org/${id}`,
    extractionId: `guide-${id}`,
    fragments: [] as ReturnType<typeof capture>["fragments"],
  };
  function field(field: string, sourceQuote: string) {
    const fragmentId = `${field}-${id}`;
    guide.fragments.push({ field, id: fragmentId, text: sourceQuote });
    return {
      fragmentId,
      sourceQuote,
      reviewed: true,
      extractionId: guide.extractionId,
      sourceUrl: guide.sourceUrl,
    };
  }
  const code = field("code", "DB2");
  const period = field("period", "S1");
  const credit = field("credits", text);
  return { guide, code, period, credit };
}

function site(
  reference: OfferReference,
  value: string,
  system: string,
  text: string,
  id = reference.scope.siteId,
) {
  const { guide, code, period, credit } = guideFields(id, text);
  const identity = { editionId: `ed-${id}`, courseId: `course-${id}` };
  const version = {
    ...identity,
    code: "DB2",
    title: "Materia ficticia",
    institutionId: guide.institutionId,
    academicYear: "2026-27",
    periodNormalized: "S1" as const,
    creditsValue: value,
    creditsSystem: system,
    status: "published" as const,
    publishedAt: new Date("2026-08-08"),
    sourceUrl: guide.sourceUrl,
    extractionId: guide.extractionId,
    fieldFragmentRefs: {
      code: [code.fragmentId],
      period: [period.fragmentId],
      credits: [credit.fragmentId],
    },
  };
  const linkFragmentId = `list-${id}`;
  return {
    guide,
    credit,
    edition: { ...structuredClone(version), periodRaw: "S1", languages: [] },
    publication: { version, citation: code, supersededByEditionId: null },
    teaching: {
      ...identity,
      reference,
      extractionId: guide.extractionId,
      period,
      languages: [],
    },
    review: {
      ...identity,
      reference: structuredClone(reference),
      linkFragmentId,
      citation: credit,
    },
    link: {
      ...identity,
      reference,
      guideExtractionId: guide.extractionId,
      citation: {
        ...ref("scope"),
        fragmentId: linkFragmentId,
        sourceQuote: `Sede ${reference.scope.siteId}, S1 de 2026-27, DB2, edición ${id}.`,
      },
    },
  };
}

function offerPair() {
  const annex = capture();
  function section(fragmentId: string, sourceQuote: string) {
    annex.fragments.push({
      id: fragmentId,
      text: sourceQuote,
      field: "section",
    });
    return { ...ref("scope"), fragmentId, sourceQuote };
  }
  const south = { ...scope, offerId: "second", siteId: "south" };
  const scopeCitation = section(
    "south",
    "Sede Sur, S1 de 2026-27. Dos plazas.",
  );
  const second = {
    ...offer(),
    id: south.offerId,
    destinationCentreId: "south",
    sourceQuote: scopeCitation.sourceQuote,
  };
  const conditions = [
    review(),
    review({ scope: south, offer: structuredClone(second), scopeCitation }),
  ];
  const query = { ...current, offers: [offer(), second] };
  const verify = createOfferConditionsVerifier(conditions, [annex]);
  function reference(s: typeof scope) {
    const result = verify(s, query);
    if (result.status !== "accredited") throw Error(result.reason);
    return result.reference;
  }
  return { annex, section, south, conditions, query, reference };
}

function fixture(value = "6", system = "ECTS", text = "6 ECTS") {
  const { annex, section, south, conditions, query, reference } = offerPair();
  const a = site(reference(scope), value, system, text);
  const b = site(reference(south), "9", "ECTS", "9 ECTS");
  for (const { link } of [a, b])
    section(link.citation.fragmentId, link.citation.sourceQuote);
  const data = {
    conditions,
    captures: [annex, a.guide, b.guide],
    editions: [a.edition, b.edition],
    publications: [a.publication, b.publication],
    links: [a.link, b.link],
    teachingReviews: [a.teaching, b.teaching],
    creditReviews: [a.review, b.review],
    rules: [],
    ruleReviews: [],
    history: null,
  } satisfies OfferCreditEvidenceData;
  const requests = [{ scope, selection: ["ed-north"] }];
  function read(
    changes: Partial<OfferCreditEvidenceData> = {},
    observedAt = current.observedAt,
  ) {
    const [result] = provideOfferCreditEvidence(
      { ...data, ...changes },
      requests,
      { ...query, observedAt },
    );
    if (result?.status !== "ready") throw Error(result?.reason);
    return result;
  }
  function credits(changes: Partial<OfferCreditEvidenceData> = {}) {
    return read(changes).entries[0]?.credits;
  }
  return { a, b, annex, section, data, query, requests, south, read, credits };
}

it.each([
  ["6", "ECTS"],
  ["4.350", "LOCAL"],
  ["0.000000000000000001", "ECTS"],
])("attests exactly %s %s alongside the prior evidence", (value, system) => {
  const text = `${value} ${system}`;
  const { data, read, requests, query } = fixture(value, system, text);
  const result = read();
  expect(result.entries[0]).toMatchObject({
    result: { status: "accredited", citation: { fragmentId: "list-north" } },
    teaching: { period: { status: "accredited" }, languages: pending },
    credits: {
      status: "accredited",
      creditsValue: value,
      creditsSystem: system,
      citation: {
        sourceQuote: text,
        sourceUrl: "https://example.org/north",
        fragmentField: "credits",
        fragmentId: "credits-north",
        extractionId: "guide-north",
      },
    },
  });
  const entries = result.entries.map(({ credits, ...prior }) => prior);
  expect([{ ...result, entries }]).toEqual(
    provideOfferEvidence(data, requests, query),
  );
});

it("requires a credit fragment even with reviewed identity, period and a URL", () => {
  const { a, credits } = fixture();
  a.guide.fragments = a.guide.fragments.filter((f) => f.field !== "credits");
  const { code, period } = a.edition.fieldFragmentRefs;
  const fieldFragmentRefs = { code, period };
  expect(
    credits({
      editions: [{ ...a.edition, fieldFragmentRefs }],
      publications: [
        {
          ...a.publication,
          version: { ...a.publication.version, fieldFragmentRefs },
        },
      ],
    }),
  ).toEqual({ ...pending, reason: "missing_credit_evidence" });
});

it.each([
  "9 ECTS",
  "6 LOCAL",
  "6 ECTS o 9 ECTS",
  "6 ECTS máximo",
  "6",
  "6.0 ECTS",
])("does not infer 6 ECTS from %s", (text) => {
  expect(fixture("6", "ECTS", text).credits()).toEqual({
    ...pending,
    reason: "credit_value_mismatch",
  });
});

it.each([true, false])(
  "retains a contradiction even if the second reference is omitted (listed %s)",
  (listed) => {
    const { a, credits } = fixture();
    a.guide.fragments.push({ id: "extra", field: "credits", text: "9 ECTS" });
    if (listed)
      for (const version of [a.edition, a.publication.version])
        version.fieldFragmentRefs.credits.push("extra");
    expect(credits()).toEqual({
      ...pending,
      reason: "ambiguous_credit_evidence",
    });
  },
);

it("rejects a changed candidate or publication with the original literal", () => {
  const { a, credits } = fixture();
  const version = a.publication.version;
  for (const change of [{ creditsValue: "9" }, { creditsSystem: "LOCAL" }]) {
    expect(credits({ editions: [{ ...a.edition, ...change }] })).toEqual({
      ...pending,
      reason: "credit_version_mismatch",
    });
    expect(
      credits({
        publications: [
          { ...a.publication, version: { ...version, ...change } },
        ],
      }),
    ).toEqual({ ...pending, reason: "credit_version_mismatch" });
  }
});

it("does not copy the figure from last year's edition of the same course", () => {
  const { a, data, section, query, credits } = fixture();
  const old = site(a.link.reference, "8", "ECTS", "8 ECTS", "previous");
  for (const version of [old.edition, old.publication.version]) {
    version.academicYear = "2025-26";
    version.courseId = a.edition.courseId;
  }
  old.link.courseId = a.edition.courseId;
  section(old.link.citation.fragmentId, old.link.citation.sourceQuote);
  const batch = {
    ...data,
    editions: [old.edition, a.edition],
    publications: [old.publication, a.publication],
    links: [old.link, a.link],
    captures: [...data.captures, old.guide],
  };
  expect(provideOfferCreditEvidence(batch, [{ scope }], query)).toMatchObject([
    {
      entries: [
        {
          result: { reason: "guide_year_mismatch", guideYear: "2025-26" },
          credits: null,
        },
        { credits: { creditsValue: "6" } },
      ],
    },
  ]);
  expect(
    credits({
      ...batch,
      editions: [{ ...a.edition, creditsValue: old.edition.creditsValue }],
    }),
  ).toEqual({ ...pending, reason: "credit_version_mismatch" });
  expect(
    credits({
      ...batch,
      creditReviews: [{ ...a.review, citation: old.credit }],
    }),
  ).toEqual({ ...pending, reason: "credit_fragment_mismatch" });
});

it.each([
  ["0", "ECTS"],
  ["0.00", "ECTS"],
  ["6,5", "ECTS"],
  ["-1", "ECTS"],
  ["6e1", "ECTS"],
  ["6 ", "ECTS"],
  ["6", "ECTS o LOCAL"],
  ["6", "?"],
  ["6", ""],
])(
  "rejects ambiguous or invalid literals even with matching fields (%s, %s)",
  (value, system) => {
    expect(
      fixture(value, system, `${value} ${system}`).credits(),
    ).toMatchObject(pending);
  },
);

it("cannot credit the namesake at another campus, even with both reviews and the same code", () => {
  const { a, b, south, query, data, credits } = fixture();
  const [other, here] = provideOfferCreditEvidence(
    data,
    [
      { scope: south },
      { scope, selection: ["ed-north", "ed-north", "ed-south"] },
    ],
    query,
  );
  expect(other).toMatchObject({
    entries: [{ credits: null }, { credits: { creditsValue: "9" } }],
  });
  expect(here).toMatchObject({
    entries: [
      { credits: { creditsValue: "6" } },
      {
        credits: null,
        result: { reason: "missing_link" },
        otherOffers: [{ reference: b.link.reference }],
      },
    ],
  });
  expect(credits({ creditReviews: [b.review] })).toMatchObject(pending);
  expect(
    credits({ creditReviews: [{ ...a.review, citation: b.credit }] }),
  ).toMatchObject(pending);
  expect(
    credits({ links: [{ ...a.link, citation: b.link.citation }] }),
  ).toMatchObject(pending);
  expect(
    credits({
      creditReviews: [
        { ...a.review, reference: { ...a.review.reference, revision: "old" } },
      ],
    }),
  ).toMatchObject(pending);
});

it("requires the complete reviewed fragment, exact extraction and unique review", () => {
  const { a, b, credits } = fixture();
  const review = a.review;
  const citation = a.credit;
  for (const [change, reason] of [
    [{ reviewed: false }, "unreviewed_assertion"],
    [{ sourceQuote: "6" }, "incomplete_assertion"],
    [{ sourceUrl: b.credit.sourceUrl }, "source_url_mismatch"],
    [{ extractionId: b.credit.extractionId }, "credit_fragment_mismatch"],
    [{ fragmentId: a.teaching.period.fragmentId }, "credit_fragment_mismatch"],
  ] as const) {
    expect(
      credits({
        creditReviews: [{ ...review, citation: { ...citation, ...change } }],
      }),
    ).toEqual({ ...pending, reason });
  }
  expect(credits({ creditReviews: [{ ...review, citation: null }] })).toEqual({
    ...pending,
    reason: "missing_credit_evidence",
  });
  expect(
    credits({ creditReviews: [review, { ...review, editionId: "ED-NORTH" }] }),
  ).toEqual({ ...pending, reason: "ambiguous_credit_review" });
  expect(
    credits({ creditReviews: [{ ...review, courseId: b.review.courseId }] }),
  ).toMatchObject(pending);
});

it("retains reasons for a withdrawn link, publication, capture review or replacement outside the selection", () => {
  const { a, annex, read } = fixture();
  for (const [changes, reason] of [
    [{ links: [] }, "missing_link"],
    [{ publications: [] }, "missing_publication"],
    [
      {
        publications: [
          { ...a.publication, supersededByEditionId: "successor" },
        ],
      },
      "superseded_edition",
    ],
    [
      { captures: [annex, { ...a.guide, reviewDecision: null }] },
      "unreviewed_source",
    ],
    [
      { captures: [annex, { ...a.guide, privateCourseCatalogue: true }] },
      "non_public_source",
    ],
    [{ editions: [a.edition, a.edition] }, "ambiguous_edition"],
    [{ publications: [a.publication, a.publication] }, "ambiguous_publication"],
  ] as const) {
    expect(read(changes).entries[0]).toMatchObject({
      result: { ...pending, reason },
      credits: null,
    });
  }
});

it("requires the requested semester, both in the guide and in a literal teaching review", () => {
  const { a, read, credits, data, query, requests } = fixture();
  expect(credits({ teachingReviews: [] })).toEqual({
    ...pending,
    reason: "unverified_credit_period",
  });
  expect(
    credits({ teachingReviews: [{ ...a.teaching, period: null }] }),
  ).toMatchObject(pending);
  expect(
    credits({ editions: [{ ...a.edition, periodRaw: "S2" }] }),
  ).toMatchObject(pending);
  expect(
    read({ editions: [{ ...a.edition, periodNormalized: "S2" }] }).entries[0],
  ).toMatchObject({
    result: { reason: "edition_mismatch" },
    credits: null,
  });
  const result = provideOfferCreditEvidence(data, requests, {
    ...query,
    context: { ...query.context, period: "S2" },
  });
  expect(result).toMatchObject([{ ...pending, reason: "context_changed" }]);
});

it("holds back credits from a shared extraction even outside a selection", () => {
  const { a, b, credits } = fixture();
  const other = {
    ...b.publication,
    version: { ...b.publication.version, extractionId: a.guide.extractionId },
  };
  expect(credits({ publications: [a.publication, other] })).toEqual({
    ...pending,
    reason: "unverified_credit_period",
  });
});

it("checks publication and reviews against the same instant, including the time of day", () => {
  const { a, annex, read, credits } = fixture();
  const later = new Date(current.observedAt.getTime() + 1);
  const withheld = { ...pending, reason: "unverified_credit_date" };
  for (const date of [new Date("invalid"), new Date("2026-10-10T22:00:00Z")]) {
    expect(read({}, date).entries[0]?.credits).toEqual(withheld);
  }
  a.guide.reviewDecidedAt = later;
  expect(credits()).toEqual(withheld);
  a.guide.reviewDecidedAt = current.observedAt;
  annex.reviewDecidedAt = later;
  expect(credits()).toEqual(withheld);
  annex.reviewDecidedAt = current.observedAt;
  a.edition.publishedAt = a.publication.version.publishedAt = later;
  expect(credits()).toEqual(withheld);
  expect(read({}, later).entries[0]?.credits).toMatchObject({
    status: "accredited",
  });
});

it("withholds credit if only the link was reviewed after the query", () => {
  const { a, annex, credits } = fixture();
  const citation = { ...a.link.citation, extractionId: "listing" };
  const listing = {
    ...capture(),
    extractionId: citation.extractionId,
    captureId: "listing-copy",
    reviewDecidedAt: new Date(current.observedAt.getTime() + 1),
    fragments: [
      { id: citation.fragmentId, field: "section", text: citation.sourceQuote },
    ],
  };
  annex.fragments = annex.fragments.filter((f) => f.id !== citation.fragmentId);
  const changes = {
    links: [{ ...a.link, citation }],
    captures: [annex, listing, a.guide],
  };
  expect(credits(changes)).toEqual({
    ...pending,
    reason: "unverified_credit_date",
  });
  listing.reviewDecidedAt = current.observedAt;
  expect(credits(changes)).toMatchObject({ status: "accredited" });
});

it("keeps a period restriction and its citations independently of missing credit fields", () => {
  const { a, section, read } = fixture();
  const citation = section(
    "regulation",
    "En S1 solo se admite la docencia de S2.",
  );
  const linkCitation = section(
    "applies",
    "La norma se aplica a la sede Norte en S1 de 2026-27.",
  );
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
    params: { compatible: { S1: ["S2"], S2: ["S2"] } },
    sourceUrl: citation.sourceUrl,
    sourceQuote: citation.sourceQuote,
  } satisfies RuleRecord;
  const rules = {
    rules: [rule],
    ruleReviews: [
      {
        reference: a.link.reference,
        rule: structuredClone(rule),
        citation,
        linkCitation,
      },
    ],
    history: { ruleIds: [rule.id], asOf: current.asOf, replacements: [] },
  };
  for (const change of [
    { creditsValue: undefined },
    { creditsSystem: undefined },
  ]) {
    const result = read({
      ...rules,
      editions: [{ ...a.edition, ...change }],
      publications: [
        { ...a.publication, version: { ...a.publication.version, ...change } },
      ],
    });
    expect(result.entries[0]).toMatchObject({
      credits: { ...pending, reason: "missing_credit_evidence" },
      result: { status: "accredited" },
      teaching: { period: { status: "accredited", value: "S1" } },
    });
    expect(result.rules).toMatchObject([
      {
        status: "accredited",
        rule,
        citation: { sourceQuote: citation.sourceQuote },
        linkCitation: { sourceQuote: linkCitation.sourceQuote },
      },
    ]);
  }
});

it("does not mutate inputs or share citations across repeated requests", () => {
  const { data, query, requests } = fixture();
  const original = structuredClone(data);
  const [first, second] = provideOfferCreditEvidence(
    data,
    [...requests, ...requests],
    query,
  );
  if (first?.status !== "ready" || second?.status !== "ready")
    throw Error("Missing offers");
  const credits = first.entries[0]?.credits;
  if (credits?.status !== "accredited") throw Error("Missing credits");
  credits.citation.reviewDecidedAt.setTime(0);
  expect(second.entries[0]?.credits).toMatchObject({
    citation: { reviewDecidedAt: new Date("2026-08-01") },
  });
  expect(data).toEqual(original);
});
