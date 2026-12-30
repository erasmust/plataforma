import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { renderReadableProposalPdf } from "./proposal-pdf-readable.ts";
import { readText } from "./proposal-pdf-reader-fixture.ts";
import { makeSnapshot } from "./proposal-snapshot-fixture.ts";
import { proposalTotal } from "./proposal-state.ts";
import type { ProposalSnapshot } from "./proposal-types.ts";
import { containsForbiddenAcademicStatusTerm } from "./validation.ts";

const [block] = makeSnapshot().blocks;
const [item] = block?.originItems ?? [];
if (!block || !item) throw new Error("Expected sample data");

const version = (more: Partial<ProposalSnapshot> = {}): ProposalSnapshot =>
  makeSnapshot({ schemaVersion: 4, doubts: [], ...more });
const pdfText = async (snapshot: ProposalSnapshot) =>
  readText(await renderReadableProposalPdf(snapshot, 1));

describe("what the PDF says of the whole proposal", () => {
  it("writes nothing of the profile, even if a version had it", async () => {
    const text = await pdfText({
      ...version(),
      ...{
        context: { degree: "Grado Ficticio", outside: [{ title: "Redes I" }] },
        student: "Marta Ficticia",
        email: "marta@example.test",
      },
    });
    expect(text).not.toMatch(
      /Grado Ficticio|Redes I|Marta|@example|Titulación:|quedan fuera/,
    );
  });

  it("counts an equivalence without evaluation as an open doubt", async () => {
    const text = await pdfText(
      version({
        blocks: [
          { ...block, status: "sin_evaluar" },
          { ...block, id: "b2", status: "condicional", originItems: [] },
        ],
      }),
    );
    expect(text).toContain(
      "Estado al guardarla: Con dudas abiertas. Queda por resolver: 1 equivalencia sin evaluar y 1 equivalencia condicional.",
    );
    expect(text).toContain("[Abierta] Equivalencia 1: está sin evaluar.");
    expect(text).toContain("[Abierta] Equivalencia 2: es condicional.");
    // Two open doubts, and then that there is none, would contradict it.
    expect(text).not.toContain("no tiene dudas apuntadas");
  });

  it("only says that everything in it is evaluated when it is", async () => {
    const text = await pdfText(version());
    expect(text).toContain(
      "Estado al guardarla: Lo unido está evaluado. La equivalencia está evaluada y no hay dudas apuntadas.",
    );
    expect(text).toContain("4. Dudas Esta versión no tiene dudas apuntadas.");
    expect(await pdfText(version({ blocks: [] }))).toContain(
      "Estado al guardarla: Sin asignaturas unidas. No hay ninguna equivalencia.",
    );
    expect(containsForbiddenAcademicStatusTerm(text)).toBe(false);
  });

  it("counts once a course in two equivalences, and adds no unknown credits", async () => {
    const again = {
      ...block,
      id: "b2",
      originItems: [{ ...item, courseId: "x" }],
    };
    expect(proposalTotal([block, again].flatMap((b) => b.originItems))).toEqual(
      { value: "9.8", system: "ECTS" },
    );
    expect(await pdfText(version({ blocks: [block, again] }))).toContain(
      "Créditos: 6 ECTS en destino por 9,8 ECTS en origen.",
    );
    const [host] = block.destinationItems;
    if (!host) throw new Error("Expected sample data");
    for (const other of [
      { ...host, creditsValue: "5" },
      { ...host, courseId: "y", creditsSystem: "CFU" },
      { ...host, courseId: "y", creditsSystem: "unknown" },
    ]) {
      const text = await pdfText(
        version({
          blocks: [block, { ...again, destinationItems: [other] }],
        }),
      );
      expect(text).toContain(
        "Créditos: una suma que no se puede comprobar en destino por 9,8 ECTS en origen.",
      );
      expect(text).toContain("créditos que no se pueden sumar");
    }
  });
});

describe("versions saved before the PDF said this", () => {
  // Taken from the code before `schemaVersion` 4. They change with `pdfkit` or
  // `fontkit`, never with the text: a saved version always gives the same PDF.
  it("give the same bytes, downloaded or not", async () => {
    const saved = makeSnapshot({ schemaVersion: 3 });
    const print = async (snapshot: ProposalSnapshot) =>
      createHash("sha256")
        .update(await renderReadableProposalPdf(snapshot, 1))
        .digest("hex");
    expect(await print(saved)).toBe(
      "4b234fc49336a619efdbe8165afcaa2666fd2cab94b4a95173ecc6eee71594aa",
    );
    const open = { ...block, status: "sin_evaluar" as const };
    expect(await print({ ...saved, doubts: [], blocks: [open] })).toBe(
      "3490ee80771ab8af5650a24976b71f331d26f6d7b5d83cc3b8c5fd37ceb848d0",
    );
  });
});
