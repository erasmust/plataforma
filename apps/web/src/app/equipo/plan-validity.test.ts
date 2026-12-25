import { describe, expect, it } from "vitest";
import messages from "../../../messages/es.json";
import { formFields, visibleFormFields } from "./instituciones/sections.ts";
import {
  formatCompactPlanValidity,
  formatDetailedPlanValidity,
  initialStudyPlanValidityMode,
  resolvePlanValidity,
} from "./plan-validity.ts";

describe("plan validity helpers", () => {
  it("resolves exact-date, academic-year, and invalid/mixed records", () => {
    expect(
      resolvePlanValidity({
        validFrom: "2026-09-01",
        validUntil: "2027-08-31",
        validAcademicYear: null,
      }),
    ).toEqual({
      mode: "dates",
      validFrom: "2026-09-01",
      validUntil: "2027-08-31",
    });

    expect(
      resolvePlanValidity({
        validFrom: "2026-09-01",
        validUntil: null,
        validAcademicYear: null,
      }),
    ).toEqual({
      mode: "dates",
      validFrom: "2026-09-01",
      validUntil: null,
    });

    expect(
      resolvePlanValidity({
        validFrom: null,
        validUntil: null,
        validAcademicYear: "2026-27",
      }),
    ).toEqual({
      mode: "academicYear",
      validAcademicYear: "2026-27",
    });

    expect(
      resolvePlanValidity({
        validFrom: "2026-09-01",
        validUntil: null,
        validAcademicYear: "2026-27",
      }),
    ).toEqual({ mode: "unknown" });

    expect(
      resolvePlanValidity({
        validFrom: null,
        validUntil: "2027-08-31",
        validAcademicYear: "2026-27",
      }),
    ).toEqual({ mode: "unknown" });

    expect(
      resolvePlanValidity({
        validFrom: null,
        validUntil: null,
        validAcademicYear: null,
      }),
    ).toEqual({ mode: "unknown" });
  });

  it("defaults creation to exact dates and preloads edited plan precision", () => {
    expect(initialStudyPlanValidityMode()).toBe("dates");
    expect(initialStudyPlanValidityMode(null)).toBe("dates");
    expect(
      initialStudyPlanValidityMode({
        validFrom: "2026-09-01",
        validAcademicYear: null,
      }),
    ).toBe("dates");
    expect(
      initialStudyPlanValidityMode({
        validFrom: null,
        validAcademicYear: "2026-27",
      }),
    ).toBe("academicYear");
  });

  it("formats compact plan validity for selectors and coverage without turning academic year into a date", () => {
    const labels = {
      academicYear: (academicYear: string) =>
        messages.Institutions.planValidityAcademicYear.replace(
          "{academicYear}",
          academicYear,
        ),
      unknown: messages.Institutions.planValidityUnknown,
    };

    expect(formatCompactPlanValidity({ validFrom: "2026-09-01" }, labels)).toBe(
      "2026-09-01",
    );
    expect(
      formatCompactPlanValidity(
        { validFrom: null, validAcademicYear: "2026-27" },
        labels,
      ),
    ).toBe("Curso 2026-27");
    expect(
      formatCompactPlanValidity(
        { validFrom: null, validAcademicYear: null },
        labels,
      ),
    ).toBe("Vigencia sin acreditar");
  });

  it("formats detailed plan validity for review options", () => {
    const labels = {
      from: (from: string) =>
        messages.ReviewQueue.planValidityFrom.replace("{from}", from),
      range: (from: string, until: string) =>
        messages.ReviewQueue.planValidityRange
          .replace("{from}", from)
          .replace("{until}", until),
      academicYear: (academicYear: string) =>
        messages.ReviewQueue.planValidityAcademicYear.replace(
          "{academicYear}",
          academicYear,
        ),
      unknown: messages.ReviewQueue.planValidityUnknown,
    };

    expect(
      formatDetailedPlanValidity(
        { validFrom: "2026-09-01", validUntil: null, validAcademicYear: null },
        labels,
      ),
    ).toBe("Vigencia desde el 2026-09-01");
    expect(
      formatDetailedPlanValidity(
        {
          validFrom: "2026-09-01",
          validUntil: "2027-08-31",
          validAcademicYear: null,
        },
        labels,
      ),
    ).toBe("Vigencia del 2026-09-01 al 2027-08-31");
    expect(
      formatDetailedPlanValidity(
        { validFrom: null, validUntil: null, validAcademicYear: "2026-27" },
        labels,
      ),
    ).toBe("Vigencia en el curso 2026-27");
    expect(
      formatDetailedPlanValidity(
        { validFrom: null, validUntil: null, validAcademicYear: null },
        labels,
      ),
    ).toBe("Vigencia sin acreditar");
  });

  it("renders only the active precision fields for studyPlan and keeps vocabulary and cohorts independent", () => {
    expect(formFields("studyPlan").map((field) => field.name)).toEqual([
      "degreeId",
      "code",
      "validFrom",
      "validUntil",
      "validAcademicYear",
      "sourceUrl",
      "sourceQuote",
    ]);

    expect(
      visibleFormFields("studyPlan", "dates").map((field) => field.name),
    ).toEqual([
      "degreeId",
      "code",
      "validFrom",
      "validUntil",
      "sourceUrl",
      "sourceQuote",
    ]);

    expect(
      visibleFormFields("studyPlan", "academicYear").map((field) => field.name),
    ).toEqual([
      "degreeId",
      "code",
      "validAcademicYear",
      "sourceUrl",
      "sourceQuote",
    ]);

    expect(
      visibleFormFields("vocabularyTerm", "academicYear").map(
        (field) => field.name,
      ),
    ).toEqual([
      "institutionId",
      "key",
      "label",
      "scope",
      "validFrom",
      "validUntil",
      "sourceUrl",
      "sourceQuote",
    ]);

    expect(
      visibleFormFields("planCohort", "academicYear").map(
        (field) => field.name,
      ),
    ).toEqual(["studyPlanId", "academicYear", "sourceUrl", "sourceQuote"]);
  });
});
