import { describe, expect, it, vi } from "vitest";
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
  createOfferEditionVerifier,
  type OfferEditionData,
} from "./offer-edition.ts";
import {
  compareOfferInventories,
  inventoryOfferEditions,
} from "./offer-inventory.ts";
import type { AssertionEvidenceRef } from "./reviewed-assertion.ts";

const current = { context, asOf: "2026-10-01", offers: [offer()] };
const reviewed = createOfferConditionsVerifier([review()], [capture()])(
  scope,
  current,
);
if (reviewed.status !== "accredited") throw Error("Missing offer fixture");

const edition = {
  courseId: "course",
  editionId: "edition",
  institutionId: "destination",
  academicYear: "2026-27",
  periodNormalized: "S1",
  status: "published",
  code: "M1",
  title: "Materia de ensayo",
  publishedAt: new Date("2026-08-08"),
  extractionId: "guide",
  sourceUrl: "https://example.org/guide",
  fieldFragmentRefs: { code: ["code"], title: ["title"] },
} satisfies OfferEditionData["editions"][number];

const publication = {
  version: {
    courseId: "course",
    editionId: "edition",
    institutionId: "destination",
    academicYear: "2026-27",
    periodNormalized: "S1",
    status: "published",
    code: "M1",
    title: "Materia de ensayo",
    publishedAt: new Date("2026-08-08"),
    extractionId: "guide",
    sourceUrl: "https://example.org/guide",
    fieldFragmentRefs: { code: ["code"], title: ["title"] },
  },
  supersededByEditionId: null,
  citation: {
    reviewed: true,
    sourceUrl: "https://example.org/guide",
    extractionId: "guide",
    fragmentId: "code",
    sourceQuote: "Código M1.",
    codeLabel: "Código",
  },
} satisfies OfferEditionData["publications"][number];
const link = {
  reference: reviewed.reference,
  editionId: "edition",
  courseId: "course",
  guideExtractionId: "guide",
  citation: {
    reviewed: true,
    sourceUrl: "https://example.org/list",
    extractionId: "list",
    fragmentId: "entry",
    sourceQuote: "Oferta A, sede Norte, S1 de 2026-27. Incluye M1, edición A.",
  },
};
const guide = {
  ...capture(),
  institutionId: "destination",
  sourceId: "guide-source",
  captureId: "guide-copy",
  extractionId: "guide",
  sourceUrl: "https://example.org/guide",
  fragments: [
    { id: "code", field: "code", text: "Código M1." },
    { id: "title", field: "title", text: "Materia de ensayo" },
  ],
};
const listing = {
  ...capture(),
  sourceId: "list-source",
  captureId: "list-copy",
  extractionId: "list",
  sourceUrl: "https://example.org/list",
  fragments: [
    { id: "entry", field: "section", text: link.citation.sourceQuote },
  ],
};

function fixture() {
  return structuredClone({
    conditions: [review()],
    captures: [capture(), guide, listing],
    editions: [edition],
    publications: [publication],
    links: [link],
  });
}

function resolve(changes: Partial<OfferEditionData> = {}, id = "edition") {
  const result = createOfferEditionVerifier({ ...fixture(), ...changes })(
    scope,
    current,
  );
  if (result.status !== "ready") throw Error(result.reason);
  return result.resolve(id);
}

function pending(reason: string) {
  return { status: "not_analyzed", reason };
}

type GuideCitation = NonNullable<
  OfferEditionData["publications"][number]["citation"]
>;

function citedGuide(
  field: "title" | "code",
  sourceQuote: string,
  codeLabel?: GuideCitation["codeLabel"],
) {
  const fragments = guide.fragments.map((fragment) =>
    fragment.field === field
      ? { ...fragment, text: sourceQuote }
      : { ...fragment },
  );
  const citation = {
    ...publication.citation,
    fragmentId: field,
    sourceQuote,
    codeLabel,
  };
  return {
    captures: [capture(), { ...guide, fragments }, listing] as const,
    publications: [{ ...publication, citation }],
  };
}

describe("D39 reviewed links for exact editions", () => {
  it("returns separate link and guide citations without projecting academic values", () => {
    const result = resolve();
    expect(result).toMatchObject({
      status: "accredited",
      editionId: "edition",
      courseId: "course",
      guideYear: "2026-27",
      reference: reviewed.reference,
      citation: {
        extractionId: "list",
        fragmentId: "entry",
        sourceQuote: link.citation.sourceQuote,
      },
      guideCitation: {
        extractionId: "guide",
        fragmentId: "code",
        sourceQuote: "Código M1.",
      },
    });
    expect(result).not.toHaveProperty("creditsValue");
  });

  it("requires current conditions before resolving any editions", () => {
    const verify = createOfferEditionVerifier(fixture());
    expect(verify(scope, { ...current, asOf: "2026-11-01" })).toEqual(
      pending("expired"),
    );
    expect(verify(scope, { ...current, context: null })).toEqual(
      pending("context_changed"),
    );
    expect(
      verify(scope, { ...current, offers: [{ ...offer(), places: 3 }] }),
    ).toEqual(pending("conditions_changed"));
    expect(verify(scope, { ...current, offers: [offer(), offer()] })).toEqual(
      pending("ambiguous_offer"),
    );
    expect(
      resolve({
        links: [{ ...link, reference: { scope, revision: "earlier" } }],
      }),
    ).toEqual(pending("link_version_mismatch"));
  });

  it("isolates sibling offers and keeps an unrelated broken link local", () => {
    const sibling = { ...scope, offerId: "sibling" };
    const other = { ...offer(), id: "sibling" };
    const verify = createOfferEditionVerifier({
      ...fixture(),
      conditions: [review(), review({ scope: sibling, offer: other })],
      links: [link, { ...link, editionId: "different", citation: null }],
    });
    const data = { ...current, offers: [other, offer()] };
    const a = verify(scope, data);
    const b = verify(sibling, data);
    if (a.status !== "ready" || b.status !== "ready")
      throw Error("Expected both offers");
    expect(b.resolve("edition")).toEqual(pending("missing_link"));
    expect(a.resolve("edition")).toEqual(resolve());
  });

  it.each([
    { offerId: "sibling" },
    { siteId: "south" },
    { siteId: "NORTH" },
    { siteType: "centre" as const },
    { academicYear: "2025-26" },
    { period: "S2" as const },
    { degreeId: "other" },
    { originInstitutionId: "other" },
    { destinationInstitutionId: "other" },
  ])("does not borrow a link from %o", (change) => {
    expect(
      resolve({
        links: [
          {
            ...link,
            reference: { ...link.reference, scope: { ...scope, ...change } },
          },
        ],
      }),
    ).toEqual(pending("missing_link"));
  });

  it.each([
    ["missing_link", []],
    ["accredited", [link]],
    [
      "unreviewed_assertion",
      [{ ...link, citation: { ...link.citation, reviewed: false } }],
    ],
    [
      "link_version_mismatch",
      [{ ...link, reference: { scope, revision: "old" } }],
    ],
  ] as const)(
    "preserves %s when other site IDs differ only in case",
    (reason, local) => {
      const expected = reason === "accredited" ? resolve() : pending(reason);
      const otherSites = ["NORTH", "North"].map((siteId) => ({
        ...link,
        reference: { ...link.reference, scope: { ...scope, siteId } },
      }));
      for (const others of [
        otherSites.slice(0, 1),
        otherSites,
        otherSites.toReversed(),
      ]) {
        const lastPosition = local.length ? others.length : 0;
        for (let i = 0; i <= lastPosition; i++) {
          expect(resolve({ links: others.toSpliced(i, 0, ...local) })).toEqual(
            expected,
          );
        }
      }
    },
  );

  it("detects edition ID collisions only within the literal scope", () => {
    const variant = { ...link, editionId: "EDITION" };
    expect(resolve({ links: [variant] })).toEqual(pending("missing_link"));
    const collision = { ...variant, citation: null };
    for (const links of [
      [link, collision],
      [collision, link],
    ]) {
      expect(resolve({ links })).toEqual(pending("ambiguous_link"));
    }
  });

  it("never infers a link from a name, course or another edition", () => {
    expect(resolve({ links: [] })).toEqual(pending("missing_link"));
    const sibling = { ...edition, editionId: "sibling" };
    expect(resolve({ editions: [edition, sibling] }, "sibling")).toEqual(
      pending("missing_link"),
    );
    expect(resolve({ links: [{ ...link, courseId: "other" }] })).toEqual(
      pending("link_version_mismatch"),
    );
    expect(
      resolve({ links: [{ ...link, guideExtractionId: "other" }] }),
    ).toEqual(pending("link_version_mismatch"));
    expect(resolve({ editions: [] })).toEqual(pending("missing_edition"));
  });

  it("rejects duplicate identities and competing declarations in either order", () => {
    expect(
      resolve({ editions: [edition, { ...edition, editionId: "EDITION" }] }),
    ).toEqual(pending("ambiguous_edition"));
    expect(resolve({ publications: [publication, publication] })).toEqual(
      pending("ambiguous_publication"),
    );
    const sibling = {
      ...publication,
      version: { ...edition, editionId: "sibling" },
    };
    expect(resolve({ publications: [publication, sibling] })).toEqual(
      pending("ambiguous_publication"),
    );
    for (const other of [
      link,
      { ...link, citation: null },
      { ...link, editionId: "sibling" },
    ]) {
      for (const links of [
        [link, other],
        [other, link],
      ]) {
        expect(resolve({ links })).toEqual(pending("ambiguous_link"));
      }
    }
  });

  it("checks publication even if the successor was omitted from the selection", () => {
    expect(resolve({ publications: [] })).toEqual(
      pending("missing_publication"),
    );
    expect(
      resolve({
        publications: [{ ...publication, supersededByEditionId: "new" }],
      }),
    ).toEqual(pending("superseded_edition"));
    expect(
      resolve({
        publications: [
          { ...publication, version: { ...edition, status: "draft" } },
        ],
      }),
    ).toEqual(pending("guide_edition_mismatch"));
    for (const change of [
      { status: "draft" },
      { periodNormalized: "S2" },
      { periodNormalized: "anual" },
      { institutionId: "origin" },
    ] as const) {
      expect(resolve({ editions: [{ ...edition, ...change }] })).toEqual(
        pending("edition_mismatch"),
      );
    }
  });

  it("only reports the year of a verified publication", () => {
    const older = { ...edition, academicYear: "2025-26" };
    expect(resolve({ editions: [older] })).toEqual(
      pending("guide_edition_mismatch"),
    );
    const previous = {
      editions: [older],
      publications: [
        {
          ...publication,
          version: { ...publication.version, academicYear: "2025-26" },
        },
      ],
    };
    expect(resolve(previous)).toEqual({
      ...pending("guide_year_mismatch"),
      guideYear: "2025-26",
      citation: expect.objectContaining({
        sourceQuote: link.citation.sourceQuote,
      }),
      guideCitation: expect.objectContaining({ sourceQuote: "Código M1." }),
    });
    const otherScope = { ...scope, siteId: "NORTH" };
    for (const other of [
      { ...link, editionId: "EDITION" },
      { ...link, reference: { ...link.reference, scope: otherScope } },
    ]) {
      expect(resolve({ ...previous, links: [other] })).toEqual(
        pending("missing_link"),
      );
    }
    const invalid = { ...edition, academicYear: "curso desconocido" };
    expect(
      resolve({
        editions: [invalid],
        publications: [{ ...publication, version: invalid }],
      }),
    ).toEqual(pending("guide_edition_mismatch"));
  });

  it("requires the extraction to exist at publication even when reviewed again later", () => {
    const read = (extractedAt: Date) =>
      resolve({
        captures: [
          capture(),
          listing,
          { ...guide, extractedAt, reviewDecidedAt: new Date("2026-09-11") },
        ],
      });
    expect(read(new Date("2026-09-10"))).toEqual(
      pending("guide_source_mismatch"),
    );
    expect(read(new Date("2026-08-08")).status).toBe("accredited");
  });

  it("checks the independent publication when a coherent replacement is passed under the old id", () => {
    const replacement = {
      ...edition,
      extractionId: "other",
      fieldFragmentRefs: { code: ["replacement"] },
    };
    const other = {
      ...guide,
      extractionId: "other",
      fragments: [{ id: "replacement", field: "code", text: "Código M1." }],
    };
    expect(
      resolve({
        editions: [replacement],
        links: [{ ...link, guideExtractionId: "other" }],
        captures: [capture(), listing, other],
      }),
    ).toEqual(pending("guide_edition_mismatch"));
    for (const change of [
      { title: "Otro" },
      { code: "M2" },
      { publishedAt: null },
      { fieldFragmentRefs: { code: ["title"] } },
      { sourceUrl: listing.sourceUrl },
    ]) {
      expect(resolve({ editions: [{ ...edition, ...change }] })).toEqual(
        pending("guide_edition_mismatch"),
      );
    }
  });

  it("requires the whole reviewed assertion on both sides, even with a literal substring", () => {
    expect(resolve({ links: [{ ...link, citation: null }] })).toEqual(
      pending("missing_link_citation"),
    );
    expect(
      resolve({ publications: [{ ...publication, citation: null }] }),
    ).toEqual(pending("missing_guide_citation"));
    for (const row of [listing, guide]) {
      const altered = {
        ...row,
        fragments: row.fragments.map((f) => ({
          ...f,
          text: `No es cierto. ${f.text}`,
        })),
      };
      const other = row === listing ? guide : listing;
      expect(resolve({ captures: [capture(), other, altered] })).toEqual(
        pending("incomplete_assertion"),
      );
      expect(resolve({ captures: [capture(), other, row, row] })).toEqual(
        pending("ambiguous_source"),
      );
      expect(
        resolve({
          captures: [capture(), other, { ...row, institutionId: "third" }],
        }),
      ).toEqual(pending("source_institution_mismatch"));
      expect(
        resolve({
          captures: [capture(), other, { ...row, reviewDecision: null }],
        }),
      ).toEqual(pending("unreviewed_source"));
    }
    expect(
      resolve({
        links: [{ ...link, citation: { ...link.citation, reviewed: false } }],
      }),
    ).toEqual(pending("unreviewed_assertion"));
    expect(
      resolve({
        captures: [capture(), listing, { ...guide, institutionId: "origin" }],
      }),
    ).toEqual(pending("source_institution_mismatch"));
  });

  it.each(["title", "code"] as const)(
    "accepts the complete versioned %s as the guide citation",
    (field) => {
      expect(resolve(citedGuide(field, edition[field]))).toMatchObject({
        status: "accredited",
        guideCitation: { fragmentField: field, sourceQuote: edition[field] },
      });
    },
  );

  it("only accepts a code label supplied by the guide review", () => {
    const quote = "Clave M1.";
    expect(resolve(citedGuide("code", quote, "Clave"))).toMatchObject({
      status: "accredited",
      guideCitation: { sourceQuote: quote },
    });
    expect(resolve(citedGuide("code", quote))).toEqual(
      pending("guide_fragment_mismatch"),
    );
    expect(resolve(citedGuide("code", quote, "Código"))).toEqual(
      pending("guide_fragment_mismatch"),
    );
  });

  it.each(["Retirada", "Anulada", "Texto"])(
    "rejects an arbitrary label even when the review repeats it verbatim: %s",
    (codeLabel) => {
      const data = citedGuide("code", `${codeLabel} M1.`);
      for (const row of data.publications)
        Object.assign(row.citation, { codeLabel });
      expect(resolve(data)).toEqual(pending("guide_fragment_mismatch"));
    },
  );

  it.each([
    ["title", "Retirada: Materia de ensayo"],
    ["title", "Materia de ensayo II"],
    ["code", "M10"],
    ["code", "Código XM1."],
    ["code", "Código M10."],
    ["code", "Retirada M1."],
  ] as const)(
    "rejects a reviewed %s fragment with a different value: %s",
    (field, quote) => {
      expect(resolve(citedGuide(field, quote, "Código"))).toEqual(
        pending("guide_fragment_mismatch"),
      );
    },
  );

  it.each([
    ["title", "Retirada: Materia de ensayo"],
    ["code", "M10"],
  ] as const)(
    "does not hide a conflicting %s fragment by omitting or appending its reference",
    (field, text) => {
      const extra = { id: "extra", field, text };
      const data = citedGuide(field, edition[field]);
      data.captures[1].fragments.unshift(extra);
      for (const refs of [[field], [field, extra.id]]) {
        const version = {
          ...edition,
          fieldFragmentRefs: { ...edition.fieldFragmentRefs, [field]: refs },
        };
        expect(
          resolve({
            captures: data.captures,
            editions: [version],
            publications: data.publications.map((row) => ({ ...row, version })),
          }),
        ).toEqual(pending("guide_fragment_mismatch"));
      }
    },
  );

  it.each([
    ["code", "title", "Retirada: Materia de ensayo"],
    ["title", "code", "Retirada M1."],
    ["title", "code", "M10"],
  ] as const)(
    "checks the uncited field when citing %s despite a conflicting %s: %s",
    (cited, other, text) => {
      const data = citedGuide(cited, edition[cited]);
      const { fragments } = data.captures[1];
      fragments.push({ id: "omitted", field: other, text });
      expect(resolve(data)).toEqual(pending("guide_fragment_mismatch"));
      fragments.pop();
      for (const fragment of fragments)
        if (fragment.field === other) fragment.text = text;
      expect(resolve(data)).toEqual(pending("guide_fragment_mismatch"));
    },
  );

  it.each(["code", "title"] as const)(
    "retains the cited %s among repeated matching references",
    (field) => {
      const data = citedGuide(field, edition[field]);
      const version = structuredClone(edition);
      version.fieldFragmentRefs[field].unshift("copy");
      data.captures[1].fragments.unshift({
        id: "copy",
        field,
        text: edition[field],
      });
      const input = {
        ...data,
        editions: [version],
        publications: data.publications.map((row) => ({
          ...row,
          version: structuredClone(version),
        })),
      };
      expect(resolve(input)).toMatchObject({
        status: "accredited",
        guideCitation: { fragmentId: field, sourceQuote: edition[field] },
      });
      for (const row of input.publications)
        row.version.fieldFragmentRefs[field].pop();
      version.fieldFragmentRefs[field].pop();
      expect(resolve(input)).toEqual(pending("guide_fragment_mismatch"));
    },
  );

  it("keeps guide references within the published extraction and field", () => {
    const duplicated = {
      ...edition,
      fieldFragmentRefs: { code: ["code", "code"] },
    };
    expect(
      resolve({
        editions: [duplicated],
        publications: [{ ...publication, version: duplicated }],
      }),
    ).toEqual(pending("guide_fragment_mismatch"));
    const read = (change: Partial<AssertionEvidenceRef>) =>
      resolve({
        publications: [
          { ...publication, citation: { ...publication.citation, ...change } },
        ],
      });
    expect(read({ extractionId: "list" })).toEqual(
      pending("guide_source_mismatch"),
    );
    expect(read({ sourceUrl: listing.sourceUrl })).toEqual(
      pending("guide_source_mismatch"),
    );
    expect(read({ fragmentId: "entry" })).toEqual(pending("missing_fragment"));
    expect(read({ reviewed: false })).toEqual(pending("unreviewed_assertion"));
    const otherYear = {
      ...guide,
      extractionId: "previous",
      fragments: [{ id: "old", field: "title", text: "Materia de ensayo" }],
    };
    const mixed = {
      ...edition,
      fieldFragmentRefs: { code: ["code"], title: ["old"] },
    };
    expect(
      resolve({
        editions: [mixed],
        publications: [{ ...publication, version: mixed }],
        captures: [capture(), guide, listing, otherYear],
      }),
    ).toEqual(pending("guide_fragment_mismatch"));
    expect(
      resolve({
        captures: [
          capture(),
          guide,
          listing,
          { ...otherYear, fragments: guide.fragments },
        ],
      }),
    ).toEqual(pending("ambiguous_fragment"));
    const swapped = {
      ...guide,
      fragments: guide.fragments.map((f) => ({ ...f, field: "title" })),
    };
    expect(resolve({ captures: [capture(), listing, swapped] })).toEqual(
      pending("guide_fragment_mismatch"),
    );
  });

  it("isolates constructor inputs, selectors and all returned results", () => {
    const input = fixture();
    const verify = createOfferEditionVerifier(input);
    for (const row of input.links)
      Object.assign(row.citation, { reviewed: false });
    for (const row of input.editions) row.publishedAt.setTime(0);
    for (const row of input.publications)
      row.version.fieldFragmentRefs.code.length = 0;
    input.links.length = input.editions.length = input.publications.length = 0;
    for (const row of input.captures) {
      row.reviewDecidedAt.setTime(0);
      row.fragments.length = 0;
    }
    const selector = { ...scope };
    const result = verify(selector, current);
    if (result.status !== "ready") throw Error(result.reason);
    selector.siteId = "other";
    Object.assign(result.reference.scope, { siteId: "other" });
    result.citations.scope.reviewDecidedAt.setTime(0);
    const first = result.resolve("edition");
    expect(first.status).toBe("accredited");
    if (first.status !== "accredited") throw Error(first.reason);
    first.citation.reviewDecidedAt.setTime(0);
    first.guideCitation.reviewDecidedAt.setTime(0);
    Object.assign(first.reference.scope, { siteId: "other" });
    expect(result.resolve("edition")).toEqual(resolve());
    expect(result.resolve("unknown")).toEqual(pending("missing_edition"));
    expect(result.resolve("edition")).toEqual(resolve());
  });
});

function twoSites() {
  const south = { ...scope, offerId: "second", siteId: "south" };
  const southQuote = "Plazas 2026-27. Grado A, sede Sur, S1. Dos plazas.";
  const other = {
    ...offer(),
    id: south.offerId,
    destinationCentreId: south.siteId,
    sourceQuote: southQuote,
  };
  const annex = capture();
  annex.fragments.push({ id: "south", field: "section", text: southQuote });
  const otherReview = review({
    scope: south,
    offer: other,
    scopeCitation: {
      ...ref("scope"),
      fragmentId: "south",
      sourceQuote: southQuote,
    },
  });
  const today = { ...current, offers: [offer(), other] };
  const conditions = [review(), otherReview];
  const result = createOfferConditionsVerifier(conditions, [annex])(
    south,
    today,
  );
  if (result.status !== "accredited") throw Error(result.reason);
  const otherLink = {
    ...link,
    reference: result.reference,
    citation: {
      ...link.citation,
      fragmentId: "south-entry",
      sourceQuote: "Oferta B, sede Sur, S1 de 2026-27. Incluye M1, edición A.",
    },
  };
  const list = structuredClone(listing);
  list.fragments.push({
    id: "south-entry",
    field: "section",
    text: otherLink.citation.sourceQuote,
  });
  const data = structuredClone({
    ...fixture(),
    conditions,
    captures: [annex, guide, list],
    links: [otherLink],
  });
  return { data, today, south, otherLink };
}

describe("D39 offer inventory comparison", () => {
  it("matches individual inventories in either order, including unreviewed sites and gaps", () => {
    const { data, today, south } = twoSites();
    data.links.push({ ...link, editionId: "no-guide" });
    const requests = [
      { scope },
      { scope: { ...scope, siteId: "NORTH" }, selection: [] },
      { scope: south, selection: ["missing", "edition", "edition"] },
      { scope: south, selection: [] },
      { scope, selection: ["edition", "EDITION"] },
    ];
    const expected = requests.map(({ scope, selection }) =>
      inventoryOfferEditions(data, scope, today, selection),
    );
    const results = compareOfferInventories(data, requests, today);
    expect(results).toStrictEqual(expected);
    expect(
      compareOfferInventories(data, requests.toReversed(), today),
    ).toStrictEqual(expected.toReversed());
    expect(results).toMatchObject([
      {
        basis: "batch",
        entries: [
          {
            result: pending("missing_link"),
            otherOffers: [{ status: "accredited" }],
          },
          { result: pending("missing_edition") },
        ],
      },
      pending("missing_review"),
      {
        basis: "selection",
        entries: [
          { result: pending("missing_edition") },
          { result: { status: "accredited" } },
        ],
      },
      { basis: "selection", entries: [] },
      { entries: [{ editionId: null, result: pending("ambiguous_edition") }] },
    ]);
  });

  it("distinguishes an empty batch from an empty selection for the same site", () => {
    const data = { ...fixture(), editions: [], links: [] };
    const requests = [{ scope }, { scope, selection: [] }];
    expect(compareOfferInventories(data, requests, current)).toMatchObject([
      { basis: "batch", entries: [] },
      { basis: "selection", entries: [] },
    ]);
  });

  it("prepares once per nonempty comparison and reads the next snapshot afresh", async () => {
    const { data, today, south, otherLink } = twoSites();
    const requests = [{ scope }, { scope: south }, { scope: south }];
    const prepare = vi.spyOn(
      await import("./offer-edition.ts"),
      "createOfferEditionVerifier",
    );
    try {
      expect(compareOfferInventories(data, [], today)).toEqual([]);
      expect(prepare).not.toHaveBeenCalled();
      const results = compareOfferInventories(data, requests, today);
      expect(prepare).toHaveBeenCalledTimes(1);
      data.links.push(otherLink);
      expect(compareOfferInventories(data, requests, today)).toMatchObject([
        { entries: [{ result: pending("missing_link"), otherOffers: [] }] },
        { entries: [{ result: pending("ambiguous_link") }] },
        { entries: [{ result: pending("ambiguous_link") }] },
      ]);
      expect(prepare).toHaveBeenCalledTimes(2);
      expect(results[2]).toMatchObject({
        entries: [{ result: { status: "accredited" } }],
      });
    } finally {
      prepare.mockRestore();
    }
  });

  it("isolates sibling evidence and repeated inventories from mutations", () => {
    const { data, today, south } = twoSites();
    const requests = [{ scope }, { scope: south }, { scope: south }];
    const [north, first, repeated] = compareOfferInventories(
      data,
      requests,
      today,
    );
    const expected = inventoryOfferEditions(data, south, today);
    if (north?.status !== "ready" || first?.status !== "ready")
      throw Error("Missing offers");
    const sibling = north.entries[0]?.otherOffers[0];
    const local = first.entries[0]?.result;
    if (!sibling || local?.status !== "accredited")
      throw Error("Missing evidence");
    sibling.citation.reviewDecidedAt.setTime(0);
    Object.assign(sibling.reference.scope, { siteId: "changed" });
    expect(first).toStrictEqual(expected);
    local.guideCitation.reviewDecidedAt.setTime(0);
    first.citations.scope.reviewDecidedAt.setTime(0);
    Object.assign(first.reference.scope, { siteId: "changed" });
    first.entries.length = 0;
    expect(repeated).toStrictEqual(expected);
    expect(inventoryOfferEditions(data, south, today)).toStrictEqual(expected);
  });

  it("keeps a different guide year and its citations local, even with an empty sibling selection", () => {
    const { data, today, south, otherLink } = twoSites();
    for (const row of data.editions) row.academicYear = "2025-26";
    for (const row of data.publications) row.version.academicYear = "2025-26";
    const results = compareOfferInventories(
      data,
      [{ scope, selection: [] }, { scope: south }],
      today,
    );
    expect(results).toStrictEqual([
      inventoryOfferEditions(data, scope, today, []),
      inventoryOfferEditions(data, south, today),
    ]);
    expect(results[1]).toMatchObject({
      entries: [
        {
          result: {
            ...pending("guide_year_mismatch"),
            guideYear: "2025-26",
            citation: { sourceQuote: otherLink.citation.sourceQuote },
            guideCitation: { sourceQuote: "Código M1." },
          },
        },
      ],
    });
  });
});

describe("D39 offer inventory from reviewed evidence", () => {
  function sharedGuide(
    courseId = "second-course",
    academicYear = edition.academicYear,
  ) {
    const second = {
      ...edition,
      editionId: "second-edition",
      courseId,
      academicYear,
      code: "M2",
      title: "Segunda materia",
      fieldFragmentRefs: { code: ["code-two"] },
    };
    const secondPublication = {
      ...publication,
      version: structuredClone(second),
      citation: {
        ...publication.citation,
        fragmentId: "code-two",
        sourceQuote: "Código M2.",
      },
    };
    const secondLink = {
      ...link,
      editionId: second.editionId,
      courseId: second.courseId,
      citation: {
        ...link.citation,
        fragmentId: "entry-two",
        sourceQuote:
          "Oferta A, sede Norte, S1 de 2026-27. Incluye M2, edición B.",
      },
    };
    const guideFragments = [
      ...guide.fragments,
      { id: "code-two", field: "code", text: "Código M2." },
    ];
    const data = {
      conditions: [review()],
      links: [secondLink, link],
      editions: [edition, second],
      publications: [secondPublication, publication],
      captures: [
        capture(),
        { ...guide, fragments: guideFragments },
        {
          ...listing,
          fragments: [
            ...listing.fragments,
            {
              id: "entry-two",
              field: "section",
              text: secondLink.citation.sourceQuote,
            },
          ],
        },
      ],
    };
    return { data, second, secondPublication, secondLink, guideFragments };
  }

  it.each([false, true])(
    "keeps both citations and the year warning across a shared extraction (reversed: %s)",
    (reverse) => {
      const { data, second, secondLink, guideFragments } = sharedGuide(
        edition.courseId,
        "2025-26",
      );
      const entries = [
        {
          editionId: edition.editionId,
          result: {
            status: "accredited",
            guideYear: "2026-27",
            citation: {
              fragmentId: "entry",
              sourceQuote: link.citation.sourceQuote,
            },
            guideCitation: { fragmentId: "code", sourceQuote: "Código M1." },
          },
        },
        {
          editionId: second.editionId,
          result: {
            ...pending("guide_year_mismatch"),
            guideYear: "2025-26",
            citation: {
              fragmentId: "entry-two",
              sourceQuote: secondLink.citation.sourceQuote,
            },
            guideCitation: {
              fragmentId: "code-two",
              sourceQuote: "Código M2.",
            },
          },
        },
      ];
      if (reverse) {
        data.publications.reverse();
        guideFragments.reverse();
        data.editions.reverse();
        entries.reverse();
      }
      expect(inventoryOfferEditions(data, scope, current)).toMatchObject({
        basis: "batch",
        entries,
      });
      for (const entry of entries) {
        expect(
          inventoryOfferEditions(data, scope, current, [entry.editionId]),
        ).toMatchObject({ basis: "selection", entries: [entry] });
      }
    },
  );

  it("requires unique fragments across years and a single publication per course year", () => {
    const { data, second, secondPublication } = sharedGuide(
      edition.courseId,
      "2025-26",
    );
    const borrowing = {
      ...second,
      title: edition.title,
      fieldFragmentRefs: { ...second.fieldFragmentRefs, title: ["title"] },
    };
    const borrowed = {
      ...data,
      editions: [edition, borrowing],
      publications: [publication, { ...secondPublication, version: borrowing }],
    };
    const ambiguous = sharedGuide(edition.courseId).data;
    for (const id of [edition.editionId, second.editionId]) {
      expect(resolve(borrowed, id)).toEqual(pending("guide_fragment_mismatch"));
      expect(resolve(ambiguous, id)).toEqual(pending("ambiguous_publication"));
    }
  });

  it("allows an omitted owner but rejects conflicting course or year identities in the batch", () => {
    const { data, second } = sharedGuide(edition.courseId, "2025-26");
    expect(resolve({ ...data, editions: [edition] })).toEqual(resolve());
    for (const candidates of [
      [{ ...second, courseId: "another-course" }],
      [{ ...second, academicYear: "2024-25" }],
      [second, second],
    ]) {
      expect(resolve({ ...data, editions: [edition, ...candidates] })).toEqual(
        pending("guide_fragment_mismatch"),
      );
    }
  });

  it.each([false, true])(
    "requires the full version of each owner across repeated lookups (reversed: %s)",
    (reverse) => {
      for (const change of [
        { title: "Otra materia" },
        { publishedAt: new Date("2026-08-09") },
        { fieldFragmentRefs: { code: ["code"] } },
      ]) {
        const { data, second, guideFragments } = sharedGuide(
          edition.courseId,
          "2025-26",
        );
        const editions = [edition, { ...second, ...change }];
        if (reverse) {
          editions.reverse();
          data.publications.reverse();
          guideFragments.reverse();
        }
        const offer = createOfferEditionVerifier({ ...data, editions })(
          scope,
          current,
        );
        if (offer.status !== "ready") throw Error(offer.reason);
        for (const { editionId } of [...editions, edition]) {
          expect(offer.resolve(editionId)).toEqual(
            pending(
              editionId === second.editionId
                ? "guide_edition_mismatch"
                : "guide_fragment_mismatch",
            ),
          );
        }
      }
    },
  );

  it.each(["2025-27", "2025-26 ", "0000-01"])(
    "rejects a shared owner with an invalid year %j even without a candidate",
    (year) => {
      const { data, second } = sharedGuide(edition.courseId, year);
      expect(resolve(data, second.editionId)).toEqual(
        pending("guide_edition_mismatch"),
      );
      for (const editions of [data.editions, [edition]]) {
        expect(resolve({ ...data, editions })).toEqual(
          pending("guide_fragment_mismatch"),
        );
      }
    },
  );

  it("accepts a consecutive year across centuries outside the selection", () => {
    const { data } = sharedGuide(edition.courseId, "1999-00");
    expect(resolve({ ...data, editions: [edition], links: [link] })).toEqual(
      resolve(),
    );
  });

  it("attributes both fields to their own publication regardless of which one was cited", () => {
    const { data: pair, second: original, guideFragments } = sharedGuide();
    const second = {
      ...original,
      title: edition.title,
      fieldFragmentRefs: {
        ...original.fieldFragmentRefs,
        title: ["title-two"],
      },
    };
    guideFragments.push({
      id: "title-two",
      field: "title",
      text: second.title,
    });
    const otherPublication = {
      version: structuredClone(second),
      supersededByEditionId: null,
      citation: {
        ...publication.citation,
        fragmentId: "title-two",
        sourceQuote: second.title,
        codeLabel: undefined,
      },
    };
    const data = {
      ...pair,
      editions: [edition, second],
      publications: [otherPublication, publication],
    };
    const otherEntry = {
      editionId: second.editionId,
      result: {
        status: "accredited",
        courseId: second.courseId,
        citation: { fragmentId: "entry-two" },
        guideCitation: { fragmentId: "title-two" },
      },
    };
    expect(
      compareOfferInventories(
        data,
        [
          { scope, selection: [second.editionId] },
          { scope },
          { scope, selection: [] },
        ],
        current,
      ),
    ).toMatchObject([
      { basis: "selection", entries: [otherEntry] },
      { basis: "batch", entries: [{ result: resolve() }, otherEntry] },
      { basis: "selection", entries: [] },
    ]);
    expect(resolve({ ...data, editions: [edition] })).toEqual(resolve());
    const unreviewed = {
      ...otherPublication,
      citation: { ...otherPublication.citation, reviewed: false },
    };
    expect(
      resolve({ ...data, publications: [publication, unreviewed] }),
    ).toEqual(pending("guide_fragment_mismatch"));
    // Equal titles do not make a fragment transferable between editions.
    second.fieldFragmentRefs.title.push("title");
    otherPublication.version.fieldFragmentRefs.title.push("title");
    for (const publications of [
      data.publications,
      data.publications.toReversed(),
    ]) {
      for (const id of [edition.editionId, second.editionId]) {
        expect(resolve({ ...data, publications }, id)).toEqual(
          pending("guide_fragment_mismatch"),
        );
      }
    }
  });

  it("keeps both citations with the right edition in a mixed selection", () => {
    const { data, second, secondPublication, secondLink } = sharedGuide();
    const selection = [second.editionId, edition.editionId, second.editionId];
    expect(
      inventoryOfferEditions(data, scope, current, selection),
    ).toMatchObject({
      basis: "selection",
      entries: [
        {
          editionId: second.editionId,
          result: {
            status: "accredited",
            courseId: "second-course",
            citation: {
              fragmentId: "entry-two",
              sourceQuote: secondLink.citation.sourceQuote,
            },
            guideCitation: {
              fragmentId: "code-two",
              sourceQuote: "Código M2.",
            },
          },
        },
        { editionId: edition.editionId, result: resolve() },
      ],
    });
    expect(resolve({ ...data, editions: [edition] })).toEqual(resolve());
    for (const change of [
      { citation: { ...secondPublication.citation, reviewed: false } },
      { version: { ...second, code: "M20" } },
      {
        version: {
          ...second,
          courseId: edition.courseId,
          academicYear: "2025-26",
        },
      },
    ]) {
      expect(
        resolve({
          ...data,
          publications: [publication, { ...secondPublication, ...change }],
        }),
      ).toEqual(pending("guide_fragment_mismatch"));
    }
  });

  it("does not repair case, expose rejected identifiers or transfer a link across periods", () => {
    const data = fixture();
    const wrongPeriod = {
      ...link,
      reference: {
        ...link.reference,
        scope: { ...scope, period: "S2" as const },
      },
    };
    expect(
      inventoryOfferEditions({ ...data, links: [wrongPeriod] }, scope, current),
    ).toMatchObject({
      entries: [{ result: pending("missing_link"), otherOffers: [] }],
    });
    expect(
      inventoryOfferEditions(
        { ...data, links: [{ ...link, editionId: "EDITION" }] },
        scope,
        current,
      ),
    ).toMatchObject({
      entries: [
        {
          editionId: "edition",
          result: pending("missing_link"),
          otherOffers: [],
        },
      ],
    });
    expect(
      inventoryOfferEditions(data, scope, current, ["EDITION"]),
    ).toMatchObject({
      entries: [{ editionId: "EDITION", result: pending("missing_edition") }],
    });
    for (const ids of [
      ["edition", "EDITION"],
      ["EDITION", "edition"],
      ["Edition", "EDITION"],
      ["EDITION", "Edition"],
    ]) {
      expect(inventoryOfferEditions(data, scope, current, ids)).toMatchObject({
        entries: [{ editionId: null, result: pending("ambiguous_edition") }],
      });
    }
    const unsafe = "test@example.invalid";
    const result = inventoryOfferEditions(data, scope, current, [unsafe]);
    expect(result).toMatchObject({
      entries: [{ editionId: null, result: pending("missing_edition") }],
    });
    expect(JSON.stringify(result)).not.toContain(unsafe);
  });

  it.each([
    ["edition", "EDITION"],
    ["EDITION", "edition"],
  ])("redacts batch edition collisions in order %s, %s", (first, second) => {
    const editions = [first, second].map((editionId) => ({
      ...edition,
      editionId,
    }));
    const result = inventoryOfferEditions(
      { ...fixture(), editions },
      scope,
      current,
    );
    expect(result).toMatchObject({
      entries: [
        {
          editionId: null,
          result: pending("ambiguous_edition"),
          otherOffers: [],
        },
      ],
    });
  });

  it.each([
    ["Missing", "MISSING"],
    ["MISSING", "Missing"],
  ])("redacts batch links without a guide in order %s, %s", (first, second) => {
    const links = [first, second].map((editionId) => ({ ...link, editionId }));
    const result = inventoryOfferEditions(
      { ...fixture(), editions: [], links },
      scope,
      current,
    );
    expect(result).toMatchObject({
      entries: [
        {
          editionId: null,
          result: pending("missing_edition"),
          otherOffers: [],
        },
      ],
    });
  });

  it("keeps batch collisions separate from a verified sibling in every duplicate order", () => {
    const { data, today, otherLink } = twoSites();
    const repeated = [
      ["item", "item", "ITEM"],
      ["item", "ITEM", "item"],
      ["ITEM", "item", "item"],
    ];
    for (const guides of repeated) {
      for (const listings of repeated) {
        const batch = {
          ...data,
          editions: [
            ...guides.map((id) => ({ ...edition, editionId: `guide-${id}` })),
            edition,
          ],
          links: [
            ...listings.map((id) => ({ ...link, editionId: `link-${id}` })),
            otherLink,
          ],
        };
        expect(inventoryOfferEditions(batch, scope, today)).toMatchObject({
          entries: [
            {
              editionId: null,
              result: pending("ambiguous_edition"),
              otherOffers: [],
            },
            {
              editionId: "edition",
              result: pending("missing_link"),
              otherOffers: [
                { status: "accredited", reference: otherLink.reference },
              ],
            },
            {
              editionId: null,
              result: pending("missing_edition"),
              otherOffers: [],
            },
          ],
        });
      }
    }
  });

  it("preserves exact duplicates and gives a known edition priority over link spelling", () => {
    const data = fixture();
    const wrongCase = { ...link, editionId: "EDITION" };
    for (const links of [
      [link, wrongCase],
      [wrongCase, link],
      [link, link],
    ]) {
      expect(
        inventoryOfferEditions({ ...data, links }, scope, current),
      ).toMatchObject({
        entries: [{ editionId: "edition", result: pending("ambiguous_link") }],
      });
    }
    expect(
      inventoryOfferEditions(
        { ...data, editions: [edition, edition] },
        scope,
        current,
      ),
    ).toMatchObject({
      entries: [{ editionId: "edition", result: pending("ambiguous_edition") }],
    });
    const outside = {
      ...wrongCase,
      reference: { ...link.reference, scope: { ...scope, siteId: "south" } },
    };
    expect(
      inventoryOfferEditions(
        { ...data, editions: [], links: [outside, link, link] },
        scope,
        current,
      ),
    ).toMatchObject({
      entries: [{ editionId: "edition", result: pending("missing_edition") }],
    });
  });

  it("distinguishes a missing link from evidence only for another site", () => {
    const { data, today, south, otherLink } = twoSites();
    const north = inventoryOfferEditions(data, scope, today);
    expect(north).toMatchObject({
      status: "ready",
      basis: "batch",
      reference: reviewed.reference,
      citations: reviewed.citations,
      entries: [
        {
          editionId: "edition",
          result: pending("missing_link"),
          otherOffers: [
            {
              status: "accredited",
              reference: otherLink.reference,
              citation: { sourceQuote: otherLink.citation.sourceQuote },
              guideCitation: { sourceQuote: "Código M1." },
            },
          ],
        },
      ],
    });
    const target = inventoryOfferEditions(data, south, today);
    expect(target).toMatchObject({
      reference: otherLink.reference,
      entries: [
        {
          result: { status: "accredited", reference: otherLink.reference },
          otherOffers: [],
        },
      ],
    });
    data.links.push(structuredClone(link));
    expect(inventoryOfferEditions(data, scope, today)).toMatchObject({
      entries: [{ result: resolve(), otherOffers: [] }],
    });
    data.links.length = 0;
    expect(inventoryOfferEditions(data, scope, today)).toMatchObject({
      entries: [{ result: pending("missing_link"), otherOffers: [] }],
    });
  });

  it.each([
    ["missing_link", []],
    [
      "link_version_mismatch",
      [{ ...link, reference: { scope, revision: "old" } }],
    ],
    ["ambiguous_link", [link, { ...link, editionId: "EDITION" }]],
  ] as const)(
    "isolates North and NORTH in the inventory when north has %s",
    (reason, local) => {
      const { data, today, otherLink } = twoSites();
      const variants = ["North", "NORTH"].map((siteId) => ({
        ...link,
        reference: { ...link.reference, scope: { ...scope, siteId } },
      }));
      const south = {
        status: "accredited",
        reference: otherLink.reference,
        citation: { sourceQuote: otherLink.citation.sourceQuote },
        guideCitation: { sourceQuote: "Código M1." },
      };
      for (const order of [variants, variants.toReversed()]) {
        for (let i = 0; i <= order.length; i++) {
          const links = order.toSpliced(i, 0, otherLink);
          for (const rows of [
            [...local, ...links],
            [...links, ...local.toReversed()],
          ]) {
            expect(
              inventoryOfferEditions({ ...data, links: rows }, scope, today),
            ).toMatchObject({
              entries: [
                {
                  editionId: "edition",
                  result: pending(reason),
                  otherOffers: reason === "missing_link" ? [south] : [],
                },
              ],
            });
          }
        }
      }
    },
  );

  it("keeps local failures and never treats an unchecked sibling as evidence", () => {
    const { data, today, otherLink } = twoSites();
    for (const changes of [
      { links: [otherLink, otherLink] },
      {
        links: [
          {
            ...otherLink,
            reference: { ...otherLink.reference, revision: "old" },
          },
        ],
      },
      { links: [{ ...otherLink, citation: null }] },
      { conditions: [review()] },
      { conditions: [...data.conditions, ...data.conditions.slice(1)] },
      { publications: [{ ...publication, supersededByEditionId: "later" }] },
    ]) {
      expect(
        inventoryOfferEditions({ ...data, ...changes }, scope, today),
      ).toMatchObject({
        entries: [{ result: pending("missing_link"), otherOffers: [] }],
      });
    }
    expect(inventoryOfferEditions(data, scope, current)).toMatchObject({
      entries: [{ result: pending("missing_link"), otherOffers: [] }],
    });
    expect(
      inventoryOfferEditions(data, scope, {
        ...today,
        offers: [...today.offers, ...today.offers.slice(1)],
      }),
    ).toMatchObject({
      entries: [{ result: pending("missing_link"), otherOffers: [] }],
    });
    const stale = { ...link, reference: { scope, revision: "old" } };
    expect(
      inventoryOfferEditions(
        { ...data, links: [stale, otherLink] },
        scope,
        today,
      ),
    ).toMatchObject({
      entries: [{ result: pending("link_version_mismatch"), otherOffers: [] }],
    });
  });

  it("retains each target link without a guide, including a different version of the same course", () => {
    const { data, today, otherLink } = twoSites();
    const missing = {
      ...link,
      editionId: "new",
      guideExtractionId: "new-guide",
      citation: null,
    };
    const batch = {
      ...data,
      editions: [
        edition,
        { ...edition, editionId: "foreign", institutionId: "elsewhere" },
      ],
      links: [
        link,
        missing,
        missing,
        { ...otherLink, editionId: "other-only" },
      ],
    };
    expect(inventoryOfferEditions(batch, scope, today)).toMatchObject({
      basis: "batch",
      entries: [
        { editionId: "edition", result: resolve() },
        { editionId: "new", result: pending("missing_edition") },
      ],
    });
    expect(inventoryOfferEditions(batch, scope, today, [])).toMatchObject({
      basis: "selection",
      entries: [],
    });
    expect(
      inventoryOfferEditions(batch, scope, today, [
        "edition",
        "edition",
        "unknown",
      ]),
    ).toMatchObject({
      basis: "selection",
      entries: [
        { editionId: "edition", result: resolve() },
        { editionId: "unknown", result: pending("missing_edition") },
      ],
    });
  });

  it("preserves ambiguity, replacement and chronology without inferring incompatibility", () => {
    const data = fixture();
    for (const [changes, reason] of [
      [
        { editions: [edition, { ...edition, editionId: "EDITION" }] },
        "ambiguous_edition",
      ],
      [{ links: [link, link] }, "ambiguous_link"],
      [{ publications: [publication, publication] }, "ambiguous_publication"],
      [
        { publications: [{ ...publication, supersededByEditionId: "new" }] },
        "superseded_edition",
      ],
      [
        {
          captures: [
            capture(),
            listing,
            {
              ...guide,
              extractedAt: new Date("2026-08-08T00:00:00.001Z"),
              reviewDecidedAt: new Date("2026-09-10"),
            },
          ],
        },
        "guide_source_mismatch",
      ],
      [
        {
          captures: [capture(), listing, { ...guide, institutionId: "origin" }],
        },
        "source_institution_mismatch",
      ],
    ] as const) {
      expect(
        inventoryOfferEditions({ ...data, ...changes }, scope, current),
      ).toMatchObject({
        entries: [{ result: pending(reason), otherOffers: [] }],
      });
    }
    expect(
      inventoryOfferEditions(
        { ...data, conditions: [review(), review()] },
        scope,
        current,
        [],
      ),
    ).toEqual(pending("ambiguous_review"));
    expect(
      inventoryOfferEditions(data, scope, {
        ...current,
        offers: [offer(), offer()],
      }),
    ).toEqual(pending("ambiguous_offer"));
    expect(
      inventoryOfferEditions(data, scope, { ...current, asOf: "2026-11-01" }),
    ).toEqual(pending("expired"));
  });

  it("keeps verified year evidence and isolates dates, scopes and input snapshots", () => {
    const data = fixture();
    for (const e of data.editions) e.academicYear = "2025-26";
    for (const p of data.publications) p.version.academicYear = "2025-26";
    const read = () => inventoryOfferEditions(data, scope, current);
    const first = read();
    const original = structuredClone(first);
    if (first.status !== "ready") throw Error(first.reason);
    const result = first.entries[0]?.result;
    expect(result).toMatchObject({
      ...pending("guide_year_mismatch"),
      guideYear: "2025-26",
      citation: { sourceQuote: link.citation.sourceQuote },
      guideCitation: { sourceQuote: "Código M1." },
    });
    if (!result || !("guideCitation" in result))
      throw Error("Missing citation");
    result.guideCitation.reviewDecidedAt.setTime(0);
    first.citations.scope.reviewDecidedAt.setTime(0);
    Object.assign(first.reference.scope, { siteId: "changed" });
    const second = read();
    expect(second).toEqual(original);
    for (const row of data.captures) row.reviewDecidedAt.setTime(0);
    expect(second).toEqual(original);
  });
});
