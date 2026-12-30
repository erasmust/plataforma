import { describe, expect, it } from "vitest";
import type { Names } from "./entities";
import type { Explanation, Intent } from "./types";
import { understand } from "./understand";

/**
 * A word of the subject is not enough to answer: the answer has to cover what
 * is asked of it (who, when, how many, what happens if, may I) and every word
 * that changes the question. Otherwise it is «eso no lo sé».
 */
const NAMES: Names = {
  courses: [{ id: "red", names: ["Redes I"] }],
  destinations: [{ id: "bo", names: ["Bolonia (demostración)"] }],
};
const read = (text: string) => understand(text, NAMES);

/** By the kind of question; none has its answer in the platform. */
const NOT_KNOWN: Record<string, string[]> = {
  "what happens if": [
    "¿Qué pasa si no llego a los 30 créditos?",
    "que ocurre si suspenden mi learning agreement",
    "y si me sobran créditos",
    "que pasa si se me pasa el plazo",
    "si entrego tarde la propuesta que pasa",
    "que consecuencias tiene llevar menos creditos",
    "en caso de no tener guia que pasa",
  ],
  who: [
    "quien pone los plazos",
    "quien escribe las guias",
    "quien me ayuda con los creditos",
    "quien calcula los creditos",
  ],
  when: [
    "cuando me dan los creditos",
    "cuando se publican las guias",
    "cuando me aprueban la propuesta",
    "cuando se decide",
  ],
  "may I": [
    "puedo llevar menos creditos",
    "se puede ampliar el plazo",
    "me dejan entregar la propuesta sin firmar",
    "es obligatorio el learning agreement",
    "puedo ir sin learning agreement",
    "hace falta el temario en ingles",
  ],
  "how to, outside the platform": [
    "como consigo mas creditos",
    "como pido una prorroga del plazo",
    "como se firma el learning agreement",
    "donde se entrega el learning agreement",
    "como renuncio al erasmus",
  ],
  "one more word that changes it": [
    "creditos de libre configuracion",
    "plazo de matricula en destino",
    "que es la carta erasmus",
    "que es la carta universitaria de erasmus",
    "que es el transcript of records",
    "que es el codigo pic",
    "que es una nominacion",
    "plazo para reclamar",
    "creditos para graduarme",
    "guia de la ciudad",
    "analisis de sangre",
    "cual es el mejor barrio",
    "que documentos firmo al volver",
    "cuantas horas tiene el dia",
  ],
};

const HONEST: ReadonlySet<Intent> = new Set(["unknown", "outside"]);

describe("does not answer another question", () => {
  for (const [kind, questions] of Object.entries(NOT_KNOWN))
    it.each(questions)(`${kind}: %s`, (question) => {
      const { intent } = read(question);
      expect(HONEST, `${question} → ${intent}`).toContain(intent);
    });

  it.each([
    "cual es el plazo de la beca",
    "cuando pagan la beca",
    "hasta cuando puedo pedir la beca",
    "que normas tiene la beca",
    "quien aprueba la beca",
  ])("is about the grant, not about the rest: %s", (question) => {
    expect(read(question)).toMatchObject({
      intent: "outside",
      outside: "money",
    });
  });

  it("does not take a name beside for the subject either", () => {
    expect(HONEST).toContain(read("firma en Bolonia").intent);
    expect(HONEST).toContain(
      understand("y la firma?", NAMES, { intent: "credits" }).intent,
    );
  });

  it("offers what is close to it", () => {
    expect(read("que pasa si no llego a los 30 creditos").near).toContain(
      "missing",
    );
    expect(read("quien pone los plazos").near).toContain("deadlines");
  });
});

describe("answers what its sources say", () => {
  it.each<[Explanation, string[]]>([
    [
      "agreementSigns",
      [
        "¿Quién firma el Learning Agreement?",
        "quien tiene que firmar el acuerdo de estudios",
        "quienes aprueban el learning agreement",
        "cuando se firma el learning agreement",
        "hay que firmar el learning agreement antes de irse",
      ],
    ],
    [
      "agreementChanges",
      [
        "¿Puedo cambiar el Learning Agreement una vez allí?",
        "se puede modificar el acuerdo de estudios durante la estancia",
        "hasta cuando puedo cambiar el learning agreement",
        "puedo cambiar asignaturas cuando llegue al destino",
        "quien puede cambiar el learning agreement",
      ],
    ],
    [
      "yearCredits",
      ["cuantos creditos tiene un curso", "cuantos creditos son por curso"],
    ],
  ])("%s", (explanation, questions) => {
    for (const question of questions)
      expect(read(question), question).toMatchObject({
        intent: "explain",
        explanation,
      });
  });

  it("reads «créditos ECTS» as one word", () => {
    for (const [question, answer] of [
      ["cuantos creditos ects tiene un año", { explanation: "yearCredits" }],
      ["que son los creditos ects", { explanation: "credits" }],
      ["cuantos creditos ects me faltan", { intent: "missing" }],
    ] as const)
      expect(read(question), question).toMatchObject(answer);
  });

  it.each<[Intent, string]>([
    ["credits", "creditos"],
    ["deadlines", "plazos"],
    ["deadlines", "hasta cuando puedo entregar el learning agreement"],
    ["missing", "me faltan creditos"],
    ["rules", "cuantos creditos tengo que cursar"],
    ["proposal", "que tengo que hacer para terminar la propuesta"],
    ["decision", "quien decide si me convalidan"],
    ["abilities", "que es esta web"],
    ["guides", "cuantas guias faltan"],
  ])("still %s: %s", (intent, question) => {
    expect(read(question).intent).toBe(intent);
  });
});
