import { ANALYSIS_DISCLAIMER, containsForbiddenAcademicTerm } from "@ea/engine";
import {
  containsForbiddenAcademicStatusTerm,
  PROPOSAL_UNOFFICIAL_MARK,
} from "@ea/mobility";
import { describe, expect, it } from "vitest";
import messages from "../../messages/es.json";

const GUARANTEED_TERM_RE = /\bgarantizad[oa]s?\b/iu;
const HARDCODED_INSTITUTION_RE = /\b(UAM|URJC|Brno|IZU|IPK|Complutense)\b/i;

describe("Home public landing copy guard (M6-06, D05, D19)", () => {
  it("keeps the exact mandatory non-approval disclaimer in Home", () => {
    expect(messages.Home.disclaimer).toBe(ANALYSIS_DISCLAIMER);
  });

  it("keeps the exact «NO OFICIAL» mark in the drawing of the proposal", () => {
    expect(messages.Home.unofficialMark).toBe(PROPOSAL_UNOFFICIAL_MARK);
  });

  it("never uses forbidden academic endorsement or guarantee wording in Home", () => {
    const offenders: string[] = [];
    for (const [key, value] of Object.entries(messages.Home)) {
      if (
        containsForbiddenAcademicTerm(value) ||
        containsForbiddenAcademicStatusTerm(value) ||
        GUARANTEED_TERM_RE.test(value)
      ) {
        offenders.push(`Home.${key}: ${value}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps the approved heading and offers the example, not a tour (#180, #197)", () => {
    expect(messages.Home.heroHeadingLead).toBe("Prepara tu Erasmus.");
    expect(messages.Home.heroHeadingAccent).toBe("Todo en un mismo sitio.");
    expect(messages.Home.heroPrimaryCta).toBe("Empezar gratis");
    expect(messages.Home.heroSecondaryCta).toBe("Ver un ejemplo");
  });

  it("says the example is fictitious and promises nothing the product lacks (#197)", () => {
    expect(messages.Home.exampleBadge).toBe("Ejemplo con datos ficticios");
    const copy = Object.values(messages.Home).join(" ");
    expect(copy).not.toMatch(
      /\b(firma\w*|envía\w*|chat|ahorra\w*|convenio)\b/iu,
    );
  });

  it("never hardcodes pilot institution names or codes in Home copy", () => {
    const offenders: string[] = [];
    for (const [key, value] of Object.entries(messages.Home)) {
      if (HARDCODED_INSTITUTION_RE.test(value)) {
        offenders.push(`Home.${key}: ${value}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
