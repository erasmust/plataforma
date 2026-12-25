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

export class DestinationCoverageMismatch extends Error {
  constructor(
    reason: "destination_scope_mismatch" | "destination_pilot_mismatch",
  ) {
    super(reason);
  }
}

// PostgreSQL returns UUIDs in lowercase. Compare identities in that same form.
const coverageId = id.toLowerCase();
// Keep literal evidence intact, including non-Latin text. Some Unicode
// fillers count as letters even though they have no visible content.
const visibleText = nonBlank.refine((value) =>
  /[\p{L}\p{N}]/u.test(value.replace(/\p{Default_Ignorable_Code_Point}/gu, "")),
);
// Check the original text before trimming inventory padding. In particular,
// trim() alone would silently turn a code with a BOM into a different key.
const courseCode = visibleText.refine(
  (value) =>
    !/[\p{Default_Ignorable_Code_Point}\p{C}\p{Zl}\p{Zp}\u2800]/u.test(value),
);
const citation = z.strictObject({
  sourceUrl: z.url(),
  sourceQuote: visibleText,
});

// A separate allowlist is curated on the server. An unconfigured reader
// can document a gap but must never contribute any guide URLs.
const pilotSchema = citation.extend({
  packageId: z.enum(["I1-10", "I1-18"]),
  originInstitutionId: coverageId,
  degreeId: coverageId,
  institutionId: coverageId,
  destinationCentreId: coverageId.nullable(),
  connectorId: nonBlank.nullable(),
});

// Independently reviewed positive links from the team's private pilot
// register. A guide's own assessment or a code match alone is insufficient.
const reviewedLink = citation.extend({
  offerId: coverageId,
  academicYear,
  period,
  code: courseCode.refine((code) => code === code.trim()),
});

const maxGuides = 5000;

// Bound each list and the combined guide count before parsing any entries.
function boundedList(limit: number) {
  return z.custom<unknown[]>(
    (value) => Array.isArray(value) && value.length <= limit,
  );
}

const registrySchema = z.strictObject({
  pilots: boundedList(500).pipe(z.array(pilotSchema)).readonly(),
  reviewedLinks: boundedList(5000)
    .pipe(z.array(reviewedLink))
    .readonly()
    .optional(),
});

const coverageContext = registrySchema.extend({ asOf: z.iso.date() });

export type DestinationCoverageContext = z.infer<typeof coverageContext>;

export function validateContext(input: DestinationCoverageContext) {
  return checkContext(coverageContext.parse(input));
}

function checkContext(context: DestinationCoverageContext) {
  for (const pilot of context.pilots) {
    assertHttpUrl(pilot.sourceUrl);
    if (pilot.connectorId) validateDestinationGuideUrls(pilot.connectorId, []);
  }
  for (const link of context.reviewedLinks ?? []) assertHttpUrl(link.sourceUrl);
  return context;
}

// A reviewed, server-side inventory defines the scope. URLs and quotes
// never come from the viewer, and are not part of the matrix response.
const scopeSchema = z.strictObject({
  institutionId: coverageId,
  destinationCentreId: coverageId.nullable(),
  offerId: coverageId.nullable(),
  connectorId: nonBlank.nullable(),
  academicYear,
  period,
  inventory: citation
    .extend({ total: z.int().positive().nullable() })
    .nullable(),
  guides: z
    .array(
      z.strictObject({
        code: courseCode.trim(),
        url: z.url().nullable(),
        // Explicit editorial assessment, never inferred from an offer's existence.
        applicability: citation.extend({ applies: z.boolean() }).optional(),
      }),
    )
    .max(maxGuides)
    .readonly(),
});

export type DestinationCoverageScope = z.infer<typeof scopeSchema>;

const scopesSchema = boundedList(500)
  .refine((scopes) => {
    let count = 0;
    for (const scope of scopes) {
      if (
        !scope ||
        typeof scope !== "object" ||
        !("guides" in scope) ||
        !Array.isArray(scope.guides)
      )
        return false;
      count += scope.guides.length;
      if (count > maxGuides) return false;
    }
    return true;
  })
  .pipe(z.array(scopeSchema));

export function validateScopes(input: readonly DestinationCoverageScope[]) {
  return checkScopes(scopesSchema.parse(input));
}

function checkScopes(scopes: DestinationCoverageScope[]) {
  const keys = new Set<string>();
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

function indexReviewedLinks(
  reviewedLinks: DestinationCoverageContext["reviewedLinks"] = [],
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
  return links;
}

type Pilot = DestinationCoverageContext["pilots"][number];

function matchesPilot(scope: DestinationCoverageScope, pilot: Pilot) {
  return (
    pilot.institutionId === scope.institutionId &&
    pilot.destinationCentreId === scope.destinationCentreId &&
    pilot.connectorId === scope.connectorId
  );
}

const inventoriesV1 = z.strictObject({
  version: z.literal(1),
  scopes: scopesSchema,
});
const registryV1 = registrySchema.extend({ version: z.literal(1) });

/** Decoded private server documents. The query checks offer identities against the database. */
export function parseDestinationCoverageInput(
  inventories: unknown,
  registry: unknown,
  asOf: string,
) {
  try {
    const date = coverageContext.shape.asOf.safeParse(asOf);
    if (!date.success) throw new Error("destination_date_invalid");
    const inventory = inventoriesV1.safeParse(inventories);
    if (!inventory.success) throw new Error("destination_inventory_invalid");
    const register = registryV1.safeParse(registry);
    if (!register.success) throw new Error("destination_registry_invalid");
    const scopes = checkScopes(inventory.data.scopes);
    const { pilots, reviewedLinks } = register.data;
    const context = checkContext({
      asOf: date.data,
      pilots,
      reviewedLinks,
    });
    const pilotKeys = new Set<string>();
    for (const pilot of pilots) {
      const key = JSON.stringify([
        pilot.originInstitutionId,
        pilot.degreeId,
        pilot.institutionId,
        pilot.destinationCentreId,
        pilot.connectorId,
      ]);
      if (pilotKeys.has(key)) throw new Error("destination_duplicate_pilot");
      pilotKeys.add(key);
    }
    for (const scope of scopes) {
      if (!pilots.some((pilot) => matchesPilot(scope, pilot)))
        throw new Error("destination_pilot_mismatch");
    }
    indexReviewedLinks(reviewedLinks);
    return { scopes, context };
  } catch {
    // Schema and connector errors can include private keys, URLs and citations.
    throw new Error("destination_coverage_input_invalid");
  }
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

// Require word boundaries even if a longer identifier is absent from the
// inventory. A separate numeric component, e.g. " / 2", is ambiguous.
const leftBoundary = /(?:^|\p{White_Space})[\p{Ps}\p{Pi}"']?$/u;
const rightBoundary =
  /^[\p{Pe}\p{Pf}"']?[\p{Terminal_Punctuation}…]?(?:\p{White_Space}|$)/u;
const numericSuffix =
  /^[\p{White_Space}\p{C}\p{Default_Ignorable_Code_Point}\u2800\p{Dash}./]+\p{N}/u;
// Look backwards from the match. A previous token like S1 or COURSE-01.2
// is not a standalone numeric prefix of the next course.
const numericPrefix =
  /(?<=(?:^|\p{White_Space})[\p{N}\p{C}\p{Default_Ignorable_Code_Point}\u2800\p{Dash}./]*\p{N}[\p{White_Space}\p{C}\p{Default_Ignorable_Code_Point}\u2800\p{Dash}./]+)$/u;

function namesCourse(quote: string, code: string) {
  // A line break cannot occur in a code. Do not join numeric components
  // across lines or discard an independent citation on a later line.
  for (const [line] of quote.matchAll(/[^\r\n\u0085\u2028\u2029]+/gu)) {
    if (line && namesCourseOnLine(line, code)) return true;
  }
  return false;
}

function namesCourseOnLine(quote: string, code: string) {
  let from = 0;
  while (from < quote.length) {
    const index = quote.indexOf(code, from);
    if (index < 0) return false;
    const before = quote.slice(0, index);
    const after = quote.slice(index + code.length);
    if (
      leftBoundary.test(before) &&
      rightBoundary.test(after) &&
      !numericSuffix.test(after) &&
      !numericPrefix.test(before)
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
  const links = indexReviewedLinks(reviewedLinks);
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
      throw new DestinationCoverageMismatch("destination_scope_mismatch");

    if (
      !pilots.some(
        (pilot) =>
          matchesPilot(scope, pilot) &&
          (!offer ||
            (pilot.originInstitutionId === offer.originInstitutionId &&
              pilot.degreeId === offer.degreeId)),
      )
    )
      throw new DestinationCoverageMismatch("destination_pilot_mismatch");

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
