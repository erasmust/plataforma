import { describe, expect, it } from "vitest";
import { languageNames, sharesLanguage } from "./languages";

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

describe("a language and its variants", () => {
  it.each([
    ["Bokmål", "Noruego"],
    ["Nynorsk", "Noruego"],
    ["Norwegian Bokmål", "Noruego"],
    ["Norwegian", "Nynorsk"],
    ["Norsk", "Bokmål"],
    ["Mandarin", "Chino"],
    ["Chinese", "Chino mandarín"],
    ["Valencian", "Catalán"],
    ["Catalan", "Valenciano"],
    ["Flemish", "Neerlandés"],
    ["Dutch", "Flamenco"],
    ["Farsi", "Persa"],
  ])("%s is spoken by who speaks %s", (guide, own) => {
    expect(sharesLanguage([guide], [own])).toBe(true);
  });

  it("does not decide between two variants of the same language", () => {
    expect(sharesLanguage(["Nynorsk"], ["Bokmål"])).toBeNull();
    expect(sharesLanguage(["Serbian"], ["Croata"])).toBeNull();
    expect(sharesLanguage(["Nynorsk", "English"], ["Bokmål"])).toBeNull();
    expect(sharesLanguage(["Nynorsk", "English"], ["Bokmål", "Inglés"])).toBe(
      true,
    );
  });

  it.each([
    "Norwegian or Nynorsk",
    "Norwegian, Nynorsk",
    "Nynorsk and Norwegian",
  ])("%s also names the language itself", (guide) => {
    expect(sharesLanguage([guide], ["Norwegian Bokmål"])).toBe(true);
    expect(sharesLanguage(["Norwegian Bokmål"], [guide])).toBe(true);
  });

  it.each(["Norwegian Nynorsk", "Norwegian (Nynorsk)"])(
    "%s is one language, named by its form",
    (guide) => {
      expect(sharesLanguage([guide], ["Norwegian Bokmål"])).toBeNull();
    },
  );

  it("does not make other languages alike", () => {
    expect(sharesLanguage(["Bokmål"], ["Inglés"])).toBe(false);
    expect(sharesLanguage(["Bokmål"], ["Sueco"])).toBe(false);
    expect(sharesLanguage(["Mandarin"], ["Japonés"])).toBe(false);
    expect(sharesLanguage(["Cantonese"], ["Chino"])).toBeNull();
    expect(languageNames(["Norwegian Bokmål"])).toBe("noruego bokmal");
  });
});
