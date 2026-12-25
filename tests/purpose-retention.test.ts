import { describe, expect, it } from "vitest";
import { type Policy, simulate } from "./fixtures/purpose-retention.ts";

const draft = { kind: "draft", createdAt: 100 } as const;
const policy = {
  draft: { comparison: 5, continuity: 12 },
  original: { comparison: 3 },
} satisfies Policy;
const comparison = { purpose: "comparison", justifiedUntil: 130 } as const;
const continuity = { purpose: "continuity", justifiedUntil: 109 } as const;

describe("S-17 · conservación sintética por finalidad", () => {
  it("retira cada uso al vencer y borra los bytes una sola vez al terminar el último", () => {
    const data = simulate(draft, policy, [continuity, comparison]);
    expect(data.read("comparison", 104)).toBe("synthetic payload");
    expect(data.read("comparison", 105)).toBeUndefined();
    expect(data.read("continuity", 108)).toBe("synthetic payload");
    expect(data.stored()).toBe(true);
    expect(data.sweep(109)).toBe(true);
    expect(data.stored()).toBe(false);
    expect(data.read("continuity", 109)).toBeUndefined();
    expect(data.sweep(109)).toBe(false);
    expect(data.sweep(110, [comparison])).toBe(false);
    expect(data.stored()).toBe(false);
  });

  it("sustituye la finalidad sin reiniciar el plazo ni resucitar datos vencidos", () => {
    const data = simulate(draft, policy, [continuity]);
    expect(data.sweep(104, [comparison])).toBe(false);
    expect(data.read("continuity", 104)).toBeUndefined();
    expect(data.read("comparison", 104)).toBeDefined();
    expect(data.sweep(105, [continuity])).toBe(true);
    expect(data.stored()).toBe(false);
    expect(() => data.read("comparison", 104)).toThrow(RangeError);
  });

  it("borra si falta o se revoca la finalidad", () => {
    expect(simulate(draft, policy, []).sweep(100)).toBe(true);
    expect(simulate(draft, policy, [comparison]).sweep(101, [])).toBe(true);
  });

  it("no hereda reglas de otro tipo ni de otra finalidad", () => {
    const original = { kind: "original", createdAt: 100 } as const;
    expect(simulate(original, policy, [continuity]).sweep(100)).toBe(true);
    expect(simulate(draft, {}, [comparison]).sweep(100)).toBe(true);
    const data = simulate(original, policy, [comparison]);
    expect(data.read("comparison", 102)).toBeDefined();
    expect(data.sweep(103)).toBe(true);
  });

  it.each([0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])(
    "descarta la duración defectuosa %s sin perder otro uso válido",
    (duration) => {
      const invalid = { draft: { comparison: duration, continuity: 12 } };
      const data = simulate(draft, invalid, [comparison, continuity]);
      expect(data.read("comparison", 100)).toBeUndefined();
      expect(data.read("continuity", 100)).toBeDefined();
      expect(data.sweep(109)).toBe(true);
      expect(simulate(draft, invalid, [comparison]).sweep(100)).toBe(true);
    },
  );

  const day = 86_400_000;
  const createdAt = 1234;
  it.each([
    { decision: undefined, reviewDay: 0, days: 90 },
    { decision: "in_review", reviewDay: 10, days: 90 },
    { decision: "published", reviewDay: 10, days: 40 },
    { decision: "rejected", reviewDay: 10, days: 40 },
    { decision: "published", reviewDay: 80, days: 90 },
  ] as const)(
    "D18 limita ambos usos de originales ($decision, $days)",
    ({ decision, reviewDay, days }) => {
      const at = createdAt + reviewDay * day;
      const beyond = 91 * day;
      const data = simulate(
        {
          kind: "original",
          createdAt,
          ...(decision ? { review: { decision, at } } : {}),
        },
        { original: { comparison: beyond, continuity: beyond } },
        [
          { purpose: "comparison", justifiedUntil: createdAt + beyond },
          { purpose: "continuity", justifiedUntil: createdAt + beyond },
        ],
      );
      const limit = createdAt + days * day;
      expect(data.read("comparison", limit - 1)).toBeDefined();
      expect(data.read("continuity", limit - 1)).toBeDefined();
      expect(data.sweep(limit)).toBe(true);
      expect(data.stored()).toBe(false);
      expect(data.sweep(limit + 1)).toBe(false);
    },
  );
});
