import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../../messages/es.json";
import { sharesLanguage, taughtInEnglish } from "../../languages";
import {
  type GuidesInput,
  guidesView,
  ownGuidesView,
  periodFits,
} from "./guides";
import { type RulesInput, rulesView } from "./rules";

const edition = (id: string, extra = {}) => ({
  editionId: id,
  code: id.toUpperCase(),
  title: `Curso ${id}`,
  academicYear: "2026-27",
  creditsValue: "6",
  creditsSystem: "ECTS",
  periodNormalized: "S2" as const,
  languages: ["Inglés"],
  extractionId: `x-${id}`,
  sourceUrl: `https://uni.example/${id}`,
  capturedAt: new Date("2026-10-01T10:00:00Z"),
  ...extra,
});

const claim = (id: string, fragmentId: string) => ({
  id,
  fragmentId,
  quotedText: `cita ${id}`,
  rationale: `por qué ${id}`,
});

const block = (id: string, extra = {}) =>
  ({
    id,
    blockIndex: 0,
    originCourseEditionIds: ["own"],
    destinationCourseEditionIds: ["des"],
    originCreditsTotal: "6",
    claims: [claim("c1", "f-des"), claim("c2", "f-own")],
    ruleVerdicts: [],
    ...extra,
    // biome-ignore lint/suspicious/noExplicitAny: only the fields the view reads.
  }) as any;

const guides = (extra: Partial<GuidesInput> = {}): GuidesInput => ({
  analyses: [
    {
      id: "a1",
      destinationInstitutionId: "bo",
      blocks: [block("b1")],
      isPartial: false,
    },
  ],
  names: new Map([["bo", "Bolonia"]]),
  editions: [edition("own"), edition("des")],
  fragments: [
    { id: "f-des", extractionId: "x-des" },
    { id: "f-own", extractionId: "x-own" },
  ],
  drafts: [],
  context: { period: "S2", languages: ["Inglés B2"] },
  selected: null,
  ...extra,
});

describe("guides (M6-25)", () => {
  it("shows only what is quoted from that same guide", () => {
    const { sheet, asked } = guidesView(guides());
    expect(asked).toBe(false);
    expect(sheet?.quotes).toEqual([
      { key: "c1", text: "cita c1", means: "por qué c1" },
    ]);
    expect(sheet).toMatchObject({
      title: "Curso des",
      periodFits: true,
      languageFits: true,
      proposalHref: null,
      engineHref: "/estudiante/analisis/a1?bloque=b1",
    });
  });

  it("recognises a language by any of its names and never guesses", () => {
    const fits = (guide: string[], own: string[]) =>
      guidesView(
        guides({
          editions: [edition("own"), edition("des", { languages: guide })],
          context: { period: "S2", languages: own },
        }),
      ).sheet?.languageFits;
    expect(fits(["English"], ["Inglés"])).toBe(true);
    expect(fits(["EN"], ["Inglés B2"])).toBe(true);
    expect(fits(["Deutsch"], ["Alemán"])).toBe(true);
    expect(fits(["Castellano"], ["Español"])).toBe(true);
    expect(fits(["Español e inglés"], ["Inglés"])).toBe(true);
    expect(fits(["Italian"], ["Inglés (C1)", "Español"])).toBe(false);
    // One of the two is not understood: it is neither a «no» nor a «yes».
    expect(fits(["Klingon"], ["klingon"])).toBe("sin_equivalencia");
    expect(fits(["Klingon"], ["Inglés"])).toBe("sin_equivalencia");
    expect(fits(["Italian"], ["Klingon"])).toBe("sin_equivalencia");
    expect(fits(["Italian", "to be confirmed"], ["Inglés"])).toBe(
      "sin_equivalencia",
    );
  });

  it("takes a phrase it does not fully understand, or a loose code, as unknown", () => {
    const fits = (guide: string, own: string) => sharesLanguage([guide], [own]);
    // Codes that are also those of a country with another language.
    for (const code of ["SE", "SI", "EE", "BR", "NO", "YI"]) {
      expect(fits(code, "Inglés")).toBeNull();
      expect(taughtInEnglish([code])).toBeNull();
    }
    expect(fits("SV", "Sueco")).toBe(true);
    expect(fits("IT", "Inglés")).toBe(false);
    // Neither a «yes» nor a «no», not even with the same words on both sides:
    // they may both say that it is not known.
    for (const phrase of [
      "No se imparte en inglés",
      "Not English",
      "No inglés",
      "No consta",
      "Unknown",
      "Inglaterra",
      "English?",
      "¿Inglés?",
      "English on request",
      "English friendly",
      "English (0%)",
      "English (FR)",
      "No es inglés",
      "Nicht Englisch",
      "Not ENG",
      "Ei englanti",
      "en o es",
      "English, to be confirmed",
      "",
    ]) {
      expect(fits(phrase, "Inglés")).toBeNull();
      expect(fits(phrase, "Francés")).toBeNull();
      expect(fits(phrase, phrase.toLowerCase())).toBeNull();
      expect(taughtInEnglish([phrase])).toBeNull();
    }
    // How well it is spoken does not make it another language.
    expect(fits("English", "Inglés nativo")).toBe(true);
    expect(fits("Italian", "Inglés (lengua materna)")).toBe(false);
    for (const phrase of ["English (B2 level)", "Lengua inglesa", "Anglais"])
      expect(fits(phrase, "Inglés")).toBe(true);
  });

  it("reads the usual ways of writing a language", () => {
    for (const text of [
      "English (UK)",
      "English (EN)",
      "Inglés (EN)",
      "English - EN",
      "English (100%)",
      "Inglés 100 %",
      "Inglés (grupo bilingüe)",
      "Inglés técnico",
      "English – Italian",
      "English — Italian",
      "English*",
      "English only",
      "Englische Sprache",
      "Langue anglaise",
      "Limba engleză",
      "Engleski",
      "Inglise",
      "englanti",
      "Język angielski",
      "ENG",
      "ENG/GER",
      "EN, DE",
    ]) {
      expect([text, taughtInEnglish([text])]).toEqual([text, true]);
    }
    for (const text of ["GER", "deu", "Deutsche Sprache", "Italiano 100%"])
      expect([text, taughtInEnglish([text])]).toEqual([text, false]);
    expect(sharesLanguage(["GER"], ["Alemán"])).toBe(true);
    // The same language with an old code and with its own.
    expect(sharesLanguage(["RO"], ["Rumano"])).toBe(true);
    expect(sharesLanguage(["Română"], ["Rumano"])).toBe(true);
  });

  it("says that a guide is not in English only when it is known", () => {
    expect(taughtInEnglish(["Italiano", "Inglés"])).toBe(true);
    expect(taughtInEnglish(["Italiano", "No consta"])).toBeNull();
    expect(taughtInEnglish(["Italiano", "Francés"])).toBe(false);
    expect(taughtInEnglish([])).toBeNull();
  });

  it("does not guess what the guide or the student leave open", () => {
    const open = guidesView(
      guides({
        editions: [
          edition("own"),
          edition("des", { languages: [], periodNormalized: null }),
        ],
      }),
    ).sheet;
    expect(open?.languageFits).toBeNull();
    expect(open?.periodFits).toBeNull();
    expect(
      guidesView(guides({ context: { period: "S2", languages: [] } })).sheet
        ?.languageFits,
    ).toBeNull();
    expect(periodFits("S1", "S2")).toBe(false);
    expect(periodFits("S1", "anual")).toBe(true);
    expect(periodFits("anual", "S1")).toBe(false);
  });

  it("tells apart two blocks answered by the same guide", () => {
    const { groups } = guidesView(
      guides({
        analyses: [
          {
            id: "a1",
            destinationInstitutionId: "bo",
            blocks: [block("b1"), block("b2", { blockIndex: 1 })],
            isPartial: false,
          },
        ],
      }),
    );
    expect(groups[0]?.guides.map((g) => [g.key, g.selected])).toEqual([
      ["b1.des", true],
      ["b2.des", false],
    ]);
  });

  it("opens the guide asked for or the first one in the proposal", () => {
    const input = guides({
      analyses: [
        {
          id: "a1",
          destinationInstitutionId: "bo",
          blocks: [
            block("b1"),
            block("b2", { blockIndex: 1, destinationCourseEditionIds: ["d2"] }),
          ],
          isPartial: false,
        },
      ],
      editions: [edition("own"), edition("des"), edition("d2")],
      drafts: [
        {
          id: "p1",
          destinationInstitutionId: "bo",
          // biome-ignore lint/suspicious/noExplicitAny: only the edition matters.
          blocks: [{ destinationItems: [{ editionId: "d2" }] } as any],
        },
      ],
    });
    expect(guidesView(input).sheet).toMatchObject({
      title: "Curso d2",
      proposalHref: "/estudiante/propuestas/p1",
    });
    const asked = guidesView({ ...input, selected: "b1.des" });
    expect(asked.asked).toBe(true);
    expect(asked.sheet?.title).toBe("Curso des");
    // Someone else's or an old address falls back to the student's own.
    expect(guidesView({ ...input, selected: "zz.des" }).asked).toBe(false);
  });

  it("drops an address that is not a public web page", () => {
    const view = guidesView(
      guides({
        editions: [
          edition("own"),
          edition("des", { sourceUrl: "javascript:alert(1)" }),
        ],
      }),
    );
    expect(view.sheet?.href).toBeNull();
  });

  it("is empty without analyses", () => {
    expect(guidesView(guides({ analyses: [] }))).toEqual({
      groups: [],
      sheet: null,
      asked: false,
    });
  });
});

const rule = (id: string, extra = {}) => ({
  id,
  type: "period" as const,
  previousId: null,
  centreId: null,
  degreeId: null,
  studyPlanId: null,
  validFrom: "2026-01-01",
  validUntil: null,
  sourceUrl: "https://www.uni.example/norma",
  sourceQuote: `texto ${id}`,
  ...extra,
});

const rules = (extra: Partial<RulesInput> = {}): RulesInput => ({
  rules: [rule("r1")],
  scope: { centreId: "c1", degreeId: "d1", studyPlanId: null },
  today: "2026-12-26",
  analyses: [],
  names: new Map([["bo", "Bolonia"]]),
  titles: new Map([
    ["own", "Redes"],
    ["des", "Reti"],
  ]),
  selected: null,
  ...extra,
});

describe("rules (M6-25)", () => {
  it("leaves out the rules of other centres, degrees and plans", () => {
    const view = rulesView(
      rules({
        rules: [
          rule("all"),
          rule("mine", { centreId: "c1", degreeId: "d1" }),
          rule("other-centre", { centreId: "c2" }),
          rule("other-degree", { degreeId: "d2" }),
          rule("other-plan", { degreeId: "d1", studyPlanId: "p9" }),
        ],
      }),
    );
    expect(view.items.map((i) => [i.id, i.reach])).toEqual([
      ["all", "universidad"],
      ["mine", "grado"],
    ]);
  });

  it("puts what applies today first and says what no longer does", () => {
    const view = rulesView(
      rules({
        rules: [
          rule("old"),
          rule("new", { previousId: "old", validFrom: "2026-09-01" }),
          rule("past", { validUntil: "2026-12-25" }),
          rule("last-day", { validUntil: "2026-12-26" }),
          rule("next", { validFrom: "2027-01-01" }),
        ],
      }),
    );
    expect(view.items.map((i) => [i.id, i.state])).toEqual([
      ["new", "vigente"],
      ["last-day", "vigente"],
      ["next", "futura"],
      ["old", "caducada"],
      ["past", "caducada"],
    ]);
  });

  it("repeats what each analysis found for that rule, and nothing else", () => {
    const verdicts = (ruleId: string, verdict: string) => ({
      ruleVerdicts: [{ ruleId, type: "period", verdict }],
    });
    const { sheet } = rulesView(
      rules({
        analyses: [
          {
            id: "a1",
            destinationInstitutionId: "bo",
            blocks: [
              block("b1", verdicts("r1", "no_se_puede_comprobar")),
              block("b2", verdicts("another", "cumple")),
            ],
          },
        ],
      }),
    );
    expect(sheet?.quote).toBe("texto r1");
    expect(sheet?.host).toBe("uni.example");
    expect(sheet?.uses).toEqual([
      {
        destinationId: "bo",
        destination: "Bolonia",
        rows: [
          {
            key: "b1",
            destination: ["Reti"],
            origin: ["Redes"],
            verdict: "no_se_puede_comprobar",
            href: "/estudiante/analisis/a1?bloque=b1",
          },
        ],
      },
    ]);
  });
});

describe("the student's own guides", () => {
  const credits = { value: "6", system: "ECTS" };
  const course = (title: string, extra = {}) => ({
    title,
    credits: null,
    outsidePlan: false,
    ...extra,
  });
  const t = createTranslator({
    locale: "es",
    messages,
    namespace: "StudentOwnGuides",
  });

  it("does not wait for the guide of a course outside the plan", () => {
    const view = ownGuidesView(
      [
        course("Redes", { credits }),
        course("Bases de Datos"),
        course("Dibujo", { outsidePlan: true }),
      ],
      { planKnown: true },
    );
    expect(view.have.map((c) => c.title)).toEqual(["Redes"]);
    expect(view.missing.map((c) => c.title)).toEqual(["Bases de Datos"]);
    expect(view.outside.map((c) => c.title)).toEqual(["Dibujo"]);
    expect(view.heading).toBe("missing");
  });

  it("does not say all the guides are there when a course is outside", () => {
    const outside = course("Dibujo", { outsidePlan: true });
    expect(
      ownGuidesView([course("Redes", { credits }), outside], {
        planKnown: true,
      }).heading,
    ).toBe("outside");
    expect(
      ownGuidesView([course("Redes", { credits })], { planKnown: true })
        .heading,
    ).toBe("all");
    expect(t("outside", { courses: "Dibujo", count: 1 })).toBe(
      "Dibujo no figura en tu plan actual",
    );
    expect(t("outsideBody", { count: 1 })).toBe(
      "Mientras siga en tu selección sin ser de tu plan, no podemos compararla con tus destinos. Revisa tu selección o tu plan.",
    );
  });

  it("does not call a guide missing while the plan is unknown", () => {
    const view = ownGuidesView(
      [course("Redes", { credits }), course("Dibujo"), course("Física")],
      { planKnown: false },
    );
    expect(view.have.map((c) => c.title)).toEqual(["Redes"]);
    expect(view.missing).toEqual([]);
    expect(view.outside).toEqual([]);
    expect(view.unknown.map((c) => c.title)).toEqual(["Dibujo", "Física"]);
    expect(view.heading).toBe("unknown");
    expect(t("unknown", { courses: "Dibujo", count: 1 })).toBe(
      "No se puede comprobar si Dibujo pertenece a tu plan actual",
    );
    expect(t("unknownBody", { count: 1 })).not.toMatch(
      /no hemos encontrado|vuelve a analizar/i,
    );
  });
});
