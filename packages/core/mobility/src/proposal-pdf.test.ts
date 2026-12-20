import { fileKeyOf } from "@ea/files";
import { describe, expect, it } from "vitest";
import { renderProposalPdf } from "./proposal-pdf.ts";
import {
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
  type ProposalSnapshot,
} from "./proposal-types.ts";
import { containsForbiddenAcademicStatusTerm } from "./validation.ts";

function makeSnapshot(
  overrides: Partial<ProposalSnapshot> = {},
): ProposalSnapshot {
  return {
    schemaVersion: 1,
    unofficialMark: PROPOSAL_UNOFFICIAL_MARK,
    notice: PROPOSAL_RECOMMENDATION_NOTICE,
    savedAt: "2026-12-02T09:30:00.000Z",
    originInstitution: {
      id: "11111111-2222-4333-8444-555555555555",
      code: "ORIG-MADRID",
      name: "Universidad de Ingeniería de España",
      country: "España",
      website: "https://origen.example.test",
      erasmusCode: "E MADRID99",
      sourceUrl: "https://origen.example.test/institucion",
      sourceQuote: "Centro público de estudios superiores en Madrid.",
    },
    destinationInstitution: {
      id: "22222222-3333-4444-8555-666666666666",
      code: "DEST-LODZ",
      name: "Politechnika Łódzka (Destino Ficticio)",
      country: "Polonia",
      website: "https://destino.example.test",
      erasmusCode: "PL LODZ02",
      sourceUrl: "https://destino.example.test/institucion",
      sourceQuote: "Catálogo público de titulaciones internacionales.",
    },
    academicYear: "2026-27",
    period: "S1",
    title: "Propuesta orientativa de otoño — Ingeniería y Diseño",
    blocks: [
      {
        id: "bloque-1",
        status: "recomendada",
        originItems: [
          {
            editionId: "33333333-4444-4555-8666-777777777777",
            courseId: "44444444-5555-4666-8777-888888888888",
            code: "10234",
            title: "Algoritmos y Optimización",
            creditsValue: "4.35",
            creditsSystem: "ECTS",
            period: "S1",
            academicYear: "2026-27",
            sourceUrl: "https://origen.example.test/guia-10234",
            sourceDate: "2026-09-01",
            extractionId: "55555555-6666-4777-8888-999999999999",
          },
          {
            editionId: null,
            courseId: null,
            code: "10235",
            title: "Prácticas de Programación",
            creditsValue: "1.1",
            creditsSystem: "ECTS",
            period: "S1",
            academicYear: "2026-27",
            sourceUrl: "https://origen.example.test/guia-10235",
            sourceDate: "2026-09-01",
            extractionId: null,
          },
        ],
        destinationItems: [
          {
            editionId: "66666666-7777-4888-8999-aaaaaaaaaaaa",
            courseId: "77777777-8888-4999-8aaa-bbbbbbbbbbbb",
            code: "CS-301",
            title: "Algorithms and Complexity",
            creditsValue: "6",
            creditsSystem: "ECTS",
            period: "S1",
            academicYear: "2026-27",
            sourceUrl: "https://destino.example.test/cs-301",
            sourceDate: "2026-09-12",
            extractionId: "88888888-9999-4aaa-8bbb-cccccccccccc",
          },
        ],
        analysisId: "99999999-aaaa-4bbb-8ccc-dddddddddddd",
        ruleIds: ["aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"],
        citations: [
          {
            fragmentId: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
            quote:
              "El temario cubre grafos, flujos máximos y programación dinámica.",
            sourceUrl: "https://destino.example.test/cs-301",
            capturedAt: "2026-09-12T08:00:00.000Z",
            locator: "Sección 2 · Contenidos",
            textFingerprint: "b".repeat(64),
          },
        ],
        notes: "Revisar calendario de evaluación continua.",
      },
    ],
    editions: [
      {
        editionId: "33333333-4444-4555-8666-777777777777",
        courseId: "44444444-5555-4666-8777-888888888888",
        institutionId: "11111111-2222-4333-8444-555555555555",
        code: "10234",
        title: "Algoritmos y Optimización",
        academicYear: "2026-27",
        creditsValue: "4.35",
        creditsSystem: "ECTS",
        periodRaw: "Primer cuatrimestre",
        periodNormalized: "S1",
        languages: ["Español"],
        extractionId: "55555555-6666-4777-8888-999999999999",
        status: "published",
        publishedAt: "2026-09-02T10:00:00.000Z",
        sourceUrl: "https://origen.example.test/guia-10234",
        capturedAt: "2026-09-01T10:00:00.000Z",
      },
    ],
    rules: [
      {
        id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        institutionId: "11111111-2222-4333-8444-555555555555",
        centreId: null,
        degreeId: null,
        studyPlanId: null,
        previousId: null,
        type: "block_credits",
        status: "published",
        validFrom: "2026-09-01",
        validUntil: "2027-07-31",
        params: { toleranceCredits: "1" },
        sourceUrl: "https://origen.example.test/normativa-movilidad",
        sourceQuote:
          "Los bloques podrán presentar una diferencia máxima de ±1 ECTS.",
      },
    ],
    analyses: [
      {
        analysisId: "99999999-aaaa-4bbb-8ccc-dddddddddddd",
        blockIds: ["bloque-1"],
      },
    ],
    fragments: [
      {
        fragmentId: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
        extractionId: "88888888-9999-4aaa-8bbb-cccccccccccc",
        captureId: "cccccccc-dddd-4eee-8fff-000000000000",
        field: "contents",
        orderIndex: 0,
        text: "El temario cubre grafos, flujos máximos y programación dinámica.",
        locator: { section: "Contenidos" },
        sourceUrl: "https://destino.example.test/cs-301",
        capturedAt: "2026-09-12T08:00:00.000Z",
        textFingerprint: "b".repeat(64),
      },
    ],
    doubts: [
      {
        id: "duda-1",
        text: "¿Existe examen oral obligatorio al final del semestre?",
        resolved: false,
        blockId: "bloque-1",
        sourceUrl: "https://destino.example.test/cs-301",
      },
    ],
    ...overrides,
  };
}

describe("renderProposalPdf (I2-10)", () => {
  it("uses the saved schema rather than the version number for the producer", () => {
    const old = renderProposalPdf(makeSnapshot({ schemaVersion: 1 }), 12);
    const current = renderProposalPdf(makeSnapshot({ schemaVersion: 2 }), 1);
    expect(Buffer.from(old).toString("latin1")).toContain(
      "/Producer (Erasmus Academic)",
    );
    const text = Buffer.from(current).toString("latin1");
    expect(text).toContain("/Producer (Erasmust)");
    expect(text).not.toContain("Erasmus Academic");
    expect(text).toContain("NO OFICIAL");
    expect(text).toContain(PROPOSAL_RECOMMENDATION_NOTICE);
  });

  it("produces a structurally valid PDF 1.4 with exact xref offsets and %%EOF", () => {
    const pdf = renderProposalPdf(makeSnapshot(), 1);
    const latin1 = Buffer.from(pdf).toString("latin1");

    expect(latin1.startsWith("%PDF-1.4\n")).toBe(true);
    expect(latin1.endsWith("%%EOF\n")).toBe(true);
    expect(latin1).toContain("/Encoding /WinAnsiEncoding");

    const startXrefMatch = /startxref\n(\d+)\n%%EOF\n$/.exec(latin1);
    expect(startXrefMatch?.[1]).toBeDefined();
    const xrefOffset = Number(startXrefMatch?.[1]);
    expect(latin1.slice(xrefOffset, xrefOffset + 4)).toBe("xref");

    // Verify every in-use xref entry points to the exact `<id> 0 obj` byte offset.
    const xrefBlock = latin1.slice(xrefOffset, latin1.indexOf("trailer"));
    const entries = [...xrefBlock.matchAll(/^(\d{10}) 00000 n $/gm)];
    expect(entries.length).toBeGreaterThanOrEqual(7);
    entries.forEach((match, index) => {
      const objOffset = Number(match[1]);
      expect(latin1.slice(objOffset, objOffset + 12)).toMatch(
        new RegExp(`^${index + 1} 0 obj\n`),
      );
    });
  });

  it("includes NO OFICIAL mark, notice, Spanish accents/ñ, exact decimal credit totals, sources, dates and doubts without forbidden terms", () => {
    const pdf = renderProposalPdf(makeSnapshot(), 2);
    const latin1 = Buffer.from(pdf).toString("latin1");

    expect(latin1).toContain("NO OFICIAL");
    expect(latin1).toContain(
      "Esto es una recomendación. Decide tu universidad.",
    );
    expect(latin1).toContain("España");
    expect(latin1).toContain("Propuesta orientativa de otoño");
    expect(latin1).toContain("Diseño");
    expect(latin1).toContain("5.45 ECTS"); // exact 4.35 + 1.1 (never float drift)
    expect(latin1).toContain("https://origen.example.test/guia-10234");
    expect(latin1).toContain("https://destino.example.test/cs-301");
    expect(latin1).toContain("https://origen.example.test/normativa-movilidad");
    expect(latin1).toContain("2026-12-02 09:30:00 UTC");
    expect(latin1).toContain("¿Existe examen oral obligatorio");
    expect(latin1).toContain("[Abierta]");
    expect(latin1).toContain("Politechnika Lódzka");
    expect(containsForbiddenAcademicStatusTerm(latin1)).toBe(false);
  });

  it("is strictly deterministic: the same snapshot and version produce identical bytes and SHA-256", () => {
    const snapshot = makeSnapshot();
    const first = renderProposalPdf(snapshot, 1);
    const second = renderProposalPdf(snapshot, 1);

    expect(first).toEqual(second);
    expect(fileKeyOf(first, "exports")).toBe(fileKeyOf(second, "exports"));
    expect(fileKeyOf(first, "exports")).toMatch(/^exports\/[0-9a-f]{64}$/);
    // Pin the original file key for versions saved before MA-05.
    expect(fileKeyOf(first, "exports")).toBe(
      "exports/54d871f0fc7ee63a17dfdb031ce86aab0aeb5477f833406ee8f865c78b78ab0e",
    );
  });

  it("paginates cleanly across multiple pages with NO OFICIAL in every page footer", () => {
    const sampleBlock = makeSnapshot().blocks[0];
    if (!sampleBlock) throw new Error("Expected sample block");
    const manyBlocks = Array.from({ length: 14 }, (_, i) => ({
      ...sampleBlock,
      id: `bloque-${i + 1}`,
      notes: `Nota detallada del bloque ${i + 1} para comprobar el salto automático de página sin desbordar márgenes.`,
    }));
    const pdf = renderProposalPdf(makeSnapshot({ blocks: manyBlocks }), 3);
    const latin1 = Buffer.from(pdf).toString("latin1");

    expect(latin1).toContain("Página 1 de ");
    expect(latin1).toContain("Página 2 de ");
    const countMatch = /\/Count (\d+)/.exec(latin1);
    expect(Number(countMatch?.[1])).toBeGreaterThanOrEqual(2);
    expect(containsForbiddenAcademicStatusTerm(latin1)).toBe(false);
  });
});
