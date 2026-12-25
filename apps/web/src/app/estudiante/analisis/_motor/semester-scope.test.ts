import {
  ANALYSIS_DISCLAIMER,
  type AnalysisEditionInput,
  containsForbiddenAcademicTerm,
} from "@ea/engine";
import type { RuleRecord } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import { rehearseSemester, type SemesterInput } from "./semester.ts";

const ORIGIN_INSTITUTION_ID = "inst-origin";
const DEST_INSTITUTION_ID = "inst-dest";
const OTHER_INSTITUTION_ID = "inst-other";
const ACADEMIC_YEAR = "2026-27";
const OTHER_ACADEMIC_YEAR = "2025-26";
const AS_OF = "2026-10-01";

const SCOPE = {
  institutionId: ORIGIN_INSTITUTION_ID,
  centreId: "centre-origin",
  degreeId: "deg-origin",
  studyPlanId: "plan-origin",
};

const PLACEMENT = {
  offerId: "offer-a",
  campusId: "campus-a",
  destinationInstitutionId: DEST_INSTITUTION_ID,
  academicYear: ACADEMIC_YEAR,
};

type Link = SemesterInput["links"][number];

function makeEdition(
  slug: string,
  overrides: Partial<AnalysisEditionInput> = {},
): AnalysisEditionInput {
  return {
    editionId: `ed-${slug}`,
    courseId: `course-${slug}`,
    institutionId: DEST_INSTITUTION_ID,
    code: `c-${slug}`,
    title: "distributed systems",
    academicYear: ACADEMIC_YEAR,
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: "S1",
    periodNormalized: "S1",
    languages: ["en"],
    contents: "distributed systems replication consensus fault tolerance",
    learningOutcomes: "design fault tolerant distributed services",
    extractionId: `ext-${slug}`,
    fieldFragmentRefs: {},
    sourceUrl: `https://example.org/guides/ed-${slug}`,
    ...overrides,
  };
}

function makeOrigin(
  slug: string,
  overrides: Partial<AnalysisEditionInput> = {},
): AnalysisEditionInput {
  return makeEdition(slug, {
    institutionId: ORIGIN_INSTITUTION_ID,
    ...overrides,
  });
}

function makeLink(editionId: string, overrides: Partial<Link> = {}): Link {
  return {
    ...PLACEMENT,
    editionId,
    period: "S1",
    sourceQuote: `Official offer ${PLACEMENT.offerId} at ${PLACEMENT.campusId} for ${editionId} in S1.`,
    sourceUrl: `https://example.org/offers/${PLACEMENT.offerId}#${editionId}`,
    ...overrides,
  };
}

function makeInput(overrides: Partial<SemesterInput> = {}): SemesterInput {
  return {
    originEditions: [makeOrigin("o1")],
    selectedOriginCourseIds: ["course-o1"],
    destinationEditions: [makeEdition("d1")],
    links: [makeLink("ed-d1")],
    rules: [],
    asOf: AS_OF,
    scope: SCOPE,
    placement: PLACEMENT,
    mobilityPeriod: "S1",
    studentLanguages: ["en"],
    ...overrides,
  };
}

function makeLanguageRule(
  evidence: "accredited" | "declared_or_accredited",
): RuleRecord {
  return {
    id: `rule-lang-${evidence}`,
    institutionId: ORIGIN_INSTITUTION_ID,
    centreId: null,
    degreeId: null,
    studyPlanId: null,
    previousId: null,
    type: "language",
    params: { evidence, match: "any" },
    status: "published",
    validFrom: "2026-01-01",
    validUntil: null,
    sourceUrl: "https://example.org/rules/language",
    sourceQuote: "Teaching language must match a valid student language.",
  };
}

describe("rehearseSemester scope isolation and evidence", () => {
  it.each([
    "\u2800",
    "\ufff9",
    "ed-\u2800bad",
    "ed-\ufff9bad",
    "ed-a\ufeff",
    "\ufeffed-a",
    "ed-a\n",
  ])(
    "keeps an invalid edition %j from consuming the only candidate slot",
    (editionId) => {
      const result = rehearseSemester(
        makeInput({
          topK: 1,
          destinationEditions: [
            makeEdition("a", { editionId }),
            makeEdition("b"),
          ],
          links: [makeLink(editionId), makeLink("ed-b")],
        }),
      );
      expect(result.unverifiedEditionIds).toEqual([editionId]);
      expect(result.initial?.destinations.map((d) => d.editionId)).toEqual([
        "ed-b",
      ]);
    },
  );

  it.each<{
    name: string;
    destination?: Partial<AnalysisEditionInput>;
    link?: Partial<Link> | null;
  }>([
    { name: "missing offer link", link: null },
    {
      name: "hidden suffix on link only",
      link: { editionId: "ed-d-bad\ufeff" },
    },
    {
      name: "hidden prefix on course",
      destination: { courseId: "\ufeffcourse-d-bad" },
    },
    { name: "invisible course", destination: { courseId: "\u3164" } },
    { name: "invisible edition", destination: { editionId: "\u200b" } },
    {
      name: "hidden character in edition",
      destination: { editionId: "ed-\u200bd-bad" },
    },
    { name: "different campus on link", link: { campusId: "campus-b" } },
    { name: "different offer on link", link: { offerId: "offer-b" } },
    { name: "different period on link", link: { period: "S2" } },
    {
      name: "different periodNormalized (S2) on destination edition",
      destination: { periodRaw: "S2", periodNormalized: "S2" },
    },
    {
      name: "different periodNormalized (anual) on destination edition",
      destination: { periodRaw: "anual", periodNormalized: "anual" },
    },
    {
      name: "different destinationInstitutionId on link",
      link: { destinationInstitutionId: OTHER_INSTITUTION_ID },
    },
    {
      name: "different institutionId on destination edition",
      destination: { institutionId: OTHER_INSTITUTION_ID },
    },
    {
      name: "different academicYear on link",
      link: { academicYear: OTHER_ACADEMIC_YEAR },
    },
    {
      name: "different academicYear on destination edition",
      destination: { academicYear: OTHER_ACADEMIC_YEAR },
    },
    { name: "empty sourceQuote", link: { sourceQuote: "" } },
    { name: "invisible quote", link: { sourceQuote: "\u200b" } },
    { name: "filler letters", link: { sourceQuote: "\u3164\u115f" } },
    { name: "email in quote", link: { sourceQuote: "student@example.org" } },
    { name: "whitespace-only sourceQuote", link: { sourceQuote: "  \t\n " } },
    { name: "empty sourceUrl", link: { sourceUrl: "" } },
    {
      name: "personal query in offer URL",
      link: {
        sourceUrl: "https://example.org/offers?email=student%40example.org",
      },
    },
    { name: "whitespace-only sourceUrl", link: { sourceUrl: "   " } },
    {
      name: "non-HTTP(S) ftp sourceUrl",
      link: { sourceUrl: "ftp://example.org/offers/offer-a" },
    },
    {
      name: "javascript sourceUrl",
      link: { sourceUrl: "javascript:alert(1)" },
    },
    { name: "relative sourceUrl", link: { sourceUrl: "/offers/offer-a" } },
    {
      name: "sourceUrl containing whitespace",
      link: { sourceUrl: "https://example.org/offers/offer a" },
    },
    {
      name: "sourceUrl with backslashes",
      link: { sourceUrl: "https://example.org/offers\\offer-a" },
    },
    {
      name: "sourceUrl with embedded credentials",
      link: { sourceUrl: "https://fixture@example.org/offers/offer-a" },
    },
    {
      name: "private loopback sourceUrl",
      link: { sourceUrl: "http://localhost/offers/offer-a" },
    },
  ])(
    "discards destination edition as unverified on $name",
    ({ destination, link }) => {
      const candidate = makeEdition("d-bad", destination);
      const links = link === null ? [] : [makeLink(candidate.editionId, link)];
      const result = rehearseSemester(
        makeInput({
          destinationEditions: [candidate],
          links,
        }),
      );

      expect(result.initial).toBeNull();
      expect(result.alternatives).toEqual([]);
      expect(result.unverifiedEditionIds).toEqual([candidate.editionId]);
      expect(result.excludedByRuleIds).toEqual([]);
      expect(result.disclaimer).toBe(ANALYSIS_DISCLAIMER);
      expect(containsForbiddenAcademicTerm(result.disclaimer)).toBe(false);
    },
  );

  it("preserves the exact verified citation of a valid destination among invalid destinations and competing links", () => {
    const valid = makeEdition("d-valid", {
      title: "distributed systems basics",
      contents: "distributed systems networking",
      learningOutcomes: "explain distributed protocols",
    });
    const otherValid = makeEdition("d-other-valid", {
      title: "ancient literature seminar",
      contents: "classical poetry rhetoric philology",
      learningOutcomes: "analyze ancient manuscripts",
    });
    const invalidDestinations = [
      makeEdition("d-campus"),
      makeEdition("d-offer"),
      makeEdition("d-period-link"),
      makeEdition("d-period-ed", { periodRaw: "S2", periodNormalized: "S2" }),
      makeEdition("d-inst", { institutionId: OTHER_INSTITUTION_ID }),
      makeEdition("d-year", { academicYear: OTHER_ACADEMIC_YEAR }),
      makeEdition("d-no-quote"),
      makeEdition("d-bad-url"),
      makeEdition("d-unlinked"),
    ];

    const expectedLink = makeLink(valid.editionId, {
      sourceQuote: "Verified offer-a campus-a S1 citation for ed-d-valid.",
      sourceUrl: "https://example.org/offers/offer-a#verified-ed-d-valid",
    });

    const result = rehearseSemester(
      makeInput({
        topK: 1,
        destinationEditions: [...invalidDestinations, valid, otherValid],
        links: [
          makeLink(valid.editionId, {
            campusId: "campus-b",
            sourceQuote: "Wrong campus citation that must be ignored.",
            sourceUrl: "https://example.org/offers/offer-a#wrong-campus",
          }),
          makeLink(valid.editionId, {
            sourceQuote: "   ",
            sourceUrl: "https://example.org/offers/offer-a#blank-quote",
          }),
          makeLink(valid.editionId, {
            sourceQuote: "Invalid scheme citation that must be ignored.",
            sourceUrl: "ftp://example.org/offers/offer-a#wrong-scheme",
          }),
          expectedLink,
          makeLink(otherValid.editionId, {
            sourceQuote: "Citation belonging to ed-d-other-valid.",
            sourceUrl: "https://example.org/offers/offer-a#ed-d-other-valid",
          }),
          makeLink("ed-d-campus", { campusId: "campus-b" }),
          makeLink("ed-d-offer", { offerId: "offer-b" }),
          makeLink("ed-d-period-link", { period: "S2" }),
          makeLink("ed-d-period-ed"),
          makeLink("ed-d-inst"),
          makeLink("ed-d-year"),
          makeLink("ed-d-no-quote", { sourceQuote: " " }),
          makeLink("ed-d-bad-url", { sourceUrl: "javascript:void(0)" }),
        ],
      }),
    );

    expect(result.initial).not.toBeNull();
    expect(result.initial?.destinations.map((d) => d.editionId)).toEqual([
      "ed-d-valid",
    ]);
    expect(result.initial?.blocks).toHaveLength(1);
    expect(result.initial?.blocks[0]).toMatchObject({
      originCourseEditionIds: ["ed-o1"],
      destinationCourseEditionIds: ["ed-d-valid"],
      status: "sin_evaluar",
    });
    expect(result.initial?.links).toEqual([expectedLink]);
    expect(result.alternatives).toEqual([]);
    expect(result.unverifiedEditionIds).toEqual(
      invalidDestinations.map((d) => d.editionId).sort(),
    );
    expect(result.unverifiedEditionIds).not.toContain("ed-d-valid");
    expect(result.unverifiedEditionIds).not.toContain("ed-d-other-valid");
    expect(result.excludedByRuleIds).toEqual([]);
  });

  it("keeps each destination's own citation separated across initial and alternative combinations", () => {
    const primary = makeEdition("d1", {
      contents: "distributed systems replication consensus fault tolerance",
    });
    const backup = makeEdition("d2", {
      title: "networked systems",
      contents: "distributed networking sockets services",
      learningOutcomes: "build networked services",
    });
    const wrongCampus = makeEdition("d-wrong-campus");

    const linkPrimary = makeLink(primary.editionId, {
      sourceQuote: "Primary citation for ed-d1 in offer-a campus-a.",
      sourceUrl: "https://example.org/offers/offer-a#primary-d1",
    });
    const linkBackup = makeLink(backup.editionId, {
      sourceQuote: "Backup citation for ed-d2 in offer-a campus-a.",
      sourceUrl: "https://example.org/offers/offer-a#backup-d2",
    });

    const result = rehearseSemester(
      makeInput({
        destinationEditions: [primary, backup, wrongCampus],
        links: [
          linkPrimary,
          linkBackup,
          makeLink(wrongCampus.editionId, { campusId: "campus-b" }),
        ],
      }),
    );

    expect(result.initial?.destinations.map((d) => d.editionId)).toEqual([
      "ed-d1",
    ]);
    expect(result.initial?.links).toEqual([linkPrimary]);
    expect(result.alternatives).toHaveLength(1);
    expect(
      result.alternatives[0]?.destinations.map((d) => d.editionId),
    ).toEqual(["ed-d2"]);
    expect(result.alternatives[0]?.blocks[0]?.status).toBe("sin_evaluar");
    expect(result.alternatives[0]?.links).toEqual([linkBackup]);
    expect(result.unverifiedEditionIds).toEqual(["ed-d-wrong-campus"]);
  });

  it("filters origin editions strictly by selected courseId, scope institutionId, and placement academicYear", () => {
    const validOrigin = makeOrigin("o-valid", { courseId: "course-o1" });
    const oldYearSameCourse = makeOrigin("o-old-same", {
      courseId: "course-o1",
      academicYear: OTHER_ACADEMIC_YEAR,
    });
    const unselectedOrigin = makeOrigin("o-unselected", {
      courseId: "course-o-unselected",
    });
    const foreignOrigin = makeOrigin("o-foreign", {
      courseId: "course-o-foreign",
      institutionId: OTHER_INSTITUTION_ID,
    });
    const wrongYearOrigin = makeOrigin("o-old", {
      courseId: "course-o-old",
      academicYear: OTHER_ACADEMIC_YEAR,
    });

    const d1 = makeEdition("d1");
    const d2 = makeEdition("d2");

    const result = rehearseSemester(
      makeInput({
        originEditions: [
          validOrigin,
          oldYearSameCourse,
          unselectedOrigin,
          foreignOrigin,
          wrongYearOrigin,
        ],
        selectedOriginCourseIds: [
          "course-o1",
          "course-o-foreign",
          "course-o-old",
        ],
        destinationEditions: [d1, d2],
        links: [makeLink(d1.editionId), makeLink(d2.editionId)],
      }),
    );

    expect(result.selectedCourseIds).toEqual([
      "course-o-foreign",
      "course-o-old",
      "course-o1",
    ]);
    expect(result.initial).not.toBeNull();
    expect(result.initial?.origins.map((o) => o.editionId)).toEqual([
      "ed-o-valid",
    ]);
    expect(result.initial?.uncoveredCourseIds).toEqual([
      "course-o-foreign",
      "course-o-old",
    ]);
    const allCombinations = [
      ...(result.initial ? [result.initial] : []),
      ...result.alternatives,
    ];
    for (const combo of allCombinations) {
      expect(combo.origins.map((o) => o.editionId)).toEqual(["ed-o-valid"]);
    }

    const byEditionId = rehearseSemester(
      makeInput({
        originEditions: [validOrigin],
        selectedOriginCourseIds: ["ed-o-valid"],
      }),
    );
    expect(byEditionId.initial).toBeNull();
    expect(byEditionId.alternatives).toEqual([]);
  });

  it("does not exclude destinations with unknown language under a cited rule while excluding known incompatible ones", () => {
    const unknownLang = makeEdition("d-unknown-lang", {
      languages: [],
      title: "distributed basics",
      contents: "distributed systems overview",
    });
    const incompatibleLang = makeEdition("d-incompatible-lang", {
      languages: ["de"],
    });
    const unverifiedIncompatible = makeEdition("d-unverified-lang", {
      languages: ["de"],
    });

    const unknownLink = makeLink(unknownLang.editionId, {
      sourceQuote: "Verified citation for ed-d-unknown-lang with unknown lang.",
      sourceUrl: "https://example.org/offers/offer-a#ed-d-unknown-lang",
    });

    const result = rehearseSemester(
      makeInput({
        rules: [makeLanguageRule("declared_or_accredited")],
        studentLanguages: ["en"],
        destinationEditions: [
          unknownLang,
          incompatibleLang,
          unverifiedIncompatible,
        ],
        links: [
          unknownLink,
          makeLink(incompatibleLang.editionId),
          makeLink(unverifiedIncompatible.editionId, { campusId: "campus-b" }),
        ],
      }),
    );

    expect(result.unverifiedEditionIds).toEqual(["ed-d-unverified-lang"]);
    expect(result.excludedByRuleIds).toEqual(["ed-d-incompatible-lang"]);
    expect(result.initial).not.toBeNull();
    expect(result.initial?.destinations.map((d) => d.editionId)).toEqual([
      "ed-d-unknown-lang",
    ]);
    expect(result.initial?.blocks[0]?.status).toBe("sin_evaluar");
    expect(result.initial?.links).toEqual([unknownLink]);
    expect(result.alternatives).toEqual([]);
  });

  it("does not exclude a destination when a rule requires accredited language evidence that is unknown", () => {
    const foreignLang = makeEdition("d-de", { languages: ["de"] });
    const link = makeLink(foreignLang.editionId);

    const result = rehearseSemester(
      makeInput({
        rules: [makeLanguageRule("accredited")],
        studentLanguages: ["en"],
        destinationEditions: [foreignLang],
        links: [link],
      }),
    );

    expect(result.unverifiedEditionIds).toEqual([]);
    expect(result.excludedByRuleIds).toEqual([]);
    expect(result.initial?.destinations.map((d) => d.editionId)).toEqual([
      "ed-d-de",
    ]);
    expect(result.initial?.links).toEqual([link]);
  });
});

it("preserves the requested placement and its evidence even without a combination", () => {
  const language = makeLanguageRule("declared_or_accredited");
  const link = makeLink("ed-d1");
  const excluded = rehearseSemester(
    makeInput({
      rules: [language],
      destinationEditions: [makeEdition("d1", { languages: ["de"] })],
      links: [makeLink("ed-d1", { campusId: "campus-b" }), link],
    }),
  );
  const other = { ...PLACEMENT, offerId: "offer-b", campusId: "campus-b" };
  const missing = rehearseSemester(makeInput({ placement: other }));
  expect(excluded.initial).toBeNull();
  expect(excluded.placement).toEqual({ ...PLACEMENT, period: "S1" });
  expect(excluded.excludedByRule).toMatchObject([
    {
      editionId: "ed-d1",
      links: [link],
      languageVerdicts: [
        { verdict: "no_cumple", sourceQuote: language.sourceQuote },
      ],
    },
  ]);
  expect(missing.placement).toEqual({ ...other, period: "S1" });
  expect(missing.initial).toBeNull();
  expect(missing.unverifiedEditionIds).toEqual(["ed-d1"]);
  expect(missing.excludedByRule).toEqual([]);
});
