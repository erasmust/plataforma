import { createTranslator } from "next-intl";
import { expect, it } from "vitest";
import es from "../../../../messages/es.json";
import { ACADEMIC_YEAR_OTHER, createEmptyDraft } from "./profile-model";
import { buildProfileSummaryRows } from "./profile-summary";

const t = createTranslator({
  locale: "es",
  messages: es,
  namespace: "StudentContext",
});

it("keeps all five labels, values and edit steps in display order", () => {
  const rows = buildProfileSummaryRows({
    t,
    draft: {
      ...createEmptyDraft(),
      institutionId: "inst-1",
      degreeId: "degree-1",
      studyPlanId: "plan-1",
      planCohortId: "cohort-1",
      academicYearChoice: ACADEMIC_YEAR_OTHER,
      customAcademicYear: " 2029 / 30 ",
      period: "S2",
      selectedLanguages: ["Inglés", "Francés"],
      otherLanguageEnabled: true,
      otherLanguageText: " inglés, Polaco, polaco ",
    },
    selectedInstitution: { name: "Universidad de prueba" },
    selectedDegree: { name: "Grado de prueba" },
    selectedPlan: { code: "P-1" },
    selectedCohort: { academicYear: "2025-26" },
  });

  expect(rows).toEqual([
    {
      step: 0,
      label: t("stepLabel_institution"),
      value: "Universidad de prueba",
    },
    {
      step: 1,
      label: t("stepLabel_degree"),
      value: [
        "Grado de prueba",
        t("summaryPlanDetail", { plan: "P-1" }),
        t("summaryCohortDetail", { cohort: "2025/26" }),
      ].join(" · "),
    },
    { step: 2, label: t("stepLabel_academicYear"), value: "2029/30" },
    {
      step: 3,
      label: t("stepLabel_period"),
      value: t("periodOption", { value: "S2" }),
    },
    {
      step: 4,
      label: t("stepLabel_languages"),
      value: "Inglés, Francés, Polaco",
    },
  ]);
});

it("leaves unchosen names blank and uses the empty year, period and language messages", () => {
  const rows = buildProfileSummaryRows({ t, draft: createEmptyDraft() });

  expect(rows.map((row) => row.value)).toEqual([
    "",
    "",
    t("academicYearUnknown"),
    t("optionalUnselected"),
    t("languagesEmpty"),
  ]);
});

it("marks a missing institution without adding unavailable plan or cohort details", () => {
  const draft = {
    ...createEmptyDraft(),
    institutionId: "missing-inst",
    degreeId: "degree-1",
    studyPlanId: "missing-plan",
    planCohortId: "missing-cohort",
    academicYearChoice: "2027-28",
  };
  const rows = buildProfileSummaryRows({
    t,
    draft,
    selectedDegree: { name: "Grado de prueba" },
  });

  expect(rows[0]?.value).toBe(t("summaryUnavailableValue"));
  expect(rows[1]?.value).toBe("Grado de prueba");
  expect(rows[2]?.value).toBe("2027/28");
});

it("keeps a known cohort even when the degree and plan are unavailable", () => {
  const rows = buildProfileSummaryRows({
    t,
    draft: {
      ...createEmptyDraft(),
      degreeId: "missing-degree",
      studyPlanId: "missing-plan",
      planCohortId: "cohort-1",
    },
    selectedCohort: { academicYear: "2025-26" },
  });

  expect(rows[0]?.value).toBe("");
  expect(rows[1]?.value).toBe(
    `${t("summaryUnavailableValue")} · ${t("summaryCohortDetail", { cohort: "2025/26" })}`,
  );
});
