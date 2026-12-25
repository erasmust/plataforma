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
  sameCentreGuide: boolean,
) {
  const { code, degreeName } = plan;
  const version = value.replace(/ (?:vigente (?:en el|para el)|del)$/iu, "");
  if (version === code || version === `${code} - ${degreeName}`) return true;
  // Only the guide that identifies this version and centre can substantiate
  // the formal graduate title. Keep the complete discipline and quote intact.
  const prefix = "Grado en ";
  return (
    sameCentreGuide &&
    label === "titulación" &&
    degreeName.startsWith(prefix) &&
    degreeName.length > prefix.length &&
    value === `${code} - Graduado/a en ${degreeName.slice(prefix.length)}`
  );
}

// Read entire labelled values. Finding independent tokens in arbitrary prose
// could join the year of one plan to another plan's subject or centre.
function confirmsQuote(
  plan: CurrentStudyPlanRecord,
  guide: OriginGuideVerifiableFacts,
  guideUrl: string,
) {
  const { code, sourceQuote } = plan;
  const { academicYear, portalCentreCode, subjectCode, portalPlanCode } = guide;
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
    let key = label;
    switch (label) {
      case "plan":
      case "plan de estudios":
      case "titulación": {
        key = "plan";
        const sameCentreGuide =
          portalCentreCode !== null &&
          code === portalPlanCode &&
          plan.sourceUrl === guideUrl;
        if (!confirmsVersion(plan, label, value, sameCentreGuide)) return false;
        break;
      }
      case "curso":
      case "curso académico":
        key = "curso";
        if (normalizeAcademicYearMention(value) !== academicYear) return false;
        break;
      case "materia":
      case "asignatura":
        key = "asignatura";
        if (value !== subjectCode) return false;
        break;
      case "centro":
        if (
          !plan.centreName ||
          value !==
            (portalCentreCode === null
              ? plan.centreName
              : `${portalCentreCode} - ${plan.centreName}`)
        )
          return false;
        break;
      case "institución":
        if (value !== plan.institutionCode && value !== plan.institutionName)
          return false;
        break;
      case "tipo de enseñanza":
        if (!/^[\p{L}\p{M}]+$/u.test(value)) return false;
        break;
      default:
        return false;
    }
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
    if (required) throw new CatalogError("plan_course_conflict");
    return;
  }
  const plans = await lockCurrentStudyPlans(studyPlanIds, tx);
  if (
    plans.length !== studyPlanIds.length ||
    plans.some(
      (plan, i) =>
        plan.id !== studyPlanIds[i] ||
        plan.institutionId !== origin.institutionId,
    )
  ) {
    throw new CatalogError("plan_issuer_mismatch");
  }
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
  if (!guide || guide.academicYear !== academicYear)
    throw new CatalogError("extraction_invalid");

  const codes = new Set<string>();
  for (const plan of plans) {
    const source = assertHttpUrl(plan.sourceUrl);
    const website = assertHttpUrl(plan.institutionWebsite);
    if (
      !belongsToInstitution(guideUrl, website) ||
      !belongsToInstitution(source, website)
    )
      throw new CatalogError("plan_issuer_mismatch");
    // A guide URL cannot evade the connector grammar by changing its path
    // while retaining scope parameters. Never pick the first repeated value.
    const parameters = [...source.searchParams.keys()];
    if (new Set(parameters).size !== parameters.length)
      throw new CatalogError("plan_course_conflict");
    if (
      (source.hostname === guideUrl.hostname &&
        source.pathname === guideUrl.pathname) ||
      parameters.some((name) => guideUrl.searchParams.has(name))
    ) {
      const facts = readOriginGuideVerifiableFacts({
        connector: origin.connector,
        sourceUrl: plan.sourceUrl,
        extractedCode,
      });
      if (
        !facts ||
        facts.portalPlanCode !== plan.code ||
        facts.academicYear !== academicYear ||
        facts.portalCentreCode !== guide.portalCentreCode
      )
        throw new CatalogError("plan_course_conflict");
    }
    if (
      codes.has(plan.code) ||
      !coversYear(plan, academicYear) ||
      !confirmsQuote(plan, guide, origin.sourceUrl)
    ) {
      throw new CatalogError("plan_course_conflict");
    }
    codes.add(plan.code);
  }
  if (!codes.has(guide.portalPlanCode))
    throw new CatalogError("plan_course_conflict");
}
