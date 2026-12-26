import { describe, expect, it } from "vitest";
import {
  capture,
  context,
  offer,
  review,
  scope,
} from "../../../../tests/fixtures/offer-conditions.ts";
import { createOfferConditionsVerifier } from "./offer-conditions.ts";
import {
  createOfferEditionVerifier,
  type OfferEditionData,
} from "./offer-edition.ts";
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
