import { expect, it } from "vitest";
import { spoken } from "./spoken";

it("says the rows of an answer, not only what opens them", () => {
  expect(
    spoken({
      intent: "deadlines",
      text: ["Este es el próximo plazo:"],
      rows: [
        { label: "Learning Agreement", value: "13 dic", note: "En 9 días" },
        { label: "Redes I", status: "condicional", word: "Condicional" },
      ],
      choices: [{ label: "¿Qué hago ahora?", ask: { intent: "next" } }],
    }),
  ).toBe(
    "Este es el próximo plazo: Learning Agreement, 13 dic, En 9 días. Redes I, Condicional.",
  );
});

it("says what a question back offers", () => {
  expect(
    spoken({
      intent: "fit",
      text: ["¿Te refieres a…?"],
      choices: [{ label: "Bolonia", ask: { intent: "fit" } }],
    }),
  ).toBe("¿Te refieres a…? Bolonia.");
});

it("says first what it has understood", () => {
  expect(
    spoken({
      intent: "fit",
      about: { label: "Redes I · Bolonia", change: [] },
      text: ["Es condicional."],
    }),
  ).toBe("Redes I · Bolonia. Es condicional.");
});
