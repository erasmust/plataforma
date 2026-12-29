import { describe, expect, it } from "vitest";
import { languageNames } from "./languages";

describe("languageNames", () => {
  it.each([
    [["English"], "inglés"],
    [["Norwegian"], "noruego"],
    [["English", "Norwegian"], "inglés, noruego"],
    [["Inglés B2", "EN"], "inglés"],
    [["Polish"], "polaco"],
    [["Español"], "español"],
  ])("writes %j in Spanish", (guide, expected) => {
    expect(languageNames(guide)).toBe(expected);
  });

  it("keeps what it does not understand as the guide has it", () => {
    expect(languageNames(["English if needed"])).toBe("English if needed");
    expect(languageNames([])).toBe("");
  });
});
