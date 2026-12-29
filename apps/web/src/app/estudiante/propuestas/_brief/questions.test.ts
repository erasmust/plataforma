import { containsForbiddenAcademicStatusTerm } from "@ea/mobility";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../../messages/es.json";
import { proposalBrief } from "./brief";
import type { EditionChange } from "./edition-change";
import { item, match, RULE, ruleChecks, version } from "./fixture";
import { briefQuestions, firstQuestion, groupMessages } from "./questions";
import { type BriefCopy, shortQuote, writeMessage } from "./say";

const t = createTranslator({
  locale: "es",
  messages,
  namespace: "StudentBrief",
}) as unknown as BriefCopy;

const est = item("EST", "Estadística II", "6");
const ia = item("IA", "Inteligencia Artificial", "6");
const red = item("RED", "Redes", "6");
const doubt = (id: string, text: string, blockId: string | null, url = "") => ({
  id,
  text,
  resolved: false,
  blockId,
  sourceUrl: url || null,
});

/** Close to a real case: 10 ECTS courses, one of them without language. */
function scenario() {
  const net = item("INF142", "Computer Networks", "10", {
    academicYear: "2026-27",
  });
  const snapshot = version(
    [
      match("redes", [red], [net]),
      match("estadistica", [est, ia], [item("STAT110", "Statistics", "10")]),
      match(
        "lista",
        [item("SO", "Sistemas Operativos", "6")],
        [item("INF113", "Operating Systems", "6")],
      ),
    ],
    {
      doubts: [
        doubt(
          "d1",
          "¿Se pueden hacer las prácticas a distancia?",
          "redes",
          net.sourceUrl ?? "",
        ),
        doubt("d2", "La guía no menciona prácticas.", "redes"),
      ],
    },
  );
  const edition = snapshot.editions.find((e) => e.code === "INF142");
  if (edition) edition.languages = [];
  return proposalBrief({
    snapshot,
    versionNumber: 2,
    checks: ruleChecks({
      block_credits: {
        verdict: "no_cumple",
        blocks: [
          [1, "no_cumple"],
          [2, "no_cumple"],
        ],
      },
      minimum_load: { verdict: "cumple" },
    }),
    outdated: [],
    changes: new Map(),
  });
}

const trip = {
  origin: "Universidad Ficticia de Madrid",
  destination: "University of Fiordo",
  academicYear: "2027-28",
  period: "S1",
} as const;

describe("briefQuestions (M6-34)", () => {
  it("asks first for the answer most credits wait for, and says why", () => {
    const questions = briefQuestions(scenario());
    expect(questions.map((q) => q.id)).toEqual([
      "estadistica:equivalencia",
      "redes:asignatura:edition-INF142:0",
      "redes:duda:d1",
      "redes:equivalencia",
      "curso",
    ]);
    expect(firstQuestion(questions)).toEqual({
      kind: "primero",
      courses: ["Estadística II", "Inteligencia Artificial"],
      credits: { value: "12", system: "ECTS" },
    });
  });

  it("does not claim a first one when they weigh the same or cannot be compared", () => {
    const two = (system: string) =>
      briefQuestions(
        proposalBrief({
          snapshot: version([
            match("a", [est], [item("X", "X", "10")]),
            match(
              "b",
              [{ ...red, creditsSystem: system }],
              [item("Y", "Y", "10")],
            ),
          ]),
          versionNumber: 1,
          checks: ruleChecks({ minimum_load: { verdict: "cumple" } }),
          outdated: [],
          changes: new Map(),
        }),
      );
    expect(firstQuestion(two("ECTS"))?.kind).toBe("iguales");
    expect(firstQuestion(two("CFU"))?.kind).toBe("propuesta");
    expect(two("CFU").map((q) => q.id)).toEqual([
      "a:equivalencia",
      "b:equivalencia",
    ]);
    expect(firstQuestion(two("ECTS").slice(0, 1))?.kind).toBe("una");
    expect(firstQuestion([])).toBeNull();
  });

  it("joins what goes to the same person and lets the student move or drop it", () => {
    const questions = briefQuestions(scenario());
    expect(
      groupMessages(questions, {}).map((m) => [m.key, m.questions.length]),
    ).toEqual([
      ["coordinacion", 2],
      ["oficina", 2],
      ["profesorado:Computer Networks", 1],
    ]);
    const moved = groupMessages(questions, {
      "redes:duda:d1": "coordinacion",
      curso: "nadie",
    });
    expect(moved.map((m) => [m.key, m.questions.length])).toEqual([
      ["coordinacion", 3],
      ["oficina", 1],
    ]);
  });
});

describe("writeMessage (M6-34)", () => {
  const write = (lang: "es" | "en", index: number) => {
    const message = groupMessages(briefQuestions(scenario()), {})[index];
    if (!message) throw new Error("no message");
    return writeMessage(t, lang, trip, message);
  };

  it("opens with the decision and puts the quote right below", () => {
    const { subject, body } = write("es", 0);
    expect(subject).toBe(
      "Erasmus en University of Fiordo 2027/28: 2 preguntas sobre asignaturas",
    );
    const lines = body.split("\n").filter(Boolean);
    expect(lines[0]).toBe("Hola:");
    expect(lines[1]).toBe(
      "1. ¿Puedo cursar Statistics (STAT110, 10 ECTS) por Estadística II (EST, 6 ECTS) e Inteligencia Artificial (IA, 6 ECTS)?",
    );
    expect(lines[2]).toBe(
      "- Créditos: 10 ECTS en destino por 12 ECTS aquí. No se ajusta a esta norma:",
    );
    expect(lines[3]).toBe(`- «${RULE.quote}» ${RULE.url}`);
    expect(lines[4]).toMatch(
      /^- Guía de destino 2027\/28, leída el 2 dic 2026: «Temario de Statistics.*» https:/,
    );
    expect(body).toContain("- Duda apuntada: La guía no menciona prácticas.");
  });

  it("writes to the destination in English, with what the guide leaves out", () => {
    const { body } = write("en", 1);
    expect(body).toContain(
      "1. In which language will Computer Networks (INF142) be taught in 2027/28?",
    );
    expect(body).toContain("- The guide does not state the language.");
    expect(body).toContain("Host course guide 2026/27, read on 2 Dec 2026");
    expect(body).toContain("I have read guides from another year.");
  });

  it("does not pretend to translate the doubt of the student", () => {
    expect(write("en", 2).body).toContain(
      "[Translate your question: «¿Se pueden hacer las prácticas a distancia?»]",
    );
    expect(write("es", 2).body).toMatch(
      /^Hola:\n\n¿Se pueden hacer las prácticas a distancia\?/,
    );
  });

  it("asks exactly about the credits that change between two guides", () => {
    const change: EditionChange = {
      cited: "newer",
      older: {
        year: "2025-26",
        readOn: null,
        href: "https://guias.example.test/a#:~:text=6%20ECTS",
        section: "Créditos",
      },
      newer: {
        year: "2026-27",
        readOn: null,
        href: "https://guias.example.test/b#page=2",
        section: "Créditos",
      },
      differences: [
        {
          kind: "creditos",
          from: { value: "6", system: "ECTS" },
          to: { value: "4", system: "ECTS" },
        },
        { kind: "practicas", from: "40", to: "20" },
      ],
    };
    const brief = proposalBrief({
      snapshot: version([
        match(
          "a",
          [item("EST", "Estadística II", "4", { academicYear: "2026-27" })],
          [item("X", "Stats", "4")],
        ),
      ]),
      versionNumber: 1,
      checks: ruleChecks({ minimum_load: { verdict: "cumple" } }),
      outdated: ["a"],
      changes: new Map([["edition-EST", change]]),
    });
    const [message] = groupMessages(briefQuestions(brief), {});
    if (!message) throw new Error("no message");
    // «The guides have changed» is not a second question about the same thing.
    expect(brief.decide[0]?.points[0]).toMatchObject({ kind: "estado" });
    expect(message.questions.map((q) => q.kind)).toEqual(["edicion"]);
    const { body, subject } = writeMessage(t, "es", trip, message);
    expect(subject).toMatch(/pregunta sobre Estadística II$/);
    expect(body).toContain(
      "¿Qué créditos cuentan para Estadística II (EST) en 2027/28: 6 ECTS, como en la guía de 2025/26, o 4 ECTS, como en la de 2026/27?",
    );
    expect(body).toContain(
      "La guía de Estadística II cambia entre 2025/26 y 2026/27: créditos, de 6 ECTS a 4 ECTS y prácticas, de 40 a 20 horas.",
    );
    expect(body).toContain(
      "Guía de origen 2025/26: https://guias.example.test/a\n",
    );
    expect(body).toContain("https://guias.example.test/b#page=2");
  });

  it("leaves gaps for the name and invents no address or status", () => {
    for (const lang of ["es", "en"] as const)
      for (const index of [0, 1, 2]) {
        const { subject, body } = write(lang, index);
        expect(body).toContain(lang === "es" ? "[tu nombre]" : "[your name]");
        expect(`${subject}\n${body}`).not.toMatch(/@|mailto:|Marta/);
        expect(containsForbiddenAcademicStatusTerm(`${subject}\n${body}`)).toBe(
          false,
        );
      }
  });

  it("has the same texts in both languages", () => {
    const keys = (lang: "es" | "en") =>
      Object.keys(messages.StudentBrief)
        .filter((key) => key.startsWith(`${lang}_`))
        .map((key) => key.slice(3))
        .sort();
    expect(keys("es").length).toBeGreaterThan(0);
    expect(keys("en")).toEqual(keys("es"));
  });

  it("cuts long quotes at a word and shows the cut", () => {
    expect(shortQuote("corta")).toBe("corta");
    const cut = shortQuote("palabra ".repeat(60), 50);
    expect(cut).toMatch(/palabra \[…\]$/);
    expect(cut.length).toBeLessThan(60);
  });
});
