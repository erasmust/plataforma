import { ANALYSIS_DISCLAIMER, containsForbiddenAcademicTerm } from "@ea/engine";
import { describe, expect, it } from "vitest";
import messages from "../../../../messages/es.json";

describe("StudentAnalysis copy guard (I2-09, D05, M5)", () => {
  it("keeps the exact mandatory non-approval disclaimer in messages/es.json", () => {
    expect(messages.StudentAnalysis.disclaimer).toBe(ANALYSIS_DISCLAIMER);
  });

  it("never uses forbidden academic endorsement wording in Student or StudentAnalysis messages", () => {
    const namespaces = {
      Student: messages.Student,
      StudentAnalysis: messages.StudentAnalysis,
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

  it("asks for the profile with the same words on every page", () => {
    const ask = messages.StudentPlan.sin_contextoAction;
    expect(messages.StudentAnalysis.configureContextLink).toBe(ask);
    expect(messages.StudentExplorer.configureContextLink).toBe(ask);
  });

  it("says the reading is automatic in plain words, without «IA» labels (MA-04)", () => {
    const namespaces = {
      StudentAnalysis: messages.StudentAnalysis,
      StudentMotor: messages.StudentMotor,
      StudentMotorPipeline: messages.StudentMotorPipeline,
      StudentMotorBlocks: messages.StudentMotorBlocks,
      StudentMotorChanges: messages.StudentMotorChanges,
      StudentMotorList: messages.StudentMotorList,
    };
    const labelled = Object.entries(namespaces).flatMap(([name, entries]) =>
      Object.entries(entries)
        .filter(([, value]) => /\bIA\b/.test(value))
        .map(([key]) => `${name}.${key}`),
    );
    expect(labelled).toEqual([]);
    expect(messages.StudentMotorBlocks.readingKind).toContain(
      "Lectura automática",
    );
    expect(messages.StudentMotorBlocks.readingOff).toContain(
      "No disponemos de una lectura automática válida",
    );
  });

  it("never counts the guides of a block: it may join several, or quote only one side", () => {
    expect(messages.StudentMotorBlocks.readingKind).not.toMatch(
      /\bdos\b|ambas/i,
    );
  });
});
