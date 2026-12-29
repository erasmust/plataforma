import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../../messages/es.json";
import { proposalBrief } from "./brief";
import { copiedBrief } from "./copy-brief";
import {
  type EditionFacts,
  editionChange,
  practiceHours,
} from "./edition-change";
import { cite, item, match, realChecks, rule, version } from "./fixture";
import type { Brief } from "./model";
import { briefQuestions, firstQuestion, groupMessages } from "./questions";
import { type BriefCopy, type Lang, writeMessage } from "./say";

/** What the independent review of M6-34 found, one case each. */

const t = createTranslator({
  locale: "es",
  messages,
  namespace: "StudentBrief",
}) as unknown as BriefCopy;

type Snapshot = ReturnType<typeof version>;
const LOAD = rule(
  "carga",
  "minimum_load",
  { mode: "credits", system: "ECTS", minimum: "1" },
  "Carga mínima de 1 crédito.",
);
const SEMESTERS = rule(
  "semestre",
  "period",
  { compatible: { S1: ["S1", "anual"], S2: ["S2", "anual"] } },
  "Las asignaturas deben cursarse en el semestre de la estancia.",
);

const build = (
  snapshot: Snapshot,
  rules: Parameters<typeof realChecks>[1] = [],
  more: Partial<Parameters<typeof proposalBrief>[0]> = {},
  declared?: string[],
) =>
  proposalBrief({
    snapshot,
    versionNumber: 2,
    checks: realChecks(snapshot, [LOAD, ...rules], declared),
    outdated: [],
    changes: new Map(),
    ...more,
  });

const rowOf = (brief: Brief) => {
  const [row] = [...brief.decide, ...brief.ask, ...brief.ready];
  if (!row) throw new Error("no row");
  return row;
};
const rulesOf = (brief: Brief) =>
  rowOf(brief).points.filter((p) => p.kind === "norma");
const copy = (brief: Brief) =>
  copiedBrief(brief, t, {
    mark: "NO OFICIAL",
    notice: "Aviso.",
    today: "2026-12-29T10:00:00.000Z",
    state: "Con dudas abiertas.",
  }).text;
const write = (brief: Brief, lang: Lang, stay: string | null = "2027-28") =>
  groupMessages(briefQuestions(brief), {})
    .map(
      (m) =>
        writeMessage(
          t,
          lang,
          {
            origin: "Universidad Ficticia",
            destination: "University of Fiordo",
            academicYear: stay,
            period: "S1",
          },
          m,
        ).body,
    )
    .join("\n\n");

const est = item("EST", "Estadística", "12");
const stat = item("STAT", "Statistics", "6");
const lab = item("LAB", "Statistics Lab", "6");

describe("rules of the semester and the language (review, 1)", () => {
  const unknown = item("STAT", "Statistics", "6", { period: "desconocido" });

  it("says that another course is out of the semester although one is unknown", () => {
    const spring = item("LAB", "Statistics Lab", "6", { period: "S2" });
    for (const order of [
      [unknown, spring],
      [spring, unknown],
    ]) {
      const brief = build(version([match("a", [est], order)]), [SEMESTERS]);
      expect(rulesOf(brief)).toMatchObject([
        { type: "period", verdict: "no_cumple" },
      ]);
      expect(rowOf(brief).points.map((p) => p.kind)).toContain("sin_semestre");
      expect(brief.decide).toHaveLength(1);
    }
    // Without a rule, the course that is known to differ is still a question.
    expect(
      rulesOf(build(version([match("a", [est], [unknown, spring])]))),
    ).toMatchObject([{ type: "period", source: null }]);
  });

  it("says that the rule cannot be checked when the stay has no semester", () => {
    const brief = build(
      version([match("a", [est], [stat, lab])], { period: "desconocido" }),
      [SEMESTERS],
    );
    expect(rulesOf(brief)).toMatchObject([
      { type: "period", verdict: "no_se_puede_comprobar" },
    ]);
    expect(brief.ready).toEqual([]);
  });

  it("does not repeat what the missing semester already explains", () => {
    const brief = build(version([match("a", [est], [unknown, lab])]), [
      SEMESTERS,
    ]);
    expect(rowOf(brief).points.map((p) => p.kind)).toEqual(["sin_semestre"]);
    // A rule that says nothing about the semester of the stay is not that.
    const spring = rule(
      "otra",
      "period",
      { compatible: { S2: ["S2"] } },
      "Solo regula el segundo semestre.",
    );
    expect(
      rulesOf(build(version([match("a", [est], [unknown, lab])]), [spring])),
    ).toMatchObject([
      { verdict: "no_se_puede_comprobar", source: { quote: /./ } },
    ]);
  });

  it("does the same with the language", () => {
    const language = rule(
      "idioma",
      "language",
      { evidence: "declared_or_accredited", match: "any" },
      "Hay que acreditar el idioma de la asignatura.",
    );
    const speaking = (stats: string[], labs: string[]) => {
      const snapshot = version([match("a", [est], [stat, lab])]);
      for (const e of snapshot.editions) {
        if (e.code === "STAT") e.languages = stats;
        if (e.code === "LAB") e.languages = labs;
      }
      return build(snapshot, [language]);
    };
    // One guide says nothing and the other asks for a language not declared.
    expect(rulesOf(speaking([], ["Noruego"]))).toMatchObject([
      { type: "language", verdict: "no_se_puede_comprobar" },
    ]);
    expect(rowOf(speaking([], ["Inglés"])).points.map((p) => p.kind)).toEqual([
      "sin_idioma",
    ]);
  });
});

describe("the rule that is quoted (review, 2)", () => {
  const credits = (id: string, tolerance: string) =>
    rule(
      id,
      "block_credits",
      { system: "ECTS", tolerance },
      `Hasta ${tolerance} de diferencia.`,
    );

  it("is the one with the worst verdict, for each match", () => {
    const [wide, strict] = [credits("a", "5"), credits("b", "1")];
    const snapshot = version([
      match("a", [item("O", "Uno", "6")], [item("X", "One", "8")]),
      match("b", [item("P", "Dos", "6")], [item("Y", "Two", "20")]),
    ]);
    for (const rules of [
      [wide, strict],
      [strict, wide],
    ]) {
      const [first, second] = build(snapshot, rules).decide;
      expect(first?.points).toMatchObject([
        { verdict: "no_cumple", source: { quote: "Hasta 1 de diferencia." } },
      ]);
      // Both fail here, and coordination needs to know both.
      expect(
        second?.points.map((p) => p.kind === "norma" && p.source?.quote).sort(),
      ).toEqual(["Hasta 1 de diferencia.", "Hasta 5 de diferencia."]);
    }
  });

  it("is also the one that fails in the minimum load", () => {
    const heavy = rule(
      "z",
      "minimum_load",
      { mode: "credits", system: "ECTS", minimum: "30" },
      "Carga mínima de 30 créditos.",
    );
    expect(
      build(version([match("a", [est], [stat, lab])]), [heavy]).load,
    ).toMatchObject({
      verdict: "no_cumple",
      sources: [{ quote: "Carga mínima de 30 créditos." }],
    });
  });

  it("counts a course in two matches once for the minimum load", () => {
    const load = (id: string, minimum: string) =>
      rule(
        id,
        "minimum_load",
        { mode: "credits", system: "ECTS", minimum },
        `Carga mínima de ${minimum} créditos.`,
      );
    const again = (credits: string) =>
      version([
        match("a", [est], [stat]),
        match(
          "b",
          [lab],
          [{ ...stat, editionId: "another", creditsValue: credits }],
        ),
      ]);
    // Twice would be 12, and the two rules would be met.
    const brief = build(again("6.0"), [load("a", "10"), load("b", "9")]);
    expect(brief.load).toMatchObject({
      verdict: "no_cumple",
      sources: [
        { quote: "Carga mínima de 10 créditos." },
        { quote: "Carga mínima de 9 créditos." },
      ],
    });
    expect(copy(brief)).toContain("Carga mínima de 9 créditos.");
    expect(write(brief, "es")).toContain("Carga mínima de 9 créditos.");
    // With two amounts, none is chosen.
    expect(build(again("7"), [load("a", "10")]).load).toMatchObject({
      verdict: "no_se_puede_comprobar",
    });
  });

  it("is the one of the course that nothing else explains", () => {
    // The first rule is met by the known course; the second does not cover it.
    const brief = build(
      version([
        match(
          "a",
          [est],
          [item("STAT", "Statistics", "6", { period: "desconocido" }), lab],
        ),
      ]),
      [
        SEMESTERS,
        rule("z", "period", { compatible: { S2: ["S2"] } }, "Solo S2."),
      ],
    );
    expect(rulesOf(brief)).toMatchObject([{ source: { quote: "Solo S2." } }]);
  });
});

describe("what is ready (review, 3 and 4)", () => {
  it("needs a quote of every course, each with its title", () => {
    const partial = match("a", [est], [stat, lab], {
      citations: [cite("STAT", "Inferencia"), cite("EST", "Contrastes")],
    });
    const brief = build(version([partial]));
    expect(brief.ready).toEqual([]);
    expect(copy(brief)).toContain(
      "No hay una cita de la guía de Statistics Lab",
    );

    const whole = build(version([match("a", [est], [stat, lab])]));
    expect(whole.ready).toHaveLength(1);
    expect(whole.ready[0]?.quotes.map((q) => q.course.title)).toEqual([
      "Statistics",
      "Statistics Lab",
      "Estadística",
    ]);
    expect(copy(whole)).toMatch(/Statistics Lab: .*«Temario de Statistics Lab/);
  });

  it("does not give the quote of a shared page to one of its courses", () => {
    const url = "https://guias.example.test/catalogo";
    const shared = [stat, lab].map((c) => ({
      ...c,
      sourceUrl: url,
      extractionId: null,
    }));
    const brief = build(
      version([
        match("a", [est], shared, {
          citations: [
            cite("EST", "Contrastes"),
            { ...cite("X", "Inferencia"), sourceUrl: url, fragmentId: null },
          ],
        }),
      ]),
    );
    expect(rowOf(brief).quotes.map((q) => q.course.title)).toEqual([
      "Estadística",
    ]);
    expect(brief.ready).toEqual([]);
  });

  it("leaves out a row whose guide of another year is being asked about", () => {
    const old = item("STAT", "Statistics", "12", { academicYear: "2026-27" });
    const brief = build(version([match("a", [est], [old])]));
    expect(briefQuestions(brief).map((q) => q.kind)).toEqual(["curso"]);
    expect(brief.ready).toEqual([]);
    expect(brief.ask).toHaveLength(1);
    expect(copy(brief)).toContain("La guía de Statistics es de 2026/27");
  });
});

const edition = (
  editionId: string,
  more: Partial<EditionFacts> = {},
): EditionFacts => ({
  editionId,
  academicYear: "2027-28",
  publishedAt: `2026-06-0${editionId.length}T00:00:00.000Z`,
  creditsValue: "6",
  creditsSystem: "ECTS",
  period: "S1",
  languages: ["Inglés"],
  sourceUrl: `https://guias.example.test/${editionId}`,
  readOn: "2026-12-02T09:00:00.000Z",
  texts: [],
  ...more,
});
const reading = (value: string, section = "Tiempo de trabajo") => [
  { field: "section", text: value, place: { page: null, section } },
];

describe("hours and languages of two guides (review, 5)", () => {
  it.each([
    "Prácticas: 1.500 horas",
    "Prácticas: 1,500 hours",
    "Prácticas: 10-20 horas",
    "Prácticas: 10 a 20 horas",
    "150 horas de trabajo, de las que las prácticas son el 20 %",
    "Las prácticas se entregan 48 horas antes",
    "Teoría y prácticas: 60 horas",
    "Prácticas y seminarios: 60 horas",
    "Prácticas: 2 h/semana",
    "Prácticas: 2 horas semanales",
    "Prácticas: 2 horas\nDos sesiones por semana",
    "Prácticas: 20 horas\nLas prácticas se entregan 48 horas antes",
    "Prácticas: hasta 20 horas",
    "Prácticas: 20 horas (30 % de la asignatura)",
  ])("says nothing of «%s»", (value) => {
    expect(practiceHours(reading(value))).toBeNull();
  });

  it("reads the unit in the title of the section", () => {
    expect(
      practiceHours(reading("Prácticas: 2 horas", "Horas semanales")),
    ).toBeNull();
  });

  it.each([
    ["Prácticas: 28 horas", "28"],
    ["Clases prácticas: 28 horas.", "28"],
    ["- Prácticas de laboratorio: 12,5 h", "12.5"],
    ["Laboratory work: 20 hours", "20"],
    ["Teoría: 30 horas\nPrácticas: 20 horas", "20"],
  ])("reads «%s»", (value, hours) => {
    expect(practiceHours(reading(value))?.hours).toBe(hours);
  });

  it("compares only the same kind of hours", () => {
    const change = (before: string, after: string) =>
      editionChange(
        edition("a", { texts: reading(before) }),
        [edition("bb", { texts: reading(after) })],
        "2027-28",
      )?.differences;
    expect(change("Prácticas: 28 horas", "Prácticas: 20 horas")).toEqual([
      { kind: "practicas", from: "28", to: "20" },
    ]);
    expect(change("Prácticas: 28 horas", "Prácticas: 2 h/semana")).toBe(
      undefined,
    );
    expect(change("Prácticas: 28 horas", "Laboratorio: 10 horas")).toBe(
      undefined,
    );
  });

  it("knows a language by any of its names", () => {
    const change = (before: string[], after: string[]) =>
      editionChange(
        edition("a", { languages: before }),
        [edition("bb", { languages: after })],
        "2027-28",
      )?.differences;
    expect(change(["Castellano"], ["español"])).toBeUndefined();
    expect(change(["Inglés", "Español"], ["Spanish / English"])).toBe(
      undefined,
    );
    // Not understood: it may be the same one.
    expect(change(["Inglés"], ["Según el grupo"])).toBeUndefined();
    expect(change(["Castellano"], ["Inglés"])).toMatchObject([
      { kind: "idioma", from: "Castellano", to: "Inglés" },
    ]);
  });
});

describe("the names of two guides (review, 6, 8 and 9)", () => {
  const change = (
    cited: Partial<EditionFacts>,
    other: Partial<EditionFacts>,
    course = "EST",
  ) => {
    const found = editionChange(
      edition("a", cited),
      [edition("bb", other)],
      "2027-28",
    );
    if (!found) throw new Error("no change");
    return build(version([match("a", [est], [stat, lab])]), [], {
      changes: new Map([[`edition-${course}`, found]]),
    });
  };

  it("uses their role when the year and the day are the same", () => {
    const brief = change({}, { creditsValue: "4" });
    const body = write(brief, "es");
    expect(body).toContain(
      "6 ECTS, como en la guía que usa mi propuesta, o 4 ECTS, como en la otra guía publicada de ese curso?",
    );
    expect(body).toContain(
      "- La guía que usa mi propuesta: https://guias.example.test/a",
    );
    expect(body).toContain(
      "- La otra guía publicada de ese curso: https://guias.example.test/bb",
    );
    const english = write(brief, "en");
    expect(english).toContain("6 ECTS, as in the guide my proposal uses");
    expect(english).toContain(
      "4 ECTS, as in the other guide published for that year",
    );
    expect(english).toContain(
      "- The other guide published for that year: https:",
    );
    expect(copy(brief)).toContain(
      "La otra guía publicada de ese curso https://guias.example.test/bb",
    );
  });

  it("does not repeat below what the question already says", () => {
    const only = write(change({}, { creditsValue: "4" }), "es");
    expect(only.match(/4 ECTS/g)).toHaveLength(1);
    const more = write(change({}, { creditsValue: "4", period: "S2" }), "es");
    expect(more.match(/4 ECTS/g)).toHaveLength(1);
    expect(more).toContain("de primer semestre a segundo semestre");
  });

  it("uses the day when it tells them apart, and the year when it can", () => {
    expect(
      write(
        change({}, { creditsValue: "4", readOn: "2026-12-20T09:00:00.000Z" }),
        "es",
      ),
    ).toContain("leída el 20 dic 2026");
    expect(
      write(change({ academicYear: "2026-27" }, { creditsValue: "4" }), "es"),
    ).toContain(
      "6 ECTS, como en la guía de 2026/27, o 4 ECTS, como en la guía de 2027/28?",
    );
  });

  it("says when both have the same address", () => {
    const url = "https://guias.example.test/misma";
    const brief = change(
      { sourceUrl: url },
      { sourceUrl: url, creditsValue: "4" },
    );
    expect(write(brief, "es")).toContain(
      `- Las dos guías tienen la misma dirección: ${url}`,
    );
    expect(write(brief, "en")).toContain(
      `- Both guides have the same address: ${url}`,
    );
    expect(copy(brief)).toContain("Las dos guías tienen la misma dirección");
  });

  it("never gives a guide without a year the one of the stay", () => {
    const brief = build(
      version([
        match(
          "a",
          [est],
          [item("STAT", "Statistics", "6", { academicYear: null })],
        ),
      ]),
    );
    expect(copy(brief)).toContain("Guía de destino sin curso indicado");
    expect(write(brief, "es")).toContain("Guía de destino sin curso indicado");
    expect(write(brief, "en")).toContain("Host course guide, year not stated");
    expect(`${copy(brief)}${write(brief, "es")}`).not.toContain(
      "Guía de destino el curso",
    );
  });

  it("names the languages in the language of the message", () => {
    const brief = change(
      { languages: ["Castellano"] },
      { languages: ["Inglés"] },
      "STAT",
    );
    expect(write(brief, "en")).toContain("from Spanish to English");
    expect(write(brief, "es")).toContain("de Castellano a Inglés");
  });
});

describe("questions and totals (review, 7, 10, 11 and 12)", () => {
  it("orders again what is left after leaving a question out", () => {
    const pair = (id: string, credits: string, system = "ECTS") =>
      match(
        id,
        [item(`O${id}`, `Origen ${id}`, credits, { creditsSystem: system })],
        [item(`D${id}`, `Destino ${id}`, "30")],
      );
    const questions = briefQuestions(
      build(version([pair("a", "3"), pair("b", "6", "CFU"), pair("c", "9")])),
    );
    expect(firstQuestion(questions)?.kind).toBe("propuesta");
    const targets = { "b:equivalencia": "nadie" } as const;
    const [message] = groupMessages(questions, targets);
    expect(message?.questions.map((q) => q.id)).toEqual([
      "c:equivalencia",
      "a:equivalencia",
    ]);
  });

  it("adds a destination course once although two matches have it", () => {
    const twice = (id: string, more: object = {}) =>
      match(
        id,
        [item(`O${id}`, `Origen ${id}`, "10")],
        [
          item("ALG", "Algorithms", "10", {
            courseId: "same",
            editionId: `edition-${id}`,
            ...more,
          }),
        ],
      );
    expect(build(version([twice("a"), twice("b")])).totals.destination).toEqual(
      { value: "10", system: "ECTS" },
    );
    // Two guides with different credits: it is not known which one counts.
    expect(
      build(version([twice("a"), twice("b", { creditsValue: "6" })])).totals
        .destination,
    ).toBeNull();
  });

  it("does not choose a teacher when two courses share the page", () => {
    const url = "https://guias.example.test/catalogo";
    const doubt = {
      id: "d",
      text: "¿Calculus tiene examen oral?",
      resolved: false,
      blockId: "a",
      sourceUrl: url,
    };
    const shared = [stat, lab].map((c) => ({ ...c, sourceUrl: url }));
    const questions = briefQuestions(
      build(version([match("a", [est], shared)], { doubts: [doubt] })),
    );
    expect(questions.find((q) => q.kind === "duda")).toMatchObject({
      to: "coordinacion",
      options: ["coordinacion", "oficina"],
      teacherOf: null,
    });
  });

  it("calls each match by its number in the copy", () => {
    const brief = build(
      version([
        match("a", [est], [stat, lab]),
        match("b", [item("P", "Dos", "6")], [item("Y", "Two", "20")]),
      ]),
    );
    expect(copy(brief)).toMatch(/Para decidir \(1\)\nEquivalencia 2\. Two/);
    expect(copy(brief)).toContain("Equivalencia 1. Statistics");
  });

  it("warns the student that their doubts go out in their own words (13)", () => {
    expect(t("intro", { number: 2 })).toMatch(/dudas que escribiste/);
  });
});
