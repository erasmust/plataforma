import { describe, it } from "vitest";
import { expectPiiBlocked, guide } from "./ai-input-fixtures.ts";

describe("ai-port Unicode and Spanish accent normalization regressions (I2-02a)", () => {
  it.each([
    "teléfono",
    "Teléfono",
    "TELÉFONO",
    "correo electrónico",
    "Correo Electrónico",
    "Correo-Electrónico",
    "móvil",
    "Móvil",
    "dirección",
    "Dirección",
    "expediente académico",
    "Expediente Académico",
  ])(
    "rejects NFC accented metadata key %s in generateStructured",
    async (key) => {
      await expectPiiBlocked(
        { metadata: { [key]: "val-privado" } },
        "forbidden_field",
        `metadata.${key}`,
        "val-privado",
      );
    },
  );

  const nfdPhones = [
    ["NFD teléfono", "Teléfono: 000000000".normalize("NFD")],
    ["NFD TELÉFONO", "TELÉFONO: 000000000".normalize("NFD")],
    ["NFD móvil", "Móvil: 000000000".normalize("NFD")],
    ["NFD MÓVIL", "MÓVIL: 000000000".normalize("NFD")],
  ] as const;

  it.each(nfdPhones)(
    "rejects %s in generateStructured",
    async (_lbl, sample) => {
      await expectPiiBlocked(
        { documents: [guide(sample)] },
        "phone",
        "documents[0].content",
        "000000000",
      );
    },
  );

  it.each(nfdPhones)("rejects %s in embedTexts", async (_lbl, sample) => {
    await expectPiiBlocked([sample], "phone", "texts[0]", "000000000");
  });
});
