import { describe, expect, it } from "vitest";
import type { Names } from "./entities";
import { corrected } from "./language";
import type { Ask, Explanation, Intent } from "./types";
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

describe("what is out of reach passes the same filter", () => {
  // The word of a subject beside another thing is not that subject.
  it.each([
    "cuantas plazas de garaje tiene el edificio",
    "examen de piano",
    "notas adhesivas de colores",
    "cuantos euros son diez dolares",
    "me equivoque en la matricula y quiero anularla",
    "musica para compartir piso",
    "un tren de lavado",
    "nota musical",
  ])("%s", (question) => {
    expect(read(question).intent).not.toBe("outside");
    expect(HONEST).toContain(read(question).intent);
  });

  it.each([
    ["cuando ingresan la beca", "money"],
    ["como pido la beca", "money"],
    ["que pasa si pierdo la beca", "money"],
    ["como busco habitacion", "housing"],
    ["cuanto cuesta el alquiler", "money"],
    ["necesito visado", "papers"],
    ["cuando son los examenes", "teaching"],
    ["cuentan las notas para la media", "grades"],
    ["cuantas plazas hay", "places"],
    ["me hace falta visado para suecia", "papers"],
    ["resuelve estos ejercicios de fisica", "other"],
  ])("still says of what it has no data: %s", (question, outside) => {
    expect(read(question)).toMatchObject({ intent: "outside", outside });
  });

  it.each([
    "hasta cuando puedo solicitar la plaza",
    "plazo para pedir el erasmus",
    "cuando pido plaza de erasmus",
    "cuando hay que apuntarse a la movilidad",
    "when is the deadline to apply",
  ])("is about the call: %s", (question) => {
    expect(read(question)).toMatchObject({
      intent: "deadlines",
      applying: true,
    });
  });
});

describe("one close answer", () => {
  it.each<[string, Intent]>([
    ["que norma es la mas importante", "rules"],
    ["que plazos tengo pendientes", "deadlines"],
    ["enseñame rapido mi propuesta", "proposal"],
  ])("is offered as such: %s", (question, intent) => {
    const { perhaps, ...found } = read(question);
    expect(found.intent).toBe(intent);
    expect(perhaps ?? false).toBe(question !== "que plazos tengo pendientes");
  });

  // Another kind of question, another subject beside it, or too many words.
  it.each([
    "que pasa si se acaba el plazo",
    "quien publica las normas",
    "creditos para graduarme",
    "guia de la ciudad",
    "guia para aparcar",
    "normas de circulacion",
    "plazo del dentista",
    "que asignaturas me faltan por aprobar",
    "el banco me concede creditos baratos",
    ...Object.values(NOT_KNOWN).flat(),
  ])("is not made up: %s", (question) => {
    expect(HONEST).toContain(read(question).intent);
  });
});

it("does not take the city of their own university for a destination", () => {
  const question = "perdi el carnet de mi universidad de sevilla";
  expect(read(question)).toMatchObject({ intent: "unknown", elsewhere: null });
  expect(read("que encaja en sevilla").elsewhere).not.toBeNull();
});

describe("the platform's own words", () => {
  it.each<[string, Intent]>([
    ["que quiere decir no se puede comprobar", "why"],
    ["por que sale no se puede comprobar", "why"],
    ["que materias me quedan por unir", "proposal"],
    ["tengo algo pendiente", "next"],
    ["is the analysis finished", "analysis"],
    ["me pueden reconocer las practicas", "decision"],
    ["quien lo aprueba, la plataforma o mi universidad", "decision"],
    ["se puede ir con menos de 24 creditos", "rules"],
  ])("%s", (question, intent) => {
    expect(read(question).intent).toBe(intent);
  });

  it.each([
    "no se puede comprobar el gas del piso",
    "tengo algo pendiente con el banco",
    "puedo pagar menos de 24 euros",
  ])("and not another thing: %s", (question) => {
    expect(HONEST).toContain(read(question).intent);
  });
});

describe("the thread keeps what was explained", () => {
  const after = (text: string, explanation: Explanation) =>
    understand(text, NAMES, { intent: "explain", explanation });

  it.each<[string, Explanation, Explanation]>([
    ["y quien lo firma", "agreement", "agreementSigns"],
    ["y quien tiene que firmarlo?", "agreementChanges", "agreementSigns"],
    ["y se puede cambiar?", "agreementSigns", "agreementChanges"],
    ["y eso que es", "agreementSigns", "agreement"],
    ["y para que sirve", "agreementSigns", "agreement"],
    ["y cuantas horas son", "credits", "credits"],
  ])("%s", (text, before, explanation) => {
    expect(after(text, before)).toMatchObject({
      intent: "explain",
      explanation,
    });
  });

  it("only when the question brings no subject of its own", () => {
    expect(after("y quien firma la propuesta", "agreement").intent).toBe(
      "decision",
    );
    expect(after("y que plazos tengo", "agreement").intent).toBe("deadlines");
    // «Sirve» is said of what was explained, never of Erasmo.
    expect(after("y para que sirve", "cancelled").intent).toBe("unknown");
    // Without that thread nobody knows what is signed.
    expect(read("y quien lo firma").explanation).toBeUndefined();
  });
});

it("reads a word with an accent whole when the rest is in English", () => {
  expect(read("is my analysis ready")).toMatchObject({
    intent: "analysis",
    stranger: false,
  });
});

describe("one letter does not bring a question down", () => {
  it.each([
    ["puedo canviar el learning agreement una vez alli", "agreementChanges"],
    ["puedo cambear el learning agreement una vez alli", "agreementChanges"],
    ["kien firma el learning agreement", "agreementSigns"],
  ])("%s", (question, explanation) => {
    expect(read(question)).toMatchObject({ intent: "explain", explanation });
  });

  it.each(["convocatpria", "combocatoria", "calendarip"])("%s", (question) => {
    expect(read(question).intent).toBe("deadlines");
  });

  it("does not take one word for another that exists", () => {
    for (const word of [
      ..."plaza hablo caza votar tubo vaca consejo ciento casado cansado".split(
        " ",
      ),
      ..."barrera bateria trimestre revolver contesta contento sentado".split(
        " ",
      ),
      ..."documental preparado comprado asignado empresa".split(" "),
      ..."equipaje exigente condimento residente presidente".split(" "),
      ..."conductor convivir competir resistir consumir concurso".split(" "),
    ])
      expect(corrected(word), word).toBe(word);
  });
});

describe("who sees their data", () => {
  it.each([
    "quien puede ver mis datos",
    "quien ve mi propuesta",
    "puede ver mi universidad mis datos",
  ])("%s", (question) => {
    expect(read(question)).toMatchObject({
      intent: "explain",
      explanation: "privacyWho",
    });
  });
  it.each(["que datos guardais de mi", "privacidad"])("%s", (question) => {
    expect(read(question)).toMatchObject({
      intent: "explain",
      explanation: "privacy",
    });
  });
});

describe("to hand in and to change are two dates", () => {
  const after = (text: string, last: Ask) => understand(text, NAMES, last);
  const changes = { intent: "explain", explanation: "agreementChanges" };
  const both = { intent: "deadlines", agreementDates: true };

  it.each([
    "hasta que dia puedo cambiar el learning agreement",
    "que plazo hay para modificar el learning",
    "cual es la fecha limite para hacer cambios",
    "hasta cuando puedo cambiar de asignatura",
    "cuantas semanas tengo para cambiar asignaturas",
    "fecha tope para cambios en el acuerdo de estudios",
  ])("to change it: %s", (question) => {
    expect(read(question)).toMatchObject(changes);
  });

  it.each([
    "hasta cuando",
    "y hasta que dia",
    "y que plazo tengo",
    "cuanto tiempo tengo",
  ])("after its changes: %s", (question) => {
    for (const explanation of ["agreementChanges", "cancelled"] as const)
      expect(after(question, { intent: "explain", explanation })).toMatchObject(
        changes,
      );
  });

  it("gives both when it does not say which", () => {
    for (const question of [
      "que plazo tiene el learning agreement",
      "hasta cuando tengo con el learning",
    ])
      expect(read(question), question).toMatchObject(both);
    expect(
      after("hasta cuando", { intent: "explain", explanation: "agreement" }),
    ).toMatchObject(both);
  });

  it("keeps the one of the call when it is handed in", () => {
    const found = read("cuando tengo que presentar el learning agreement");
    expect(found.intent).toBe("deadlines");
    expect(found.agreementDates).toBeUndefined();
  });

  it("gives no date of a call for something else", () => {
    for (const question of [
      "hasta cuando puedo cambiar de destino",
      "plazo para cambiar de carrera",
      "que dia puedo cambiar el perfil",
    ]) {
      expect(read(question).intent, question).not.toBe("deadlines");
      expect(read(question).explanation, question).toBeUndefined();
    }
    expect(after("hasta cuando", { intent: "outside" }).intent).toBe("unknown");
    expect(after("y hasta cuando", { intent: "deadlines" }).intent).toBe(
      "deadlines",
    );
  });
});

describe("who decides always gets its answer", () => {
  it.each([
    "quien decide si me convalidan las materias, vosotros o la facultad",
    "lo decidis vosotros o mi universidad",
    "la decision es vuestra o de la universidad",
    "depende de vosotros que me las reconozcan?",
    "de quien depende que me reconozcan los creditos",
    "como puedo saber si me van a reconocer las asignaturas",
    "me las van a reconocer al volver",
    "me reconoceran lo que estudie fuera",
    "es seguro que me convalidan todo",
    "quien tiene la ultima palabra",
    "quien da el visto bueno a las equivalencias",
    "y si me las reconocen o no",
    "el coordinador es quien aprueba las asignaturas?",
    "erasmust me garantiza que me convaliden redes",
    "kien reconoze las asignaturas",
  ])("%s", (question) => {
    expect(read(question).intent).toBe("decision");
  });

  it.each([
    "quien decide el menu del comedor",
    "quien decide las fechas de los examenes",
    "quien aprueba la hipoteca",
    "me reconocen por la calle",
    "me van a reconocer en el medico",
    "que pasa si no me las reconocen",
    "cuando me las reconocen",
    "quien manda en mi casa del pueblo",
    "que es reconocer",
  ])("and nothing else does: %s", (question) => {
    expect(read(question).intent).not.toBe("decision");
  });
});
