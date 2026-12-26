import { describe, expect, it } from "vitest";
import { unmatchedPeriod } from "./period";

describe("period of a guide", () => {
  it("leaves a known period to the shared wording", () => {
    for (const periodNormalized of ["S1", "S2", "anual"] as const)
      expect(
        unmatchedPeriod({ periodRaw: "2.º cuatr.", periodNormalized }),
      ).toBeNull();
  });

  it("shows the words of the source when they match no known period", () => {
    expect(
      unmatchedPeriod({
        periodRaw: "Trimestre de invierno",
        periodNormalized: "desconocido",
      }),
    ).toBe("Trimestre de invierno");
  });

  it("invents nothing when the guide does not say", () => {
    for (const periodRaw of [null, " "])
      expect(
        unmatchedPeriod({ periodRaw, periodNormalized: "desconocido" }),
      ).toBeNull();
  });
});
