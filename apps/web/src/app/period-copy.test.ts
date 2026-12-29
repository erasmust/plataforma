import { describe, expect, it } from "vitest";
import messages from "../../messages/es.json";

type Messages = { [key: string]: string | Messages };

function entries(node: Messages, path = ""): [string, string][] {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === "string"
      ? [[`${path}${key}`, value] as [string, string]]
      : entries(value, `${path}${key}.`),
  );
}

// «Tu semestre en…» is a heading, not the name of a period.
const NOT_A_PERIOD_NAME = ["StudentHomeDestinations.title"];

// The ticket of the welcome has no room for the full names (M6-26).
const SHORT_NAMES = "StudentWelcome.ticketPeriod";

// The student sends this one to a university abroad, in English (M6-34).
const IN_ENGLISH = "StudentBrief.en_period";

describe("names of the periods", () => {
  const periods = entries(messages).filter(
    ([key, text]) => /\bS1 \{/.test(text) && !NOT_A_PERIOD_NAME.includes(key),
  );
  const names = periods.filter(
    ([key]) => key !== SHORT_NAMES && key !== IN_ENGLISH,
  );

  it("shortens them only on the ticket", () => {
    const [, text] = periods.find(([key]) => key === SHORT_NAMES) ?? [];
    expect(text).toContain("S1 {1.er semestre}");
    expect(text).toContain("S2 {2.º semestre}");
    expect(text).toContain("anual {Curso completo}");
  });

  it("finds the messages that name a period", () => {
    expect(names.length).toBeGreaterThan(5);
  });

  it.each(names)("%s uses the only wording", (_key, text) => {
    expect(text).toContain("S1 {Primer semestre}");
    expect(text).toContain("S2 {Segundo semestre}");
    expect(text).toContain("anual {Curso completo}");
  });
});
