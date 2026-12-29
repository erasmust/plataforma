import type { ProposalBlock } from "@ea/mobility";
import { containsForbiddenAcademicStatusTerm } from "@ea/mobility";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../../messages/es.json";
import { item, match } from "../_brief/fixture";
import { proposalState, proposalTotal, stateText } from "./state";

const t = createTranslator({
  locale: "es",
  messages,
  namespace: "StudentProposalState",
});
const block = (id: string, status: ProposalBlock["status"] = "recomendada") =>
  match(id, [item(`o${id}`, `Origen ${id}`, "6")], [item(`d${id}`, id, "6")], {
    status,
  });
const say = (blocks: ProposalBlock[], doubts: { resolved: boolean }[] = []) => {
  const { name, why } = stateText(t, proposalState({ blocks, doubts }));
  return `${name}. ${why}`;
};

describe("proposalState", () => {
  it("never says that a match without evaluation leaves nothing open", () => {
    expect(say([block("1", "sin_evaluar")])).toBe(
      "Con dudas abiertas. Queda por resolver: 1 equivalencia sin evaluar.",
    );
  });

  it("says in one sentence all that is open", () => {
    const one = block("1", "sin_evaluar");
    expect(
      say(
        [
          one,
          block("2", "sin_evaluar"),
          block("3", "condicional"),
          { ...block("4"), originItems: one.originItems },
        ],
        [{ resolved: false }, { resolved: true }],
      ),
    ).toBe(
      "Con dudas abiertas. Queda por resolver: 2 equivalencias sin evaluar, 1 equivalencia condicional, 1 duda apuntada y 1 asignatura de origen repetida.",
    );
  });

  it("only says what is evaluated, not that the proposal is complete", () => {
    expect(say([block("1")], [{ resolved: true }])).toBe(
      "Lo unido está evaluado. La equivalencia está evaluada y no hay dudas apuntadas.",
    );
    expect(say([block("1"), block("2")])).toContain(
      "Las 2 equivalencias están evaluadas",
    );
    expect(say([], [{ resolved: false }])).toBe(
      "Sin asignaturas unidas. Queda por resolver: 1 duda apuntada.",
    );
    expect(say([])).toBe(
      "Sin asignaturas unidas. No hay ninguna equivalencia.",
    );
  });

  it("promises nothing in any state", () => {
    const text = JSON.stringify([
      messages.StudentProposalState,
      messages.StudentProposalFrame,
      messages.StudentProposalChecks,
    ]);
    expect(text).not.toMatch(/\blista\b|\bfirmar|definitiva/i);
    expect(JSON.stringify(messages.StudentProposalState)).not.toMatch(
      /complet|cumple|lista/i,
    );
    expect(containsForbiddenAcademicStatusTerm(text)).toBe(false);
  });
});

describe("proposalTotal", () => {
  it("counts each course once and never guesses a credit", () => {
    const a = item("a", "A", "4.35");
    const b = item("b", "B", "1.1");
    expect(proposalTotal([a, b, a])).toEqual({ value: "5.45", system: "ECTS" });
    for (const other of [
      { ...a, creditsValue: "5" },
      { ...b, creditsSystem: "CFU" },
    ])
      expect(proposalTotal([a, other])).toBeNull();
    expect(proposalTotal([{ ...a, creditsSystem: "unknown" }])).toBeNull();
    expect(proposalTotal([])).toBeNull();
  });
});
