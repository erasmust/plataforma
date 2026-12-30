import {
  containsForbiddenAcademicStatusTerm,
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
} from "@ea/mobility";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../../messages/es.json";
import { proposalBrief } from "./brief";
import { copiedBrief } from "./copy-brief";
import { item, match, ruleChecks, version } from "./fixture";
import type { BriefCopy } from "./say";

const t = createTranslator({
  locale: "es",
  messages,
  namespace: "StudentBrief",
}) as unknown as BriefCopy;

/** A whole semester: five equivalences, 30 ECTS at home. */
function semester() {
  const blocks = [1, 2, 3, 4, 5].map((n) =>
    match(
      `b${n}`,
      [item(`17${n}`, `Asignatura <${n}>`, "6")],
      [item(`INF${n}`, `Course number ${n}`, n <= 2 ? "10" : "6")],
    ),
  );
  return proposalBrief({
    snapshot: version(blocks),
    versionNumber: 3,
    checks: ruleChecks({
      block_credits: {
        verdict: "no_cumple",
        blocks: [
          [1, "no_cumple"],
          [2, "no_cumple"],
        ],
      },
      minimum_load: { verdict: "cumple" },
    }),
    outdated: [],
    changes: new Map(),
  });
}

const { text, html } = copiedBrief(semester(), t, {
  mark: PROPOSAL_UNOFFICIAL_MARK,
  notice: PROPOSAL_RECOMMENDATION_NOTICE,
  today: "2026-12-29T10:00:00.000Z",
  state: "Con dudas abiertas.",
});

describe("copiedBrief (M6-34)", () => {
  it("opens with the mark and puts the decisions before the rest", () => {
    expect(text).toMatch(
      /^NO OFICIAL · Esto es una recomendación\. Decide tu universidad\./,
    );
    expect(text.indexOf("Para decidir (2)")).toBeGreaterThan(0);
    expect(text.indexOf("Con cita y sin dudas abiertas (3)")).toBeGreaterThan(
      text.indexOf("Para decidir (2)"),
    );
    expect(text).toContain(
      "Créditos: 38 ECTS en destino (tabla A) por 30 ECTS en origen (tabla B)",
    );
    expect(text).toContain("[tu nombre]");
    expect(text).not.toContain("Marta");
    expect(containsForbiddenAcademicStatusTerm(text)).toBe(false);
  });

  it("can be read in two minutes with a whole semester", () => {
    // Around 230 words a minute reading Spanish; the links are not read.
    const words = text
      .replace(/https?:\S+/g, "")
      .split(/\s+/)
      .filter((w) => /[\p{L}\p{N}]/u.test(w));
    expect(words.length).toBeLessThan(460);
  });

  it("escapes the titles in the version with links", () => {
    expect(html).toContain("Asignatura &lt;1&gt;");
    expect(html).toContain('<a href="https://guias.example.test/INF1">');
    expect(html).not.toMatch(/<1>|<script/);
  });
});
