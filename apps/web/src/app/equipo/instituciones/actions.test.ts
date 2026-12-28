import { type ActiveMembership, type Actor, getActor } from "@ea/identity";
import { saveEntry } from "@ea/institutions";
import { revalidatePath } from "next/cache";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveInstitutionEntry } from "./actions.ts";
import { buildEntryInput } from "./form-payload.ts";

vi.mock("@ea/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ea/identity")>()),
  getActor: vi.fn(),
}));
vi.mock("@ea/institutions", () => ({ saveEntry: vi.fn() }));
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

const degreeId = "30c5aeb0-bb67-4c94-b3ad-8c82ced87601";
const previousPlanId = "30c5aeb0-bb67-4c94-b3ad-8c82ced87602";
const savedPlanId = "30c5aeb0-bb67-4c94-b3ad-8c82ced87603";
const institutionId = "30c5aeb0-bb67-4c94-b3ad-8c82ced87604";
const sourceUrl = "https://example.test/plan-841";
const dateQuote = "Plan 841 vigente desde el 2026-09-01.";
const yearQuote = "Plan 841 acreditado para el curso 2026/27.";

const team: ActiveMembership = {
  role: "team",
  scopeType: "global",
  scopeId: null,
  validFrom: new Date(0),
  validUntil: null,
  revokedAt: null,
};
const curator = {
  kind: "user",
  userId: "synthetic-curator",
  mfaEnabled: true,
  memberships: [team],
} satisfies Actor;

function studyPlanForm(entries: Record<string, string | null | undefined>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    if (value !== null && value !== undefined) form.set(key, value);
  }
  return form;
}

describe("saveInstitutionEntry", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getActor).mockResolvedValue(curator);
  });

  it.each([
    [
      { kind: "visitor" },
      "redirect:/entrar?siguiente=%2Fequipo%2Finstituciones",
    ],
    [{ ...curator, memberships: [{ ...team, role: "student" }] }, "forbidden"],
    [{ ...curator, memberships: [] }, "forbidden"],
    [
      {
        ...curator,
        memberships: [
          { ...team, scopeType: "institution", scopeId: institutionId },
        ],
      },
      "forbidden",
    ],
    [
      { ...curator, mfaEnabled: false },
      "redirect:/cuenta/seguridad?motivo=equipo",
    ],
  ] satisfies [Actor, string][])(
    "checks central authorization before saving (%#)",
    async (actor, error) => {
      vi.mocked(getActor).mockResolvedValueOnce(actor);
      const form = studyPlanForm({
        degreeId,
        code: "841",
        validAcademicYear: "2026-27",
        sourceUrl,
        sourceQuote: yearQuote,
      });
      await expect(
        saveInstitutionEntry("studyPlan", null, null, form),
      ).rejects.toThrow(error);
      expect(saveEntry).not.toHaveBeenCalled();
    },
  );

  it("submits exact-date studyPlan omitting blank validUntil and absent validAcademicYear", async () => {
    vi.mocked(saveEntry).mockResolvedValueOnce({ ok: true, id: savedPlanId });
    const form = studyPlanForm({
      degreeId,
      code: "841",
      validityPrecision: "dates",
      validFrom: "2026-09-01",
      validUntil: "   ",
      sourceUrl,
      sourceQuote: dateQuote,
    });

    await expect(
      saveInstitutionEntry("studyPlan", null, null, form),
    ).rejects.toThrow("redirect:/equipo/instituciones/planes?guardado=1");

    expect(saveEntry).toHaveBeenCalledExactlyOnceWith(
      "studyPlan",
      null,
      {
        degreeId,
        code: "841",
        validFrom: "2026-09-01",
        sourceUrl,
        sourceQuote: dateQuote,
      },
      curator.userId,
      { expectedRevision: undefined },
    );
  });

  it("forwards the marker of the record that was read and refreshes the list", async () => {
    vi.mocked(saveEntry).mockResolvedValueOnce({
      ok: false,
      error: "conflict",
    });
    const form = studyPlanForm({ institutionId, name: "Centro ficticio" });
    form.set("expectedRevision", "synthetic-marker");
    await expect(
      saveInstitutionEntry("centre", previousPlanId, null, form),
    ).resolves.toEqual({ ok: false, error: "conflict" });
    expect(saveEntry).toHaveBeenCalledExactlyOnceWith(
      "centre",
      previousPlanId,
      expect.not.objectContaining({ expectedRevision: expect.anything() }),
      curator.userId,
      { expectedRevision: "synthetic-marker" },
    );
    expect(revalidatePath).not.toHaveBeenCalled();

    vi.mocked(saveEntry).mockResolvedValueOnce({ ok: true, id: savedPlanId });
    await expect(
      saveInstitutionEntry("centre", previousPlanId, null, form),
    ).rejects.toThrow("redirect:/equipo/instituciones/centros?guardado=1");
    expect(revalidatePath).toHaveBeenCalledExactlyOnceWith(
      "/equipo/instituciones/centros",
    );
  });

  it("forwards the identifier reserved for a new record", async () => {
    vi.mocked(saveEntry).mockResolvedValueOnce({ ok: true, id: savedPlanId });
    const form = studyPlanForm({ institutionId, name: "Centro ficticio" });
    form.set("newId", savedPlanId);
    await expect(
      saveInstitutionEntry("centre", null, null, form),
    ).rejects.toThrow("redirect:");
    expect(saveEntry).toHaveBeenCalledExactlyOnceWith(
      "centre",
      null,
      expect.not.objectContaining({ newId: expect.anything() }),
      curator.userId,
      { expectedRevision: undefined, newId: savedPlanId },
    );
  });

  it("submits bounded exact-date studyPlan preserving both dates", async () => {
    vi.mocked(saveEntry).mockResolvedValueOnce({ ok: true, id: savedPlanId });
    const form = studyPlanForm({
      degreeId,
      code: "841",
      validityPrecision: "dates",
      validFrom: "2026-09-01",
      validUntil: "2027-08-31",
      validAcademicYear: "",
      sourceUrl,
      sourceQuote: dateQuote,
    });

    await expect(
      saveInstitutionEntry("studyPlan", previousPlanId, null, form),
    ).rejects.toThrow("redirect:/equipo/instituciones/planes?guardado=1");

    expect(saveEntry).toHaveBeenCalledExactlyOnceWith(
      "studyPlan",
      previousPlanId,
      {
        degreeId,
        code: "841",
        validFrom: "2026-09-01",
        validUntil: "2027-08-31",
        sourceUrl,
        sourceQuote: dateQuote,
      },
      curator.userId,
      { expectedRevision: undefined },
    );
  });

  it("submits academic-year studyPlan omitting absent or blank incompatible date fields", async () => {
    vi.mocked(saveEntry).mockResolvedValueOnce({ ok: true, id: savedPlanId });
    const form = studyPlanForm({
      degreeId,
      code: "841",
      validityPrecision: "academicYear",
      validFrom: "",
      validUntil: "  ",
      validAcademicYear: "2026-27",
      sourceUrl,
      sourceQuote: yearQuote,
    });

    await expect(
      saveInstitutionEntry("studyPlan", previousPlanId, null, form),
    ).rejects.toThrow("redirect:/equipo/instituciones/planes?guardado=1");

    expect(saveEntry).toHaveBeenCalledExactlyOnceWith(
      "studyPlan",
      previousPlanId,
      {
        degreeId,
        code: "841",
        validAcademicYear: "2026-27",
        sourceUrl,
        sourceQuote: yearQuote,
      },
      curator.userId,
      { expectedRevision: undefined },
    );
  });

  it.each([
    {
      label: "validFrom and validAcademicYear under dates radio",
      fields: {
        validityPrecision: "dates",
        validFrom: "2026-09-01",
        validAcademicYear: "2026-27",
      },
      expectedValidity: {
        validFrom: "2026-09-01",
        validAcademicYear: "2026-27",
      },
    },
    {
      label: "validFrom and validAcademicYear under academicYear radio",
      fields: {
        validityPrecision: "academicYear",
        validFrom: "2026-09-01",
        validAcademicYear: "2026-27",
      },
      expectedValidity: {
        validFrom: "2026-09-01",
        validAcademicYear: "2026-27",
      },
    },
    {
      label: "validUntil and validAcademicYear with blank validFrom",
      fields: {
        validityPrecision: "academicYear",
        validFrom: "",
        validUntil: "2027-08-31",
        validAcademicYear: "2026-27",
      },
      expectedValidity: {
        validUntil: "2027-08-31",
        validAcademicYear: "2026-27",
      },
    },
    {
      label: "invisible unicode character in validFrom with validAcademicYear",
      fields: {
        validityPrecision: "academicYear",
        validFrom: "\u200B",
        validAcademicYear: "2026-27",
      },
      expectedValidity: {
        validFrom: "\u200B",
        validAcademicYear: "2026-27",
      },
    },
    {
      label: "BOM in validFrom with validAcademicYear",
      fields: {
        validityPrecision: "academicYear",
        validFrom: "\uFEFF",
        validAcademicYear: "2026-27",
      },
      expectedValidity: {
        validFrom: "\uFEFF",
        validAcademicYear: "2026-27",
      },
    },
    {
      label: "NBSP in validFrom with validAcademicYear",
      fields: {
        validityPrecision: "academicYear",
        validFrom: "\u00A0",
        validAcademicYear: "2026-27",
      },
      expectedValidity: {
        validFrom: "\u00A0",
        validAcademicYear: "2026-27",
      },
    },
    {
      label: "LS in validUntil with validAcademicYear",
      fields: {
        validityPrecision: "academicYear",
        validUntil: "\u2028",
        validAcademicYear: "2026-27",
      },
      expectedValidity: {
        validUntil: "\u2028",
        validAcademicYear: "2026-27",
      },
    },
    {
      label: "PS in validUntil with validAcademicYear",
      fields: {
        validityPrecision: "academicYear",
        validUntil: "\u2029",
        validAcademicYear: "2026-27",
      },
      expectedValidity: {
        validUntil: "\u2029",
        validAcademicYear: "2026-27",
      },
    },
    {
      label: "VT in validAcademicYear with validFrom",
      fields: {
        validityPrecision: "dates",
        validFrom: "2026-09-01",
        validAcademicYear: "\u000B",
      },
      expectedValidity: {
        validFrom: "2026-09-01",
        validAcademicYear: "\u000B",
      },
    },
    {
      label: "FF in validAcademicYear with validFrom",
      fields: {
        validityPrecision: "dates",
        validFrom: "2026-09-01",
        validAcademicYear: "\u000C",
      },
      expectedValidity: {
        validFrom: "2026-09-01",
        validAcademicYear: "\u000C",
      },
    },
    {
      label: "ideographic space in validFrom with validAcademicYear",
      fields: {
        validityPrecision: "academicYear",
        validFrom: "\u3000",
        validAcademicYear: "2026-27",
      },
      expectedValidity: {
        validFrom: "\u3000",
        validAcademicYear: "2026-27",
      },
    },
  ])(
    "does not silence manipulated mixed precision ($label) so server rejects it",
    async ({ fields, expectedValidity }) => {
      vi.mocked(saveEntry).mockResolvedValueOnce({
        ok: false,
        error: "invalid",
      });
      const form = studyPlanForm({
        degreeId,
        code: "841",
        sourceUrl,
        sourceQuote: yearQuote,
        ...fields,
      });

      await expect(
        saveInstitutionEntry("studyPlan", null, null, form),
      ).resolves.toEqual({ ok: false, error: "invalid" });

      expect(saveEntry).toHaveBeenCalledExactlyOnceWith(
        "studyPlan",
        null,
        {
          degreeId,
          code: "841",
          sourceUrl,
          sourceQuote: yearQuote,
          ...expectedValidity,
        },
        curator.userId,
        { expectedRevision: undefined },
      );
    },
  );

  it.each([
    ["validFrom", ["", "2026-09-01"]],
    ["validFrom", ["2026-09-01", "2026-10-01"]],
    ["validUntil", ["2027-06-30", "2027-08-31"]],
    ["validAcademicYear", ["2026-27", "2027-28"]],
    ["validAcademicYear", ["", "2026-27"]],
    ["code", ["841", "772"]],
  ] as const)(
    "rejects duplicate %s entries before calling saveEntry (%#)",
    async (key, values) => {
      const form = studyPlanForm({
        degreeId,
        code: "841",
        validAcademicYear: "2026-27",
        sourceUrl,
        sourceQuote: yearQuote,
      });
      form.delete(key);
      for (const value of values) form.append(key, value);

      await expect(
        saveInstitutionEntry("studyPlan", null, null, form),
      ).resolves.toEqual({ ok: false, error: "invalid" });
      expect(saveEntry).not.toHaveBeenCalled();
    },
  );

  it("rejects non-string File entries in studyPlan validity fields", async () => {
    const form = studyPlanForm({
      degreeId,
      code: "841",
      sourceUrl,
      sourceQuote: yearQuote,
    });
    form.set("validAcademicYear", new File(["2026-27"], "year.txt"));

    await expect(
      saveInstitutionEntry("studyPlan", null, null, form),
    ).resolves.toEqual({ ok: false, error: "invalid" });
    expect(saveEntry).not.toHaveBeenCalled();
  });

  it("forwards invalid domain payloads and returns saveEntry error", async () => {
    vi.mocked(saveEntry).mockResolvedValueOnce({ ok: false, error: "invalid" });
    const form = studyPlanForm({
      degreeId,
      code: "841",
      validAcademicYear: "2026-28",
      sourceUrl,
      sourceQuote: "Cita sin código ni curso.",
    });

    await expect(
      saveInstitutionEntry("studyPlan", null, null, form),
    ).resolves.toEqual({ ok: false, error: "invalid" });
    expect(saveEntry).toHaveBeenCalledExactlyOnceWith(
      "studyPlan",
      null,
      {
        degreeId,
        code: "841",
        validAcademicYear: "2026-28",
        sourceUrl,
        sourceQuote: "Cita sin código ni curso.",
      },
      curator.userId,
      { expectedRevision: undefined },
    );
  });

  it("keeps vocabularyTerm independent of studyPlan validity changes", async () => {
    vi.mocked(saveEntry).mockResolvedValueOnce({ ok: true, id: savedPlanId });
    const form = studyPlanForm({
      institutionId,
      key: "TERM-1",
      label: "Término ficticio",
      scope: "Movilidad",
      validFrom: "2026-09-01",
      validUntil: "",
      validAcademicYear: "2026-27",
      sourceUrl,
      sourceQuote: "Cita de vocabulario.",
    });

    await expect(
      saveInstitutionEntry("vocabularyTerm", null, null, form),
    ).rejects.toThrow("redirect:/equipo/instituciones/vocabulario?guardado=1");

    expect(saveEntry).toHaveBeenCalledExactlyOnceWith(
      "vocabularyTerm",
      null,
      {
        institutionId,
        key: "TERM-1",
        label: "Término ficticio",
        scope: "Movilidad",
        validFrom: "2026-09-01",
        validUntil: "",
        sourceUrl,
        sourceQuote: "Cita de vocabulario.",
      },
      curator.userId,
      { expectedRevision: undefined },
    );
  });

  it("omits only ASCII-blank validity keys when none are provided on studyPlan", () => {
    const form = studyPlanForm({
      degreeId,
      code: "841",
      validFrom: "",
      validUntil: "\t\r\n",
      validAcademicYear: "   ",
      sourceUrl,
      sourceQuote: yearQuote,
    });
    expect(buildEntryInput("studyPlan", form)).toEqual({
      ok: true,
      input: {
        degreeId,
        code: "841",
        sourceUrl,
        sourceQuote: yearQuote,
      },
    });
  });

  it.each([
    ["BOM", "\uFEFF"],
    ["padded BOM", " \uFEFF "],
    ["NBSP", "\u00A0"],
    ["LS", "\u2028"],
    ["PS", "\u2029"],
    ["VT", "\u000B"],
    ["FF", "\u000C"],
    ["ideographic space", "\u3000"],
  ] as const)(
    "preserves %s in studyPlan validity fields without silent omission",
    (_label, rawValue) => {
      for (const field of [
        "validFrom",
        "validUntil",
        "validAcademicYear",
      ] as const) {
        const form = studyPlanForm({
          degreeId,
          code: "841",
          [field]: rawValue,
          sourceUrl,
          sourceQuote: yearQuote,
        });
        expect(buildEntryInput("studyPlan", form)).toEqual({
          ok: true,
          input: {
            degreeId,
            code: "841",
            [field]: rawValue,
            sourceUrl,
            sourceQuote: yearQuote,
          },
        });
      }
    },
  );
});
