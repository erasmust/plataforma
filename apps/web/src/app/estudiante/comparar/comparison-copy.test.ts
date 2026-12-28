import { ANALYSIS_DISCLAIMER, containsForbiddenAcademicTerm } from "@ea/engine";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../messages/es.json";

describe("StudentComparison copy guard (I3-05, D05, M5)", () => {
  it("keeps the exact mandatory non-approval disclaimer in messages/es.json", () => {
    expect(messages.StudentComparison.disclaimer).toBe(ANALYSIS_DISCLAIMER);
  });

  it("never uses forbidden academic endorsement wording in student comparison and agenda messages", () => {
    const namespaces = {
      Student: messages.Student,
      StudentComparison: messages.StudentComparison,
      StudentExplorer: messages.StudentExplorer,
      StudentMap: messages.StudentMap,
      StudentSaved: messages.StudentSaved,
      StudentDeadlines: messages.StudentDeadlines,
    };
    const offenders: string[] = [];
    for (const [namespace, entries] of Object.entries(namespaces)) {
      for (const [key, value] of Object.entries(entries)) {
        if (containsForbiddenAcademicTerm(value)) {
          offenders.push(`${namespace}.${key}: ${value}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("writes one month in the singular", () => {
    const t = createTranslator({
      locale: "es",
      messages,
      namespace: "StudentExplorer",
    });
    expect(["1", "5", "4,5"].map((months) => t("months", { months }))).toEqual([
      "1 mes",
      "5 meses",
      "4,5 meses",
    ]);
  });
});
