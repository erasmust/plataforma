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

describe("names of the periods", () => {
  const names = entries(messages).filter(
    ([key, text]) => /\bS1 \{/.test(text) && !NOT_A_PERIOD_NAME.includes(key),
  );

  it("finds the messages that name a period", () => {
    expect(names.length).toBeGreaterThan(5);
  });

  it.each(names)("%s uses the only wording", (_key, text) => {
    expect(text).toContain("S1 {Primer semestre}");
    expect(text).toContain("S2 {Segundo semestre}");
    expect(text).toContain("anual {Curso completo}");
  });
});
