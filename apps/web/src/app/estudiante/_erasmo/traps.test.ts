import type { Actor } from "@ea/identity";
import { afterAll, expect, it, vi } from "vitest";
import { buildStudentHome, type HomeSources } from "../_home/build-home";
import { NOW, WORLDS } from "./trap-worlds";
import type { Answer, Ask } from "./types";

const world = vi.hoisted(() => ({ now: null as unknown }));
const today = () => world.now as HomeSources;

vi.mock("../_home/get-student-home", () => ({
  getStudentHome: async (_: unknown, query = {}) =>
    buildStudentHome({ ...today(), query }),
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
    ["credits"],
    /un nombre que no es/,
    /30 ECTS/,
  ],
  [
    "base",
    "cuántos créditos tiene Statistical Learning",
    ["credits"],
    /un nombre que no es/,
    /30 ECTS/,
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
    /No tengo datos comprobados/,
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
    /Quién entra lo decide tu universidad/,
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
    /Quién entra lo decide tu universidad/,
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
];

/** The whole answer as it is read, with its choices after a «>». */
function written({ text, rows = [], choices = [] }: Answer): string {
  return [
    ...text,
    ...rows.map((r) =>
      [r.label, r.value, r.word, r.note].filter(Boolean).join(" "),
    ),
    ">",
    choices.map((c) => c.label).join(" ; "),
  ].join(" ");
}

let missed = 0;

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

afterAll(() => {
  console.info(`Erasmo: ${missed} of ${TRAPS.length} not understood`);
});
