import { LODZ_CONNECTOR_ID, requireSourceConnector } from "@ea/sources";
import { describe, expect, it } from "vitest";
import {
  buildDestinationMatrix,
  type DestinationCoverageContext,
  type DestinationCoverageScope,
  type Publication,
  validateScopes,
} from "./destination-matrix.ts";
import {
  DestinationCoverageMismatch,
  parseDestinationCoverageInput,
} from "./index.ts";

type MatrixData = Parameters<typeof buildDestinationMatrix>[1];
type GuideEvidence =
  MatrixData["sources"] extends ReadonlyMap<string, infer T> ? T : never;
type OfferEvidence =
  MatrixData["offers"] extends ReadonlyMap<string, infer T> ? T : never;

const institutionId = "10c5aeb0-bb67-4c94-b3ad-8c82ced87601";
const destinationCentreId = "10c5aeb0-bb67-4c94-b3ad-8c82ced87602";
const offerId = "10c5aeb0-bb67-4c94-b3ad-8c82ced87603";
const otherId = "10c5aeb0-bb67-4c94-b3ad-8c82ced87604";
const originInstitutionId = "10c5aeb0-bb67-4c94-b3ad-8c82ced87605";
const degreeId = "10c5aeb0-bb67-4c94-b3ad-8c82ced87606";
const connectorId = LODZ_CONNECTOR_ID;
const host = requireSourceConnector(connectorId).defaultBaseUrl;
const academicYear = "2026-27";
const inventory = {
  sourceUrl: "https://example.test/operacion/inventario-privado",
  sourceQuote: "Cita de inventario ficticio de acceso restringido.",
  total: 1,
};
const code = "COURSE-01";
const pilot = {
  packageId: "I1-10" as const,
  institutionId,
  destinationCentreId,
  connectorId,
  originInstitutionId,
  degreeId,
  sourceUrl: "https://example.test/operacion/pilotos-privados",
  sourceQuote: "Cita sintética del inventario de pilotos.",
};
const offer: OfferEvidence = {
  id: offerId,
  destinationInstitutionId: institutionId,
  destinationCentreId,
  originInstitutionId,
  degreeId,
  academicYear,
  agreementValidFrom: "2026-09-01",
  agreementValidUntil: null,
  sourceUrl: "https://example.test/operacion/oferta-privada",
  sourceQuote: `La oferta ficticia incluye la asignatura ${code} en S1.`,
};
const link = {
  offerId,
  academicYear,
  period: "S1" as const,
  code,
  sourceUrl: offer.sourceUrl,
  sourceQuote: offer.sourceQuote,
};
const context = {
  asOf: "2026-12-19",
  pilots: [pilot],
  reviewedLinks: [link],
} satisfies DestinationCoverageContext;
const values = {
  creditsValue: "6",
  creditsSystem: "ECTS",
  periodNormalized: "S1",
  periodRaw: "Primer semestre",
  languages: ["es", "en"],
  contents: "Contenido sintético de la guía.",
  learningOutcomes: "Resultados de aprendizaje ficticios.",
} satisfies NonNullable<Publication["previous"]>;

function guideUrl(code: string) {
  return new URL(`/en/document/${code}.html`, host).href;
}

function source(
  code: string,
  patch: Partial<NonNullable<GuideEvidence["capture"]>> = {},
): GuideEvidence {
  return {
    url: guideUrl(code),
    sourceId: `source-${code}`,
    institutionId,
    connector: connectorId,
    sourceKind: "html",
    sourceStatus: "active",
    lastAttempt: "downloaded",
    capture: {
      captureId: `capture-${code}`,
      captureStatus: "downloaded",
      extractionId: `extraction-${code}`,
      extractedCode: code,
      reviewDecision: "published",
      reviewCurrent: true,
      privateCatalogue: false,
      ...patch,
    },
  };
}

function publication(
  code: string,
  patch: Partial<Publication["current"]> = {},
): Publication {
  return {
    institutionId,
    code,
    current: {
      ...values,
      ...patch,
      id: `edition-${code}`,
      extractionId: `extraction-${code}`,
      academicYear: patch.academicYear ?? academicYear,
    },
    previous: null,
  };
}

const scope: DestinationCoverageScope = {
  institutionId,
  destinationCentreId,
  offerId,
  connectorId,
  academicYear,
  period: "S1",
  inventory,
  guides: [
    {
      code,
      url: guideUrl(code),
      applicability: {
        applies: true,
        sourceUrl: offer.sourceUrl,
        sourceQuote: offer.sourceQuote,
      },
    },
  ],
};

function evidence(
  sources: readonly GuideEvidence[] = [source(code)],
  publications: readonly Publication[] = [publication(code)],
  offerRecord = offer,
): MatrixData {
  return {
    institutions: new Set([institutionId]),
    centres: new Map([[destinationCentreId, institutionId]]),
    offers: new Map([[offerId, offerRecord]]),
    sources: new Map(sources.map((source) => [source.url, source])),
    publications,
  };
}

function matrix(
  scopes: readonly DestinationCoverageScope[],
  data = evidence(),
  coverageContext: DestinationCoverageContext = context,
) {
  return buildDestinationMatrix(validateScopes(scopes), data, coverageContext);
}

describe("buildDestinationMatrix", () => {
  it("counts seven publications, two guides awaiting review and one absent guide", () => {
    const codes = Array.from(
      { length: 10 },
      (_, index) => `GUIDE-${index + 1}`,
    );
    const guides = codes.map((code, index) => ({
      code,
      url: index === 9 ? null : guideUrl(code),
    }));
    const published = codes.slice(0, 7);
    const pending = codes.slice(7, 9);
    const sources = [
      ...published.map((code) => source(code)),
      ...pending.map((code) =>
        source(code, { reviewDecision: "in_review", reviewCurrent: false }),
      ),
    ];
    const [cell] = matrix(
      [{ ...scope, guides, inventory: { ...inventory, total: 10 } }],
      evidence(
        sources,
        published.map((code) => publication(code)),
      ),
    );

    expect(cell).toMatchObject({
      denominator: 10,
      complete: true,
      totals: {
        active: 9,
        captured: 9,
        extracted: 9,
        reviewed: 7,
        published: 7,
      },
    });
    expect(cell?.rows.slice(7)).toEqual([
      expect.objectContaining({
        extracted: true,
        reviewed: false,
        published: false,
      }),
      expect.objectContaining({
        extracted: true,
        reviewed: false,
        published: false,
      }),
      expect.objectContaining({
        active: false,
        captured: false,
        published: false,
        editionId: null,
      }),
    ]);
  });

  it.each([
    { inventory: null, denominator: null },
    { inventory: { ...inventory, total: null }, denominator: null },
    { inventory: { ...inventory, total: 10 }, denominator: 10 },
  ])(
    "keeps the denominator honest for incomplete inventories (%#)",
    ({ inventory, denominator }) => {
      const [cell] = matrix(
        [{ ...scope, offerId: null, destinationCentreId: null, inventory }],
        evidence(),
        { ...context, pilots: [{ ...pilot, destinationCentreId: null }] },
      );
      expect(cell).toMatchObject({
        denominator,
        complete: false,
        totals: { published: 1 },
      });
      expect(cell).not.toHaveProperty("percentage");
    },
  );

  it("confirms a reviewed publication with an exact offer citation and keeps the inventory private", () => {
    const [cell] = matrix([scope]);
    expect(cell?.rows[0]).toMatchObject({
      published: true,
      applicability: "confirmed",
    });
    const output = JSON.stringify(cell);
    for (const privateValue of [
      inventory.sourceQuote,
      inventory.sourceUrl,
      offer.sourceQuote,
      offer.sourceUrl,
      guideUrl(code),
      pilot.sourceUrl,
      pilot.sourceQuote,
    ])
      expect(output).not.toContain(privateValue);
  });

  it("does not promote a guide flag or code mention into independent positive evidence", () => {
    const sourceQuote = `${code} no está disponible en esta oferta.`;
    const negative = {
      ...scope,
      guides: [
        {
          code,
          url: guideUrl(code),
          applicability: {
            applies: true,
            sourceUrl: offer.sourceUrl,
            sourceQuote,
          },
        },
      ],
    };
    for (const reviewedLinks of [[], [link]]) {
      const [cell] = matrix(
        [negative],
        evidence(undefined, undefined, { ...offer, sourceQuote }),
        { ...context, reviewedLinks },
      );
      expect(cell?.rows[0]).toMatchObject({
        published: true,
        applicability: "unverified",
      });
    }
    const [missing] = matrix([scope], evidence(), {
      ...context,
      reviewedLinks: [],
    });
    expect(missing?.rows[0]?.applicability).toBe("unverified");
  });

  it("marks the old and new period without counting the publication twice", () => {
    const current = publication(code, { periodNormalized: "S2" });
    const cells = matrix(
      [scope, { ...scope, period: "S2" }, { ...scope, period: "anual" }],
      evidence([source(code)], [{ ...current, previous: values }]),
    );
    expect(cells.map((cell) => cell.totals.published)).toEqual([0, 1, 0]);
    expect(cells.map((cell) => cell.rows[0]?.changes)).toEqual([
      ["period"],
      ["period"],
      [],
    ]);
    expect(cells[1]?.rows[0]?.applicability).toBe("unverified");
  });

  it("retains a publication after an unsuccessful download attempt", () => {
    const [cell] = matrix(
      [scope],
      evidence([{ ...source(code), lastAttempt: "failed" }]),
    );
    expect(cell?.rows[0]).toMatchObject({
      lastAttempt: "failed",
      captured: true,
      published: true,
      applicability: "confirmed",
    });
  });

  it.each([
    { institutionId: otherId },
    { connector: "agh-sylabus-html" },
    { sourceKind: "pdf" },
    { url: guideUrl("OTHER") },
  ] satisfies Partial<GuideEvidence>[])(
    "rejects guide evidence from a different source or scope (%#)",
    (patch) => {
      const [cell] = matrix([scope], evidence([{ ...source(code), ...patch }]));
      expect(cell?.rows[0]).toMatchObject({
        active: false,
        captured: false,
        published: false,
        lastAttempt: null,
      });
    },
  );

  it.each([
    { extractedCode: `${code}A` },
    { privateCatalogue: true },
    { extractionId: null },
  ] satisfies Partial<NonNullable<GuideEvidence["capture"]>>[])(
    "does not count an extraction without exact guide identity (%#)",
    (patch) => {
      const [cell] = matrix([scope], evidence([source(code, patch)]));
      expect(cell?.rows[0]).toMatchObject({
        captured: true,
        extracted: false,
        reviewed: false,
        published: false,
      });
    },
  );

  it.each([
    { reviewCurrent: false },
    { reviewDecision: "rejected" },
  ] satisfies Partial<NonNullable<GuideEvidence["capture"]>>[])(
    "requires a current publication decision (%#)",
    (patch) => {
      const [cell] = matrix([scope], evidence([source(code, patch)]));
      expect(cell?.rows[0]).toMatchObject({
        extracted: true,
        published: false,
        applicability: "unverified",
      });
    },
  );

  it.each([
    { ...publication(code), institutionId: otherId },
    { ...publication(code), code: "OTHER" },
    publication(code, { academicYear: "2025-26" }),
    publication(code, { periodNormalized: "S2" }),
  ])(
    "does not count an edition for a different institution, guide, year or period (%#)",
    (edition) => {
      const [cell] = matrix([scope], evidence([source(code)], [edition]));
      expect(cell?.rows[0]).toMatchObject({
        reviewed: true,
        published: false,
        editionId: null,
      });
    },
  );

  it.each([
    { destinationInstitutionId: otherId },
    { destinationCentreId: otherId },
    { academicYear: "2025-26" },
  ] satisfies Partial<OfferEvidence>[])(
    "rejects an offer outside the matrix scope (%#)",
    (patch) => {
      const build = () =>
        matrix([scope], evidence(undefined, undefined, { ...offer, ...patch }));
      expect(build).toThrow("destination_scope_mismatch");
      expect(build).toThrow(DestinationCoverageMismatch);
    },
  );

  it.each([
    { agreementValidUntil: "2026-12-18" },
    { agreementValidFrom: "2026-12-20" },
  ] satisfies Partial<OfferEvidence>[])(
    "keeps publication while applicability awaits an active agreement (%#)",
    (agreement) => {
      const [cell] = matrix(
        [scope],
        evidence(undefined, undefined, { ...offer, ...agreement }),
      );
      expect(cell?.rows[0]).toMatchObject({
        published: true,
        applicability: "unverified",
      });
    },
  );

  it.each([
    { originInstitutionId: otherId },
    { degreeId: otherId },
  ] satisfies Partial<OfferEvidence>[])(
    "requires the offer's origin and degree to match the pilot (%#)",
    (origin) => {
      const build = () =>
        matrix(
          [scope],
          evidence(undefined, undefined, { ...offer, ...origin }),
        );
      expect(build).toThrow("destination_pilot_mismatch");
      expect(build).toThrow(DestinationCoverageMismatch);
    },
  );

  it.each([scope, { ...scope, offerId: null }])(
    "requires pilot evidence whether or not the scope names an offer (%#)",
    (candidate) => {
      expect(() =>
        matrix([candidate], evidence(), { ...context, pilots: [] }),
      ).toThrow("destination_pilot_mismatch");
    },
  );

  it("matches an offerless scope by exact centre and connector without using the origin or degree", () => {
    const offerless = { ...scope, offerId: null, destinationCentreId: null };
    expect(() => matrix([offerless], evidence(), context)).toThrow(
      "destination_pilot_mismatch",
    );
    const offerlessPilot = {
      ...pilot,
      destinationCentreId: null,
      originInstitutionId: otherId,
      degreeId: otherId,
    };
    expect(() =>
      matrix([offerless], evidence(), {
        ...context,
        pilots: [{ ...offerlessPilot, connectorId: "agh-sylabus-html" }],
      }),
    ).toThrow("destination_pilot_mismatch");
    const [cell] = matrix([offerless], evidence(), {
      ...context,
      pilots: [offerlessPilot],
    });
    expect(cell?.rows[0]).toMatchObject({
      published: true,
      applicability: "unverified",
    });
  });

  it("keeps a published guide unverified when its period is unknown", () => {
    const [cell] = matrix(
      [{ ...scope, period: "desconocido" }],
      evidence(
        [source(code)],
        [
          publication(code, {
            periodNormalized: "desconocido",
            periodRaw: null,
          }),
        ],
      ),
    );
    expect(cell?.rows[0]).toMatchObject({
      published: true,
      applicability: "unverified",
    });
  });

  it("shows unknown coverage for an I1-18 pilot with an incomplete inventory and no connector", () => {
    const [cell] = matrix(
      [
        {
          ...scope,
          destinationCentreId: null,
          offerId: null,
          connectorId: null,
          inventory: { ...inventory, total: null },
          guides: [{ code, url: null }],
        },
      ],
      evidence(),
      {
        ...context,
        pilots: [
          {
            ...pilot,
            packageId: "I1-18",
            destinationCentreId: null,
            connectorId: null,
          },
        ],
      },
    );
    expect(cell).toMatchObject({
      connectorId: null,
      denominator: null,
      complete: false,
      totals: {
        active: 0,
        captured: 0,
        extracted: 0,
        reviewed: 0,
        published: 0,
      },
      rows: [{ code, published: false, applicability: "unverified" }],
    });
    expect(cell).not.toHaveProperty("percentage");
  });

  it.each([
    {
      applies: false,
      sourceUrl: offer.sourceUrl,
      sourceQuote: offer.sourceQuote,
    },
    {
      applies: true,
      sourceUrl: inventory.sourceUrl,
      sourceQuote: offer.sourceQuote,
    },
    {
      applies: true,
      sourceUrl: offer.sourceUrl,
      sourceQuote: "Cita distinta.",
    },
  ])(
    "leaves applicability unverified with a negative or unrelated assessment (%#)",
    (applicability) => {
      const [cell] = matrix([
        { ...scope, guides: [{ code, url: guideUrl(code), applicability }] },
      ]);
      expect(cell?.rows[0]).toMatchObject({
        published: true,
        applicability: "unverified",
      });
    },
  );

  it.each([
    [`${code}A`, "unverified"],
    [`OLD-${code}`, "unverified"],
    [`${code}\u200bA`, "unverified"],
    [`OLD\u2800${code}`, "unverified"],
    [`${code}𐐀`, "unverified"],
    [`𐐀${code}`, "unverified"],
    [`${code}.2`, "unverified"],
    [`${code}/2`, "unverified"],
    [`${code}‑2`, "unverified"],
    [`${code}\u00002`, "unverified"],
    [`MAIN/${code}`, "unverified"],
    [`A.${code}`, "unverified"],
    [`${code}\u00a02`, "unverified"],
    [`${code} 2`, "unverified"],
    [`2 ${code}`, "unverified"],
    [`23 ${code}`, "unverified"],
    [`2\u200b3 ${code}`, "unverified"],
    [`\u200b2 ${code}`, "unverified"],
    [`2/3 ${code}`, "unverified"],
    [`2.3 ${code}`, "unverified"],
    [`2-3 ${code}`, "unverified"],
    [`${code} /2`, "unverified"],
    [`${code} -2`, "unverified"],
    [`${code}. 2`, "unverified"],
    [`${code}\t2`, "unverified"],
    [`${code} \u200b2`, "unverified"],
    [`2 / ${code}`, "unverified"],
    [`2\t${code}`, "unverified"],
    [`${code}；`, "confirmed"],
    [`${code}؟`, "confirmed"],
    [`S1 ${code}`, "confirmed"],
    [`${code}。`, "confirmed"],
    [`${code}…`, "confirmed"],
    [code, "confirmed"],
    [`Curso «${code}».`, "confirmed"],
    [`(${code}), otra materia`, "confirmed"],
    [`${code}.2\n${code}.`, "confirmed"],
    [`${code}. 2\n${code}.`, "confirmed"],
    [`${code}\t2\n${code}.`, "confirmed"],
    [`${code}. 2\r\n${code}.`, "confirmed"],
    [`${code}. 2\u2028${code}.`, "confirmed"],
  ])(
    "requires a whole course identifier in a reviewed quote (%#)",
    (sourceQuote, expected) => {
      const [cell] = matrix(
        [
          {
            ...scope,
            guides: [
              {
                code,
                url: guideUrl(code),
                applicability: {
                  applies: true,
                  sourceUrl: offer.sourceUrl,
                  sourceQuote,
                },
              },
            ],
          },
        ],
        evidence(undefined, undefined, { ...offer, sourceQuote }),
        { ...context, reviewedLinks: [{ ...link, sourceQuote }] },
      );
      expect(cell?.rows[0]).toMatchObject({
        published: true,
        applicability: expected,
      });
    },
  );

  it("identifies each changed field without changing an unrelated matrix row", () => {
    const otherCode = "COURSE-02";
    const current = publication(code, {
      contents: "Nuevo temario sintético.",
      periodRaw: "Primer cuatrimestre",
    });
    const other = publication(otherCode, {
      creditsValue: "6.000",
      languages: ["en", "es"],
    });
    const [cell] = matrix(
      [
        {
          ...scope,
          inventory: { ...inventory, total: 2 },
          guides: [
            ...scope.guides,
            { code: otherCode, url: guideUrl(otherCode) },
          ],
        },
      ],
      evidence(
        [source(code), source(otherCode)],
        [
          { ...current, previous: values },
          { ...other, previous: values },
        ],
      ),
    );
    expect(cell?.rows.map(({ changes }) => changes)).toEqual([
      ["period", "contents"],
      [],
    ]);
  });

  it.each([
    { change: "credits", edition: { creditsValue: "7" } },
    { change: "credits", edition: { creditsSystem: "SYNTHETIC" } },
    { change: "languages", edition: { languages: ["en"] } },
    {
      change: "learningOutcomes",
      edition: { learningOutcomes: "Otro resultado ficticio." },
    },
  ] satisfies { change: string; edition: Partial<Publication["current"]> }[])(
    "reports a change to $change",
    ({ change, edition }) => {
      const current = publication(code, edition);
      const [cell] = matrix(
        [scope],
        evidence([source(code)], [{ ...current, previous: values }]),
      );
      expect(cell?.rows[0]?.changes).toEqual([change]);
    },
  );
});

describe("validateScopes", () => {
  it("rejects duplicate scopes, codes and guide URLs", () => {
    expect(() => validateScopes([scope, scope])).toThrow(
      "destination_duplicate_scope",
    );
    expect(() =>
      validateScopes([
        {
          ...scope,
          inventory: { ...inventory, total: 2 },
          guides: [...scope.guides, { code: ` ${code} `, url: null }],
        },
      ]),
    ).toThrow("destination_duplicate_code");
    expect(() =>
      validateScopes([
        {
          ...scope,
          inventory: { ...inventory, total: 2 },
          guides: [...scope.guides, { code: "OTHER", url: guideUrl(code) }],
        },
      ]),
    ).toThrow("destination_duplicate_url");
  });

  it("requires evidence for scoped inventories and rejects inconsistent totals", () => {
    expect(() => validateScopes([{ ...scope, inventory: null }])).toThrow(
      "destination_scope_evidence_missing",
    );
    expect(() =>
      validateScopes([
        { ...scope, guides: [...scope.guides, { code: "OTHER", url: null }] },
      ]),
    ).toThrow("destination_inventory_mismatch");
  });
});

describe("parseDestinationCoverageInput", () => {
  const { asOf, ...records } = context;
  const registry = { version: 1, ...records };
  const inventories = { version: 1, scopes: [scope] };
  const invalid = /^destination_coverage_input_invalid$/;
  const guide = {
    code,
    url: guideUrl(code),
    applicability: {
      applies: true,
      sourceUrl: link.sourceUrl,
      sourceQuote: link.sourceQuote,
    },
  };

  it.each(["\u200b", "\u3164", "\u2800", "\ufff9", " \ufeff… "])(
    "requires legible evidence at each source independently (%#)",
    (sourceQuote) => {
      const badInventory = { ...inventory, sourceQuote };
      const applicability = { ...guide.applicability, sourceQuote };
      for (const patch of [
        { inventory: badInventory },
        { guides: [{ ...guide, applicability }] },
      ]) {
        expect(() =>
          parseDestinationCoverageInput(
            { version: 1, scopes: [{ ...scope, ...patch }] },
            registry,
            asOf,
          ),
        ).toThrow(invalid);
      }
      for (const patch of [
        { pilots: [{ ...pilot, sourceQuote }] },
        { reviewedLinks: [{ ...link, sourceQuote }] },
      ]) {
        expect(() =>
          parseDestinationCoverageInput(
            inventories,
            { ...registry, ...patch },
            asOf,
          ),
        ).toThrow(invalid);
      }
    },
  );

  it.each([
    "\u200b",
    "\u3164",
    "\u2800",
    "\ufff9",
    `${code}\ufeff`,
    `AB\u200b12`,
  ])(
    "rejects invisible characters in codes on either side of the match (%#)",
    (badCode) => {
      const guides = [{ ...guide, code: badCode }];
      const reviewedLinks = [{ ...link, code: badCode }];
      expect(() =>
        parseDestinationCoverageInput(
          { version: 1, scopes: [{ ...scope, guides }] },
          registry,
          asOf,
        ),
      ).toThrow(invalid);
      expect(() =>
        parseDestinationCoverageInput(
          inventories,
          { ...registry, reviewedLinks },
          asOf,
        ),
      ).toThrow(invalid);
    },
  );

  it("preserves literal evidence and trims ordinary inventory padding", () => {
    const sourceQuote = "  Łódź • 課程 １\n";
    const guides = [{ ...guide, code: ` ${code} ` }];
    const result = parseDestinationCoverageInput(
      {
        version: 1,
        scopes: [
          { ...scope, guides, inventory: { ...inventory, sourceQuote } },
        ],
      },
      registry,
      asOf,
    );
    expect(result.scopes[0]).toMatchObject({
      guides: [{ code }],
      inventory: { sourceQuote },
    });
  });

  it("uses only the independent register to corroborate a reviewed link", () => {
    const input = parseDestinationCoverageInput(inventories, registry, asOf);
    expect(input).toEqual({ scopes: [scope], context });
    expect(
      buildDestinationMatrix(input.scopes, evidence(), input.context)[0]
        ?.rows[0]?.applicability,
    ).toBe("confirmed");
    const unreviewed = parseDestinationCoverageInput(
      inventories,
      { version: 1, pilots: [pilot] },
      asOf,
    );
    expect(
      buildDestinationMatrix(
        unreviewed.scopes,
        evidence(),
        unreviewed.context,
      )[0]?.rows[0]?.applicability,
    ).toBe("unverified");
  });

  it("accepts explicitly empty inventories and unknown totals", () => {
    expect(
      parseDestinationCoverageInput(
        { version: 1, scopes: [] },
        { version: 1, pilots: [] },
        asOf,
      ).scopes,
    ).toEqual([]);
    const gap = {
      ...scope,
      connectorId: null,
      inventory: { ...inventory, total: null },
      guides: [{ code, url: null }],
    };
    const input = parseDestinationCoverageInput(
      { version: 1, scopes: [gap] },
      {
        version: 1,
        pilots: [{ ...pilot, connectorId: null, packageId: "I1-18" }],
      },
      asOf,
    );
    expect(input.scopes).toEqual([gap]);
  });

  it("rejects operator manifests, cross-file fields, unsupported versions and invalid dates", () => {
    const operator = {
      version: 1,
      institutionId,
      connectorId,
      guides: [{ url: guide.url, code }],
    };
    for (const candidate of [
      operator,
      { ...inventories, version: 2 },
      { ...inventories, ...records },
      { ...inventories, asOf },
    ])
      expect(() =>
        parseDestinationCoverageInput(candidate, registry, asOf),
      ).toThrow(invalid);
    for (const candidate of [
      operator,
      { ...registry, version: 2 },
      { ...registry, scopes: [] },
      { ...registry, asOf },
    ])
      expect(() =>
        parseDestinationCoverageInput(inventories, candidate, asOf),
      ).toThrow(invalid);
    expect(() =>
      parseDestinationCoverageInput(inventories, registry, "2026-02-29"),
    ).toThrow(invalid);
  });

  it("rejects nested extra fields and invalid guide evidence without leaking details", () => {
    for (const patch of [
      { privateText: inventory.sourceQuote },
      { inventory: { ...inventory, pilot } },
      { guides: [{ ...guide, link }] },
      {
        guides: [
          {
            ...guide,
            applicability: { ...guide.applicability, reviewed: true },
          },
        ],
      },
      { guides: [{ ...guide, url: inventory.sourceUrl }] },
      { inventory: { ...inventory, sourceUrl: "file:///private" } },
      { inventory: null },
    ])
      expect(() =>
        parseDestinationCoverageInput(
          { ...inventories, scopes: [{ ...scope, ...patch }] },
          registry,
          asOf,
        ),
      ).toThrow(invalid);
  });

  it("requires a matching pilot and unambiguous reviewed keys", () => {
    for (const pilots of [
      [],
      [pilot, pilot],
      [{ ...pilot, packageId: "I1-19" }],
      [{ ...pilot, institutionId: otherId }],
      [{ ...pilot, destinationCentreId: null }],
      [{ ...pilot, connectorId: null }],
      [{ ...pilot, link }],
    ])
      expect(() =>
        parseDestinationCoverageInput(
          inventories,
          { ...registry, pilots },
          asOf,
        ),
      ).toThrow(invalid);
    for (const reviewedLinks of [
      [{ ...link, applies: true }],
      [link, link],
      [link, { ...link, offerId: offerId.toUpperCase() }],
      [link, { ...link, sourceQuote: "Otra cita." }],
      [link, { ...link, code: ` ${code}` }],
    ])
      expect(() =>
        parseDestinationCoverageInput(
          inventories,
          { ...registry, reviewedLinks },
          asOf,
        ),
      ).toThrow(invalid);
  });

  it("checks all list sizes before reading any oversized list entries", () => {
    let reads = 0;
    function guarded(length: number) {
      return Object.defineProperty(new Array<unknown>(length), 0, {
        get() {
          reads++;
          throw new Error("unexpected entry read");
        },
      });
    }
    for (const scopes of [
      guarded(501),
      [{ ...scope, guides: guarded(5001) }],
      [
        { ...scope, guides: guarded(5000) },
        { ...scope, period: "S2" },
      ],
    ]) {
      expect(() =>
        parseDestinationCoverageInput(
          { ...inventories, scopes },
          registry,
          asOf,
        ),
      ).toThrow(invalid);
      expect(reads).toBe(0);
    }
    for (const patch of [
      { pilots: guarded(501) },
      { reviewedLinks: guarded(5001) },
    ]) {
      expect(() =>
        parseDestinationCoverageInput(
          inventories,
          { ...registry, ...patch },
          asOf,
        ),
      ).toThrow(invalid);
      expect(reads).toBe(0);
    }
  });

  it("enforces aggregate limits across scopes before querying the matrix", () => {
    const guides = Array.from({ length: 5000 }, (_, i) => ({
      code: String(i),
      url: null,
    }));
    const full = { ...scope, guides, inventory: { ...inventory, total: 5000 } };
    expect(
      parseDestinationCoverageInput(
        { ...inventories, scopes: [full] },
        registry,
        asOf,
      ).scopes[0]?.guides,
    ).toHaveLength(5000);
    for (const scopes of [
      [scope, scope],
      [full, { ...scope, period: "S2" }],
    ])
      expect(() =>
        parseDestinationCoverageInput(
          { ...inventories, scopes },
          registry,
          asOf,
        ),
      ).toThrow(invalid);
  });
});
