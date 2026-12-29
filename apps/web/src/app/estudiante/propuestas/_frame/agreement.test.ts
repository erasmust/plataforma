import { describe, expect, it } from "vitest";
import { agreementTables, copiedTable } from "./agreement";
import type { PaperCourse, PaperRow } from "./paper";

const course = (code: string): PaperCourse => ({
  key: `${code}:0`,
  course: code,
  code,
  title: `Curso ${code}`,
  period: "S1",
  credits: "6",
  system: "ECTS",
  href: null,
});
const row = (id: string, over: Partial<PaperRow> = {}): PaperRow => ({
  id,
  status: "recomendada",
  byHand: false,
  outdated: false,
  origin: [course(`o${id}`)],
  destination: [course(`d${id}`)],
  ...over,
});

describe("agreementTables", () => {
  it("puts the destination in A and the home courses in B", () => {
    const tables = agreementTables({
      rows: [row("1", { destination: [course("x"), course("y")] }), row("2")],
    });
    expect(tables.a.map((c) => c.code)).toEqual(["x", "y", "d2"]);
    expect(tables.b.map((c) => c.code)).toEqual(["o1", "o2"]);
    expect(tables.open).toEqual([]);
  });

  // It used to list it twice, and the rows added up more than it is taken for.
  it("lists once a course that is in two matches", () => {
    const twice = [course("o"), course("d")] as const;
    const tables = agreementTables({
      rows: [
        row("1", { origin: [twice[0]], destination: [twice[1]] }),
        row("2"),
        row("3", { origin: [twice[0]], destination: [twice[1]] }),
      ],
    });
    expect(tables.a.map((c) => c.code)).toEqual(["d", "d2"]);
    expect(tables.b.map((c) => c.code)).toEqual(["o", "o2"]);
  });

  it("shows both amounts of a course and tells them apart", () => {
    const tables = agreementTables({
      rows: [
        row("1", { destination: [course("d")] }),
        row("2", { destination: [{ ...course("d"), credits: "5" }] }),
      ],
    });
    expect(tables.a.map((c) => c.credits)).toEqual(["6", "5"]);
    expect(new Set(tables.a.map((c) => c.key)).size).toBe(2);
  });

  it("says which matches are not a recommendation in force", () => {
    const tables = agreementTables({
      rows: [
        row("1"),
        row("2", { status: "condicional" }),
        row("3", { status: "sin_evaluar" }),
        row("4", { outdated: true }),
      ],
    });
    expect(tables.a).toHaveLength(4);
    expect(tables.open.map((r) => r.id)).toEqual(["2", "3", "4"]);
  });
});

describe("copiedTable", () => {
  const table = {
    mark: "NO OFICIAL",
    title: "Tabla A",
    header: ["Código", "Asignatura"],
    rows: [["1", 'Redes\tI\n<b>"R&D"</b>']],
    notes: ["Condicional: Redes I"],
  };

  it("starts with the mark and keeps each value in its cell", () => {
    expect(copiedTable(table).text).toBe(
      'NO OFICIAL\nTabla A\nCódigo\tAsignatura\n1\tRedes I <b>"R&D"</b>\nCondicional: Redes I',
    );
  });

  it("never copies a title as markup", () => {
    const { html } = copiedTable(table);
    expect(html).toMatch(/^<p>NO OFICIAL<\/p>/);
    expect(html).toContain(
      "<td>Redes I &lt;b&gt;&quot;R&amp;D&quot;&lt;/b&gt;</td>",
    );
  });
});
