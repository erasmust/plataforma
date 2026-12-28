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

const sub = (candidates: string) => t("parcialSub", { candidates });

describe("headline of an analysis without automatic reading", () => {
  it("says there are no candidates instead of candidates for 0 credits", () => {
    expect(title("0")).toBe(
      "No hemos encontrado candidatas en Dresde para tus 30 créditos",
    );
    // Nothing was found, so there is nothing to see nor a rule to quote.
    expect(sub("0")).toBe(
      "No hubo lectura automática de las guías, así que puede haber opciones que no hemos visto. Puedes buscar tú una alternativa o mirar otro destino.",
    );
  });

  it("keeps the credits with candidates", () => {
    expect(title("18")).toBe(
      "En Dresde hay candidatas para 18 de 30 créditos, todavía sin evaluar",
    );
    expect(sub("18")).toBe(
      "No hubo lectura automática de las guías: ves parecidos de temario y las normas de tu centro con su cita, sin recomendación.",
    );
  });
});
