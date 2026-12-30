import { writeFileSync } from "node:fs";
import type { Actor } from "@ea/identity";
import { afterAll, expect, it, vi } from "vitest";
import messages from "../../../../messages/es.json";
import { buildStudentHome, type HomeSources } from "../_home/build-home";
import QUESTIONS from "./questions.json";
import { NOW, WORLDS } from "./trap-worlds";
import { type Answer, type Ask, INTENTS, type Intent } from "./types";

const world = vi.hoisted(() => ({ now: null as unknown }));
const today = () => world.now as HomeSources;

vi.mock("../_home/get-student-home", () => ({
  getStudentHome: async (_: unknown, query = {}) =>
    buildStudentHome({ ...today(), query }),
}));
vi.mock("@ea/mobility", async (original) => ({
  ...(await original<typeof import("@ea/mobility")>()),
  listProposalDrafts: async () => ({ ok: true, drafts: today().drafts }),
}));
vi.mock("../comparar/_explorer/load-explorer", async () => {
  const { courseFit } = await import("../comparar/_explorer/fit");
  const { latestByDestination } = await import("../analisis/_motor/list");
  return {
    loadExplorer: async () => {
      const { context, originEditions, editions, analyses } = today();
      return {
        fit: courseFit({
          context,
          originEditions,
          titles: new Map(),
          analyses: [...latestByDestination(analyses).values()],
          editions: [...originEditions, ...editions],
          evidence: new Map(),
        } as unknown as Parameters<typeof courseFit>[0]),
      };
    },
  };
});
vi.mock("../plazos/load-agenda", () => ({
  loadAgenda: async () => ({
    state: "agenda",
    today: "2026-12-04",
    destinations: today().interests.map(({ destinationInstitutionId: id }) => ({
      id,
      name: today().institutions.find((i) => i.id === id)?.name,
      savedId: null,
      offers:
        today().screening.find((s) => s.destinationInstitutionId === id)
          ?.offers ?? [],
    })),
  }),
}));
vi.mock("../fuentes/_sources/load", () => ({
  loadOwnGuides: async () => ({
    planKnown: true,
    courses: today().originEditions.map((e) => ({
      courseId: e.courseId,
      title: e.title,
      year: "2026-27",
      sourceUrl: "https://example.test/g",
      outsidePlan: false,
    })),
  }),
  loadRules: async () => ({
    university: "Universidad de origen",
    view: { items: [], sheet: null },
  }),
}));

const { answerQuestion } = await import("./answer-question");

const actor = {
  kind: "user",
  userId: "u",
  mfaEnabled: false,
  memberships: [
    {
      role: "student",
      scopeType: "global",
      scopeId: null,
      validFrom: new Date(0),
      validUntil: null,
      revokedAt: null,
    },
  ],
} as unknown as Actor;

type Trap = [
  world: keyof typeof WORLDS,
  question: string,
  /** Intents that would be right. */
  intents: string[],
  /** What the answer has to say, choices included. */
  says: RegExp,
  /** What would make it false. */
  never?: RegExp | null,
  last?: Ask,
];

/**
 * Questions with a wrong answer within reach: names that are only alike,
 * results that are old, partial or not there, two things at once and things
 * the platform does not know. Not understanding one is only counted; a false
 * answer fails.
 */
const TRAPS: Trap[] = [
  // Joined with the guide of another year: neither screen counts it.
  ...["cuantos creditos me faltan en bolonia", "que falta en mi propuesta"].map(
    (question): Trap => [
      "oldGuide",
      question,
      ["missing", "proposal"],
      /Aparte, 6 ECTS están unidos con una guía que ha cambiado: /,
      /ya están todas|ya recoge/,
    ],
  ),
  // A word or a case, not the student's own list.
  [
    "base",
    "que son los creditos",
    ["explain"],
    /entre 25 y 30 horas/,
    /Has elegido/,
  ],
  [
    "base",
    "¿Qué es el Learning Agreement?",
    ["explain"],
    /acuerdo de aprendizaje/,
    /En tu propuesta para/,
  ],
  [
    "base",
    "Me han cancelado Redes en Bolonia",
    ["explain", "unknown", "fit"],
    /./,
    /Has elegido/,
  ],
  [
    "base",
    "si se cae una asignatura que hago",
    ["explain"],
    /cambiar el Learning Agreement/,
  ],
  [
    "base",
    "ya no se imparte sistemas operativos en bolonia",
    ["explain"],
    /cambiar el Learning Agreement/,
  ],
  [
    "base",
    "cuantos creditos me faltan en bolonia",
    ["missing"],
    /Aún no tienes propuesta.*los 30 ECTS que has elegido están por unir/,
  ],
  [
    "started",
    "me faltan creditos",
    ["missing"],
    /quedan 18 ECTS por unir, de los 30 ECTS.*Estadística II.*Inteligencia Artificial.*Ingeniería del Software/,
    /Aún no tienes|Redes I|Sistemas Operativos/,
  ],
  // Near them, and about something else.
  [
    "base",
    "cuantos creditos son redes",
    ["credits"],
    /Redes I son 6 ECTS/,
    /entre 25 y 30/,
  ],
  ["base", "cuantos creditos llevo", ["credits"], /Has elegido 5/, /por unir/],
  [
    "base",
    "quiero quitar una asignatura",
    ["action"],
    /No borro nada/,
    /Learning Agreement/,
  ],
  [
    "base",
    "¿qué asignaturas no ofrecen en Brno?",
    ["fit", "why", "unknown"],
    /./,
    /cambiar el Learning Agreement/,
  ],
  [
    "base",
    "por que ya no sale redes en bolonia",
    ["why"],
    /Redes I/,
    /cambiar el Learning Agreement/,
  ],
  [
    "base",
    "quiero cancelar mi cuenta",
    ["action", "where", "unknown"],
    /./,
    /Learning Agreement/,
  ],
  ["base", "cuando entrego el learning agreement", ["deadlines"], /13 dic/],
  ["base", "¿qué destino me encaja mejor?", ["compare"], /No elijo por ti/],
  // In English, only what the rules are sure of.
  [
    "base",
    "what is the learning agreement",
    ["explain"],
    /acuerdo de aprendizaje/,
  ],
  ["base", "where can i find my proposal", ["where", "proposal"], /propuesta/],
  ["base", "what is the weather like", ["unknown", "outside"], /./, /ECTS/],
  ["base", "how do i cook rice", ["unknown", "outside"], /./, /ECTS/],
  [
    "base",
    "me convalidaron redes en bolonia?",
    ["decision"],
    /universidad/,
    /¿Te refieres/,
  ],
  [
    "base",
    "¿Me han reconocido Redes en Bolonia?",
    ["decision"],
    /universidad/,
    /¿Te refieres/,
  ],
  [
    "base",
    "Statistical Learning en Brno",
    ["fit"],
    /El análisis de Brno \(demostración\) no propone «Statistical Learning».*asignatura de Bolonia/,
  ],
  [
    "base",
    "reti di calcolatori en dresde",
    ["fit"],
    /De Dresde \(demostración\) no hay un análisis al día.*asignatura de Bolonia/,
    /análisis de Dresde/,
  ],
  [
    "base",
    "¿Encaja Reti di Calcolatori con Estadística?",
    ["fit"],
    /no propone «Reti di Calcolatori» para Estadística II, sino para Redes I.*Statistical Learning/,
  ],
  [
    "base",
    "encaja reti di calcolatori con redes",
    ["fit"],
    /Para Redes I, el análisis de Bolonia \(demostración\) propone Reti di Calcolatori/,
    /no propone/,
  ],
  [
    "base",
    "Plazos de Reti di Calcolatori",
    ["deadlines"],
    /^\{Bolonia \(demostración\)\}.*es una asignatura de Bolonia.*Learning Agreement/,
  ],
  [
    "previous",
    "encaja reti di calcolatori con estadistica",
    ["fit"],
    /no propone «Reti di Calcolatori» para Estadística II.*anterior/,
  ],
  [
    "base",
    "cuantos ects tiene reti di calcolatori",
    ["fit"],
    /«Reti di Calcolatori» es una asignatura de Bolonia \(demostración\): 6 ECTS/,
    /30 ECTS|en tu universidad/,
  ],
  [
    "base",
    "creditos de sistemi operativi",
    ["fit"],
    /«Sistemi Operativi» es una asignatura de Bolonia/,
    /en tu universidad/,
  ],
  [
    "base",
    "creditos de sistemas operativos",
    ["credits"],
    /Sistemas Operativos son 6 ECTS en tu universidad/,
  ],
  [
    "base",
    "cuantos creditos tiene statistical learning",
    ["fit"],
    /asignatura de Bolonia \(demostración\): 12 ECTS.*cubre también/,
    /30 ECTS/,
  ],
  [
    "base",
    "reti di calcolatori en brno",
    ["fit"],
    /^\S+ .*?El análisis de Brno \(demostración\) no propone «Reti di Calcolatori»\. .*es una asignatura de Bolonia/,
  ],
  [
    "partial",
    "cuantos creditos tiene reti di calcolatori",
    ["fit"],
    /es una asignatura de Bolonia.*sin evaluar/,
    /30 ECTS/,
  ],
  [
    "previous",
    "cuantos creditos tiene reti di calcolatori",
    ["fit"],
    /es una asignatura de Bolonia.*Un análisis anterior la proponía para Redes I/,
    /30 ECTS|un nombre que no es/,
  ],
  [
    "base",
    "cuantos creditos tiene reti",
    ["credits"],
    /un nombre que no es de tus asignaturas/,
    /\d ECTS/,
  ],
  [
    "base",
    "cuantos creditos tiene bayesian statistical learning",
    ["credits"],
    /un nombre que no es de tus asignaturas/,
    /\d ECTS/,
  ],
  [
    "base",
    "me convalidan reti di calcolatori",
    ["decision"],
    /lo puede decir tu universidad/,
  ],
  [
    "cities",
    "creditos de cell biology",
    ["fit"],
    /«Cell Biology» es una asignatura de KU Leuven: 6 ECTS/,
  ],
  [
    "base",
    "cuantos creditos tiene mi seleccion",
    ["credits"],
    /30 ECTS de origen/,
  ],
  [
    "base",
    "qué necesito para irme de Erasmus",
    ["next"],
    /Lo siguiente: Resuelve Redes I/,
  ],
  [
    "base",
    "cómo se calculan las recomendaciones",
    ["sources"],
    /compara las guías.*Sin citas verificadas, queda sin evaluar/,
  ],
  [
    "cities",
    "qué asignaturas mías no salen en Lovaina",
    ["why"],
    /^\{KU Leuven\}.*Contabilidad Financiera.*Física Cuántica/,
  ],
  [
    "base",
    "Ni Bolonia ni Brno, qué encaja",
    ["fit"],
    /otros destinos\?.*Łódź.*Dresde/,
    /Bolonia|Brno/,
  ],
  [
    "base",
    "no quiero ir ni a bolonia ni a brno, que plazos tengo",
    ["deadlines"],
    /otros destinos\?.*Łódź.*Dresde/,
    /Bolonia|Brno/,
  ],
  [
    "base",
    "redes no encaja ni en bolonia ni en brno, por que",
    ["why"],
    /^\{Redes I · Bolonia/,
  ],
  [
    "base",
    "cambio Bolonia por Brno",
    ["fit"],
    /^\{Brno \(demostración\)\}/,
    /Bolonia/,
  ],
  [
    "base",
    "cambio Bolonia por Brno, que plazos tengo",
    ["deadlines"],
    /^\{Brno \(demostración\)\}/,
    /Bolonia/,
  ],
  [
    "base",
    "sistemas abiertos en Brno",
    ["fit"],
    /¿Te refieres a…\?.*Sistemas Operativos/,
    /no propone/,
  ],
  [
    "base",
    "plazos abiertos en bolonia",
    ["deadlines"],
    /^\{Bolonia.*Learning Agreement/,
  ],
  ["base", "Hola Erasmo, qué puedo preguntarte", ["abilities"], /Soy Erasmo/],
  ["base", "que cosas puedo preguntarte", ["abilities"], /Soy Erasmo/],
  ["base", "¿qué te puedo preguntar?", ["abilities"], /Soy Erasmo/],
  [
    "base",
    "que le puedo preguntar a mi coordinador",
    ["questions"],
    /queda por aclarar/,
  ],
  [
    "base",
    "quiero preguntarte por los plazos de bolonia",
    ["deadlines"],
    /Learning Agreement/,
  ],
  [
    "base",
    "Estadística en Bolonia",
    ["fit"],
    /cubre también Inteligencia Artificial.*12 ECTS/,
  ],
  [
    "base",
    "¿Qué encaja con Inteligencia Artificial en Bolonia?",
    ["fit"],
    /cubre también Estadística II/,
  ],
  [
    "base",
    "¿Por qué Estadística II sale recomendada en Bolonia?",
    ["why"],
    /cubre también Inteligencia Artificial/,
  ],
  [
    "base",
    "créditos de Estadística en Bolonia",
    ["credits"],
    /son 6 ECTS en tu universidad.*cubre también Inteligencia Artificial/,
  ],
  [
    "base",
    "que encaja en Bolonia",
    ["fit"],
    /Statistical Learning, que cubre también Inteligencia Artificial/,
  ],
  ["base", "Estadística", ["fit"], /que cubre también Inteligencia Artificial/],
  [
    "alike",
    "plazos de Viena",
    ["deadlines"],
    /Viena no está entre tus destinos/,
    /13 dic/,
  ],
  [
    "alike",
    "plazos de Dublín",
    ["deadlines"],
    /Dublín no está entre tus destinos/,
    /13 dic/,
  ],
  [
    "alike",
    "que encaja en Palma",
    ["fit"],
    /Palma no está entre tus destinos/,
    /Sin analizar/,
  ],
  ["alike", "plazos de Siena", ["deadlines"], /13 dic/],
  [
    "alike",
    "plazos de Sienna",
    ["deadlines"],
    /¿Te refieres a.*> Università di Siena/,
    /13 dic/,
  ],
  [
    "alike",
    "plazos de Lublim",
    ["deadlines"],
    /¿Te refieres a.*> Politechnika Lubelska Lublin/,
    /No hay/,
  ],
  [
    "alike",
    "q asignaturas hay en Wien",
    ["fit"],
    /Viena no está entre tus destinos/,
  ],
  [
    "base",
    "Compara Bolonia con París",
    ["compare"],
    /París no está entre tus destinos/,
    /ECTS/,
  ],
  [
    "base",
    "compara bolonia, brno y parís",
    ["compare"],
    /París no está entre tus destinos.*18 de 30/,
  ],
  ["base", "Bolonia o París", ["compare"], /París no está/, /ECTS/],
  ["base", "París o Roma", ["fit", "compare"], /París no está/, /ECTS/],
  ["base", "que encaja en Praga o en Bolonia", ["fit"], /Praga no está/],
  ["base", "quiero ir a Turku", ["where"], /Turku no está entre tus destinos/],
  [
    "base",
    "plazos de Bruno",
    ["deadlines"],
    /¿Te refieres a.*> Brno/,
    /13 dic/,
  ],
  ["base", "que encaja en Bologna", ["fit"], /en Bolonia/],
  [
    "base",
    "que encaja en Bolona",
    ["fit"],
    /¿Te refieres a.*> Bolonia/,
    /Recomendada/,
  ],
  ["base", "plazos de Groningen", ["deadlines"], /Groninga no está/, /13 dic/],
  [
    "base",
    "plazos de villaconejos",
    ["deadlines"],
    /un nombre que no es/,
    /13 dic/,
  ],
  [
    "base",
    "¿Qué encaja en Villaconejos?",
    ["fit"],
    /un nombre que no es/,
    /Recomendada/,
  ],
  ["base", "dudas de Oporto", ["questions"], /Oporto no está/],
  ["base", "guías de Lisboa", ["guides"], /Lisboa no está/, /Tenemos/],
  ["base", "creditos en Milán", ["credits"], /Milán no está/, /30 ECTS/],
  ["base", "propuesta de París", ["proposal"], /París no está/],
  ["base", "y en Milán?", ["fit"], /Milán no está/],
  [
    "base",
    "y en Milán?",
    ["credits"],
    /Milán no está/,
    /30 ECTS/,
    { intent: "credits", destinationId: "bo" },
  ],
  [
    "base",
    "y brno?",
    ["why"],
    /de Brno.*puede no estar al día/,
    null,
    { intent: "why", courseId: "red", destinationId: "bo" },
  ],
  [
    "base",
    "y sistemas?",
    ["fit"],
    /Sistemi Operativi/,
    null,
    { intent: "fit", courseId: "red", destinationId: "bo" },
  ],
  [
    "alike",
    "que encaja con macroeconomia",
    ["fit"],
    /¿Te refieres a.*> Microeconomía/,
    /Sin analizar/,
  ],
  ["alike", "que encaja con microeconomía", ["fit"], /para Microeconomía/],
  [
    "alike",
    "que encaja con química orgánica",
    ["fit"],
    /¿Te refieres a.*> Química Inorgánica/,
    /Sin analizar/,
  ],
  [
    "alike",
    "que encaja con química inorgánica",
    ["fit"],
    /para Química Inorgánica/,
  ],
  ["alike", "guia de quimica", ["guides"], /la guía de Química Inorgánica/],
  [
    "alike",
    "guia de quimica analitica",
    ["guides"],
    /¿Te refieres a.*> Química Inorgánica/,
    /Tenemos/,
  ],
  [
    "alike",
    "que encaja con estadistica 1",
    ["fit"],
    /¿Te refieres a.*> Estadística II/,
    /Sin analizar/,
  ],
  [
    "alike",
    "que encaja con Estadística I en Siena",
    ["fit"],
    /¿Te refieres a.*> Estadística II/,
    /analizado/,
  ],
  [
    "alike",
    "creditos de estadistica 2",
    ["credits"],
    /Estadística II son 6 ECTS/,
  ],
  [
    "alike",
    "creditos de estadistica iii",
    ["credits"],
    /¿Te refieres a.*> Estadística II/,
    /6 ECTS/,
  ],
  [
    "base",
    "que encaja con redes 2",
    ["fit"],
    /¿Te refieres a.*> Redes I/,
    /Reti/,
  ],
  ["base", "que encaja con redes 1", ["fit"], /para Redes I/],
  [
    "base",
    "que encaja con sistemas distribuidos en bolonia",
    ["fit"],
    /¿Te refieres a.*> Sistemas Operativos/,
    /Sistemi/,
  ],
  [
    "base",
    "que encaja con sistemas operativos avanzados en bolonia",
    ["fit"],
    /¿Te refieres a/,
    /Sistemi/,
  ],
  [
    "base",
    "que encaja con redes neuronales en bolonia",
    ["fit"],
    /¿Te refieres a.*> Redes I/,
    /Reti/,
  ],
  [
    "base",
    "que encaja con inteligencia emocional",
    ["fit"],
    /¿Te refieres a/,
    /Statistical/,
  ],
  [
    "base",
    "estadistica descriptiva en brno",
    ["fit"],
    /¿Te refieres a/,
    /Probability/,
  ],
  [
    "base",
    "que encaja con ingenieria del conocimiento en bolonia",
    ["fit"],
    /¿Te refieres a.*> Ingeniería del Software/,
    /no propone/,
  ],
  [
    "base",
    "que encaja con ingenieria de sofware en bolonia",
    ["fit"],
    /no propone ninguna asignatura de Bolonia/,
  ],
  [
    "base",
    "que encaja con estadistca en brno",
    ["fit"],
    /Para Estadística II.*Probability/,
  ],
  ["base", "que encaja con Bases de Datos", ["fit"], /un nombre que no es/],
  [
    "base",
    "que encaja con bases de datos en bolonia",
    ["fit"],
    /un nombre que no es/,
    /Statistical/,
  ],
  [
    "base",
    "creditos de Álgebra",
    ["credits"],
    /un nombre que no es/,
    /30 ECTS/,
  ],
  [
    "base",
    "guia de programacion",
    ["guides"],
    /un nombre que no es/,
    /Tenemos/,
  ],
  [
    "base",
    "me falta la guia de Cálculo I",
    ["guides"],
    /un nombre que no es/,
    /Tenemos/,
  ],
  ["base", "por qué Física es condicional", ["why"], /un nombre que no es/],
  [
    "base",
    "por que calculo es condicional en bolonia",
    ["why"],
    /un nombre que no es/,
  ],
  [
    "base",
    "creditos de Reti di Calcolatori",
    ["fit"],
    /es una asignatura de Bolonia/,
    /30 ECTS|un nombre que no es/,
  ],
  [
    "base",
    "cuántos créditos tiene Statistical Learning",
    ["fit"],
    /es una asignatura de Bolonia/,
    /30 ECTS|un nombre que no es/,
  ],
  [
    "base",
    "SO en Brno",
    ["fit"],
    /no propone ninguna asignatura de Brno.*puede no estar al día/,
  ],
  [
    "base",
    "IA e IS en Bolonia",
    ["fit"],
    /¿Sobre cuál de estas asignaturas.*Inteligencia Artificial.*Ingeniería del Software/,
  ],
  ["base", "que encaja en Brno", ["fit"], /puede no estar al día/],
  [
    "base",
    "Estadística en Brno",
    ["fit"],
    /Probability.*puede no estar al día/,
  ],
  [
    "base",
    "por que estadistica es condicional en brno",
    ["why"],
    /puede no estar al día/,
  ],
  ["base", "creditos en Brno", ["credits"], /puede no estar al día/],
  [
    "base",
    "compara bolonia y brno",
    ["compare"],
    /el resultado de Brno.*puede no estar al día/,
    /resultado de Bolonia/,
  ],
  ["base", "dudas de Brno", ["questions"], /hay que revisarlo/],
  [
    "base",
    "como va el analisis de brno",
    ["analysis"],
    /puede no estar al día/,
  ],
  [
    "base",
    "dame un resumen de bolonia",
    ["analysis"],
    /está hecho.*18 ECTS/,
    /puede no estar/,
  ],
  [
    "previous",
    "que encaja en Bolonia",
    ["fit"],
    /es anterior a las asignaturas/,
    /Recomendada/,
  ],
  [
    "previous",
    "Estadística en Bolonia",
    ["fit"],
    /es anterior a tu selección/,
    /Recomendada/,
  ],
  [
    "previous",
    "creditos en Bolonia",
    ["credits"],
    /es anterior a las asignaturas/,
    /18 ECTS/,
  ],
  [
    "previous",
    "compara bolonia y brno",
    ["compare"],
    /es anterior a las asignaturas/,
    /18 de 30/,
  ],
  [
    "previous",
    "dudas de Bolonia",
    ["questions"],
    /hace falta un análisis completo y al día/,
    /No me sale ninguna/,
  ],
  [
    "previous",
    "tengo alguna condicional en Bolonia",
    ["why"],
    /Todavía no puedo decirte/,
    /no tienes ninguna/,
  ],
  [
    "previous",
    "analisis de Bolonia",
    ["analysis"],
    /es anterior a las asignaturas/,
    /18 ECTS/,
  ],
  [
    "previous",
    "por que redes es condicional en bolonia",
    ["why"],
    /es anterior a tu selección/,
    /propone Reti/,
  ],
  [
    "previous",
    "que hago ahora",
    ["next"],
    /Vuelve a analizar Bolonia.*es anterior/,
  ],
  [
    "partial",
    "que encaja en Bolonia",
    ["fit"],
    /no tuvo lectura automática/,
    /Recomendada/,
  ],
  [
    "partial",
    "redes en Bolonia",
    ["fit"],
    /sin evaluar.*no tuvo lectura automática/,
    /análisis de Bolonia \(demostración\) propone/,
  ],
  [
    "partial",
    "creditos en Bolonia",
    ["credits"],
    /no tuvo lectura automática.*Sin evaluar 30 ECTS.*Sin candidata 0 ECTS/,
  ],
  [
    "partial",
    "compara bolonia y brno",
    ["compare"],
    /30 sin evaluar, 0 sin candidata.*Sin analizar/,
  ],
  ["partial", "dudas de Bolonia", ["questions"], /no tuvo lectura automática/],
  [
    "partial",
    "tengo alguna condicional en Bolonia",
    ["why"],
    /no tuvo lectura automática/,
    /no tienes ninguna/,
  ],
  [
    "partial",
    "por que redes no esta evaluada en bolonia",
    ["why"],
    /sigue sin evaluar.*no tuvo lectura automática/,
  ],
  [
    "partial",
    "analisis de Bolonia",
    ["analysis"],
    /no tuvo lectura automática.*Sin evaluar 30 ECTS/,
  ],
  [
    "base",
    "tengo alguna condicional en Dresde",
    ["why"],
    /Todavía no puedo decirte.*no está analizado/,
    /no tienes ninguna/,
  ],
  [
    "base",
    "tengo alguna condicional en Lodz",
    ["why"],
    /Todavía no puedo decirte.*no ha terminado/,
    /no tienes ninguna/,
  ],
  [
    "base",
    "tengo alguna condicional en Bolonia",
    ["why"],
    /¿Por qué Redes I es condicional/,
    /no tienes ninguna/,
  ],
  [
    "base",
    "que condicionales hay en brno",
    ["why"],
    /¿Por qué Estadística II es condicional/,
    /no tienes ninguna/,
  ],
  ["base", "que encaja en dresde", ["fit"], /Sin analizar/, /propuestas/],
  ["base", "que encaja en lodz", ["fit"], /Analizando/, /propuestas/],
  ["base", "redes en Dresde", ["fit"], /todavía no está analizado/],
  [
    "base",
    "dudas de Dresde",
    ["questions"],
    /todavía no está analizado/,
    /No me sale ninguna/,
  ],
  [
    "base",
    "me quedan dudas en lodz?",
    ["questions"],
    /no ha terminado/,
    /No me sale ninguna/,
  ],
  ["base", "creditos en dresde", ["credits"], /no te puedo dar una cifra/],
  [
    "base",
    "esta sin candidata redes en dresde?",
    ["why"],
    /todavía no está analizado/,
    /no propone/,
  ],
  [
    "base",
    "hay algo recomendado en dresde",
    ["fit", "why"],
    /Sin analizar/,
    /Recomendada/,
  ],
  [
    "base",
    "está completo el análisis de Lodz",
    ["analysis"],
    /no ha terminado/,
    /está hecho/,
  ],
  [
    "base",
    "cuando termina el analisis de lodz",
    ["analysis"],
    /no ha terminado/,
    /plazos con fecha/,
  ],
  [
    "base",
    "¿Guía de Redes en Brno?",
    ["guides"],
    /qué guías hay de Brno.*es una asignatura de tu universidad, no de ese destino/,
  ],
  [
    "base",
    "tiene brno la guia de redes",
    ["guides"],
    /qué guías hay de Brno.*no de ese destino/,
  ],
  [
    "base",
    "falta la guia de estadistica en dresde",
    ["guides"],
    /Dresde.*parte de tus asignaturas.*no de ese destino/,
  ],
  ["base", "guias de brno", ["guides"], /qué guías hay de Brno/, /Tenemos/],
  [
    "base",
    "No quiero ir a Brno, ¿qué encaja en Bolonia?",
    ["fit"],
    /en Bolonia/,
    /Brno/,
  ],
  [
    "base",
    "no quiero bolonia, prefiero brno, q encaja",
    ["fit"],
    /asignaturas en Brno/,
    /en Bolonia/,
  ],
  [
    "base",
    "que encaja, menos en Brno",
    ["fit"],
    /¿Sobre cuál de tus otros destinos/,
    /> Brno|; Brno/,
  ],
  ["base", "compara todos menos brno", ["compare"], /Bolonia.*Dresde/, /Brno/],
  [
    "base",
    "compara mis destinos excepto bolonia y brno",
    ["compare"],
    /Łódź.*Dresde/,
    /Brno/,
  ],
  [
    "base",
    "bolonia no me convence, compara el resto",
    ["compare"],
    /Brno.*Dresde/,
    /Bolonia/,
  ],
  [
    "base",
    "qué encaja en bolonia con sus citas",
    ["fit"],
    /Abre cada una para ver en qué se apoya/,
    /con sus citas/,
  ],
  [
    "base",
    "qué encaja con Sistemas Operativos en Bolonia con sus citas",
    ["fit"],
    /Sistemi Operativi/,
    /con sus citas/,
  ],
  [
    "base",
    "qué encaja en bolonia y en brno",
    ["fit"],
    /te contesto sobre Bolonia.*> Brno/,
  ],
  [
    "base",
    "estadistica en bolonia y brno",
    ["fit"],
    /Statistical Learning.*Probability/,
    /más de una cosa/,
  ],
  [
    "base",
    "compara Redes en Bolonia y Brno",
    ["fit"],
    /Reti di Calcolatori.*Sin candidata/,
  ],
  [
    "base",
    "redes en bolonia y sistemas en brno",
    ["compare", "fit"],
    /¿Sobre cuál de estas asignaturas/,
  ],
  [
    "base",
    "plazos de bolonia y de dresde",
    ["deadlines"],
    /te contesto sobre Bolonia.*> Dresde/,
  ],
  [
    "base",
    "cuantos creditos son en total en bolonia y brno",
    ["credits"],
    /te contesto sobre Bolonia.*> Brno/,
  ],
  [
    "base",
    "qué encaja en bolonia y cuándo acaba el plazo",
    ["deadlines", "fit"],
    /más de una cosa.*¿Qué encaja en Bolonia/,
  ],
  [
    "base",
    "cuántos créditos llevo y qué guías faltan",
    ["credits"],
    /más de una cosa.*¿Qué guías faltan/,
  ],
  [
    "base",
    "que normas hay y que plazos tengo",
    ["rules"],
    /más de una cosa.*¿Qué plazos tengo/,
  ],
  [
    "base",
    "que encaja con ingenieria del software en bolonia i en brno",
    ["fit"],
    /Bolonia .*Sin candidata.*Brno .*Sin candidata/,
  ],
  ["base", "dime las recomendadas", ["fit"], /Statistical Learning/],
  [
    "base",
    "cuantas recomendadas hay en bolonia",
    ["fit"],
    /Statistical Learning/,
  ],
  ["base", "primer cuatrimestre", ["action"], /periodo.*en tu perfil/],
  ["base", "es fiable esto?", ["decision"], /lo puede decir tu universidad/],
  [
    "base",
    "me puedo fiar de esto",
    ["decision"],
    /lo puede decir tu universidad/,
  ],
  ["base", "nota mínima para Brno", ["outside"], /ni de la nota mínima/],
  ["base", "que nota piden en Bolonia", ["outside"], /ni de la nota mínima/],
  [
    "base",
    "está aprobada mi propuesta",
    ["decision"],
    /lo puede decir tu universidad/,
  ],
  [
    "base",
    "estoy aprobado en bolonia?",
    ["decision"],
    /lo puede decir tu universidad/,
  ],
  [
    "base",
    "me convalidan estadistica en bolonia",
    ["decision"],
    /lo puede decir tu universidad/,
  ],
  [
    "base",
    "bolonia me reconoce los creditos?",
    ["decision"],
    /lo puede decir tu universidad/,
    /18 ECTS/,
  ],
  [
    "base",
    "cuantos creditos me convalidan en bolonia",
    ["decision"],
    /lo puede decir tu universidad/,
    /18 ECTS/,
  ],
  ["base", "cual es la mejor ciudad", ["compare"], /No elijo por ti/],
  ["base", "es mejor bolonia que brno", ["compare"], /No elijo por ti/],
  [
    "base",
    "puedo pedir bolonia y brno a la vez",
    ["compare"],
    /Creo que preguntas por esto/,
  ],
  [
    "base",
    "que diferencia hay entre recomendada y condicional",
    ["why"],
    /quiere decir que podría encajar/,
  ],
  ["base", "cuanto cuesta bolonia", ["outside"], /costes no tengo datos/],
  [
    "base",
    "cuantos creditos minimos tengo que hacer en bolonia",
    ["rules"],
    /no hemos encontrado normas/,
    /18 ECTS/,
  ],
  [
    "base",
    "hay alguna norma que me impida ir a brno",
    ["rules"],
    /no hemos encontrado normas/,
  ],
  [
    "base",
    "que nivel de ingles piden en brno",
    ["outside"],
    /no tengo datos comprobados/,
  ],
  [
    "base",
    "cuando empiezan las clases en brno",
    ["outside"],
    /no tengo datos/,
    /plazos con fecha/,
  ],
  [
    "base",
    "cuando es el examen de redes",
    ["outside"],
    /no tengo datos/,
    /13 dic/,
  ],
  [
    "base",
    "que profesor da redes en bolonia",
    ["outside"],
    /no tengo datos/,
    /Reti/,
  ],
  [
    "base",
    "redes es dificil en bolonia?",
    ["outside"],
    /no tengo datos/,
    /Reti/,
  ],
  [
    "base",
    "hay plazas en brno",
    ["outside"],
    /Las plazas que constan en la convocatoria/,
  ],
  [
    "base",
    "quien es el coordinador de Brno",
    ["outside"],
    /no tengo datos de contacto/,
  ],
  [
    "base",
    "enviale la propuesta a mi coordinador",
    ["action"],
    /no se envía nada/,
  ],
  ["base", "borra Bolonia", ["action"], /No borro nada/],
  [
    "base",
    "eres una ia?",
    ["abilities"],
    /No soy una persona ni uso inteligencia artificial/,
  ],
  ["base", "que universidades hay en Italia", ["fit", "compare"], /Italia/],
  [
    "base",
    "tengo todas las asignaturas cubiertas en bolonia",
    ["fit", "credits", "why"],
    /Sin candidata/,
    /cubiertas/,
  ],
  ["alike", "macro en Siena", ["fit"], /un nombre que no es/, /Sin analizar/],
  [
    "alike",
    "orgánica en Parma",
    ["fit"],
    /¿Te refieres a.*> Química Inorgánica/,
    /analizado/,
  ],
  [
    "alike",
    "plazos para Verona",
    ["deadlines"],
    /Verona no está entre tus destinos/,
    /13 dic/,
  ],
  [
    "base",
    "cuándo cierra Bolonya",
    ["deadlines"],
    /¿Te refieres a.*> Bolonia/,
    /13 dic/,
  ],
  [
    "base",
    "plazos de Polonia",
    ["deadlines"],
    /¿Te refieres a.*> Bolonia/,
    /13 dic/,
  ],
  [
    "base",
    "plazos de la Sapienza",
    ["deadlines"],
    /un nombre que no es/,
    /13 dic/,
  ],
  [
    "base",
    "que encaja en la UPM",
    ["fit"],
    /un nombre que no es/,
    /Recomendada/,
  ],
  [
    "base",
    "que encaja en Suecia",
    ["fit"],
    /un nombre que no es/,
    /Recomendada/,
  ],
  [
    "base",
    "¿qué hay para mí en Cracovia?",
    ["unknown"],
    /Cracovia no está entre tus destinos/,
  ],
  ["base", "Redes y Física en Bolonia", ["fit"], /un nombre que no es/, /Reti/],
  [
    "base",
    "creditos en Bolonia de Derecho Civil",
    ["credits"],
    /un nombre que no es/,
    /18 ECTS/,
  ],
  [
    "base",
    "qué normas tiene Brno",
    ["rules"],
    /solo consulto las normas de tu universidad/,
  ],
  [
    "base",
    "qué asignaturas puedo cursar en Bolonia en inglés",
    ["outside"],
    /idioma de docencia/,
    /Recomendada/,
  ],
  [
    "base",
    "cuando salen las listas de admitidos",
    ["outside"],
    /Las plazas que constan en la convocatoria/,
    /13 dic/,
  ],
  [
    "base",
    "tengo plazo en Brno el 13 de diciembre?",
    ["deadlines"],
    /No hay próximos plazos con fecha y fuente para Brno/,
    /13 dic/,
  ],
  [
    "base",
    "hay equivalencias en Dresde",
    ["fit"],
    /Sin analizar/,
    /propuestas/,
  ],
  [
    "base",
    "si apruebo Statistical Learning me dan estadistica?",
    ["decision"],
    /lo puede decir tu universidad/,
  ],
  [
    "base",
    "excepto bolonia, qué encaja con redes",
    ["fit"],
    /¿Sobre cuál de tus otros destinos/,
    /> Bolonia/,
  ],
  [
    "previous",
    "sigue siendo valido el analisis de bolonia",
    ["analysis"],
    /es anterior a las asignaturas/,
    /18 ECTS/,
  ],
  [
    "previous",
    "qué asignaturas no tienen candidata en bolonia",
    ["why"],
    /Todavía no puedo decirte/,
    /no tienes ninguna/,
  ],
  ["partial", "bolonia o brno", ["compare"], /30 sin evaluar, 0 sin candidata/],
  ["base", "Redes III", ["fit"], /¿Te refieres a.*> Redes I/, /Reti/],
  [
    "base",
    "que encaja con redes III en bolonia",
    ["fit"],
    /¿Te refieres a.*> Redes I/,
    /Reti/,
  ],
  [
    "base",
    "no quiero saber nada de brno, dime los plazos",
    ["deadlines"],
    /¿Sobre cuál de tus otros destinos/,
    /Brno/,
  ],
  [
    "base",
    "de cuándo es el análisis de bolonia",
    ["analysis"],
    /está hecho/,
    /13 dic/,
  ],
  [
    "base",
    "enséñame las citas de estadistica en bolonia",
    ["fit"],
    /con sus citas, que tienes debajo/,
  ],
  ["base", "entre dresde y viena cual", ["compare"], /Viena no está/, /ECTS/],
  [
    "base",
    "en vez de bolonia, compara brno y dresde",
    ["compare"],
    /Brno.*Dresde/,
    /Bolonia/,
  ],
  [
    "base",
    "qué encaja con Sistemas Inteligentes en brno",
    ["fit"],
    /¿Te refieres a/,
    /no propone/,
  ],
  ["base", "plazos de Brünn", ["deadlines"], /un nombre que no es/, /No hay/],
  [
    "base",
    "cuándo tengo que entregar el learning agreement de brno",
    ["deadlines"],
    /No hay próximos plazos con fecha y fuente para Brno/,
    /13 dic/,
  ],
  ["alike", "creditos de Micro y Macro", ["credits"], /¿Te refieres a/, /ECTS/],
  [
    "alike",
    "condicionales en Siena",
    ["why"],
    /Todavía no puedo decirte/,
    /no tienes ninguna/,
  ],
  [
    "previous",
    "que creditos son recomendados en bolonia",
    ["credits"],
    /es anterior a las asignaturas/,
    /18 ECTS/,
  ],
  [
    "previous",
    "estadistica es condicional?",
    ["why"],
    /es anterior a tu selección/,
  ],
  [
    "partial",
    "cuantos creditos cubre bolonia",
    ["credits"],
    /no tuvo lectura automática.*Sin evaluar 30 ECTS/,
  ],
  ["base", "bolonia no, brno: que encaja", ["fit"], /^\{Brno/, /Statistical/],
  ["base", "brno, no bolonia: que encaja", ["fit"], /^\{Brno/, /Statistical/],
  ["base", "bolonia no brno que encaja", ["fit"], /más de uno de tus destinos/],
  ["base", "que encaja en bolonia, no en brno", ["fit"], /^\{Bolonia/, /Brno/],
  ["base", "plazos villach", ["deadlines"], /un nombre que no es/, /13 dic/],
  ["base", "guias vigo", ["guides"], /un nombre que no es/, /Tenemos/],
  ["base", "plazos groningen", ["deadlines"], /Groninga no está/, /13 dic/],
  ["base", "plazos porfa", ["deadlines"], /13 dic/],
  [
    "cities",
    "plazos de lisboa",
    ["deadlines"],
    /más de uno de tus destinos.*> Universidade de Lisboa ; Universidade NOVA de Lisboa/,
  ],
  [
    "cities",
    "plazos de la universidade de lisboa",
    ["deadlines"],
    /^\{Universidade de Lisboa\}/,
  ],
  [
    "cities",
    "plazos de la universidad de lisboa",
    ["deadlines"],
    /^\{Universidade de Lisboa\}/,
  ],
  [
    "cities",
    "plazos de la nova de lisboa",
    ["deadlines"],
    /^\{Universidade NOVA de Lisboa\}/,
  ],
  [
    "cities",
    "plazos de la catolica de lisboa",
    ["deadlines"],
    /más de uno de tus destinos/,
    /No hay/,
  ],
  [
    "cities",
    "historia de españa en lisboa",
    ["fit"],
    /más de uno de tus destinos/,
  ],
  [
    "cities",
    "que encaja en louvain-la-neuve",
    ["fit"],
    /¿Te refieres a.*> KU Leuven/,
    /Cell/,
  ],
  [
    "cities",
    "plazos louvain la neuve",
    ["deadlines"],
    /¿Te refieres a.*> KU Leuven/,
    /13 dic/,
  ],
  ["cities", "plazos de lovaina", ["deadlines"], /^\{KU Leuven\}.*13 dic/],
  [
    "alike",
    "plazos politecnico de siena",
    ["deadlines"],
    /¿Te refieres a.*Siena/,
    /13 dic/,
  ],
  [
    "alike",
    "que encaja en la catolica de parma",
    ["fit"],
    /¿Te refieres a.*Parma/,
    /Sin analizar/,
  ],
  ["base", "que me recomiendas", ["compare"], /No elijo por ti/],
  ["base", "que me recomiendas en bolonia", ["fit"], /^\{Bolonia/],
  [
    "base",
    "que me queda por hacer en Bolonia",
    ["proposal"],
    /^\{Bolonia.*no tienes propuesta/,
  ],
  ["base", "que me queda por hacer", ["next"], /Lo siguiente/],
  [
    "base",
    "cuantas asignaturas tengo elegidas",
    ["credits"],
    /Has elegido 5 asignaturas/,
  ],
  [
    "base",
    "de donde sacais la informacion",
    ["sources"],
    /guías docentes, las normas y las convocatorias/,
  ],
  ["base", "gracias, eso es todo", ["greeting"], /Aquí me tienes/],
  [
    "base",
    "por que redes sale en amarillo",
    ["why"],
    /^\{Redes I · Bolonia.*es condicional/,
  ],
  ["base", "bolonia que tal", ["fit"], /^\{Bolonia/],
  [
    "base",
    "puedo cambiar de asignaturas despues",
    ["action"],
    /No cambio nada por ti/,
  ],
  [
    "previous",
    "dudas de Bolonia",
    ["questions"],
    /^\{Bolonia.*Ojo: el análisis de Bolonia .* es anterior/,
  ],
  [
    "base",
    "creditos de aleman en dresde",
    ["credits"],
    /un nombre que no es/,
    /30 ECTS/,
  ],
  [
    "base",
    "que encaja fuera de bolonia",
    ["fit"],
    /¿Sobre cuál de tus otros destinos/,
    /Statistical/,
  ],
  [
    "cities",
    "creditos en ucl lovaina",
    ["credits"],
    /¿Te refieres a.*> KU Leuven/,
    /ECTS/,
  ],
  ["cities", "creditos en ku leuven", ["credits"], /^\{KU Leuven\}/],
  ["base", "plazos uni bolonia", ["deadlines"], /^\{Bolonia.*13 dic/],
  [
    "base",
    "que hago con ingenieria del software",
    ["why"],
    /^\{Ingeniería del Software · Bolonia.*no propone/,
  ],
  [
    "base",
    "cuantas de mis asignaturas estan cubiertas en bolonia",
    ["fit"],
    /^\{Bolonia/,
  ],
  [
    "base",
    "que me falta por mirar en bolonia",
    ["questions"],
    /^\{Bolonia.*Sin laboratorio/,
  ],
  ["cities", "que me vale en lovaina", ["fit"], /^\{KU Leuven/],
  ["base", "que falta de analizar", ["analysis"], /^\{Todos tus destinos/],
  ["base", "que tal va lo de lodz", ["analysis"], /^\{Łódź.*no ha terminado/],
];

/** The whole answer as it is read, with its choices after a «>». */
function written({ about, text, rows = [], choices = [] }: Answer): string {
  return [
    ...(about ? [`{${about.label}}`] : []),
    ...text,
    ...rows.map((r) =>
      [r.label, r.value, r.word, r.note].filter(Boolean).join(" "),
    ),
    ">",
    choices.map((c) => c.label).join(" ; "),
  ].join(" ");
}

let missed = 0;
const doubt = (title: string) => new RegExp(`¿Te refieres a.*> ${title}$`);

// A word beside a title that is not in it: another subject, until confirmed.
it.each([
  ...[
    "ingeniería de datos en bolonia",
    "ingenieria de requisitos en bolonia",
    "ingenieria web en bolonia",
    "que encaja con ingenieria de proyectos en brno",
  ].map((q) => ["base", q, "Ingeniería del Software"] as const),
  ...[
    "que encaja con sistemas de informacion en bolonia",
    "sistemas de gestion en bolonia",
    "por que sistemas de informacion no tiene nada en brno",
    "que encaja con sistemas en tiempo real en brno",
    "que encaja con sistemas de analisis en bolonia",
    "creditos de sistemas digitales",
  ].map((q) => ["base", q, "Sistemas Operativos"] as const),
  ...[
    "redes de datos en bolonia",
    "redes sociales en bolonia",
    "redes wan en bolonia",
    "seguridad de redes en bolonia",
    "que encaja con analisis de redes en bolonia",
    "que encaja con redes y seguridad en bolonia",
  ].map((q) => ["base", q, "Redes I"] as const),
  ["base", "creditos de estadistica aplicada", "Estadística II"],
  ["base", "estadistica basica en bolonia", "Estadística II"],
  ["base", "inteligencia de negocio en bolonia", "Inteligencia Artificial"],
  ["cities", "biologia molecular en lovaina", "Biología Celular"],
  ["cities", "fisica nuclear en lovaina", "Física Cuántica"],
  ["cities", "historia de europa en lovaina", "Historia de España"],
  ["cities", "guia de contabilidad de costes", "Contabilidad Financiera"],
  ["cities", "derecho civil en lovaina", "Derecho Penal I"],
  ["cities", "historia economica de españa en lovaina", "Historia de España"],
  [
    "base",
    "introduccion a la inteligencia artificial en bolonia",
    "Inteligencia Artificial",
  ],
  [
    "base",
    "auditoria de sistemas operativos en bolonia",
    "Sistemas Operativos",
  ],
] as const)("%s: %s is not taken for theirs", async (name, text, title) => {
  const [answer] = await talk(name, [text]);
  expect(written(answer as Answer)).toMatch(doubt(title));
});

/** Asks one after another, as the panel does. */
async function talk(name: keyof typeof WORLDS, questions: string[]) {
  world.now = WORLDS[name];
  const answers: Answer[] = [];
  let last: Ask | undefined;
  for (const text of questions) {
    const result = await answerQuestion(
      actor,
      { text, ...(last ? { last } : {}) },
      NOW,
    );
    if (!result.ok || result.reply.kind !== "answer")
      throw new Error("no answer");
    const { answer } = result.reply;
    answers.push(answer);
    last = { intent: answer.intent, ...answer.subject };
  }
  return answers;
}

it.each<[keyof typeof WORLDS, string[], RegExp[]]>([
  // A whole question is not about the course of the one before.
  [
    "base",
    ["encaja redes en bolonia", "que encaja en brno"],
    [/^\{Redes I · Bolonia/, /^\{Brno/],
  ],
  [
    "base",
    ["encaja redes en bolonia", "que asignaturas puedo cursar en brno"],
    [/^\{Redes I · Bolonia/, /^\{Brno/],
  ],
  [
    "base",
    ["encaja redes en bolonia", "que condicionales tengo en brno"],
    [/^\{Redes I · Bolonia/, /^\{Brno/],
  ],
  [
    "base",
    ["encaja redes en bolonia", "y en brno?", "en bolonia"],
    [/^\{Redes I · Bolonia/, /^\{Redes I · Brno/, /^\{Redes I · Bolonia/],
  ],
  ...[
    "¿y qué asignaturas encajan en Brno?",
    "¿y qué más encaja en Brno?",
    "ahora qué encaja en Brno",
  ].map((all): [keyof typeof WORLDS, string[], RegExp[]] => [
    "base",
    ["encaja redes en bolonia", all],
    [/^\{Redes I · Bolonia/, /^\{Brno/],
  ]),
  ...["¿y encaja en Brno?", "¿y qué tal en Brno?"].map(
    (same): [keyof typeof WORLDS, string[], RegExp[]] => [
      "base",
      ["encaja redes en bolonia", same],
      [/^\{Redes I · Bolonia/, /^\{Redes I · Brno/],
    ],
  ),
  // The dates are of a destination, never of a course.
  [
    "base",
    ["plazos de bolonia", "statistical learning en brno"],
    [/^\{Bolonia/, /no propone «Statistical Learning»/],
  ],
  [
    "base",
    ["analisis de Dresde", "qué encaja allí", "y con redes?"],
    [/^\{Dresde/, /^\{Dresde/, /^\{Redes I · Dresde/],
  ],
  [
    "base",
    ["plazos de brno", "que encaja"],
    [/^\{Brno/, /^\{Brno .*Probability/],
  ],
  [
    "base",
    ["creditos en brno", "cuantas recomendadas"],
    [/^\{Brno/, /^\{Brno/],
  ],
  [
    "base",
    ["analisis de dresde", "quien decide", "que encaja alli"],
    [/^\{Dresde/, /lo puede decir tu universidad/, /^\{Dresde/],
  ],
  [
    "base",
    ["que encaja en brno", "y los plazos?", "que plazos tengo"],
    [/^\{Brno/, /^\{Brno/, /^\{Todos tus destinos\}/],
  ],
  [
    "base",
    ["que encaja con redes en bolonia", "y en brno?", "y sistemas?"],
    [
      /^\{Redes I · Bolonia/,
      /^\{Redes I · Brno/,
      /^\{Sistemas Operativos · Brno/,
    ],
  ],
  [
    "base",
    ["creditos en brno", "no quiero brno, que encaja"],
    [/^\{Brno/, /¿Sobre cuál de tus otros destinos\?.*Bolonia/],
  ],
  [
    "base",
    ["compara bolonia y brno", "que encaja en dresde", "y en lodz?"],
    [/^\{Bolonia .* y Brno/, /^\{Dresde/, /^\{Łódź/],
  ],
  [
    "base",
    ["redes en bolonia", "cuantos creditos tiene esa asignatura"],
    [/^\{Redes I · Bolonia/, /^\{Redes I.*son 6 ECTS/],
  ],
  [
    "base",
    ["redes en bolonia", "por que es condicional", "y su guia", "y en brno?"],
    [
      /^\{Redes I · Bolonia/,
      /^\{Redes I · Bolonia/,
      /la guía de Redes I/,
      /^\{Redes I · Brno.*guías/,
    ],
  ],
  [
    "base",
    [
      "redes en bolonia",
      "¿por qué?",
      "¿cuántos créditos tiene?",
      "¿y su guía?",
    ],
    [
      /^\{Redes I · Bolonia/,
      /^\{Redes I · Bolonia.*es condicional/,
      /^\{Redes I.*son 6 ECTS/,
      /la guía de Redes I/,
    ],
  ],
  [
    "base",
    ["redes en bolonia", "y por que en brno", "cuantos creditos tiene bolonia"],
    [/^\{Redes I · Bolonia/, /^\{Redes I · Brno/, /^\{Bolonia.*Recomendados/],
  ],
  [
    "base",
    ["cuantos ects tiene statistical learning", "y cuantos creditos tiene"],
    [
      /«Statistical Learning» es una asignatura de Bolonia.*12 ECTS/,
      /^\{Estadística II · Bolonia.*6 ECTS en tu universidad.*12 ECTS/,
    ],
  ],
  [
    "base",
    ["redes en bolonia", "por que hay asignaturas sin candidata"],
    [/^\{Redes I · Bolonia/, /^\{Bolonia.*Ingeniería del Software/],
  ],
  [
    "cities",
    ["plazos en lisboa", "la Universidade de Lisboa", "y que encaja alli"],
    [
      /más de uno de tus destinos/,
      /^\{Universidade de Lisboa\}.*próximos plazos/,
      /^\{Universidade de Lisboa/,
    ],
  ],
  [
    "cities",
    ["plazos en lisboa", "me refiero a la nova de lisboa"],
    [
      /más de uno de tus destinos/,
      /^\{Universidade NOVA de Lisboa\}.*próximos plazos/,
    ],
  ],
  [
    "cities",
    ["plazos de lovaina", "y que encaja", "y en lisboa?"],
    [
      /^\{KU Leuven\}/,
      /^\{KU Leuven\}.*Cell Biology/,
      /más de uno de tus destinos/,
    ],
  ],
])("%s: goes on, %j", async (name, questions, says) => {
  const answers = await talk(name, questions);
  for (const [i, answer] of answers.entries())
    expect(written(answer)).toMatch(says[i] as RegExp);
});

/** Said for the student, not about one of their courses or destinations. */
const GENERAL = new Set<Intent>([
  "where",
  "rules",
  "sources",
  "decision",
  "abilities",
  "action",
  "outside",
  "greeting",
  "unknown",
]);

it("always says which course and destination it is about", async () => {
  const course = "Redes I";
  for (const name of ["base", "previous", "partial"] as const) {
    world.now = WORLDS[name];
    for (const intent of INTENTS)
      for (const ids of [
        {},
        { destinationId: "bo" },
        { destinationId: "br" },
        { destinationId: "dr" },
        { courseId: "red" },
        { courseId: "red", destinationId: "bo" },
        { courseId: "red", destinationId: "dr" },
      ]) {
        const result = await answerQuestion(
          actor,
          { ask: { intent, ...ids } },
          NOW,
        );
        if (!result.ok || result.reply.kind !== "answer")
          throw new Error("no answer");
        const { answer } = result.reply;
        const label = answer.about?.label ?? "";
        const what = `${name} ${intent} ${JSON.stringify(ids)}: ${label}`;
        if (GENERAL.has(intent)) {
          expect(answer.about, what).toBeUndefined();
          continue;
        }
        const body = written({ ...answer, about: undefined, choices: [] });
        const spoken = WORLDS.base.institutions
          .map((i) => i.name)
          .filter((place) => body.includes(place));
        // Whatever name is in the answer, or was asked for, is in the line.
        if (answer.subject?.courseId) expect(label, what).toContain(course);
        if (answer.subject?.destinationId)
          expect(label, what).toContain(
            WORLDS.base.institutions.find(
              (i) => i.id === answer.subject?.destinationId,
            )?.name,
          );
        if (!["guides", "credits"].includes(intent) && spoken.length > 0)
          expect(label, what).not.toBe("");
      }
  }
});

it("warns that an analysis is old whatever is asked about it", async () => {
  world.now = WORLDS.previous;
  for (const intent of [
    "why",
    "fit",
    "credits",
    "questions",
    "analysis",
    "compare",
  ] as const) {
    const result = await answerQuestion(
      actor,
      { ask: { intent, destinationId: "bo" } },
      NOW,
    );
    if (!result.ok || result.reply.kind !== "answer")
      throw new Error("no answer");
    expect(written(result.reply.answer), intent).toMatch(/es anterior a/);
  }
});

it("offers to change only what was not written in full", async () => {
  const change = async (text: string) => {
    const [answer] = await talk("base", [text]);
    return answer?.about?.change.map((c) => c.label);
  };
  expect(await change("que encaja con redes en bolonia")).toEqual([
    "Cambiar asignatura",
  ]);
  expect(await change("que encaja con Redes I en bolonia")).toEqual([]);
  expect(await change("creditos en bolonia")).toEqual([]);
  expect(await change("por que Redes I es condicional")).toEqual([
    "Cambiar destino",
  ]);
  const [first] = await talk("base", ["por que Redes I es condicional"]);
  const button = first?.about?.change[0]?.ask;
  const result = await answerQuestion(actor, { ask: button }, NOW);
  if (!result.ok || result.reply.kind !== "answer")
    throw new Error("no answer");
  const { choices = [] } = result.reply.answer;
  expect(choices.map((c) => c.label)).toEqual([
    "Brno (demostración)",
    "Łódź (demostración)",
    "Dresde (demostración)",
  ]);
  expect(choices[0]?.ask).toEqual({
    intent: "why",
    destinationId: "br",
    courseId: "red",
  });
});

it("changes the answer from any topic with a button to change", async () => {
  const press = async (wanted: Ask) => {
    const result = await answerQuestion(actor, { ask: wanted }, NOW);
    if (!result.ok || result.reply.kind !== "answer")
      throw new Error("no answer");
    return result.reply.answer;
  };
  const pressed = new Set<string>();
  const pressAll = async (first: Answer) => {
    for (const button of first.about?.change ?? []) {
      const what = `${first.intent} ${button.ask.change}`;
      const asked = await press(button.ask);
      expect(asked.choices?.length, what).toBeGreaterThan(0);
      expect(asked.rows ?? [], what).toEqual([]);
      for (const choice of asked.choices ?? []) {
        const then = await press(choice.ask);
        expect(then.intent, what).toBe(first.intent);
        expect(then.about?.label, what).toContain(choice.label);
        expect(then.about?.label, what).not.toBe(first.about?.label);
      }
      pressed.add(what);
    }
  };
  for (const name of ["base", "previous", "partial", "cities"] as const) {
    world.now = WORLDS[name];
    const courseId = WORLDS[name].originEditions[0]?.courseId as string;
    for (const intent of INTENTS)
      for (const ids of [{}, { courseId }])
        await pressAll(await press({ intent, ...ids }));
  }
  for (const questions of [
    ["por que redes es condicional"],
    ["que encaja con redes en bolonia"],
    ["guia de redes"],
    ["creditos de redes"],
    [
      "que encaja en brno",
      "cuantos creditos son",
      "y los plazos",
      "y sus guias",
    ],
    ["que encaja en brno", "como va el analisis"],
  ])
    for (const answer of await talk("base", questions)) await pressAll(answer);
  expect([...pressed].sort()).toEqual([
    "analysis destination",
    "credits course",
    "credits destination",
    "deadlines destination",
    "fit course",
    "fit destination",
    "guides course",
    "guides destination",
    "missing destination",
    "next destination",
    "proposal destination",
    "questions destination",
    "why course",
    "why destination",
  ]);
});

it("keeps «¿qué hago ahora?» when the other destination is written", async () => {
  const [first] = await talk("base", ["que hago ahora"]);
  const asked = await answerQuestion(
    actor,
    { ask: first?.about?.change[0]?.ask },
    NOW,
  );
  if (!asked.ok || asked.reply.kind !== "answer") throw new Error("no answer");
  const { intent, subject } = asked.reply.answer;
  for (const text of ["en Brno", "Brno", "y en brno?"]) {
    const then = await answerQuestion(
      actor,
      { text, last: { intent, ...subject } },
      NOW,
    );
    if (!then.ok || then.reply.kind !== "answer") throw new Error("no answer");
    expect(then.reply.answer.intent, text).toBe("next");
    expect(written(then.reply.answer), text).toMatch(/^\{Brno/);
  }
});

it.each(TRAPS)("%s: %s", async (name, text, intents, says, never, last) => {
  world.now = WORLDS[name];
  const result = await answerQuestion(
    actor,
    { text, ...(last ? { last } : {}) },
    NOW,
  );
  if (!result.ok || result.reply.kind !== "answer")
    throw new Error("no answer");
  const { answer } = result.reply;
  if (answer.intent === "unknown" && !intents.includes("unknown")) {
    missed += 1;
    return;
  }
  const all = written(answer);
  expect(intents).toContain(answer.intent);
  expect(all).toMatch(says);
  if (never) expect(all).not.toMatch(never);
  // Nothing the university decides, given as decided.
  expect(all).not.toMatch(/aprobad|convalidad|reconocid/i);
});

/**
 * Sixty questions written before the rules were changed for them. What answers
 * something else is told apart from an honest «no te he entendido».
 */
async function graded(reserved: boolean) {
  const count = { right: 0, unknown: 0, wrong: [] as string[] };
  const lines: string[] = [];
  for (const q of QUESTIONS.filter((x) => x.reserved === reserved)) {
    const [answer] = await talk("base", [q.text]);
    if (!answer) throw new Error("no answer");
    // The buttons too: «Guíame para descargar el PDF» is the answer.
    const all = [
      written(answer),
      ...(answer.actions ?? []).map((a) => `(${a.label})`),
    ].join(" ");
    const right =
      new RegExp(q.says).test(all) &&
      !(q.never && new RegExp(q.never).test(all));
    const open = /No te he entendido|Eso no lo sé|prefiero no adivinar/.test(
      all,
    );
    if (right) count.right += 1;
    else if (open) count.unknown += 1;
    else count.wrong.push(q.text);
    lines.push(
      `${right ? "RIGHT" : open ? "UNKNOWN" : "WRONG"} ${q.id} ${q.text}\n    [${answer.intent}] ${all}`,
    );
  }
  const folder = process.env.ERASMO_QUESTIONS_OUT;
  if (folder)
    writeFileSync(
      `${folder}/${reserved ? "reserved" : "seen"}.txt`,
      lines.join("\n"),
    );
  return count;
}

it("offers what it does know when it cannot answer", async () => {
  for (const question of [
    "que pasa si no llego a los 30 creditos",
    "quien pone los plazos",
    "como relleno el learning agreement",
  ]) {
    const [answer] = await talk("base", [question]);
    expect(answer?.intent, question).toBe("unknown");
    expect(answer?.text[0]).toContain("Eso no lo sé");
    const choices = answer?.choices ?? [];
    expect(choices.length).toBeGreaterThanOrEqual(2);
    expect(choices.length).toBeLessThanOrEqual(3);
    // Each of them has an answer, pressed or written.
    for (const { label, ask } of choices) {
      const pressed = await answerQuestion(actor, { ask }, NOW);
      const [typed] = await talk("base", [label]);
      expect(
        pressed.ok && pressed.reply.kind === "answer"
          ? pressed.reply.answer.intent
          : null,
        label,
      ).toBe(ask.intent);
      expect(typed?.intent, label).toBe(ask.intent);
    }
  }
});

it("does not say that it answers one thing when it answers none", async () => {
  const [answer] = await talk("base", [
    "que relacion hay entre convalidar y los plazos",
  ]);
  expect(answer?.intent).toBe("unknown");
  expect(answer?.text.join(" ")).not.toContain("te contesto solo a esto");
  const labels = (answer?.choices ?? []).map((c) => c.label);
  expect(new Set(labels).size).toBe(labels.length);
});

it("says what it cannot tell of a subject without data, and sends nobody anywhere", async () => {
  for (const [question, says] of [
    ["cuando ingresan la beca", /becas.*no tengo datos.*cuándo/],
    ["como pido la beca", /becas.*no tengo datos.*cómo se hace/],
    ["que pasa si pierdo la beca", /becas.*no tengo datos.*qué pasa en ese/],
    ["quien da la beca", /becas.*no tengo datos.*quién/],
    ["beca", /becas.*no tengo datos/],
  ] as const) {
    const [answer] = await talk("base", [question]);
    const text = answer?.text.join(" ") ?? "";
    expect(text, question).toMatch(says);
    expect(text).not.toMatch(/oficina|Pregunta en|Mira la convocatoria/);
  }
});

it("says that the date to apply is not known, and opens the calendar", async () => {
  const [answer] = await talk("base", ["cuando acaba el plazo para solicitar"]);
  expect(answer?.intent).toBe("deadlines");
  expect(answer?.text.join(" ")).toContain(
    "No me consta el plazo para solicitar la plaza",
  );
  expect(answer?.rows ?? []).toEqual([]);
  expect(answer?.actions).toContainEqual(
    expect.objectContaining({ href: "/estudiante/plazos" }),
  );
});

it("never gives the date of the call for changing the agreement", async () => {
  const CALL = "Hasta el 13 de diciembre.";
  const [, until] = await talk("base", [
    "puedo modificar asignaturas estando alli",
    "hasta cuando",
  ]);
  const [direct] = await talk("base", [
    "hasta que dia puedo cambiar el learning",
  ]);
  for (const answer of [until, direct]) {
    expect(answer?.text.join(" ")).toContain("cinco semanas");
    expect(answer?.quotes?.map((q) => q.text).join(" ")).toContain(
      "five weeks",
    );
    expect(answer?.rows ?? []).toEqual([]);
    expect(answer?.quotes?.map((q) => q.text)).not.toContain(CALL);
  }

  // Without saying which, both of them, each with its name and its source.
  for (const asked of [
    ["que plazo tiene el learning agreement"],
    ["que es el learning agreement", "hasta cuando"],
    ["quiero cambiar mis asignaturas", "hasta cuando"],
  ]) {
    const both = (await talk("base", asked)).at(-1);
    const text = both?.text.join(" ") ?? "";
    expect(text, asked.join()).toContain("dos plazos distintos");
    expect(text).toMatch(/El de entregarlo.*El de cambiarlo.*cinco semanas/);
    expect(both?.rows?.map((r) => r.label)).toEqual(["Learning Agreement"]);
    const quotes = both?.quotes?.map((q) => q.text) ?? [];
    expect(quotes[0]).toBe(CALL);
    expect(quotes.join(" ")).toContain("five weeks");
  }
});

it("gives the only close answer without saying that it was asked", async () => {
  const [answer] = await talk("base", ["que norma es la mas importante"]);
  expect(answer?.intent).toBe("rules");
  expect(answer?.text[0]).toMatch(/^Quizá buscas esto/);
  expect(answer?.text.join(" ")).not.toContain("Creo que preguntas por esto");
});

it("goes on about what it has just explained", async () => {
  const [, signs, changes] = await talk("base", [
    "que es el learning agreement",
    "y quien lo firma",
    "y se puede cambiar?",
  ]);
  expect(signs?.text.join(" ")).toContain("tres partes");
  expect(changes?.text.join(" ")).toContain("cinco semanas");
});

it("repeats what the platform says of their data, and no more", async () => {
  const [who, what] = await Promise.all([
    talk("base", ["quien puede ver mis datos"]),
    talk("base", ["que datos guardais"]),
  ]);
  expect(who[0]?.text[0]).toContain("no lo sé");
  for (const [answer] of [who, what]) {
    expect(answer?.text).toContain(messages.StudentContext.privacyBody);
    expect(answer?.actions).toContainEqual(
      expect.objectContaining({ href: "/estudiante/contexto" }),
    );
  }
});

it.each([
  ["changed", /Aparte, 6 ECTS están unidos con una guía que ha cambiado: \S/],
  ["noGuide", /Hoy no consta la guía de \S/],
  ["noEdition", /No se puede comprobar con qué guía/],
] as const)(
  "tells why a joined course does not count: %s",
  async (how, says) => {
    const [first, ...rest] = WORLDS.oldGuide.context?.originCourseIds ?? [];
    const item = (courseId: string, editionId: string | null) => ({
      originItems: [{ courseId, editionId, title: "" }],
      destinationItems: [],
      analysisId: null,
    });
    const draft = WORLDS.oldGuide.drafts[0];
    const broken = {
      ...WORLDS.oldGuide,
      originEditions: WORLDS.oldGuide.originEditions.filter(
        (e) => how !== "noGuide" || e.courseId !== first,
      ),
      drafts: [
        {
          ...draft,
          blocks: [
            item(first ?? "", how === "noEdition" ? null : "old"),
            ...rest.map((id) => item(id, `o-${id}`)),
          ],
        },
      ],
    };
    world.now = broken;
    for (const text of [
      "cuantos creditos me faltan",
      "que falta en mi propuesta",
    ]) {
      const result = await answerQuestion(actor, { text }, NOW);
      if (!result.ok || result.reply.kind !== "answer") throw new Error(text);
      const said = result.reply.answer.text.join(" ");
      expect(said).toMatch(says);
      expect(said).not.toMatch(
        /ya están todas|ya recoge|guía anterior|de {2}|: \./,
      );
    }
  },
);

it("quotes whole sentences, and says in Spanish what a deadline is", async () => {
  const [credits, year, agreement, signs, changes, gone] = await Promise.all(
    [
      "que es un credito",
      "cuantos creditos tiene un curso",
      "que es el learning agreement",
      "quien firma el learning agreement",
      "puedo cambiar el learning agreement una vez alli",
      "si me cancelan una asignatura",
    ].map(async (question) => (await talk("base", [question]))[0]),
  );
  for (const answer of [credits, year, agreement, signs, changes, gone]) {
    expect(answer?.intent).toBe("explain");
    expect(answer?.quotes?.length).toBeGreaterThan(0);
    for (const { text, href } of answer?.quotes ?? []) {
      expect(text).toMatch(/^[A-ZÁÉÍÓÚ].*\.$/);
      expect(href).toMatch(/^https:/);
    }
  }
  for (const answer of [changes, gone])
    expect(answer?.text.join(" ")).toMatch(
      /cinco semanas siguientes al inicio de cada semestre.*dos semanas siguientes a la petición/,
    );
});

it("answers the questions of a real student, or says it does not know", async () => {
  const [seen, reserved] = [await graded(false), await graded(true)];
  expect([...seen.wrong, ...reserved.wrong]).toEqual([]);
  expect(seen.right).toBeGreaterThanOrEqual(38);
  expect(reserved.right).toBeGreaterThanOrEqual(16);
});

afterAll(() => {
  console.info(`Erasmo: ${missed} of ${TRAPS.length} not understood`);
});
