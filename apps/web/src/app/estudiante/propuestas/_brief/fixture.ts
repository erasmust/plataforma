import type { ProposalBlock, ProposalSnapshot } from "@ea/mobility";
import type { DraftCheck, RuleCheckType, Verdict } from "../_frame/checks";

/** Fictional version for the tests of the brief (M6-34). */

type Item = ProposalBlock["originItems"][number];

export const item = (
  code: string,
  title: string,
  credits: string,
  more: Partial<Item> = {},
): Item => ({
  editionId: `edition-${code}`,
  courseId: `course-${code}`,
  code,
  title,
  creditsValue: credits,
  creditsSystem: "ECTS",
  period: "S1",
  academicYear: "2027-28",
  sourceUrl: `https://guias.example.test/${code}`,
  sourceDate: "2026-12-02T09:00:00.000Z",
  extractionId: `extraction-${code}`,
  ...more,
});

export const cite = (code: string, quote: string) => ({
  fragmentId: `fragment-${code}`,
  quote,
  sourceUrl: `https://guias.example.test/${code}`,
  capturedAt: "2026-12-02T09:00:00.000Z",
  locator: null,
  textFingerprint: null,
});

export const match = (
  id: string,
  origin: Item[],
  destination: Item[],
  more: Partial<ProposalBlock> = {},
): ProposalBlock => ({
  id,
  status: "recomendada",
  originItems: origin,
  destinationItems: destination,
  analysisId: "analysis",
  ruleIds: [],
  citations: [...destination, ...origin].map((i) =>
    cite(i.code, `Temario de ${i.title}: inferencia, regresión y contrastes.`),
  ),
  notes: null,
  ...more,
});

const institution = (id: string, name: string) => ({
  id,
  code: id,
  name,
  country: "ES",
  website: `https://${id}.example.test`,
  erasmusCode: null,
  sourceUrl: `https://${id}.example.test/fuente`,
  sourceQuote: "Cita ficticia.",
});

export function version(
  blocks: ProposalBlock[],
  more: Partial<ProposalSnapshot> = {},
): ProposalSnapshot {
  const items = blocks.flatMap((b) => [
    ...b.originItems.map((i) => [i, "origen"] as const),
    ...b.destinationItems.map((i) => [i, "destino"] as const),
  ]);
  return {
    schemaVersion: 3,
    unofficialMark: "NO OFICIAL",
    notice: "Esto es una recomendación. Decide tu universidad.",
    savedAt: "2026-12-20T10:00:00.000Z",
    originInstitution: institution("origen", "Universidad Ficticia de Madrid"),
    destinationInstitution: institution("destino", "University of Fiordo"),
    academicYear: "2027-28",
    period: "S1",
    title: "La propuesta de Marta Ficticia",
    blocks,
    editions: items.map(([i, side]) => ({
      editionId: i.editionId ?? "",
      courseId: i.courseId ?? "",
      institutionId: side,
      code: i.code,
      title: i.title,
      academicYear: i.academicYear ?? "",
      creditsValue: i.creditsValue,
      creditsSystem: i.creditsSystem,
      periodRaw: null,
      periodNormalized: i.period,
      languages: ["Inglés"],
      extractionId: i.extractionId ?? "",
      status: "published",
      publishedAt: null,
      sourceUrl: i.sourceUrl,
      capturedAt: i.sourceDate,
    })),
    rules: [],
    analyses: [],
    fragments: items.map(([i]) => ({
      fragmentId: `fragment-${i.code}`,
      extractionId: i.extractionId ?? "",
      captureId: `capture-${i.code}`,
      field: "contents",
      orderIndex: 0,
      text: "Texto",
      locator: { page: null, section: "Contenidos" },
      sourceUrl: i.sourceUrl ?? "",
      capturedAt: "2026-12-02T09:00:00.000Z",
      textFingerprint: null,
    })),
    doubts: [],
    ...more,
  };
}

export const RULE = {
  quote: "El total de créditos debe ser igual en origen y destino.",
  url: "https://origen.example.test/normativa",
};

/** What `draftChecks` answers, by type of rule. */
export const ruleChecks = (
  byType: Partial<
    Record<RuleCheckType, { verdict: Verdict; blocks?: [number, Verdict][] }>
  >,
): DraftCheck[] =>
  (["block_credits", "period", "language", "minimum_load"] as const).map(
    (type) => ({
      kind: "norma" as const,
      type,
      verdict: byType[type]?.verdict ?? "no_se_puede_comprobar",
      noRule: !byType[type],
      blocks: (byType[type]?.blocks ?? []).map(([number, verdict]) => ({
        number,
        verdict,
      })),
      checked: 1,
      sources: byType[type] ? [RULE] : [],
    }),
  );
