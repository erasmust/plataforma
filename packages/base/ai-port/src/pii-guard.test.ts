import { describe, expect, it } from "vitest";
import { AiPiiInputError, assertNoPiiInput, scanForPii } from "./pii-guard.ts";

describe("pii-guard", () => {
  it("allows clean academic guides, rules, credits, and course codes", () => {
    const cleanPayload = {
      model: "fake-v1",
      schemaVersion: "v1",
      documents: [
        {
          kind: "guide",
          label: "URJC 2034030 · Calidad del Software",
          sourceId: "550e8400-e29b-41d4-a716-446655440000",
          content:
            "Asignatura 2034030 (6.0 ECTS, 4,35 hp). Curso académico 2026-27, segundo semestre. Plan publicado en BOE-A-2026-5710 el 11/03/2026. Contenidos: pruebas unitarias, integración continua, métricas de calidad.",
        },
        {
          kind: "rule",
          label: "Normativa EPS §3.1.1",
          content:
            "Total de ECTS igual en origen y destino con desequilibrio máximo de 1 ECTS. Carga mínima de 2/3 del plan.",
        },
      ],
    };

    expect(scanForPii(cleanPayload)).toEqual([]);
    expect(() => assertNoPiiInput(cleanPayload)).not.toThrow();
  });

  it("rejects email addresses and mailto links without echoing the PII", () => {
    const secretEmail = "persona.ficticia@universidad.example.test";
    try {
      assertNoPiiInput({ text: `Contacto: ${secretEmail}` });
      expect.unreachable("should have thrown AiPiiInputError");
    } catch (error) {
      expect(error).toBeInstanceOf(AiPiiInputError);
      const piiError = error as AiPiiInputError;
      expect(piiError.code).toBe("AI_PII_DETECTED");
      expect(piiError.violations).toEqual([
        { kind: "email", path: "input.text" },
      ]);
      expect(piiError.message).not.toContain(secretEmail);
    }

    expect(scanForPii("Escribe a mailto:contacto@example.test")).toContainEqual(
      { kind: "email", path: "input" },
    );
  });

  it.each([
    ["international Spanish", "Llama al +34 612 345 678 para tutorías"],
    ["contiguous international", "Tel +34612345678"],
    ["00-prefixed international", "Contacto 0034 914 975 000"],
    ["grouped Spanish mobile", "Contacto en el 612 345 678"],
    ["hyphenated Spanish landline", "Secretaría 91-497-50-00"],
    ["labeled phone", "Teléfono: 914975000"],
    ["parenthesized area code", "Office (555) 123-4567"],
  ])("rejects %s phone numbers without leaking them", (_label, text) => {
    try {
      assertNoPiiInput({ content: text });
      expect.unreachable("should have thrown AiPiiInputError");
    } catch (error) {
      expect(error).toBeInstanceOf(AiPiiInputError);
      const piiError = error as AiPiiInputError;
      expect(piiError.violations).toContainEqual({
        kind: "phone",
        path: "input.content",
      });
      expect(piiError.message).not.toContain(text);
    }
  });

  it("does not read UUIDs as phone numbers, but still sees a phone next to one", () => {
    // Real ids that matched the "00"-prefixed international pattern.
    const ids = [
      "0012141f-71ea-4139-ae6c-271f778d3d0c",
      "34454502-71e6-482f-8d83-00584070b5b0",
      "24b83455-54d8-49b6-806c-0032711384e0",
    ];
    for (const id of ids) {
      expect(
        scanForPii({
          content: `editionId: ${id}\nfragment[${id}] (contents): x`,
        }),
      ).toEqual([]);
    }
    expect(
      scanForPii({ content: `fragment[${ids[0]}] Llama al +34 612 345 678` }),
    ).toContainEqual({ kind: "phone", path: "input.content" });
    expect(
      scanForPii({ content: `${ids[1]} 0034 914 975 000` }),
    ).toContainEqual({ kind: "phone", path: "input.content" });
  });

  it("rejects Spanish DNI and NIE identifiers", () => {
    expect(scanForPii({ note: "Titular 12345678Z" })).toContainEqual({
      kind: "national_id",
      path: "input.note",
    });
    expect(scanForPii({ note: "Documento X1234567L" })).toContainEqual({
      kind: "national_id",
      path: "input.note",
    });
  });

  it.each([
    "email",
    "correo_electronico",
    "userId",
    "user_id",
    "studentName",
    "phone",
    "telefono",
    "professor",
    "docente",
    "expediente",
  ])("rejects forbidden personal field name %s even nested", (fieldName) => {
    const payload = { nested: { [fieldName]: "valor-neutro" } };
    expect(() => assertNoPiiInput(payload)).toThrow(AiPiiInputError);
    expect(scanForPii(payload)).toContainEqual({
      kind: "forbidden_field",
      path: `input.nested.${fieldName}`,
    });
  });

  it("preserves original NFC/NFD key paths and previously rejected keys without NFKC widening", () => {
    const nfcKey = "teléfono";
    const nfdKey = nfcKey.normalize("NFD");
    const payload = { [nfcKey]: "valor-neutro", [nfdKey]: "valor-neutro" };

    expect(scanForPii(payload)).toEqual([
      { kind: "forbidden_field", path: `input.${nfcKey}` },
      { kind: "forbidden_field", path: `input.${nfdKey}` },
    ]);
    expect(Object.keys(payload)).toEqual([nfcKey, nfdKey]);

    // Previously rejected because stripping non-ASCII letters left "tel".
    expect(scanForPii({ telé: "valor-neutro" })).toEqual([
      { kind: "forbidden_field", path: "input.telé" },
    ]);

    // Compatibility forms (NFKC) stay outside canonical NFC/NFD normalization.
    expect(
      scanForPii({
        "\uFF45\uFF4D\uFF41\uFF49\uFF4C": "valor-neutro",
        "\u2121": "valor-neutro",
        "\uFB01rstname": "valor-neutro",
        content:
          "\u2121: 000000000 · Teléfono: \uFF10\uFF10\uFF10\uFF10\uFF10\uFF10\uFF10\uFF10\uFF10",
      }),
    ).toEqual([]);
  });

  it("detects NFD Spanish phone labels next to UUIDs while allowing clean NFD text", () => {
    const id = "0012141f-71ea-4139-ae6c-271f778d3d0c";
    expect(
      scanForPii({
        content: `Evaluación académica ${id}`.normalize("NFD"),
      }),
    ).toEqual([]);
    expect(
      scanForPii({
        content: `Ref ${id} ${"Teléfono: 000000000".normalize("NFD")}`,
      }),
    ).toContainEqual({ kind: "phone", path: "input.content" });
  });

  it.each([
    ["email with combining mark in TLD", "alfa@example.te\u0301st", "email"],
    [
      "national ID followed by combining caron",
      "00000000 T\u030c",
      "national_id",
    ],
    [
      "labeled phone preceded by Kelvin sign",
      "\u212amóvil: 000000000",
      "phone",
    ],
  ] as const)(
    "preserves raw %s detection without duplicating violations",
    (_label, sample, kind) => {
      expect(scanForPii(sample)).toEqual([{ kind, path: "input" }]);
    },
  );
});
