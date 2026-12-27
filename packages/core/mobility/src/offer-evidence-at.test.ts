import type { RuleRecord } from "@ea/institutions";
import { expect, expectTypeOf, it } from "vitest";
import {
  capture,
  context,
  offer,
  ref,
  review,
  scope,
} from "../../../../tests/fixtures/offer-conditions.ts";
import { createOfferConditionsVerifier } from "./offer-conditions.ts";
import {
  type ExactOfferEvidenceSnapshot,
  inspectOfferEvidenceAt,
  inspectOfferEvidenceAtMicros,
  type OfferEvidenceSnapshot,
} from "./offer-evidence-at.ts";
import { provideOfferEvidence } from "./offer-evidence-provider.ts";
import type { countDestinationsHiddenByMissingData } from "./offer-inventory-summary.ts";
import type { OfferReference } from "./offer-scope.ts";

type Data = OfferEvidenceSnapshot["data"];
type Recorded = Data["captures"][number];
const now = new Date("2026-10-10T12:00:00Z");
const future = new Date(now.getTime() + 1);
const today = "2026-10-10";
const capturedAt = new Date("2026-06-30");
const selected = [{ scope, selection: ["A"] }];
const serverContext = { ...context, centreId: null, studyPlanId: null };
const pending = { status: "not_analyzed" };
const confirmed = { status: "accredited" };
const rule = {
  id: "term",
  institutionId: "origin",
  type: "period",
  status: "published",
  degreeId: "degree",
  centreId: null,
  studyPlanId: null,
  previousId: null,
  validFrom: "2026-01-01",
  validUntil: null,
  params: { compatible: { S1: ["S1"] } },
  sourceUrl: ref("scope").sourceUrl,
  sourceQuote: "El semestre debe coincidir con la estancia.",
} satisfies RuleRecord;

function guideSource(id: string) {
  const extractionId = `ext-${id}`,
    sourceUrl = `https://example.org/${id}`;
  const fragments = [
    { field: "code", id: `code-${id}`, text: id },
    { field: "period", id: `term-${id}`, text: "S1" },
    { field: "languages", id: `lang-${id}`, text: "en" },
  ];
  const record = {
    ...capture(),
    capturedAt,
    institutionId: "destination",
    sourceUrl,
    extractionId,
    sourceId: `src-${id}`,
    captureId: `cap-${id}`,
    fragments,
  };
  return record;
}

function guide(id: string, reference: OfferReference) {
  const record = guideSource(id);
  const { extractionId, sourceUrl } = record;
  const version = {
    editionId: id,
    courseId: `course-${id}`,
    institutionId: "destination",
    academicYear: "2026-27",
    code: id,
    title: `Ejemplo ${id}`,
    status: "published" as const,
    publishedAt: new Date("2026-08-03"),
    extractionId,
    sourceUrl,
    periodNormalized: "S1" as const,
    fieldFragmentRefs: {
      code: [`code-${id}`],
      period: [`term-${id}`],
      languages: [`lang-${id}`],
    },
  };
  const citation = (fragmentId: string, sourceQuote: string) => ({
    extractionId,
    sourceUrl,
    fragmentId,
    sourceQuote,
    reviewed: true,
  });
  const identity = { editionId: id, courseId: version.courseId, reference };
  return {
    record,
    version,
    edition: {
      ...structuredClone(version),
      periodRaw: "S1",
      languages: ["en"],
    },
    publication: {
      version,
      supersededByEditionId: null,
      citation: citation(`code-${id}`, id),
    },
    teaching: {
      ...identity,
      extractionId,
      period: citation(`term-${id}`, "S1"),
      languages: [citation(`lang-${id}`, "en")],
    },
    identity,
  };
}
function example() {
  const annex = { ...capture(), capturedAt };
  function statement(id: string, text: string) {
    annex.fragments.push({ field: "section", id, text });
    return { ...ref("scope"), fragmentId: id, sourceQuote: text };
  }
  const conditions = [review()];
  const check = createOfferConditionsVerifier(conditions, [annex])(scope, {
    context,
    asOf: today,
    offers: [offer()],
  });
  if (check.status !== "accredited") throw Error(check.reason);
  const { reference } = check;
  const a = guide("A", reference),
    b = guide("B", reference);
  const guides = [a, b];
  const data: Data = {
    conditions,
    captures: [annex, a.record, b.record],
    editions: guides.map((g) => g.edition),
    publications: guides.map((g) => g.publication),
    teachingReviews: guides.map((g) => g.teaching),
    links: guides.map((g) => ({
      ...g.identity,
      guideExtractionId: g.version.extractionId,
      citation: statement(
        `list-${g.version.code}`,
        `Norte S1 incluye ${g.version.code}.`,
      ),
    })),
    rules: [structuredClone(rule)],
    ruleReviews: [
      {
        reference,
        rule: structuredClone(rule),
        citation: statement("term", rule.sourceQuote),
        linkCitation: statement(
          "applies",
          "La regla de semestre se aplica al Norte S1.",
        ),
      },
    ],
    history: { asOf: today, ruleIds: [rule.id], replacements: [] },
  };
  return { data, a, b, annex };
}
type Reviews = OfferEvidenceSnapshot["latestReviews"];
function decision(captureId: string, decidedAt = new Date("2026-08-01")) {
  return { captureId, decision: "published" as const, decidedAt };
}
const stable = [decision("capture"), decision("cap-B")];
const current = [...stable, decision("cap-A")];
function snapshot(
  data: Data,
  observedAt: Date | null = now,
  latestReviews: Reviews = current,
): OfferEvidenceSnapshot {
  return {
    observedAt,
    latestReviews,
    data,
    context: serverContext,
    offers: [offer()],
  };
}
function run(
  data: Data,
  instant = now,
  requests: Parameters<typeof inspectOfferEvidenceAt>[2] = [{ scope }],
  latestReviews: Reviews = current,
) {
  const result = inspectOfferEvidenceAt(
    instant,
    snapshot(data, instant, latestReviews),
    requests,
  );
  if (result.status !== "inspected") throw Error(result.status);
  return result;
}
function ready(
  data: Data,
  instant = now,
  requests: Parameters<typeof inspectOfferEvidenceAt>[2] = [{ scope }],
  latestReviews: Reviews = current,
) {
  const [row] = run(data, instant, requests, latestReviews).rows;
  if (row?.status !== "ready") throw Error(row?.reason);
  return row;
}
function raw(data: Data) {
  const [row] = provideOfferEvidence(data, [{ scope }], {
    asOf: today,
    context: serverContext,
    offers: [offer()],
  });
  if (row?.status !== "ready") throw Error(row?.reason);
  return row;
}
function replaceA(
  x: ReturnType<typeof example>,
  change: Partial<Recorded>,
): Data {
  return {
    ...x.data,
    captures: [x.annex, { ...x.a.record, ...change }, x.b.record],
  };
}
function publish(g: ReturnType<typeof guide>, at: Date) {
  g.edition.publishedAt = new Date(at);
  g.version.publishedAt = new Date(at);
}
it("keeps verified evidence for both guides without a count or input mutation", () => {
  const { data } = example();
  const original = structuredClone(data);
  const observed = run(data);
  expect(observed.observedAt).toBe(now.toISOString());
  expect(observed.coverage).toBeNull();
  const { basis, ...prior } = raw(data);
  expect(basis).toBe("batch");
  expect(observed.rows).toEqual([{ ...prior, selectionOnly: false }]);
  expect(prior.entries).toMatchObject(
    ["A", "B"].map((editionId) => ({
      editionId,
      result: confirmed,
      teaching: { period: confirmed, languages: confirmed },
    })),
  );
  expect(prior.rules[0]).toMatchObject(confirmed);
  expect(data).toEqual(original);
  expect(run(data)).toEqual(observed);
});

it.each([null, new Date(NaN), future, new Date(now.getTime() - 1)])(
  "refuses an absent, invalid or different read stamp %s",
  (stamp) => {
    expect(
      inspectOfferEvidenceAt(now, snapshot(example().data, stamp), selected),
    ).toEqual({ status: "unverified_instant", coverage: null });
  },
);
it("never falls back to request time or overwrites the server day with an extra field", () => {
  const x = example();
  publish(x.a, future);
  const input = { ...snapshot(x.data), asOf: "2027-01-01" };
  const request = {
    scope: { ...scope, asOf: "2027-01-01" },
    asOf: "2027-01-01",
    observedAt: future,
    serverInstant: future,
  };
  const res = inspectOfferEvidenceAt(now, input, [request]);
  expect(res).toEqual(run(x.data));
  expect(res).toMatchObject({
    asOf: today,
    rows: [{ entries: [{ teaching: null }, { result: confirmed }] }],
  });
  expect(inspectOfferEvidenceAt(new Date(NaN), input, [request]).status).toBe(
    "unverified_instant",
  );
});

it.each([
  ["2026-03-28T22:59:59.999Z", "2026-03-28"],
  ["2026-03-28T23:00:00Z", "2026-03-29"],
  ["2026-03-29T00:59:59.999Z", "2026-03-29"],
  ["2026-03-29T01:00:00Z", "2026-03-29"],
  ["2026-03-29T22:00:00Z", "2026-03-30"],
  ["2026-10-24T22:00:00Z", "2026-10-25"],
  ["2026-10-25T00:59:59.999Z", "2026-10-25"],
  ["2026-10-25T01:00:00Z", "2026-10-25"],
  ["2026-10-25T22:59:59.999Z", "2026-10-25"],
  ["2026-10-25T23:00:00Z", "2026-10-26"],
])("derives Madrid date at %s", (instant, expected) => {
  expect(run(example().data, new Date(instant), []).asOf).toBe(expected);
});
it("distinguishes both Madrid 02:30 readings by the actual instant", () => {
  const x = example();
  publish(x.a, new Date("2026-10-25T01:00:00Z"));
  const early = ready(x.data, new Date("2026-10-25T00:30:00Z"));
  const late = ready(x.data, new Date("2026-10-25T01:30:00Z"));
  expect(early.entries[0]).toMatchObject({ result: pending, teaching: null });
  expect(late.entries[0]?.result).toMatchObject(confirmed);
  expect(early.rules[0]).toMatchObject({
    ...pending,
    reason: "unverified_history",
  });
});
it("accepts equality, rejects a millisecond later without affecting B", () => {
  const x = example();
  publish(x.a, now);
  expect(
    ready(replaceA(x, { reviewDecidedAt: now }), now, selected, [
      ...stable,
      decision("cap-A", now),
    ]).entries[0]?.result,
  ).toMatchObject(confirmed);
  publish(x.a, future);
  const before = raw(x.data),
    after = ready(x.data);
  expect(before.entries[0]?.result).toMatchObject(confirmed);
  expect(after.entries[0]).toMatchObject({
    result: { ...pending, reason: "missing_guide_citation" },
    teaching: null,
  });
  expect(after.entries[1]).toEqual(before.entries[1]);
  expect(after.rules).toEqual(before.rules);
});
it.each([
  { capturedAt: null },
  { capturedAt: new Date(NaN) },
  { capturedAt: future },
  { capturedAt: new Date("2026-07-02") },
  { extractedAt: future },
  { extractedAt: new Date(NaN) },
  { reviewDecidedAt: future },
  { reviewDecidedAt: null },
  { reviewDecidedAt: new Date("2026-06-29") },
  { reviewDecision: "rejected" },
  { reviewDecision: "in_review" },
  { reviewDecision: null },
  { sourceStatus: "retired" },
  { captureStatus: "unavailable" },
] satisfies Partial<Recorded>[])(
  "keeps unrelated B and its citations for %j",
  (change) => {
    const x = example();
    const row = ready(replaceA(x, change));
    expect(row.entries[0]).toMatchObject({ result: pending, teaching: null });
    expect(row.entries[1]).toEqual(raw(x.data).entries[1]);
  },
);
it("takes the latest decision from a separate read even if the cached batch contains only old positives", () => {
  const x = example();
  const old = decision("cap-A");
  const rejected = { ...decision("CAP-A", now), decision: "rejected" as const };
  const conflict = { ...old, decision: "rejected" as const };
  const original = raw(x.data);
  expect(original.entries[0]?.result).toMatchObject(confirmed);
  for (const heads of [
    [],
    [rejected],
    [conflict],
    [decision("cap-A", now)],
    [old, old],
    [old, rejected],
    [rejected, old],
    [old, conflict],
    [{ ...old, decision: "in_review" as const }],
    [decision("cap-A", future)],
  ]) {
    const observed = ready(x.data, now, [{ scope }], [...stable, ...heads]);
    expect(observed.entries[0]).toMatchObject({
      result: pending,
      teaching: null,
    });
    expect(observed.entries[1]).toEqual(original.entries[1]);
    expect(observed.rules).toEqual(original.rules);
  }
  expect(run(x.data, now, [{ scope }], null).rows).toEqual([
    { ...pending, reason: "unreviewed_source" },
  ]);
});
it("permits a later review of an existing publication only when that decision is already visible", () => {
  const x = example();
  const data = replaceA(x, { reviewDecidedAt: future });
  const reviews = [...stable, decision("cap-A", future)];
  expect(raw(data).entries[0]?.result).toMatchObject(confirmed);
  expect(ready(data, now, selected, reviews).entries[0]).toMatchObject({
    result: pending,
    teaching: null,
  });
  expect(
    ready(data, future, selected, reviews).entries[0]?.result,
  ).toMatchObject(confirmed);
});
it("requires capture, extraction, publication and review even when the visible times coincide", () => {
  const x = example();
  const reviews = [...stable, decision("cap-A", now)];
  const data = replaceA(x, {
    capturedAt: now,
    extractedAt: now,
    reviewDecidedAt: now,
  });
  publish(x.a, now);
  expect(ready(data, now, selected, reviews).entries[0]?.result).toMatchObject(
    confirmed,
  );
  publish(x.a, new Date(now.getTime() - 1));
  expect(ready(data, now, selected, reviews).entries[0]?.result).toEqual({
    ...pending,
    reason: "guide_source_mismatch",
  });
});
it("does not make two consistent extractions of a single capture ambiguous", () => {
  const x = example();
  const extra = {
    ...x.a.record,
    extractionId: "second",
    fragments: [],
    extractedAt: new Date("2026-07-14"),
  };
  expect(ready({ ...x.data, captures: [extra, ...x.data.captures] })).toEqual(
    ready(x.data),
  );
});
it("keeps an old projection with no capture timestamp pending without borrowing the extraction time", () => {
  const x = example();
  Reflect.deleteProperty(x.a.record, "capturedAt");
  expect(raw(x.data).entries[0]?.result).toMatchObject(confirmed);
  expect(ready(x.data).entries).toMatchObject([
    { result: pending, teaching: null },
    { result: confirmed },
  ]);
});
it("withholds the whole offer if the only annex review is later, without previous fallback", () => {
  const x = example();
  x.annex.reviewDecidedAt = future;
  expect(raw(x.data).rules[0]).toMatchObject(confirmed);
  expect(
    run(
      x.data,
      now,
      [{ scope }],
      [decision("capture", future), decision("cap-A"), decision("cap-B")],
    ).rows,
  ).toEqual([{ ...pending, reason: "unreviewed_source" }]);
});

it.each([false, true])(
  "a different extraction cannot conceal withdrawal under the same capture (reverse=%s)",
  (reverse) => {
    const x = example();
    const withdrawn: Recorded = {
      ...x.a.record,
      captureId: "CAP-A",
      extractionId: "another",
      fragments: [],
      reviewDecision: "rejected",
      reviewDecidedAt: now,
    };
    const captures = [...x.data.captures, withdrawn];
    const data = {
      ...x.data,
      captures: reverse ? captures.reverse() : captures,
    };
    expect(raw(data).entries[0]?.result).toMatchObject(confirmed);
    expect(ready(data, now, selected).entries[0]).toMatchObject({
      result: pending,
      teaching: null,
    });
    expect(ready(data).entries[1]?.result).toMatchObject(confirmed);
  },
);
it("retains a conflicting later decision and never picks the older publication", () => {
  const x = example();
  for (const decision of ["published", "rejected", "in_review"] as const) {
    const conflict = {
      ...x.a.record,
      extractionId: "other",
      reviewDecision: decision,
      reviewDecidedAt: future,
      fragments: [],
    };
    const data = { ...x.data, captures: [...x.data.captures, conflict] };
    expect(ready(data).entries[0]?.result).toMatchObject(pending);
  }
});
it("another capture of a retired source blocks that source alone", () => {
  const x = example();
  const retired: Recorded = {
    ...x.a.record,
    sourceStatus: "retired",
    captureId: "other",
    extractionId: "other",
    fragments: [],
  };
  const data = { ...x.data, captures: [...x.data.captures, retired] };
  expect(ready(data).entries).toMatchObject([
    { result: pending },
    { result: confirmed },
  ]);
});
it("an unrelated withdrawal cannot poison a valid capture of the same active source", () => {
  const x = example();
  const other: Recorded = {
    ...x.a.record,
    reviewDecision: "rejected",
    captureId: "other",
    extractionId: "other",
    fragments: [],
  };
  expect(ready({ ...x.data, captures: [...x.data.captures, other] })).toEqual(
    ready(x.data),
  );
});
it("a late duplicate cannot resolve an ambiguity by disappearing", () => {
  const x = example();
  const duplicate = structuredClone(x.a.publication);
  duplicate.version.publishedAt = future;
  const data = { ...x.data, publications: [...x.data.publications, duplicate] };
  expect(ready(data).entries[0]?.result).toEqual({
    ...pending,
    reason: "ambiguous_publication",
  });
  const repeated = { ...x.a.record, reviewDecidedAt: future };
  expect(
    ready({ ...x.data, captures: [...x.data.captures, repeated] }).entries[0]
      ?.result,
  ).toEqual({ ...pending, reason: "ambiguous_source" });
});
it("retains supersession even if the successor is missing or later than the read", () => {
  const x = example();
  const replacement = {
    ...x.a.publication,
    supersededByEditionId: "successor",
  };
  const successor = structuredClone(x.a.publication);
  successor.version.editionId = "successor";
  successor.version.publishedAt = future;
  successor.version.extractionId = "unavailable";
  for (const other of [[], [successor]]) {
    const data = {
      ...x.data,
      publications: [replacement, x.b.publication, ...other],
    };
    expect(ready(data, now, selected).entries[0]).toMatchObject({
      result: { ...pending, reason: "superseded_edition" },
      teaching: null,
    });
    expect(ready(data).entries[1]?.result).toMatchObject(confirmed);
  }
});
it("withdrawing the current version never revives its predecessor", () => {
  const x = example();
  const courseId = x.a.version.courseId;
  x.b.version.courseId = courseId;
  x.b.edition.courseId = courseId;
  x.b.teaching.courseId = courseId;
  publish(x.b, new Date("2026-09-10"));
  const data = {
    ...x.data,
    links: x.data.links.map((l) => ({ ...l, courseId })),
    publications: [
      { ...x.a.publication, supersededByEditionId: "B" },
      x.b.publication,
    ],
  };
  const old = {
    result: { ...pending, reason: "superseded_edition" },
    teaching: null,
  };
  expect(ready(data).entries).toMatchObject([old, { result: confirmed }]);
  const withdrawal = [
    decision("capture"),
    decision("cap-A"),
    { ...decision("cap-B", now), decision: "rejected" as const },
  ];
  expect(ready(data, now, [{ scope }], withdrawal).entries).toMatchObject([
    old,
    { result: pending, teaching: null },
  ]);
  expect(ready(data, now, selected, withdrawal).entries).toMatchObject([old]);
});
it("keeps full publication ownership even outside the selection", () => {
  const x = example();
  const shared = structuredClone(x.b.publication);
  shared.version.extractionId = x.a.version.extractionId;
  shared.version.publishedAt = future;
  const data = { ...x.data, publications: [x.a.publication, shared] };
  expect(ready(data, now, selected).entries[0]).toMatchObject({
    result: confirmed,
    teaching: { ...pending, reason: "ambiguous_teaching_evidence" },
  });
});

it("retains missing, incomplete, mismatched and positive replacement evidence", () => {
  const x = example();
  const seen = { asOf: today, ruleIds: ["term"], replacements: [] };
  for (const history of [
    null,
    { ...seen, ruleIds: [] },
    { ...seen, asOf: "2026-10-09" },
  ]) {
    expect(ready({ ...x.data, history }).rules[0]).toEqual({
      ...pending,
      reason: "unverified_history",
      ruleId: "term",
    });
  }
  const history = {
    ...seen,
    replacements: [{ previousRuleId: "TERM", newRuleId: "absent" }],
  };
  expect(ready({ ...x.data, history }).rules[0]).toEqual({
    ...pending,
    reason: "superseded_rule",
    ruleId: "term",
  });
});
it("a published successor contradicts an empty register even after expiry, drafts and future versions do not", () => {
  const x = example();
  const next = {
    ...rule,
    id: "next",
    previousId: "term",
    validFrom: "2026-08-01",
    validUntil: "2026-09-01",
  };
  const data = { ...x.data, rules: [rule, next] };
  expect(raw(data).rules[0]).toMatchObject(confirmed);
  expect(ready(data).rules[0]).toEqual({
    ...pending,
    reason: "unverified_history",
    ruleId: "term",
  });
  for (const successor of [
    { ...next, status: "draft" as const },
    { ...next, validFrom: "2026-11-01", validUntil: null },
  ])
    expect(
      ready({ ...x.data, rules: [rule, successor] }).rules[0],
    ).toMatchObject(confirmed);
});
it("neither partial inputs nor successful rows can pass as a complete counting batch", () => {
  const x = example();
  const data = { ...x.data, publications: [x.a.publication] };
  const result = run(data, now, [
    { scope, selection: [] },
    { scope },
    { scope: { ...scope, siteId: "missing" } },
  ]);
  expect(result.coverage).toBeNull();
  expect(result.rows).toMatchObject([
    { selectionOnly: true, entries: [] },
    {
      selectionOnly: false,
      entries: [
        { result: confirmed },
        { result: { ...pending, reason: "missing_publication" } },
      ],
    },
    pending,
  ]);
  for (const row of result.rows) expect(row).not.toHaveProperty("basis");
  expect(run(data, now, [])).toMatchObject({ coverage: null, rows: [] });
  type CountInput = Parameters<
    typeof countDestinationsHiddenByMissingData
  >[0][number];
  type Checked = Extract<(typeof result.rows)[number], { status: "ready" }>;
  expectTypeOf<
    Checked & { request: { scope: typeof scope }; filter: "visible" }
  >().not.toMatchTypeOf<CountInput>();
});

it.each([-1, 0, 1])(
  "retains a citation-only owner outside the request at %i ms",
  (delta) => {
    const x = example();
    const when = new Date(now.getTime() + delta);
    publish(x.b, when);
    x.b.publication.citation = structuredClone(x.a.publication.citation);
    const old = structuredClone(x.data);
    const expected = {
      result: { ...pending, reason: "guide_fragment_mismatch" },
      teaching: null,
    };
    expect(raw(x.data).entries[0]).toMatchObject(expected);
    for (const publications of [
      x.data.publications,
      [...x.data.publications].reverse(),
    ]) {
      const row = ready({ ...x.data, publications }, now, selected);
      expect(row.entries).toMatchObject([expected]);
      expect(row.rules[0]).toMatchObject(confirmed);
    }
    expect(x.data).toEqual(old);
  },
);
it.each(["citation", "code", "title"] as const)(
  "preserves an outside %s conflict and unrelated citations",
  (kind) => {
    const x = example();
    const baseline = raw(x.data);
    const third = guide("C", x.a.identity.reference);
    publish(third, future);
    const owner = third.publication;
    const refs = owner.version.fieldFragmentRefs;
    if (kind === "citation")
      owner.citation = structuredClone(x.a.publication.citation);
    else Object.assign(refs, { [kind]: [x.a.publication.citation.fragmentId] });
    const data = { ...x.data, publications: [owner, ...x.data.publications] };
    const checked = ready(data);
    expect(checked.entries[0]).toMatchObject({
      result: { ...pending, reason: "guide_fragment_mismatch" },
      teaching: null,
    });
    expect(checked.entries[1]).toEqual(baseline.entries[1]);
    expect(checked.rules).toEqual(baseline.rules);
  },
);

function at<T>(rows: readonly T[], index: number): T {
  const item = rows[index];
  if (item === undefined) throw Error("Missing synthetic record");
  return item;
}

function withRules(rules: Data["rules"], edges: readonly [string, string][]) {
  const x = example();
  const control = { ...rule, id: "unrelated" };
  const all = [...rules, control];
  const reviews = all.map((r) => ({
    ...at(x.data.ruleReviews, 0),
    rule: structuredClone(r),
  }));
  const history = {
    asOf: today,
    ruleIds: all.map((r) => r.id),
    replacements: edges.map(([previousRuleId, newRuleId]) => ({
      previousRuleId,
      newRuleId,
    })),
  };
  const row = ready({ ...x.data, rules: all, ruleReviews: reviews, history });
  expect(row.rules.at(-1)).toMatchObject(confirmed);
  expect(row.entries).toEqual(raw(x.data).entries);
  return row.rules.slice(0, -1);
}
it("rejects a registered edge naming a different predecessor even if that predecessor is absent", () => {
  const results = withRules(
    [{ ...rule, previousId: "earlier" }],
    [["different", rule.id]],
  );
  expect(results).toMatchObject([{ ...pending, reason: "unverified_history" }]);
});
it("withholds both ends of a chain with decreasing dates in either order", () => {
  const middle = {
    ...rule,
    id: "B",
    previousId: rule.id,
    validFrom: "2026-10-11",
  };
  const end = { ...rule, id: "C", previousId: "B", validFrom: today };
  for (const rows of [
    [rule, middle, end],
    [end, middle, rule],
  ]) {
    const checked = withRules(rows, [["B", "C"]]);
    expect(checked).toMatchObject([pending, pending, pending]);
  }
});
it("isolates forks, cycles, duplicate register edges and conflicting root declarations", () => {
  const child = { ...rule, id: "B", previousId: rule.id };
  const sibling = { ...child, id: "C" };
  expect(
    withRules(
      [rule, child, sibling],
      [
        [rule.id, "B"],
        [rule.id, "C"],
      ],
    ),
  ).toMatchObject([pending, pending, pending]);
  expect(
    withRules(
      [{ ...rule, previousId: "B" }, child],
      [
        [rule.id, "B"],
        ["B", rule.id],
      ],
    ),
  ).toMatchObject([pending, pending]);
  expect(
    withRules(
      [rule, child],
      [
        [rule.id, "B"],
        [rule.id, "B"],
      ],
    ),
  ).toMatchObject([pending, pending]);
  expect(withRules([rule], [["missing", rule.id]])).toMatchObject([pending]);
  expect(withRules([rule, child], [[rule.id, "B"]])).toMatchObject([
    { ...pending, reason: "superseded_rule" },
    confirmed,
  ]);
});

const us = (date: Date) => BigInt(date.getTime()) * 1000n;
const instantUs = us(now) + 100n;
function precise({ data } = example()) {
  const captures = data.captures.map((c) => ({
    ...c,
    capturedAt: c.capturedAt && us(c.capturedAt),
    extractedAt: us(c.extractedAt),
    reviewId: c.captureId,
    reviewDecidedAt: c.reviewDecidedAt && us(c.reviewDecidedAt),
  }));
  const editions = data.editions.map((e) => ({
    ...e,
    publishedAt: e.publishedAt && us(e.publishedAt),
  }));
  const publications = data.publications.map((p) => ({
    ...p,
    version: {
      ...p.version,
      publishedAt: p.version.publishedAt && us(p.version.publishedAt),
    },
  }));
  const latestReviews = current.map((h) => ({
    ...h,
    id: h.captureId,
    decidedAt: us(h.decidedAt),
  }));
  return {
    context: serverContext,
    offers: [offer()],
    observedAt: instantUs,
    latestReviews,
    data: { ...data, captures, editions, publications },
  } satisfies ExactOfferEvidenceSnapshot;
}
function exactRow(input: ExactOfferEvidenceSnapshot, instant = instantUs) {
  const response = inspectOfferEvidenceAtMicros(instant, input, [{ scope }]);
  if (response.status !== "inspected") throw Error(response.status);
  expect(response.observedAtMicros).toBe(instant.toString());
  expect(response.coverage).toBeNull();
  const [row] = response.rows;
  if (row?.status !== "ready") throw Error("Missing row");
  return row;
}
it("T2 compares publication and server before the millisecond conversion", () => {
  const input = precise();
  const baseline = exactRow(input);
  expect(baseline.entries).toMatchObject([
    { result: confirmed },
    { result: confirmed },
  ]);
  for (const delta of [-1n, 0n, 1n, 800n]) {
    at(input.data.editions, 0).publishedAt = instantUs + delta;
    at(input.data.publications, 0).version.publishedAt = instantUs + delta;
    const row = exactRow(input);
    expect(row.entries[0]?.result).toMatchObject(
      delta <= 0n ? confirmed : pending,
    );
    expect(row.entries[1]).toEqual(baseline.entries[1]);
  }
});
it("T3 compares extraction and decision before the millisecond conversion", () => {
  const input = precise();
  const a = at(input.data.captures, 1);
  const t = us(new Date("2026-08-01")) + 100n;
  at(input.latestReviews, 2).decidedAt = t;
  a.reviewDecidedAt = t;
  for (const delta of [0n, 800n]) {
    a.extractedAt = t + delta;
    expect(exactRow(input).entries[0]?.result).toMatchObject(
      delta === 0n ? confirmed : pending,
    );
  }
});
it("T4 requires the same read at native precision", () => {
  const input = precise();
  input.observedAt += 800n;
  expect(inspectOfferEvidenceAtMicros(instantUs, input, selected)).toEqual({
    status: "unverified_instant",
    coverage: null,
  });
});
it("does not collapse different capture, review or version stamps, including ties on distinct review IDs", () => {
  const input = precise();
  const a = at(input.data.captures, 1);
  const original = structuredClone(input);
  a.capturedAt = a.extractedAt + 1n;
  expect(exactRow(input).entries[0]?.result).toMatchObject(pending);
  a.capturedAt = at(original.data.captures, 1).capturedAt;
  at(input.latestReviews, 2).decidedAt += 1n;
  expect(exactRow(input).entries[0]?.result).toMatchObject(pending);
  at(input.latestReviews, 2).decidedAt -= 1n;
  a.reviewId = "stale";
  expect(exactRow(input).entries[0]?.result).toMatchObject(pending);
  a.reviewId = a.captureId;
  at(input.data.editions, 0).publishedAt = us(new Date("2026-08-03")) + 1n;
  expect(exactRow(input).entries[0]?.result).toMatchObject(pending);
});
it("checks extraction against publication before reducing precision, even if a review came later", () => {
  const input = precise();
  const a = at(input.data.captures, 1);
  at(input.data.editions, 0).publishedAt = a.extractedAt;
  at(input.data.publications, 0).version.publishedAt = a.extractedAt;
  expect(exactRow(input).entries[0]?.result).toMatchObject(confirmed);
  a.extractedAt += 1n;
  expect(exactRow(input).entries[0]?.result).toMatchObject(pending);
});
it("never loses a disputed fragment even when publication falls one microsecond later", () => {
  const input = precise();
  at(input.data.publications, 1).citation = structuredClone(
    at(input.data.publications, 0).citation,
  );
  at(input.data.editions, 1).publishedAt = instantUs + 1n;
  at(input.data.publications, 1).version.publishedAt = instantUs + 1n;
  expect(exactRow(input).entries[0]?.result).toMatchObject({
    ...pending,
    reason: "guide_fragment_mismatch",
  });
});

it("checks an exact decision against the instant even when both stamps display the same millisecond", () => {
  const input = precise();
  const a = at(input.data.captures, 1);
  const review = at(input.latestReviews, 2);
  for (const delta of [-1n, 0n, 1n]) {
    review.decidedAt = instantUs + delta;
    a.reviewDecidedAt = review.decidedAt;
    const before = structuredClone(input);
    const row = exactRow(input);
    expect(row.entries[0]?.result).toMatchObject(
      delta <= 0n ? confirmed : pending,
    );
    expect(row.entries[1]?.result).toMatchObject(confirmed);
    expect(input).toEqual(before);
  }
});
it("withholds conflicting capture timestamps and rejects missing or multiple latest heads", () => {
  const input = precise();
  const a = at(input.data.captures, 1);
  if (a.capturedAt === null) throw Error("Missing synthetic clock");
  const extra = {
    ...a,
    capturedAt: a.capturedAt + 1n,
    extractionId: "extra",
    fragments: [],
  };
  const shifted = {
    ...input,
    data: { ...input.data, captures: [...input.data.captures, extra] },
  };
  expect(exactRow(shifted).entries).toMatchObject([
    { result: pending },
    { result: confirmed },
  ]);
  const duplicate = at(input.latestReviews, 2);
  input.latestReviews.push(duplicate);
  expect(exactRow(input).entries[0]?.result).toMatchObject(pending);
  input.latestReviews.splice(2, 2);
  expect(exactRow(input).entries[0]?.result).toMatchObject(pending);
});
it("withholds a later competing publication sharing the same academic version even outside selection", () => {
  const x = example();
  const shadow = structuredClone(x.a.publication);
  shadow.version.editionId = "shadow";
  shadow.version.publishedAt = future;
  shadow.version.fieldFragmentRefs = {
    code: ["other"],
    period: [],
    languages: [],
  };
  shadow.citation.fragmentId = "other";
  const data = { ...x.data, publications: [...x.data.publications, shadow] };
  expect(ready(data, now, selected).entries[0]?.result).toEqual({
    ...pending,
    reason: "ambiguous_publication",
  });
  expect(ready(data).entries[1]).toEqual(raw(x.data).entries[1]);
});

// Two distinct referenced extractions, with a single capture and review.
function sharedGuide() {
  const x = example();
  const { captureId, sourceId, sourceUrl } = x.a.record;
  Object.assign(x.b.record, { captureId, sourceId, sourceUrl });
  x.b.publication.citation.sourceUrl = sourceUrl;
  x.b.version.sourceUrl = x.b.edition.sourceUrl = sourceUrl;
  x.b.teaching.period.sourceUrl = sourceUrl;
  at(x.b.teaching.languages, 0).sourceUrl = sourceUrl;
  const input = precise(x);
  input.observedAt = us(now);
  input.latestReviews.splice(1, 1);
  const b = at(input.data.captures, 2);
  return { x, input, b, head: at(input.latestReviews, 1) };
}

it.each([false, true])(
  "covers only the referenced extractions at or before review (reverse=%s)",
  (reverse) => {
    const { input, x, b, head } = sharedGuide();
    if (reverse) input.data.captures.reverse();
    const before = exactRow(input, us(now));
    expect(before.entries).toMatchObject([
      { result: confirmed, teaching: { period: confirmed } },
      { result: confirmed, teaching: { period: confirmed } },
    ]);
    for (const delta of [-1000n, -1n, 0n, 1n, 1000n]) {
      b.extractedAt = head.decidedAt + delta;
      const copy = structuredClone(input);
      const row = exactRow(input, us(now));
      expect(input).toEqual(copy);
      expect(row.entries[0]).toEqual(before.entries[0]);
      expect(row.entries[1]).toMatchObject(
        delta > 0n
          ? {
              result: { ...pending, reason: "unreviewed_source" },
              teaching: null,
            }
          : { result: confirmed, teaching: { period: confirmed } },
      );
      if (delta % 1000n === 0n) {
        x.b.record.extractedAt = new Date(Number(b.extractedAt / 1000n));
        const captures = [...x.data.captures];
        if (reverse) captures.reverse();
        expect(row).toEqual(
          ready(
            { ...x.data, captures },
            now,
            [{ scope }],
            [decision("capture"), decision("cap-A")],
          ),
        );
      }
    }
  },
);

it.each([false, true])(
  "keeps citations from the reviewed annex extraction (reverse=%s)",
  (reverse) => {
    const input = precise();
    const before = exactRow(input);
    const annex = at(input.data.captures, 0);
    const time = at(input.latestReviews, 0).decidedAt;
    const extra = { ...annex, extractionId: "other", fragments: [] };
    input.data.captures.push(extra);
    if (reverse) input.data.captures.reverse();
    for (const delta of [-1n, 0n, 1n]) {
      extra.extractedAt = time + delta;
      expect(exactRow(input)).toEqual(before);
    }
    annex.extractedAt = time + 1n;
    extra.extractedAt = time;
    expect(
      inspectOfferEvidenceAtMicros(instantUs, input, selected),
    ).toMatchObject({
      rows: [{ ...pending, reason: "unreviewed_source" }],
    });
  },
);

it.each([false, true])(
  "does not erase original disagreements on a late extraction (reverse=%s)",
  (reverse) => {
    for (const change of [
      { reviewDecision: "rejected" as const },
      { reviewId: "another" },
      { reviewDecidedAt: null },
      { reviewDecidedAt: us(new Date("2026-08-01")) + 1n },
      { capturedAt: us(capturedAt) + 1n },
      { normalizedTextSha256: "c".repeat(64) },
      { sourceStatus: "retired" as const },
    ]) {
      const input = precise();
      const a = at(input.data.captures, 1);
      const extra = {
        ...a,
        ...change,
        extractionId: "extra",
        fragments: [],
        extractedAt: at(input.latestReviews, 2).decidedAt + 1n,
      };
      const captures = [...input.data.captures, extra];
      if (reverse) captures.reverse();
      expect(
        exactRow({ ...input, data: { ...input.data, captures } }).entries,
      ).toMatchObject([
        { result: pending, teaching: null },
        { result: confirmed },
      ]);
    }
  },
);

it("does not restore a capture outside the representable date range", () => {
  const input = precise();
  at(input.data.captures, 1).capturedAt = -8640000000000000001n;
  expect(exactRow(input).entries).toMatchObject([
    { result: pending, teaching: null },
    { result: confirmed },
  ]);
});

it.each([false, true])(
  "rejects a head ID shared by different captures (reverse=%s)",
  (reverse) => {
    const input = precise();
    const duplicate = at(input.latestReviews, 1).id;
    at(input.latestReviews, 2).id = duplicate;
    at(input.data.captures, 1).reviewId = duplicate;
    if (reverse) {
      input.latestReviews.reverse();
      input.data.captures.reverse();
    }
    const row = exactRow(input);
    expect(row.entries).toMatchObject([
      { result: pending, teaching: null },
      { result: pending, teaching: null },
    ]);
    expect(row.rules[0]).toMatchObject(confirmed);
  },
);

it.each(["citation", "code", "title"] as const)(
  "retains competing %s claims with a different spelling of the same fragment",
  (kind) => {
    const input = precise();
    const first = at(input.data.publications, 0);
    const second = at(input.data.publications, 1);
    if (!first.citation) throw Error("Missing citation");
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const a = at(input.data.captures, 1);
    a.fragments = a.fragments.map((f) =>
      f.field === "code" ? { ...f, id } : f,
    );
    first.citation = { ...first.citation, fragmentId: id };
    first.version.fieldFragmentRefs = {
      ...first.version.fieldFragmentRefs,
      code: [id],
    };
    at(input.data.editions, 0).fieldFragmentRefs = structuredClone(
      first.version.fieldFragmentRefs,
    );
    expect(exactRow(input).entries[0]?.result).toMatchObject(confirmed);
    if (kind === "citation")
      second.citation = { ...first.citation, fragmentId: id.toUpperCase() };
    else
      second.version.fieldFragmentRefs = {
        ...second.version.fieldFragmentRefs,
        [kind]: [id.toUpperCase()],
      };
    for (const delta of [-1n, 0n, 1n]) {
      at(input.data.editions, 1).publishedAt = second.version.publishedAt =
        instantUs + delta;
      for (const publications of [
        input.data.publications,
        [...input.data.publications].reverse(),
      ]) {
        const result = inspectOfferEvidenceAtMicros(
          instantUs,
          { ...input, data: { ...input.data, publications } },
          selected,
        );
        expect(result).toMatchObject({
          rows: [{ entries: [{ result: pending, teaching: null }] }],
        });
      }
    }
  },
);

function separateClaim(role: "citation" | "linkCitation") {
  const input = precise();
  const review = at(input.data.ruleReviews, 0);
  const ref = review[role];
  if (!ref) throw Error("Missing statement");
  const sibling = { ...rule, id: "sibling" };
  input.data.rules = [rule, sibling];
  input.data.ruleReviews = [review, { ...review, rule: sibling }];
  input.data.history = {
    asOf: today,
    ruleIds: [rule.id, sibling.id],
    replacements: [],
  };
  const head = {
    ...at(input.latestReviews, 0),
    captureId: "claim",
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  };
  const claim = {
    ...at(input.data.captures, 0),
    captureId: head.captureId,
    extractionId: "claim-ext",
    reviewId: head.id,
    fragments: [{ field: "section", id: "claim-text", text: ref.sourceQuote }],
  };
  review[role] = {
    ...ref,
    extractionId: claim.extractionId,
    fragmentId: "claim-text",
  };
  input.data.captures.push(claim);
  input.latestReviews.push(head);
  return { input, claim, head };
}

for (const role of ["citation", "linkCitation"] as const) {
  for (const outside of ["headless", "distinct", "rejected"]) {
    it.each([
      { upper: false, reverse: false },
      { upper: false, reverse: true },
      { upper: true, reverse: false },
      { upper: true, reverse: true },
    ])(
      `withholds ${role} when a ${outside} row claims its decision (upper=$upper, reverse=$reverse)`,
      ({ upper, reverse }) => {
        const { input, claim, head } = separateClaim(role);
        const baseline = exactRow(input);
        expect(baseline.rules).toMatchObject([confirmed, confirmed]);
        input.data.captures.push({
          ...claim,
          captureId: "outside",
          extractionId: "outside-ext",
          reviewId: upper ? head.id.toUpperCase() : head.id,
          reviewDecision: outside === "rejected" ? "rejected" : "published",
          fragments: [],
        });
        if (outside === "distinct")
          input.latestReviews.push({
            ...head,
            captureId: "outside",
            id: "other",
          });
        if (reverse) {
          input.data.captures.reverse();
          input.latestReviews.reverse();
        }
        const result = exactRow(input);
        expect(result.entries).toEqual(baseline.entries);
        expect(result.rules).toEqual([
          { ...pending, ruleId: rule.id, reason: "unreviewed_source" },
          baseline.rules[1],
        ]);
      },
    );
  }

  it.each([false, true])(
    `withholds the whole offer when ${role} contests its sole annex decision (upper=%s)`,
    (upper) => {
      const { input, claim } = separateClaim(role);
      const annexId = at(input.data.captures, 0).reviewId;
      const read = () =>
        inspectOfferEvidenceAtMicros(instantUs, input, [
          { scope, selection: [] },
        ]);
      expect(read()).toMatchObject({
        rows: [{ status: "ready", entries: [], rules: [confirmed, confirmed] }],
      });
      claim.reviewId = upper ? annexId.toUpperCase() : annexId;
      for (let order = 0; order < 2; order++) {
        const result = read();
        if (result.status !== "inspected") throw Error(result.status);
        expect(result.rows).toEqual([
          { ...pending, reason: "unreviewed_source" },
        ]);
        expect(result.rows[0]).not.toHaveProperty("rules");
        input.data.captures.reverse();
        input.latestReviews.reverse();
      }
    },
  );
}

it("keeps coherent extractions and unrelated withdrawals without inferring missing decision IDs", () => {
  const input = precise();
  const baseline = exactRow(input);
  const a = at(input.data.captures, 1);
  const extra = { ...a, extractionId: "extra", fragments: [] };
  const outside = {
    ...extra,
    captureId: "outside",
    extractionId: "outside-ext",
  };
  for (const reviewId of [null, "withdrawn"]) {
    const other = { ...outside, reviewId, reviewDecision: "rejected" as const };
    const captures = [...input.data.captures, extra, other];
    expect(exactRow({ ...input, data: { ...input.data, captures } })).toEqual(
      baseline,
    );
  }
  const captures = input.data.captures.map((row) =>
    row === a ? { ...row, reviewId: null } : row,
  );
  expect(
    exactRow({ ...input, data: { ...input.data, captures } }).entries,
  ).toMatchObject([{ result: pending, teaching: null }, { result: confirmed }]);
});
