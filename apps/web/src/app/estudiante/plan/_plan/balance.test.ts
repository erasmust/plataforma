import type {
  BalanceChange,
  BalanceProposal,
  SemesterCourse,
} from "@ea/engine";
import type { ProposalBlock, ProposalBlockItem } from "@ea/mobility";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import es from "../../../../../messages/es.json";
import { changeText, fitsOf } from "./balance-copy";
import { type BlockChange, changeBlocks } from "./join";

const course = (key: string): SemesterCourse => ({
  key,
  title: key.toUpperCase(),
  creditsValue: "6",
  creditsSystem: "ECTS",
  period: "S1",
});
const sides = (origin: string[], destination: string[]) => ({
  origin: origin.map(course),
  destination: destination.map(course),
});
const item = (key: string): ProposalBlockItem => ({
  editionId: `e-${key}`,
  courseId: key,
  code: key,
  title: key.toUpperCase(),
  creditsValue: "6",
  creditsSystem: "ECTS",
  period: "S1",
  academicYear: "2026-27",
  sourceUrl: `https://example.test/${key}`,
  sourceDate: null,
  extractionId: null,
});
const quote = (key: string) => ({
  fragmentId: null,
  quote: `Cita de ${key}`,
  sourceUrl: `https://example.test/${key}`,
  capturedAt: null,
  locator: null,
  textFingerprint: null,
});
const block = (
  id: string,
  origin: string[],
  destination: string[],
  more: Partial<ProposalBlock> = {},
): ProposalBlock => ({
  id,
  status: "recomendada",
  originItems: origin.map(item),
  destinationItems: destination.map(item),
  analysisId: "analisis",
  ruleIds: ["norma"],
  citations: [...origin, ...destination, "otra"].map(quote),
  notes: "Mi nota",
  ...more,
});
const ids = () => {
  let n = 0;
  return () => `nuevo-${++n}`;
};
const none = { origin: [], destination: [] };
const change = (over: Partial<BlockChange>): BlockChange => ({
  blockId: "b1",
  into: [],
  evaluated: null,
  ...over,
});
const keys = (list: readonly ProposalBlockItem[]) =>
  list.map((i) => i.courseId);

describe("a combination on the draft", () => {
  it("changes only its match, which stops being evaluated", () => {
    const other = block("b2", ["c"], ["z"]);
    const result = changeBlocks(
      [block("b1", ["a"], ["x"]), other],
      [change({ into: [{ origin: ["a", "b"], destination: ["y"] }] })],
      { origin: [item("b")], destination: [item("y")] },
      ids(),
    );
    const [first, second] = result?.blocks ?? [];
    expect(second).toBe(other);
    expect(first).toMatchObject({
      id: "nuevo-1",
      status: "sin_evaluar",
      analysisId: null,
      ruleIds: [],
      notes: "Mi nota",
    });
    expect(keys(first?.originItems ?? [])).toEqual(["a", "b"]);
    expect(keys(first?.destinationItems ?? [])).toEqual(["y"]);
    // The quotes of the guide that leaves go with it.
    expect(first?.citations.map((c) => c.quote)).toEqual([
      "Cita de a",
      "Cita de otra",
    ]);
    expect(result?.moved.get("b1")).toBe("nuevo-1");
  });

  it("takes a match out, and its questions stay with the student", () => {
    const result = changeBlocks(
      [block("b1", ["a"], ["x"]), block("b2", ["c"], ["z"])],
      [change({})],
      none,
      ids(),
    );
    expect(result?.blocks.map((b) => b.id)).toEqual(["b2"]);
    expect(result?.moved.get("b1")).toBeNull();
  });

  it("adds the match of an analysis with its own id, for the server to check", () => {
    const result = changeBlocks(
      [],
      [
        change({
          blockId: null,
          into: [{ origin: ["a"], destination: ["x"] }],
          evaluated: { analysisId: "an-1", blockId: "an-b", doubts: [] },
        }),
      ],
      { origin: [item("a")], destination: [item("x")] },
      ids(),
    );
    expect(result?.blocks).toMatchObject([
      { id: "an-b", analysisId: "an-1", status: "sin_evaluar" },
    ]);
  });

  it("splits a match and shares out its quotes, each once", () => {
    const result = changeBlocks(
      [block("b1", ["a", "b"], ["x", "y"])],
      [
        change({
          into: [
            { origin: ["a"], destination: ["x"] },
            { origin: ["b"], destination: ["y"] },
          ],
        }),
      ],
      none,
      ids(),
    );
    expect(
      result?.blocks.map((b) => [
        keys(b.originItems),
        keys(b.destinationItems),
        b.citations.map((c) => c.quote),
        b.notes,
      ]),
    ).toEqual([
      [["a"], ["x"], ["Cita de a", "Cita de x", "Cita de otra"], "Mi nota"],
      [["b"], ["y"], ["Cita de b", "Cita de y"], null],
    ]);
    expect(result?.moved.get("b1")).toBeNull();
  });

  it("does nothing when the draft no longer has what it was for", () => {
    const blocks = [block("b1", ["a"], ["x"])];
    const into = [{ origin: ["a"], destination: ["y"] }];
    expect(
      changeBlocks(blocks, [change({ blockId: "b9" })], none, ids()),
    ).toBeNull();
    expect(changeBlocks(blocks, [change({ into })], none, ids())).toBeNull();
  });
});

describe("what a combination says", () => {
  const t = createTranslator({
    locale: "es",
    messages: es,
    namespace: "StudentBalance",
  });
  const say = (
    kind: BalanceChange["kind"],
    over: Partial<Pick<BalanceChange, "in" | "out" | "after">>,
  ) =>
    changeText({
      kind,
      blockId: null,
      in: none,
      out: none,
      after: none,
      evaluated: null,
      words: [],
      ...over,
    })
      .map(({ key, values }) => t(key, values))
      .join(" ");

  it("names what enters, what leaves and the match it is in", () => {
    const pair = sides(["a", "b"], ["x"]);
    expect(say("unir", { in: pair, after: pair })).toBe("Une A y B con X.");
    expect(say("separar", { out: pair })).toBe(
      "Quita la unión de A y B con X.",
    );
    const after = sides(["a"], ["x", "y"]);
    expect(say("anadir", { in: sides([], ["y"]), after })).toBe(
      "Añade Y a la unión de A.",
    );
    expect(say("quitar", { out: sides(["b"], []), after })).toBe(
      "Quita B de la unión de A.",
    );
    expect(
      say("cambiar", { in: sides([], ["y"]), out: sides([], ["z"]), after }),
    ).toBe("Cambia Z por Y.");
  });

  it("says what each side changes when several do in one match", () => {
    const after = sides(["a", "b"], ["y"]);
    expect(
      say("rehacer", { in: sides(["b"], ["y"]), out: sides([], ["x"]), after }),
    ).toBe("Cambia X por Y. Añade B a la unión de A.");
    expect(
      say("rehacer", {
        in: sides([], ["y"]),
        out: sides([], ["x", "z"]),
        after: sides(["a"], ["y"]),
      }),
    ).toBe("Cambia X y Z por Y.");
  });

  it("only says that they match when both sides add up to the same", () => {
    const title = (...states: ("igual" | "excepcion" | "fuera")[]) =>
      t("proposals", {
        count: states.length,
        fits: fitsOf(
          states.map((state) => ({
            balance: { state } as BalanceProposal["balance"],
          })),
        ),
      });
    expect(title("igual", "igual")).toBe("2 formas de cuadrarlos");
    expect(title("igual", "excepcion")).toBe(
      "2 formas de cuadrarlos o acercarlos",
    );
    expect(title("excepcion")).toBe("Una forma de acercarlos");
    expect(title("excepcion", "fuera")).toBe("2 formas de acercarlos");
  });

  it("says that others would take out one of the student's", () => {
    const says = (kept: boolean) => t("noProposals", { kept: String(kept) });
    expect(says(true)).toBe(
      "No vemos un cambio con temas en común que los acerque sin quitar ninguna de las tuyas.",
    );
    expect(says(false)).toBe(
      "No vemos un cambio con temas en común que los acerque.",
    );
  });

  it("speaks of the centre, whatever kind it is", () => {
    expect(JSON.stringify([es.StudentBalance, es.StudentFallback])).not.toMatch(
      /(tu|la) (escuela|facultad)/i,
    );
  });

  it("without a rule it does not say what is admitted", () => {
    expect(t("ruleUnknown")).toBe(
      "No consta qué diferencia admite tu universidad.",
    );
  });

  it("never states an academic outcome", () => {
    expect(JSON.stringify(es.StudentBalance)).not.toMatch(
      /aprobad|convalid|reconocid|similitud|probab|fácil|%/i,
    );
  });
});
