import { expect, it, vi } from "vitest";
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
  type EditorialEvidenceSnapshot,
  inspectEditorialEvidenceAtMicros as inspect,
} from "./offer-editorial-at.ts";
import * as provider from "./offer-evidence-provider.ts";

const us = (date: string) => BigInt(Date.parse(date)) * 1000n;
const now = us("2026-10-10T12:00Z") + 525n;
const publishedAt = us("2026-08-08") + 648n;
const reviewed = us("2026-08-01") + 318n;
const confirmedAt = us("2026-09-01") + 2n;
const requests = [{ scope, selection: ["ed-north"] }];
const south = { ...scope, offerId: "second", siteId: "south" };
const other = {
  ...offer(),
  id: south.offerId,
  destinationCentreId: south.siteId,
  sourceQuote: "Sede Sur, S1 de 2026-27. Dos plazas.",
};
const current = {
  context: { ...context, centreId: null, studyPlanId: null },
  offers: [offer(), other],
};
const held = {
  status: "not_analyzed",
  reason: "missing_editorial_confirmation",
};
const warning = {
  status: "not_analyzed",
  reason: "guide_year_mismatch",
  guideYear: "2025-26",
};

function reviewedCapture(c: ReturnType<typeof capture>, reviewId: string) {
  return {
    ...c,
    reviewId,
    reviewDecidedAt: reviewed,
    extractedAt: us("2026-07-01"),
    capturedAt: us("2026-06-30"),
  };
}

function offerEvidence() {
  const annex = capture();
  const citation = {
    ...ref("scope"),
    fragmentId: "list-north",
    sourceQuote: "Sede north S1 de 2026-27 incluye N1.",
  };
  annex.fragments.push({
    field: "section",
    id: citation.fragmentId,
    text: citation.sourceQuote,
  });
  annex.fragments.push({
    field: "section",
    id: "south",
    text: other.sourceQuote,
  });
  const conditions = [
    review(),
    review({
      scope: south,
      offer: other,
      scopeCitation: {
        ...ref("scope"),
        fragmentId: "south",
        sourceQuote: other.sourceQuote,
      },
    }),
  ];
  const checked = createOfferConditionsVerifier(conditions, [annex])(scope, {
    ...current,
    asOf: "2026-10-10",
  });
  if (checked.status !== "accredited") throw Error(checked.reason);
  return { annex, conditions, citation, reference: checked.reference };
}

function guideEvidence(courseId: string, academicYear: string) {
  const sourceUrl = "https://example.org/north",
    extractionId = "ext-north",
    editionId = "ed-north";
  const guide = {
    ...capture(),
    institutionId: "destination",
    sourceId: "src-north",
    captureId: "cap-north",
    sourceUrl,
    extractionId,
    fragments: [{ id: "code-north", field: "code", text: "N1" }],
  };
  const version = {
    editionId,
    courseId,
    academicYear,
    publishedAt,
    institutionId: "destination",
    periodNormalized: scope.period,
    status: "published" as const,
    code: "N1",
    title: "Materia ficticia",
    sourceUrl,
    extractionId,
    fieldFragmentRefs: { code: ["code-north"] },
  };
  return { guide, version };
}

function data(courseId: string, academicYear: string) {
  const { annex, conditions, citation, reference } = offerEvidence();
  const { guide, version } = guideEvidence(courseId, academicYear);
  const { editionId, extractionId, sourceUrl } = version;
  return {
    conditions,
    captures: [
      reviewedCapture(annex, "annex-head"),
      reviewedCapture(guide, "guide-head"),
    ],
    publications: [
      {
        version,
        supersededByEditionId: null,
        citation: {
          extractionId,
          sourceUrl,
          fragmentId: "code-north",
          sourceQuote: "N1",
          reviewed: true,
        },
      },
    ],
    editions: [{ ...version, languages: [], periodRaw: "S1" }],
    links: [
      {
        reference,
        courseId,
        editionId,
        citation,
        guideExtractionId: extractionId,
      },
    ],
  } satisfies EditorialEvidenceSnapshot["data"];
}

function guideCitation() {
  return {
    sourceId: "src-north",
    sourceUrl: "https://example.org/north",
    captureId: "cap-north",
    extractionId: "ext-north",
    textFingerprint: "b".repeat(64),
    reviewDecidedAt: new Date("2026-08-01"),
    fragmentId: "code-north",
    fragmentField: "code",
    sourceQuote: "N1",
  };
}

// Declared independently of provider rows and editorial decisions.
function catalog(guideYear: string) {
  return {
    editionId: "ed-north",
    head: "catalog-4",
    revision: "catalog-4",
    status: "confirmed" as const,
    evidence: {
      courseId: "course-north",
      institutionId: "destination",
      guideYear,
      publishedAt,
      confirmedAt,
      guideReview: { id: "guide-head", decidedAt: reviewed },
      guideCitation: guideCitation(),
    },
  };
}

function trial(year = "2025-26", course = "course-north") {
  const binding = catalog(year);
  const approval = {
    reference: {
      scope,
      revision:
        "eb7caaddb102de5251c1575dca20d72dc953d622a3e878f8af3811130f280dca",
    },
    id: "ed-north",
    status: "confirmed" as const,
    head: "link-3",
    revision: "link-3",
    evidence: {
      courseId: "course-north",
      citation: {
        sourceId: "source",
        sourceUrl: "https://example.org/annex",
        captureId: "capture",
        extractionId: "extraction",
        textFingerprint: "b".repeat(64),
        reviewDecidedAt: new Date("2026-08-01"),
        fragmentId: "list-north",
        fragmentField: "section",
        sourceQuote: "Sede north S1 de 2026-27 incluye N1.",
      },
      guideCitation: guideCitation(),
      guideYear: year,
      publishedAt,
      confirmedAt,
      guideReview: { id: "guide-head", decidedAt: reviewed },
      linkReview: { id: "annex-head", decidedAt: reviewed },
      catalogRevision: "catalog-4",
    },
  };
  const guideHead = {
    captureId: "cap-north",
    id: "guide-head",
    decidedAt: reviewed,
    decision: "published" as const,
  };
  const annexHead = { ...guideHead, captureId: "capture", id: "annex-head" };
  const snapshot = {
    ...current,
    observedAt: now,
    data: data(course, year),
    latestReviews: [guideHead, annexHead],
    reviewHistory: {
      observedAt: now,
      completeCaptureIds: ["cap-north", "capture"],
      decisions: structuredClone([guideHead, annexHead]),
    },
    editorial: { observedAt: now, editions: [approval] },
    catalog: { observedAt: now, bindings: [binding] },
  } satisfies EditorialEvidenceSnapshot;
  return { snapshot, binding, approval, guideHead };
}

function result(snapshot: EditorialEvidenceSnapshot) {
  const original = structuredClone(snapshot);
  const audit = inspect(now, snapshot, requests);
  expect(snapshot).toStrictEqual(original);
  if (audit.status !== "inspected") throw Error(audit.status);
  expect(audit.observedAtMicros).toBe(now.toString());
  const [row] = audit.rows;
  if (row?.status !== "ready") throw Error("Missing offer");
  const [entry] = row.entries;
  if (!entry) throw Error("Missing entry");
  expect(row.coverage).toBeNull();
  expect(row.selectionOnly).toBe(true);
  expect(entry).not.toHaveProperty("teaching");
  expect(row).not.toHaveProperty("rules");
  expect(row).not.toHaveProperty("basis");
  return entry.result;
}

it("preserves the verified warning without disclosing any private proof", () => {
  const { snapshot, approval } = trial();
  const { citation, guideCitation } = approval.evidence;
  expect(result(snapshot)).toStrictEqual({
    ...warning,
    citation,
    guideCitation,
  });
  expect(JSON.stringify(inspect(now, snapshot, requests))).not.toMatch(
    /guide-head|catalog-4|course-north|reviewId|confirmedAt|publishedAt/,
  );
});

it("uses the provider only once, on the cut, even on withdrawal", () => {
  const { snapshot, guideHead } = trial();
  const spy = vi.spyOn(provider, "provideOfferEvidence");
  try {
    expect(
      result({
        ...snapshot,
        latestReviews: [
          ...snapshot.latestReviews,
          { ...guideHead, decision: "rejected" },
        ],
      }),
    ).toEqual({ status: "not_analyzed", reason: "unreviewed_source" });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0].captures[1]?.reviewDecidedAt).toBeNull();
    expect(inspect(now + 1n, snapshot, requests)).toEqual({
      status: "unverified_instant",
      coverage: null,
    });
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
  }
});

it.each(["2025-26", "2026-27"])(
  "checks the catalog and provider course for %s",
  (year) => {
    const { snapshot, approval, binding } = trial(year);
    expect(result(snapshot)).toMatchObject(
      year === "2025-26" ? warning : { status: "accredited" },
    );
    expect(result({ ...snapshot, catalog: null })).toEqual(held);
    expect(result({ ...snapshot, editorial: null })).toEqual(held);
    expect(result(trial(year, "other").snapshot)).toEqual(held);
    approval.evidence.courseId = "other";
    expect(result(snapshot)).toEqual(held);
    const bad = trial(year, "other");
    bad.approval.evidence.courseId = "other";
    expect(result(bad.snapshot)).toEqual(held);
    binding.evidence.courseId = "other";
    expect(result(snapshot)).toEqual(held);
  },
);

it.each(["2025-26", "2026-27"])(
  "requires exact guide pins independently in both decisions for %s",
  (year) => {
    const { snapshot, binding, approval, guideHead } = trial(year);
    const guide = snapshot.data.captures[1];
    if (!guide) throw Error("Missing guide");
    guide.reviewDecidedAt += 1n;
    guideHead.decidedAt += 1n;
    snapshot.reviewHistory.decisions[0] = { ...guideHead };
    expect(result(snapshot)).toEqual(held);
    binding.evidence.guideReview.decidedAt += 1n;
    expect(result(snapshot)).toEqual(held);
    approval.evidence.guideReview.decidedAt += 1n;
    expect(result(snapshot)).toMatchObject(
      year === "2025-26" ? warning : { status: "accredited" },
    );
    guide.reviewId = guideHead.id = "replacement";
    snapshot.reviewHistory.decisions[0] = { ...guideHead };
    expect(result(snapshot)).toEqual(held);
    approval.evidence.guideReview.id = "replacement";
    expect(result(snapshot)).toEqual(held);
    binding.evidence.guideReview.id = "replacement";
    expect(result(snapshot)).toMatchObject(
      year === "2025-26" ? warning : { status: "accredited" },
    );
  },
);

it("compares publication instants before projecting milliseconds", () => {
  const { snapshot, binding, approval } = trial();
  const [edition] = snapshot.data.editions,
    [publication] = snapshot.data.publications;
  if (!edition || !publication) throw Error("Missing publication");
  edition.publishedAt = publication.version.publishedAt = publishedAt + 1n;
  expect(result(snapshot)).toEqual(held);
  binding.evidence.publishedAt += 1n;
  expect(result(snapshot)).toEqual(held);
  approval.evidence.publishedAt += 1n;
  expect(result(snapshot)).toMatchObject(warning);
  edition.publishedAt = publication.version.publishedAt = now + 1n;
  expect(result(snapshot)).toEqual({
    status: "not_analyzed",
    reason: "missing_guide_citation",
  });
});

it("checks catalog time, current revision and editorial confirmation independently", () => {
  const { snapshot, binding, approval } = trial();
  binding.evidence.confirmedAt = approval.evidence.confirmedAt = now;
  expect(result(snapshot)).toMatchObject(warning);
  binding.evidence.confirmedAt += 1n;
  expect(result(snapshot)).toEqual(held);
  approval.evidence.confirmedAt += 1n;
  expect(result(snapshot)).toEqual(held);
  binding.evidence.confirmedAt = approval.evidence.confirmedAt = now;
  binding.head = binding.revision = "catalog-5";
  expect(result(snapshot)).toEqual(held);
  approval.evidence.catalogRevision = binding.head;
  expect(result(snapshot)).toMatchObject(warning);
  snapshot.catalog.observedAt -= 1n;
  expect(result(snapshot)).toEqual(held);
});

it("requires the exact annex review as well as a verified guide", () => {
  const { snapshot, approval } = trial();
  approval.evidence.linkReview.decidedAt -= 1n;
  expect(result(snapshot)).toEqual(held);
  approval.evidence.linkReview.decidedAt += 1n;
  approval.evidence.linkReview.id = "old-annex";
  expect(result(snapshot)).toEqual(held);
});

it("does not restore conditions from a future annex", () => {
  const { snapshot } = trial();
  const [annex] = snapshot.data.captures;
  const head = snapshot.latestReviews[1];
  if (!annex || !head) throw Error("Missing annex");
  annex.reviewDecidedAt = head.decidedAt = now + 1n;
  snapshot.reviewHistory.decisions[1] = { ...head };
  const audit = inspect(now, snapshot, requests);
  if (audit.status !== "inspected") throw Error(audit.status);
  const [row] = audit.rows;
  expect(row).toMatchObject({
    status: "not_analyzed",
    reason: "unreviewed_source",
  });
  for (const key of ["entries", "rules", "citations"])
    expect(row).not.toHaveProperty(key);
});

it("requires an unambiguous current catalog decision for same-year evidence", () => {
  const { snapshot, binding } = trial("2026-27");
  const withdrawn = {
    editionId: binding.editionId,
    status: "withdrawn" as const,
    head: "catalog-5",
  };
  for (const bindings of [
    [withdrawn],
    [binding, withdrawn],
    [withdrawn, binding],
    [binding, binding],
  ]) {
    expect(
      result({ ...snapshot, catalog: { observedAt: now, bindings } }),
    ).toEqual(held);
  }
  binding.evidence.confirmedAt = publishedAt - 1n;
  expect(result(snapshot)).toEqual(held);
});

it("does not accept an editorial decision from a different observation", () => {
  const { snapshot } = trial();
  snapshot.editorial.observedAt += 1n;
  expect(result(snapshot)).toEqual(held);
});

const unreviewed = { status: "not_analyzed", reason: "unreviewed_source" };

it.each(["2025-26", "2026-27"])(
  "does not mistake the UUID winner for a unique review in %s",
  (year) => {
    const { snapshot, guideHead } = trial(year);
    const history = snapshot.reviewHistory;
    const rival = {
      ...guideHead,
      id: "earlier-id",
      decision: "rejected" as const,
    };
    for (const decisions of [
      [rival, ...history.decisions],
      [...history.decisions, rival],
    ]) {
      expect(
        result({ ...snapshot, reviewHistory: { ...history, decisions } }),
      ).toEqual(unreviewed);
    }
    history.decisions.push({ ...guideHead, id: "also-published" });
    expect(result(snapshot)).toEqual(unreviewed);
  },
);

it("requires independent coverage of each history, including the annex", () => {
  const { snapshot } = trial();
  const history = snapshot.reviewHistory;
  for (const reviewHistory of [null, { ...history, observedAt: now - 1n }]) {
    const read = inspect(now, { ...snapshot, reviewHistory }, requests);
    if (read.status !== "inspected") throw Error("Missing read");
    expect(read.rows).toStrictEqual([unreviewed]);
  }
  history.completeCaptureIds = ["capture"];
  expect(result(snapshot)).toEqual(unreviewed);
  history.completeCaptureIds = ["cap-north"];
  expect(inspect(now, snapshot, requests)).toMatchObject({
    rows: [unreviewed],
  });
});

for (const decision of ["rejected", "in_review", "published"] as const) {
  it.each([-1n, 0n, 1n])(
    `checks historical ${decision} at capture offset %s µs before extraction`,
    (delta) => {
      const { snapshot, guideHead } = trial("2026-27");
      const [annex] = snapshot.data.captures;
      const sister = snapshot.data.conditions[1];
      if (!annex || !sister?.scopeCitation) throw Error("Missing annex");
      const capturedAt = annex.capturedAt + 100n;
      const captureId = "cap-south";
      const extractionId = "ext-south";
      const head = { ...guideHead, captureId, id: "south-head" };
      snapshot.data.captures.push({
        ...annex,
        captureId,
        capturedAt,
        extractionId,
        reviewId: head.id,
        fragments: annex.fragments.filter((f) => f.id === "south"),
      });
      annex.fragments = annex.fragments.filter((f) => f.id !== "south");
      snapshot.data.conditions[1] = {
        ...sister,
        scopeCitation: { ...sister.scopeCitation, extractionId },
      };
      snapshot.latestReviews.push(head);
      const history = snapshot.reviewHistory;
      history.completeCaptureIds.push(captureId);
      history.decisions.push({ ...head });
      const batch = [...requests, { scope: south, selection: [] }];
      const baseline = inspect(now, snapshot, batch);
      if (baseline.status !== "inspected") throw Error("Missing read");
      expect(baseline.rows).toMatchObject([
        { status: "ready", entries: [{ result: { status: "accredited" } }] },
        { status: "ready", reference: { scope: south } },
      ]);
      const prior = {
        id: "prior",
        captureId,
        decision,
        decidedAt: capturedAt + delta,
      };
      const read = inspect(
        now,
        {
          ...snapshot,
          reviewHistory: {
            ...history,
            decisions: [...history.decisions, prior],
          },
        },
        batch,
      );
      expect(read).toStrictEqual(
        delta < 0n
          ? { ...baseline, rows: [baseline.rows[0], unreviewed] }
          : baseline,
      );
    },
  );
}

for (const year of ["2025-26", "2026-27"] as const) {
  it.each([false, true])(
    `withholds a pre-capture ${year} history across extractions (reverse=%s)`,
    (reverse) => {
      const { snapshot, guideHead } = trial(year);
      const guide = snapshot.data.captures[1];
      if (!guide) throw Error("Missing guide");
      guide.capturedAt += 100n;
      snapshot.data.captures.push({
        ...guide,
        extractionId: "late",
        extractedAt: reviewed + 1n,
        fragments: [],
      });
      const history = snapshot.reviewHistory;
      history.decisions.push({
        ...guideHead,
        id: "previous",
        decidedAt: reviewed - 1n,
      });
      const indirect = () =>
        inspect(now, snapshot, [{ scope: south, selection: ["ed-north"] }]);
      const southRow = (otherOffers: unknown[]) => ({
        rows: [
          {
            status: "ready",
            reference: { scope: south },
            entries: [{ otherOffers }],
          },
        ],
      });
      const before = result(snapshot);
      const beforeIndirect = indirect();
      expect(before).toMatchObject(
        year === "2025-26" ? warning : { status: "accredited" },
      );
      expect(beforeIndirect).toMatchObject(
        southRow(
          year === "2026-27"
            ? [{ status: "accredited", reference: { scope } }]
            : [],
        ),
      );
      const prior = {
        ...guideHead,
        id: "prior",
        decidedAt: guide.capturedAt - 1n,
      };
      history.decisions.push(prior);
      if (reverse) {
        history.decisions.reverse();
        snapshot.latestReviews.reverse();
        snapshot.data.captures.reverse();
      }
      expect(result(snapshot)).toStrictEqual(unreviewed);
      expect(indirect()).toMatchObject(southRow([]));
      prior.decidedAt = guide.capturedAt;
      expect(result(snapshot)).toStrictEqual(before);
      expect(indirect()).toStrictEqual(beforeIndirect);
    },
  );
}

it("does not rewind to an affirmative review omitted from the latest read", () => {
  const { snapshot, guideHead } = trial("2026-27");
  const history = snapshot.reviewHistory;
  for (const delta of [-1n, 1n, now - reviewed + 1n]) {
    const rejection = {
      ...guideHead,
      id: "another",
      decision: "rejected" as const,
      decidedAt: reviewed + delta,
    };
    const out = result({
      ...snapshot,
      reviewHistory: {
        ...history,
        decisions: [...history.decisions, rejection],
      },
    });
    expect(out).toMatchObject(
      delta < 0n ? { status: "accredited" } : unreviewed,
    );
  }
  history.decisions[0] = { ...guideHead, id: "another" };
  expect(result(snapshot)).toEqual(unreviewed);
});

it("does not infer publication provenance from a later review within the same ms", () => {
  const { snapshot, approval, binding } = trial();
  const [edition] = snapshot.data.editions;
  const [publication] = snapshot.data.publications;
  if (!edition || !publication) throw Error("Missing publication");
  for (const delta of [-1n, 0n, 1n]) {
    const time = reviewed + delta;
    edition.publishedAt = publication.version.publishedAt = time;
    binding.evidence.publishedAt = approval.evidence.publishedAt = time;
    expect(result(snapshot)).toMatchObject(delta < 0n ? held : warning);
  }
});

it("does not trust an annex citation from another site despite a valid review", () => {
  const { snapshot } = trial();
  const [link] = snapshot.data.links;
  if (!link) throw Error("Missing link");
  link.citation.fragmentId = "south";
  link.citation.sourceQuote = other.sourceQuote;
  expect(result(snapshot)).toEqual(held);
});

it("filters indirect evidence even when its own offer was not requested", () => {
  const { snapshot, binding } = trial("2026-27");
  function indirect() {
    const out = inspect(now, snapshot, [
      { scope: south, selection: ["ed-north"] },
    ]);
    if (out.status !== "inspected") throw Error("Missing read");
    const [row] = out.rows;
    if (row?.status !== "ready") throw Error("Missing offer");
    const [entry] = row.entries;
    expect(entry?.result).toEqual({
      status: "not_analyzed",
      reason: "missing_link",
    });
    return entry?.otherOffers;
  }
  expect(indirect()).toMatchObject([
    { status: "accredited", reference: { scope } },
  ]);
  binding.head = "withdrawn";
  expect(indirect()).toEqual([]);
  binding.head = binding.revision;
  snapshot.reviewHistory.completeCaptureIds = ["capture"];
  expect(indirect()).toEqual([]);
});

it("withholds competing offer reviews without choosing by order or case", () => {
  const { snapshot, approval } = trial("2026-27");
  const withdrawn = {
    id: approval.id.toUpperCase(),
    reference: approval.reference,
    head: "link-4",
    status: "withdrawn" as const,
  };
  for (const editions of [
    [approval, withdrawn],
    [withdrawn, approval],
    [approval, approval],
  ]) {
    expect(
      result({ ...snapshot, editorial: { observedAt: now, editions } }),
    ).toEqual(held);
  }
  approval.reference.revision = "earlier";
  expect(result(snapshot)).toEqual(held);
});

it("requires the same literal capture and unique decision, even outside the selection", () => {
  const { snapshot, guideHead } = trial();
  const history = snapshot.reviewHistory;
  history.decisions.push({
    ...guideHead,
    captureId: "cap-outside",
    id: guideHead.id.toUpperCase(),
  });
  expect(result(snapshot)).toEqual(unreviewed);
  history.decisions.pop();
  guideHead.captureId = "CAP-NORTH";
  history.decisions[0] = { ...guideHead };
  expect(result(snapshot)).toEqual(unreviewed);
});

it("does not imply a verified snapshot from matching timestamps or duplicate coverage", () => {
  const { snapshot } = trial();
  snapshot.reviewHistory.completeCaptureIds.push("CAP-NORTH");
  expect(result(snapshot)).toEqual(unreviewed);
  snapshot.reviewHistory.completeCaptureIds.pop();
  snapshot.reviewHistory.decisions.shift();
  expect(result(snapshot)).toEqual(unreviewed);
});

it("does not transfer a confirmation to another fingerprint, fragment or institution", () => {
  const { snapshot, binding, approval } = trial();
  binding.evidence.institutionId = "elsewhere";
  expect(result(snapshot)).toEqual(held);
  binding.evidence.institutionId = "destination";
  approval.evidence.guideCitation.textFingerprint = "c".repeat(64);
  expect(result(snapshot)).toEqual(held);
  approval.evidence.guideCitation.textFingerprint = "b".repeat(64);
  approval.evidence.citation.fragmentId = "south";
  expect(result(snapshot)).toEqual(held);
});

it("honors supersession even if both registers still confirm the old publication", () => {
  const { snapshot } = trial("2026-27");
  const [publication] = snapshot.data.publications;
  if (!publication) throw Error("Missing publication");
  expect(
    result({
      ...snapshot,
      data: {
        ...snapshot.data,
        publications: [{ ...publication, supersededByEditionId: "newer" }],
      },
    }),
  ).toEqual({
    status: "not_analyzed",
    reason: "superseded_edition",
  });
});

it("does not promote a truncated editorial timestamp to microseconds", () => {
  const { snapshot, approval } = trial();
  approval.evidence.confirmedAt =
    BigInt(new Date(Number(confirmedAt / 1000n)).getTime()) * 1000n;
  expect(result(snapshot)).toEqual(held);
});

it("rejects reused historical identifiers but leaves unrelated histories alone", () => {
  const { snapshot, guideHead } = trial();
  const previous = { ...guideHead, id: "previous", decidedAt: reviewed - 1n };
  snapshot.reviewHistory.decisions.push(previous, {
    ...previous,
    id: "PREVIOUS",
    decidedAt: reviewed - 2n,
  });
  expect(result(snapshot)).toEqual(unreviewed);
  previous.captureId = "different";
  snapshot.reviewHistory.decisions.pop();
  expect(result(snapshot)).toMatchObject(warning);
});

it.each([
  { list: "extraction", id: "guide-head" },
  { list: "extraction", id: "past" },
  { list: "latest", id: "past" },
])(
  "withholds a guide when an outside $list claims its $id decision",
  ({ list, id }) => {
    for (const year of ["2026-27", "2025-26"]) {
      const { snapshot, guideHead } = trial(year);
      const guide = snapshot.data.captures[1];
      if (!guide) throw Error("Missing guide");
      snapshot.reviewHistory.decisions.push({
        ...guideHead,
        id: "past",
        decidedAt: reviewed - 1n,
      });
      const outside = {
        ...guide,
        captureId: "outside",
        extractionId: "ext-outside",
        reviewId: list === "extraction" ? id.toUpperCase() : "other",
        fragments: [],
      };
      snapshot.data.captures.push(outside);
      snapshot.latestReviews.push({
        ...guideHead,
        captureId: outside.captureId,
        id: list === "latest" ? id.toUpperCase() : "other",
      });
      for (let i = 0; i < 2; i++) {
        expect(result(snapshot)).toEqual(unreviewed);
        const indirect = inspect(now, snapshot, [
          { scope: south, selection: ["ed-north"] },
        ]);
        expect(indirect).toMatchObject({
          rows: [{ status: "ready", entries: [{ otherOffers: [] }] }],
        });
        snapshot.data.captures.reverse();
        snapshot.latestReviews.reverse();
        snapshot.reviewHistory.decisions.reverse();
      }
    }
  },
);

it("preserves sister extractions and ignores disputes over unrelated reviews", () => {
  const { snapshot, guideHead } = trial("2026-27");
  const guide = snapshot.data.captures[1];
  if (!guide) throw Error("Missing guide");
  snapshot.data.captures.push(
    { ...guide, extractionId: "sister", fragments: [] },
    {
      ...guide,
      extractionId: "outside",
      captureId: "outside",
      reviewId: "other",
      fragments: [],
    },
  );
  snapshot.reviewHistory.decisions.push({
    ...guideHead,
    captureId: "another",
    id: "OTHER",
  });
  expect(result(snapshot)).toMatchObject({ status: "accredited" });
});

it("checks the order of the two confirmations and the exact annex decision", () => {
  const { snapshot, approval, binding } = trial("2026-27");
  binding.evidence.confirmedAt = confirmedAt + 1n;
  expect(result(snapshot)).toEqual(held);
  approval.evidence.confirmedAt = confirmedAt + 1n;
  expect(result(snapshot)).toMatchObject({ status: "accredited" });
  const [annex] = snapshot.data.captures,
    head = snapshot.latestReviews[1];
  if (!annex || !head) throw Error("Missing annex");
  const later = confirmedAt + 2n;
  annex.reviewDecidedAt =
    head.decidedAt =
    approval.evidence.linkReview.decidedAt =
      later;
  snapshot.reviewHistory.decisions[1] = { ...head };
  approval.evidence.citation.reviewDecidedAt = new Date(Number(later / 1000n));
  expect(result(snapshot)).toEqual(held);
  approval.evidence.confirmedAt = later;
  expect(result(snapshot)).toMatchObject({ status: "accredited" });
});
