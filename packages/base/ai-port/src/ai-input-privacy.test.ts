import { describe, expect, it, vi } from "vitest";
import {
  createPrivacyPort,
  expectPiiBlocked,
  guide,
  makeInput,
  type OkInput,
} from "./ai-input-fixtures.ts";
import type { AiPiiViolationKind } from "./pii-guard.ts";

describe("ai-port input privacy controls (I2-02a)", () => {
  it("allows clean Spanish academic inputs on both paths without storing text in runs", async () => {
    const { adapter, store, port } = createPrivacyPort();
    const texts = [
      "Diseño de algoritmos y evaluación (4,5 ECTS, 2026-27).",
      "Evaluación académica en español (6,0 ECTS).".normalize("NFD"),
    ];
    expect((await port.generateStructured(makeInput())).ok).toBe(true);
    expect(
      (
        await port.embedTexts({
          model: "fake-embed-v1",
          schemaVersion: "v1",
          texts,
        })
      ).ok,
    ).toBe(true);
    expect(adapter.callCount).toBe(2);
    expect(store.runs).toHaveLength(2);
    expect(store.cache.size).toBe(2);
    const ledger = JSON.stringify(store.runs);
    expect(ledger).not.toContain("Grado Ficticio");
    expect(ledger).not.toContain("Programación");
    for (const text of texts) {
      expect(ledger.normalize("NFC")).not.toContain(text.normalize("NFC"));
    }
  });

  it("allows canonical 00-prefixed UUIDs on both paths while rejecting adjacent PII", async () => {
    const [u1, u2, u3] = [
      "00123456-71ea-4139-ae6c-271f778d3d0c",
      "34454502-71E6-482F-8D83-005840701234",
      "00123456-0012-4012-8012-005840701234",
    ];
    const { port } = createPrivacyPort();
    const doc = guide(`Ref ${u3} y ${u1}-v1.`, {
      label: `ORIG-${u1}`,
      sourceId: u2,
    });
    const gen = await port.generateStructured(
      makeInput({
        schemaVersion: `s-${u1}`,
        documents: [doc],
        metadata: { id: `${u2}-v1` },
      }),
    );
    const emb = await port.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: `e-${u2}`,
      texts: [`ORIG-${u1}`, `Ref ${u3} ${u2}-v1`],
    });
    expect(gen.ok && emb.ok).toBe(true);

    const bad = guide(`Ref ${u3} +999 000 000 000`, {
      label: `ORIG-${u1}`,
      sourceId: u2,
    });
    await expectPiiBlocked(
      { documents: [bad] },
      "phone",
      "documents[0].content",
      "000 000 000",
    );
    await expectPiiBlocked(
      [`ORIG-${u1} a@example.test`],
      "email",
      "texts[0]",
      "a@example.test",
    );
  });

  // Unaccented Spanish keys already live in FORBIDDEN_NORMALIZED_KEYS; NFD forms match after stripping marks.
  it.each<[string, string | number | boolean]>([
    ["CORREO ELECTRONICO", "val-privado"],
    ["Correo-Electronico", "val-privado"],
    ["Fecha.Nacimiento", "2001-01-01"],
    ["Datos Personales", true],
    ["Nombre Completo", "val-privado"],
    ["Tel.", "val-privado"],
    ["Client IP", "198.51.100.10"],
    ["Coordinator:Email", "val-privado"],
    ["Expediente/Academico", "val-privado"],
    ["User-Id", 1001],
    ["teléfono".normalize("NFD"), "val-privado"],
    ["correo electrónico".normalize("NFD"), "val-privado"],
    ["móvil".normalize("NFD"), "val-privado"],
    ["dirección".normalize("NFD"), "val-privado"],
    ["expediente académico".normalize("NFD"), "val-privado"],
  ])("rejects normalized or NFD personal metadata key %s", async (key, val) => {
    await expectPiiBlocked(
      { metadata: { [key]: val } },
      "forbidden_field",
      `metadata.${key}`,
      String(val),
    );
  });

  it.each<[string, OkInput | string[], string]>([
    [
      "systemInstruction",
      { systemInstruction: "Ver «a@example.test»." },
      "a@example.test",
    ],
    [
      "taskInstruction",
      { taskInstruction: "¿UNO@EXAMPLE.TEST?" },
      "UNO@EXAMPLE.TEST",
    ],
    [
      "documents[0].label",
      { documents: [guide("T.", { label: "a+tag@example.test" })] },
      "a+tag@example.test",
    ],
    [
      "documents[0].sourceId",
      { documents: [guide("T.", { sourceId: "MAILTO:a@example.test" })] },
      "a@example.test",
    ],
    [
      "documents[0].content",
      { documents: [guide("Ref:\u00A0demo@example.test\u00A0.")] },
      "demo@example.test",
    ],
    [
      "outputSchemaDescription",
      { outputSchemaDescription: "red@example.test" },
      "red@example.test",
    ],
    [
      "metadata.observación",
      { metadata: { observación: "nota@example.test" } },
      "nota@example.test",
    ],
    ["texts[0]", ["«a@example.test»"], "a@example.test"],
    [
      "texts[1]",
      ["Limpio.", "MAILTO:avisos@example.test"],
      "avisos@example.test",
    ],
    ["texts[0]", ["Ref:\u00A0a+tag@example.test\u00A0."], "a+tag@example.test"],
  ])(
    "rejects reserved example.test email at %s",
    async (path, input, secret) => {
      await expectPiiBlocked(input, "email", path, secret);
    },
  );

  it.each<[string, AiPiiViolationKind, string]>([
    ["+999\u00A0000\u00A0000\u00A0000", "phone", "000\u00A0000\u00A0000"],
    ["600\u00A0000\u00A0000", "phone", "600\u00A0000\u00A0000"],
    ["Teléfono: 000000000", "phone", "000000000"],
    ["TELÉFONO: 000000000", "phone", "000000000"],
    ["Móvil: 000000000", "phone", "000000000"],
    ["MÓVIL: 000000000", "phone", "000000000"],
    ["00000000\u00A0T", "national_id", "00000000\u00A0T"],
  ])("rejects Unicode form %s on both paths", async (sample, kind, secret) => {
    await expectPiiBlocked(
      { documents: [guide(sample)] },
      kind,
      "documents[0].content",
      secret,
    );
    await expectPiiBlocked([sample], kind, "texts[0]", secret);
  });

  it("rejects a grouped phone in embedding text before estimation or storage with a populated cache", async () => {
    const { adapter, store, port } = createPrivacyPort();
    const estimate = vi.spyOn(adapter, "estimateEmbedMaxCostMicroEur");
    const prepare = vi.spyOn(store, "prepareOperation");
    const settle = vi.spyOn(store, "settleReservation");
    const embed = (text: string) =>
      port.embedTexts({
        model: "fake-embed-v1",
        schemaVersion: "v1",
        texts: [text],
      });
    const expectOnlyCleanOperation = () => {
      expect(estimate).toHaveBeenCalledOnce();
      expect(prepare).toHaveBeenCalledOnce();
      expect(adapter.callCount).toBe(1);
      expect(settle).toHaveBeenCalledOnce();
      expect(store.runs).toHaveLength(1);
      expect(store.reservations).toHaveLength(1);
      expect(store.settlements.size).toBe(1);
      expect(store.reconciliations.size).toBe(0);
      expect(store.cache.size).toBe(1);
    };

    const text = "Grafos, caminos y árboles.";
    await expect(embed(text)).resolves.toMatchObject({
      ok: true,
      cacheHit: false,
    });
    expectOnlyCleanOperation();

    const contact = "00999 (000) 0";
    await expect(
      embed(`${text} Contacto ficticio: ${contact}`),
    ).rejects.toMatchObject({
      code: "AI_PII_DETECTED",
      violations: [{ kind: "phone", path: "embeddings.texts[0]" }],
      message: expect.not.stringContaining(contact),
    });
    expectOnlyCleanOperation();

    await expect(embed(text)).resolves.toMatchObject({
      ok: true,
      cacheHit: true,
    });
    expect(adapter.callCount).toBe(1);
    expect(store.reservations).toHaveLength(1);
  });

  it("rejects PII before writing disabled runs when AI_ENABLED=false", async () => {
    await expectPiiBlocked(
      { metadata: { "Correo-Electronico": "val" } },
      "forbidden_field",
      "metadata.Correo-Electronico",
      "val",
      false,
    );
    await expectPiiBlocked(
      ["nota@example.test"],
      "email",
      "texts[0]",
      "nota@example.test",
      false,
    );
  });

  it.each(["Tele\u0341fono", "Mo\u0341vil"])(
    "blocks canonically equivalent acute accents in %s on both paths",
    async (label) => {
      const sample = `${label}: 000000000`;
      await expectPiiBlocked(
        { documents: [guide(sample)] },
        "phone",
        "documents[0].content",
        "000000000",
      );
      await expectPiiBlocked([sample], "phone", "texts[0]", "000000000");
    },
  );

  it("normalizes only for detection without altering clean inputs, prompts or cache keys", async () => {
    const { adapter, store, port } = createPrivacyPort();
    const nfcContent = "Evaluación académica (6,0 ECTS).";
    const nfdContent = nfcContent.normalize("NFD");

    const genNfc = await port.generateStructured(
      makeInput({ documents: [guide(nfcContent)] }),
    );
    const genNfd = await port.generateStructured(
      makeInput({ documents: [guide(nfdContent)] }),
    );
    const embNfc = await port.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: "v1",
      texts: [nfcContent],
    });
    const embNfd = await port.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: "v1",
      texts: [nfdContent],
    });

    expect(genNfc.ok && genNfd.ok && embNfc.ok && embNfd.ok).toBe(true);
    expect(genNfc.inputHash).not.toBe(genNfd.inputHash);
    expect(embNfc.inputHash).not.toBe(embNfd.inputHash);
    expect(store.cache.size).toBe(4);
    expect(adapter.structuredCalls[0]?.prompt.userPayload).toContain(
      nfcContent,
    );
    expect(adapter.structuredCalls[1]?.prompt.userPayload).toContain(
      nfdContent,
    );
    expect(adapter.embedCalls[0]?.texts).toEqual([nfcContent]);
    expect(adapter.embedCalls[1]?.texts).toEqual([nfdContent]);
  });
});
