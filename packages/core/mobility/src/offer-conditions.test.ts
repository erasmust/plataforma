import type { OfferDetail } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import {
  application,
  capture,
  context,
  independent,
  item,
  offer,
  other,
  quotes,
  ref,
  review,
  scope,
  second,
} from "../../../../tests/fixtures/offer-conditions.ts";
import {
  createOfferConditionsVerifier,
  type OfferConditionReview,
} from "./offer-conditions.ts";
import {
  createOfferEditionVerifier,
  type OfferEditionData,
} from "./offer-edition.ts";
import type { OfferScopeData } from "./offer-scope.ts";

const data = { asOf: "2026-10-01", context, offers: [offer()] } satisfies Omit<
  OfferScopeData,
  "claims"
>;
const verify = createOfferConditionsVerifier([review()], [capture()]);

function pending(reason: string) {
  return { status: "not_analyzed", reason };
}

describe("D39 independent deadlines within a call", () => {
  const first = {
    ...independent,
    citation: { ...ref("item"), procedureId: "A" },
  };
  const next = {
    ...independent,
    key: other.key,
    citation: { ...ref("other"), procedureId: "B" },
  };

  function check(
    rows: OfferDetail["callDeadlines"],
    deadlines: OfferConditionReview["deadlines"],
  ) {
    const row = { ...offer(), callDeadlines: rows };
    const record = capture();
    const keys = new Map([
      ["item", item.key],
      ["other", other.key],
    ]);
    for (const fragment of record.fragments) {
      const source = rows.find((d) => d.key === keys.get(fragment.id));
      if (source) fragment.text = source.sourceQuote;
    }
    return createOfferConditionsVerifier(
      [review({ offer: row, deadlines })],
      [record],
    )(scope, { ...data, offers: [row] });
  }

  function reference(result: ReturnType<typeof check>) {
    if (result.status !== "accredited") throw new Error(result.reason);
    return result.reference;
  }

  it("preserves the historical reference until a procedure is identified", () => {
    const original = reference(check([item], [independent]));
    expect(original).toStrictEqual({
      scope,
      revision:
        "eb7caaddb102de5251c1575dca20d72dc953d622a3e878f8af3811130f280dca",
    });
    const identified = reference(check([item], [first]));
    expect(identified.scope).toStrictEqual(original.scope);
    expect(identified.revision).toMatch(/^[a-f0-9]{64}$/);
    expect(identified.revision).not.toBe(original.revision);
  });

  it("includes the application row in the v1 revision of a mixed call", () => {
    const sourceQuote = "Cierre de solicitud el 31 de octubre.";
    const row = { ...other, sourceQuote, endsAt: "2026-10-31" };
    const deadline = {
      ...second,
      citation: { ...second.citation, sourceQuote },
    };
    const mixed = reference(check([item, row], [first, deadline]));
    expect(mixed.revision).toBe(
      "2b281e45cd6929e1fee26cb5a8e57ab50882585015266324969d66978e388e89",
    );
  });

  it("binds each procedure to its row even when dates and fragments stay unchanged", () => {
    const sourceQuote = "Cierre del trámite el 30 de septiembre.";
    const row = { ...other, endsAt: item.endsAt, sourceQuote };
    const b = { ...next, citation: { ...next.citation, sourceQuote } };
    const a = { ...b, citation: { ...b.citation, procedureId: "A" } };
    const grouped = reference(check([item, row], [first, a]));
    const split = reference(check([item, row], [first, b]));
    expect(split.scope).toStrictEqual(grouped.scope);
    expect(split.revision).not.toBe(grouped.revision);
    expect(reference(check([row, item], [first, b]))).toStrictEqual(split);
    expect(reference(check([item, row], [b, first]))).toStrictEqual(split);
    const swapped = {
      ...first,
      citation: { ...first.citation, procedureId: "B" },
    };
    expect(reference(check([item, row], [swapped, a])).revision).not.toBe(
      split.revision,
    );
    const changed = { ...row, label: "Nuevo rótulo" };
    expect(reference(check([item, changed], [first, b])).revision).not.toBe(
      split.revision,
    );
  });

  it("requires a fresh edition link after correcting a procedure identity", () => {
    const corrected = {
      ...first,
      citation: { ...first.citation, procedureId: "B" },
    };
    const original = reference(check([item], [first]));
    const current = reference(check([item], [corrected]));
    const edition = {
      courseId: "course",
      editionId: "edition",
      institutionId: scope.destinationInstitutionId,
      academicYear: scope.academicYear,
      periodNormalized: scope.period,
      status: "published",
      code: "M1",
      title: "Materia de ensayo",
      publishedAt: new Date("2026-08-08"),
      extractionId: "guide",
      sourceUrl: "https://example.org/guide",
      fieldFragmentRefs: { title: ["title"] },
    } satisfies OfferEditionData["editions"][number];
    const guide = {
      ...capture(),
      institutionId: edition.institutionId,
      sourceId: "guide-source",
      captureId: "guide-copy",
      extractionId: edition.extractionId,
      sourceUrl: edition.sourceUrl,
      fragments: [{ id: "title", field: "title", text: edition.title }],
    };
    const listing = capture();
    const sourceQuote =
      "La oferta de la sede Norte incluye M1 en S1 de 2026-27.";
    listing.fragments.push({ id: "link", field: "section", text: sourceQuote });
    const resolve = (linked: typeof original) => {
      const result = createOfferEditionVerifier({
        conditions: [review({ deadlines: [corrected] })],
        captures: [listing, guide],
        editions: [edition],
        publications: [
          {
            version: edition,
            supersededByEditionId: null,
            citation: {
              reviewed: true,
              extractionId: guide.extractionId,
              sourceUrl: guide.sourceUrl,
              fragmentId: "title",
              sourceQuote: edition.title,
            },
          },
        ],
        links: [
          {
            reference: linked,
            courseId: edition.courseId,
            editionId: edition.editionId,
            guideExtractionId: edition.extractionId,
            citation: { ...ref("scope"), fragmentId: "link", sourceQuote },
          },
        ],
      })(scope, data);
      if (result.status !== "ready") throw new Error(result.reason);
      return result.resolve(edition.editionId);
    };
    expect(resolve(original)).toStrictEqual(pending("link_version_mismatch"));
    expect(resolve(current)).toMatchObject({
      status: "accredited",
      reference: current,
    });
  });

  it("keeps distinct reviewed procedures with identical labels and different closing dates", () => {
    expect(
      check([item, { ...other, label: item.label }], [next, first]),
    ).toMatchObject({
      status: "accredited",
      citations: {
        deadlines: [
          {
            key: item.key,
            procedureId: "A",
            citation: { sourceQuote: quotes.item },
          },
          {
            key: other.key,
            procedureId: "B",
            citation: { sourceQuote: quotes.other },
          },
        ],
      },
    });
  });

  it("rejects two different opening dates for the same procedure", () => {
    const a = "Trámite A desde el 1 de septiembre.";
    const b = "Trámite A desde el 2 de septiembre.";
    expect(
      check(
        [
          { ...item, startsAt: "2026-09-01", endsAt: null, sourceQuote: a },
          { ...other, startsAt: "2026-09-02", endsAt: null, sourceQuote: b },
        ],
        [
          { ...first, citation: { ...first.citation, sourceQuote: a } },
          {
            ...next,
            citation: { ...next.citation, procedureId: "A", sourceQuote: b },
          },
        ],
      ),
    ).toEqual(pending("conflicting_deadline_dates"));
  });

  it.each([
    ["2026-10-15", null, "Trámite A desde el 15 de octubre.", "invalid_date"],
    [
      null,
      "2026-10-15",
      "Trámite A hasta el 15 de octubre.",
      "conflicting_deadline_dates",
    ],
    ["2026-09-10", null, "Trámite A desde el 10 de septiembre.", null],
    [null, "2026-09-30", "Trámite A hasta el 30 de septiembre.", null],
  ] as const)(
    "combines reviewed bounds of A regardless of label or row order (%s, %s)",
    (startsAt, endsAt, sourceQuote, reason) => {
      const row = { ...other, startsAt, endsAt, sourceQuote };
      const same = {
        ...next,
        citation: { ...next.citation, procedureId: "A", sourceQuote },
      };
      for (const rows of [
        [item, row],
        [row, item],
      ]) {
        const result = check(rows, [first, same]);
        if (reason) expect(result).toEqual(pending(reason));
        else expect(result.status).toBe("accredited");
      }
    },
  );

  it("cannot compare independent rows by key or label without reviewed identities", () => {
    for (const label of [item.label, other.label]) {
      const rows = [item, { ...other, label }];
      expect(
        check(rows, [independent, { ...next, citation: ref("other") }]),
      ).toEqual(pending("missing_procedure_identity"));
      expect(check(rows, [independent, next])).toEqual(
        pending("missing_procedure_identity"),
      );
      expect(
        check(rows, [first, { ...next, citation: first.citation }]),
      ).toEqual(pending("citation_mismatch"));
      expect(
        check(rows, [
          first,
          { ...next, citation: { ...next.citation, reviewed: false } },
        ]),
      ).toEqual(pending("unreviewed_assertion"));
      expect(
        check(rows, [
          first,
          { ...next, citation: { ...next.citation, procedureId: "B\u200b" } },
        ]),
      ).toEqual(pending("invalid_procedure_identity"));
    }
  });

  it("rejects an independent identity on an application assertion", () => {
    expect(
      check([item], [{ ...application, citation: first.citation }]),
    ).toEqual(pending("invalid_procedure_identity"));
  });
});

describe("D39 reviewed offer conditions", () => {
  it("uses the reviewed relation for the same September deadline regardless of its label", () => {
    const read = (deadlines: OfferConditionReview["deadlines"]) =>
      createOfferConditionsVerifier([review({ deadlines })], [capture()])(
        scope,
        data,
      );
    expect(read([application])).toEqual(
      pending("conflicting_application_dates"),
    );
    expect(read([{ ...independent, relation: null }])).toEqual(
      pending("unknown_deadline_relation"),
    );
    expect(read([])).toEqual(pending("deadline_review_mismatch"));
    expect(read([independent])).toMatchObject({
      status: "accredited",
      reference: { scope },
      citations: {
        scope: { sourceQuote: quotes.scope },
        agreement: { sourceQuote: quotes.agreement },
        call: { sourceQuote: quotes.call },
        deadlines: [
          {
            key: item.key,
            relation: "independent",
            citation: { sourceQuote: quotes.item },
          },
        ],
      },
    });
  });

  it.each([
    ["2026-08-31", "not_yet_valid"],
    ["2026-09-01", null],
    ["2026-10-31", null],
    ["2026-11-01", "expired"],
    ["2026-09-31", "invalid_date"],
  ] as const)("checks inclusive validity on %s", (asOf, reason) => {
    expect(verify(scope, { ...data, asOf })).toMatchObject(
      reason ? pending(reason) : { status: "accredited" },
    );
  });

  it("fills open bounds only from explicit application rows", () => {
    const call = "Convocatoria de movilidad. Plazos en el anexo.";
    const procedure = "Trámite A del 10 al 30 de septiembre.";
    const record = capture();
    for (const fragment of record.fragments) {
      if (fragment.id === "call") fragment.text = call;
      if (fragment.id === "item") fragment.text = procedure;
    }
    const row = {
      ...offer(),
      callSourceQuote: call,
      applicationOpensAt: null,
      applicationClosesAt: null,
      callDeadlines: [
        { ...item, startsAt: "2026-09-10", sourceQuote: procedure },
      ],
    };
    const reader = (relation: "application" | "independent") =>
      createOfferConditionsVerifier(
        [
          review({
            offer: row,
            callCitation: { ...ref("call"), sourceQuote: call },
            deadlines: [
              {
                key: item.key,
                relation,
                citation: { ...ref("item"), sourceQuote: procedure },
              },
            ],
          }),
        ],
        [record],
      );
    const read = reader("application");
    const on = (asOf: string) => read(scope, { ...data, asOf, offers: [row] });
    expect(on("2026-09-09")).toEqual(pending("not_yet_valid"));
    expect(on("2026-09-10").status).toBe("accredited");
    expect(on("2026-09-30").status).toBe("accredited");
    expect(on("2026-10-01")).toEqual(pending("expired"));
    expect(reader("independent")(scope, { ...data, offers: [row] })).toEqual(
      pending("missing_application_dates"),
    );
  });

  it.each([
    [{ applicationOpensAt: null }, "Solicitud hasta el 31 de octubre."],
    [{ applicationClosesAt: null }, "Solicitud desde el 1 de septiembre."],
  ] as const)(
    "accepts a single reviewed application bound %o",
    (patch, sourceQuote) => {
      const record = capture();
      for (const fragment of record.fragments)
        if (fragment.id === "call") fragment.text = sourceQuote;
      const row = { ...offer(), ...patch, callSourceQuote: sourceQuote };
      const read = createOfferConditionsVerifier(
        [review({ offer: row, callCitation: { ...ref("call"), sourceQuote } })],
        [record],
      );
      expect(read(scope, { ...data, offers: [row] }).status).toBe("accredited");
    },
  );

  it.each([
    [{ callId: "" }, "invalid_condition_identity"],
    [{ programmeId: " " }, "invalid_condition_identity"],
    [{ agreementId: "invalid\u200b" }, "invalid_condition_identity"],
    [{ callDeadlines: [{ ...item, endsAt: null }] }, "missing_deadline_dates"],
    [{ callDeadlines: [{ ...item, endsAt: "2026-02-29" }] }, "invalid_date"],
    [{ callDeadlines: [{ ...item, startsAt: "2026-10-01" }] }, "invalid_date"],
    [{ agreementValidUntil: "2026-08-31" }, "invalid_date"],
    [{ agreementValidUntil: "2026-09-30" }, "expired"],
    [{ applicationClosesAt: "2026-08-31" }, "invalid_date"],
  ] satisfies [Partial<OfferDetail>, string][])(
    "checks reviewed conditions %o",
    (patch, reason) => {
      const row = { ...offer(), ...patch };
      const read = createOfferConditionsVerifier(
        [review({ offer: row })],
        [capture()],
      );
      expect(read(scope, { ...data, offers: [row] })).toEqual(pending(reason));
    },
  );

  it("does not choose between conflicting procedures or duplicate keys in either order", () => {
    for (const deadlines of [
      [application, second],
      [second, application],
    ]) {
      const row = {
        ...offer(),
        applicationClosesAt: null,
        callDeadlines: deadlines.map((d) =>
          d.key === item.key ? item : other,
        ),
      };
      const read = createOfferConditionsVerifier(
        [review({ offer: row, deadlines })],
        [capture()],
      );
      expect(read(scope, { ...data, offers: [row] })).toEqual(
        pending("conflicting_application_dates"),
      );
    }
    for (const deadlines of [
      [independent, application],
      [application, independent],
    ]) {
      const read = createOfferConditionsVerifier(
        [review({ deadlines })],
        [capture()],
      );
      expect(read(scope, data)).toEqual(pending("ambiguous_deadline"));
    }
    const row = {
      ...offer(),
      callDeadlines: [item, { ...other, key: item.key }],
    };
    expect(
      createOfferConditionsVerifier([review({ offer: row })], [capture()])(
        scope,
        { ...data, offers: [row] },
      ),
    ).toEqual(pending("ambiguous_deadline"));
  });

  it("keeps contradictory reviewed place counts pending even with a course heading", () => {
    const two = review();
    const three = review({ offer: { ...offer(), places: 3 } });
    for (const reviews of [
      [two, three],
      [three, two],
    ]) {
      expect(
        createOfferConditionsVerifier(reviews, [capture()])(scope, data),
      ).toEqual(pending("ambiguous_review"));
    }
  });

  it("requires the entire reviewed version, even when unchanged quotes still look valid", () => {
    for (const patch of [
      { callId: "another" },
      { agreementId: "another" },
      { programmeId: "another" },
      { destinationCentreId: "another" },
      { applicationClosesAt: null },
      { agreementValidFrom: "2026-09-02" },
      { places: 3 },
      { languages: ["en"] },
      { notes: "Cambio" },
      { callDeadlines: [] },
      { callDeadlines: [{ ...item, endsAt: "2026-10-31" }] },
      { callDeadlines: [{ ...item, label: "Documentación" }] },
      { callDeadlines: [{ ...item, key: "another" }] },
      { sourceQuote: `No. ${quotes.scope}` },
      { callSourceUrl: "https://example.org/other" },
    ]) {
      expect(
        verify(scope, { ...data, offers: [{ ...offer(), ...patch }] }),
      ).toEqual(pending("conditions_changed"));
    }
    expect(
      verify(scope, {
        ...data,
        offers: [{ ...offer(), languages: ["fr", "en"] }],
      }),
    ).toEqual(verify(scope, data));
  });

  it("rejects missing, mismatched and unreviewed claims individually", () => {
    for (const [patch, reason] of [
      [{ scopeCitation: null }, "missing_citation"],
      [{ agreementCitation: ref("call") }, "citation_mismatch"],
      [
        { callCitation: { ...ref("call"), reviewed: false } },
        "unreviewed_assertion",
      ],
      [{ deadlines: [{ ...independent, citation: null }] }, "missing_citation"],
      [
        { deadlines: [{ ...independent, key: other.key }] },
        "deadline_review_mismatch",
      ],
      [
        { deadlines: [{ ...independent, citation: ref("other") }] },
        "citation_mismatch",
      ],
    ] as const) {
      expect(
        createOfferConditionsVerifier([review(patch)], [capture()])(
          scope,
          data,
        ),
      ).toEqual(pending(reason));
    }
  });

  it("does not strip negations from scope, agreement, call or procedure", () => {
    for (const id of ["scope", "agreement", "call", "item"]) {
      const record = capture();
      for (const fragment of record.fragments)
        if (fragment.id === id)
          fragment.text = `No es válido: ${fragment.text}`;
      expect(
        createOfferConditionsVerifier([review()], [record])(scope, data),
      ).toEqual(pending("incomplete_assertion"));
    }
  });

  it("checks source ownership, publication and fragment collisions through the assertion verifier", () => {
    for (const [captures, reason] of [
      [[], "missing_source"],
      [
        [{ ...capture(), institutionId: "destination" }],
        "source_institution_mismatch",
      ],
      [[{ ...capture(), reviewDecision: null }], "unreviewed_source"],
      [[{ ...capture(), privateCourseCatalogue: true }], "non_public_source"],
      [
        [capture(), { ...capture(), extractionId: "other" }],
        "ambiguous_fragment",
      ],
    ] as const) {
      expect(
        createOfferConditionsVerifier([review()], captures)(scope, data),
      ).toEqual(pending(reason));
    }
  });

  it("requires the origin for the call and each deadline independently", () => {
    const snapshot = review({
      scopeCitation: { ...ref("scope"), extractionId: "partner" },
      agreementCitation: { ...ref("agreement"), extractionId: "partner" },
    });
    const check = (move?: "call" | "item") => {
      const partner = new Set(["scope", "agreement", move]);
      const origin = capture();
      const destination = {
        ...capture(),
        institutionId: "destination",
        sourceId: "partner-source",
        captureId: "partner-capture",
        extractionId: "partner",
        fragments: origin.fragments.filter((f) => partner.has(f.id)),
      };
      origin.fragments = origin.fragments.filter((f) => !partner.has(f.id));
      const row = { ...snapshot };
      if (move === "call")
        row.callCitation = { ...ref(move), extractionId: "partner" };
      if (move === "item")
        row.deadlines = [
          {
            ...independent,
            citation: { ...ref(move), extractionId: "partner" },
          },
        ];
      return createOfferConditionsVerifier([row], [origin, destination])(
        scope,
        data,
      );
    };
    expect(check().status).toBe("accredited");
    expect(check("call")).toEqual(pending("source_institution_mismatch"));
    expect(check("item")).toEqual(pending("source_institution_mismatch"));
  });

  it("keeps sibling sites, periods and profiles separate", () => {
    for (const change of [
      { siteType: "centre" },
      { siteId: "south" },
      { period: "S2" },
      { offerId: "sibling" },
    ] as const) {
      expect(verify({ ...scope, ...change }, data)).toEqual(
        pending("missing_review"),
      );
    }
    for (const change of [
      { period: "S2" },
      { degreeId: "other" },
      { institutionId: "other" },
      { academicYear: "2027-28" },
    ] as const) {
      expect(
        verify(scope, { ...data, context: { ...context, ...change } }),
      ).toEqual(pending("context_changed"));
    }
    expect(verify(scope, { ...data, context: null })).toEqual(
      pending("context_changed"),
    );
    expect(verify(scope, { ...data, offers: [] })).toEqual(
      pending("unavailable"),
    );
    expect(verify(scope, { ...data, offers: [offer(), offer()] })).toEqual(
      pending("ambiguous_offer"),
    );
    expect(
      verify(scope, {
        ...data,
        offers: [offer(), { ...offer(), id: "sibling" }],
      }),
    ).toEqual(verify(scope, data));
  });

  it("isolates source, review and result mutations across reads", () => {
    const record = capture();
    const snapshot = review();
    const check = createOfferConditionsVerifier([snapshot], [record]);
    snapshot.offer.callDeadlines.length = 0;
    snapshot.offer.languages.length = 0;
    record.fragments.length = 0;
    record.reviewDecidedAt.setTime(0);
    const first = check(scope, data);
    expect(first).toEqual(verify(scope, data));
    if (first.status !== "accredited") throw new Error(first.reason);
    first.citations.scope.reviewDecidedAt.setTime(0);
    first.citations.deadlines.length = 0;
    expect(check(scope, data)).toEqual(verify(scope, data));
  });
});
