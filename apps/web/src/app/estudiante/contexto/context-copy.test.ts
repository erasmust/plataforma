import { containsForbiddenAcademicStatusTerm } from "@ea/mobility";
import { describe, expect, it } from "vitest";
import es from "../../../../messages/es.json";

describe("StudentContext and onboarding i18n copy (I2-08, M6-12)", () => {
  it("contains zero forbidden academic endorsement terms", () => {
    for (const [namespace, entries] of Object.entries({
      StudentContext: es.StudentContext,
      StudentHomeOnboarding: es.StudentHomeOnboarding,
    })) {
      for (const [key, value] of Object.entries(entries)) {
        expect(
          containsForbiddenAcademicStatusTerm(value),
          `${namespace}.${key} must not contain forbidden academic terms`,
        ).toBe(false);
      }
    }
  });

  it("preserves the full privacy notice about uploads, data use, and deletion", () => {
    expect(es.StudentContext.privacyBody).toBe(
      "No subas expedientes ni notas. Solo guardamos tu selección académica para filtrar y comparar destinos, " +
        "y puedes borrarla en cualquier momento.",
    );
  });
});
