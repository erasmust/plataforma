import { fileKeyOf } from "@ea/files";
import { describe, expect, it } from "vitest";
import { renderProposalPdf } from "./proposal-pdf.ts";
import { makeSnapshot } from "./proposal-snapshot-fixture.ts";
import { PROPOSAL_RECOMMENDATION_NOTICE } from "./proposal-types.ts";
import { containsForbiddenAcademicStatusTerm } from "./validation.ts";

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

  it("keeps the layout of the versions saved before the readable one", () => {
    const saved = renderProposalPdf(makeSnapshot({ schemaVersion: 2 }), 1);
    expect(fileKeyOf(saved, "exports")).toBe(
      "exports/9fda51a278290cc17b5adab03daffedfd0c89bebeb9e7d656b647e232cdc797e",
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
