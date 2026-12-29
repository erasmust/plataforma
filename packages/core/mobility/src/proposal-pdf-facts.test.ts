import { describe, expect, it } from "vitest";
import { proposalFacts, type SnapshotContext } from "./proposal-pdf-facts.ts";
import { renderReadableProposalPdf } from "./proposal-pdf-readable.ts";
import { readText } from "./proposal-pdf-reader-fixture.ts";
import { readableProposal } from "./proposal-pdf-text.ts";
import { makeSnapshot } from "./proposal-snapshot-fixture.ts";
import type { ProposalSnapshot } from "./proposal-types.ts";
import { containsForbiddenAcademicStatusTerm } from "./validation.ts";

const [block] = makeSnapshot().blocks;
const [item] = block?.originItems ?? [];
if (!block || !item) throw new Error("Expected sample data");

const version = (
  more: Partial<ProposalSnapshot> = {},
  context?: Partial<Record<keyof SnapshotContext, unknown>>,
): ProposalSnapshot => ({
  ...makeSnapshot({ schemaVersion: 3, doubts: [], ...more }),
  ...(context ? { context } : {}),
});
const pdfText = async (snapshot: ProposalSnapshot) =>
  readText(await renderReadableProposalPdf(snapshot, 1));

const course = (title: string, more = {}) => ({
  code: "18494",
  title,
  creditsValue: "6",
  creditsSystem: "ECTS",
  ...more,
});

describe("what the PDF says of the whole proposal", () => {
  it("says that a version without the degree does not have it", async () => {
    const text = await pdfText(version());
    expect(text).toContain("Titulación: no consta en esta versión.");
    expect(text).toContain(
      "Asignaturas elegidas que quedan fuera: no consta en esta versión.",
    );
  });

  it("names the degree and the courses left out that the version keeps", async () => {
    const text = await pdfText(
      version(
        {},
        {
          degree: "Grado Ficticio en Datos",
          outside: [
            course("Redes I"),
            course("Cálculo", { creditsValue: "4.5" }),
            course("Sin guía", { creditsValue: null, creditsSystem: null }),
          ],
        },
      ),
    );
    expect(text).toContain("Titulación: Grado Ficticio en Datos.");
    expect(text).toContain(
      "Asignaturas elegidas que quedan fuera: Redes I (18494), 6 ECTS; Cálculo (18494), 4,5 ECTS; Sin guía (18494), créditos sin confirmar.",
    );
    expect(text).not.toContain("no consta en esta versión");
  });

  it("does not mistake an empty list for an unknown one", async () => {
    expect(await pdfText(version({}, { degree: "G", outside: [] }))).toContain(
      "Asignaturas elegidas que quedan fuera: ninguna.",
    );
    for (const outside of [null, "Redes I", [{ title: 3 }]])
      expect(await pdfText(version({}, { degree: 7, outside }))).toMatch(
        /Titulación: no consta en esta versión\. .*quedan fuera: no consta en esta versión\./,
      );
  });

  it("writes what the version keeps as text, whatever it has inside", async () => {
    const odd = ") Tj /URI (javascript:alert(1)) <b>«Datos»</b>\n\u202e\u0000";
    const bytes = await renderReadableProposalPdf(
      version({}, { degree: odd, outside: [course(odd)] }),
      1,
    );
    expect(readText(bytes)).toContain(
      "Titulación: ) Tj /URI (javascript:alert(1)) <b>«Datos»</b>",
    );
    expect(Buffer.from(bytes).toString("latin1")).not.toMatch(
      /javascript|\/URI|\/Annots/,
    );
  });

  it("never writes who the student is, even if a version had it", async () => {
    const text = await pdfText(
      version(
        {},
        {
          degree: "Grado Ficticio",
          outside: [],
          ...{ student: "Marta Ficticia", email: "marta@example.test" },
        },
      ),
    );
    expect(text).not.toMatch(/Marta|@example/);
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
  });

  it("only says that everything in it is evaluated when it is", async () => {
    const text = await pdfText(version());
    expect(text).toContain(
      "Estado al guardarla: Lo unido está evaluado. La equivalencia está evaluada y no hay dudas apuntadas.",
    );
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
    expect(proposalFacts(version({ blocks: [block, again] }))).toMatchObject({
      origin: { value: "9.8", system: "ECTS" },
      destination: { value: "6", system: "ECTS" },
    });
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
  it("still fit when they were at the limit", async () => {
    const quote = "x".repeat(2000);
    const sized = (last: number) =>
      version({
        blocks: [
          {
            ...block,
            status: "sin_evaluar",
            citations: Array.from({ length: 120 }, (_, i) => ({
              ...(block.citations[0] as (typeof block.citations)[number]),
              quote: i === 0 ? "x".repeat(last) : quote,
            })),
          },
        ],
      });
    const work = (snapshot: ProposalSnapshot) => {
      try {
        return readableProposal(snapshot, 1).paragraphs;
      } catch {
        return null;
      }
    };
    // It opens the fonts, which the text needs to know what it can show.
    await pdfText(version());
    // The longest first quote that the text of section 1 onwards admits.
    let [low, high] = [1, 60_000];
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (work(sized(middle))) low = middle;
      else high = middle;
    }
    // Measured with the text of the PDF before it said the state.
    expect(low).toBe(25_014);
  });
});
