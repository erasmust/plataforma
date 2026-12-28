import { describe, expect, it } from "vitest";
import { publicationGaps } from "./publication-gaps.ts";

const credits = { raw: "6 ECTS", value: "6", system: "ECTS" };

describe("publicationGaps", () => {
  it("names every field the catalogue requires and the guide lacks", () => {
    expect(
      publicationGaps({ code: "REV-01", title: "Guía ficticia", credits }),
    ).toEqual([]);
    expect(
      publicationGaps({
        code: "REV-01",
        title: "Guía ficticia",
        credits: null,
      }),
    ).toEqual(["credits"]);
    expect(publicationGaps({ code: null, title: "  ", credits: null })).toEqual(
      ["code", "title", "credits"],
    );
  });
});
