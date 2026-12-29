import {
  EXTRACTOR_ENGINE_VERSION,
  UAM_CONNECTOR_ID,
  UAM_LEGAL_NOTICE_URL,
  UAM_MIN_INTERVAL_SECONDS,
  UAM_NORMALIZER_VERSION,
  URJC_CONNECTOR_ID,
  URJC_LEGAL_NOTICE_URL,
  URJC_MIN_INTERVAL_SECONDS,
  URJC_NORMALIZER_VERSION,
  uamExtractionProfile,
  urjcExtractionProfile,
} from "@ea/sources";
import {
  COMMON_PII_LEAK_CHECKS,
  type PiiLeakRule,
  type PilotBatchConnectorSpec,
} from "./pilot-batch-core.ts";

export const EXPECTED_UAM_EXTRACTOR_VERSION = `${EXTRACTOR_ENGINE_VERSION}+${uamExtractionProfile.profileId}@${uamExtractionProfile.version}`;

// Accept only clear grammatical continuations of a role in academic prose.
// A capitalized word or an honorific after an article can introduce a person.
function isAcademicReference(before: string, after: string): boolean {
  if (/\bal $/.test(before)) {
    return (
      /^ que (?:[a-záéíóúñ]{3,}[ae] (?:el|la|los|las) [a-záéíóúñ]{4,}\b|(?:confirme|responda|autorice|revise)\.)/.test(
        after,
      ) ||
      /^ el (?:documento|informe|formulario|trabajo|proyecto|certificado)\b/.test(
        after,
      ) ||
      /^, (?:en|con|junto con) (?:el|la) [a-záéíóúñ]{4,}\b/.test(after)
    );
  }
  if (/\bpor el $/.test(before)) {
    return /^ y la (?:comisión|dirección|secretaría|coordinación)\b/.test(
      after,
    );
  }
  if (/\bcon el $/.test(before)) {
    return /^\. (?:Debido a|Después de|Antes de) (?:la|las|los) [a-záéíóúñ]{4,}\b/.test(
      after,
    );
  }
  return (
    /\bEl profesor $/.test(before) &&
    /^ de prácticas [a-záéíóúñ ]+, en [a-záéíóúñ]+ [a-záéíóúñ]+\b/.test(after)
  );
}

function hasCoordinatorLabel(text: string, field: string): boolean {
  if (/(?:^|\n)\s*1\.11(?:\.\d+)?\.?\s*coordinador/i.test(text)) return true;

  // Check each occurrence. A reference in prose must never mask another label.
  const role = /\bcoordinador(?:\/a|a)?\s+de\s+la\s+asignatura\b/gi;
  for (const match of text.matchAll(role)) {
    if (field !== "contents" && field !== "learningOutcomes") return true;
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    if (
      !/^[Cc]oordinador de la asignatura$/.test(match[0]) ||
      !isAcademicReference(before, after)
    ) {
      return true;
    }
  }
  return false;
}

const UAM_PII_LEAK_CHECKS: readonly PiiLeakRule[] = [
  ...COMMON_PII_LEAK_CHECKS,
  { name: "uam_paginas_blancas", pattern: /paginas-blancas/i },
  {
    name: "uam_labeled_name",
    pattern:
      /(?:^|\n)\s*(?:nombre\s+y\s+apellidos|(?:first\s+)?name\s+and\s+surname|docente\s*\/\s*lecturer)\s*(?:[:：]|$|\n)/i,
  },
  {
    name: "uam_section_1_11",
    pattern: hasCoordinatorLabel,
  },
  {
    name: "uam_english_tab_disclaimer",
    pattern: /non-sworn\s+machine\s+translation/i,
  },
];

export const UAM_BATCH_SPEC: PilotBatchConnectorSpec = {
  policyId: "FU-02",
  connectorId: UAM_CONNECTOR_ID,
  sourceKind: "html",
  extractorVersion: EXPECTED_UAM_EXTRACTOR_VERSION,
  normalizerVersion: UAM_NORMALIZER_VERSION,
  retainedCaptureNormalizerVersions: [
    "uam-sigma-html-norm@1.3.0",
    "uam-sigma-html-norm@1.4.0",
    "uam-sigma-html-norm@1.4.1",
    "uam-sigma-html-norm@1.4.2",
  ],
  minIntervalSeconds: UAM_MIN_INTERVAL_SECONDS,
  legalNoticeUrl: UAM_LEGAL_NOTICE_URL,
  criticalFields: uamExtractionProfile.criticalFields ?? [
    "code",
    "title",
    "credits",
    "contents",
  ],
  piiLeakChecks: UAM_PII_LEAK_CHECKS,
  cadenceAuditNote:
    "HostRateLimiter enforces 5 s spacing per HTTP request start in-process; fetch_attempt.attemptedAt records PostgreSQL insertion after response completion.",
};

export const EXPECTED_URJC_EXTRACTOR_VERSION = `${EXTRACTOR_ENGINE_VERSION}+${urjcExtractionProfile.profileId}@${urjcExtractionProfile.version}`;

const URJC_PII_LEAK_CHECKS: readonly PiiLeakRule[] = [
  ...COMMON_PII_LEAK_CHECKS,
  {
    name: "urjc_section_ix_profesorado",
    pattern: (text) =>
      text
        .split("\n")
        .some(
          (line) =>
            urjcExtractionProfile.pii?.sectionHeadingPatterns?.some((re) =>
              re.test(line.trim()),
            ) ||
            /^\s*(?:profesores|profesoras|docentes|lecturers|teachers|professors)\s*[:：]/i.test(
              line,
            ) ||
            /^\s*(?:(?:first )?name and surname|nombre\s+y\s+apellidos)(?:\s*[:：]|\s+|$)/i.test(
              line,
            ),
        ),
  },
  {
    name: "urjc_pdi_url",
    pattern:
      /https?:\/\/(?:gestion2|servicios|www)\.urjc\.es\/(?:pdi|directorio|profesorado)\/\S+/i,
  },
  {
    name: "urjc_signature_footer",
    pattern: /\bFecha\s+firma\s*:|\bHash\s*:\s*[0-9a-f]{8,}/i,
  },
  {
    name: "urjc_docentia",
    pattern: /\bevaluaciones?\s+docentia\b|\bquinquenios?\b|\bsexenios?\b/i,
  },
];

export const URJC_BATCH_SPEC: PilotBatchConnectorSpec = {
  policyId: "FU-01",
  connectorId: URJC_CONNECTOR_ID,
  sourceKind: "pdf",
  extractorVersion: EXPECTED_URJC_EXTRACTOR_VERSION,
  normalizerVersion: URJC_NORMALIZER_VERSION,
  retainedCaptureNormalizerVersions: [
    "urjc-guias-pdf-norm@1.1.0",
    "urjc-guias-pdf-norm@1.2.0",
    "urjc-guias-pdf-norm@1.3.0",
    "urjc-guias-pdf-norm@1.4.0",
    "urjc-guias-pdf-norm@1.5.0",
    "urjc-guias-pdf-norm@1.5.0+partial",
    "urjc-guias-pdf-norm@1.6.0",
    "urjc-guias-pdf-norm@1.6.0+partial",
    "urjc-guias-pdf-norm@1.7.0",
    "urjc-guias-pdf-norm@1.7.0+partial",
    "urjc-guias-pdf-norm@1.8.0",
    "urjc-guias-pdf-norm@1.8.0+partial",
    "urjc-guias-pdf-norm@1.9.0",
    "urjc-guias-pdf-norm@1.9.0+partial",
    "urjc-guias-pdf-norm@1.10.0",
    "urjc-guias-pdf-norm@1.10.0+partial",
    `${URJC_NORMALIZER_VERSION}+partial`,
  ],
  minIntervalSeconds: URJC_MIN_INTERVAL_SECONDS,
  legalNoticeUrl: URJC_LEGAL_NOTICE_URL,
  criticalFields: urjcExtractionProfile.criticalFields ?? [
    "code",
    "title",
    "credits",
    "contents",
  ],
  piiLeakChecks: URJC_PII_LEAK_CHECKS,
  cadenceAuditNote:
    "HostRateLimiter enforces 10 s spacing per HTTP request start in-process (including URJC session bootstrap GET and pdfGuia.jsp POST); fetch_attempt.attemptedAt records PostgreSQL insertion after response completion.",
};
