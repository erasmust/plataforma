import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../messages/es.json";

const t = createTranslator({
  locale: "es",
  messages,
  namespace: "StudentHomeHeadline",
});
const title = (notEvaluated: string) =>
  t.markup("parcial", {
    destination: "Dresde",
    notEvaluated,
    total: "30",
    num: (chunks) => chunks,
    dest: (chunks) => chunks,
  });

describe("headline of an analysis without automatic reading", () => {
  it("says there are no candidates instead of candidates for 0 credits", () => {
    expect(title("0")).toBe(
      "No hemos encontrado candidatas en Dresde para tus 30 créditos",
    );
  });

  it("keeps the credits with candidates", () => {
    expect(title("18")).toBe(
      "En Dresde hay candidatas para 18 de 30 créditos, todavía sin evaluar",
    );
  });
});
