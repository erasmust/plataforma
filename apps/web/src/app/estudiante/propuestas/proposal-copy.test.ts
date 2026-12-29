import {
  containsForbiddenAcademicStatusTerm,
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
} from "@ea/mobility";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../messages/es.json";

describe("StudentProposals copy guard (I2-10, D05, D19)", () => {
  it("keeps the exact mandatory recommendation notice in messages/es.json", () => {
    expect(messages.StudentProposals.disclaimer).toBe(
      PROPOSAL_RECOMMENDATION_NOTICE,
    );
  });

  it("shows the «NO OFICIAL» mark for versions and the PDF export", () => {
    expect(messages.StudentProposals.unofficialMark).toBe(
      PROPOSAL_UNOFFICIAL_MARK,
    );
    expect(messages.StudentProposals.exportPdfNamed).toContain(
      PROPOSAL_UNOFFICIAL_MARK,
    );
    expect(messages.StudentProposals.unofficialNote).toContain(
      PROPOSAL_UNOFFICIAL_MARK,
    );
  });

  it("does not say that no rule exists when none could be checked", () => {
    expect(messages.StudentProposalChecks.ruleNone).toBe(
      "no se puede comprobar. No disponemos de una norma aplicable con fuente para este caso.",
    );
    expect(messages.StudentHomeEvidence.noRules).toBe(
      "No disponemos de una norma aplicable con fuente.",
    );
    expect(JSON.stringify(messages)).not.toMatch(/ninguna norma de tu centro/i);
  });

  it("does not say that a refused draft is gone when it may be a permission", () => {
    expect(messages.StudentProposals.draftGone).toMatch(
      /ya no está disponible o ahora no tienes permiso/,
    );
  });

  it("does not promise the PDF of a version too large to recover", () => {
    // It may be too large for a PDF as well.
    expect(messages.StudentProposalVersions.restoreTooLarge).not.toMatch(/PDF/);
  });

  it("labels every block status with visible text", () => {
    const blockStatus = messages.StudentProposals.blockStatus;
    for (const label of ["Recomendada", "Condicional", "Sin evaluar"]) {
      expect(blockStatus).toContain(label);
    }
  });

  it("says a draft and its last version without contradiction (M6-29)", () => {
    const t = createTranslator({ locale: "es", messages });
    const say = (kind: string, number: number) => [
      t("StudentProposalFrame.state", { kind, number }),
      t("StudentProposalPaper.kicker", { kind, number }),
    ];
    expect(say("sin_versiones", 0)).toEqual([
      "Borrador · sin versiones guardadas",
      "Borrador de propuesta · sin versiones",
    ]);
    expect(say("guardado", 2)).toEqual([
      "Borrador · guardado como v2",
      "Propuesta de asignaturas · guardada como v2",
    ]);
    expect(say("sin_guardar", 2)).toEqual([
      "Borrador · última versión: v2",
      "Borrador de propuesta · última versión: v2",
    ]);
    const sidebar = (state: string, version: number) =>
      t("StudentShell.proposalState", { state, version });
    expect(sidebar("draft", 0)).toBe("Borrador · sin versiones");
    expect(sidebar("changes", 2)).toBe("Borrador · última: v2");
    expect(sidebar("saved", 2)).toBe("Versión 2 guardada");
  });

  it("never uses forbidden academic endorsement wording in Student, StudentProposals or the analysis link", () => {
    const entries: [string, string][] = [
      ...Object.entries(messages.Student).map(
        ([key, value]): [string, string] => [`Student.${key}`, value],
      ),
      ...Object.entries(messages.StudentProposals).map(
        ([key, value]): [string, string] => [`StudentProposals.${key}`, value],
      ),
      [
        "StudentAnalysis.proposalFromAnalysisLink",
        messages.StudentAnalysis.proposalFromAnalysisLink,
      ],
    ];
    const offenders = entries
      .filter(([, value]) => containsForbiddenAcademicStatusTerm(value))
      .map(([key, value]) => `${key}: ${value}`);
    expect(offenders).toEqual([]);
  });
});
