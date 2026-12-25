import { randomUUID } from "node:crypto";
import {
  DestinationCoverageMismatch,
  listDestinationCoverage,
  parseDestinationCoverageInput,
  publishReviewedCapture,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { getFileStore } from "@ea/files";
import {
  type EntryKind,
  saveAgreement,
  saveCall,
  saveEntry,
  saveOffer,
  saveProgramme,
} from "@ea/institutions";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  fetchSource,
  HostRateLimiter,
  LODZ_CONNECTOR_ID,
  RobotsCache,
  registerSource,
  requireSourceConnector,
} from "@ea/sources";
import { afterAll, expect, it } from "vitest";

const actor = "synthetic-destination-matrix";
const academicYear = "2026-27";
const connectorId = LODZ_CONNECTOR_ID;
const host = new URL(requireSourceConnector(connectorId).defaultBaseUrl).origin;
const inventory = {
  sourceUrl: "https://example.test/inventario-destino",
  sourceQuote: "El inventario ficticio de destino contiene diez asignaturas.",
  total: 10,
};
const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-destination-matrix",
  version: "1",
  format: "html",
  fields: {
    code: [{ labelPattern: /^Code$/ }],
    title: [{ selector: "h1" }],
    credits: [{ labelPattern: /^Credits$/ }],
    period: [{ labelPattern: /^Period$/ }],
    contents: [{ selector: "#contents" }],
  },
};

async function requireId(
  result: Promise<{ ok: true; id: string } | { ok: false; error: string }>,
) {
  const saved = await result;
  if (!saved.ok) throw new Error(saved.error);
  return saved.id;
}

function save(kind: EntryKind, fields: object) {
  return requireId(
    saveEntry(
      kind,
      null,
      {
        ...fields,
        sourceUrl: "https://example.test/registro",
        sourceQuote: "Registro académico ficticio.",
      },
      actor,
    ),
  );
}

function institution(name: string) {
  return save("institution", {
    code: randomUUID(),
    name,
    country: "España",
    website: "https://example.test/universidad",
  });
}

async function guide(institutionId: string, code: string) {
  const url = `${host}/en/document/${randomUUID()}.html`;
  const source = await registerSource({
    institutionId,
    url,
    kind: "html",
    connector: connectorId,
  });
  return { code, url, sourceId: source.id };
}

function fetchFixture(sourceId: string, body: string, status = 200) {
  let time = Date.now();
  const now = () => time;
  const sleep = async (ms: number) => {
    time += ms;
  };
  return fetchSource({
    sourceId,
    files: getFileStore(),
    maxAttempts: 1,
    now,
    sleep,
    rateLimiter: new HostRateLimiter({ now, sleep }),
    robotsCache: new RobotsCache({ now }),
    lookupAddresses: async () => ["93.184.216.34"],
    fetchFn: async (request) =>
      new URL(String(request)).pathname === "/robots.txt"
        ? new Response("User-agent: *\nAllow: /\n")
        : new Response(body, {
            status,
            headers: { "content-type": "text/html" },
          }),
  });
}

async function extractGuide(
  entry: Awaited<ReturnType<typeof guide>>,
  contents = "Temario académico ficticio",
  credits = 6,
) {
  const { captureId, outcome } = await fetchFixture(
    entry.sourceId,
    `<h1>Guía ficticia ${entry.code}</h1><p>Code: ${entry.code}</p>` +
      `<p>Credits: ${credits} ECTS</p><p>Period: Primer semestre</p>` +
      `<p id="contents">${contents}</p>`,
  );
  if (!captureId || outcome !== "downloaded") throw new Error(outcome);
  const { extraction } = await extractCapture({
    captureId,
    profile,
    files: getFileStore(),
  });
  return { captureId, extractionId: extraction.id };
}

async function offer(destinationInstitutionId: string, code: string) {
  const originInstitutionId = await institution("Origen ficticio de la oferta");
  const destinationCentreId = await save("centre", {
    institutionId: destinationInstitutionId,
    name: "Centro de destino ficticio",
  });
  const degreeId = await save("degree", {
    institutionId: originInstitutionId,
    name: "Grado ficticio de origen",
    level: "Grado",
  });
  const evidence = {
    sourceUrl: "https://example.test/oferta-de-destino",
    sourceQuote: `Oferta ficticia de intercambio en S1: asignatura ${code}. Código distinto: ${code}R.`,
  };
  const programmeId = await requireId(
    saveProgramme(
      null,
      { code: randomUUID(), name: "Programa ficticio", ...evidence },
      actor,
    ),
  );
  const callId = await requireId(
    saveCall(
      null,
      {
        programmeId,
        institutionId: originInstitutionId,
        academicYear,
        title: "Convocatoria ficticia",
        ...evidence,
      },
      actor,
    ),
  );
  const agreementId = await requireId(
    saveAgreement(
      null,
      {
        programmeId,
        originInstitutionId,
        destinationInstitutionId,
        destinationCentreId,
        validFrom: "2026-09-01",
        ...evidence,
      },
      actor,
    ),
  );
  const offerId = await requireId(
    saveOffer(
      null,
      { callId, agreementId, degreeId, places: 2, ...evidence },
      actor,
    ),
  );
  return {
    destinationCentreId,
    offerId,
    originInstitutionId,
    degreeId,
    evidence,
  };
}

function pilot(
  institutionId: string,
  destinationCentreId: string | null,
  originInstitutionId: string,
  degreeId: string,
) {
  return {
    packageId: "I1-10" as const,
    institutionId,
    destinationCentreId,
    connectorId,
    originInstitutionId,
    degreeId,
    sourceUrl: "https://example.test/pilotos",
    sourceQuote: "Registro ficticio de destinos piloto.",
  };
}

afterAll(closeDb);

it("counts seven publications in a ten-entry inventory and separates download failure from a missing guide", async () => {
  const institutionId = await institution("Destino ficticio del inventario");
  const context = {
    asOf: "2026-12-19",
    pilots: [pilot(institutionId, null, randomUUID(), randomUUID())],
  };
  const entries = [];
  for (let index = 1; index <= 8; index++) {
    const entry = await guide(institutionId, `SYN-${index}`);
    const extraction = await extractGuide(entry);
    if (index <= 7) {
      await publishReviewedCapture(
        { ...extraction, academicYear, periodNormalized: "desconocido" },
        actor,
      );
    }
    entries.push({ code: entry.code, url: entry.url });
  }
  const failed = await guide(institutionId, "SYN-9");
  await expect(fetchFixture(failed.sourceId, "", 503)).resolves.toMatchObject({
    outcome: "failed",
  });
  const input = {
    institutionId,
    destinationCentreId: null,
    offerId: null,
    academicYear,
    period: "desconocido" as const,
    connectorId,
    guides: [
      ...entries,
      { code: failed.code, url: failed.url },
      { code: "SYN-10", url: null },
    ],
  };
  const [cell] = await listDestinationCoverage(
    [{ ...input, inventory }],
    context,
  );
  expect(cell).toMatchObject({
    denominator: 10,
    totals: { active: 9, captured: 8, extracted: 8, reviewed: 7, published: 7 },
  });
  expect(cell?.rows).toHaveLength(10);
  const byCode = new Map(cell?.rows.map((row) => [row.code, row]));
  expect(byCode.get("SYN-1")).toMatchObject({
    published: true,
    applicability: "unverified",
  });
  expect(byCode.get("SYN-8")).toMatchObject({
    active: true,
    captured: true,
    extracted: true,
    reviewed: false,
    published: false,
    applicability: "unverified",
  });
  expect(byCode.get("SYN-9")).toMatchObject({
    active: true,
    captured: false,
    extracted: false,
    reviewed: false,
    published: false,
    applicability: "unverified",
    lastAttempt: "failed",
  });
  expect(byCode.get("SYN-10")).toMatchObject({
    active: false,
    captured: false,
    published: false,
    applicability: "unverified",
    lastAttempt: null,
  });
  const [withoutInventory] = await listDestinationCoverage(
    [{ ...input, inventory: null }],
    context,
  );
  expect(withoutInventory).toMatchObject({
    denominator: null,
    totals: cell?.totals,
  });
});

it("requires the current reviewed capture and the exact offer scope before confirming applicability", async () => {
  const institutionId = await institution("Destino ficticio con ediciones");
  const otherInstitution = await institution(
    "Destino ficticio fuera de ámbito",
  );
  const otherCentreId = await save("centre", {
    institutionId: otherInstitution,
    name: "Centro de destino ajeno ficticio",
  });
  const entry = await guide(institutionId, "SYN-CHANGE");
  const {
    offerId,
    destinationCentreId,
    originInstitutionId,
    degreeId,
    evidence,
  } = await offer(institutionId, entry.code);
  const offerPilot = pilot(
    institutionId,
    destinationCentreId,
    originInstitutionId,
    degreeId,
  );
  const context = {
    asOf: "2026-12-19",
    reviewedLinks: [
      {
        offerId,
        academicYear,
        period: "S1" as const,
        code: entry.code,
        ...evidence,
      },
    ],
    pilots: [
      offerPilot,
      pilot(institutionId, null, originInstitutionId, degreeId),
      pilot(otherInstitution, otherCentreId, originInstitutionId, degreeId),
      pilot(otherInstitution, null, originInstitutionId, degreeId),
    ],
  };
  const input = {
    institutionId,
    destinationCentreId,
    offerId,
    academicYear,
    period: "S1" as const,
    connectorId,
    inventory: {
      sourceUrl: "https://example.test/inventario-oferta-s1",
      sourceQuote: "Inventario ficticio de esta oferta de S1: una asignatura.",
      total: 1,
    },
    guides: [
      {
        code: entry.code,
        url: entry.url,
        applicability: { ...evidence, applies: true },
      },
    ],
  };
  const original = await extractGuide(entry);
  const prior = await publishReviewedCapture(
    { ...original, academicYear, periodNormalized: "S1" },
    actor,
  );
  const current = await extractGuide(entry, "Temario ficticio actualizado", 7);
  const [pending] = await listDestinationCoverage([input], context);
  expect(pending?.rows[0]).toMatchObject({
    captured: true,
    extracted: true,
    reviewed: false,
    published: false,
    applicability: "unverified",
    changes: [],
  });

  await expect(
    publishReviewedCapture(
      { ...current, academicYear, periodNormalized: "S1" },
      actor,
    ),
  ).resolves.toMatchObject({
    edition: { supersedesEditionId: prior.edition.id },
  });
  const inventories = { version: 1, scopes: [input] };
  const registry = {
    version: 1,
    pilots: context.pilots,
    reviewedLinks: context.reviewedLinks,
  };
  const parsed = parseDestinationCoverageInput(
    inventories,
    registry,
    context.asOf,
  );
  const [published] = await listDestinationCoverage(
    parsed.scopes,
    parsed.context,
  );
  expect(published?.rows[0]).toMatchObject({
    reviewed: true,
    published: true,
    applicability: "confirmed",
  });
  expect(published?.rows[0]?.changes.toSorted()).toEqual([
    "contents",
    "credits",
  ]);

  const withoutLinks = parseDestinationCoverageInput(
    inventories,
    { version: 1, pilots: registry.pilots },
    context.asOf,
  );
  const [withoutReviewedLink] = await listDestinationCoverage(
    withoutLinks.scopes,
    withoutLinks.context,
  );
  expect(withoutReviewedLink?.rows[0]).toMatchObject({
    reviewed: true,
    published: true,
    applicability: "unverified",
  });

  const [beforeAgreement] = await listDestinationCoverage([input], {
    ...context,
    asOf: "2026-08-31",
  });
  expect(beforeAgreement?.rows[0]).toMatchObject({
    published: true,
    applicability: "unverified",
  });

  for (const mismatch of [
    { originInstitutionId: otherInstitution },
    { degreeId: randomUUID() },
  ]) {
    const parsedMismatch = parseDestinationCoverageInput(
      inventories,
      { ...registry, pilots: [{ ...offerPilot, ...mismatch }] },
      context.asOf,
    );
    const query = listDestinationCoverage(
      parsedMismatch.scopes,
      parsedMismatch.context,
    );
    await expect(query).rejects.toThrow("destination_pilot_mismatch");
    await expect(query).rejects.toBeInstanceOf(DestinationCoverageMismatch);
  }

  const [unprovenCode] = await listDestinationCoverage(
    [
      {
        ...input,
        guides: [
          {
            code: entry.code,
            url: entry.url,
            applicability: {
              applies: true,
              sourceUrl: evidence.sourceUrl,
              sourceQuote: `Código distinto: ${entry.code}R.`,
            },
          },
        ],
      },
    ],
    context,
  );
  expect(unprovenCode?.rows[0]).toMatchObject({
    published: true,
    applicability: "unverified",
  });

  const [notApplicable] = await listDestinationCoverage(
    [
      {
        ...input,
        guides: [
          {
            code: entry.code,
            url: entry.url,
            applicability: { ...evidence, applies: false },
          },
        ],
      },
    ],
    context,
  );
  expect(notApplicable?.rows[0]).toMatchObject({
    published: true,
    applicability: "unverified",
  });

  const generalScope = {
    ...input,
    destinationCentreId: null,
    offerId: null,
    inventory: null,
    guides: [{ code: entry.code, url: entry.url }],
  };
  const [differentYear, differentPeriod, differentInstitution, withoutOffer] =
    await listDestinationCoverage(
      [
        { ...generalScope, academicYear: "2025-26" },
        { ...generalScope, period: "S2" },
        { ...generalScope, institutionId: otherInstitution },
        generalScope,
      ],
      context,
    );
  expect(differentYear?.totals.published).toBe(0);
  expect(differentPeriod?.totals.published).toBe(0);
  expect(differentInstitution?.totals).toEqual({
    active: 0,
    captured: 0,
    extracted: 0,
    reviewed: 0,
    published: 0,
  });
  expect(withoutOffer?.rows[0]).toMatchObject({
    published: true,
    applicability: "unverified",
  });
  const mismatchedScope = listDestinationCoverage(
    [
      {
        ...input,
        institutionId: otherInstitution,
        destinationCentreId: otherCentreId,
      },
    ],
    context,
  );
  await expect(mismatchedScope).rejects.toThrow("destination_scope_mismatch");
  await expect(mismatchedScope).rejects.toBeInstanceOf(
    DestinationCoverageMismatch,
  );

  await expect(fetchFixture(entry.sourceId, "", 503)).resolves.toMatchObject({
    outcome: "failed",
  });
  const [afterFailedDownload] = await listDestinationCoverage([input], context);
  expect(afterFailedDownload?.totals.published).toBe(1);
  expect(afterFailedDownload?.rows[0]).toMatchObject({
    active: true,
    captured: true,
    extracted: true,
    reviewed: true,
    published: true,
    applicability: "confirmed",
    lastAttempt: "failed",
  });
});
