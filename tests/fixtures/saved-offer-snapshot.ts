import { randomUUID } from "node:crypto";
import type { Actor } from "@ea/identity";
import type { OfferConditionReview } from "../../packages/core/mobility/src/offer-conditions.ts";
import type { OfferScope } from "../../packages/core/mobility/src/offer-scope.ts";
import { persistAccount, sql } from "../integration/helpers.ts";
import {
  application,
  capture,
  independent,
  offer,
  ref,
  review,
  scope,
  sourceUrl,
} from "./offer-conditions.ts";

const callQuote = "Solicitud desde el 1 de septiembre. Plazos en el anexo.";
const scopeQuote =
  "Dos plazas para el grado A en el centro Norte y el campus Sur, S1 y S2 de 2026-27.";
export const newProgramme = "Programa ficticio actualizado";

// Seed PostgreSQL and the separate editorial review from known inputs. Never
// derive the review from listOffers or from a selection returned by the service.
export async function savedOfferScenario() {
  const centre: OfferScope = {
    ...scope,
    offerId: randomUUID(),
    originInstitutionId: randomUUID(),
    destinationInstitutionId: randomUUID(),
    degreeId: randomUUID(),
    siteType: "centre",
    siteId: randomUUID(),
  };
  const campus: OfferScope = {
    ...centre,
    siteType: "campus",
    siteId: randomUUID(),
  };
  const second: OfferScope = { ...campus, period: "S2" };
  const {
    originInstitutionId,
    destinationInstitutionId,
    degreeId,
    academicYear,
  } = centre;
  const row = {
    ...offer(),
    id: centre.offerId,
    originInstitutionId,
    destinationInstitutionId,
    degreeId,
    destinationCentreId: centre.siteId,
    destinationInstitutionCode: randomUUID(),
    programmeId: randomUUID(),
    programmeCode: randomUUID(),
    callId: randomUUID(),
    agreementId: randomUUID(),
    applicationClosesAt: null,
    callSourceQuote: callQuote,
    sourceQuote: scopeQuote,
  };
  const db = sql();
  await db.query(
    `INSERT INTO institutions.institution (id, code, name, country, website, source_url, source_quote)
     VALUES ($1,$2,'Origen ficticio','España',$3,$3,$4), ($5,$6,$7,$8,$3,$3,$4)`,
    [
      originInstitutionId,
      randomUUID(),
      sourceUrl,
      scopeQuote,
      destinationInstitutionId,
      row.destinationInstitutionCode,
      row.destinationInstitutionName,
      row.destinationInstitutionCountry,
    ],
  );
  await db.query(
    `INSERT INTO institutions.degree (id, institution_id, name, level, source_url, source_quote)
     VALUES ($1,$2,'Grado A','Grado',$3,$4)`,
    [degreeId, originInstitutionId, sourceUrl, scopeQuote],
  );
  await db.query(
    `INSERT INTO institutions.centre (id, institution_id, name, source_url, source_quote)
     VALUES ($1,$2,$3,$4,$5)`,
    [
      centre.siteId,
      destinationInstitutionId,
      row.destinationCentreName,
      sourceUrl,
      scopeQuote,
    ],
  );
  await db.query(
    `INSERT INTO institutions.programme (id, code, name, source_url, source_quote)
     VALUES ($1,$2,$3,$4,$5)`,
    [
      row.programmeId,
      row.programmeCode,
      row.programmeName,
      sourceUrl,
      scopeQuote,
    ],
  );
  await db.query(
    `INSERT INTO institutions.call (id, programme_id, institution_id, academic_year, title,
       application_opens_at, deadlines, source_url, source_quote)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      row.callId,
      row.programmeId,
      originInstitutionId,
      academicYear,
      row.callTitle,
      row.applicationOpensAt,
      JSON.stringify(row.callDeadlines),
      sourceUrl,
      callQuote,
    ],
  );
  await db.query(
    `INSERT INTO institutions.agreement (id, programme_id, origin_institution_id, destination_institution_id,
       destination_centre_id, valid_from, valid_until, source_url, source_quote)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      row.agreementId,
      row.programmeId,
      originInstitutionId,
      destinationInstitutionId,
      centre.siteId,
      row.agreementValidFrom,
      row.agreementValidUntil,
      sourceUrl,
      row.agreementSourceQuote,
    ],
  );
  await db.query(
    `INSERT INTO institutions.offer (id, programme_id, origin_institution_id, call_id,
       agreement_id, degree_id, places, languages, source_url, source_quote)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      row.id,
      row.programmeId,
      originInstitutionId,
      row.callId,
      row.agreementId,
      degreeId,
      row.places,
      row.languages,
      sourceUrl,
      scopeQuote,
    ],
  );

  const source = { ...capture(), institutionId: originInstitutionId };
  for (const fragment of source.fragments) {
    if (fragment.id === "scope") fragment.text = scopeQuote;
    if (fragment.id === "call") fragment.text = callQuote;
  }
  function conditions(
    programmeName: string,
    deadline: OfferConditionReview["deadlines"][number],
  ) {
    return {
      captures: [source],
      reviews: [centre, campus, second].map((selector) =>
        review({
          scope: selector,
          offer: { ...row, programmeName },
          scopeCitation: { ...ref("scope"), sourceQuote: scopeQuote },
          callCitation: { ...ref("call"), sourceQuote: callQuote },
          deadlines: [deadline],
        }),
      ),
    };
  }
  async function student() {
    const actor = await persistAccount({
      kind: "user",
      userId: randomUUID(),
      mfaEnabled: false,
      memberships: [
        {
          role: "student",
          scopeType: "global",
          scopeId: null,
          validFrom: new Date("2026-01-01"),
          validUntil: null,
          revokedAt: null,
        },
      ],
    } satisfies Actor);
    await db.query(
      `INSERT INTO mobility.student_context (user_id, institution_id, degree_id, academic_year, period)
       VALUES ($1,$2,$3,$4,'S1')`,
      [actor.userId, originInstitutionId, degreeId, academicYear],
    );
    return actor;
  }
  return {
    centre,
    campus,
    second,
    programmeId: row.programmeId,
    owner: await student(),
    other: await student(),
    initial: conditions(row.programmeName, independent),
    updated: conditions(newProgramme, independent),
    reassigned: conditions(row.programmeName, application),
    identified: conditions(row.programmeName, {
      ...independent,
      citation: { ...independent.citation, procedureId: "registration" },
    }),
  };
}
