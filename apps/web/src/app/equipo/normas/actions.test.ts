import { type ActiveMembership, type Actor, getActor } from "@ea/identity";
import { type SaveRuleHooks, saveRule } from "@ea/institutions";
import { markRuleVersionPublished } from "@ea/memory";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveInstitutionRule } from "./actions.ts";

vi.mock("@ea/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ea/identity")>()),
  getActor: vi.fn(),
}));
vi.mock("@ea/institutions", () => ({ saveRule: vi.fn() }));
vi.mock("@ea/memory", () => ({ markRuleVersionPublished: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  forbidden: () => {
    throw new Error("forbidden");
  },
}));

const previousRuleId = "126ab4a0-0859-4ad0-b6d6-0d74047a9751";
const newRuleId = "126ab4a0-0859-4ad0-b6d6-0d74047a9752";
const team: ActiveMembership = {
  role: "team",
  scopeType: "global",
  scopeId: null,
  validFrom: new Date(0),
  validUntil: null,
  revokedAt: null,
};
const publisher = {
  kind: "user",
  userId: "synthetic-publisher",
  mfaEnabled: true,
  memberships: [team],
} satisfies Actor;

function ruleForm(validFrom = "2026-12-12") {
  const form = new FormData();
  form.set("params", "{}");
  form.set("validFrom", validFrom);
  form.set("status", "published");
  return form;
}

function publishVersion(validFrom: string) {
  const event = {
    previousRuleId,
    newRuleId,
    actorUserId: publisher.userId,
    validFrom,
  };
  const tx = {} as Parameters<
    NonNullable<SaveRuleHooks["onRuleVersionPublished"]>
  >[1];
  vi.mocked(saveRule).mockImplementationOnce(
    async (_id, _input, _actor, hooks) => {
      if (!hooks?.onRuleVersionPublished)
        throw new Error("Missing rule publication hook");
      await hooks.onRuleVersionPublished(event, tx);
      return { ok: true, id: newRuleId };
    },
  );
  return tx;
}

describe("saveInstitutionRule", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T00:05:00Z"));
    vi.mocked(getActor).mockResolvedValue(publisher);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    [{ kind: "visitor" }, "redirect:/entrar?siguiente=%2Fequipo%2Fnormas"],
    [
      { ...publisher, memberships: [{ ...team, role: "student" }] },
      "forbidden",
    ],
    [{ ...publisher, memberships: [] }, "forbidden"],
    [
      {
        ...publisher,
        memberships: [
          { ...team, scopeType: "institution", scopeId: "synthetic-issuer" },
        ],
      },
      "forbidden",
    ],
    [
      { ...publisher, mfaEnabled: false },
      "redirect:/cuenta/seguridad?motivo=equipo",
    ],
  ] satisfies [Actor, string][])(
    "checks central authorization before publishing (%#)",
    async (actor, error) => {
      vi.mocked(getActor).mockResolvedValueOnce(actor);
      await expect(
        saveInstitutionRule(previousRuleId, null, ruleForm()),
      ).rejects.toThrow(error);
      expect(saveRule).not.toHaveBeenCalled();
      expect(markRuleVersionPublished).not.toHaveBeenCalled();
    },
  );

  it("rejects malformed JSON before calling saveRule", async () => {
    const form = ruleForm();
    form.set("params", "{");
    await expect(
      saveInstitutionRule(previousRuleId, null, form),
    ).resolves.toEqual({ ok: false, error: "invalid" });
    expect(saveRule).not.toHaveBeenCalled();
    expect(markRuleVersionPublished).not.toHaveBeenCalled();
  });

  it("reserves the identifier of a new rule apart from its fields", async () => {
    vi.mocked(saveRule).mockResolvedValueOnce({ ok: false, error: "conflict" });
    const form = ruleForm();
    form.set("newId", newRuleId);
    await saveInstitutionRule(null, null, form);
    expect(saveRule).toHaveBeenCalledExactlyOnceWith(
      null,
      expect.not.objectContaining({ newId: expect.anything() }),
      publisher.userId,
      expect.anything(),
      newRuleId,
    );
  });

  it("returns validation errors from saveRule", async () => {
    vi.mocked(saveRule).mockResolvedValueOnce({ ok: false, error: "invalid" });
    await expect(
      saveInstitutionRule(previousRuleId, null, ruleForm("invalid")),
    ).resolves.toEqual({ ok: false, error: "invalid" });
    expect(markRuleVersionPublished).not.toHaveBeenCalled();
  });

  it.each(["2026-12-11", "2026-12-12"])(
    "invalidates a successor effective on %s using the publication transaction",
    async (validFrom) => {
      const tx = publishVersion(validFrom);
      await expect(
        saveInstitutionRule(previousRuleId, null, ruleForm("2026-12-13")),
      ).rejects.toThrow("redirect:/equipo/normas?guardado=1");
      expect(saveRule).toHaveBeenCalledExactlyOnceWith(
        previousRuleId,
        { params: {}, validFrom: "2026-12-13", status: "published" },
        publisher.userId,
        { onRuleVersionPublished: expect.any(Function) },
        undefined,
      );
      expect(markRuleVersionPublished).toHaveBeenCalledExactlyOnceWith(
        { previousRuleId, newRuleId, actorUserId: publisher.userId },
        tx,
      );
      expect(vi.mocked(markRuleVersionPublished).mock.calls[0]?.[1]).toBe(tx);
    },
  );

  it("publishes a future successor without invalidating memory", async () => {
    publishVersion("2026-12-13");
    await expect(
      saveInstitutionRule(previousRuleId, null, ruleForm("2026-12-11")),
    ).rejects.toThrow("redirect:/equipo/normas?guardado=1");
    expect(markRuleVersionPublished).not.toHaveBeenCalled();
  });

  it("propagates the invalidation failure to the publication caller", async () => {
    publishVersion("2026-12-12");
    const failure = new Error("Synthetic invalidation failure");
    vi.mocked(markRuleVersionPublished).mockRejectedValueOnce(failure);
    await expect(
      saveInstitutionRule(previousRuleId, null, ruleForm()),
    ).rejects.toBe(failure);
  });
});
