import { describe, expect, it } from "vitest";
import {
  type EditionFacts,
  editionChange,
  type GuideText,
  guideHref,
  practiceHours,
} from "./edition-change";

const text = (field: string, value: string, section = "Tiempo de trabajo") =>
  ({
    field,
    text: value,
    place: { page: null, section },
  }) satisfies GuideText;

const edition = (
  year: string,
  credits: string,
  more: Partial<EditionFacts> = {},
): EditionFacts => ({
  editionId: `e-${year}-${credits}`,
  academicYear: year,
  publishedAt: "2026-06-01T00:00:00.000Z",
  creditsValue: credits,
  creditsSystem: "ECTS",
  period: "S1",
  languages: ["Inglés"],
  sourceUrl: `https://guias.example.test/${year}`,
  readOn: "2026-12-02T09:00:00.000Z",
  texts: [text("credits", `${credits} ECTS`, "Créditos")],
  ...more,
});

describe("editionChange (M6-34)", () => {
  it("sees a course that keeps its name but loses 2 ECTS and 20 hours", () => {
    const older = edition("2025-26", "6", {
      texts: [
        text("credits", "6 ECTS", "Créditos"),
        text("section", "Teoría: 28 horas\nPrácticas de laboratorio: 40 horas"),
      ],
    });
    const newer = edition("2026-27", "4", {
      texts: [
        text("credits", "4 ECTS", "Créditos"),
        text("section", "Teoría: 28 horas\nPrácticas de laboratorio: 20 horas"),
      ],
    });
    const change = editionChange(older, [older, newer], "2027-28");
    expect(change?.cited).toBe("older");
    expect(change?.differences).toEqual([
      {
        kind: "creditos",
        from: { value: "6", system: "ECTS" },
        to: { value: "4", system: "ECTS" },
      },
      { kind: "practicas", from: "40", to: "20" },
    ]);
    expect(change?.older).toMatchObject({
      year: "2025-26",
      section: "Créditos",
      href: "https://guias.example.test/2025-26#:~:text=6%20ECTS",
    });
    // The same change seen from the newest guide.
    expect(editionChange(newer, [older], "2027-28")).toMatchObject({
      cited: "newer",
      older: { year: "2025-26" },
      newer: { year: "2026-27" },
    });
  });

  it("compares with the newest guide, or with the one just before", () => {
    const [a, b, c] = [
      edition("2024-25", "9"),
      edition("2025-26", "6"),
      edition("2026-27", "4"),
    ];
    expect(editionChange(a, [b, c], "2027-28")?.newer.year).toBe("2026-27");
    expect(editionChange(c, [a, b], "2027-28")?.older.year).toBe("2025-26");
  });

  it("leaves out the guides of the years after the stay", () => {
    const stay = edition("2026-27", "6");
    const later = edition("2027-28", "4");
    expect(editionChange(stay, [later], "2026-27")).toBeNull();
    expect(editionChange(stay, [later], null)?.newer.year).toBe("2027-28");
    // Another reading of the guide of the same year does count.
    const corrected = edition("2026-27", "4", {
      publishedAt: "2026-09-01T00:00:00.000Z",
    });
    expect(editionChange(stay, [corrected, later], "2026-27")).toMatchObject({
      cited: "older",
      newer: { year: "2026-27" },
    });
  });

  it("says nothing without a real difference that both guides state", () => {
    const base = edition("2025-26", "6");
    expect(editionChange(base, [], "2027-28")).toBeNull();
    expect(
      editionChange(base, [edition("2026-27", "6.0")], "2027-28"),
    ).toBeNull();
    // An unknown semester or language is not a change.
    expect(
      editionChange(
        base,
        [edition("2026-27", "6", { period: "desconocido", languages: [] })],
        null,
      ),
    ).toBeNull();
    expect(
      editionChange(
        base,
        [
          edition("2026-27", "6", {
            texts: [text("section", "Prácticas: 20 horas")],
          }),
        ],
        null,
      ),
    ).toBeNull();
  });
});

describe("practiceHours (M6-34)", () => {
  it("reads one figure and refuses to guess between several", () => {
    const hours = (value: string) => practiceHours([text("s", value)])?.hours;
    expect(hours("Clases prácticas: 28 horas")).toBe("28");
    expect(hours("Laboratory work, 12.5 hours")).toBe("12.5");
    expect(hours("Teoría 30 h, prácticas 20 h")).toBeUndefined();
    expect(hours("Prácticas: 20 horas\nLaboratorio: 10 horas")).toBeUndefined();
    expect(hours("Teoría: 30 horas")).toBeUndefined();
    expect(hours("Prácticas obligatorias")).toBeUndefined();
  });
});

describe("guideHref (M6-34)", () => {
  it("opens the page of a PDF or the words of a web page", () => {
    const url = "https://guias.example.test/a";
    expect(guideHref(url, { page: 3, section: null }, "Temario")).toBe(
      `${url}#page=3`,
    );
    expect(
      guideHref(url, { page: null, section: null }, "Bases de datos, no-SQL"),
    ).toBe(`${url}#:~:text=Bases%20de%20datos%2C%20no%2DSQL`);
    expect(guideHref(url)).toBe(url);
    // A route of the site is not replaced.
    expect(guideHref(`${url}#/x`, { page: 3, section: null }, "Temario")).toBe(
      `${url}#/x`,
    );
    expect(guideHref("javascript:alert(1)")).toBeNull();
    expect(guideHref(null)).toBeNull();
  });
});
