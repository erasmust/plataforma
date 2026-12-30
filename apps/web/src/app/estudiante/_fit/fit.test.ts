import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../messages/es.json";
import {
  comparedWith,
  courseFit,
  type FitEdition,
  type FitStudent,
  type GuideFact,
} from "./fit";
import { clashes, clashText, fitText, syllabusText } from "./fit-text";

const guide = (over: Partial<FitEdition> = {}): FitEdition => ({
  extractionId: "x",
  periodNormalized: "S1",
  periodRaw: null,
  languages: ["English"],
  sourceUrl: "https://guia.example/x",
  academicYear: "2026-27",
  ...over,
});
const student = (over: Partial<FitStudent> = {}): FitStudent => ({
  period: "S1",
  languages: ["Inglés"],
  academicYear: "2026-27",
  ...over,
});
const fact = (
  field: GuideFact["field"],
  text: string,
  over: Partial<GuideFact> = {},
): GuideFact => ({
  id: `${field}-${text}`,
  extractionId: "x",
  field,
  section: null,
  text,
  ...over,
});
const t = createTranslator({
  locale: "es",
  messages,
  namespace: "StudentFit",
});
const said = (...args: Parameters<typeof courseFit>) =>
  fitText(courseFit(...args), t);

describe("semester of a guide against the stay", () => {
  it.each([
    ["S1", "S1", "encaja", "Se da en el primer semestre"],
    [
      "S2",
      "S1",
      "choca",
      "Se da en el segundo semestre y tú vas en el primero",
    ],
    ["S1", "S2", "choca", "Se da en el primer semestre y tú vas en el segundo"],
    [
      "S2",
      "anual",
      "encaja",
      "Se da en el segundo semestre, dentro de tu curso",
    ],
    ["anual", "anual", "encaja", "Dura todo el curso"],
    [
      "anual",
      "S1",
      "choca",
      "Dura todo el curso y tú vas solo en el primer semestre",
    ],
    ["desconocido", "S1", "no_consta", "No consta en qué semestre se da"],
    [
      "S2",
      "desconocido",
      "no_consta",
      "Se da en el segundo semestre; no nos has dicho cuándo vas",
    ],
    [
      "anual",
      "desconocido",
      "no_consta",
      "Dura todo el curso; no nos has dicho cuándo vas",
    ],
  ] as const)("%s in a stay of %s: %s", (taught, stay, state, text) => {
    const args = [
      guide({ periodNormalized: taught }),
      [],
      student({ period: stay }),
    ] as const;
    expect(courseFit(...args).period.state).toBe(state);
    expect(said(...args)[0]).toBe(text);
  });

  it.each([
    "Autumn, Spring",
    "Høst og vår",
    "Autumn and spring",
    "Winter or summer semester",
    "First and second semester",
    "Semesters 1 and 2",
    "Primer y segundo cuatrimestre",
    "Ambos semestres",
    "Autumn 2026 and spring 2027",
  ])("asks to confirm when the guide only names both: %s", (periodRaw) => {
    const edition = guide({ periodNormalized: "desconocido", periodRaw });
    expect(courseFit(edition, [], student()).period).toMatchObject({
      state: "no_consta",
      kind: "dos",
    });
    // Whatever it means, a whole year holds it.
    const year = [edition, [], student({ period: "anual" })] as const;
    expect(courseFit(...year).period.state).toBe("encaja");
    expect(said(...year)[0]).toBe(
      "La guía nombra los dos semestres, dentro de tu curso",
    );
  });

  it.each(["Every semester", "Cada semestre", "Jedes Semester"])(
    "fits any stay when it is taught in each one: %s",
    (periodRaw) => {
      const edition = guide({ periodNormalized: "desconocido", periodRaw });
      for (const period of ["S1", "S2", "anual"] as const)
        expect(courseFit(edition, [], student({ period })).period.state).toBe(
          "encaja",
        );
    },
  );

  it.each([
    "Trimestre de invierno",
    "Every semester if enough students enrol",
    "Not every semester",
    "Spring",
    "Not offered in autumn or spring",
    "Autumn 2026. Not offered in spring 2027",
    "Autumn or spring, if enough students enrol",
    "Spring semester, first semester of the master",
    "Ni en otoño ni en primavera",
  ])("never decides on words it does not understand: %s", (periodRaw) => {
    const edition = guide({ periodNormalized: "desconocido", periodRaw });
    // Not even for a whole year, which holds both semesters.
    for (const period of ["S1", "anual"] as const)
      expect(courseFit(edition, [], student({ period })).period).toMatchObject({
        state: "no_consta",
        kind: "sin_situar",
      });
  });
});

describe("language of a guide against the profile", () => {
  it.each([
    [["English"], ["Inglés B2"], "encaja", "En inglés"],
    [
      ["Norwegian"],
      ["Inglés"],
      "choca",
      "En noruego, que no está en tu perfil",
    ],
    [
      ["Norwegian", "English"],
      ["Inglés"],
      "encaja",
      "En noruego, inglés: hablas al menos uno",
    ],
    [[], ["Inglés"], "no_consta", "No consta el idioma"],
    [
      ["Norwegian"],
      [],
      "no_consta",
      "En noruego; no nos has dicho qué idiomas hablas",
    ],
    [
      ["English if requested"],
      ["Francés"],
      "no_consta",
      "En English if requested; no podemos compararlo con tu perfil",
    ],
  ] as const)("%s for %s: %s", (languages, own, state, text) => {
    const args = [
      guide({ languages: [...languages] }),
      [],
      student({ languages: [...own] }),
    ] as const;
    expect(courseFit(...args).language.state).toBe(state);
    expect(said(...args)[1]).toBe(text);
  });
});

describe("the level a guide asks for", () => {
  const read = (guideSays: string[], own: string[], quote?: string) => {
    const args = [
      guide({ languages: guideSays }),
      quote ? [fact("languages", quote)] : [],
      student({ languages: own }),
    ] as const;
    return [courseFit(...args).language.state, said(...args)[1]];
  };

  it.each([
    [["English C1"], ["Inglés A1"], "En inglés C1; tu perfil dice A1"],
    [
      ["English B2"],
      ["Inglés"],
      "En inglés B2; tu perfil no dice qué nivel tienes",
    ],
    [
      ["English C1"],
      ["B1 en inglés, nativo en español"],
      "En inglés C1; tu perfil dice B1",
    ],
    [
      ["English C1"],
      ["Inglés B2, Francés A1"],
      "En inglés C1; tu perfil dice B2",
    ],
    [
      ["English B2"],
      ["Inglés A2 y Español nativo"],
      "En inglés B2; tu perfil dice A2",
    ],
    [
      ["English B2"],
      ["Inglés, Francés C1"],
      "En inglés B2; tu perfil no dice qué nivel tienes",
    ],
    [["B2 English"], ["Inglés B1"], "En inglés B2; tu perfil dice B1"],
    [["English B2/C1"], ["Inglés B2"], "En inglés B2/C1; tu perfil dice B2"],
    [
      ["English B2", "Norwegian"],
      ["Inglés A2"],
      "En inglés B2, noruego; tu perfil dice A2",
    ],
  ])("%s for %s is neither a fit nor a clash", (guideSays, own, text) => {
    expect(read(guideSays, own)).toEqual(["no_consta", text]);
  });

  it.each([
    [["English B2"], ["Inglés B2"], "En inglés B2"],
    [["English B2"], ["Inglés A2", "Inglés C1"], "En inglés B2"],
    [["English C1"], ["Inglés nativo"], "En inglés C1"],
    [["English B2"], ["Inglés B2, Francés A1"], "En inglés B2"],
    [["English"], ["Inglés A1"], "En inglés"],
    [
      ["English C1", "Norwegian"],
      ["Inglés A1", "Noruego"],
      "En inglés C1, noruego: hablas al menos uno",
    ],
  ])("%s for %s fits", (guideSays, own, text) => {
    expect(read(guideSays, own)).toEqual(["encaja", text]);
  });

  it("reads it from the quote when the language came without it", () => {
    expect(read(["English"], ["Inglés"], "English (minimum B2)")).toEqual([
      "no_consta",
      "En inglés B2; tu perfil no dice qué nivel tienes",
    ]);
    expect(
      read(["English", "Spanish"], ["Español"], "Spanish. English B2"),
    ).toEqual(["encaja", "En inglés B2, español: hablas al menos uno"]);
  });

  it.each([
    "English. B2 recommended",
    "English\nLevel: B2",
    "Language of instruction: English; minimum B2",
    "Minimum level: B2",
    "English, group C1. Level B2",
    "English, group C1 and level B2",
  ])("does not drop the level of «%s»", (quote) => {
    expect(read(["English"], ["Inglés B1"], quote)).toEqual([
      "no_consta",
      "En inglés B2; tu perfil dice B1",
    ]);
  });

  it.each([
    "English, group C1",
    "Taught in English. Group C1",
    "English, groups B2 and C1",
    "Inglés, aula C1",
  ])("does not read a level in «%s»", (quote) => {
    expect(read(["English"], ["Inglés B1"], quote)).toEqual([
      "encaja",
      "En inglés",
    ]);
  });

  it("does not hide another language behind its level", () => {
    expect(read(["Norwegian B2"], ["Inglés"])).toEqual([
      "choca",
      "En noruego B2, que no está en tu perfil",
    ]);
  });
});

describe("a rule of the university is not a fact", () => {
  const rule = { quote: "Se admite.", href: "https://norma.example/" };

  it("says the fact, but no longer as a clash, when a rule admits it", () => {
    const edition = guide({ periodNormalized: "anual" });
    const fit = courseFit(edition, [], student(), {
      period: [rule],
    });
    expect(fit.period).toMatchObject({
      state: "encaja",
      kind: "admitido",
      rules: [rule],
    });
    expect(fitText(fit, t)[0]).toBe(
      "Dura todo el curso y tú vas solo en el primer semestre, pero una norma de tu universidad lo admite",
    );
    expect(clashes(fit)).toEqual([]);
  });
});

describe("what a guide is compared with", () => {
  it("names the semester in the short notice of a clash", () => {
    const fit = courseFit(
      guide({ periodNormalized: "S2", languages: ["Norwegian"] }),
      [],
      student(),
    );
    expect(clashText(clashes(fit), fit.period.stay, t)).toEqual([
      "no cabe en el primer semestre",
      "otro idioma",
    ]);
  });

  it("says the year of a guide of another one, and only then", () => {
    expect(said(guide({ academicYear: "2025-26" }), [], student())).toEqual([
      "Se da en el primer semestre",
      "En inglés",
      "La guía es del curso 2025/26",
    ]);
    expect(said(guide(), [], student())).toHaveLength(2);
  });

  const stay = (period: FitStudent["period"], academicYear = "2026-27") => ({
    period,
    academicYear,
  });
  it.each([
    ["perfil", stay("S1"), stay("S2"), "primer semestre"],
    ["propuesta", stay("S2"), stay("S1"), "segundo semestre"],
    ["propuesta", stay("anual"), stay("S1"), "curso completo"],
    ["perfil", stay("desconocido"), stay("S1"), "sin semestre indicado"],
    ["perfil", stay("S1"), stay("S1", "2027-28"), "curso 2026/27"],
    ["propuesta", stay("S1", "2027-28"), stay("S1"), "curso 2027/28"],
    [
      "propuesta",
      stay("S2", "2027-28"),
      stay("S1"),
      "segundo semestre, curso 2027/28",
    ],
  ] as const)(
    "names what only the %s says when both differ: %j",
    (of, mine, other, text) => {
      const compared = comparedWith(of, mine, other);
      expect(said(guide(), [], student({ ...mine, compared }))).toContain(
        `Comparado con tu ${of}: ${text}`,
      );
    },
  );

  it("does not name the stay when both are the same or there is only one", () => {
    expect(comparedWith("perfil", stay("S1"), stay("S1"))).toBeNull();
    expect(comparedWith("perfil", stay("S1"), null)).toBeNull();
  });
});

describe("what fits by its topics but not by the stay", () => {
  const fit = (over: Partial<FitEdition>) =>
    courseFit(guide(over), [], student());

  it.each([
    [[{ periodNormalized: "S2" }], "pero el semestre no."],
    [[{ languages: ["Norwegian"] }], "pero el idioma no."],
    [
      [{ periodNormalized: "S2" }, { languages: ["Norwegian"] }],
      "pero ni el semestre ni el idioma lo hacen.",
    ],
  ] as [Partial<FitEdition>[], string][])("says so of %j", (guides, text) => {
    expect(syllabusText(guides.map(fit), t)).toBe(
      `El temario puede encajar, ${text}`,
    );
  });

  it("says nothing when nothing clashes", () => {
    expect(syllabusText([fit({}), fit({ languages: [] })], t)).toBeNull();
  });
});

describe("previous knowledge", () => {
  const requirement = (section: string | null, text: string) =>
    courseFit(guide(), [fact("section", text, { section })], student())
      .requirements;

  it.each([
    ["Prerequisites", "Calculus 1.", "obligatorio"],
    ["Required Previous Knowledge", "Operating systems.", "obligatorio"],
    ["Recommended previous knowledge:", "Basic Python.", "recomendado"],
    ["1.8. Requisitos previos", "Haber cursado Cálculo.", "obligatorio"],
    ["Prerequisites", "None", "ninguno"],
    ["Requisitos previos", "No hay.", "ninguno"],
    ["Prerequisites", "Calculus is recommended.", "sin_precisar"],
  ])("%s · %s: %s", (section, text, kind) => {
    expect(requirement(section, text)).toEqual([{ kind, quote: text }]);
  });

  it.each([
    [null, "Prerequisites: calculus"],
    ["Learning outcomes", "Prerequisites are explained in class."],
    ["Prerequisites for the degree of Master", "A bachelor."],
    ["Credits and prerequisites", "6 ECTS"],
  ])("says nothing under a heading that is not one: %s", (section, text) => {
    expect(requirement(section, text)).toEqual([]);
  });

  it("cuts a long quote and marks the cut", () => {
    const [long] = requirement(
      "Prerequisites",
      "Calculus and algebra. ".repeat(40),
    );
    expect(long?.quote.length).toBeLessThan(300);
    expect(long?.quote).toMatch(/^Calculus and algebra\. .* \[…\]$/);
  });

  it("does not change whether the course fits (D49)", () => {
    const facts = [
      fact("section", "Operating systems.", {
        section: "Required previous knowledge",
      }),
    ];
    const fit = courseFit(guide(), facts, student());
    expect(fit.state).toBe("encaja");
    expect(clashes(fit)).toEqual([]);
    expect(fitText(fit, t)[2]).toBe("Pide conocimientos previos");
  });
});

describe("the quotes of the guide", () => {
  it("takes each one from the guide of the course and the reviewed fragment", () => {
    const facts = [
      fact("period", "Spring", { id: "p1" }),
      fact("period", "Autumn", { id: "p2" }),
      fact("languages", "Norwegian", { extractionId: "other" }),
      fact("languages", "English"),
    ];
    const fit = courseFit(
      guide({ fieldFragmentRefs: { period: ["p2"] } }),
      facts,
      student(),
    );
    expect(fit.period.quotes).toEqual(["Autumn"]);
    expect(fit.language.quotes).toEqual(["English"]);
    expect(fit.href).toBe("https://guia.example/x");
  });

  it("keeps each fragment apart: together they are in no guide", () => {
    const facts = [
      fact("period", "Autumn", { id: "p1" }),
      fact("period", "10 weeks", { id: "p2" }),
      fact("period", "Autumn", { id: "p3" }),
    ];
    expect(courseFit(guide(), facts, student()).period.quotes).toEqual([
      "Autumn",
      "10 weeks",
    ]);
  });

  it("has none when the guide does not say it", () => {
    const fit = courseFit(
      guide({ periodNormalized: "desconocido", languages: [] }),
      [],
      student(),
    );
    expect([fit.period.quotes, fit.language.quotes]).toEqual([[], []]);
    expect(fit.state).toBe("no_consta");
  });
});

it("one clash weighs more than what fits or is unknown", () => {
  const fit = courseFit(
    guide({ periodNormalized: "S2", languages: [] }),
    [],
    student(),
  );
  expect(fit.state).toBe("choca");
  expect(clashes(fit)).toEqual(["period"]);
});
