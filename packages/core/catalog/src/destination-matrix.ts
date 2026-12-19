import type { OfferDetail } from "@ea/institutions";
import {
  assertHttpUrl,
  type listDestinationGuideEvidence,
  requireSourceConnector,
  validateDestinationGuideUrls,
} from "@ea/sources";
import { z } from "zod";
import type { EditionRecord } from "./queries.ts";
import { academicYear, id, nonBlank, period } from "./validation.ts";

const citation = z.object({
  sourceUrl: z.url(),
  sourceQuote: nonBlank,
});

// A separate allowlist is curated on the server. An unconfigured reader
// can document a gap but must never contribute any guide URLs.
const pilotSchema = citation.extend({
  packageId: z.enum(["I1-10", "I1-18"]),
  originInstitutionId: id,
  degreeId: id,
  institutionId: id,
  destinationCentreId: id.nullable(),
  connectorId: nonBlank.nullable(),
});

// Independently reviewed positive links from the team's private pilot
// register. A guide's own assessment or a code match alone is insufficient.
const reviewedLink = citation.extend({
  offerId: id,
  academicYear,
  period,
  code: nonBlank,
});

const coverageContext = z.object({
  asOf: z.iso.date(),
  pilots: z.array(pilotSchema).max(500).readonly(),
  reviewedLinks: z.array(reviewedLink).max(5000).readonly().optional(),
});

export type DestinationCoverageContext = z.infer<typeof coverageContext>;

export function validateContext(input: DestinationCoverageContext) {
  const context = coverageContext.parse(input);
  for (const pilot of context.pilots) {
    assertHttpUrl(pilot.sourceUrl);
    if (pilot.connectorId) validateDestinationGuideUrls(pilot.connectorId, []);
  }
  for (const link of context.reviewedLinks ?? []) assertHttpUrl(link.sourceUrl);
  return context;
}

// A reviewed, server-side inventory defines the scope. URLs and quotes
// never come from the viewer, and are not part of the matrix response.
const scopeSchema = z.object({
  institutionId: id,
  destinationCentreId: id.nullable(),
  offerId: id.nullable(),
  connectorId: nonBlank.nullable(),
  academicYear,
  period,
  inventory: citation
    .extend({ total: z.int().positive().nullable() })
    .nullable(),
  guides: z
    .array(
      z.object({
        code: nonBlank.trim(),
        url: z.url().nullable(),
        // Explicit editorial assessment, never inferred from an offer's existence.
        applicability: citation.extend({ applies: z.boolean() }).optional(),
      }),
    )
    .max(5000)
    .readonly(),
});

export type DestinationCoverageScope = z.infer<typeof scopeSchema>;

export function validateScopes(input: readonly DestinationCoverageScope[]) {
  const scopes = z.array(scopeSchema).max(500).parse(input);
  const keys = new Set<string>();
  let total = 0;
  for (const scope of scopes) {
    const {
      institutionId,
      destinationCentreId,
      offerId,
      academicYear,
      period,
      guides,
      inventory,
    } = scope;
    total += guides.length;
    if (total > 5000) throw new Error("destination_inventory_limit");
    const key = JSON.stringify([
      institutionId,
      destinationCentreId,
      offerId,
      academicYear,
      period,
    ]);
    if (keys.has(key)) throw new Error("destination_duplicate_scope");
    keys.add(key);
    if ((offerId || destinationCentreId) && guides.length && !inventory)
      throw new Error("destination_scope_evidence_missing");
    if (inventory) {
      assertHttpUrl(inventory.sourceUrl);
      if (inventory.total !== null && inventory.total < guides.length)
        throw new Error("destination_inventory_mismatch");
    }
    if (new Set(guides.map((g) => g.code)).size !== guides.length)
      throw new Error("destination_duplicate_code");
    const urls = guides.flatMap((g) => (g.url ? [g.url] : []));
    if (scope.connectorId)
      validateDestinationGuideUrls(scope.connectorId, urls);
    else if (urls.length) throw new Error("destination_connector_missing");
    for (const { applicability } of guides) {
      if (applicability) assertHttpUrl(applicability.sourceUrl);
    }
  }
  return scopes;
}

type EditionValues = Pick<
  EditionRecord,
  | "creditsValue"
  | "creditsSystem"
  | "periodNormalized"
  | "periodRaw"
  | "languages"
  | "contents"
  | "learningOutcomes"
>;
export type Publication = {
  institutionId: string;
  code: string;
  current: EditionValues &
    Pick<EditionRecord, "id" | "academicYear" | "extractionId">;
  previous: EditionValues | null;
};
type GuideEvidence = Awaited<
  ReturnType<typeof listDestinationGuideEvidence>
>[number];
type OfferEvidence = Pick<
  OfferDetail,
  | "id"
  | "originInstitutionId"
  | "degreeId"
  | "agreementValidFrom"
  | "agreementValidUntil"
  | "destinationInstitutionId"
  | "destinationCentreId"
  | "academicYear"
  | "sourceUrl"
  | "sourceQuote"
>;

function decimal(value: string) {
  return value.includes(".")
    ? value.replace(/0+$/, "").replace(/\.$/, "")
    : value;
}

function changes({ current, previous }: Publication) {
  const fields: string[] = [];
  if (!previous) return fields;
  if (
    current.creditsSystem !== previous.creditsSystem ||
    decimal(current.creditsValue) !== decimal(previous.creditsValue)
  )
    fields.push("credits");
  if (
    current.periodNormalized !== previous.periodNormalized ||
    current.periodRaw !== previous.periodRaw
  )
    fields.push("period");
  if (
    JSON.stringify(current.languages.toSorted()) !==
    JSON.stringify(previous.languages.toSorted())
  )
    fields.push("languages");
  for (const field of ["contents", "learningOutcomes"] as const)
    if (current[field] !== previous[field]) fields.push(field);
  return fields;
}

// A prefix of a different course code cannot substantiate the assessment.
function namesCourse(quote: string, code: string) {
  const token = /[\p{L}\p{M}\p{N}_-]/u;
  let from = 0;
  while (from < quote.length) {
    const index = quote.indexOf(code, from);
    if (index < 0) return false;
    if (
      !token.test(quote[index - 1] ?? "") &&
      !token.test(quote[index + code.length] ?? "")
    )
      return true;
    from = index + 1;
  }
  return false;
}

export function buildDestinationMatrix(
  scopes: readonly DestinationCoverageScope[],
  data: {
    institutions: ReadonlySet<string>;
    centres: ReadonlyMap<string, string>;
    offers: ReadonlyMap<string, OfferEvidence>;
    sources: ReadonlyMap<string, GuideEvidence>;
    publications: readonly Publication[];
  },
  { asOf, pilots, reviewedLinks = [] }: DestinationCoverageContext,
) {
  const links = new Map<string, z.infer<typeof reviewedLink>>();
  for (const link of reviewedLinks) {
    const key = JSON.stringify([
      link.offerId,
      link.academicYear,
      link.period,
      link.code,
    ]);
    if (links.has(key)) throw new Error("destination_duplicate_reviewed_link");
    links.set(key, link);
  }
  const editions = new Map(
    data.publications.map((item) => [
      `${item.current.extractionId}/${item.current.academicYear}`,
      item,
    ]),
  );
  return scopes.map((scope) => {
    const {
      institutionId,
      destinationCentreId,
      offerId,
      academicYear,
      period,
      connectorId,
      inventory,
      guides,
    } = scope;
    const offer = offerId ? data.offers.get(offerId) : undefined;
    if (
      !data.institutions.has(institutionId) ||
      (destinationCentreId &&
        data.centres.get(destinationCentreId) !== institutionId) ||
      (offerId &&
        (!offer ||
          offer.id !== offerId ||
          offer.destinationInstitutionId !== institutionId ||
          offer.destinationCentreId !== destinationCentreId ||
          offer.academicYear !== academicYear))
    )
      throw new Error("destination_scope_mismatch");

    if (
      !pilots.some(
        (pilot) =>
          pilot.institutionId === institutionId &&
          pilot.destinationCentreId === destinationCentreId &&
          pilot.connectorId === connectorId &&
          (!offer ||
            (pilot.originInstitutionId === offer.originInstitutionId &&
              pilot.degreeId === offer.degreeId)),
      )
    )
      throw new Error("destination_pilot_mismatch");

    const kind = connectorId
      ? requireSourceConnector(connectorId).format
      : null;
    const rows = guides.map(({ code, url, applicability }) => {
      const candidate = url ? data.sources.get(url) : undefined;
      const source =
        candidate?.url === url &&
        candidate?.institutionId === institutionId &&
        candidate.connector === connectorId &&
        candidate.sourceKind === kind
          ? candidate
          : undefined;
      const capture = source?.capture;
      const captured = capture?.captureStatus === "downloaded";
      const extracted = Boolean(
        captured &&
          capture?.extractionId &&
          !capture.privateCatalogue &&
          capture.extractedCode === code,
      );
      const reviewed = extracted && capture?.reviewCurrent === true;
      const edition = capture?.extractionId
        ? editions.get(`${capture.extractionId}/${academicYear}`)
        : undefined;
      const publication =
        reviewed &&
        capture?.reviewDecision === "published" &&
        edition?.institutionId === institutionId &&
        edition.code === code
          ? edition
          : null;
      const current =
        publication?.current.periodNormalized === period ? publication : null;
      const moved =
        !current && publication?.previous?.periodNormalized === period;
      const link = links.get(
        JSON.stringify([offerId, academicYear, period, code]),
      );

      const confirmed =
        current &&
        period !== "desconocido" &&
        offer &&
        offer.agreementValidFrom <= asOf &&
        (!offer.agreementValidUntil || offer.agreementValidUntil >= asOf) &&
        inventory &&
        link?.sourceUrl === offer.sourceUrl &&
        link.sourceQuote === offer.sourceQuote &&
        applicability?.applies &&
        applicability.sourceUrl === offer.sourceUrl &&
        offer.sourceQuote === applicability.sourceQuote &&
        namesCourse(offer.sourceQuote, code);
      return {
        code,
        active: source?.sourceStatus === "active",
        captured,
        extracted,
        reviewed,
        published: current !== null,
        editionId: current?.current.id ?? null,
        applicability: confirmed
          ? ("confirmed" as const)
          : ("unverified" as const),
        lastAttempt: source?.lastAttempt ?? null,
        changes: current ? changes(current) : moved ? ["period"] : [],
      };
    });
    const totals = {
      active: 0,
      captured: 0,
      extracted: 0,
      reviewed: 0,
      published: 0,
    };
    for (const row of rows)
      for (const stage of [
        "active",
        "captured",
        "extracted",
        "reviewed",
        "published",
      ] as const)
        if (row[stage]) totals[stage]++;
    return {
      institutionId,
      destinationCentreId,
      offerId,
      academicYear,
      period,
      connectorId,
      asOf,
      denominator: inventory?.total ?? null,
      complete: inventory?.total === rows.length,
      totals,
      rows,
    };
  });
}
