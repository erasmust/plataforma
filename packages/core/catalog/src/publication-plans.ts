import type { DbTransaction } from "@ea/db";
import {
  type CurrentStudyPlanRecord,
  lockCurrentStudyPlans,
  matchStudyPlanAcademicYearQuote,
  normalizeAcademicYearMention,
} from "@ea/institutions";
import {
  assertHttpUrl,
  type OriginGuideVerifiableFacts,
  readOriginGuideVerifiableFacts,
  requiresOriginPlan,
} from "@ea/sources";
import { CatalogError } from "./validation.ts";

type PublicationOrigin = {
  institutionId: string;
  connector: string;
  sourceUrl: string;
  extraction: { extractedFields: { code: string | null } };
};

function coversYear(plan: CurrentStudyPlanRecord, year: string) {
  const { validAcademicYear, validFrom, validUntil } = plan;
  if (validAcademicYear !== null) {
    return (
      validFrom === null && validUntil === null && validAcademicYear === year
    );
  }
  // Without a calendar, only complete coverage of both civil years suffices.
  const start = year.slice(0, 4);
  return (
    validFrom !== null &&
    validFrom <= `${start}-01-01` &&
    (validUntil === null || validUntil >= `${Number(start) + 1}-12-31`)
  );
}

function belongsToInstitution(url: URL, website: URL) {
  const domain = website.hostname.replace(/^www\./, "");
  return (
    domain.includes(".") &&
    url.port === website.port &&
    (url.hostname === domain || url.hostname.endsWith(`.${domain}`))
  );
}

function confirmsVersion(
  plan: CurrentStudyPlanRecord,
  label: string,
  value: string,
  guide: OriginGuideVerifiableFacts,
  guideUrl: string,
) {
  const { code, degreeName } = plan;
  const version = value.replace(/ (?:vigente (?:en el|para el)|del)$/iu, "");
  if (version === code || version === `${code} - ${degreeName}`) return true;
  // Only the guide that identifies this version and centre can substantiate
  // the formal graduate title. Keep the complete discipline and quote intact.
  const prefix = "Grado en ";
  return (
    guide.portalCentreCode !== null &&
    code === guide.portalPlanCode &&
    plan.sourceUrl === guideUrl &&
    label === "titulación" &&
    degreeName.startsWith(prefix) &&
    degreeName.length > prefix.length &&
    value === `${code} - Graduado/a en ${degreeName.slice(prefix.length)}`
  );
}

function centreLabel(name: string | null, portalCode: string | null) {
  if (!name) return null;
  return portalCode === null ? name : `${portalCode} - ${name}`;
}

// A mismatch returns no key. Synonyms return the same key so a second
// field cannot override the first, even when the two labels differ.
function confirmedField(
  plan: CurrentStudyPlanRecord,
  guide: OriginGuideVerifiableFacts,
  guideUrl: string,
  label: string | undefined,
  value: string,
) {
  const { portalCentreCode, academicYear } = guide;
  switch (label) {
    case "plan":
    case "plan de estudios":
    case "titulación": {
      return confirmsVersion(plan, label, value, guide, guideUrl)
        ? "plan"
        : null;
    }
    case "curso":
    case "curso académico":
      return normalizeAcademicYearMention(value) === academicYear
        ? "curso"
        : null;
    case "materia":
    case "asignatura":
      return value === guide.subjectCode ? "asignatura" : null;
    case "centro": {
      return value === centreLabel(plan.centreName, portalCentreCode)
        ? label
        : null;
    }
    case "institución":
      return value === plan.institutionCode || value === plan.institutionName
        ? label
        : null;
    case "tipo de enseñanza":
      // Free prose here can negate the next field, e.g. "Sin asignatura".
      return /^(?:presencial|semipresencial|virtual|online|a distancia)$/iu.test(
        value,
      )
        ? label
        : null;
    default:
      return null;
  }
}

// Read entire labelled values. Finding independent tokens in arbitrary prose
// could join the year of one plan to another plan's subject or centre.
function confirmsQuote(
  plan: CurrentStudyPlanRecord,
  guide: OriginGuideVerifiableFacts,
  guideUrl: string,
) {
  const { code, sourceQuote } = plan;
  const { academicYear, portalCentreCode, portalPlanCode } = guide;
  if (!matchStudyPlanAcademicYearQuote({ code, sourceQuote, academicYear }).ok)
    return false;

  const quote = sourceQuote.trim().replace(/\s+/gu, " ");
  // In "code - name" the first word of the registered name can itself
  // be a label. Its full text is compared with the registry below.
  const labels =
    /(?:^|(?<! -)[ ,;·|])(plan(?: de estudios)?|titulación|centro|institución|tipo de enseñanza|curso(?: académico)?|asignatura|materia)(?: *: *| +)/giu;
  const fields = [...quote.matchAll(labels)];
  if (fields[0]?.index !== 0) return false;

  const seen = new Set<string>();
  for (const [index, field] of fields.entries()) {
    const label = field[1]?.toLowerCase();
    const value = quote
      .slice(field.index + field[0].length, fields[index + 1]?.index)
      .trim()
      .replace(/[.,;·|]$/u, "")
      .trim();
    const key = confirmedField(plan, guide, guideUrl, label, value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
  }

  return (
    seen.has("plan") &&
    seen.has("curso") &&
    ((portalCentreCode === null && plan.centreName === null) ||
      seen.has("centro")) &&
    (code === portalPlanCode || seen.has("asignatura"))
  );
}

function checkPlanSource(
  plan: CurrentStudyPlanRecord,
  guide: OriginGuideVerifiableFacts,
  guideUrl: URL,
  connector: string,
) {
  const source = assertHttpUrl(plan.sourceUrl);
  const website = assertHttpUrl(plan.institutionWebsite);
  if (
    !belongsToInstitution(guideUrl, website) ||
    !belongsToInstitution(source, website)
  )
    throw new CatalogError("plan_issuer_mismatch", "plan_source");
  // A guide URL cannot evade the connector grammar by changing its path
  // while retaining scope parameters. Never pick the first repeated value.
  const parameters = [...source.searchParams.keys()];
  if (new Set(parameters).size !== parameters.length)
    throw new CatalogError("plan_course_conflict", "plan_source_scope");
  if (
    (source.hostname === guideUrl.hostname &&
      source.pathname === guideUrl.pathname) ||
    parameters.some((name) => guideUrl.searchParams.has(name))
  ) {
    const facts = readOriginGuideVerifiableFacts({
      connector,
      sourceUrl: plan.sourceUrl,
      extractedCode: guide.subjectCode,
    });
    if (
      !facts ||
      facts.portalPlanCode !== plan.code ||
      facts.academicYear !== guide.academicYear ||
      facts.portalCentreCode !== guide.portalCentreCode
    )
      throw new CatalogError("plan_course_conflict", "plan_source_scope");
  }
}

async function selectedPlans(
  studyPlanIds: readonly string[],
  institutionId: string,
  tx: DbTransaction,
) {
  const plans = await lockCurrentStudyPlans(studyPlanIds, tx);
  if (
    plans.length !== studyPlanIds.length ||
    plans.some((plan, i) => plan.id !== studyPlanIds[i])
  ) {
    throw new CatalogError("plan_issuer_mismatch", "plan_unavailable");
  }
  if (plans.some((plan) => plan.institutionId !== institutionId))
    throw new CatalogError("plan_issuer_mismatch", "plan_institution");
  return plans;
}

function validatePortalCentre(
  plans: readonly CurrentStudyPlanRecord[],
  guide: OriginGuideVerifiableFacts,
) {
  if (guide.portalCentreCode === null) return;
  const first = plans[0];
  if (
    !first?.centreId ||
    !first.centreName ||
    plans.some(
      (p) => p.centreId !== first.centreId || p.centreName !== first.centreName,
    )
  )
    throw new CatalogError("plan_course_conflict", "plan_centre");
}

/** Called only after authorization. Keep the shared version locks until the
 * source decision, effective edition, links and audit have all committed. */
export async function validatePublicationPlans(
  origin: PublicationOrigin,
  academicYear: string,
  studyPlanIds: readonly string[],
  tx: DbTransaction,
) {
  const required = requiresOriginPlan(origin.connector);
  if (!studyPlanIds.length) {
    if (required)
      throw new CatalogError("plan_course_conflict", "plan_missing");
    return;
  }
  const plans = await selectedPlans(studyPlanIds, origin.institutionId, tx);
  if (!required) {
    for (const plan of plans) assertHttpUrl(plan.sourceUrl);
    return;
  }

  const guideUrl = assertHttpUrl(origin.sourceUrl);
  const extractedCode = origin.extraction.extractedFields.code;
  const guide = readOriginGuideVerifiableFacts({
    connector: origin.connector,
    sourceUrl: origin.sourceUrl,
    extractedCode,
  });
  if (!guide) throw new CatalogError("extraction_invalid");
  if (guide.academicYear !== academicYear)
    throw new CatalogError("extraction_invalid", "guide_year");

  validatePortalCentre(plans, guide);
  const codes = new Set<string>();
  for (const plan of plans) {
    checkPlanSource(plan, guide, guideUrl, origin.connector);
    if (codes.has(plan.code))
      throw new CatalogError("plan_course_conflict", "plan_repeated");
    if (!coversYear(plan, academicYear))
      throw new CatalogError("plan_course_conflict", "plan_validity");
    if (!confirmsQuote(plan, guide, origin.sourceUrl))
      throw new CatalogError("plan_course_conflict", "plan_quote");
    codes.add(plan.code);
  }
  if (!codes.has(guide.portalPlanCode))
    throw new CatalogError("plan_course_conflict", "plan_code");
}
