import type { AnalysisCourseEdition } from "@ea/catalog";
import type { RuleRecord } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import { type AlternativeInput, nextWithoutClash } from "./alternative";

const course = (
  id: string,
  title: string,
  contents: string,
  over: Partial<AnalysisCourseEdition> = {},
): AnalysisCourseEdition => ({
  editionId: `e-${id}`,
  courseId: id,
  institutionId: "d",
  code: id.toUpperCase(),
  title,
  academicYear: "2026-27",
  creditsValue: "6",
  creditsSystem: "ECTS",
  periodRaw: null,
  periodNormalized: "S1",
  languages: ["English"],
  contents,
  learningOutcomes: null,
  extractionId: `x-${id}`,
  fieldFragmentRefs: {},
  sourceUrl: null,
  ...over,
});

const origin = course(
  "bd",
  "Bases de Datos",
  "Bases de datos relacionales, SQL, normalización y transacciones.",
  { languages: ["Español"], institutionId: "o" },
);
const spring = course(
  "spring",
  "Databases",
  "Relational databases, SQL, normalisation and transactions.",
  { periodNormalized: "S2" },
);
const norwegian = course(
  "no",
  "Databases and SQL",
  "Relational databases, SQL and transactions.",
  { languages: ["Norwegian"] },
);
const autumn = course(
  "autumn",
  "Databases in Practice",
  "Databases for web projects.",
);
const unknown = course("unknown", "Databases for Science", "Databases.", {
  periodNormalized: "desconocido",
  languages: [],
});
const history = course("history", "Medieval History", "Crown and church.");
// It only mentions databases: that is not what it is about.
const web = course(
  "web",
  "Medieval Archives",
  "Bases de datos relacionales, SQL, normalización y transacciones. Databases.",
);

const input = (over: Partial<AlternativeInput> = {}): AlternativeInput => ({
  origins: [origin],
  destinations: [spring, norwegian, autumn, history, web],
  taken: new Set(["spring"]),
  student: { period: "S1", languages: ["Inglés"] },
  rules: [],
  asOf: "2026-12-29",
  scope: {
    institutionId: "o",
    centreId: null,
    degreeId: "g",
    studyPlanId: null,
  },
  ...over,
});

describe("the next course without a clash", () => {
  it("skips the other semester and the undeclared language", () => {
    const found = nextWithoutClash(input());
    expect(found?.edition.courseId).toBe("autumn");
    expect(found?.topics).toEqual(["bases de datos"]);
  });

  it("does not offer what only shares words, or what is taken", () => {
    expect(
      nextWithoutClash(input({ destinations: [spring, history, web] })),
    ).toBeNull();
    expect(
      nextWithoutClash(input({ taken: new Set(["spring", "autumn"]) })),
    ).toBeNull();
  });

  it("never discards what is unknown", () => {
    expect(
      nextWithoutClash(input({ destinations: [spring, unknown] }))?.edition
        .courseId,
    ).toBe("unknown");
  });

  it("gives the same one whatever the order it reads them in", () => {
    const twin = { ...autumn, courseId: "b", editionId: "e-b", code: "B" };
    const list = [spring, norwegian, autumn, twin, unknown, history];
    const first = nextWithoutClash(input({ destinations: list }));
    expect(first).not.toBeNull();
    expect(
      nextWithoutClash(input({ destinations: list.toReversed() })),
    ).toEqual(first);
  });

  it("respects a rule with its source: neither more nor less than it says", () => {
    const rule = (compatible: Record<string, string[]>) =>
      ({
        id: "3f1c2a4e-0b6d-4c1e-9a57-1d2e3f4a5b6c",
        previousId: null,
        institutionId: "o",
        centreId: null,
        degreeId: null,
        studyPlanId: null,
        type: "period",
        status: "published",
        params: { compatible },
        validFrom: "2026-01-01",
        validUntil: null,
        sourceUrl: "https://norma.example/periodo",
        sourceQuote: "Norma ficticia.",
      }) as unknown as RuleRecord;
    const yearLong = { ...autumn, periodNormalized: "anual" as const };
    const only = { destinations: [spring, yearLong] };
    expect(nextWithoutClash(input(only))).toBeNull();
    expect(
      nextWithoutClash(input({ ...only, rules: [rule({ S1: ["anual"] })] }))
        ?.edition.courseId,
    ).toBe("autumn");
    expect(
      nextWithoutClash(input({ rules: [rule({ S1: ["anual"] })] })),
    ).toBeNull();
  });
});
